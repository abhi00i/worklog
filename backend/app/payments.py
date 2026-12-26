"""Tracking of client payments. Not a payment gateway."""
from datetime import date
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import office_today
from .db import get_db
from .notify import notify
from .models import FOLLOW_UP, FollowUp, Invoice, Receipt, User
from .office import In, active_employee, check_client, plain
from .security import audit, current_user, require_admin

router = APIRouter(prefix="/api/invoices", tags=["payments"])
Money = Field(gt=0, max_digits=12, decimal_places=2)


class InvoiceIn(In):
    client_id: int
    number: str = Field(min_length=1, max_length=60)
    invoice_date: date
    due_date: date
    amount: Decimal = Money
    assigned_to_id: int | None = None


class ReceiptIn(In):
    amount: Decimal = Money
    received_on: date
    note: str = Field(default="", max_length=500)


class FollowIn(In):
    status: Literal[FOLLOW_UP]
    remarks: str = Field(min_length=2, max_length=2000)


def paid(i: Invoice) -> Decimal:
    return sum((r.amount for r in i.receipts if not r.reversed_at), Decimal(0))


def out(i: Invoice) -> dict:
    balance = i.amount - paid(i)
    status = ("Paid" if balance <= 0 else "Overdue" if i.due_date < office_today()
              else "Partially Paid" if paid(i) else "Unpaid")
    return {"id": i.id, "client_id": i.client_id, "client": i.client.name, "number": i.number,
            "invoice_date": i.invoice_date.isoformat(), "due_date": i.due_date.isoformat(),
            "amount": float(i.amount), "paid": float(paid(i)), "balance": float(balance),
            "status": status, "follow_up": i.follow_up,
            "assigned_to_id": i.assigned_to_id,
            "assigned_to": i.assigned_to.name if i.assigned_to else None,
            "receipts": [{"id": r.id, "amount": float(r.amount), "note": r.note,
                          "received_on": r.received_on.isoformat(),
                          "reversed": r.reversed_at is not None} for r in i.receipts],
            "notes": [{"id": n.id, "by": n.author.name, "status": n.status,
                       "remarks": n.remarks, "at": n.created_at} for n in i.notes]}


def rows(db: Session, user: User) -> list[dict]:
    q = select(Invoice).where(Invoice.archived_at.is_(None)).order_by(Invoice.due_date)
    if user.role != "admin":
        q = q.where(Invoice.assigned_to_id == user.id)
    return [out(i) for i in db.scalars(q).unique()]


def find(db: Session, user: User, iid: int) -> Invoice:
    i = db.scalars(select(Invoice).where(Invoice.id == iid, Invoice.archived_at.is_(None))
                   .with_for_update(of=Invoice)).unique().one_or_none()
    if not i or (user.role != "admin" and i.assigned_to_id != user.id):
        raise HTTPException(404, "Invoice not found")
    return i


def validate(db: Session, body: InvoiceIn, current: Invoice | None) -> None:
    if body.due_date < body.invoice_date:
        raise HTTPException(422, "Due date is before the invoice date")
    if not current or body.client_id != current.client_id:
        check_client(db, body.client_id)
    if body.assigned_to_id and (not current or body.assigned_to_id != current.assigned_to_id):
        active_employee(db, body.assigned_to_id)
    other = db.scalars(select(Invoice.id).where(
        func.lower(Invoice.number) == body.number.lower())).first()
    if other and (not current or other != current.id):
        raise HTTPException(409, "That invoice number already exists")


def assigned(db: Session, i: Invoice) -> None:
    if i.assigned_to_id:
        notify(db, [i.assigned_to_id], "payment", "Follow-up assigned to you",
               f"Invoice {i.number}, due {i.due_date:%d %b}", "/payments")


@router.get("")
def list_invoices(db: Session = Depends(get_db), user: User = Depends(current_user)):
    return rows(db, user)


@router.post("", status_code=201)
def create(body: InvoiceIn, request: Request, db: Session = Depends(get_db),
           admin: User = Depends(require_admin)):
    validate(db, body, None)
    i = Invoice(**body.model_dump())
    db.add(i)
    db.flush()
    audit(db, request, admin.id, "invoice.created", "invoice", i.id, after=plain(i))
    assigned(db, i)
    db.commit()
    return {"id": i.id}


@router.put("/{iid}", status_code=204)
def edit(iid: int, body: InvoiceIn, request: Request, db: Session = Depends(get_db),
         admin: User = Depends(require_admin)):
    i = find(db, admin, iid)
    validate(db, body, i)
    if body.amount < paid(i):
        raise HTTPException(422, "Amount cannot be less than what is already received")
    audit(db, request, admin.id, "invoice.edited", "invoice", i.id, before=plain(i))
    previous = i.assigned_to_id
    for k, v in body.model_dump().items():
        setattr(i, k, v)
    if i.assigned_to_id != previous:
        assigned(db, i)
    db.commit()


@router.post("/{iid}/archive", status_code=204)
def archive(iid: int, request: Request, db: Session = Depends(get_db),
            admin: User = Depends(require_admin)):
    i = find(db, admin, iid)
    audit(db, request, admin.id, "invoice.archived", "invoice", i.id, before=plain(i))
    i.archived_at = func.now()
    db.commit()


@router.post("/{iid}/receipts", status_code=201)
def receive(iid: int, body: ReceiptIn, request: Request, db: Session = Depends(get_db),
            admin: User = Depends(require_admin)):
    i = find(db, admin, iid)  # row lock stops two receipts overpaying together
    if body.amount > i.amount - paid(i):
        raise HTTPException(422, "Receipt is larger than the remaining balance")
    r = Receipt(invoice_id=i.id, recorded_by_id=admin.id, **body.model_dump())
    db.add(r)
    db.flush()
    audit(db, request, admin.id, "receipt.recorded", "invoice", i.id, receipt=r.id,
          amount=str(body.amount))
    db.commit()
    return {"id": r.id}


@router.post("/{iid}/receipts/{rid}/reverse", status_code=204)
def reverse(iid: int, rid: int, request: Request, db: Session = Depends(get_db),
            admin: User = Depends(require_admin)):
    find(db, admin, iid)
    r = db.get(Receipt, rid)
    if not r or r.invoice_id != iid or r.reversed_at:
        raise HTTPException(404, "Receipt not found")
    r.reversed_at = func.now()
    audit(db, request, admin.id, "receipt.reversed", "invoice", iid, receipt=rid)
    db.commit()


@router.post("/{iid}/followups", status_code=201)
def follow(iid: int, body: FollowIn, request: Request, db: Session = Depends(get_db),
           user: User = Depends(current_user)):
    i = find(db, user, iid)
    db.add(FollowUp(invoice_id=i.id, author_id=user.id, **body.model_dump()))
    i.follow_up = body.status
    audit(db, request, user.id, "invoice.follow_up", "invoice", i.id, status=body.status)
    db.commit()
    return {"ok": True}
