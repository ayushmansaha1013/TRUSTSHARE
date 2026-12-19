from datetime import datetime, timedelta, timezone

from fastapi import Request
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.crypto import kek_fingerprint
from app.core.event_bus import publish_event
from app.core.external import send_email_sendgrid, send_push_fcm
from app.models.models import (
    AuditLog,
    EncryptionKey,
    Notification,
    SecurityAlert,
    ShareLink,
    User,
)


def ensure_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def get_client_ip(request: Request | None) -> str | None:
    """Extract real client IP safely behind reverse proxies (NGINX / Render / Vercel)."""
    if request is None:
        return None
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        first = forwarded.split(",")[0].strip()
        if first:
            return first[:64]
    real_ip = request.headers.get("x-real-ip")
    if real_ip:
        return real_ip.strip()[:64]
    return request.client.host if request.client else None


def ensure_active_key(db: Session) -> EncryptionKey:
    """Ensure at least key version v1 exists and return the currently active KEK row."""
    active = (
        db.query(EncryptionKey)
        .filter(EncryptionKey.is_active == True)  # noqa: E712
        .order_by(EncryptionKey.id.desc())
        .first()
    )
    if active:
        return active

    v1 = db.query(EncryptionKey).filter(EncryptionKey.version_label == "v1").first()
    if v1:
        v1.is_active = True
        db.commit()
        db.refresh(v1)
        return v1

    v1 = EncryptionKey(
        version_label="v1",
        fingerprint=kek_fingerprint("v1"),
        is_active=True,
    )
    db.add(v1)
    db.commit()
    db.refresh(v1)
    return v1


def record_audit_log(
    db: Session,
    action: str,
    status: str,
    request: Request | None = None,
    user_id: int | None = None,
    actor_email: str | None = None,
    resource_type: str | None = None,
    resource_id: int | None = None,
    details: dict | None = None,
) -> AuditLog:
    ip = get_client_ip(request)
    ua = (request.headers.get("user-agent") or "")[:255] if request else None
    row = AuditLog(
        user_id=user_id,
        actor_email=actor_email,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        status=status,
        ip_address=ip,
        user_agent=ua,
        details=details,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    publish_event(
        db,
        event_type=action,
        source_service=resource_type or "gateway",
        payload={"actor": actor_email, "status": status, "resource_id": resource_id},
    )
    return row


def create_notification(
    db: Session,
    user_id: int,
    notif_type: str,
    title: str,
    message: str,
    severity: str = "info",
) -> Notification:
    notif = Notification(
        user_id=user_id,
        notif_type=notif_type,
        severity=severity,
        title=title[:160],
        message=message,
    )
    db.add(notif)
    db.commit()
    db.refresh(notif)
    send_push_fcm(db, user_id, title, message)
    if severity in ("warning", "critical"):
        target_user = db.query(User).filter(User.id == user_id).first()
        if target_user:
            send_email_sendgrid(db, target_user.email, f"[TrustShare] {title}", message)
    return notif


def is_login_rate_limited(db: Session, email: str, ip: str | None) -> bool:
    """Return True if >= 5 failed logins occurred for this email or IP in the last 5 minutes."""
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=5)
    conditions = [AuditLog.actor_email == email.lower()]
    if ip:
        conditions.append(AuditLog.ip_address == ip)

    recent_failures = (
        db.query(AuditLog)
        .filter(AuditLog.action == "LOGIN_FAILED", or_(*conditions))
        .order_by(AuditLog.created_at.desc())
        .limit(20)
        .all()
    )
    count = sum(1 for r in recent_failures if ensure_utc(r.created_at) >= cutoff)
    return count >= 5


def check_login_brute_force(
    db: Session,
    email: str,
    ip: str | None,
    request: Request | None,
    target_user_id: int | None = None,
) -> bool:
    """Detect >= 5 failed logins in 5 minutes and raise a BRUTE_FORCE_LOGIN alert."""
    if not is_login_rate_limited(db, email, ip):
        return False

    cutoff = datetime.now(timezone.utc) - timedelta(minutes=5)
    recent_alerts = (
        db.query(SecurityAlert)
        .filter(
            SecurityAlert.alert_type == "BRUTE_FORCE_LOGIN",
            SecurityAlert.is_resolved == False,  # noqa: E712
            SecurityAlert.actor_email == email.lower(),
        )
        .order_by(SecurityAlert.created_at.desc())
        .limit(5)
        .all()
    )
    already_alerted = any(ensure_utc(a.created_at) >= cutoff for a in recent_alerts)
    if not already_alerted:
        alert = SecurityAlert(
            user_id=target_user_id,
            alert_type="BRUTE_FORCE_LOGIN",
            severity="high",
            ip_address=ip,
            actor_email=email.lower(),
            description=f"Detected 5+ failed login attempts for {email.lower()} from IP {ip or 'unknown'} within 5 minutes.",
        )
        db.add(alert)
        db.commit()
        record_audit_log(
            db,
            action="SUSPICIOUS_BRUTE_FORCE",
            status="blocked",
            request=request,
            user_id=target_user_id,
            actor_email=email.lower(),
            resource_type="auth",
            details={"reason": "5+ failed logins in 5m"},
        )
        if target_user_id is not None:
            create_notification(
                db,
                user_id=target_user_id,
                notif_type="security_alert",
                severity="critical",
                title="Brute-force login attempt detected",
                message=f"5+ failed login attempts on your account from IP {ip or 'unknown'}.",
            )
    return True


def check_share_probing(
    db: Session,
    share_link: ShareLink,
    ip: str | None,
    actor_email: str | None,
    request: Request | None,
) -> bool:
    """Detect >= 5 denied share attempts from the same IP in 5 minutes."""
    if not ip:
        return False
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=5)
    recent = (
        db.query(AuditLog)
        .filter(AuditLog.action == "SHARE_DENIED", AuditLog.ip_address == ip)
        .order_by(AuditLog.created_at.desc())
        .limit(20)
        .all()
    )
    count = sum(1 for r in recent if ensure_utc(r.created_at) >= cutoff)
    if count < 5:
        return False

    recent_alerts = (
        db.query(SecurityAlert)
        .filter(
            SecurityAlert.alert_type == "SHARE_PROBING",
            SecurityAlert.is_resolved == False,  # noqa: E712
            SecurityAlert.ip_address == ip,
        )
        .order_by(SecurityAlert.created_at.desc())
        .limit(5)
        .all()
    )
    if not any(ensure_utc(a.created_at) >= cutoff for a in recent_alerts):
        alert = SecurityAlert(
            user_id=share_link.created_by,
            alert_type="SHARE_PROBING",
            severity="high",
            ip_address=ip,
            actor_email=actor_email,
            description=f"Detected {count} denied share link attempts from IP {ip} within 5 minutes.",
        )
        db.add(alert)
        db.commit()
        record_audit_log(
            db,
            action="SUSPICIOUS_SHARE_PROBING",
            status="warning",
            request=request,
            user_id=share_link.created_by,
            actor_email=actor_email,
            resource_type="share",
            resource_id=share_link.id,
            details={"ip": ip, "count": count},
        )
        create_notification(
            db,
            user_id=share_link.created_by,
            notif_type="security_alert",
            severity="critical",
            title="Suspicious share-link probing detected",
            message=f"IP {ip} triggered {count} denied share attempts in 5 minutes.",
        )
    return True


def check_bulk_download_spike(
    db: Session,
    user_id: int | None,
    email: str | None,
    ip: str | None,
    request: Request | None,
) -> bool:
    """Detect >= 10 downloads within 2 minutes."""
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=2)
    query = db.query(AuditLog).filter(AuditLog.action.in_(["FILE_DOWNLOAD", "SHARE_ACCESSED"]))
    if user_id is not None:
        query = query.filter(AuditLog.user_id == user_id)
    elif ip:
        query = query.filter(AuditLog.ip_address == ip)
    else:
        return False

    recent = query.order_by(AuditLog.created_at.desc()).limit(25).all()
    count = sum(1 for r in recent if ensure_utc(r.created_at) >= cutoff)
    if count < 10:
        return False

    recent_alerts = (
        db.query(SecurityAlert)
        .filter(
            SecurityAlert.alert_type == "BULK_DOWNLOAD_SPIKE",
            SecurityAlert.is_resolved == False,  # noqa: E712
            SecurityAlert.user_id == user_id,
        )
        .order_by(SecurityAlert.created_at.desc())
        .limit(5)
        .all()
    )
    if not any(ensure_utc(a.created_at) >= cutoff for a in recent_alerts):
        alert = SecurityAlert(
            user_id=user_id,
            alert_type="BULK_DOWNLOAD_SPIKE",
            severity="medium",
            ip_address=ip,
            actor_email=email,
            description=f"Detected {count} downloads within 2 minutes from {email or ip or 'unknown'}.",
        )
        db.add(alert)
        db.commit()
        record_audit_log(
            db,
            action="SUSPICIOUS_BULK_DOWNLOAD",
            status="warning",
            request=request,
            user_id=user_id,
            actor_email=email,
            resource_type="file",
            details={"count": count},
        )
        if user_id is not None:
            create_notification(
                db,
                user_id=user_id,
                notif_type="security_alert",
                severity="warning",
                title="Unusual bulk download activity",
                message=f"{count} file downloads detected in the last 2 minutes.",
            )
    return True


def generate_expiry_reminders(db: Session, user_id: int) -> None:
    """Generate an in-app expiry reminder once for active shares expiring within 24 hours."""
    now = datetime.now(timezone.utc)
    horizon = now + timedelta(hours=24)
    shares = (
        db.query(ShareLink)
        .filter(
            ShareLink.created_by == user_id,
            ShareLink.is_revoked == False,  # noqa: E712
            ShareLink.expires_at.isnot(None),
        )
        .all()
    )
    existing_titles = {
        n.title
        for n in db.query(Notification)
        .filter(Notification.user_id == user_id, Notification.notif_type == "expiry_reminder")
        .all()
    }
    for s in shares:
        exp = ensure_utc(s.expires_at)
        if now < exp <= horizon:
            title = f"Share link #{s.id} expiring soon"
            if title not in existing_titles:
                fname = s.file.original_name if s.file else f"File #{s.file_id}"
                create_notification(
                    db,
                    user_id=user_id,
                    notif_type="expiry_reminder",
                    severity="warning",
                    title=title,
                    message=f"Your share link for '{fname}' expires within 24 hours.",
                )
                existing_titles.add(title)
