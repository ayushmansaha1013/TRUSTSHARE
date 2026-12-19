# TrustShare — Live Cloud Deployment Guide (Render Docker + Vercel + TiDB/Supabase)

Deploy the entire **TrustShare** Milestone 4 platform live over **HTTPS** with **$0/month and no credit card**:

---

## Step 1: Push Your Code to GitHub
Open PowerShell inside `C:\Users\indra\.gemini\antigravity\scratch\trustshare`:
```powershell
git init
git add .
git commit -m "TrustShare Milestone 4 complete"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/trustshare.git
git push -u origin main
```
*(Our `.gitignore` automatically keeps `.env`, `.venv`, `node_modules`, and local `.db`/`.enc` files private.)*

---

## Step 2: Free Cloud MySQL (TiDB Cloud Serverless)
1. Sign up free at **https://tidbcloud.com** (Continue with Google/GitHub).
2. Click **Create Cluster** → choose **Starter / Serverless (\$0)** → click **Create**.
3. Open **SQL Editor** and run:
   ```sql
   CREATE DATABASE IF NOT EXISTS trustshare;
   ```
4. Click **Connect → Generate Password** and save your URL:
   ```text
   mysql+pymysql://USER:PASSWORD@HOST:4000/trustshare
   ```

---

## Step 3: Free Persistent Encrypted Blob Storage (Supabase Storage)
1. Create a free project at **https://supabase.com**.
2. Go to **Storage → New Bucket** → name it `trustshare-encrypted` → keep **Public** unchecked (private).
3. Copy **Project URL** and **`service_role` secret** from **Project Settings → API**.

---

## Step 4: Deploy Backend (Docker) on Render
1. Sign in at **https://render.com** with GitHub.
2. Click **New → Web Service** → select your `trustshare` repo.
3. Configure:
   - **Root Directory:** `backend`
   - **Language / Runtime:** **Docker** (Render auto-detects `backend/Dockerfile`)
   - **Instance Type:** **Free**
4. Add **Environment Variables**:
   - `DATABASE_URL`: your TiDB Cloud URL
   - `DB_SSL`: `true`
   - `JWT_SECRET_KEY`: any long random secret string
   - `MASTER_ENCRYPTION_KEY`: `c2VjdXJlLXRydXN0c2hhcmUtMzItYnl0ZS1rZXktMDE=` *(or generate your own 32-byte base64 key)*
   - `KEY_VERSION`: `v1`
   - `STORAGE_BACKEND`: `supabase`
   - `SUPABASE_URL`: your Supabase Project URL
   - `SUPABASE_SERVICE_KEY`: your Supabase `service_role` key
   - `SUPABASE_BUCKET`: `trustshare-encrypted`
   - `FRONTEND_URL`: `https://YOUR-VERCEL-APP.vercel.app` *(update this right after Step 5!)*
5. Deploy and verify `https://YOUR-RENDER-APP.onrender.com/api/health` returns `{"status":"ok",...}`.

---

## Step 5: Deploy Frontend on Vercel
1. Sign in at **https://vercel.com** with GitHub.
2. Click **Add New → Project** → import your `trustshare` repo.
3. Set **Root Directory** to `frontend`.
4. Add Environment Variable:
   - `NEXT_PUBLIC_API_URL` = `https://YOUR-RENDER-APP.onrender.com` *(no trailing slash)*
5. Click **Deploy** → copy your live `https://YOUR-APP.vercel.app` URL.
6. Paste that exact Vercel URL into Render's `FRONTEND_URL` (and `CORS_ORIGINS`) and click **Save Changes** on Render.

Your app is now live over HTTPS on the public internet!
