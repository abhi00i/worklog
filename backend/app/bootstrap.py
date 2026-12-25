"""Creates the first CA account from ADMIN_EMAIL / ADMIN_PASSWORD when there are no users."""
import os

from sqlalchemy import func, select

from .db import SessionLocal
from .models import User
from .security import audit, hasher


def main() -> None:
    email = os.environ.get("ADMIN_EMAIL", "").strip().lower()
    password = os.environ.get("ADMIN_PASSWORD", "")
    with SessionLocal() as db:
        if db.scalar(select(func.count()).select_from(User)):
            return
        if not email or len(password) < 10:
            print("No users yet: set ADMIN_EMAIL and ADMIN_PASSWORD (10+ characters)")
            return
        row = User(email=email, name="CA Admin", role="admin", password_hash=hasher.hash(password))
        db.add(row)
        db.flush()
        audit(db, None, None, "bootstrap.admin", "user", row.id)
        db.commit()
        print("First CA account created")


if __name__ == "__main__":
    main()
