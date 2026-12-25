from datetime import datetime, timedelta, timezone

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import AuditLog, User

COOKIE = "worklog_session"
hasher = PasswordHasher()
# verified against when the email is unknown, so response time does not reveal accounts
DUMMY_HASH = hasher.hash("not-a-real-password")


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return hasher.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        return False


def create_token(user: User) -> str:
    exp = datetime.now(timezone.utc) + timedelta(minutes=settings.jwt_expire_minutes)
    return jwt.encode({"sub": str(user.id), "tv": user.token_version, "exp": exp},
                      settings.jwt_secret, algorithm="HS256")


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    unauthorized = HTTPException(401, "Please sign in")
    try:
        data = jwt.decode(request.cookies.get(COOKIE, ""), settings.jwt_secret,
                          algorithms=["HS256"], options={"require": ["exp", "sub", "tv"]})
        user = db.get(User, int(data["sub"]))
    except (jwt.PyJWTError, ValueError):
        raise unauthorized
    if not user or not user.is_active or user.token_version != data["tv"]:
        raise unauthorized
    return user


def require_admin(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(403, "CA/Admin access required")
    return user


def require_employee(user: User = Depends(current_user)) -> User:
    if user.role != "employee":
        raise HTTPException(403, "Only employees record work entries")
    return user


def audit(db: Session, request: Request | None, actor_id: int | None, action: str,
          entity_type: str, entity_id: int | None = None, **details) -> None:
    ip = request.client.host if request and request.client else None
    db.add(AuditLog(actor_id=actor_id, action=action, entity_type=entity_type,
                    entity_id=entity_id, details=details, ip=ip))
