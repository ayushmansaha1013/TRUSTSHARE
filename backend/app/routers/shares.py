import secrets
from datetime import datetime, timedelta, timezone

from cryptography.exceptions import InvalidTag
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import Response
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.crypto import decrypt_file_bytes
from app.core.monitoring import (
    check_bulk_download_spike,
    check_share_probing,
    create_notification,
    get_client_ip,
    record_audit_log,
)
from app.core.security import get_current_user, get_optional_user, hash_password, sha256_hex, verify_password
from app.core.storage import get_storage_backend
from app.db.database import get_db
from app.models.models import FileRecord, FileVersion, ShareActivityLog, ShareLink, User
from app.schemas.schemas import (
    PublicShareAccessRequest,
    PublicShareMetaOut,
    ReceivedShareOut,
    ShareActivityOut,
    ShareCreate,
    ShareCreatedOut,
    ShareOut,
)

router = APIRouter(prefix="/api/shares", tags=["Module 3: Secure Sharing & Monitoring"])


def _ensure_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _log_share_activity(
    db: Session,
    share_link: ShareLink,
    action: str,
    request: Request,
    actor_email: str | None = None,
    details: dict | None = None,
) -> None:
    ip = get_client_ip(request)
    log = ShareActivityLog(
        share_link_id=share_link.id,
        file_id=share_link.file_id,
        actor_email=actor_email,
        action=action,
        ip_address=ip,
        user_agent=(request.headers.get("user-agent") or "")[:255],
        details=details,
    )
    db.add(log)
    db.commit()

    if action.startswith("denied_"):
        record_audit_log(
            db,
            action="SHARE_DENIED",
            status="blocked",
            request=request,
            user_id=share_link.created_by,
            actor_email=actor_email,
            resource_type="share",
            resource_id=share_link.id,
            details={"reason": action, **(details or {})},
        )
        check_share_probing(db, share_link, ip, actor_email, request)
        if action in ("denied_password", "denied_auth"):
            fname = share_link.file.original_name if share_link.file else f"File #{share_link.file_id}"
            create_notification(
                db,
                user_id=share_link.created_by,
                notif_type="security_alert",
                severity="warning",
                title="Unauthorized share access attempt",
                message=f"Access denied ({action}) on '{fname}' from IP {ip or 'unknown'}.",
            )


def _share_status(share: ShareLink) -> str:
    if share.is_revoked:
        return "revoked"
    if share.expires_at and _ensure_utc(share.expires_at) < datetime.now(timezone.utc):
        return "expired"
    if share.max_downloads is not None and share.download_count >= share.max_downloads:
        return "limit_reached"
    return "active"


def _to_share_out(share: ShareLink) -> ShareOut:
    return ShareOut(
        id=share.id,
        file_id=share.file_id,
        file_name=share.file.original_name if share.file else None,
        label=share.label,
        permission=share.permission,
        access_level=share.access_level,
        allowed_email=share.allowed_email,
        has_password=bool(share.password_hash),
        expires_at=share.expires_at,
        max_downloads=share.max_downloads,
        download_count=share.download_count,
        is_revoked=share.is_revoked,
        created_at=share.created_at,
    )


@router.post("", response_model=ShareCreatedOut, status_code=status.HTTP_201_CREATED)
def create_share_link(
    payload: ShareCreate,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == "guest":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="External / Guest accounts are read-only and cannot create share links.",
        )
    settings = get_settings()
    file_record = (
        db.query(FileRecord)
        .filter(FileRecord.id == payload.file_id, FileRecord.owner_id == current_user.id)
        .first()
    )
    if not file_record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")

    if payload.access_level == "specific_email" and not payload.allowed_email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="allowed_email is required when access_level is 'specific_email'.",
        )

    raw_token = secrets.token_urlsafe(32)
    expires_at = (
        datetime.now(timezone.utc) + timedelta(hours=payload.expires_in_hours)
        if payload.expires_in_hours is not None
        else None
    )

    share = ShareLink(
        file_id=file_record.id,
        created_by=current_user.id,
        token_hash=sha256_hex(raw_token),
        label=payload.label,
        permission=payload.permission,
        access_level=payload.access_level,
        allowed_email=payload.allowed_email.lower() if payload.allowed_email else None,
        password_hash=hash_password(payload.password) if payload.password else None,
        expires_at=expires_at,
        max_downloads=payload.max_downloads,
    )
    db.add(share)
    db.commit()
    db.refresh(share)

    record_audit_log(
        db,
        action="SHARE_CREATED",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="share",
        resource_id=share.id,
        details={"file": file_record.original_name, "access_level": share.access_level},
    )
    create_notification(
        db,
        user_id=current_user.id,
        notif_type="share",
        severity="info",
        title="Share link created",
        message=f"Created {share.permission} link ({share.access_level}) for '{file_record.original_name}'.",
    )

    base_out = _to_share_out(share)
    return ShareCreatedOut(
        **base_out.model_dump(),
        token=raw_token,
        share_url=f"{settings.FRONTEND_URL.rstrip('/')}/share/{raw_token}",
    )


@router.get("", response_model=list[ShareOut])
def list_my_shares(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    shares = (
        db.query(ShareLink)
        .filter(ShareLink.created_by == current_user.id)
        .order_by(ShareLink.created_at.desc())
        .all()
    )
    return [_to_share_out(s) for s in shares]


@router.delete("/{share_id}")
def revoke_share(
    share_id: int,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == "guest":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="External / Guest accounts are read-only.",
        )
    share = (
        db.query(ShareLink)
        .filter(ShareLink.id == share_id, ShareLink.created_by == current_user.id)
        .first()
    )
    if not share:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Share link not found.")

    share.is_revoked = True
    db.commit()
    _log_share_activity(db, share, "revoked", request, actor_email=current_user.email)
    record_audit_log(
        db,
        action="SHARE_REVOKED",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="share",
        resource_id=share.id,
    )
    return {"message": "Share link revoked."}


@router.get("/{share_id}/activity", response_model=list[ShareActivityOut])
def get_share_activity(
    share_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    share = (
        db.query(ShareLink)
        .filter(ShareLink.id == share_id, ShareLink.created_by == current_user.id)
        .first()
    )
    if not share:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Share link not found.")
    return share.activity_logs


@router.get("/public/{token}/meta", response_model=PublicShareMetaOut)
def get_public_share_meta(token: str, db: Session = Depends(get_db)):
    share = db.query(ShareLink).filter(ShareLink.token_hash == sha256_hex(token)).first()
    if not share or not share.file:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Share link not found.")

    return PublicShareMetaOut(
        file_name=share.file.original_name,
        mime_type=share.file.mime_type,
        size_bytes=share.file.size_bytes,
        permission=share.permission,
        access_level=share.access_level,
        requires_password=bool(share.password_hash),
        requires_auth=share.access_level in ("authenticated", "specific_email"),
        expires_at=share.expires_at,
        max_downloads=share.max_downloads,
        download_count=share.download_count,
        status=_share_status(share),
    )


@router.post("/public/{token}/access")
def access_public_share(
    token: str,
    request: Request,
    payload: PublicShareAccessRequest | None = None,
    current_user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    share = db.query(ShareLink).filter(ShareLink.token_hash == sha256_hex(token)).first()
    if not share or not share.file:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Share link not found.")

    actor_email = current_user.email if current_user else None

    if share.is_revoked:
        _log_share_activity(db, share, "denied_revoked", request, actor_email=actor_email)
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This share link has been revoked.")

    if share.expires_at and _ensure_utc(share.expires_at) < datetime.now(timezone.utc):
        _log_share_activity(db, share, "denied_expired", request, actor_email=actor_email)
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="This share link has expired.")

    if share.max_downloads is not None and share.download_count >= share.max_downloads:
        _log_share_activity(db, share, "denied_limit", request, actor_email=actor_email)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Maximum download limit reached for this link.",
        )

    if share.access_level == "authenticated" and current_user is None:
        _log_share_activity(db, share, "denied_auth", request, actor_email=None)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sign in required to access this shared file.",
        )

    if share.access_level == "specific_email":
        if current_user is None:
            _log_share_activity(db, share, "denied_auth", request, actor_email=None)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Sign in as the authorized recipient to access this file.",
            )
        if current_user.email.lower() != (share.allowed_email or "").lower():
            _log_share_activity(
                db,
                share,
                "denied_auth",
                request,
                actor_email=current_user.email,
                details={"reason": "email_mismatch"},
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your account is not authorized to access this link.",
            )

    if share.password_hash:
        provided_pw = payload.password if payload else None
        if not provided_pw or not verify_password(provided_pw, share.password_hash):
            _log_share_activity(db, share, "denied_password", request, actor_email=actor_email)
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid share link password.")

    file_record = share.file
    ver = (
        db.query(FileVersion)
        .filter(
            FileVersion.file_id == file_record.id,
            FileVersion.version_num == file_record.current_version,
        )
        .first()
    )
    if not ver:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Encrypted file version missing.")

    storage = get_storage_backend()
    ciphertext = storage.load(ver.storage_key)
    aad = f"file:{file_record.id}:v:{ver.version_num}".encode("utf-8")

    try:
        plaintext = decrypt_file_bytes(
            ciphertext,
            ver.wrapped_dek,
            ver.file_nonce,
            ver.wrap_nonce,
            associated_data=aad,
            key_version=ver.key_version,
        )
    except InvalidTag as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Integrity check failed on encrypted file.",
        ) from exc

    # Atomic increment to prevent race conditions exceeding max_downloads
    cond = [ShareLink.id == share.id]
    if share.max_downloads is not None:
        cond.append(ShareLink.download_count < share.max_downloads)
    upd = db.execute(
        update(ShareLink)
        .where(*cond)
        .values(download_count=ShareLink.download_count + 1)
    )
    if upd.rowcount == 0:
        db.rollback()
        _log_share_activity(db, share, "denied_limit", request, actor_email=actor_email)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Maximum download limit reached for this link.",
        )
    db.commit()

    action = "view" if share.permission == "view" else "download"
    _log_share_activity(
        db,
        share,
        action,
        request,
        actor_email=actor_email,
        details={"version": ver.version_num},
    )
    record_audit_log(
        db,
        action="SHARE_ACCESSED",
        status="success",
        request=request,
        user_id=share.created_by,
        actor_email=actor_email or "anonymous",
        resource_type="share",
        resource_id=share.id,
        details={"file": file_record.original_name, "mode": action},
    )
    create_notification(
        db,
        user_id=share.created_by,
        notif_type="download",
        severity="info",
        title=f"Shared file {action}ed",
        message=f"'{file_record.original_name}' was {action}ed by {actor_email or 'an external visitor'}.",
    )
    ip = get_client_ip(request)
    check_bulk_download_spike(db, share.created_by, actor_email, ip, request)

    disposition = "inline" if share.permission == "view" else "attachment"
    headers = {
        "Content-Disposition": f'{disposition}; filename="{file_record.original_name}"',
        "X-Content-Type-Options": "nosniff",
        "Content-Length": str(len(plaintext)),
    }
    return Response(content=plaintext, media_type=file_record.mime_type, headers=headers)


@router.get("/received", response_model=list[ReceivedShareOut])
def list_received_shares(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """List encrypted files explicitly shared to the logged-in user's email address."""
    shares = (
        db.query(ShareLink)
        .filter(
            ShareLink.access_level == "specific_email",
            ShareLink.allowed_email == current_user.email.lower(),
        )
        .order_by(ShareLink.created_at.desc())
        .all()
    )
    out: list[ReceivedShareOut] = []
    for s in shares:
        if not s.file:
            continue
        owner = db.query(User).filter(User.id == s.created_by).first()
        out.append(
            ReceivedShareOut(
                id=s.id,
                file_id=s.file_id,
                file_name=s.file.original_name,
                mime_type=s.file.mime_type,
                size_bytes=s.file.size_bytes,
                category=s.file.category,
                shared_by_email=owner.email if owner else None,
                shared_by_name=owner.full_name if owner else None,
                label=s.label,
                permission=s.permission,
                has_password=bool(s.password_hash),
                expires_at=s.expires_at,
                max_downloads=s.max_downloads,
                download_count=s.download_count,
                status=_share_status(s),
                created_at=s.created_at,
            )
        )
    return out


@router.post("/received/{share_id}/access")
def access_received_share(
    share_id: int,
    request: Request,
    payload: PublicShareAccessRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """View or download a file shared directly to the authenticated recipient's email."""
    share = (
        db.query(ShareLink)
        .filter(
            ShareLink.id == share_id,
            ShareLink.access_level == "specific_email",
            ShareLink.allowed_email == current_user.email.lower(),
        )
        .first()
    )
    if not share or not share.file:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shared file not found.")

    if share.is_revoked:
        _log_share_activity(db, share, "denied_revoked", request, actor_email=current_user.email)
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This share link has been revoked.")

    if share.expires_at and _ensure_utc(share.expires_at) < datetime.now(timezone.utc):
        _log_share_activity(db, share, "denied_expired", request, actor_email=current_user.email)
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="This share link has expired.")

    if share.max_downloads is not None and share.download_count >= share.max_downloads:
        _log_share_activity(db, share, "denied_limit", request, actor_email=current_user.email)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Maximum download limit reached for this link.",
        )

    if share.password_hash:
        provided_pw = payload.password if payload else None
        if not provided_pw or not verify_password(provided_pw, share.password_hash):
            _log_share_activity(db, share, "denied_password", request, actor_email=current_user.email)
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid share link password.")

    file_record = share.file
    ver = (
        db.query(FileVersion)
        .filter(
            FileVersion.file_id == file_record.id,
            FileVersion.version_num == file_record.current_version,
        )
        .first()
    )
    if not ver:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Encrypted file version missing.")

    storage = get_storage_backend()
    ciphertext = storage.load(ver.storage_key)
    aad = f"file:{file_record.id}:v:{ver.version_num}".encode("utf-8")

    try:
        plaintext = decrypt_file_bytes(
            ciphertext,
            ver.wrapped_dek,
            ver.file_nonce,
            ver.wrap_nonce,
            associated_data=aad,
            key_version=ver.key_version,
        )
    except InvalidTag as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Integrity check failed on encrypted file.",
        ) from exc

    cond = [ShareLink.id == share.id]
    if share.max_downloads is not None:
        cond.append(ShareLink.download_count < share.max_downloads)
    upd = db.execute(
        update(ShareLink)
        .where(*cond)
        .values(download_count=ShareLink.download_count + 1)
    )
    if upd.rowcount == 0:
        db.rollback()
        _log_share_activity(db, share, "denied_limit", request, actor_email=current_user.email)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Maximum download limit reached for this link.",
        )
    db.commit()

    action = "view" if share.permission == "view" else "download"
    _log_share_activity(
        db,
        share,
        action,
        request,
        actor_email=current_user.email,
        details={"version": ver.version_num, "via": "received_portal"},
    )
    record_audit_log(
        db,
        action="SHARE_ACCESSED",
        status="success",
        request=request,
        user_id=share.created_by,
        actor_email=current_user.email,
        resource_type="share",
        resource_id=share.id,
        details={"file": file_record.original_name, "mode": action, "via": "received_portal"},
    )
    create_notification(
        db,
        user_id=share.created_by,
        notif_type="download",
        severity="info",
        title=f"Shared file {action}ed",
        message=f"'{file_record.original_name}' was {action}ed by {current_user.email}.",
    )

    disposition = "inline" if share.permission == "view" else "attachment"
    headers = {
        "Content-Disposition": f'{disposition}; filename="{file_record.original_name}"',
        "X-Content-Type-Options": "nosniff",
        "Content-Length": str(len(plaintext)),
    }
    return Response(content=plaintext, media_type=file_record.mime_type, headers=headers)
