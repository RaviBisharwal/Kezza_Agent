import os
from pathlib import Path
from typing import Generator

from sqlalchemy import URL, create_engine, make_url
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from app.config import IS_PRODUCTION

BACKEND_DIR = Path(__file__).resolve().parent.parent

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

# A relative sslrootcert (for example certs/supabase-prod-ca-2021.crt) is read from the
# backend folder, so the same DATABASE_URL works locally and on Vercel.
_root_cert = database_url.query.get("sslrootcert")
if isinstance(_root_cert, str) and _root_cert != "system" and not Path(_root_cert).is_absolute():
    database_url = database_url.update_query_dict({"sslrootcert": str(BACKEND_DIR / _root_cert)})

dialect = database_url.get_backend_name()

# Supabase's transaction pooler (port 6543) can run each transaction on a different server
# connection, so psycopg must not keep prepared statements. Serverless functions such as
# Vercel's should also not hold idle connections between requests.
USES_TRANSACTION_POOLER = (
    (database_url.host or "").endswith(".pooler.supabase.com") and database_url.port == 6543
)
SERVERLESS = bool(os.getenv("VERCEL"))

if IS_PRODUCTION:
    if database_url.drivername != "postgresql+psycopg" or database_url.query.get("sslmode") != "verify-full":
        raise RuntimeError("Production requires PostgreSQL via psycopg with sslmode=verify-full")
    if database_url.password == "replace-me":
        raise RuntimeError("Replace the example database credential before deployment")

if dialect == "sqlite":
    connect_args = {"check_same_thread": False}
elif dialect == "postgresql":
    connect_args = {"connect_timeout": 5}
    if USES_TRANSACTION_POOLER:
        connect_args["prepare_threshold"] = None
else:
    connect_args = {}

engine = create_engine(
    database_url,
    hide_parameters=True,
    pool_pre_ping=dialect != "sqlite",
    connect_args=connect_args,
    **({"poolclass": NullPool} if USES_TRANSACTION_POOLER or SERVERLESS else {}),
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
