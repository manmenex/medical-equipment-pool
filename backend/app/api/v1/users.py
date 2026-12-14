import uuid

import sqlalchemy as sa

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import require_roles
from app.core.audit import AUDIT_ACTION_CREATE, AUDIT_ACTION_UPDATE, AUDIT_ENTITY_USER, record_audit_event
from app.core.db_errors import translate_integrity_error
from app.core.exceptions import ConflictError, InvalidInputError, ResourceNotFoundError
from app.core.redis import revoke_all_refresh_tokens_for_user
from app.core.security import hash_password
from app.crud import user as user_crud
from app.services import auth_service
from app.db.session import get_db
from app.models.user import ROLE_ADMINISTRATOR, Role
from app.models.user_passkey import UserPasskey
from app.scripts.bootstrap_admin import generate_temporary_password
from app.schemas.master_data import UserCreate, UserOut, UserUpdate

router = APIRouter(prefix="/users", tags=["users"])

AUDIT_ACTION_PASSWORD_RESET_ADMIN = "PASSWORD_RESET_ADMIN"


async def _passkey_count(db: AsyncSession, user_id) -> int:
    # D48: admins see only how many passkeys a user has, never the keys.
    return (
        await db.execute(sa.select(sa.func.count()).select_from(UserPasskey).where(UserPasskey.user_id == user_id))
    ).scalar_one()


async def _serialize(db: AsyncSession, user) -> UserOut:
    role = await db.get(Role, user.role_id)
    return UserOut(
        id=str(user.id),
        employee_code=user.employee_code,
        full_name=user.full_name,
        email=user.email,
        role=role.name if role else "",
        is_active=user.is_active,
        passkey_count=await _passkey_count(db, user.id),
    )


@router.get("", response_model=list[UserOut])
async def list_users(db: AsyncSession = Depends(get_db), _user=Depends(require_roles(ROLE_ADMINISTRATOR))):
    users = await user_crud.list_users(db)
    return [await _serialize(db, u) for u in users]


@router.post("", response_model=UserOut, status_code=201)
async def create_user(
    payload: UserCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor=Depends(require_roles(ROLE_ADMINISTRATOR)),
):
    role = await user_crud.get_role_by_name(db, payload.role_name)
    if role is None:
        raise InvalidInputError(f"Unknown role '{payload.role_name}'")
    async with translate_integrity_error(db, resource="user"):
        user = await user_crud.create(db, data=payload.model_dump(), role_id=role.id)
    await record_audit_event(
        db,
        actor_user_id=actor.id,
        action=AUDIT_ACTION_CREATE,
        entity_type=AUDIT_ENTITY_USER,
        entity_id=user.id,
        after=payload.model_dump(),
        request=request,
    )
    await db.commit()
    return await _serialize(db, user)


@router.patch("/{user_id}", response_model=UserOut)
async def update_user(
    user_id: uuid.UUID,
    payload: UserUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor=Depends(require_roles(ROLE_ADMINISTRATOR)),
):
    user = await user_crud.get_by_id(db, user_id)
    if user is None:
        raise ResourceNotFoundError("User not found")
    before_role = await db.get(Role, user.role_id)
    if user.id == actor.id:
        if payload.is_active is False:
            raise ConflictError("Administrators cannot deactivate their own account.")
        if payload.role_name and (before_role is None or payload.role_name != before_role.name):
            raise ConflictError("Administrators cannot change their own role.")
    before = {
        "full_name": user.full_name,
        "phone": user.phone,
        "is_active": user.is_active,
        "role_name": before_role.name if before_role else None,
        "password_hash": user.password_hash,
    }
    role_id = None
    if payload.role_name:
        role = await user_crud.get_role_by_name(db, payload.role_name)
        if role is None:
            raise InvalidInputError(f"Unknown role '{payload.role_name}'")
        role_id = role.id
    async with translate_integrity_error(db, resource="user"):
        user = await user_crud.update(db, user, data=payload.model_dump(exclude_unset=True), role_id=role_id)
        if payload.is_active is False or payload.password:
            user.session_version = (user.session_version or 0) + 1  # D46
            await auth_service.delete_all_passkeys(db, user.id)  # D48
    await record_audit_event(
        db,
        actor_user_id=actor.id,
        action=AUDIT_ACTION_UPDATE,
        entity_type=AUDIT_ENTITY_USER,
        entity_id=user.id,
        before=before,
        after=payload.model_dump(exclude_unset=True),
        request=request,
    )
    await db.commit()
    return await _serialize(db, user)


class PasswordResetOut(BaseModel):
    employee_code: str
    temporary_password: str


@router.post("/{user_id}/reset-password", response_model=PasswordResetOut)
async def reset_user_password(
    user_id: uuid.UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor=Depends(require_roles(ROLE_ADMINISTRATOR)),
):
    user = await user_crud.get_by_id(db, user_id)
    if user is None:
        raise ResourceNotFoundError("User not found")
    if user.id == actor.id:
        raise ConflictError("Administrators cannot reset their own password here; use change password.")
    temp_password = generate_temporary_password(user.employee_code, user.full_name, user.email)
    user.password_hash = hash_password(temp_password)
    user.must_change_password = True
    user.failed_login_attempts = 0
    user.locked_until = None
    user.session_version = (user.session_version or 0) + 1  # D46
    await auth_service.delete_all_passkeys(db, user.id)  # D48
    await record_audit_event(
        db,
        actor_user_id=actor.id,
        action=AUDIT_ACTION_PASSWORD_RESET_ADMIN,
        entity_type=AUDIT_ENTITY_USER,
        entity_id=user.id,
        after={"employee_code": user.employee_code, "must_change_password": True},
        request=request,
    )
    await db.commit()
    # Existing sessions must not survive a credential reset.
    await revoke_all_refresh_tokens_for_user(str(user.id))
    return PasswordResetOut(employee_code=user.employee_code, temporary_password=temp_password)


@router.post("/{user_id}/revoke-sessions")
async def revoke_user_sessions(
    user_id: uuid.UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor=Depends(require_roles(ROLE_ADMINISTRATOR)),
):
    """D46: sign the user out on every device (audited; no token values)."""
    user = await user_crud.get_by_id(db, user_id)
    if user is None:
        raise ResourceNotFoundError("User not found")
    await auth_service.revoke_user_sessions(db, user, actor_id=actor.id, request=request)
    return {"detail": "all sessions revoked"}
