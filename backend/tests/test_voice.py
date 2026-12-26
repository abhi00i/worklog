from datetime import date
from types import SimpleNamespace as N

import pytest

from app.voice import understand

TODAY = date(2026, 12, 26)  # a Saturday
STAFF = [N(id=1, name="Rahul Patil"), N(id=2, name="Asha Kulkarni"), N(id=3, name="Sneha Patil")]
CLIENTS = [N(id=10, name="Sharma Traders Pvt Ltd"), N(id=11, name="Cedar Foods LLP"),
           N(id=12, name="Cedar Motors")]


@pytest.mark.parametrize("text,who,client,category,day,priority", [
    ("Assign GST return of Sharma Traders to Rahul, due tomorrow, urgent",
     [1], 10, "GST", date(2026, 12, 27), "Urgent"),
    ("Asha ko Cedar Foods ka TDS kal tak karna hai", [2], 11, "TDS", date(2026, 12, 27), "Medium"),
    ("राहुलला शर्मा ट्रेडर्सचे जीएसटी रिटर्न उद्या करायला सांगा",
     [1], 10, "GST", date(2026, 12, 27), "Medium"),
    ("Sneha GSTR 3B for Cedar Motors by 5th January high priority",
     [3], 12, "GSTR-3B", date(2027, 1, 5), "High"),
    ("Rahul and Asha audit of Sharma on Monday", [1, 2], 10, "Audit", date(2026, 12, 28), "Medium"),
])
def test_understands(text, who, client, category, day, priority):
    d = understand(text, STAFF, CLIENTS, TODAY)
    assert (d["employee_ids"], d["client_id"], d["category"], d["deadline"], d["priority"]) == (
        who, client, category, day, priority)


def test_never_guesses_between_people_or_clients():
    d = understand("Patil do the Cedar accounting", STAFF, CLIENTS, TODAY)
    assert d["employee_ids"] == [] and d["client_id"] is None and d["deadline"] is None
    assert len(d["missing"]) == 3


def test_only_admin_and_nothing_is_saved(login):
    ca, emp = login("ca"), login("emp")
    body = {"text": "emp do TDS for Test Client today"}
    assert emp.post("/api/voice/draft", json=body).status_code == 403
    assert ca.post("/api/voice/draft", json=body).json()["client_id"] == 1
    assert ca.get("/api/assignments").json() in ([], {"items": [], "total": 0})
