"""D48: passkey (WebAuthn) endpoints. Registration/list/delete act on the
caller's own passkeys only; sign-in is unauthenticated and issues the same
session as POST /auth/login."""
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.auth import _set_refresh_cookie
from app.api.v1.deps import get_current_user
from app.core.config import settings
from app.db.session import get_db
from app.schemas.auth import TokenResponse
from app.services import passkey_service

router = APIRouter(prefix="/auth/passkeys", tags=["auth"])


class PasskeyStatus(BaseModel):
    enabled: bool


class RegisterOptionsRequest(BaseModel):
    password: str


class RegisterVerifyRequest(BaseModel):
    challenge_id: str
    credential: dict
    label: str | None = Field(default=None, max_length=200)


class LoginVerifyRequest(BaseModel):
    challenge_id: str
    credential: dict


class PasskeyOut(BaseModel):
    id: str
    label: str
    created_at: datetime
    last_used_at: datetime | None = None


def _out(p) -> PasskeyOut:
    return PasskeyOut(id=str(p.id), label=p.label, created_at=p.created_at, last_used_at=p.last_used_at)


@router.get("/status", response_model=PasskeyStatus)
async def status():
    return PasskeyStatus(enabled=settings.passkeys_enabled)


@router.post("/login/options")
async def login_options():
    challenge_id, options = await passkey_service.begin_authentication()
    return {"challenge_id": challenge_id, "options": options}


@router.post("/login/verify", response_model=TokenResponse)
async def login_verify(
    payload: LoginVerifyRequest, request: Request, response: Response, db: AsyncSession = Depends(get_db)
):
    _, _, access_token, refresh_token = await passkey_service.finish_authentication(
        db, challenge_id=payload.challenge_id, credential=payload.credential, request=request
    )
    _set_refresh_cookie(response, refresh_token)
    return TokenResponse(access_token=access_token, expires_in=settings.JWT_ACCESS_EXPIRE_MINUTES * 60)


@router.post("/register/options")
async def register_options(
    payload: RegisterOptionsRequest,
    request: Request,
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    challenge_id, options = await passkey_service.begin_registration(
        db, user, password=payload.password, request=request
    )
    return {"challenge_id": challenge_id, "options": options}


@router.post("/register/verify", response_model=PasskeyOut, status_code=201)
async def register_verify(
    payload: RegisterVerifyRequest,
    request: Request,
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    row = await passkey_service.finish_registration(
        db,
        user,
        challenge_id=payload.challenge_id,
        credential=payload.credential,
        label=payload.label,
        request=request,
    )
    return _out(row)


@router.get("", response_model=list[PasskeyOut])
async def list_my_passkeys(user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return [_out(p) for p in await passkey_service.list_passkeys(db, user.id)]


@router.delete("/{passkey_id}")
async def delete_my_passkey(
    passkey_id: uuid.UUID,
    request: Request,
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await passkey_service.delete_passkey(db, user, passkey_id, request=request)
    return {"detail": "passkey deleted"}
