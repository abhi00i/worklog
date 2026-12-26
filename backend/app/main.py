import hmac
import time
from collections import defaultdict, deque
from datetime import timedelta
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from . import admin, notify, office, voice, payments, reports, tasks
from .config import office_today, settings
from .db import get_db
from .models import CATEGORIES, WORK_STATUSES, Client, Task, TaskEvent, User
from .schemas import ChangePasswordIn, LoginIn, Ref, SetupIn, TaskOut, UserOut
from .security import (COOKIE, DUMMY_HASH, audit, create_token, current_user, require_admin,
                       hasher, verify_password)

app = FastAPI(title="CA Firm WorkLog", docs_url="/api/docs", openapi_url="/api/openapi.json")
app.include_router(tasks.router)
app.include_router(admin.router)
app.include_router(office.router)
app.include_router(notify.router)
app.include_router(voice.router)
app.include_router(payments.router)
app.include_router(reports.router)

# per-process limiter: 5 failed sign-ins per email+IP in 5 minutes
failures: dict[str, deque] = defaultdict(deque)


@app.middleware("http")
async def guard(request: Request, call_next):
    # CSRF: browsers cannot add a custom header cross-site without a CORS grant (none given)
    if request.method not in ("GET", "HEAD", "OPTIONS") and \
            request.headers.get("x-requested-with") != "worklog":
        return JSONResponse({"detail": "Missing request header"}, 403)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "same-origin"
    if settings.cookie_secure:
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/ping")
def ping():
    # host health checks use this, so they do not keep the database awake
    return {"status": "ok"}


@app.get("/api/health")
def health(db: Session = Depends(get_db)):
    db.execute(text("select 1"))
    return {"status": "ok"}


def set_session(response: Response, user: User) -> None:
    response.set_cookie(COOKIE, create_token(user), httponly=True, samesite="strict",
                        secure=settings.cookie_secure,
                        max_age=settings.jwt_expire_minutes * 60)


@app.post("/api/auth/login", response_model=UserOut)
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    user_id = body.user_id.strip().upper()
    key = f"{user_id}|{request.client.host if request.client else ''}"
    now = time.monotonic()
    for bucket in (failures[key], failures[user_id]):
        while bucket and now - bucket[0] > 300:
            bucket.popleft()
    if len(failures[key]) >= 5 or len(failures[user_id]) >= 20:
        raise HTTPException(429, "Too many attempts. Try again in a few minutes.")
    user = db.scalar(select(User).where(User.user_id == user_id))
    ok = verify_password(user.password_hash if user else DUMMY_HASH, body.password)
    if not (user and ok and user.is_active):
        failures[key].append(now)
        failures[user_id].append(now)
        audit(db, request, user.id if user else None, "auth.login_failed", "user",
              user.id if user else None)
        db.commit()
        raise HTTPException(401, "Incorrect User ID or password")
    failures[key].clear()
    audit(db, request, user.id, "auth.login", "user", user.id)
    db.commit()
    set_session(response, user)
    return user


@app.get("/api/setup")
def setup_state(db: Session = Depends(get_db)):
    return {"needed": not db.scalar(select(func.count()).select_from(User))}


@app.post("/api/setup", response_model=UserOut, status_code=201)
def first_admin(body: SetupIn, request: Request, response: Response,
                db: Session = Depends(get_db)):
    db.execute(text("select pg_advisory_xact_lock(727001)"))  # only one setup can win
    if db.scalar(select(func.count()).select_from(User)):
        raise HTTPException(409, "Setup is already complete")
    recent = failures["setup"]
    now = time.monotonic()
    while recent and now - recent[0] > 300:
        recent.popleft()
    if len(recent) >= 5:
        raise HTTPException(429, "Too many attempts. Try again in a few minutes.")
    if len(settings.setup_code) < 8 or not hmac.compare_digest(
            body.code.encode(), settings.setup_code.encode()):
        recent.append(now)
        raise HTTPException(403, "Wrong setup code (set SETUP_CODE on the server)")
    user = User(user_id=body.user_id.upper(), name=body.name, role="admin",
                password_hash=hasher.hash(body.password))
    db.add(user)
    db.flush()
    audit(db, request, user.id, "setup.first_admin", "user", user.id)
    db.commit()
    set_session(response, user)
    return user


@app.post("/api/auth/password", status_code=204)
def change_password(body: ChangePasswordIn, request: Request, response: Response,
                    db: Session = Depends(get_db), user: User = Depends(current_user)):
    if not verify_password(user.password_hash, body.current):
        raise HTTPException(422, "Current password is wrong")
    user.password_hash = hasher.hash(body.password)
    user.token_version += 1
    audit(db, request, user.id, "auth.password_changed", "user", user.id)
    db.commit()
    set_session(response, user)


@app.post("/api/auth/logout", status_code=204)
def logout(request: Request, response: Response, db: Session = Depends(get_db),
           user: User = Depends(current_user)):
    user.token_version += 1  # revokes every issued token for this user
    audit(db, request, user.id, "auth.logout", "user", user.id)
    db.commit()
    response.delete_cookie(COOKIE)


@app.get("/api/auth/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user


@app.get("/api/lookups")
def lookups(db: Session = Depends(get_db), user: User = Depends(current_user)):
    clients = db.scalars(select(Client).order_by(Client.name)).all()
    employees = db.scalars(select(User).where(User.role == "employee")
                           .order_by(User.name)).all() if user.role == "admin" else []
    return {
        "clients": [{"id": c.id, "name": c.name, "archived": c.is_archived} for c in clients],
        "employees": [Ref.model_validate(e) for e in employees],
        "categories": CATEGORIES,
        "work_statuses": WORK_STATUSES,
        "today": office_today(),
    }


def counts(db: Session, *where) -> dict:
    rows = db.execute(select(Task.review_status, func.count()).where(*where)
                      .group_by(Task.review_status)).all()
    by = {status: n for status, n in rows}
    return {"total": sum(by.values()), "draft": by.get(None, 0),
            "submitted": by.get("Submitted", 0), "approved": by.get("Approved", 0),
            "correction": by.get("Correction Requested", 0)}


def daily(db: Session, today, *where) -> list[dict]:
    start = today - timedelta(days=13)
    rows = db.execute(select(Task.work_date, func.sum(Task.minutes), func.count())
                      .where(Task.work_date >= start, *where).group_by(Task.work_date)).all()
    by = {d: (m, n) for d, m, n in rows}
    days = (start + timedelta(days=i) for i in range(14))
    return [{"date": d, "hours": round(by.get(d, (0, 0))[0] / 60, 2),
             "tasks": by.get(d, (0, 0))[1]} for d in days]


def recent_events(db: Session, *where) -> list[dict]:
    rows = db.execute(select(TaskEvent, Task).join(Task, Task.id == TaskEvent.task_id)
                      .where(*where).order_by(TaskEvent.id.desc()).limit(8)).unique().all()
    return [{"id": e.id, "task_id": t.id, "action": e.action, "actor": e.actor.name,
             "client": t.client.name, "category": t.category, "at": e.created_at}
            for e, t in rows]


@app.get("/api/dashboard")
def dashboard(db: Session = Depends(get_db), user: User = Depends(current_user)):
    today = office_today()
    month = today.replace(day=1)
    admin = user.role == "admin"
    scope = Task.review_status.is_not(None) if admin else Task.employee_id == user.id

    def period(*where):
        n, minutes = db.execute(select(func.count(), func.coalesce(func.sum(Task.minutes), 0))
                                .where(scope, *where)).one()
        return {"tasks": n, "minutes": minutes}

    def listing(*where, order=Task.work_date.desc(), limit=6):
        items = db.scalars(select(Task).where(scope, *where).order_by(order, Task.id.desc())
                           .limit(limit)).unique().all()
        return [TaskOut.model_validate(t) for t in items]

    data = {
        "counts": counts(db, scope),
        "today": period(Task.work_date == today),
        "month": period(Task.work_date >= month),
        "daily": daily(db, today, scope),
        "recent": recent_events(db, scope),
    }
    if not admin:
        data["completed"] = period(Task.work_status == "Completed")["tasks"]
        data["pending"] = period(Task.work_status != "Completed")["tasks"]
        data["today_tasks"] = listing(Task.work_date == today, limit=50)
        data["corrections"] = listing(Task.review_status == "Correction Requested")
    else:
        data["queue"] = listing(Task.review_status == "Submitted",
                                order=Task.submitted_at.asc())
        team = db.scalars(select(User).where(User.role == "employee", User.is_active)
                          .order_by(User.name)).all()
        data["team"] = [{
            "id": e.id, "name": e.name,
            "today_minutes": period(Task.employee_id == e.id,
                                    Task.work_date == today)["minutes"],
            "month_minutes": period(Task.employee_id == e.id,
                                    Task.work_date >= month)["minutes"],
            "waiting": counts(db, Task.employee_id == e.id)["submitted"],
        } for e in team]
    data.update(office.overview(db, user, today))
    return data


@app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
               include_in_schema=False)
def unknown_api(path: str):
    raise HTTPException(404, "Not found")


DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        file = (DIST / path).resolve()
        if path and file.is_file() and file.is_relative_to(DIST):
            headers = {"Cache-Control": "no-cache"} if path == "sw.js" else None
            return FileResponse(file, headers=headers)
        return FileResponse(DIST / "index.html")
