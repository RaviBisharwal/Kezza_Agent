import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.config import API_ALLOWED_HOSTS, APP_ENV, IS_PRODUCTION, WEB_ALLOWED_ORIGINS, WEB_SESSION_HEADER, validate_http_settings
from app.database import engine
from app.http_security import HttpSecurityMiddleware
from app.monitoring import init_alerting
from app.services.retention import run_retention_loop

# Register all models with the declarative base
import app.models  # noqa: F401

from app.api.v1.endpoints.auth import router as auth_router
from app.api.v1.endpoints.referrals import router as referrals_router
from app.api.v1.endpoints.payments import router as payments_router
from app.api.v1.endpoints.wallet import router as wallet_router
from app.api.v1.endpoints.admin import router as admin_router
from app.api.v1.endpoints.appointments import router as appointments_router
from app.api.v1.endpoints.sessions import router as sessions_router
from app.api.v1.endpoints.patients import router as patients_router
from app.services.sheets_export import SheetDestination, run_export_loop
from app.services.sms import SmsNotConfigured, get_otp_sender

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)
validate_http_settings()
init_alerting()


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        get_otp_sender()
    except SmsNotConfigured as error:
        logger.error("%s. Verification codes cannot be requested until it is set.", error)
    try:
        destination = SheetDestination.configured()
    except ValueError as error:
        logger.error("Google Sheets export is disabled. %s", error)
        destination = None

    stopped = asyncio.Event()
    tasks = []
    if APP_ENV != "test":  # Tests use their own database session, not the app's engine.
        tasks.append(asyncio.create_task(run_retention_loop(stopped)))
    if destination is not None:
        tasks.append(asyncio.create_task(run_export_loop(destination, stopped)))
    try:
        yield
    finally:
        stopped.set()
        await asyncio.gather(*tasks)


app = FastAPI(
    title="Kezza API",
    description="Patient Rewards and Referral Management API",
    version="1.0.0",
    debug=False,
    docs_url=None if IS_PRODUCTION else "/docs",
    redoc_url=None if IS_PRODUCTION else "/redoc",
    openapi_url=None if IS_PRODUCTION else "/openapi.json",
    lifespan=lifespan,
)


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, _error: RequestValidationError):
    return JSONResponse({"detail": "Invalid request data"}, status_code=422)


app.add_middleware(
    CORSMiddleware,
    allow_origins=WEB_ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", WEB_SESSION_HEADER],
    expose_headers=["Retry-After", "X-Request-ID"],
)
if API_ALLOWED_HOSTS:
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=API_ALLOWED_HOSTS, www_redirect=False)
app.add_middleware(HttpSecurityMiddleware)

# Include v1 routers
app.include_router(auth_router, prefix="/api/v1")
app.include_router(sessions_router, prefix="/api/v1")
app.include_router(referrals_router, prefix="/api/v1")
app.include_router(payments_router, prefix="/api/v1")
app.include_router(wallet_router, prefix="/api/v1")
app.include_router(patients_router, prefix="/api/v1")
app.include_router(admin_router, prefix="/api/v1")
app.include_router(appointments_router, prefix="/api/v1")


@app.get("/")
def home():
    if IS_PRODUCTION:
        return {"status": "ok"}
    return {
        "application": "Kezza",
        "message": "Kezza API is running successfully",
        "version": "1.0.0",
        "endpoints": {
            "auth": "/api/v1/auth",
            "referrals": "/api/v1/referrals",
            "payments": "/api/v1/payments",
            "wallet": "/api/v1/wallet",
        },
    }


@app.get("/health")
def health_check():
    return {
        "status": "healthy",
        "application": "Kezza API",
    }


@app.get("/health/db")
def database_health():
    try:
        with engine.connect() as connection:
            result = connection.execute(
                text("SELECT 1")
            ).one()

        return {
            "status": "connected",
            "check": result[0],
        }

    except SQLAlchemyError as error:
        logger.error("database_readiness_failed error_type=%s", type(error).__name__)
        raise HTTPException(
            status_code=503,
            detail="Database connection unavailable",
        )
