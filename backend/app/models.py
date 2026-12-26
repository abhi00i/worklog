from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy import (CheckConstraint, Date, DateTime, ForeignKey, Index, Numeric, String,
                        Text, Time, UniqueConstraint, func)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base

ROLES = ("employee", "admin")
CATEGORIES = ("GSTR-1", "GSTR-3B", "GST", "TDS", "Income Tax", "Accounting", "Audit",
              "Scanning", "Data Entry", "Certifications", "Other")
WORK_STATUSES = ("In Progress", "Completed", "Pending")
# NULL review_status = saved draft, not yet submitted
REVIEW_STATUSES = ("Submitted", "Approved", "Correction Requested")


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def ts(**kw):
    return mapped_column(DateTime(timezone=True), **kw)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (CheckConstraint(_in("role", ROLES), name="ck_users_role"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[str] = mapped_column(String(30), unique=True)
    email: Mapped[str | None] = mapped_column(String(200), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str] = mapped_column(String(300))
    role: Mapped[str] = mapped_column(String(20))
    is_active: Mapped[bool] = mapped_column(default=True)
    muted: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    token_version: Mapped[int] = mapped_column(default=0)
    created_at: Mapped[datetime] = ts(server_default=func.now())


class Client(Base):
    __tablename__ = "clients"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200), unique=True)
    is_archived: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = ts(server_default=func.now())


class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = (
        CheckConstraint(_in("category", CATEGORIES), name="ck_tasks_category"),
        CheckConstraint(_in("work_status", WORK_STATUSES), name="ck_tasks_work_status"),
        CheckConstraint(_in("review_status", REVIEW_STATUSES), name="ck_tasks_review_status"),
        CheckConstraint("minutes BETWEEN 1 AND 1440", name="ck_tasks_minutes"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    employee_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    client_id: Mapped[int] = mapped_column(ForeignKey("clients.id"), index=True)
    assignment_id: Mapped[int | None] = mapped_column(ForeignKey("assignments.id"))
    category: Mapped[str] = mapped_column(String(30))
    description: Mapped[str] = mapped_column(Text)
    work_date: Mapped[date] = mapped_column(Date, index=True)
    minutes: Mapped[int]
    work_status: Mapped[str] = mapped_column(String(20))
    remarks: Mapped[str] = mapped_column(Text, default="")
    review_status: Mapped[str | None] = mapped_column(String(30), index=True)
    review_comment: Mapped[str | None] = mapped_column(Text)
    version: Mapped[int] = mapped_column(default=1)
    created_at: Mapped[datetime] = ts(server_default=func.now())
    updated_at: Mapped[datetime] = ts(server_default=func.now(), onupdate=func.now())
    updated_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    submitted_at: Mapped[datetime | None] = ts()
    reviewed_at: Mapped[datetime | None] = ts()
    reviewed_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))

    employee: Mapped[User] = relationship(foreign_keys=[employee_id], lazy="joined")
    reviewed_by: Mapped[User | None] = relationship(foreign_keys=[reviewed_by_id], lazy="joined")
    client: Mapped[Client] = relationship(lazy="joined")


class TaskRevision(Base):
    """Immutable snapshot of a task's content, one per version."""
    __tablename__ = "task_revisions"
    __table_args__ = (UniqueConstraint("task_id", "version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id"), index=True)
    version: Mapped[int]
    snapshot: Mapped[dict] = mapped_column(JSONB)
    edited_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = ts(server_default=func.now())
    edited_by: Mapped[User] = relationship(lazy="joined")


class TaskEvent(Base):
    """Immutable timeline: created, edited, submitted, approved, correction requested."""
    __tablename__ = "task_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id"), index=True)
    action: Mapped[str] = mapped_column(String(30))
    actor_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    comment: Mapped[str | None] = mapped_column(Text)
    version: Mapped[int]
    created_at: Mapped[datetime] = ts(server_default=func.now())
    actor: Mapped[User] = relationship(lazy="joined")


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(60))
    entity_type: Mapped[str] = mapped_column(String(30))
    entity_id: Mapped[int | None]
    details: Mapped[dict] = mapped_column(JSONB, default=dict)
    ip: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = ts(server_default=func.now())


PRIORITIES = ("Low", "Medium", "High", "Urgent")
PROGRESS = ("Not Started", "In Progress", "Completed")
EVENT_KINDS = ("statutory", "firm", "personal", "note")
RECURRENCE = ("none", "monthly", "annual")
FOLLOW_UP = ("Pending", "Contacted", "Payment Promised", "Escalated", "Closed")


class FirmSetting(Base):
    __tablename__ = "firm_settings"
    id: Mapped[int] = mapped_column(primary_key=True)
    reporting_time: Mapped[time] = mapped_column(Time, default=time(10, 0))


class Assignment(Base):
    __tablename__ = "assignments"
    __table_args__ = (
        CheckConstraint(_in("priority", PRIORITIES), name="ck_assign_priority"),
        CheckConstraint(_in("status", PROGRESS), name="ck_assign_status"),
        CheckConstraint(_in("review_status", REVIEW_STATUSES), name="ck_assign_review"),
        CheckConstraint(_in("category", CATEGORIES), name="ck_assign_category"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    employee_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    client_id: Mapped[int] = mapped_column(ForeignKey("clients.id"))
    category: Mapped[str] = mapped_column(String(30))
    title: Mapped[str] = mapped_column(String(200))
    instructions: Mapped[str] = mapped_column(Text, default="")
    deadline: Mapped[date] = mapped_column(Date, index=True)
    priority: Mapped[str] = mapped_column(String(10))
    status: Mapped[str] = mapped_column(String(20), default="Not Started")
    remarks: Mapped[str] = mapped_column(Text, default="")
    review_status: Mapped[str | None] = mapped_column(String(30))
    review_comment: Mapped[str | None] = mapped_column(Text)
    submitted_at: Mapped[datetime | None] = ts()
    cancelled_at: Mapped[datetime | None] = ts()
    created_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = ts(server_default=func.now())
    updated_at: Mapped[datetime] = ts(server_default=func.now(), onupdate=func.now())
    version: Mapped[int] = mapped_column(default=1)
    employee: Mapped[User] = relationship(foreign_keys=[employee_id], lazy="joined")
    client: Mapped[Client] = relationship(lazy="joined")


class Attendance(Base):
    __tablename__ = "attendance"
    __table_args__ = (UniqueConstraint("employee_id", "day", name="uq_attendance_day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    employee_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    day: Mapped[date] = mapped_column(Date, index=True)
    present: Mapped[bool]
    regular: Mapped[bool]
    arrival: Mapped[time | None] = mapped_column(Time)
    remarks: Mapped[str] = mapped_column(String(500), default="")
    created_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    updated_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = ts(server_default=func.now())
    updated_at: Mapped[datetime] = ts(server_default=func.now(), onupdate=func.now())


class Event(Base):
    __tablename__ = "events"
    __table_args__ = (CheckConstraint(_in("kind", EVENT_KINDS), name="ck_event_kind"),
                      CheckConstraint(_in("recurrence", RECURRENCE), name="ck_event_recur"))
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(12))
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    remarks: Mapped[str] = mapped_column(Text, default="")
    day: Mapped[date] = mapped_column(Date)
    recurrence: Mapped[str] = mapped_column(String(10), default="none")
    moved: Mapped[dict] = mapped_column(JSONB, default=dict)  # original date -> new date
    done: Mapped[list] = mapped_column(JSONB, default=list)   # completed occurrence dates
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    archived_at: Mapped[datetime | None] = ts()
    created_at: Mapped[datetime] = ts(server_default=func.now())
    owner: Mapped[User] = relationship(lazy="joined")


class Invoice(Base):
    __tablename__ = "invoices"
    __table_args__ = (CheckConstraint("amount > 0", name="ck_invoice_amount"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    client_id: Mapped[int] = mapped_column(ForeignKey("clients.id"))
    number: Mapped[str] = mapped_column(String(60))
    invoice_date: Mapped[date] = mapped_column(Date)
    due_date: Mapped[date] = mapped_column(Date)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    assigned_to_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    follow_up: Mapped[str] = mapped_column(String(30), default="Pending")
    archived_at: Mapped[datetime | None] = ts()
    created_at: Mapped[datetime] = ts(server_default=func.now())
    client: Mapped[Client] = relationship(lazy="joined")
    assigned_to: Mapped[User | None] = relationship(lazy="joined")
    receipts: Mapped[list["Receipt"]] = relationship(lazy="selectin", order_by="Receipt.id")
    notes: Mapped[list["FollowUp"]] = relationship(lazy="selectin", order_by="FollowUp.id")


Index("uq_invoice_number", func.lower(Invoice.number), unique=True)


class Receipt(Base):
    __tablename__ = "receipts"
    __table_args__ = (CheckConstraint("amount > 0", name="ck_receipt_amount"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    invoice_id: Mapped[int] = mapped_column(ForeignKey("invoices.id"), index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    received_on: Mapped[date] = mapped_column(Date)
    note: Mapped[str] = mapped_column(String(500), default="")
    recorded_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    reversed_at: Mapped[datetime | None] = ts()
    created_at: Mapped[datetime] = ts(server_default=func.now())


class FollowUp(Base):
    __tablename__ = "follow_ups"
    id: Mapped[int] = mapped_column(primary_key=True)
    invoice_id: Mapped[int] = mapped_column(ForeignKey("invoices.id"), index=True)
    author_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    status: Mapped[str] = mapped_column(String(30))
    remarks: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = ts(server_default=func.now())
    author: Mapped[User] = relationship(lazy="joined")


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (UniqueConstraint("user_id", "key", name="uq_notification_key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    topic: Mapped[str] = mapped_column(String(20))
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(String(500))
    url: Mapped[str] = mapped_column(String(200))
    key: Mapped[str | None] = mapped_column(String(80))
    read_at: Mapped[datetime | None] = ts()
    created_at: Mapped[datetime] = ts(server_default=func.now())


class PushSubscription(Base):
    __tablename__ = "push_subscriptions"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    endpoint: Mapped[str] = mapped_column(String(1000), unique=True)
    p256dh: Mapped[str] = mapped_column(String(200))
    auth: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = ts(server_default=func.now())


class PushKey(Base):
    __tablename__ = "push_keys"
    id: Mapped[int] = mapped_column(primary_key=True)
    private: Mapped[str] = mapped_column(String(100))
    public: Mapped[str] = mapped_column(String(120))
