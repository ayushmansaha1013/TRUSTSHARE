import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.demo_seed import seed_demo_data
from app.core.monitoring import get_client_ip
from app.db.database import Base, SessionLocal, engine, get_db
from app.models.models import AuditLog, FileRecord, Organization, SecurityAlert, ShareLink, User
from app.routers import admin, analytics, auth, files, folders, monitoring, shares, teams


@asynccontextmanager
async def lifespan(_: FastAPI):
    last_err: Exception | None = None
    for _ in range(15):
        try:
            Base.metadata.create_all(bind=engine)
            last_err = None
            break
        except Exception as exc:
            last_err = exc
            time.sleep(1)
    if last_err is not None:
        raise last_err
    if get_settings().SEED_DEMO_USERS:
        db = SessionLocal()
        try:
            seed_demo_data(db)
        except Exception as exc:
            print(f"[demo_seed] skipped due to error: {exc}")
        finally:
            db.close()
    yield


settings = get_settings()

app = FastAPI(
    title=settings.APP_NAME,
    version="2.0.0",
    description="TrustShare Secure File-Sharing System (Auth, Vault, Teams, Admin, SIEM, Anomaly Detection, Encryption)",
    lifespan=lifespan,
)

# In-process Gateway Rate Limiter + Prometheus counters
_request_buckets: dict[str, deque[float]] = defaultdict(deque)
_metrics_requests_total = 0
_metrics_rate_limited_total = 0


@app.middleware("http")
async def api_gateway_middleware(request: Request, call_next):
    global _metrics_requests_total, _metrics_rate_limited_total
    _metrics_requests_total += 1

    # Sliding 60-second rate limit per client IP (exempt health/metrics/CORS preflight)
    limit = settings.RATE_LIMIT_PER_MINUTE
    remaining = limit
    if request.method != "OPTIONS" and request.url.path not in ("/api/health", "/api/metrics"):
        ip = get_client_ip(request) or "unknown"
        now = time.monotonic()
        if len(_request_buckets) > 1000:
            stale = [k for k, v in _request_buckets.items() if not v or now - v[-1] > 60.0]
            for k in stale:
                _request_buckets.pop(k, None)
        bucket = _request_buckets[ip]
        while bucket and now - bucket[0] > 60.0:
            bucket.popleft()
        if len(bucket) >= limit:
            _metrics_rate_limited_total += 1
            return JSONResponse(
                status_code=429,
                content={"detail": "API Gateway rate limit exceeded. Please retry shortly."},
                headers={"X-RateLimit-Limit": str(limit), "X-RateLimit-Remaining": "0"},
            )
        bucket.append(now)
        remaining = max(0, limit - len(bucket))

    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault("X-RateLimit-Limit", str(limit))
    response.headers.setdefault("X-RateLimit-Remaining", str(remaining))
    return response


app.add_middleware(GZipMiddleware, minimum_size=1000)

origins = [
    settings.FRONTEND_URL.rstrip("/"),
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8080",
]
if settings.CORS_ORIGINS:
    origins.extend([o.strip().rstrip("/") for o in settings.CORS_ORIGINS.split(",") if o.strip()])

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(dict.fromkeys(origins)),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

app.include_router(auth.router)
app.include_router(folders.router)
app.include_router(files.router)
app.include_router(shares.router)
app.include_router(teams.router)
app.include_router(monitoring.router)
app.include_router(analytics.router)
app.include_router(admin.router)


@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "app": settings.APP_NAME,
        "version": "2.0.0",
        "storage_backend": settings.STORAGE_BACKEND,
    }


@app.get("/api/metrics", response_class=PlainTextResponse)
def prometheus_metrics(db: Session = Depends(get_db)):
    """Prometheus-compatible text exposition endpoint."""
    users_cnt = db.query(User).count()
    orgs_cnt = db.query(Organization).count()
    files_cnt = db.query(FileRecord).count()
    shares_cnt = db.query(ShareLink).count()
    logs_cnt = db.query(AuditLog).count()
    alerts_open = db.query(SecurityAlert).filter(SecurityAlert.is_resolved == False).count()  # noqa: E712

    lines = [
        "# HELP trustshare_http_requests_total Total HTTP requests handled by gateway",
        "# TYPE trustshare_http_requests_total counter",
        f"trustshare_http_requests_total {_metrics_requests_total}",
        "# HELP trustshare_rate_limited_total Total requests blocked by rate limiter",
        "# TYPE trustshare_rate_limited_total counter",
        f"trustshare_rate_limited_total {_metrics_rate_limited_total}",
        "# HELP trustshare_users_total Registered users across all roles",
        "# TYPE trustshare_users_total gauge",
        f"trustshare_users_total {users_cnt}",
        "# HELP trustshare_organizations_total Total organizations/teams",
        "# TYPE trustshare_organizations_total gauge",
        f"trustshare_organizations_total {orgs_cnt}",
        "# HELP trustshare_files_total Total encrypted files",
        "# TYPE trustshare_files_total gauge",
        f"trustshare_files_total {files_cnt}",
        "# HELP trustshare_shares_total Total share links created",
        "# TYPE trustshare_shares_total gauge",
        f"trustshare_shares_total {shares_cnt}",
        "# HELP trustshare_audit_logs_total Total audit log entries",
        "# TYPE trustshare_audit_logs_total gauge",
        f"trustshare_audit_logs_total {logs_cnt}",
        "# HELP trustshare_security_alerts_open Open unresolved security alerts",
        "# TYPE trustshare_security_alerts_open gauge",
        f"trustshare_security_alerts_open {alerts_open}",
    ]
    return "\n".join(lines) + "\n"
