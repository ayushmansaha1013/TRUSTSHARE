"""
TrustShare Performance Benchmark Script (Section 8 of Project Specification).

Measures:
1. AES-256-GCM envelope encryption & decryption speed + throughput (1 MB, 5 MB, 10 MB)
2. End-to-end API latency for /api/health, upload, download, and /api/analytics/overview
3. Concurrent file downloads (10 parallel workers)
"""

import json
import os
import statistics
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# Ensure backend/ is importable when executed as `python scripts/benchmark_performance.py`
BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.core.crypto import decrypt_file_bytes, encrypt_file_bytes  # noqa: E402
from app.db.database import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402


def benchmark_crypto() -> list[dict]:
    results = []
    for mb in (1, 5, 10):
        payload = os.urandom(mb * 1024 * 1024)
        aad = b"file:1:v:1"

        t0 = time.perf_counter()
        ct, wdek, fnonce, wnonce, _ = encrypt_file_bytes(payload, associated_data=aad, key_version="v1")
        enc_ms = (time.perf_counter() - t0) * 1000.0

        t1 = time.perf_counter()
        pt = decrypt_file_bytes(ct, wdek, fnonce, wnonce, associated_data=aad, key_version="v1")
        dec_ms = (time.perf_counter() - t1) * 1000.0
        assert len(pt) == len(payload)

        results.append(
            {
                "size_mb": mb,
                "encrypt_ms": round(enc_ms, 2),
                "encrypt_mb_per_s": round(mb / (enc_ms / 1000.0), 2),
                "decrypt_ms": round(dec_ms, 2),
                "decrypt_mb_per_s": round(mb / (dec_ms / 1000.0), 2),
            }
        )
    return results


def benchmark_api() -> dict:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        storage_dir = tmp_path / "enc"
        storage_dir.mkdir(parents=True, exist_ok=True)
        db_path = tmp_path / "bench.db"

        os.environ["DATABASE_URL"] = f"sqlite:///{db_path}"
        os.environ["LOCAL_STORAGE_DIR"] = str(storage_dir)
        os.environ["STORAGE_BACKEND"] = "local"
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
            reg = client.post(
                "/api/auth/register",
                json={"email": "bench@btech.edu", "full_name": "Benchmark", "password": "StrongPass123!"},
            )
            headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

            # Health latency (10 samples)
            health_times = []
            for _ in range(10):
                t0 = time.perf_counter()
                r = client.get("/api/health")
                assert r.status_code == 200
                health_times.append((time.perf_counter() - t0) * 1000.0)

            # 1 MB upload latency
            payload_1mb = os.urandom(1024 * 1024)
            t_up = time.perf_counter()
            up_res = client.post(
                "/api/files/upload",
                headers=headers,
                files={"uploaded_file": ("bench_1mb.bin", payload_1mb, "application/octet-stream")},
            )
            upload_1mb_ms = (time.perf_counter() - t_up) * 1000.0
            assert up_res.status_code == 201
            file_id = up_res.json()["id"]

            # 1 MB download latency
            t_dl = time.perf_counter()
            dl_res = client.get(f"/api/files/{file_id}/download", headers=headers)
            download_1mb_ms = (time.perf_counter() - t_dl) * 1000.0
            assert dl_res.status_code == 200

            # Analytics overview latency
            t_an = time.perf_counter()
            an_res = client.get("/api/analytics/overview", headers=headers)
            analytics_ms = (time.perf_counter() - t_an) * 1000.0
            assert an_res.status_code == 200

            # 10 concurrent share downloads
            share_res = client.post(
                "/api/shares",
                headers=headers,
                json={"file_id": file_id, "permission": "download", "access_level": "public"},
            )
            token = share_res.json()["token"]

            def _worker(_idx: int) -> float:
                t0 = time.perf_counter()
                res = client.post(f"/api/shares/public/{token}/access")
                assert res.status_code == 200
                return (time.perf_counter() - t0) * 1000.0

            t_conc_start = time.perf_counter()
            with ThreadPoolExecutor(max_workers=10) as pool:
                worker_latencies = list(pool.map(_worker, range(10)))
            conc_total_ms = (time.perf_counter() - t_conc_start) * 1000.0

        app.dependency_overrides.clear()
        engine.dispose()
        get_settings.cache_clear()

    return {
        "health_avg_ms": round(statistics.mean(health_times), 2),
        "upload_1mb_ms": round(upload_1mb_ms, 2),
        "download_1mb_ms": round(download_1mb_ms, 2),
        "analytics_overview_ms": round(analytics_ms, 2),
        "concurrent_10_downloads_total_ms": round(conc_total_ms, 2),
        "concurrent_10_downloads_avg_ms": round(statistics.mean(worker_latencies), 2),
    }


def main() -> None:
    crypto_stats = benchmark_crypto()
    api_stats = benchmark_api()
    output = {"crypto_aes256_gcm": crypto_stats, "api_latency": api_stats}

    out_path = BACKEND_DIR / "scripts" / "benchmark_results.json"
    out_path.write_text(json.dumps(output, indent=2), encoding="utf-8")
    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()
