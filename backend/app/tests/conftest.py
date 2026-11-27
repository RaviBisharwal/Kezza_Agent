import os
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

try:
    import pytest
except ImportError:
    pytest = None

# Set testing database URL before importing app modules
os.environ["DATABASE_URL"] = "sqlite:///:memory:"
os.environ["APP_ENV"] = "test"
os.environ["JWT_SECRET"] = "isolated-test-suite-signing-key"
os.environ["DEV_OTP_CODE"] = "123456"
os.environ["PAYMENT_VERIFICATION_API_KEY"] = "test-only-payment-key-for-automated-journey"

from app.base import Base
from app.database import get_db
from app.main import app as fastapi_app
import app.models  # noqa: F401 Ensure all models are registered

# Create in-memory test engine
test_engine = create_engine(
    "sqlite:///:memory:",
    connect_args={"check_same_thread": False},
)
TestingSessionLocal = sessionmaker(
    bind=test_engine,
    autocommit=False,
    autoflush=False,
    expire_on_commit=False,
)

Base.metadata.create_all(bind=test_engine)

if pytest is not None:
    @pytest.fixture(scope="session", autouse=True)
    def setup_database():
        Base.metadata.create_all(bind=test_engine)
        yield
        Base.metadata.drop_all(bind=test_engine)

    @pytest.fixture
    def db_session():
        connection = test_engine.connect()
        transaction = connection.begin()
        # SQLite needs an explicit transaction before the first SAVEPOINT.
        connection.exec_driver_sql("BEGIN")
        session = TestingSessionLocal(bind=connection, join_transaction_mode="create_savepoint")
        try:
            yield session
        finally:
            session.close()
            transaction.rollback()
            connection.close()

    @pytest.fixture
    def client(db_session):
        def override_get_db():
            yield db_session

        fastapi_app.dependency_overrides[get_db] = override_get_db
        try:
            with TestClient(fastapi_app) as c:
                yield c
        finally:
            fastapi_app.dependency_overrides.pop(get_db, None)
