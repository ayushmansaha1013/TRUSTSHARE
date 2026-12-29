import re

import pyotp
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.core.demo_seed import DEMO_PASSWORD, seed_demo_data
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
    monkeypatch.setenv("SEED_DEMO_USERS", "false")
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
        yield client, monkeypatch, TestingSessionLocal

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
    client, _, _ = arch_env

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
    client, monkeypatch, _ = arch_env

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


def test_four_roles_portal_guards_and_demo_seed(arch_env):
    client, _, SessionCls = arch_env

    # 1. Demo seeding is idempotent and populates all 4 roles + sample org + shared doc
    db = SessionCls()
    try:
        res1 = seed_demo_data(db)
        res2 = seed_demo_data(db)
        assert res1["total_demo_users"] == 4
        assert res2["created_users"] == 0
    finally:
        db.close()

    # 2. Wrong-portal login (expected_role mismatch) is rejected with 403
    mismatch = client.post(
        "/api/auth/login",
        json={"email": "external@trustshare.app", "password": DEMO_PASSWORD, "expected_role": "admin"},
    )
    assert mismatch.status_code == 403

    # 3. Valid login for all 4 roles succeeds
    tokens = {}
    for email, role in (
        ("admin@trustshare.app", "admin"),
        ("org@trustshare.app", "organization"),
        ("individual@trustshare.app", "user"),
        ("external@trustshare.app", "guest"),
    ):
        resp = client.post(
            "/api/auth/login",
            json={"email": email, "password": DEMO_PASSWORD, "expected_role": role},
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["user"]["role"] == role
        tokens[role] = {"Authorization": f"Bearer {resp.json()['access_token']}"}

    # 4. Individual user cannot create new organizations (only org/admin can)
    assert client.post("/api/teams", json={"name": "Nope Org"}, headers=tokens["user"]).status_code == 403
    assert client.post("/api/teams", json={"name": "Valid Org"}, headers=tokens["organization"]).status_code == 201

    # 5. External user is read-only for folders/files/shares, but can read & download received shares
    assert client.post("/api/folders", json={"name": "Nope"}, headers=tokens["guest"]).status_code == 403
    assert (
        client.post(
            "/api/shares",
            json={"file_id": 1, "permission": "download", "access_level": "public"},
            headers=tokens["guest"],
        ).status_code
        == 403
    )

    received = client.get("/api/shares/received", headers=tokens["guest"])
    assert received.status_code == 200
    assert len(received.json()) >= 1
    share_id = received.json()[0]["id"]

    dl = client.post(f"/api/shares/received/{share_id}/access", json={}, headers=tokens["guest"])
    assert dl.status_code == 200
    assert b"AES-256-GCM" in dl.content

    # 6. Admin overview counts all 4 roles
    ov = client.get("/api/admin/overview", headers=tokens["admin"])
    assert ov.status_code == 200
    by_role = ov.json()["users_by_role"]
    assert by_role["admin"] >= 1
    assert by_role["organization"] >= 1
    assert by_role["user"] >= 1
    assert by_role["guest"] >= 1

    # 7. Organization registration auto-creates workspace
    org_reg = client.post(
        "/api/auth/register",
        json={
            "email": "newco@example.com",
            "full_name": "NewCo Admin",
            "password": "StrongPass123!",
            "account_type": "organization",
            "organization_name": "NewCo Labs",
        },
    )
    assert org_reg.status_code == 201
    assert org_reg.json()["user"]["role"] == "organization"
    newco_headers = {"Authorization": f"Bearer {org_reg.json()['access_token']}"}
    my_orgs = client.get("/api/teams", headers=newco_headers)
    assert my_orgs.status_code == 200
    assert any(o["name"] == "NewCo Labs" for o in my_orgs.json())

    # 8. Admin registration works when ADMIN_SETUP_CODE is unset, and requires it when set
    _, monkeypatch, _ = arch_env
    monkeypatch.setenv("ADMIN_SETUP_CODE", "SECRET-ADMIN-KEY")
    get_settings.cache_clear()
    bad_admin = client.post(
        "/api/auth/register",
        json={"email": "badadm@example.com", "full_name": "Bad Admin", "password": "StrongPass123!", "account_type": "admin"},
    )
    assert bad_admin.status_code == 403
    ok_admin = client.post(
        "/api/auth/register",
        json={
            "email": "goodadm@example.com",
            "full_name": "Good Admin",
            "password": "StrongPass123!",
            "account_type": "admin",
            "admin_code": "SECRET-ADMIN-KEY",
        },
    )
    assert ok_admin.status_code == 201
    assert ok_admin.json()["user"]["role"] == "admin"


def test_custom_org_roles_promotions_and_2fa_enforcement(arch_env):
    client, _, SessionCls = arch_env

    db = SessionCls()
    try:
        seed_demo_data(db)
    finally:
        db.close()

    def _login(email: str, expected_role: str, mfa_code: str | None = None):
        return client.post(
            "/api/auth/login",
            json={
                "email": email,
                "password": DEMO_PASSWORD,
                "expected_role": expected_role,
                "mfa_code": mfa_code,
            },
        )

    admin_headers = {"Authorization": f"Bearer {_login('admin@trustshare.app', 'admin').json()['access_token']}"}
    org_headers = {"Authorization": f"Bearer {_login('org@trustshare.app', 'organization').json()['access_token']}"}
    ind_login = _login("individual@trustshare.app", "user").json()
    ind_headers = {"Authorization": f"Bearer {ind_login['access_token']}"}
    ind_user_id = ind_login["user"]["id"]

    orgs = client.get("/api/teams", headers=org_headers).json()
    org_id = orgs[0]["id"]
    org_files = client.get(f"/api/teams/{org_id}/files", headers=org_headers).json()
    org_file_id = org_files[0]["id"]

    # 1. Create a custom role requiring 2FA (Option B)
    role_res = client.post(
        f"/api/teams/{org_id}/roles",
        json={
            "name": "Security Manager",
            "can_share_files": True,
            "can_manage_files": True,
            "can_manage_members": True,
            "can_promote_members": True,
            "require_mfa": True,
        },
        headers=org_headers,
    )
    assert role_res.status_code == 201, role_res.text
    custom_role = role_res.json()
    assert custom_role["name"] == "Security Manager"
    assert custom_role["require_mfa"] is True

    # 2. Promote Individual User into custom Security Manager role
    members = client.get(f"/api/teams/{org_id}/members", headers=org_headers).json()
    ind_member = next(m for m in members if m["email"] == "individual@trustshare.app")
    promo = client.patch(
        f"/api/teams/{org_id}/members/{ind_member['id']}",
        json={"role": custom_role["key"]},
        headers=org_headers,
    )
    assert promo.status_code == 200, promo.text
    assert promo.json()["role_label"] == "Security Manager"

    # 3. Verify 2FA enforcement blocks workspace download until user enables 2FA
    ind_orgs = client.get("/api/teams", headers=ind_headers).json()
    assert ind_orgs[0]["mfa_blocked"] is True
    assert client.get(f"/api/teams/{org_id}/files/{org_file_id}/download", headers=ind_headers).status_code == 403

    # 4. Enable free TOTP 2FA -> receive 6 backup codes -> download now succeeds
    setup = client.post("/api/auth/mfa/setup", headers=ind_headers).json()
    totp_code = pyotp.TOTP(setup["secret"]).now()
    ver = client.post("/api/auth/mfa/verify", json={"code": totp_code}, headers=ind_headers)
    assert ver.status_code == 200
    backup_codes = ver.json()["backup_codes"]
    assert len(backup_codes) == 6

    ind_orgs_after = client.get("/api/teams", headers=ind_headers).json()
    assert ind_orgs_after[0]["mfa_blocked"] is False
    dl = client.get(f"/api/teams/{org_id}/files/{org_file_id}/download", headers=ind_headers)
    assert dl.status_code == 200
    assert b"AES-256-GCM" in dl.content

    # 5. Backup recovery code works once on /login, fails on reuse
    used_code = backup_codes[0]
    assert _login("individual@trustshare.app", "user", mfa_code=used_code).status_code == 200
    assert _login("individual@trustshare.app", "user", mfa_code=used_code).status_code == 401

    # 6. Admin Reset 2FA unlocks account cleanly
    reset = client.post(f"/api/admin/users/{ind_user_id}/reset-mfa", headers=admin_headers)
    assert reset.status_code == 200
    assert _login("individual@trustshare.app", "user").status_code == 200

    # 7. Deleting custom role gracefully resets member back to built-in Member
    del_role = client.delete(f"/api/teams/{org_id}/roles/{custom_role['id']}", headers=org_headers)
    assert del_role.status_code == 200
    members_after = client.get(f"/api/teams/{org_id}/members", headers=org_headers).json()
    ind_after = next(m for m in members_after if m["email"] == "individual@trustshare.app")
    assert ind_after["role"] == "member"
    assert ind_after["role_label"] == "Member"
