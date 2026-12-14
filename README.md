# TrustShare — Secure File-Sharing System (Modules 1, 2 & 3)

A 3rd-year B.Tech IT implementation of **TrustShare** built with **Next.js + FastAPI + MySQL** (with zero-config SQLite fallback for instant local testing) and **Server-Side AES-256-GCM Envelope Encryption**.

## Implemented Modules

- **Module 1 — User Authentication & RBAC**
  - User registration & login (`bcrypt` password hashing)
  - JWT Access Tokens (15 min) + Refresh Tokens (7 days) with `jti`
  - Role-Based Access Control (`user`, `admin`)
  - Multi-Factor Authentication (TOTP via `pyotp` + QR code)
  - Session Management (view active sessions, revoke individual sessions)
  - Password Recovery (6-digit OTP with 10-minute expiry)
  - Google OAuth2 integration (+ built-in local OAuth2 demo flow when GCP keys are omitted)
- **Module 2 — File Management + Server-Side AES-256-GCM Encryption**
  - Secure file upload (25 MB cap, filename sanitization, auto-categorization)
  - Per-file 256-bit Data Encryption Key (DEK) wrapped by Master Key (KEK)
  - Folder hierarchy CRUD (create, rename, delete folders)
  - File search (`q`), category & folder filtering, sorting, and metadata editing
  - File version management (upload new versions, list & download any past version)
- **Module 3 — Secure Sharing & Share Activity Monitoring**
  - Cryptographic shareable links (only `SHA-256(token)` stored in DB)
  - Access levels: `public`, `authenticated`, `specific_email`
  - Permission control: `view` (inline) vs. `download` (attachment)
  - Optional link password protection, expiration timestamp, and `max_downloads` enforcement
  - Instant link revocation & per-link **Share Activity Monitoring** audit trail

---

## Local Setup (No Docker Required)

### 1. MySQL Setup (Recommended)
Run `mysql_setup.sql` in MySQL Workbench or CLI:
```sql
CREATE DATABASE IF NOT EXISTS trustshare CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```
Then update `backend/.env`:
```env
DATABASE_URL=mysql+pymysql://root:YOUR_MYSQL_PASSWORD@localhost:3306/trustshare
```
*(Or keep `DATABASE_URL=sqlite:///./trustshare.db` for instant testing without MySQL credentials.)*

### 2. Backend (FastAPI)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```
API docs: `http://localhost:8000/docs`

### 3. Frontend (Next.js)
```powershell
cd frontend
npm install
npm run dev
```
Open `http://localhost:3000`.

### 4. Run Automated Security & Module Tests
```powershell
cd backend
.\.venv\Scripts\pytest -v
```

---

## Free & Easy Cloud Deployment Guide (No AWS Required)

Instead of complex AWS IAM/EC2/RDS/S3 setup, deploy TrustShare in ~15 minutes for **$0/month**:

| Layer | Free Service | Setup Steps |
| :--- | :--- | :--- |
| **Frontend (Next.js)** | **Vercel** (Free Hobby) | Import GitHub repo, set Root Directory = `frontend`, add env `NEXT_PUBLIC_API_URL=https://your-api.onrender.com` |
| **Backend (FastAPI)** | **Render** (Free Web Service) | Root Directory = `backend`, Build: `pip install -r requirements.txt`, Start: `uvicorn app.main:app --host 0.0.0.0 --port $PORT` |
| **Managed MySQL** | **Aiven** or **TiDB Cloud Serverless** (Free Tier) | Create a free MySQL database, copy the connection string, set `DATABASE_URL=mysql+pymysql://user:pass@host:port/trustshare` in Render |
| **Encrypted File Storage** | **Supabase Storage** (Free 1 GB) | Create a private bucket `trustshare-encrypted`, set `STORAGE_BACKEND=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_BUCKET` in Render |

> **Why Supabase Storage instead of Render local disk?** Render's free tier wipes local disk on redeploy/restart; Supabase Storage keeps your AES-256 encrypted blobs persistent with 2 environment variables and zero AWS S3 configuration.
