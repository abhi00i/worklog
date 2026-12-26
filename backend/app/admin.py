from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .db import get_db
from .models import PushSubscription, Client, User
from .security import audit, hasher, require_admin

router = APIRouter(prefix="/api", tags=["admin"], dependencies=[Depends(require_admin)])


class EmployeeIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=2, max_length=120)
    user_id: str = Field(pattern=r"^[A-Za-z0-9._-]{3,30}$")
    password: str = Field(min_length=10, max_length=200)


class PasswordIn(BaseModel):
    password: str = Field(min_length=10, max_length=200)


class ActiveIn(BaseModel):
    active: bool


class ClientsIn(BaseModel):
    names: list[str] = Field(min_length=1, max_length=500)


def employee(db: Session, user_id: int) -> User:
    row = db.get(User, user_id)
    if not row or row.role != "employee":
        raise HTTPException(404, "Employee not found")
    return row


@router.get("/employees")
def list_employees(db: Session = Depends(get_db)):
    rows = db.scalars(select(User).where(User.role == "employee").order_by(User.name)).all()
    return [{"id": u.id, "name": u.name, "user_id": u.user_id, "active": u.is_active} for u in rows]


@router.post("/employees", status_code=201)
def add_employee(body: EmployeeIn, request: Request, db: Session = Depends(get_db),
                 admin: User = Depends(require_admin)):
    user_id = body.user_id.upper()
    if db.scalar(select(User).where(User.user_id == user_id)):
        raise HTTPException(409, "That User ID is already taken")
    row = User(name=body.name, user_id=user_id, role="employee",
               password_hash=hasher.hash(body.password))
    db.add(row)
    db.flush()
    audit(db, request, admin.id, "employee.created", "user", row.id)
    db.commit()
    return {"id": row.id}


@router.post("/employees/{user_id}/active", status_code=204)
def set_active(user_id: int, body: ActiveIn, request: Request, db: Session = Depends(get_db),
               admin: User = Depends(require_admin)):
    row = employee(db, user_id)
    row.is_active = body.active
    if not body.active:
        db.execute(delete(PushSubscription).where(PushSubscription.user_id == row.id))
    row.token_version += 1
    audit(db, request, admin.id,
          "employee.activated" if body.active else "employee.deactivated", "user", row.id)
    db.commit()


@router.post("/employees/{user_id}/password", status_code=204)
def reset_password(user_id: int, body: PasswordIn, request: Request,
                   db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    row = employee(db, user_id)
    row.password_hash = hasher.hash(body.password)
    db.execute(delete(PushSubscription).where(PushSubscription.user_id == row.id))
    row.token_version += 1
    audit(db, request, admin.id, "employee.password_reset", "user", row.id)
    db.commit()


@router.post("/clients", status_code=201)
def add_clients(body: ClientsIn, request: Request, db: Session = Depends(get_db),
                admin: User = Depends(require_admin)):
    names = [n.strip() for n in body.names if n.strip()]
    if any(len(n) > 200 for n in names):
        raise HTTPException(422, "A client name is longer than 200 characters")
    existing = {n.lower() for n in db.scalars(select(Client.name))}
    new = []
    for name in names:
        if name.lower() not in existing:
            existing.add(name.lower())
            new.append(Client(name=name))
    db.add_all(new)
    audit(db, request, admin.id, "clients.added", "client", count=len(new))
    db.commit()
    return {"added": len(new), "skipped": len(names) - len(new)}


@router.post("/clients/{client_id}/archived", status_code=204)
def set_archived(client_id: int, body: ActiveIn, request: Request,
                 db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    row = db.get(Client, client_id)
    if not row:
        raise HTTPException(404, "Client not found")
    row.is_archived = not body.active
    audit(db, request, admin.id, "client.restored" if body.active else "client.archived",
          "client", row.id)
    db.commit()
