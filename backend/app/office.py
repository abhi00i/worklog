"""Task allotment, attendance, calendar and firm settings."""
import calendar
from datetime import date, time, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .config import office_today
from .db import get_db
from .models import (CATEGORIES, EVENT_KINDS, PRIORITIES, PROGRESS, RECURRENCE, Assignment,
                     Attendance, Client, Event, FirmSetting, Invoice, User)
from .notify import admins, everyone, notify
from .schemas_base import In
from .security import audit, current_user, require_admin

router = APIRouter(prefix="/api", tags=["office"])


def plain(row) -> dict:
    """JSON-safe copy of a row, stored in the audit log as the previous version."""
    out = {}
    for c in row.__table__.columns:
        v = getattr(row, c.name)
        out[c.name] = v if isinstance(v, (int, str, bool, dict, list, type(None))) else str(v)
    return out


# ---------- settings ----------

def firm(db: Session) -> FirmSetting:
    row = db.get(FirmSetting, 1)
    if not row:
        row = FirmSetting(id=1, reporting_time=time(10, 0))
        db.add(row)
        db.flush()
    return row


class SettingsIn(In):
    reporting_time: time


@router.get("/settings")
def get_settings(db: Session = Depends(get_db), user: User = Depends(current_user)):
    row = db.get(FirmSetting, 1)
    return {"reporting_time": (row.reporting_time if row else time(10, 0)).strftime("%H:%M")}


@router.put("/settings", status_code=204)
def put_settings(body: SettingsIn, request: Request, db: Session = Depends(get_db),
                 admin: User = Depends(require_admin)):
    row = firm(db)
    audit(db, request, admin.id, "settings.updated", "settings", 1, before=plain(row))
    row.reporting_time = body.reporting_time
    db.commit()


# ---------- task allotment ----------

class AssignmentBase(In):
    client_id: int
    category: Literal[CATEGORIES]
    title: str = Field(min_length=3, max_length=200)
    instructions: str = Field(default="", max_length=4000)
    deadline: date
    priority: Literal[PRIORITIES]


class AssignmentCreate(AssignmentBase):
    employee_ids: list[int] = Field(min_length=1, max_length=50)
    via: Literal["form", "voice"] = "form"


class AssignmentEdit(AssignmentBase):
    employee_id: int
    version: int


class ProgressIn(In):
    version: int
    status: Literal[PROGRESS]
    remarks: str = Field(default="", max_length=2000)
    submit: bool = False


class DecisionIn(In):
    version: int
    approve: bool
    comment: str = Field(default="", max_length=2000)


class VersionOnly(In):
    version: int


def assignment_out(a: Assignment) -> dict:
    return {**plain(a), "employee": a.employee.name, "client": a.client.name,
            "cancelled": a.cancelled_at is not None}


def get_assignment(db: Session, user: User, aid: int, version: int) -> Assignment:
    a = db.scalars(select(Assignment).where(Assignment.id == aid)
                   .with_for_update(of=Assignment)).unique().one_or_none()
    if not a or (user.role != "admin" and a.employee_id != user.id):
        raise HTTPException(404, "Task not found")
    if a.version != version:
        raise HTTPException(409, "This task changed since you opened it. Refresh and retry.")
    if a.cancelled_at:
        raise HTTPException(409, "This assignment was cancelled")
    return a


def active_employee(db: Session, user_id: int) -> User:
    u = db.get(User, user_id)
    if not u or u.role != "employee" or not u.is_active:
        raise HTTPException(422, "Select an active employee")
    return u


def check_client(db: Session, client_id: int) -> None:
    c = db.get(Client, client_id)
    if not c or c.is_archived:
        raise HTTPException(422, "Select an active client")


def change(db, request, user, a: Assignment, action: str) -> None:
    """Call before modifying: keeps the previous version."""
    audit(db, request, user.id, f"assignment.{action}", "assignment", a.id, before=plain(a))
    a.version += 1


@router.get("/assignments")
def list_assignments(db: Session = Depends(get_db), user: User = Depends(current_user),
                     employee_id: int | None = None):
    q = select(Assignment).order_by(Assignment.deadline, Assignment.id)
    if user.role != "admin":
        q = q.where(Assignment.employee_id == user.id)
    elif employee_id:
        q = q.where(Assignment.employee_id == employee_id)
    return [assignment_out(a) for a in db.scalars(q).unique()]


@router.post("/assignments", status_code=201)
def create_assignments(body: AssignmentCreate, request: Request, db: Session = Depends(get_db),
                       admin: User = Depends(require_admin)):
    check_client(db, body.client_id)
    for eid in dict.fromkeys(body.employee_ids):
        active_employee(db, eid)
        a = Assignment(employee_id=eid, created_by_id=admin.id,
                       **body.model_dump(exclude={"employee_ids", "via"}))
        db.add(a)
        db.flush()
        audit(db, request, admin.id, "assignment.created", "assignment", a.id, after=plain(a),
              via=body.via)
        notify(db, [eid], "task", "New task assigned",
               f"{a.title}, due {a.deadline:%d %b} ({a.priority})", "/allotment")
    db.commit()
    return {"created": len(set(body.employee_ids))}


@router.put("/assignments/{aid}", status_code=204)
def edit_assignment(aid: int, body: AssignmentEdit, request: Request,
                    db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    a = get_assignment(db, admin, aid, body.version)
    if body.client_id != a.client_id:
        check_client(db, body.client_id)
    moved = body.employee_id != a.employee_id
    if moved:
        active_employee(db, body.employee_id)
    change(db, request, admin, a, "reassigned" if moved else "edited")
    changed = [label for field, label in (("deadline", "Deadline"), ("priority", "Priority"))
               if getattr(a, field) != getattr(body, field)]
    previous = a.employee_id
    for k, v in body.model_dump(exclude={"version"}).items():
        setattr(a, k, v)
    note = f"{a.title}, due {a.deadline:%d %b} ({a.priority})"
    if moved:
        notify(db, [a.employee_id], "task", "Task reassigned to you", note, "/allotment")
        notify(db, [previous], "task", "Task moved to a colleague", a.title, "/allotment")
    else:
        title = f"{' and '.join(changed)} changed" if changed else "Task updated"
        notify(db, [a.employee_id], "task", title, note, "/allotment")
    if moved:
        a.status, a.remarks, a.review_status, a.review_comment = "Not Started", "", None, None
        a.submitted_at = None
    db.commit()


@router.post("/assignments/{aid}/cancel", status_code=204)
def cancel(aid: int, body: VersionOnly, request: Request, db: Session = Depends(get_db),
           admin: User = Depends(require_admin)):
    a = get_assignment(db, admin, aid, body.version)
    change(db, request, admin, a, "cancelled")
    a.cancelled_at = func.now()
    notify(db, [a.employee_id], "task", "Task cancelled", a.title, "/allotment")
    db.commit()


@router.post("/assignments/{aid}/progress", status_code=204)
def progress(aid: int, body: ProgressIn, request: Request, db: Session = Depends(get_db),
             user: User = Depends(current_user)):
    a = get_assignment(db, user, aid, body.version)
    if user.role != "employee":
        raise HTTPException(403, "Only the assigned employee updates progress")
    if a.review_status in ("Submitted", "Approved"):
        raise HTTPException(409, f"This task is {a.review_status.lower()} and locked")
    if body.submit and body.status != "Completed":
        raise HTTPException(422, "Mark the task Completed before submitting it")
    change(db, request, user, a, "submitted" if body.submit else "progress")
    a.status, a.remarks = body.status, body.remarks
    if body.submit:
        a.review_status, a.submitted_at = "Submitted", func.now()
        notify(db, admins(db), "review", "Task submitted for review",
               f"{user.name}: {a.title}", "/allotment")
    db.commit()


@router.post("/assignments/{aid}/review", status_code=204)
def review(aid: int, body: DecisionIn, request: Request, db: Session = Depends(get_db),
           admin: User = Depends(require_admin)):
    a = get_assignment(db, admin, aid, body.version)
    if a.review_status != "Submitted":
        raise HTTPException(409, "Only submitted tasks can be reviewed")
    if not body.approve and len(body.comment) < 3:
        raise HTTPException(422, "Explain what needs correcting")
    change(db, request, admin, a, "approved" if body.approve else "correction_requested")
    a.review_status = "Approved" if body.approve else "Correction Requested"
    a.review_comment = body.comment or None
    if not body.approve:
        a.status = "In Progress"
    notify(db, [a.employee_id], "review",
           "Task approved" if body.approve else "Correction requested",
           f"{a.title}. {body.comment}".strip(), "/allotment")
    db.commit()


@router.get("/assignments/{aid}/history")
def history(aid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    a = db.get(Assignment, aid)
    if not a or (user.role != "admin" and a.employee_id != user.id):
        raise HTTPException(404, "Task not found")
    from .models import AuditLog
    rows = db.execute(select(AuditLog, User.name).join(User, User.id == AuditLog.actor_id)
                      .where(AuditLog.entity_type == "assignment", AuditLog.entity_id == aid)
                      .order_by(AuditLog.id)).all()
    out = []
    for log, name in rows:
        before = log.details.get("before", {})
        if user.role != "admin" and before and before.get("employee_id") != user.id:
            before = {}  # a previous assignee's remarks stay private
        out.append({"at": log.created_at, "by": name, "action": log.action.split(".")[1],
                    "previous": {k: before.get(k) for k in
                                 ("title", "status", "deadline", "remarks")} if before else None})
    return out


# ---------- attendance ----------

class Mark(In):
    employee_id: int
    present: bool
    regular: bool = True
    arrival: time | None = None
    remarks: str = Field(default="", max_length=500)


class AttendanceIn(In):
    day: date
    marks: list[Mark] = Field(min_length=1, max_length=100)


@router.put("/attendance")
def save_attendance(body: AttendanceIn, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    if body.day > office_today():
        raise HTTPException(422, "Attendance cannot be marked for a future date")
    reporting = firm(db).reporting_time
    db.execute(select(func.pg_advisory_xact_lock(727002)))
    saved = 0
    for m in {m.employee_id: m for m in body.marks}.values():
        who = db.get(User, m.employee_id)
        if not who or who.role != "employee":
            raise HTTPException(422, "Unknown employee")
        if m.present and not m.regular and not m.arrival:
            raise HTTPException(422, f"Enter the arrival time for {who.name}")
        regular = m.present and m.regular
        row = db.scalar(select(Attendance).where(Attendance.employee_id == who.id,
                                                 Attendance.day == body.day))
        arrival = None if not m.present else (
            (row.arrival if row and row.present and row.regular else reporting)
            if regular else m.arrival)
        new = {"present": m.present, "regular": regular, "arrival": arrival,
               "remarks": m.remarks}
        if row:
            if all(getattr(row, k) == v for k, v in new.items()):
                continue
            audit(db, request, admin.id, "attendance.edited", "attendance", row.id,
                  before=plain(row))
            for k, v in new.items():
                setattr(row, k, v)
            row.updated_by_id = admin.id
        else:
            row = Attendance(employee_id=who.id, day=body.day, created_by_id=admin.id,
                             updated_by_id=admin.id, **new)
            db.add(row)
            db.flush()
            audit(db, request, admin.id, "attendance.created", "attendance", row.id)
        saved += 1
    db.commit()
    return {"saved": saved}


def attendance_rows(db: Session, user: User, start: date, end: date,
                    employee_id: int | None = None) -> list[dict]:
    q = (select(Attendance, User.name).join(User, User.id == Attendance.employee_id)
         .where(Attendance.day.between(start, end)).order_by(Attendance.day, User.name))
    if user.role != "admin":
        q = q.where(Attendance.employee_id == user.id)
    elif employee_id:
        q = q.where(Attendance.employee_id == employee_id)
    return [{"employee_id": r.employee_id, "employee": name, "day": r.day.isoformat(),
             "present": r.present, "regular": r.regular,
             "arrival": r.arrival.strftime("%H:%M") if r.arrival else None,
             "remarks": r.remarks} for r, name in db.execute(q)]


@router.get("/attendance")
def get_attendance(start: date, end: date, employee_id: int | None = None,
                   db: Session = Depends(get_db), user: User = Depends(current_user)):
    if (end - start).days > 370:
        raise HTTPException(422, "Choose a range of one year or less")
    return attendance_rows(db, user, start, end, employee_id)


# ---------- calendar ----------

class EventIn(In):
    kind: Literal[EVENT_KINDS]
    title: str = Field(min_length=2, max_length=200)
    description: str = Field(default="", max_length=2000)
    remarks: str = Field(default="", max_length=2000)
    day: date
    recurrence: Literal[RECURRENCE] = "none"


class OccurrenceIn(In):
    original: date
    new_day: date | None = None
    done: bool | None = None


def occurrences(e: Event, start: date, end: date):
    """Yields (original date, shown date) within the range."""
    if e.recurrence == "none":
        dates = [e.day]
    else:
        dates = []
        y, m = max(start - timedelta(days=62), e.day).year, max(
            start - timedelta(days=62), e.day).month
        while date(y, m, 1) <= end + timedelta(days=62):
            if e.recurrence == "monthly" or m == e.day.month:
                d = date(y, m, min(e.day.day, calendar.monthrange(y, m)[1]))
                if d >= e.day:
                    dates.append(d)
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    seen = set(dates) | {date.fromisoformat(k) for k in e.moved}
    for original in sorted(seen):
        shown = date.fromisoformat(e.moved.get(original.isoformat(), original.isoformat()))
        if start <= shown <= end:
            yield original, shown


def visible_events(user: User):
    q = select(Event).where(Event.archived_at.is_(None))
    if user.role != "admin":
        q = q.where(or_(Event.kind != "personal", Event.owner_id == user.id))
    return q


def can_edit(user: User, e: Event) -> bool:
    if e.kind in ("statutory", "firm"):
        return user.role == "admin"
    if e.kind == "note":
        return user.role == "admin" or e.owner_id == user.id
    return e.owner_id == user.id


def calendar_items(db: Session, user: User, start: date, end: date) -> list[dict]:
    items = []
    for e in db.scalars(visible_events(user)).unique():
        for original, shown in occurrences(e, start, end):
            items.append({"id": e.id, "kind": e.kind, "title": e.title,
                          "description": e.description, "remarks": e.remarks,
                          "date": shown.isoformat(), "original": original.isoformat(),
                          "day": e.day.isoformat(), "recurrence": e.recurrence,
                          "owner": e.owner.name, "done": original.isoformat() in e.done,
                          "editable": can_edit(user, e)})
    q = select(Assignment).where(Assignment.cancelled_at.is_(None),
                                 Assignment.deadline.between(start, end))
    if user.role != "admin":
        q = q.where(Assignment.employee_id == user.id)
    for a in db.scalars(q).unique():
        items.append({"id": a.id, "kind": "task", "title": f"{a.title} ({a.client.name})",
                      "date": a.deadline.isoformat(), "owner": a.employee.name,
                      "done": a.status == "Completed", "editable": False})
    return sorted(items, key=lambda i: (i["date"], i["title"]))


@router.get("/calendar")
def get_calendar(start: date, end: date, db: Session = Depends(get_db),
                 user: User = Depends(current_user)):
    if not 0 <= (end - start).days <= 92:
        raise HTTPException(422, "Choose a range of up to three months")
    return calendar_items(db, user, start, end)


def require_kind(user: User, kind: str) -> None:
    if kind in ("statutory", "firm") and user.role != "admin":
        raise HTTPException(403, "Only the CA manages statutory and firm-wide dates")


def get_event(db: Session, user: User, eid: int) -> Event:
    e = db.scalars(visible_events(user).where(Event.id == eid)).unique().one_or_none()
    if not e:
        raise HTTPException(404, "Event not found")
    if not can_edit(user, e):
        raise HTTPException(403, "You cannot change this event")
    return e


@router.post("/events", status_code=201)
def add_event(body: EventIn, request: Request, db: Session = Depends(get_db),
              user: User = Depends(current_user)):
    require_kind(user, body.kind)
    e = Event(owner_id=user.id, **body.model_dump())
    db.add(e)
    db.flush()
    audit(db, request, user.id, "event.created", "event", e.id)
    if e.kind in ("statutory", "firm"):
        notify(db, everyone(db), "calendar", "New calendar reminder",
               f"{e.title} on {e.day:%d %b}", f"/calendar?date={e.day}", actor=user.id)
    db.commit()
    return {"id": e.id}


@router.put("/events/{eid}", status_code=204)
def edit_event(eid: int, body: EventIn, request: Request, db: Session = Depends(get_db),
               user: User = Depends(current_user)):
    e = get_event(db, user, eid)
    require_kind(user, body.kind)
    if body.kind != e.kind:
        raise HTTPException(422, "The type of an event cannot be changed")
    audit(db, request, user.id, "event.edited", "event", e.id, before=plain(e))
    if body.day != e.day or body.recurrence != e.recurrence:
        e.moved, e.done = {}, []
    for k, v in body.model_dump().items():
        setattr(e, k, v)
    db.commit()


@router.post("/events/{eid}/occurrence", status_code=204)
def change_occurrence(eid: int, body: OccurrenceIn, request: Request,
                      db: Session = Depends(get_db), user: User = Depends(current_user)):
    e = get_event(db, user, eid)
    audit(db, request, user.id, "event.occurrence", "event", e.id, before=plain(e))
    key = body.original.isoformat()
    if body.new_day:
        e.moved = {**e.moved, key: body.new_day.isoformat()}
    if body.done is not None:
        e.done = sorted(set(e.done) - {key} | ({key} if body.done else set()))
    db.commit()


@router.post("/events/{eid}/archive", status_code=204)
def archive_event(eid: int, request: Request, db: Session = Depends(get_db),
                  user: User = Depends(current_user)):
    e = get_event(db, user, eid)
    audit(db, request, user.id, "event.archived", "event", e.id)
    e.archived_at = func.now()
    db.commit()


# ---------- dashboard additions ----------

def overview(db: Session, user: User, today: date) -> dict:
    q = select(Assignment).where(Assignment.cancelled_at.is_(None))
    if user.role != "admin":
        q = q.where(Assignment.employee_id == user.id)
    rows = db.scalars(q).unique().all()
    data = {
        "assignments": {
            "total": len(rows),
            "completed": sum(a.status == "Completed" for a in rows),
            "pending": sum(a.status != "Completed" for a in rows),
            "review": sum(a.review_status == "Submitted" for a in rows),
            "correction": sum(a.review_status == "Correction Requested" for a in rows),
            "overdue": sum(a.status != "Completed" and a.deadline < today for a in rows),
        },
        # own reminders, shared dates and approaching deadlines; finished ones drop off
        "reminders": [i for i in calendar_items(db, user, today, today + timedelta(days=14))
                      if not i["done"]][:15],
    }
    if user.role == "admin":
        team = db.scalar(select(func.count()).select_from(User)
                         .where(User.role == "employee", User.is_active))
        marks = db.scalars(select(Attendance).join(User, User.id == Attendance.employee_id)
                           .where(Attendance.day == today, User.is_active)).all()
        data["employees"] = team
        data["attendance"] = {"present": sum(m.present for m in marks),
                              "absent": sum(not m.present for m in marks),
                              "not_marked": team - len(marks)}
        invoices = db.scalars(select(Invoice).where(Invoice.archived_at.is_(None))).unique()
        data["outstanding"] = float(sum(
            i.amount - sum(r.amount for r in i.receipts if not r.reversed_at)
            for i in invoices))
    return data
