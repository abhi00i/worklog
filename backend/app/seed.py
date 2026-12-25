"""Fictional demo data. Runs only on an empty database, with a password you choose:
DEMO_PASSWORD=... python -m app.seed
"""
import os
import random
import sys
from datetime import timedelta

from sqlalchemy import func, select

from .config import office_today
from .db import SessionLocal
from .models import CATEGORIES, Client, Task, User
from .security import hasher
from .tasks import mark_submitted, record, snapshot

WORK = {
    "GSTR-1": "Prepared outward supply summary and validated HSN details",
    "GSTR-3B": "Reconciled ITC with GSTR-2B and drafted the 3B working",
    "GST": "Drafted reply points for a mismatch query",
    "TDS": "Verified deductee PAN details and prepared challan summary",
    "Income Tax": "Collected computation inputs and checked 26AS credits",
    "Accounting": "Posted bank entries and reconciled the current account",
    "Audit": "Vouched purchase invoices for the sample period",
    "Scanning": "Scanned and indexed supporting documents",
    "Data Entry": "Entered sales register into the accounting software",
    "Certifications": "Prepared certificate workings",
    "Other": "Coordinated pending documents with the client",
}
CLIENTS = ["Demo Aurora Traders", "Demo Bluepeak Engineering", "Demo Cedar Foods LLP",
           "Demo Delta Logistics", "Demo Evergreen Textiles", "Demo Falcon Infra Pvt Ltd",
           "Demo Granite Pharma", "Demo Harbor Services"]


def main() -> None:
    password = os.environ.get("DEMO_PASSWORD", "")
    if len(password) < 10:
        sys.exit("Set DEMO_PASSWORD (at least 10 characters)")
    random.seed(7)
    today = office_today()
    with SessionLocal() as db:
        if db.scalar(select(func.count()).select_from(User)):
            sys.exit("Database already has users; refusing to add demo data")
        pw = hasher.hash(password)
        admin = User(name="Demo CA Admin", user_id="CAADMIN01", role="admin", password_hash=pw)
        staff = [User(name=f"Demo {n}", user_id=f"EMP{i:03}", role="employee",
                      password_hash=pw) for i, n in enumerate(("Asha", "Rohan", "Meera", "Kabir", "Neha"), 1)]
        clients = [Client(name=n) for n in CLIENTS]
        db.add_all([admin, *staff, *clients])
        db.flush()
        for days_ago in range(13, -1, -1):
            for person in staff:
                for _ in range(random.randint(1, 3)):
                    category = random.choice(CATEGORIES)
                    task = Task(employee_id=person.id, updated_by_id=person.id,
                                client_id=random.choice(clients).id, category=category,
                                description=WORK[category],
                                work_date=today - timedelta(days=days_ago),
                                minutes=random.choice([30, 45, 60, 90, 120, 150]),
                                work_status=random.choices(
                                    ["Completed", "In Progress", "Pending"], [7, 2, 1])[0],
                                remarks="")
                    db.add(task)
                    db.flush()
                    snapshot(db, task, person)
                    record(db, None, task, person, "created")
                    roll = random.random()
                    if roll < 0.08 and days_ago < 2:
                        continue  # draft
                    mark_submitted(db, None, task, person)
                    if days_ago > 2 or roll > 0.7:
                        approved = roll > 0.2
                        task.review_status = "Approved" if approved else "Correction Requested"
                        task.review_comment = None if approved else \
                            "Please attach the reconciliation figures in the remarks."
                        task.reviewed_by_id = admin.id
                        task.reviewed_at = func.now()
                        record(db, None, task, admin,
                               "approved" if approved else "correction_requested",
                               task.review_comment)
        db.commit()
        print("Demo data created. Sign in as CAADMIN01 or EMP001")


if __name__ == "__main__":
    main()
