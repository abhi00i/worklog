import pytest

from app import notify as push
from app.config import office_today, settings
from app.db import SessionLocal
from app.models import PushSubscription

from .test_office import H, day, task

DEVICE = {"endpoint": "https://fcm.googleapis.com/fcm/send/abc",
          "keys": {"p256dh": "p" * 87, "auth": "a" * 22}}


@pytest.fixture
def sent(monkeypatch):
    box = []
    monkeypatch.setattr(push.threading, "Thread", lambda target, args, daemon: type(
        "T", (), {"start": lambda self: target(*args)})())
    monkeypatch.setattr(push, "webpush", lambda info, data, **kw: box.append(
        (info["endpoint"], data)))
    return box


def titles(client):
    return [n["title"] for n in client.get("/api/notifications").json()["items"]]


def test_assignment_reaches_every_device_and_centre(login, sent):
    ca, emp, other = login("ca"), login("emp"), login("other")
    for n in ("phone", "pc"):
        body = {**DEVICE, "endpoint": DEVICE["endpoint"] + n}
        assert emp.post("/api/push/subscribe", json=body).status_code == 204
    ca.post("/api/assignments", json=task(employee_ids=[2]))
    assert len(sent) == 2 and "New task assigned" in sent[0][1]
    assert titles(emp) == ["New task assigned"] and titles(other) == []
    nid = emp.get("/api/notifications").json()["items"][0]["id"]
    assert other.post(f"/api/notifications/{nid}/read").status_code == 404
    assert emp.post(f"/api/notifications/{nid}/read").status_code == 204
    assert emp.get("/api/notifications").json()["unread"] == 0
    # muted topics stay in the centre but are not pushed
    emp.put("/api/notifications/preferences", json={"muted": ["task"]})
    ca.post("/api/assignments", json=task(employee_ids=[2]))
    assert len(sent) == 2 and len(titles(emp)) == 2


def test_only_real_push_services_are_accepted(login):
    emp = login("emp")
    for url in ("https://evil.example/x", "http://fcm.googleapis.com/x",
                "https://169.254.169.254/x", "https://fcm.googleapis.com.evil.io/x"):
        r = emp.post("/api/push/subscribe", json={**DEVICE, "endpoint": url})
        assert r.status_code == 422, url


def test_reminders_are_created_once(login, sent, monkeypatch):
    ca, emp = login("ca"), login("emp")
    ca.post("/api/assignments", json=task(employee_ids=[2], deadline=day(1)))
    for _ in range(3):
        assert titles(emp).count("Deadline approaching") == 1
    assert emp.get("/api/cron/reminders").status_code == 404
    monkeypatch.setattr(settings, "cron_key", "k" * 20)
    assert emp.get("/api/cron/reminders?key=" + "x" * 20).status_code == 404
    assert emp.get("/api/cron/reminders?key=" + "k" * 20).json() == {"ok": True}


def test_review_notices_and_announcement(login, sent):
    ca, emp = login("ca"), login("emp")
    t = emp.post("/api/tasks", json={
        "client_id": 1, "category": "TDS", "description": "Challan", "minutes": 20,
        "work_date": office_today().isoformat(), "work_status": "Completed",
        "submit": True}).json()
    assert titles(ca) == ["Work submitted for review"]
    ca.post(f"/api/tasks/{t['id']}/request-correction", json={"version": 1, "comment": "Redo"})
    assert titles(emp) == ["Correction requested"]
    body = {"title": "Office closed", "body": "Closed on Friday"}
    assert emp.post("/api/announcements", json=body).status_code == 403
    assert ca.post("/api/announcements", json=body).status_code == 204
    assert titles(emp)[0] == "Office closed"


def test_deactivation_removes_devices_and_export_hides_secrets(login, sent):
    ca, emp = login("ca"), login("emp")
    emp.post("/api/push/subscribe", json=DEVICE)
    emp.get("/api/push/key")
    text = ca.get("/api/records-export").text
    assert "push_keys" not in text and "fcm.googleapis" not in text
    ca.post("/api/employees/2/active", json={"active": False})
    with SessionLocal() as db:
        assert db.query(PushSubscription).count() == 0
