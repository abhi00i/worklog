from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.config import office_today
from app.db import engine
from app.main import app


def entry(**kw):
    return {"client_id": 1, "category": "TDS", "description": "Prepared challan summary",
            "work_date": office_today().isoformat(), "minutes": 60,
            "work_status": "Completed", "remarks": "", **kw}


def test_full_review_workflow(login):
    emp, ca = login("emp"), login("ca")
    t = emp.post("/api/tasks", json=entry()).json()
    assert t["review_status"] is None
    url = f"/api/tasks/{t['id']}"
    assert ca.get(url).status_code == 404  # drafts stay private

    t = emp.post(f"{url}/submit", json={"version": 1}).json()
    assert t["review_status"] == "Submitted"
    assert emp.put(url, json={**entry(minutes=90), "version": 1}).status_code == 409  # locked

    assert ca.post(f"{url}/request-correction",
                   json={"version": 1, "comment": "  "}).status_code == 422
    t = ca.post(f"{url}/request-correction",
                json={"version": 1, "comment": "Time looks low"}).json()
    assert (t["review_status"], t["review_comment"]) == ("Correction Requested",
                                                         "Time looks low")
    t = emp.put(url, json={**entry(minutes=90), "version": 1, "submit": True}).json()
    assert (t["review_status"], t["version"]) == ("Submitted", 2)
    assert ca.post(f"{url}/approve", json={"version": 1}).status_code == 409  # stale
    t = ca.post(f"{url}/approve", json={"version": 2}).json()
    assert t["review_status"] == "Approved" and t["reviewed_by"]["name"] == "ca"
    assert emp.put(url, json={**entry(), "version": 2}).status_code == 409

    d = ca.get(url).json()
    assert [e["action"] for e in d["events"]] == [
        "created", "submitted", "correction_requested", "edited", "resubmitted", "approved"]
    assert [r["snapshot"]["minutes"] for r in d["revisions"]] == [90, 60]


def test_permissions(login):
    emp, other, ca = login("emp"), login("other"), login("ca")
    t = emp.post("/api/tasks", json=entry(submit=True)).json()
    url = f"/api/tasks/{t['id']}"
    assert other.get(url).status_code == 404
    assert other.put(url, json={**entry(), "version": 1}).status_code == 404
    assert other.get("/api/tasks").json()["total"] == 0
    assert other.get("/api/tasks?employee_id=2").json()["total"] == 0
    assert emp.post(f"{url}/approve", json={"version": 1}).status_code == 403
    assert ca.post("/api/tasks", json=entry()).status_code == 403
    assert emp.delete(url).status_code == 404  # no delete route exists
    assert TestClient(app).get("/api/tasks").status_code == 401
    assert emp.get("/api/lookups").json()["employees"] == []


def test_validation_search_and_dashboard(login):
    emp, ca = login("emp"), login("ca")
    tomorrow = (office_today() + timedelta(days=1)).isoformat()
    for bad in (entry(work_date=tomorrow), entry(minutes=0), entry(category="Nope"),
                entry(description="  "), entry(client_id=99), entry(employee_id=3)):
        assert emp.post("/api/tasks", json=bad).status_code == 422, bad
    emp.post("/api/tasks", json=entry(submit=True, description="Ledger 100% matched"))
    assert ca.get("/api/tasks", params={"q": "100%"}).json()["total"] == 1
    assert ca.get("/api/tasks", params={"q": "1_0"}).json()["total"] == 0
    assert emp.get("/api/dashboard").json()["today"]["minutes"] == 60
    emp.post("/api/tasks", json=entry(work_status="Pending"))
    assert emp.get("/api/tasks", params={"work_status": "Open"}).json()["total"] == 1
    assert ca.get("/api/dashboard").json()["counts"]["submitted"] == 1


def test_auth(login):
    emp = login("emp")
    stolen = emp.cookies.get("worklog_session")
    assert emp.post("/api/auth/logout").status_code == 204
    replay = TestClient(app, cookies={"worklog_session": stolen})
    assert replay.get("/api/auth/me").status_code == 401
    bare = TestClient(app)
    assert bare.post("/api/auth/login", json={}).status_code == 403  # CSRF header
    bad = {"email": "emp@t.local", "password": "wrong"}
    head = {"X-Requested-With": "worklog"}
    codes = [bare.post("/api/auth/login", json=bad, headers=head).status_code
             for _ in range(6)]
    assert codes == [401] * 5 + [429]


@pytest.mark.parametrize("sql", [
    "DELETE FROM tasks", "DELETE FROM users", "DELETE FROM clients",
    "UPDATE task_revisions SET version = 9", "DELETE FROM task_events",
    "UPDATE audit_logs SET action = 'x'", "TRUNCATE audit_logs"])
def test_database_refuses_to_destroy_history(login, sql):
    login("emp").post("/api/tasks", json=entry())
    with pytest.raises(DBAPIError, match="permanent"), engine.begin() as c:
        c.execute(text(sql))


def test_admin_manages_team_and_clients(login):
    ca, emp = login("ca"), login("emp")
    new = {"name": "New Person", "email": "New@t.local", "password": "long-enough-1"}
    assert emp.post("/api/employees", json=new).status_code == 403
    assert emp.get("/api/employees").status_code == 403
    assert emp.post("/api/clients", json={"names": ["X"]}).status_code == 403
    assert ca.post("/api/employees", json=new).status_code == 201
    assert ca.post("/api/employees", json=new).status_code == 409
    r = ca.post("/api/clients", json={"names": ["A Co", "a co", "Test Client", " "]})
    assert r.json() == {"added": 1, "skipped": 2}
    assert ca.post("/api/employees/1/active", json={"active": False}).status_code == 404
    assert ca.post("/api/employees/2/active", json={"active": False}).status_code == 204
    assert emp.get("/api/auth/me").status_code == 401
    assert ca.post("/api/clients/1/archived", json={"active": False}).status_code == 204
    assert login("other").post("/api/tasks", json=entry()).status_code == 422
