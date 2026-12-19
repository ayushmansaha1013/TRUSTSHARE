import re

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.db.database import Base, get_db
from app.main import app


@pytest.fixture()
def arch_env(tmp_path, monkeypatch):
    storage_dir = tmp_path / "enc_storage"
    storage_dir.mkdir(parents=True, exist_ok=True)
    db_path = tmp_path / "test_arch.db"

    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(storage_dir))
    monkeypatch.setenv("STORAGE_BACKEND", "local")
    monkeypatch.setenv("CAPTCHA_ENABLED", "false")
    get_settings.cache_clear()

    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client, monkeypatch

    app.dependency_overrides.clear()
    engine.dispose()
    get_settings.cache_clear()


def _register(client: TestClient, email: str, account_type: str = "user") -> tuple[dict, dict]:
    res = client.post(
        "/api/auth/register",
        json={
            "email": email,
            "full_name": email.split("@")[0],
            "password": "StrongPass123!",
            "account_type": account_type,
        },
    )
    assert res.status_code == 201, res.text
    data = res.json()
    return data, {"Authorization": f"Bearer {data['access_token']}"}


def test_teams_guest_and_admin_dashboard(arch_env):
    client, _ = arch_env

    # 1. No admin exists yet -> one-time bootstrap works
    assert client.get("/api/auth/has-admin").json()["has_admin"] is False
    _, owner_headers = _register(client, "owner@org.com")
    boot = client.post("/api/auth/bootstrap-admin", headers=owner_headers)
    assert boot.status_code == 200
    admin_headers = {"Authorization": f"Bearer {boot.json()['access_token']}"}
    assert boot.json()["user"]["role"] == "admin"
    assert client.get("/api/auth/has-admin").json()["has_admin"] is True

    # 2. Second user cannot bootstrap admin anymore (403)
    _, member_headers = _register(client, "member@org.com")
    assert client.post("/api/auth/bootstrap-admin", headers=member_headers).status_code == 403

    # 3. Guest / External account is read-only (cannot upload or create org)
    _, guest_headers = _register(client, "guest@external.com", account_type="guest")
    assert (
        client.post(
            "/api/files/upload",
            headers=guest_headers,
            files={"uploaded_file": ("no.txt", b"NO", "text/plain")},
        ).status_code
        == 403
    )
    assert client.post("/api/teams", json={"name": "Guest Org"}, headers=guest_headers).status_code == 403

    # 4. Create Team, add Guest member, share encrypted file, guest downloads it
    org = client.post(
        "/api/teams",
        json={"name": "Security Team", "description": "Internal + external collaboration"},
        headers=admin_headers,
    )
    assert org.status_code == 201
    org_id = org.json()["id"]

    add_g = client.post(
        f"/api/teams/{org_id}/members",
        json={"email": "guest@external.com", "role": "guest"},
        headers=admin_headers,
    )
    assert add_g.status_code == 201
    guest_member_id = add_g.json()["id"]

    up = client.post(
        "/api/files/upload",
        headers=admin_headers,
        files={"uploaded_file": ("policy.txt", b"TEAM_CONFIDENTIAL_POLICY", "text/plain")},
    )
    assert up.status_code == 201
    file_id = up.json()["id"]

    shared = client.post(
        f"/api/teams/{org_id}/files",
        json={"file_id": file_id, "permission": "download"},
        headers=admin_headers,
    )
    assert shared.status_code == 201
    org_file_id = shared.json()["id"]

    # Guest can download encrypted team file cleanly
    dl = client.get(f"/api/teams/{org_id}/files/{org_file_id}/download", headers=guest_headers)
    assert dl.status_code == 200
    assert dl.content == b"TEAM_CONFIDENTIAL_POLICY"

    # Remove guest -> loses access immediately
    assert client.delete(f"/api/teams/{org_id}/members/{guest_member_id}", headers=admin_headers).status_code == 200
    assert client.get(f"/api/teams/{org_id}/files/{org_file_id}/download", headers=guest_headers).status_code == 403

    # 5. Admin Dashboard overview, users, orgs, event bus, external services
    ov = client.get("/api/admin/overview", headers=admin_headers)
    assert ov.status_code == 200
    assert ov.json()["users_total"] == 3
    assert ov.json()["orgs_total"] == 1
    assert len(ov.json()["services"]) >= 10

    assert client.get("/api/admin/users", headers=admin_headers).status_code == 200
    assert client.get("/api/admin/organizations", headers=admin_headers).status_code == 200
    assert len(client.get("/api/admin/event-bus", headers=admin_headers).json()) >= 1
    assert len(client.get("/api/admin/external-services", headers=admin_headers).json()) >= 1

    # Non-admin blocked from /api/admin/*
    assert client.get("/api/admin/overview", headers=member_headers).status_code == 403


def test_rate_limit_headers_metrics_anomaly_and_captcha(arch_env):
    client, monkeypatch = arch_env

    # 1. Rate-limit headers & Prometheus metrics
    health = client.get("/api/health")
    assert health.status_code == 200
    assert "x-ratelimit-limit" in health.headers
    assert "x-ratelimit-remaining" in health.headers

    metrics = client.get("/api/metrics")
    assert metrics.status_code == 200
    assert "trustshare_http_requests_total" in metrics.text
    assert "trustshare_users_total" in metrics.text

    # 2. Captcha enforcement when CAPTCHA_ENABLED=true
    monkeypatch.setenv("CAPTCHA_ENABLED", "true")
    get_settings.cache_clear()

    chal = client.get("/api/auth/captcha").json()
    assert chal["enabled"] is True and chal["mode"] == "local"
    nums = [int(n) for n in re.findall(r"\d+", chal["question"])]
    correct_ans = str(nums[0] + nums[1])

    bad_reg = client.post(
        "/api/auth/register",
        json={
            "email": "bot@test.com",
            "full_name": "Bot",
            "password": "StrongPass123!",
            "captcha_token": chal["token"],
            "captcha_answer": "999",
        },
    )
    assert bad_reg.status_code == 400

    ok_reg = client.post(
        "/api/auth/register",
        json={
            "email": "human@test.com",
            "full_name": "Human",
            "password": "StrongPass123!",
            "captcha_token": chal["token"],
            "captcha_answer": correct_ans,
        },
    )
    assert ok_reg.status_code == 201
    human_headers = {"Authorization": f"Bearer {ok_reg.json()['access_token']}"}

    # Disable captcha again for brute-force anomaly test
    monkeypatch.setenv("CAPTCHA_ENABLED", "false")
    get_settings.cache_clear()

    for _ in range(4):
        client.post("/api/auth/login", json={"email": "human@test.com", "password": "WrongPassword!"})

    anom = client.get("/api/monitoring/anomalies", headers=human_headers)
    assert anom.status_code == 200
    assert len(anom.json()) >= 1
    assert anom.json()[0]["risk_score"] > 0
