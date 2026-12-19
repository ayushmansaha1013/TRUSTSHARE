import csv
import io
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.monitoring import ensure_utc
from app.core.security import get_current_user
from app.db.database import get_db
from app.models.models import (
    AuditLog,
    FileRecord,
    FileVersion,
    SecurityAlert,
    ShareLink,
    User,
)
from app.schemas.schemas import (
    AnalyticsOverviewOut,
    AnalyticsSummaryOut,
    AuditLogOut,
    CategoryStatOut,
    DailyActivityOut,
)

router = APIRouter(prefix="/api/analytics", tags=["Module 3: Analytics & Reports"])

DEFAULT_QUOTA_BYTES = 500 * 1024 * 1024  # 500 MB per user


@router.get("/overview", response_model=AnalyticsOverviewOut)
def get_analytics_overview(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    files = db.query(FileRecord).filter(FileRecord.owner_id == current_user.id).all()
    versions = (
        db.query(FileVersion)
        .join(FileRecord)
        .filter(FileRecord.owner_id == current_user.id)
        .all()
    )
    used_bytes = sum(v.size_bytes for v in versions)
    usage_percent = round(min(100.0, (used_bytes / DEFAULT_QUOTA_BYTES) * 100.0), 2)

    cat_map: dict[str, dict[str, int]] = {}
    for f in files:
        entry = cat_map.setdefault(f.category, {"count": 0, "size_bytes": 0})
        entry["count"] += 1
        entry["size_bytes"] += f.size_bytes

    categories = [
        CategoryStatOut(category=cat, count=vals["count"], size_bytes=vals["size_bytes"])
        for cat, vals in sorted(cat_map.items())
    ]

    now = datetime.now(timezone.utc)
    shares = db.query(ShareLink).filter(ShareLink.created_by == current_user.id).all()
    active_shares = 0
    inactive_shares = 0
    for s in shares:
        is_exp = bool(s.expires_at and ensure_utc(s.expires_at) < now)
        is_lim = bool(s.max_downloads is not None and s.download_count >= s.max_downloads)
        if s.is_revoked or is_exp or is_lim:
            inactive_shares += 1
        else:
            active_shares += 1

    logs = (
        db.query(AuditLog)
        .filter(
            or_(
                AuditLog.user_id == current_user.id,
                AuditLog.actor_email == current_user.email,
            )
        )
        .all()
    )
    total_uploads = sum(1 for row in logs if row.action in ("FILE_UPLOAD", "FILE_VERSION_UPLOAD"))
    total_downloads = sum(1 for row in logs if row.action in ("FILE_DOWNLOAD", "SHARE_ACCESSED"))
    failed_logins = sum(1 for row in logs if row.action in ("LOGIN_FAILED", "MFA_FAILED"))

    open_alerts = (
        db.query(SecurityAlert)
        .filter(
            SecurityAlert.is_resolved == False,  # noqa: E712
            or_(
                SecurityAlert.user_id == current_user.id,
                SecurityAlert.actor_email == current_user.email,
            ),
        )
        .count()
    )

    # Last 7 days daily breakdown
    day_keys = [(now - timedelta(days=offset)).strftime("%Y-%m-%d") for offset in range(6, -1, -1)]
    day_buckets = {d: {"uploads": 0, "downloads": 0, "denied": 0} for d in day_keys}
    for row in logs:
        day_str = ensure_utc(row.created_at).strftime("%Y-%m-%d")
        if day_str not in day_buckets:
            continue
        if row.action in ("FILE_UPLOAD", "FILE_VERSION_UPLOAD"):
            day_buckets[day_str]["uploads"] += 1
        elif row.action in ("FILE_DOWNLOAD", "SHARE_ACCESSED"):
            day_buckets[day_str]["downloads"] += 1
        elif row.action in ("LOGIN_FAILED", "MFA_FAILED", "SHARE_DENIED", "SUSPICIOUS_BRUTE_FORCE"):
            day_buckets[day_str]["denied"] += 1

    daily_activity = [
        DailyActivityOut(
            date=d,
            uploads=day_buckets[d]["uploads"],
            downloads=day_buckets[d]["downloads"],
            denied=day_buckets[d]["denied"],
        )
        for d in day_keys
    ]

    return AnalyticsOverviewOut(
        used_bytes=used_bytes,
        quota_bytes=DEFAULT_QUOTA_BYTES,
        usage_percent=usage_percent,
        total_files=len(files),
        total_versions=len(versions),
        categories=categories,
        summary=AnalyticsSummaryOut(
            total_uploads=total_uploads,
            total_downloads=total_downloads,
            active_shares=active_shares,
            expired_or_revoked_shares=inactive_shares,
            failed_logins=failed_logins,
            open_alerts=open_alerts,
        ),
        daily_activity=daily_activity,
    )


def _export_logs(
    current_user: User,
    db: Session,
    actions: list[str] | None,
    fmt: str,
    csv_filename: str,
):
    query = db.query(AuditLog)
    if current_user.role != "admin":
        query = query.filter(
            or_(
                AuditLog.user_id == current_user.id,
                AuditLog.actor_email == current_user.email,
            )
        )
    if actions:
        query = query.filter(AuditLog.action.in_(actions))
    rows = query.order_by(AuditLog.created_at.desc()).limit(500).all()

    if fmt == "json":
        return [AuditLogOut.model_validate(r) for r in rows]

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["id", "created_at", "action", "status", "actor_email", "ip_address", "resource_type", "resource_id"])
    for r in rows:
        writer.writerow([
            r.id,
            ensure_utc(r.created_at).isoformat(),
            r.action,
            r.status,
            r.actor_email or "",
            r.ip_address or "",
            r.resource_type or "",
            r.resource_id or "",
        ])

    return StreamingResponse(
        io.BytesIO(buf.getvalue().encode("utf-8")),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{csv_filename}"'},
    )


@router.get("/reports/activity")
def export_activity_report(
    format: str = Query(default="csv", pattern="^(csv|json)$"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    activity_actions = [
        "FILE_UPLOAD",
        "FILE_VERSION_UPLOAD",
        "FILE_DOWNLOAD",
        "FILE_DELETE",
        "SHARE_CREATED",
        "SHARE_ACCESSED",
        "SHARE_REVOKED",
    ]
    return _export_logs(current_user, db, activity_actions, format, "trustshare_activity_report.csv")


@router.get("/reports/security")
def export_security_report(
    format: str = Query(default="csv", pattern="^(csv|json)$"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    security_actions = [
        "REGISTER",
        "LOGIN_SUCCESS",
        "LOGIN_FAILED",
        "MFA_FAILED",
        "PASSWORD_RESET",
        "SHARE_DENIED",
        "SUSPICIOUS_BRUTE_FORCE",
        "SUSPICIOUS_SHARE_PROBING",
        "SUSPICIOUS_BULK_DOWNLOAD",
        "KEY_ROTATED",
    ]
    return _export_logs(current_user, db, security_actions, format, "trustshare_security_report.csv")
