from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    pass


# Import every model module so Base.metadata is fully populated for
# Alembic autogenerate and for `create_all` in tests.
from app.models import (  # noqa: E402,F401
    app_setting,
    audit,
    client_operation,
    cuff,
    cutover_readiness,
    equipment,
    export,
    import_session,
    legacy_history,
    legacy_reconciliation,
    master_data,
    nsmart_register,
    pmcal,
    notification,
    report_mapping,
    standby_summary,
    system_heartbeat,
    transaction,
    user,
    user_passkey,
)
