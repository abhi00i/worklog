import os

os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+psycopg://worklog:worklog_dev@localhost:5432/worklog_test")
os.environ["JWT_SECRET"] = "test-secret-" * 4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.db import SessionLocal, engine
from app.main import app, failures
from app.models import Client, User
from app.security import hasher

PASSWORD = "test-password-123"


@pytest.fixture(autouse=True)
def fresh_db():
    assert engine.url.database.endswith("_test"), "refusing to wipe a non-test database"
    with engine.begin() as c:
        c.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public"))
    command.upgrade(Config("alembic.ini"), "head")
    failures.clear()
    with SessionLocal() as db:
        pw = hasher.hash(PASSWORD)
        for name, role in (("ca", "admin"), ("emp", "employee"), ("other", "employee")):
            db.add(User(name=name, user_id=name.upper() + "01", role=role, password_hash=pw))
        db.add(Client(name="Test Client"))
        db.commit()


@pytest.fixture
def login():
    def _login(name):
        c = TestClient(app, headers={"X-Requested-With": "worklog"})
        r = c.post("/api/auth/login", json={"user_id": f"{name}01", "password": PASSWORD})
        assert r.status_code == 200, r.text
        return c
    return _login
