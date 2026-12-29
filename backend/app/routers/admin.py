from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.core.anomaly import compute_anomaly_scores
from app.core.config import get_settings
from app.core.monitoring import create_notification, record_audit_log
from app.core.security import require_role
from app.db.database import get_db
from app.models.models import (
    AuditLog,
    EventBusLog,
    ExternalDispatchLog,
    FileRecord,
    FileVersion,
    MfaBackupCode,
    Organization,
    OrganizationFile,
    OrganizationMember,
    SecurityAlert,
    ShareLink,
    User,
)
from app.schemas.schemas import (
    AdminRoleUpdate,
    AnomalyScoreOut,
    EventBusLogOut,
    ExternalDispatchOut,
    UserOut,
)

router = APIRouter(prefix="/api/admin", tags=["Admin Dashboard & Platform Operations"])


@router.get("/overview")
def admin_overview(
    _: User = Depends(require_role(["admin"])),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    users = db.query(User).all()
    role_counts = {"admin": 0, "organization": 0, "user": 0, "guest": 0}
    for u in users:
        role_counts[u.role] = role_counts.get(u.role, 0) + 1

    versions = db.query(FileVersion).all()
    storage_bytes = sum(v.size_bytes for v in versions)

    services = [
        {"name": "Auth Service", "category": "Backend", "status": "online", "detail": "JWT + bcrypt + TOTP MFA + OAuth2"},
        {"name": "File & Encryption Service", "category": "Backend", "status": "online", "detail": "AES-256-GCM + HKDF rotation"},
        {"name": "Teams / Org Service", "category": "Backend", "status": "online", "detail": "Multi-tenant org file sharing"},
        {"name": "Sharing & Link Service", "category": "Backend", "status": "online", "detail": "SHA-256 hashed temporary links"},
        {"name": "Event Bus (Async)", "category": "Messaging", "status": "online", "detail": "In-process event dispatcher"},
        {"name": "Email Service (SendGrid)", "category": "External", "status": "configured" if settings.SENDGRID_API_KEY else "local_queue", "detail": "SendGrid API / local queue fallback"},
        {"name": "Push Notifications (FCM)", "category": "External", "status": "configured" if settings.FCM_SERVER_KEY else "local_queue", "detail": "FCM / in-app bell fallback"},
        {"name": "Captcha / Anti-bot", "category": "External", "status": "enabled" if settings.CAPTCHA_ENABLED else "standby", "detail": "Cloudflare Turnstile / signed local check"},
        {"name": "SIEM / IDS & Alert Engine", "category": "Security", "status": "online", "detail": "Brute-force, probing, bulk download rules"},
        {"name": "Anomaly Detection", "category": "Security", "status": "online", "detail": "Statistical behavioral risk scoring"},
        {"name": "Prometheus Metrics", "category": "Monitoring", "status": "online", "detail": "GET /api/metrics"},
        {"name": "Storage Backend", "category": "Storage", "status": "online", "detail": settings.STORAGE_BACKEND},
    ]

    return {
        "users_total": len(users),
        "users_by_role": role_counts,
        "orgs_total": db.query(Organization).count(),
        "files_total": db.query(FileRecord).count(),
        "versions_total": len(versions),
        "storage_bytes": storage_bytes,
        "shares_total": db.query(ShareLink).count(),
        "audit_logs_total": db.query(AuditLog).count(),
        "open_alerts": db.query(SecurityAlert).filter(SecurityAlert.is_resolved == False).count(),  # noqa: E712
        "event_bus_count": db.query(EventBusLog).count(),
        "external_dispatches_count": db.query(ExternalDispatchLog).count(),
        "rate_limit_per_minute": settings.RATE_LIMIT_PER_MINUTE,
        "captcha_enabled": settings.CAPTCHA_ENABLED,
        "services": services,
    }


@router.get("/users", response_model=list[UserOut])
def admin_list_users(
    _: User = Depends(require_role(["admin"])),
    db: Session = Depends(get_db),
):
    return db.query(User).order_by(User.created_at.desc()).all()


@router.patch("/users/{user_id}/role", response_model=UserOut)
def admin_update_user_role(
    user_id: int,
    payload: AdminRoleUpdate,
    request: Request,
    admin_user: User = Depends(require_role(["admin"])),
    db: Session = Depends(get_db),
):
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    if target.id == admin_user.id and payload.role != "admin":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot demote yourself from admin.")

    old_role = target.role
    target.role = payload.role
    db.commit()
    db.refresh(target)

    record_audit_log(
        db,
        action="USER_ROLE_CHANGED",
        status="success",
        request=request,
        user_id=admin_user.id,
        actor_email=admin_user.email,
        resource_type="user",
        resource_id=target.id,
        details={"target_email": target.email, "from": old_role, "to": payload.role},
    )
    return target


@router.delete("/users/{user_id}")
def admin_delete_user(
    user_id: int,
    request: Request,
    admin_user: User = Depends(require_role(["admin"])),
    db: Session = Depends(get_db),
):
    if user_id == admin_user.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot delete your own admin account.")
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    email = target.email
    db.delete(target)
    db.commit()
    record_audit_log(
        db,
        action="USER_DELETED",
        status="warning",
        request=request,
        user_id=admin_user.id,
        actor_email=admin_user.email,
        resource_type="user",
        resource_id=user_id,
        details={"deleted_email": email},
    )
    return {"message": f"User {email} deleted."}


@router.post("/users/{user_id}/reset-mfa")
def admin_reset_user_mfa(
    user_id: int,
    request: Request,
    admin_user: User = Depends(require_role(["admin"])),
    db: Session = Depends(get_db),
):
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    target.mfa_enabled = False
    target.mfa_secret = None
    db.query(MfaBackupCode).filter(MfaBackupCode.user_id == target.id).delete()
    db.commit()

    record_audit_log(
        db,
        action="ADMIN_MFA_RESET",
        status="warning",
        request=request,
        user_id=admin_user.id,
        actor_email=admin_user.email,
        resource_type="user",
        resource_id=target.id,
        details={"target_email": target.email},
    )
    create_notification(
        db,
        user_id=target.id,
        notif_type="security_alert",
        severity="warning",
        title="Two-Factor Authentication reset",
        message=f"Administrator {admin_user.email} reset your Two-Factor Authentication. Re-enable it in Security Settings.",
    )
    return {"message": f"Two-Factor Authentication reset for {target.email}."}


@router.get("/organizations")
def admin_list_orgs(
    _: User = Depends(require_role(["admin"])),
    db: Session = Depends(get_db),
):
    orgs = db.query(Organization).order_by(Organization.created_at.desc()).all()
    out = []
    for o in orgs:
        owner = db.query(User).filter(User.id == o.owner_id).first()
        out.append(
            {
                "id": o.id,
                "name": o.name,
                "slug": o.slug,
                "owner_email": owner.email if owner else None,
                "member_count": db.query(OrganizationMember).filter(OrganizationMember.org_id == o.id).count(),
                "file_count": db.query(OrganizationFile).filter(OrganizationFile.org_id == o.id).count(),
                "created_at": o.created_at,
            }
        )
    return out


@router.get("/event-bus", response_model=list[EventBusLogOut])
def admin_event_bus(
    _: User = Depends(require_role(["admin"])),
    db: Session = Depends(get_db),
):
    return db.query(EventBusLog).order_by(EventBusLog.created_at.desc()).limit(60).all()


@router.get("/external-services", response_model=list[ExternalDispatchOut])
def admin_external_services(
    _: User = Depends(require_role(["admin"])),
    db: Session = Depends(get_db),
):
    return db.query(ExternalDispatchLog).order_by(ExternalDispatchLog.created_at.desc()).limit(60).all()


@router.get("/anomalies", response_model=list[AnomalyScoreOut])
def admin_anomalies(
    _: User = Depends(require_role(["admin"])),
    db: Session = Depends(get_db),
):
    return compute_anomaly_scores(db, raise_alerts=True)
