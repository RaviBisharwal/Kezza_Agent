
import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import create_engine, make_url

from app.base import Base
from app.config import IS_PRODUCTION
from app.database import engine as app_engine
from app import models  # Register all models


def _migration_engine():
    """Migrations may use the schema owner while the API runs as a data-only role."""
    url = os.getenv("MIGRATION_DATABASE_URL", "").strip()
    if not url:
        return app_engine
    parsed = make_url(url)
    if parsed.drivername == "postgresql":
        parsed = parsed.set(drivername="postgresql+psycopg")
    if IS_PRODUCTION and parsed.query.get("sslmode") != "verify-full":
        raise RuntimeError("MIGRATION_DATABASE_URL needs sslmode=verify-full in production")
    return create_engine(parsed, hide_parameters=True)


engine = _migration_engine()
config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def run_migrations_offline():
    url = engine.url.render_as_string(hide_password=False)

    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online():
    with engine.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            compare_type=True,
        )

        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
