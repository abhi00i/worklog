from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .db import get_db
from .notify import admins, notify
from .models import Assignment, Client, Task, TaskEvent, TaskRevision, User
from .schemas import (ReviewIn, TaskCreate, TaskDetail, TaskOut, TaskPage, TaskUpdate,
                      VersionIn)
from .security import audit, current_user, require_admin, require_employee

router = APIRouter(prefix="/api/tasks", tags=["tasks"])

CONTENT = ("assignment_id", "client_id", "category", "description", "work_date", "minutes", "work_status",
           "remarks")
SORTS = {"work_date": Task.work_date, "minutes": Task.minutes, "updated_at": Task.updated_at,
         "category": Task.category}


def visible_task(db: Session, user: User, task_id: int, lock: bool = False) -> Task:
    """Employees see only their own tasks (404, so ids cannot be probed). The CA sees
    tasks once submitted at least once; unsubmitted drafts stay private."""
    stmt = select(Task).where(Task.id == task_id)
    if lock:
        stmt = stmt.with_for_update(of=Task)
    task = db.scalars(stmt).unique().one_or_none()
    if (not task or (user.role == "employee" and task.employee_id != user.id)
            or (user.role == "admin" and task.review_status is None)):
        raise HTTPException(404, "Task not found")
    return task


def check_version(task: Task, version: int) -> None:
    if task.version != version:
        raise HTTPException(409, "This task changed since you opened it. Refresh and retry.")


def check_client(db: Session, client_id: int, current: int | None = None) -> None:
    client = db.get(Client, client_id)
    if not client or (client.is_archived and client_id != current):
        raise HTTPException(422, "Select an active client")


def check_assignment(db: Session, user: User, assignment_id: int | None) -> None:
    if assignment_id:
        row = db.get(Assignment, assignment_id)
        if not row or row.employee_id != user.id:
            raise HTTPException(422, "That assigned task is not yours")


def snapshot(db: Session, task: Task, user: User) -> None:
    data = {k: getattr(task, k) for k in CONTENT}
    data["work_date"] = task.work_date.isoformat()
    data["client_name"] = db.get(Client, task.client_id).name
    db.add(TaskRevision(task_id=task.id, version=task.version, snapshot=data,
                        edited_by_id=user.id))


def record(db: Session, request: Request, task: Task, user: User, action: str,
           comment: str | None = None) -> None:
    db.add(TaskEvent(task_id=task.id, action=action, actor_id=user.id, comment=comment,
                     version=task.version))
    audit(db, request, user.id, f"task.{action}", "task", task.id, version=task.version)
    note = f"{task.category}, {task.work_date:%d %b}" + (f": {comment}" if comment else "")
    if action in ("submitted", "resubmitted"):
        notify(db, admins(db), "review", "Work submitted for review",
               f"{user.name}: {note}", f"/tasks/{task.id}", actor=user.id)
    elif action in ("approved", "correction_requested"):
        notify(db, [task.employee_id], "review",
               "Work approved" if action == "approved" else "Correction requested",
               note, f"/tasks/{task.id}", actor=user.id)


def mark_submitted(db: Session, request: Request, task: Task, user: User) -> None:
    action = "resubmitted" if task.review_status == "Correction Requested" else "submitted"
    task.review_status = "Submitted"
    task.submitted_at = func.now()
    record(db, request, task, user, action)


def finish(db: Session, task: Task) -> Task:
    db.commit()
    db.refresh(task)
    return task


@router.get("", response_model=TaskPage)
def list_tasks(
    db: Session = Depends(get_db), user: User = Depends(current_user),
    employee_id: int | None = None, client_id: int | None = None, category: str | None = None,
    work_status: str | None = None, review_status: str | None = None,
    date_from: date | None = None, date_to: date | None = None,
    q: str = Query("", max_length=200), sort: str = "work_date", order: str = "desc",
    limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0),
):
    where = []
    if user.role == "employee":
        where.append(Task.employee_id == user.id)
    else:
        where.append(Task.review_status.is_not(None))
        if employee_id:
            where.append(Task.employee_id == employee_id)
    if work_status == "Open":  # pending or in progress
        where.append(Task.work_status != "Completed")
        work_status = None
    for column, value in ((Task.client_id, client_id), (Task.category, category),
                          (Task.work_status, work_status)):
        if value:
            where.append(column == value)
    if review_status == "Draft":
        where.append(Task.review_status.is_(None))
    elif review_status:
        where.append(Task.review_status == review_status)
    if date_from:
        where.append(Task.work_date >= date_from)
    if date_to:
        where.append(Task.work_date <= date_to)
    if q.strip():
        term = q.strip()
        where.append(or_(Task.description.icontains(term, autoescape=True),
                         Task.remarks.icontains(term, autoescape=True),
                         Task.client.has(Client.name.icontains(term, autoescape=True))))
    column = SORTS.get(sort, Task.work_date)
    direction = column.asc() if order == "asc" else column.desc()
    total = db.scalar(select(func.count()).select_from(Task).where(*where))
    items = db.scalars(select(Task).where(*where).order_by(direction, Task.id.desc())
                       .limit(limit).offset(offset)).unique().all()
    return {"items": items, "total": total}


@router.post("", response_model=TaskOut, status_code=201)
def create_task(body: TaskCreate, request: Request, db: Session = Depends(get_db),
                user: User = Depends(require_employee)):
    check_client(db, body.client_id)
    check_assignment(db, user, body.assignment_id)
    task = Task(employee_id=user.id, updated_by_id=user.id,
                **body.model_dump(include=set(CONTENT)))
    db.add(task)
    db.flush()
    snapshot(db, task, user)
    record(db, request, task, user, "created")
    if body.submit:
        mark_submitted(db, request, task, user)
    return finish(db, task)


@router.get("/{task_id}", response_model=TaskDetail)
def get_task(task_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    task = visible_task(db, user, task_id)
    events = db.scalars(select(TaskEvent).where(TaskEvent.task_id == task.id)
                        .order_by(TaskEvent.id)).all()
    revisions = db.scalars(select(TaskRevision).where(TaskRevision.task_id == task.id)
                           .order_by(TaskRevision.version.desc())).all()
    return TaskDetail(**TaskOut.model_validate(task).model_dump(),
                      events=events, revisions=revisions)


def editable(task: Task) -> None:
    if task.review_status not in (None, "Correction Requested"):
        raise HTTPException(409, f"A task that is {task.review_status.lower()} is locked")


@router.put("/{task_id}", response_model=TaskOut)
def update_task(task_id: int, body: TaskUpdate, request: Request,
                db: Session = Depends(get_db), user: User = Depends(require_employee)):
    task = visible_task(db, user, task_id, lock=True)
    check_version(task, body.version)
    editable(task)
    check_client(db, body.client_id, current=task.client_id)
    check_assignment(db, user, body.assignment_id)
    changes = body.model_dump(include=set(CONTENT))
    if any(getattr(task, k) != v for k, v in changes.items()):
        for k, v in changes.items():
            setattr(task, k, v)
        task.version += 1
        task.updated_by_id = user.id
        db.flush()
        snapshot(db, task, user)
        record(db, request, task, user, "edited")
    if body.submit:
        mark_submitted(db, request, task, user)
    return finish(db, task)


@router.post("/{task_id}/submit", response_model=TaskOut)
def submit_task(task_id: int, body: VersionIn, request: Request,
                db: Session = Depends(get_db), user: User = Depends(require_employee)):
    task = visible_task(db, user, task_id, lock=True)
    check_version(task, body.version)
    editable(task)
    mark_submitted(db, request, task, user)
    return finish(db, task)


def review(db, request, user, task_id, body: ReviewIn, status: str, action: str):
    task = visible_task(db, user, task_id, lock=True)
    check_version(task, body.version)
    if task.review_status != "Submitted":
        raise HTTPException(409, "Only submitted tasks can be reviewed")
    task.review_status = status
    task.review_comment = body.comment or None
    task.reviewed_by_id = user.id
    task.reviewed_at = func.now()
    record(db, request, task, user, action, body.comment or None)
    return finish(db, task)


@router.post("/{task_id}/approve", response_model=TaskOut)
def approve(task_id: int, body: ReviewIn, request: Request, db: Session = Depends(get_db),
            user: User = Depends(require_admin)):
    return review(db, request, user, task_id, body, "Approved", "approved")


@router.post("/{task_id}/request-correction", response_model=TaskOut)
def request_correction(task_id: int, body: ReviewIn, request: Request,
                       db: Session = Depends(get_db), user: User = Depends(require_admin)):
    if len(body.comment) < 3:
        raise HTTPException(422, "A comment explaining the correction is required")
    return review(db, request, user, task_id, body, "Correction Requested",
                  "correction_requested")
