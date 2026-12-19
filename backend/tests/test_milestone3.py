import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.db.database import Base, get_db
from app.main import app


@pytest.fixture()
def m3_env(tmp_path, monkeypatch):
    storage_dir = tmp_path / "enc_storage"
    storage_dir.mkdir(parents=True, exist_ok=True)
    db_path = tmp_path / "test_m3.db"

    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(storage_dir))
    monkeypatch.setenv("STORAGE_BACKEND", "local")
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
        yield client

    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _register(client: TestClient, email: str, password: str = "StrongPass123!") -> dict:
    res = client.post(
        "/api/auth/register",
        json={"email": email, "full_name": email.split("@")[0], "password": password},
    )
    assert res.status_code == 201, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_key_rotation_and_decryption_compatibility(m3_env: TestClient):
    headers = _register(m3_env, "keyowner@btech.edu")

    raw_v1 = b"KEY_ROTATION_FILE_PAYLOAD"
    up_res = m3_env.post(
        "/api/files/upload",
        headers=headers,
        files={"uploaded_file": ("notes.txt", raw_v1, "text/plain")},
    )
    assert up_res.status_code == 201
    file_id = up_res.json()["id"]

    # Rotate v1 -> v2
    rot_res = m3_env.post("/api/monitoring/keys/rotate", headers=headers)
    assert rot_res.status_code == 200, rot_res.text
    rot_data = rot_res.json()
    assert rot_data["previous_version"] == "v1"
    assert rot_data["new_version"] == "v2"
    assert rot_data["files_rewrapped"] == 1

    # Verify old file still decrypts cleanly after rotation
    dl_res = m3_env.get(f"/api/files/{file_id}/download", headers=headers)
    assert dl_res.status_code == 200
    assert dl_res.content == raw_v1

    # Verify keys endpoint lists both v1 (retired, 0 versions) and v2 (active, 1 version)
    keys_res = m3_env.get("/api/monitoring/keys", headers=headers)
    assert keys_res.status_code == 200
    keys_by_ver = {k["version_label"]: k for k in keys_res.json()}
    assert keys_by_ver["v2"]["is_active"] is True
    assert keys_by_ver["v2"]["wrapped_file_versions"] == 1
    assert keys_by_ver["v1"]["is_active"] is False


def test_suspicious_activity_brute_force_and_share_probing(m3_env: TestClient):
    headers = _register(m3_env, "victim@btech.edu")

    # 1. Brute-force login: 4 failures -> 401, 5th failure -> 429 + BRUTE_FORCE_LOGIN alert
    for i in range(4):
        bad = m3_env.post("/api/auth/login", json={"email": "victim@btech.edu", "password": f"Wrong{i}!"})
        assert bad.status_code == 401

    fifth = m3_env.post("/api/auth/login", json={"email": "victim@btech.edu", "password": "Wrong5!"})
    assert fifth.status_code == 429

    # 2. Share probing: 5 wrong-password attempts -> SHARE_PROBING alert
    up = m3_env.post(
        "/api/files/upload",
        headers=headers,
        files={"uploaded_file": ("secret.txt", b"TOP_SECRET", "text/plain")},
    )
    file_id = up.json()["id"]
    share = m3_env.post(
        "/api/shares",
        headers=headers,
        json={"file_id": file_id, "password": "CorrectPassword", "expires_in_hours": 12},
    ).json()

    for _ in range(5):
        denied = m3_env.post(f"/api/shares/public/{share['token']}/access", json={"password": "Guess"})
        assert denied.status_code == 403

    alerts_res = m3_env.get("/api/monitoring/alerts", headers=headers)
    assert alerts_res.status_code == 200
    alert_types = {a["alert_type"] for a in alerts_res.json()}
    assert "BRUTE_FORCE_LOGIN" in alert_types
    assert "SHARE_PROBING" in alert_types

    # Resolve an alert
    first_alert_id = alerts_res.json()[0]["id"]
    res_resolve = m3_env.patch(f"/api/monitoring/alerts/{first_alert_id}/resolve", headers=headers)
    assert res_resolve.status_code == 200
    assert res_resolve.json()["is_resolved"] is True


def test_notifications_audit_analytics_and_csv_reports(m3_env: TestClient):
    headers = _register(m3_env, "analyst@btech.edu")

    up = m3_env.post(
        "/api/files/upload",
        headers=headers,
        files={"uploaded_file": ("data.csv", b"col1,col2\n1,2\n", "text/csv")},
    )
    assert up.status_code == 201
    file_id = up.json()["id"]

    # Create share expiring in 12 hours -> triggers expiry reminder notification + share notification
    share = m3_env.post(
        "/api/shares",
        headers=headers,
        json={"file_id": file_id, "permission": "download", "access_level": "public", "expires_in_hours": 12},
    ).json()

    # Access share -> triggers download notification
    dl = m3_env.post(f"/api/shares/public/{share['token']}/access")
    assert dl.status_code == 200

    # Notifications check + mark all read
    notif_res = m3_env.get("/api/monitoring/notifications", headers=headers)
    assert notif_res.status_code == 200
    notif_data = notif_res.json()
    assert notif_data["unread_count"] >= 2
    notif_types = {n["notif_type"] for n in notif_data["items"]}
    assert "share" in notif_types
    assert "download" in notif_types
    assert "expiry_reminder" in notif_types

    read_all = m3_env.post("/api/monitoring/notifications/read-all", headers=headers)
    assert read_all.status_code == 200
    notif_after = m3_env.get("/api/monitoring/notifications", headers=headers).json()
    assert notif_after["unread_count"] == 0

    # Audit logs check
    audit_res = m3_env.get("/api/monitoring/audit-logs", headers=headers)
    assert audit_res.status_code == 200
    actions = {row["action"] for row in audit_res.json()}
    assert {"REGISTER", "FILE_UPLOAD", "SHARE_CREATED", "SHARE_ACCESSED"}.issubset(actions)

    # Analytics overview check
    overview_res = m3_env.get("/api/analytics/overview", headers=headers)
    assert overview_res.status_code == 200
    ov = overview_res.json()
    assert ov["total_files"] == 1
    assert ov["total_versions"] == 1
    assert ov["used_bytes"] == len(b"col1,col2\n1,2\n")
    assert ov["summary"]["total_uploads"] == 1
    assert ov["summary"]["total_downloads"] == 1
    assert ov["summary"]["active_shares"] == 1
    assert len(ov["daily_activity"]) == 7

    # CSV Reports check
    act_csv = m3_env.get("/api/analytics/reports/activity", params={"format": "csv"}, headers=headers)
    assert act_csv.status_code == 200
    assert act_csv.headers["content-type"].startswith("text/csv")
    assert "FILE_UPLOAD" in act_csv.text

    sec_csv = m3_env.get("/api/analytics/reports/security", params={"format": "csv"}, headers=headers)
    assert sec_csv.status_code == 200
    assert sec_csv.headers["content-type"].startswith("text/csv")
    assert "REGISTER" in sec_csv.text
