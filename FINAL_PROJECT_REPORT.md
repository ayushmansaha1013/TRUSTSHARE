# TrustShare — Secure File-Sharing System (Final Project Report)

**Course:** B.Tech IT (3rd Year)  
**Project Title:** TrustShare: Secure File-Sharing System  
**Tech Stack:** Next.js 15 (React 19 + Tailwind CSS + Axios) • FastAPI (Python 3.12 + SQLAlchemy + PyMySQL) • AES-256-GCM Envelope Encryption • MySQL 8.0 / SQLite • Docker & NGINX • Render + Vercel  

---

## 1. Executive Summary & Objectives

TrustShare is a secure file-sharing and document management platform designed to protect sensitive files at rest and in transit while enabling controlled collaboration. Unlike basic file-upload portals, TrustShare enforces **server-side AES-256-GCM envelope encryption** before any file touches storage, pairs every share link with **cryptographic token hashing (`SHA-256`)**, and provides **real-time audit logging, rule-based intrusion/anomaly detection, notifications, and analytics**.

### Achieved Project Outcomes
1. **Authentication & RBAC (Module 1):** Implemented `bcrypt` password hashing, JWT Access/Refresh tokens, Role-Based Access Control (`user` / `admin`), TOTP Multi-Factor Authentication (`pyotp` + QR code), active session management/revocation, OTP password recovery, and Google OAuth2 integration.
2. **Encrypted File & Folder Management (Module 2):** Built hierarchical folders, validated uploads (25 MB cap, path-traversal sanitization), automatic categorization, search/sort/filter, version control (`v1`, `v2`, ...), and **AES-256-GCM envelope encryption** with HKDF-SHA256 Master Key rotation (`v1 → v2`).
3. **Controlled Secure Sharing (Module 3):** Implemented share links with `view` vs. `download` permissions, `public` / `authenticated` / `specific_email` access levels, optional password protection, expiration timers (`410 Gone`), `max_downloads` enforcement (`403 Forbidden`), instant revocation, and per-link visitor monitoring.
4. **Monitoring, Alerts & Analytics (Module 3):** Built immutable `audit_logs`, in-app `notifications` (including 24-hour link expiry reminders), rule-based suspicious activity detection (`BRUTE_FORCE_LOGIN`, `SHARE_PROBING`, `BULK_DOWNLOAD_SPIKE`), an interactive Analytics Dashboard, and CSV/JSON compliance report exports.
5. **Testing, Optimization & Deployment (Milestone 4):** Hardened FastAPI with GZip compression and HTTP security headers, verified 8 automated security/functional test suites, benchmarked cryptographic throughput, added mobile-responsive navigation, and containerized the full stack with Docker, MySQL 8.0, and NGINX.

---

## 2. System Architecture

```text
User Browser (Web / Mobile)
   │  HTTP/HTTPS
   ▼
NGINX Reverse Proxy (:80 / :8080)
   ├── /api/* , /docs ──► FastAPI Backend (:8000) [GZip + Security Headers + JWT]
   │                          ├── AES-256-GCM Envelope Crypto (Per-file DEK + Versioned KEK)
   │                          ├── Local Encrypted Disk OR Supabase Private Bucket (.enc blobs)
   │                          └── SQLAlchemy ORM ──► MySQL 8.0 / TiDB Cloud / SQLite
   └── /*              ──► Next.js 15 Standalone Frontend (:3000)
```

### Database Schema (12 Relational Tables)
- **Auth & Security:** `users`, `user_sessions`, `password_reset_tokens`
- **Storage & Crypto:** `folders`, `files`, `file_versions`, `encryption_keys`
- **Sharing & Monitoring:** `share_links`, `share_activity_logs`, `audit_logs`, `notifications`, `security_alerts`

---

## 3. Security Architecture & Verification

### Server-Side AES-256-GCM Envelope Encryption
1. **Unique Per-File Key (DEK):** On upload, FastAPI generates a fresh 256-bit DEK and a random 96-bit nonce.
2. **Authenticated Encryption:** File bytes are encrypted with `AESGCM(dek)` and bound to `associated_data = b"file:<id>:v:<ver>"`. Any single-byte tampering causes decryption to fail immediately with `InvalidTag`.
3. **Key Wrapping & Rotation:** The DEK is wrapped with the active Master Key (`KEK`). Rotating the Master Key (`v1 → v2`) derives a new KEK via `HKDF-SHA256` and re-wraps only the small DEKs in SQL without re-uploading or re-encrypting stored blobs.

### Automated Test Results (`pytest -v`)
All **8 test suites** across Milestones 1–4 passed (`8 passed in 29.82s`):
- **Module 1:** Registration, login, RBAC (`403` for non-admin, `200` for admin), MFA QR setup & enforcement, session revocation, OTP password recovery, OAuth2 demo login.
- **Module 2:** Folder CRUD, encrypted `.enc` storage verification (plaintext absent on disk), `InvalidTag` tamper detection, version history (`v1` vs `v2`), search/metadata editing.
- **Module 3:** Specific-email + password + `max_downloads=1` enforcement, `410 Gone` expiration, revocation, `BRUTE_FORCE_LOGIN` (`429` block after 5 failures), `SHARE_PROBING` alert, notifications + expiry reminders, analytics totals, CSV exports.
- **Milestone 4 Security Hardening:** HTTP security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`), cross-user IDOR isolation (`404`), `../../evil.txt` path-traversal sanitization, distinct ciphertexts for identical plaintexts, and `413` upload size limit enforcement.

---

## 4. Performance Benchmarks (Section 8 Metrics)

Measured locally via `backend/scripts/benchmark_performance.py` (`backend/scripts/benchmark_results.json`):

### AES-256-GCM Cryptographic Throughput
| Payload Size | Encrypt Time | Encrypt Throughput | Decrypt Time | Decrypt Throughput |
| :--- | :--- | :--- | :--- | :--- |
| **1 MB** | 4.42 ms | 226.40 MB/s | 0.98 ms | 1,017.29 MB/s |
| **5 MB** | 11.18 ms | 447.40 MB/s | 5.79 ms | 864.18 MB/s |
| **10 MB** | 22.88 ms | 437.11 MB/s | 10.23 ms | 977.26 MB/s |

### API Response & Concurrency Latency
| Operation | Measured Latency |
| :--- | :--- |
| `/api/health` (10-request avg) | **3.26 ms** |
| `/api/analytics/overview` | **46.06 ms** |
| 1 MB Encrypted Upload (`POST /api/files/upload`) | **141.97 ms** |
| 1 MB Decrypted Download (`GET /api/files/{id}/download`) | **2,230.27 ms** |
| 10 Concurrent Share Downloads (total / avg per worker) | **16,789.17 ms** / **16,468.29 ms** |

---

## 5. Deployment Options

### A. Containerized Full Stack (Docker Compose + NGINX)
```powershell
docker compose up -d --build
```
Access the unified platform via NGINX at **`http://localhost:8080`** (MySQL 8.0 + FastAPI + Next.js standalone).

### B. Free Cloud Deployment (Render Docker + Vercel + TiDB + Supabase)
Full step-by-step instructions are documented in [DEPLOY_RENDER_VERCEL.md](file:///C:/Users/indra/.gemini/antigravity/scratch/trustshare/DEPLOY_RENDER_VERCEL.md):
- **Frontend:** Vercel (Next.js App Router)
- **Backend:** Render Web Service (Docker runtime using `backend/Dockerfile` + `render.yaml`)
- **Database:** TiDB Cloud Serverless (MySQL with `DB_SSL=true`)
- **Object Storage:** Supabase Storage private bucket (`STORAGE_BACKEND=supabase`)
