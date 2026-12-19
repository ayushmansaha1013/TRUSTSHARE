from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.db.database import Base, get_db
from app.main import app


@pytest.fixture()
def sec_env(tmp_path, monkeypatch):
    storage_dir = tmp_path / "enc_storage"
    storage_dir.mkdir(parents=True, exist_ok=True)
    db_path = tmp_path / "test_sec.db"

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
        yield client, storage_dir

    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _register(client: TestClient, email: str) -> dict:
    res = client.post(
        "/api/auth/register",
        json={"email": email, "full_name": email.split("@")[0], "password": "StrongPass123!"},
    )
    assert res.status_code == 201, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_security_headers_and_idor_protection(sec_env):
    client, _ = sec_env

    # 1. Verify HTTP security headers on health endpoint
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.headers.get("x-content-type-options") == "nosniff"
    assert health.headers.get("x-frame-options") == "DENY"
    assert health.headers.get("referrer-policy") == "no-referrer"

    # 2. IDOR / Broken Access Control between User A and User B
    headers_a = _register(client, "usera@btech.edu")
    headers_b = _register(client, "userb@btech.edu")

    folder_a = client.post("/api/folders", json={"name": "Private A"}, headers=headers_a).json()
    file_a = client.post(
        "/api/files/upload",
        headers=headers_a,
        data={"folder_id": str(folder_a["id"])},
        files={"uploaded_file": ("secret_a.txt", b"USER_A_PRIVATE_DATA", "text/plain")},
    ).json()
    fid = file_a["id"]

    # User B must not be able to read, modify, version, download, share, or delete User A's file
    assert client.get(f"/api/files/{fid}", headers=headers_b).status_code == 404
    assert client.patch(f"/api/files/{fid}", json={"original_name": "hacked.txt"}, headers=headers_b).status_code == 404
    assert client.get(f"/api/files/{fid}/versions", headers=headers_b).status_code == 404
    assert client.get(f"/api/files/{fid}/download", headers=headers_b).status_code == 404
    assert client.delete(f"/api/files/{fid}", headers=headers_b).status_code == 404
    assert client.post("/api/shares", json={"file_id": fid}, headers=headers_b).status_code == 404
    assert client.delete(f"/api/folders/{folder_a['id']}", headers=headers_b).status_code == 404


def test_path_traversal_unique_dek_and_size_limit(sec_env, monkeypatch):
    client, storage_dir = sec_env
    headers = _register(client, "hardening@btech.edu")

    # 1. Path traversal sanitization
    up_trav = client.post(
        "/api/files/upload",
        headers=headers,
        files={"uploaded_file": ("../../evil.txt", b"SAFE_CONTENT", "text/plain")},
    )
    assert up_trav.status_code == 201
    assert up_trav.json()["original_name"] == "evil.txt"

    # 2. Same plaintext uploaded twice produces 2 distinct ciphertext blobs (unique DEK + nonce)
    same_bytes = b"IDENTICAL_PLAINTEXT_PAYLOAD_" * 50
    u1 = client.post("/api/files/upload", headers=headers, files={"uploaded_file": ("dup1.txt", same_bytes, "text/plain")})
    u2 = client.post("/api/files/upload", headers=headers, files={"uploaded_file": ("dup2.txt", same_bytes, "text/plain")})
    assert u1.status_code == 201 and u2.status_code == 201

    enc_blobs = [p.read_bytes() for p in Path(storage_dir).glob("*.enc")]
    assert len(enc_blobs) == 3
    assert enc_blobs[1] != enc_blobs[2]

    # 3. Upload size cap enforcement -> 413 Request Entity Too Large
    monkeypatch.setenv("MAX_UPLOAD_SIZE_BYTES", "1024")
    get_settings.cache_clear()
    too_big = client.post(
        "/api/files/upload",
        headers=headers,
        files={"uploaded_file": ("big.bin", b"A" * 2048, "application/octet-stream")},
    )
    assert too_big.status_code == 413
