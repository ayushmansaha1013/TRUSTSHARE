# TrustShare — Encrypted File-Sharing & Digital Collaboration Platform

TrustShare is a zero-trust, encrypted-by-default file-sharing and collaboration platform built with **Next.js 15 (TypeScript + Tailwind CSS)** and **Python FastAPI**, supporting **MySQL / PostgreSQL**, **MongoDB**, **Redis**, and **AWS S3** cloud storage.

---

## Key Features

### Milestone 1 — Core Vault, Auth & RBAC
- **Authentication & Sessions:** `bcrypt` password hashing, JWT access + rotating refresh tokens, JTI logout denylist, Redis brute-force rate limiting, and active session management.
- **Two-Factor Authentication (MFA):** RFC 6238 TOTP setup (QR code), verification, and disablement.
- **Role-Based Access Control (RBAC):** 4 enforced roles (`admin`, `manager`, `member`, `guest`) with per-user storage quotas.
- **Secure Upload Pipeline:** Filename sanitization, extension denylist, magic-byte inspection (blocks disguised executables), SHA-256 integrity hashing, and **64 KiB chunked AES-256-GCM envelope encryption**.
- **File Management Dashboard:** Nested folders, breadcrumbs, version history, trash/restore, permanent key-shredding delete, immutable audit logs, and admin RBAC console.

### Milestone 2 — Cloud Storage, Secure Sharing & Key Management
- **Cloud Storage (`boto3` S3):** Pluggable `STORAGE_BACKEND=s3` adapter for AWS S3 (or S3-compatible stores) alongside the local encrypted vault.
- **Temporary Expiring Share Links:** High-entropy token links (`POST /api/v1/shares/links`) with configurable `expires_in_hours`, `max_downloads`, optional password protection, and instant revocation.
- **Public Token-Gated Download Page:** `/share/[token]` with password prompt, expiry/download-limit status, and on-the-fly decryption.
- **Per-File Access Control (ACLs):** Granular `view` / `download` / `edit` permissions per user per file.
- **Encryption Key Management:** Master KEK status & **zero-reencryption KEK rotation** (`POST /api/v1/keys/rotate`) that re-wraps 32-byte File DEKs without re-encrypting stored blobs.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, Axios |
| **Backend** | Python 3.12+, FastAPI, SQLAlchemy 2, Alembic, Pydantic v2, `cryptography`, `boto3` |
| **Databases** | MySQL 8.0 or PostgreSQL 16+ (primary), MongoDB 7 (audit logs, with JSONL fallback), Redis 7 (sessions/cache) |
| **Cloud Storage** | AWS S3 (`STORAGE_BACKEND=s3`) or Local Encrypted Vault (`STORAGE_BACKEND=local`) |

---

## Quick Start (Local)

### 1. Backend
```bash
cd trustshare/backend
pip install -r requirements.txt
# Configure trustshare/.env (see .env.example)
alembic upgrade head
python -m scripts.seed_demo
uvicorn app.main:app --reload --port 8000
