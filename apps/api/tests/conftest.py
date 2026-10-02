import os, tempfile
from pathlib import Path

os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL", "sqlite:///" + str(Path(tempfile.mkdtemp()) / "tests.db")
)
os.environ["COOKIE_SECURE"] = "true"
os.environ["ALLOWED_ORIGINS"] = "https://testserver"
import pytest
from argon2 import PasswordHasher
from fastapi.testclient import TestClient
from app.db import Base, engine, Session
from app.models import User
from app.main import app, limit


@pytest.fixture(autouse=True)
def database():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    limit.clear()
    with Session.begin() as db:
        db.add(
            User(
                id="teacher-id",
                username="teacher",
                password_hash=PasswordHasher().hash("long-test-password"),
            )
        )
    yield


@pytest.fixture
def client():
    with TestClient(app, base_url="https://testserver") as c:
        yield c


@pytest.fixture
def host(client):
    r = client.post(
        "/api/v1/auth/login",
        json={"username": "teacher", "password": "long-test-password"},
    )
    assert r.status_code == 200
    client.headers["x-csrf-token"] = r.json()["csrf"]
    return client


@pytest.fixture
def room(host):
    r = host.post(
        "/api/v1/sessions",
        json={
            "title": "測試課堂",
            "manifest": {
                "schemaVersion": 1,
                "id": "deck",
                "revision": "1",
                "slides": [
                    {"id": "intro", "revealSteps": 2},
                    {"id": "demo", "revealSteps": 0},
                    {"id": "end", "revealSteps": 1},
                ],
                "capabilities": {
                    "goto": True,
                    "reveal": True,
                    "audienceRender": True,
                    "annotation": False,
                },
            },
        },
    )
    assert r.status_code == 201, r.text
    return r.json()
