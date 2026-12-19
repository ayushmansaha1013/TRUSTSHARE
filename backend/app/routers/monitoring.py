import re
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.anomaly import compute_anomaly_scores
from app.core.crypto import kek_fingerprint, rewrap_dek
from app.core.monitoring import create_notification, ensure_active_key, record_audit_log
from app.core.security import get_current_user
from app.db.database import get_db
from app.models.models import (
    AuditLog,
    EncryptionKey,
    FileRecord,
    FileVersion,
    Notification,
    SecurityAlert,
    User,
)
from app.schemas.schemas import (
    AnomalyScoreOut,
    AuditLogOut,
    EncryptionKeyOut,
    KeyRotateResponse,
    NotificationListOut,
    SecurityAlertOut,
)

router = APIRouter(prefix="/api/monitoring", tags=["Module 2 & 3: Monitoring, Alerts, Keys & Notifications"])


@router.get("/audit-logs", response_model=list[AuditLogOut])
def list_audit_logs(
    action: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=100, ge=1, le=500),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(AuditLog)
    if current_user.role != "admin":
        query = query.filter(
            or_(
                AuditLog.user_id == current_user.id,
                AuditLog.actor_email == current_user.email,
            )
        )
    if action:
        query = query.filter(AuditLog.action == action)
    if status_filter:
        query = query.filter(AuditLog.status == status_filter)
    return query.order_by(AuditLog.created_at.desc()).limit(limit).all()


@router.get("/alerts", response_model=list[SecurityAlertOut])
def list_security_alerts(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(SecurityAlert)
    if current_user.role != "admin":
        query = query.filter(
            or_(
                SecurityAlert.user_id == current_user.id,
                SecurityAlert.actor_email == current_user.email,
            )
        )
    return query.order_by(SecurityAlert.created_at.desc()).limit(100).all()


@router.patch("/alerts/{alert_id}/resolve", response_model=SecurityAlertOut)
def resolve_security_alert(
    alert_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    alert = db.query(SecurityAlert).filter(SecurityAlert.id == alert_id).first()
    if not alert:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Security alert not found.")
    if (
        current_user.role != "admin"
        and alert.user_id != current_user.id
        and alert.actor_email != current_user.email
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to resolve this alert.")
    alert.is_resolved = True
    db.commit()
    db.refresh(alert)
    return alert


@router.get("/notifications", response_model=NotificationListOut)
def list_notifications(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    generate_expiry_reminders_safe(db, current_user.id)
    items = (
        db.query(Notification)
        .filter(Notification.user_id == current_user.id)
        .order_by(Notification.created_at.desc())
        .limit(30)
        .all()
    )
    unread_count = (
        db.query(Notification)
        .filter(Notification.user_id == current_user.id, Notification.is_read == False)  # noqa: E712
        .count()
    )
    return NotificationListOut(unread_count=unread_count, items=items)


def generate_expiry_reminders_safe(db: Session, user_id: int) -> None:
    from app.core.monitoring import generate_expiry_reminders

    generate_expiry_reminders(db, user_id)


@router.patch("/notifications/{notif_id}/read")
def mark_notification_read(
    notif_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    notif = (
        db.query(Notification)
        .filter(Notification.id == notif_id, Notification.user_id == current_user.id)
        .first()
    )
    if not notif:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    notif.is_read = True
    db.commit()
    return {"message": "Notification marked as read."}


@router.post("/notifications/read-all")
def mark_all_notifications_read(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.query(Notification).filter(
        Notification.user_id == current_user.id,
        Notification.is_read == False,  # noqa: E712
    ).update({"is_read": True})
    db.commit()
    return {"message": "All notifications marked as read."}


@router.get("/keys", response_model=list[EncryptionKeyOut])
def list_encryption_keys(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ensure_active_key(db)
    keys = db.query(EncryptionKey).order_by(EncryptionKey.id.desc()).all()

    versions_query = db.query(FileVersion)
    if current_user.role != "admin":
        versions_query = versions_query.join(FileRecord).filter(FileRecord.owner_id == current_user.id)
    versions = versions_query.all()

    counts: dict[str, int] = {}
    for v in versions:
        counts[v.key_version] = counts.get(v.key_version, 0) + 1

    return [
        EncryptionKeyOut(
            id=k.id,
            version_label=k.version_label,
            fingerprint=k.fingerprint,
            is_active=k.is_active,
            wrapped_file_versions=counts.get(k.version_label, 0),
            created_at=k.created_at,
        )
        for k in keys
    ]


@router.post("/keys/rotate", response_model=KeyRotateResponse)
def rotate_master_key(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_active = ensure_active_key(db)
    prev_label = current_active.version_label

    existing_labels = [k.version_label for k in db.query(EncryptionKey).all()]
    max_num = 1
    for lbl in existing_labels:
        m = re.match(r"^v(\d+)$", lbl)
        if m:
            max_num = max(max_num, int(m.group(1)))
    new_label = f"v{max_num + 1}"
    new_fp = kek_fingerprint(new_label)

    versions_query = db.query(FileVersion)
    if current_user.role != "admin":
        versions_query = versions_query.join(FileRecord).filter(FileRecord.owner_id == current_user.id)
    target_versions = versions_query.all()

    rewrapped_count = 0
    for ver in target_versions:
        if ver.key_version == new_label:
            continue
        aad = f"file:{ver.file_id}:v:{ver.version_num}".encode("utf-8")
        new_wrapped_dek, new_wrap_nonce = rewrap_dek(
            ver.wrapped_dek,
            ver.wrap_nonce,
            old_version=ver.key_version,
            new_version=new_label,
            associated_data=aad,
        )
        ver.wrapped_dek = new_wrapped_dek
        ver.wrap_nonce = new_wrap_nonce
        ver.key_version = new_label
        rewrapped_count += 1

    db.query(EncryptionKey).update({"is_active": False})
    new_key = EncryptionKey(
        version_label=new_label,
        fingerprint=new_fp,
        is_active=True,
    )
    db.add(new_key)
    db.commit()

    record_audit_log(
        db,
        action="KEY_ROTATED",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="encryption_key",
        details={
            "previous_version": prev_label,
            "new_version": new_label,
            "files_rewrapped": rewrapped_count,
        },
    )
    create_notification(
        db,
        user_id=current_user.id,
        notif_type="security_alert",
        severity="info",
        title="Master encryption key rotated",
        message=f"Rotated KEK from {prev_label} to {new_label} ({rewrapped_count} file versions re-wrapped).",
    )
    return KeyRotateResponse(
        new_version=new_label,
        previous_version=prev_label,
        files_rewrapped=rewrapped_count,
        fingerprint=new_fp,
    )


@router.get("/anomalies", response_model=list[AnomalyScoreOut])
def get_anomaly_scores(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scores = compute_anomaly_scores(db, raise_alerts=True)
    if current_user.role == "admin":
        return scores
    return [s for s in scores if s["actor_email"] == current_user.email.lower() or s["user_id"] == current_user.id]
