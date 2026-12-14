from datetime import datetime, timedelta, timezone
from pathlib import Path

import pyotp
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.db.database import Base, get_db
from app.main import app
from app.models.models import FileVersion, ShareLink, User


@pytest.fixture()
def test_env(tmp_path, monkeypatch):
    storage_dir = tmp_path / "enc_storage"
    storage_dir.mkdir(parents=True, exist_ok=True)
    db_path = tmp_path / "test_trustshare.db"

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
        yield client, TestingSessionLocal, storage_dir

    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _register_and_headers(client: TestClient, email: str, password: str = "StrongPass123!") -> tuple[dict, dict]:
    res = client.post(
        "/api/auth/register",
        json={"email": email, "full_name": email.split("@")[0], "password": password},
    )
    assert res.status_code == 201, res.text
    data = res.json()
    return data, {"Authorization": f"Bearer {data['access_token']}"}


def test_module1_auth_rbac_mfa_recovery_sessions_oauth(test_env):
    client, SessionLocal, _ = test_env

    # 1. Register & RBAC check
    reg_data, user_headers = _register_and_headers(client, "alice@btech.edu")
    rbac_denied = client.get("/api/auth/admin/users", headers=user_headers)
    assert rbac_denied.status_code == 403

    # Promote to admin in DB and verify RBAC allows
    with SessionLocal() as db:
        u = db.query(User).filter(User.email == "alice@btech.edu").first()
        u.role = "admin"
        db.commit()
    rbac_allowed = client.get("/api/auth/admin/users", headers=user_headers)
    assert rbac_allowed.status_code == 200
    assert len(rbac_allowed.json()) == 1

    # 2. MFA Setup + Login Enforcement
    setup_res = client.post("/api/auth/mfa/setup", headers=user_headers)
    assert setup_res.status_code == 200
    secret = setup_res.json()["secret"]
    assert setup_res.json()["qr_code_data_url"].startswith("data:image/png;base64,")

    totp = pyotp.TOTP(secret)
    verify_res = client.post("/api/auth/mfa/verify", json={"code": totp.now()}, headers=user_headers)
    assert verify_res.status_code == 200

    # Login without MFA code fails with 403 MFA_REQUIRED
    login_no_mfa = client.post(
        "/api/auth/login",
        json={"email": "alice@btech.edu", "password": "StrongPass123!"},
    )
    assert login_no_mfa.status_code == 403
    assert login_no_mfa.json()["detail"] == "MFA_REQUIRED"

    # Login with valid MFA code succeeds
    login_mfa = client.post(
        "/api/auth/login",
        json={"email": "alice@btech.edu", "password": "StrongPass123!", "mfa_code": totp.now()},
    )
    assert login_mfa.status_code == 200
    second_headers = {"Authorization": f"Bearer {login_mfa.json()['access_token']}"}

    # 3. Session listing & revocation
    sess_res = client.get("/api/auth/sessions", headers=second_headers)
    assert sess_res.status_code == 200
    sessions = sess_res.json()
    assert len(sessions) >= 2
    latest_sid = sessions[0]["id"]
    rev_res = client.delete(f"/api/auth/sessions/{latest_sid}", headers=second_headers)
    assert rev_res.status_code == 200

    # Revoked session token is rejected immediately
    me_after_revoke = client.get("/api/auth/me", headers=second_headers)
    assert me_after_revoke.status_code == 401

    # 4. Password recovery OTP
    forgot_res = client.post("/api/auth/forgot-password", json={"email": "alice@btech.edu"})
    assert forgot_res.status_code == 200
    otp = forgot_res.json()["dev_otp"]

    reset_res = client.post(
        "/api/auth/reset-password",
        json={"email": "alice@btech.edu", "otp": otp, "new_password": "NewPassword999!"},
    )
    assert reset_res.status_code == 200

    # Old password fails, new password works
    old_pw_login = client.post(
        "/api/auth/login",
        json={"email": "alice@btech.edu", "password": "StrongPass123!", "mfa_code": totp.now()},
    )
    assert old_pw_login.status_code == 401

    new_pw_login = client.post(
        "/api/auth/login",
        json={"email": "alice@btech.edu", "password": "NewPassword999!", "mfa_code": totp.now()},
    )
    assert new_pw_login.status_code == 200

    # 5. OAuth2 demo flow
    oauth_res = client.post(
        "/api/auth/oauth/google/demo",
        json={"email": "oauth_user@gmail.com", "full_name": "OAuth Student"},
    )
    assert oauth_res.status_code == 200
    assert oauth_res.json()["user"]["oauth_provider"] == "google-demo"


def test_module2_folders_encryption_tamper_versions_search(test_env):
    client, SessionLocal, storage_dir = test_env
    _, headers = _register_and_headers(client, "bob@btech.edu")

    # 1. Folder CRUD
    f_res = client.post("/api/folders", json={"name": "Semester 6"}, headers=headers)
    assert f_res.status_code == 201
    folder_id = f_res.json()["id"]

    rename_res = client.patch(f"/api/folders/{folder_id}", json={"name": "Sem 6 Notes"}, headers=headers)
    assert rename_res.status_code == 200
    assert rename_res.json()["name"] == "Sem 6 Notes"

    # 2. Encrypted upload & ciphertext-on-disk verification
    secret_v1 = b"SECRET_PROJECT_REPORT_CONTENT_V1"
    up_res = client.post(
        "/api/files/upload",
        headers=headers,
        data={"folder_id": str(folder_id), "description": "CN lab report", "tags": "cn,exam"},
        files={"uploaded_file": ("report.txt", secret_v1, "text/plain")},
    )
    assert up_res.status_code == 201, up_res.text
    file_id = up_res.json()["id"]
    assert up_res.json()["category"] == "documents"

    # Verify stored blob on disk does NOT contain plaintext
    enc_files = list(Path(storage_dir).glob("*.enc"))
    assert len(enc_files) == 1
    disk_bytes = enc_files[0].read_bytes()
    assert b"SECRET_PROJECT_REPORT_CONTENT_V1" not in disk_bytes

    # 3. Search, filter & metadata update
    search_res = client.get("/api/files", params={"q": "CN lab", "category": "documents"}, headers=headers)
    assert search_res.status_code == 200
    assert len(search_res.json()) == 1

    patch_res = client.patch(
        f"/api/files/{file_id}",
        json={"original_name": "final_report.txt", "tags": "cn,final"},
        headers=headers,
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["original_name"] == "final_report.txt"

    # 4. Version upload & download older version v1 vs v2
    secret_v2 = b"UPDATED_SECRET_CONTENT_V2"
    v2_res = client.post(
        f"/api/files/{file_id}/versions",
        headers=headers,
        files={"uploaded_file": ("final_report.txt", secret_v2, "text/plain")},
    )
    assert v2_res.status_code == 201
    assert v2_res.json()["current_version"] == 2

    dl_v1 = client.get(f"/api/files/{file_id}/download", params={"version": 1}, headers=headers)
    assert dl_v1.status_code == 200
    assert dl_v1.content == secret_v1

    dl_v2 = client.get(f"/api/files/{file_id}/download", headers=headers)
    assert dl_v2.status_code == 200
    assert dl_v2.content == secret_v2

    # 5. Tamper detection: flip 1 byte in v2 encrypted blob -> AESGCM rejects with InvalidTag (500)
    with SessionLocal() as db:
        v2_row = db.query(FileVersion).filter(FileVersion.file_id == file_id, FileVersion.version_num == 2).first()
        v2_blob = Path(storage_dir) / v2_row.storage_key
        tampered = bytearray(v2_blob.read_bytes())
        tampered[0] ^= 0xFF
        v2_blob.write_bytes(bytes(tampered))

    tamper_dl = client.get(f"/api/files/{file_id}/download", headers=headers)
    assert tamper_dl.status_code == 500
    assert "tampered" in tamper_dl.json()["detail"].lower()

    # 6. Delete folder moves file to root rather than deleting file
    del_folder = client.delete(f"/api/folders/{folder_id}", headers=headers)
    assert del_folder.status_code == 200
    file_after = client.get(f"/api/files/{file_id}", headers=headers)
    assert file_after.status_code == 200
    assert file_after.json()["folder_id"] is None


def test_module3_sharing_permissions_limits_expiry_revocation_logs(test_env):
    client, SessionLocal, _ = test_env
    _, owner_headers = _register_and_headers(client, "owner@btech.edu")
    _, recipient_headers = _register_and_headers(client, "friend@btech.edu")
    _, stranger_headers = _register_and_headers(client, "stranger@btech.edu")

    payload_bytes = b"CONFIDENTIAL_RESUME_PDF_BYTES"
    up_res = client.post(
        "/api/files/upload",
        headers=owner_headers,
        files={"uploaded_file": ("resume.pdf", payload_bytes, "application/pdf")},
    )
    assert up_res.status_code == 201
    file_id = up_res.json()["id"]

    # 1. Specific email + password + max_downloads=1
    share_res = client.post(
        "/api/shares",
        headers=owner_headers,
        json={
            "file_id": file_id,
            "label": "For friend only",
            "permission": "view",
            "access_level": "specific_email",
            "allowed_email": "friend@btech.edu",
            "password": "LinkSecret99",
            "expires_in_hours": 24,
            "max_downloads": 1,
        },
    )
    assert share_res.status_code == 201, share_res.text
    share_id = share_res.json()["id"]
    token = share_res.json()["token"]

    # Unauthenticated fails (401)
    unauth = client.post(f"/api/shares/public/{token}/access", json={"password": "LinkSecret99"})
    assert unauth.status_code == 401

    # Wrong user fails (403)
    wrong_user = client.post(
        f"/api/shares/public/{token}/access",
        headers=stranger_headers,
        json={"password": "LinkSecret99"},
    )
    assert wrong_user.status_code == 403

    # Right user + wrong password fails (403)
    wrong_pw = client.post(
        f"/api/shares/public/{token}/access",
        headers=recipient_headers,
        json={"password": "WrongPassword"},
    )
    assert wrong_pw.status_code == 403

    # Right user + right password succeeds (200) and uses inline disposition for "view"
    ok_res = client.post(
        f"/api/shares/public/{token}/access",
        headers=recipient_headers,
        json={"password": "LinkSecret99"},
    )
    assert ok_res.status_code == 200
    assert ok_res.content == payload_bytes
    assert ok_res.headers["content-disposition"].startswith("inline;")

    # 2nd attempt hits max_downloads=1 -> 403
    limit_res = client.post(
        f"/api/shares/public/{token}/access",
        headers=recipient_headers,
        json={"password": "LinkSecret99"},
    )
    assert limit_res.status_code == 403

    # Verify Share Activity Logs captured attempts
    act_res = client.get(f"/api/shares/{share_id}/activity", headers=owner_headers)
    assert act_res.status_code == 200
    actions = [row["action"] for row in act_res.json()]
    assert "view" in actions
    assert "denied_password" in actions
    assert "denied_limit" in actions
    assert "denied_auth" in actions

    # 2. Expiration enforcement (410 Gone)
    exp_share = client.post(
        "/api/shares",
        headers=owner_headers,
        json={"file_id": file_id, "permission": "download", "access_level": "public", "expires_in_hours": 1},
    ).json()
    with SessionLocal() as db:
        row = db.query(ShareLink).filter(ShareLink.id == exp_share["id"]).first()
        row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
        db.commit()

    exp_access = client.post(f"/api/shares/public/{exp_share['token']}/access")
    assert exp_access.status_code == 410

    # 3. Revocation enforcement (403 Forbidden)
    pub_share = client.post(
        "/api/shares",
        headers=owner_headers,
        json={"file_id": file_id, "permission": "download", "access_level": "public"},
    ).json()
    rev_res = client.delete(f"/api/shares/{pub_share['id']}", headers=owner_headers)
    assert rev_res.status_code == 200

    rev_access = client.post(f"/api/shares/public/{pub_share['token']}/access")
    assert rev_access.status_code == 403
