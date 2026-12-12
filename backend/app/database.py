import os
from typing import Generator

from sqlalchemy import URL, create_engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from app.config import IS_PRODUCTION

database_url_str = os.getenv("DATABASE_URL")

if database_url_str:
    database_url = make_url(database_url_str)
    if database_url.drivername == "postgresql":
        database_url = database_url.set(drivername="postgresql+psycopg")
else:
    # Build database URL from DB_* environment variables
    required = ("DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD")
    missing = [name for name in required if not os.getenv(name)]
    if missing:
        raise RuntimeError(
            "Set DATABASE_URL or configure all required database variables: "
            + ", ".join(missing)
        )

    db_host = os.environ["DB_HOST"]
    db_port = int(os.environ["DB_PORT"])
    db_name = os.environ["DB_NAME"]
    db_user = os.environ["DB_USER"]
    db_password = os.environ["DB_PASSWORD"]

    database_url = URL.create(
        drivername="postgresql+psycopg",
        username=db_user,
        password=db_password,
        host=db_host,
        port=db_port,
        database=db_name,
        query={
            key: value for key, value in {
                "sslmode": os.getenv("DB_SSLMODE"),
                "sslrootcert": os.getenv("DB_SSLROOTCERT"),
            }.items() if value
        },
    )

dialect = database_url.get_backend_name()
if IS_PRODUCTION:
    if database_url.drivername != "postgresql+psycopg" or database_url.query.get("sslmode") != "verify-full":
        raise RuntimeError("Production requires PostgreSQL via psycopg with sslmode=verify-full")
    if database_url.password == "replace-me":
        raise RuntimeError("Replace the example database credential before deployment")

engine = create_engine(
    database_url,
    hide_parameters=True,
    pool_pre_ping=dialect != "sqlite",
    connect_args={"check_same_thread": False} if dialect == "sqlite" else {"connect_timeout": 5} if dialect == "postgresql" else {},
)

SessionLocal = sessionmaker(
    bind=engine,
    autocommit=False,
    autoflush=False,
    expire_on_commit=False,
)


def get_db() -> Generator[Session, None, None]:
    """
    FastAPI dependency yielding a database session and closing it on completion.
    """
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
