import io
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.config import office_today, settings
from app.db import engine
from app.main import app

H = {"X-Requested-With": "worklog"}
TODAY = office_today()


def day(n=0):
    return (TODAY + timedelta(days=n)).isoformat()


def task(**kw):
    return {"client_id": 1, "category": "Certifications", "title": "Turnover certificate",
            "instructions": "Use audited figures", "deadline": day(3), "priority": "High", **kw}


def test_first_admin_setup(monkeypatch):
    with engine.begin() as c:  # an empty database, as on a fresh install
        c.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public"))
    command.upgrade(Config("alembic.ini"), "head")
    monkeypatch.setattr(settings, "setup_code", "office-setup-77")
    c = TestClient(app, headers=H)
    body = {"code": "wrong-code-1", "user_id": "caadmin01", "name": "CA Admin",
            "password": "a-strong-password"}
    assert c.get("/api/setup").json() == {"needed": True}
    assert c.post("/api/setup", json=body).status_code == 403
    monkeypatch.setattr(settings, "setup_code", "")
    assert c.post("/api/setup", json={**body, "code": ""}).status_code == 403
    monkeypatch.setattr(settings, "setup_code", "office-setup-77")
    r = c.post("/api/setup", json={**body, "code": "office-setup-77"})
    assert r.status_code == 201 and r.json()["user_id"] == "CAADMIN01", r.text
    assert c.get("/api/setup").json() == {"needed": False}
    again = {**body, "code": "office-setup-77", "user_id": "intruder"}
    assert c.post("/api/setup", json=again).status_code == 409


def test_change_own_password(login):
    emp, second = login("emp"), login("emp")
    body = {"current": "nope", "password": "brand-new-pass-9"}
    assert emp.post("/api/auth/password", json=body).status_code == 422
    body["current"] = "test-password-123"
    assert emp.post("/api/auth/password", json=body).status_code == 204
    assert emp.get("/api/auth/me").status_code == 200
    assert second.get("/api/auth/me").status_code == 401  # other sessions end
    fresh = TestClient(app, headers=H)
    assert fresh.post("/api/auth/login", json={
        "user_id": "emp01", "password": "brand-new-pass-9"}).status_code == 200


def test_allotment(login):
    ca, emp, other = login("ca"), login("emp"), login("other")
    assert emp.post("/api/assignments", json=task(employee_ids=[2])).status_code == 403
    assert ca.post("/api/assignments", json=task(employee_ids=[1])).status_code == 422
    assert ca.post("/api/assignments", json=task(employee_ids=[2, 3])).json() == {"created": 2}
    [a] = emp.get("/api/assignments").json()
    url = f"/api/assignments/{a['id']}"
    assert other.post(f"{url}/progress", json={
        "version": 1, "status": "Completed"}).status_code == 404
    assert emp.post(f"{url}/progress", json={
        "version": 1, "status": "In Progress", "submit": True}).status_code == 422
    assert emp.post(f"{url}/progress", json={
        "version": 1, "status": "Completed", "remarks": "Draft ready",
        "submit": True}).status_code == 204
    assert ca.get("/api/dashboard").json()["assignments"]["review"] == 1
    assert ca.post(f"{url}/review", json={"version": 2, "approve": False}).status_code == 422
    assert ca.post(f"{url}/review", json={
        "version": 2, "approve": False, "comment": "Add UDIN"}).status_code == 204
    assert emp.get("/api/dashboard").json()["assignments"]["correction"] == 1
    emp.post(f"{url}/progress", json={"version": 3, "status": "Completed", "submit": True})
    assert ca.post(f"{url}/review", json={"version": 4, "approve": True}).status_code == 204
    assert [h["action"] for h in emp.get(f"{url}/history").json()] == [
        "created", "submitted", "correction_requested", "submitted", "approved"]
    # worksheet entry links only to the employee's own assignment
    entry = {"client_id": 1, "category": "Certifications", "description": "Certificate work",
             "work_date": day(), "minutes": 30, "work_status": "Completed",
             "assignment_id": a["id"]}
    assert emp.post("/api/tasks", json=entry).status_code == 201
    assert other.post("/api/tasks", json=entry).status_code == 422
    # reassign then cancel: history stays, new owner does not see old remarks
    edit = {**task(), "employee_id": 3, "version": 5}
    assert ca.put(url, json=edit).status_code == 204
    assert emp.get(f"{url}/history").status_code == 404
    assert all(not (h["previous"] or {}).get("remarks")
               for h in other.get(f"{url}/history").json())
    assert ca.post(f"{url}/cancel", json={"version": 6}).status_code == 204
    assert ca.put(url, json={**edit, "version": 7}).status_code == 409


def test_attendance(login):
    ca, emp = login("ca"), login("emp")
    assert ca.put("/api/settings", json={"reporting_time": "09:45"}).status_code == 204
    assert ca.get("/api/dashboard").json()["attendance"]["not_marked"] == 2
    body = {"day": day(), "marks": [{"employee_id": 2, "present": True}]}
    assert emp.put("/api/attendance", json=body).status_code == 403
    assert ca.put("/api/attendance", json=body).json() == {"saved": 1}
    assert ca.put("/api/attendance", json=body).json() == {"saved": 0}
    assert ca.put("/api/attendance", json={**body, "day": day(1)}).status_code == 422
    custom = {"day": day(), "marks": [{"employee_id": 3, "present": True, "regular": False}]}
    assert ca.put("/api/attendance", json=custom).status_code == 422
    custom["marks"][0]["arrival"] = "11:10"
    ca.put("/api/attendance", json=custom)
    ca.put("/api/attendance", json={"day": day(), "marks": [
        {"employee_id": 3, "present": False, "remarks": "Informed"}]})
    q = f"/api/attendance?start={day()}&end={day()}"
    rows = ca.get(q).json()
    assert [(r["employee"], r["present"], r["arrival"]) for r in rows] == [
        ("emp", True, "09:45"), ("other", False, None)]
    assert [r["employee"] for r in emp.get(q + "&employee_id=3").json()] == ["emp"]
    ca.put("/api/settings", json={"reporting_time": "10:30"})
    ca.put("/api/attendance", json=body)
    assert ca.get(q).json()[0]["arrival"] == "09:45"  # past arrival is not rewritten


def test_calendar(login):
    ca, emp, other = login("ca"), login("emp"), login("other")
    stat = {"kind": "statutory", "title": "GSTR-3B", "day": day(1), "recurrence": "monthly"}
    assert emp.post("/api/events", json=stat).status_code == 403
    sid = ca.post("/api/events", json=stat).json()["id"]
    pid = emp.post("/api/events", json={
        "kind": "personal", "title": "Call client", "day": day()}).json()["id"]
    span = f"/api/calendar?start={day()}&end={day(70)}"
    assert len([i for i in ca.get(span).json() if i["id"] == sid and i["kind"] == "statutory"]) >= 2
    assert not [i for i in other.get(span).json() if i["kind"] == "personal"]
    assert [i for i in ca.get(span).json() if i["kind"] == "personal"]  # CA may view
    assert other.post(f"/api/events/{pid}/archive").status_code == 404
    assert ca.post(f"/api/events/{pid}/archive").status_code == 403
    assert emp.post(f"/api/events/{sid}/occurrence", json={
        "original": day(1), "done": True}).status_code == 403
    ca.post(f"/api/events/{sid}/occurrence", json={"original": day(1), "new_day": day(5)})
    moved = [i for i in emp.get(span).json() if i.get("original") == day(1)]
    assert moved[0]["date"] == day(5)
    emp.post(f"/api/events/{pid}/occurrence", json={"original": day(), "done": True})
    assert "Call client" not in [r["title"] for r in emp.get("/api/dashboard").json()["reminders"]]


def invoice(**kw):
    return {"client_id": 1, "number": "INV-1", "invoice_date": day(-40), "due_date": day(-10),
            "amount": "1000.00", "assigned_to_id": 2, **kw}


def test_payments(login):
    ca, emp, other = login("ca"), login("emp"), login("other")
    assert emp.post("/api/invoices", json=invoice()).status_code == 403
    iid = ca.post("/api/invoices", json=invoice()).json()["id"]
    assert ca.post("/api/invoices", json=invoice(number="inv-1")).status_code == 409
    url = f"/api/invoices/{iid}"
    money = {"amount": "400.00", "received_on": day()}
    assert emp.post(f"{url}/receipts", json=money).status_code == 403
    assert emp.put(url, json=invoice(amount="1")).status_code == 403
    assert other.get("/api/invoices").json() == []
    assert other.post(f"{url}/followups", json={
        "status": "Contacted", "remarks": "hello"}).status_code == 404
    assert emp.post(f"{url}/followups", json={
        "status": "Payment Promised", "remarks": "Friday"}).status_code == 201
    # two full receipts at the same moment: only one may succeed
    full = {"amount": "1000.00", "received_on": day()}
    with ThreadPoolExecutor(2) as pool:
        codes = sorted(pool.map(
            lambda c: c.post(f"{url}/receipts", json=full).status_code, [ca, login("ca")]))
    assert codes == [201, 422]
    [row] = ca.get("/api/invoices").json()
    assert (row["balance"], row["status"]) == (0, "Paid")
    ca.post(f"{url}/receipts/{row['receipts'][0]['id']}/reverse")
    ca.post(f"{url}/receipts", json=money)
    [row] = emp.get("/api/invoices").json()
    assert (row["balance"], row["status"]) == (600, "Overdue")
    assert ca.get("/api/dashboard").json()["outstanding"] == 600
    for sql in ("DELETE FROM receipts", "DELETE FROM invoices"):
        with pytest.raises(DBAPIError, match="permanent"), engine.begin() as c:
            c.execute(text(sql))


def test_exports(login):
    ca, emp = login("ca"), login("emp")
    emp.post("/api/tasks", json={"client_id": 1, "category": "TDS", "description": "=1+1 <b>",
                                 "work_date": day(), "minutes": 90, "work_status": "Completed",
                                 "submit": True})
    for kind in ("worksheet", "attendance", "payments"):
        for fmt, magic in (("xlsx", b"PK"), ("pdf", b"%PDF")):
            r = ca.get(f"/api/export/{kind}?format={fmt}&start={day()}&end={day()}")
            assert r.status_code == 200 and r.content.startswith(magic), (kind, fmt, r.text)
    r = ca.get(f"/api/export/worksheet?format=xlsx&start={day()}&end={day()}")
    ws = load_workbook(io.BytesIO(r.content)).active
    assert ws["E2"].value == "'=1+1 <b>" and ws["F3"].value == 1.5
    assert emp.get("/api/records-export").status_code == 403
    q = f"/api/worksheet?start={day()}&end={day()}"
    assert len(ca.get(q).json()) == 1 and login("other").get(q + "&employee_id=2").json() == []
    r = ca.get("/api/records-export")
    assert r.status_code == 200 and "password_hash" not in r.text and "=1+1" in r.text


def test_simultaneous_attendance_saves_make_one_row(login):
    admins = [login("ca"), login("ca")]
    body = {"day": day(), "marks": [{"employee_id": 2, "present": True}]}
    with ThreadPoolExecutor(2) as pool:
        codes = list(pool.map(
            lambda c: c.put("/api/attendance", json=body).status_code, admins))
    assert codes == [200, 200]
    assert len(admins[0].get(f"/api/attendance?start={day()}&end={day()}").json()) == 1
