from datetime import date, datetime

from sqlalchemy import (CheckConstraint, Date, DateTime, ForeignKey, String, Text,
                        UniqueConstraint, func)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base

ROLES = ("employee", "admin")
CATEGORIES = ("GSTR-1", "GSTR-3B", "GST", "TDS", "Income Tax", "Accounting", "Audit",
              "Scanning", "Data Entry", "Other")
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
    email: Mapped[str] = mapped_column(String(200), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str] = mapped_column(String(300))
    role: Mapped[str] = mapped_column(String(20))
    is_active: Mapped[bool] = mapped_column(default=True)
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
