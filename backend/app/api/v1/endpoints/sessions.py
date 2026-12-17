from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.services.account_deletion import delete_account
from app.services.session_service import bearer, clear_session_cookie, current_session_user, end_session

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    request: Request,
    response: Response,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> None:
    end_session(request, response, credentials, db)


@router.delete("/me", status_code=status.HTTP_204_NO_CONTENT)
def delete_my_account(
    request: Request,
    response: Response,
    user: User = Depends(current_session_user),
    db: Session = Depends(get_db),
) -> None:
    """Permanently delete the signed-in patient or partner account and sign it out everywhere."""
    try:
        delete_account(user, db)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    clear_session_cookie(request, response)
