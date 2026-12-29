import base64
import hmac
import io
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import httpx
import pyotp
import qrcode
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.external import create_captcha_challenge, verify_captcha
from app.core.monitoring import (
    check_login_brute_force,
    create_notification,
    get_client_ip,
    is_login_rate_limited,
    record_audit_log,
)
from app.core.security import (
    bearer_scheme,
    create_access_token,
    create_refresh_token,
    decode_token,
    get_current_user,
    hash_password,
    require_role,
    sha256_hex,
    verify_password,
)
from app.db.database import get_db
from app.models.models import MfaBackupCode, Organization, OrganizationMember, PasswordResetToken, User, UserSession
from app.schemas.schemas import (
    CaptchaChallengeOut,
    ForgotPasswordRequest,
    LoginRequest,
    LogoutRequest,
    MfaCodeRequest,
    MfaSetupResponse,
    OAuthDemoRequest,
    RefreshRequest,
    RegisterRequest,
    ResetPasswordRequest,
    SessionOut,
    TokenResponse,
    UserOut,
)

router = APIRouter(prefix="/api/auth", tags=["Module 1: Authentication & RBAC"])


def _ensure_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _issue_session_tokens(user: User, request: Request, db: Session) -> TokenResponse:
    refresh_token, expires_at = create_refresh_token(user)
    session = UserSession(
        user_id=user.id,
        refresh_token_hash=sha256_hex(refresh_token),
        ip_address=get_client_ip(request),
        user_agent=(request.headers.get("user-agent") or "")[:255],
        expires_at=expires_at,
    )
    db.add(session)
    db.commit()
    db.refresh(session)

    access_token = create_access_token(user, session_id=session.id)
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        user=UserOut.model_validate(user),
    )


@router.get("/captcha", response_model=CaptchaChallengeOut)
def get_captcha():
    return create_captcha_challenge()


@router.get("/has-admin")
def has_admin(db: Session = Depends(get_db)):
    exists = db.query(User).filter(User.role == "admin").first() is not None
    return {"has_admin": exists}


@router.post("/bootstrap-admin", response_model=TokenResponse)
def bootstrap_admin(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """One-time initial admin setup: only allowed when zero admins exist in the database."""
    existing_admin = db.query(User).filter(User.role == "admin").first()
    if existing_admin is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="An admin account already exists. Ask an existing admin to promote you.",
        )
    current_user.role = "admin"
    db.commit()
    db.refresh(current_user)
    record_audit_log(
        db,
        action="BOOTSTRAP_ADMIN",
        status="warning",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="user",
        resource_id=current_user.id,
    )
    return _issue_session_tokens(current_user, request, db)


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    ip = get_client_ip(request)
    if not verify_captcha(payload.captcha_token, payload.captcha_answer, remote_ip=ip):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Captcha verification failed.")

    # shortcut: open admin signup when ADMIN_SETUP_CODE is unset; set ADMIN_SETUP_CODE in prod to lock down
    admin_code = get_settings().ADMIN_SETUP_CODE
    if payload.account_type == "admin" and admin_code:
        if not hmac.compare_digest(payload.admin_code or "", admin_code):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid admin setup code.")

    existing = db.query(User).filter(User.email == payload.email.lower()).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email is already registered.")

    user = User(
        email=payload.email.lower(),
        full_name=payload.full_name.strip(),
        password_hash=hash_password(payload.password),
        role=payload.account_type,
    )
    db.add(user)
    db.flush()

    created_org_name = None
    if payload.account_type == "organization":
        org_name = (payload.organization_name or "").strip() or f"{user.full_name} Workspace"
        base_slug = re.sub(r"[^a-z0-9]+", "-", org_name.lower()).strip("-")[:48] or "org"
        org = Organization(
            name=org_name,
            slug=f"{base_slug}-{uuid.uuid4().hex[:6]}",
            description="Primary organization workspace.",
            owner_id=user.id,
        )
        db.add(org)
        db.flush()
        db.add(OrganizationMember(org_id=org.id, user_id=user.id, role="owner"))
        created_org_name = org.name

    db.commit()
    db.refresh(user)
    record_audit_log(
        db,
        action="REGISTER",
        status="success",
        request=request,
        user_id=user.id,
        actor_email=user.email,
        resource_type="auth",
        details={"role": user.role, **({"organization": created_org_name} if created_org_name else {})},
    )
    return _issue_session_tokens(user, request, db)


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    email_lower = payload.email.lower()
    ip = get_client_ip(request)

    if not verify_captcha(payload.captcha_token, payload.captcha_answer, remote_ip=ip):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Captcha verification failed.")

    if is_login_rate_limited(db, email_lower, ip):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed login attempts. Account/IP temporarily flagged.",
        )

    user = db.query(User).filter(User.email == email_lower).first()
    if not user or not verify_password(payload.password, user.password_hash):
        record_audit_log(
            db,
            action="LOGIN_FAILED",
            status="failed",
            request=request,
            user_id=user.id if user else None,
            actor_email=email_lower,
            resource_type="auth",
        )
        if check_login_brute_force(
            db,
            email_lower,
            ip,
            request,
            target_user_id=user.id if user else None,
        ):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed login attempts. Account/IP temporarily flagged.",
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    if user.mfa_enabled:
        if not payload.mfa_code:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="MFA_REQUIRED",
            )
        totp = pyotp.TOTP(user.mfa_secret)
        code_raw = payload.mfa_code.strip()
        if not totp.verify(code_raw, valid_window=1):
            normalized = re.sub(r"[\s-]+", "", code_raw.upper())
            backup = (
                db.query(MfaBackupCode)
                .filter(
                    MfaBackupCode.user_id == user.id,
                    MfaBackupCode.code_hash == sha256_hex(normalized),
                    MfaBackupCode.is_used == False,  # noqa: E712
                )
                .first()
            )
            if backup:
                backup.is_used = True
                db.commit()
                record_audit_log(
                    db,
                    action="MFA_BACKUP_CODE_USED",
                    status="warning",
                    request=request,
                    user_id=user.id,
                    actor_email=user.email,
                    resource_type="auth",
                )
            else:
                record_audit_log(
                    db,
                    action="MFA_FAILED",
                    status="failed",
                    request=request,
                    user_id=user.id,
                    actor_email=user.email,
                    resource_type="auth",
                )
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid MFA verification code.",
                )

    if payload.expected_role and user.role != payload.expected_role:
        role_labels = {
            "user": "Individual User",
            "organization": "Organization",
            "guest": "External User",
            "admin": "Admin",
        }
        actual_label = role_labels.get(user.role, user.role)
        expected_label = role_labels.get(payload.expected_role, payload.expected_role)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"This account is registered as {actual_label}, not {expected_label}. Select the {actual_label} portal tab to sign in.",
        )

    record_audit_log(
        db,
        action="LOGIN_SUCCESS",
        status="success",
        request=request,
        user_id=user.id,
        actor_email=user.email,
        resource_type="auth",
    )
    return _issue_session_tokens(user, request, db)


@router.post("/refresh", response_model=TokenResponse)
def refresh_tokens(payload: RefreshRequest, db: Session = Depends(get_db)):
    decoded = decode_token(payload.refresh_token, expected_type="refresh")
    user_id = int(decoded["sub"])
    token_hash = sha256_hex(payload.refresh_token)

    session = (
        db.query(UserSession)
        .filter(UserSession.refresh_token_hash == token_hash, UserSession.user_id == user_id)
        .first()
    )
    if not session or session.is_revoked:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session revoked or invalid.")
    if _ensure_utc(session.expires_at) < datetime.now(timezone.utc):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Refresh token expired.")

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found.")

    access_token = create_access_token(user, session_id=session.id)
    return TokenResponse(
        access_token=access_token,
        refresh_token=payload.refresh_token,
        user=UserOut.model_validate(user),
    )


@router.post("/logout")
def logout(
    payload: LogoutRequest | None = None,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
):
    revoked = False
    if payload and payload.refresh_token:
        token_hash = sha256_hex(payload.refresh_token)
        session = db.query(UserSession).filter(UserSession.refresh_token_hash == token_hash).first()
        if session:
            session.is_revoked = True
            revoked = True

    if credentials:
        try:
            decoded = decode_token(credentials.credentials, expected_type="access")
            sid = decoded.get("sid")
            if sid:
                session = db.query(UserSession).filter(UserSession.id == int(sid)).first()
                if session:
                    session.is_revoked = True
                    revoked = True
        except HTTPException:
            pass

    if revoked:
        db.commit()
    return {"message": "Logged out successfully."}


@router.get("/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)):
    return current_user


@router.get("/sessions", response_model=list[SessionOut])
def list_sessions(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return (
        db.query(UserSession)
        .filter(UserSession.user_id == current_user.id)
        .order_by(UserSession.created_at.desc())
        .all()
    )


@router.delete("/sessions/{session_id}")
def revoke_session(
    session_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    session = (
        db.query(UserSession)
        .filter(UserSession.id == session_id, UserSession.user_id == current_user.id)
        .first()
    )
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found.")
    session.is_revoked = True
    db.commit()
    return {"message": "Session revoked."}


@router.post("/mfa/setup", response_model=MfaSetupResponse)
def setup_mfa(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    secret = pyotp.random_base32()
    current_user.mfa_secret = secret
    current_user.mfa_enabled = False
    db.commit()

    totp = pyotp.TOTP(secret)
    otpauth_url = totp.provisioning_uri(name=current_user.email, issuer_name="TrustShare")
    img = qrcode.make(otpauth_url)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    qr_b64 = base64.b64encode(buf.getvalue()).decode("ascii")

    return MfaSetupResponse(
        secret=secret,
        otpauth_url=otpauth_url,
        qr_code_data_url=f"data:image/png;base64,{qr_b64}",
    )


@router.post("/mfa/verify")
def verify_and_enable_mfa(
    payload: MfaCodeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not current_user.mfa_secret:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Initialize MFA setup first.")

    totp = pyotp.TOTP(current_user.mfa_secret)
    if not totp.verify(payload.code.strip(), valid_window=1):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid MFA code.")

    current_user.mfa_enabled = True
    db.query(MfaBackupCode).filter(MfaBackupCode.user_id == current_user.id).delete()
    backup_codes: list[str] = []
    for _ in range(6):
        raw = secrets.token_hex(4).upper()
        formatted = f"{raw[:4]}-{raw[4:]}"
        backup_codes.append(formatted)
        db.add(MfaBackupCode(user_id=current_user.id, code_hash=sha256_hex(raw)))
    db.commit()
    return {"message": "MFA enabled successfully.", "backup_codes": backup_codes}


@router.post("/mfa/disable")
def disable_mfa(
    payload: MfaCodeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not current_user.mfa_enabled or not current_user.mfa_secret:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="MFA is not enabled.")

    totp = pyotp.TOTP(current_user.mfa_secret)
    if not totp.verify(payload.code.strip(), valid_window=1):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid MFA code.")

    current_user.mfa_enabled = False
    current_user.mfa_secret = None
    db.query(MfaBackupCode).filter(MfaBackupCode.user_id == current_user.id).delete()
    db.commit()
    return {"message": "MFA disabled successfully."}


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower()).first()
    if not user:
        return {"message": "If the account exists, a password recovery OTP has been issued."}

    otp = f"{secrets.randbelow(1000000):06d}"
    reset_entry = PasswordResetToken(
        user_id=user.id,
        otp_hash=sha256_hex(otp),
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=10),
    )
    db.add(reset_entry)
    db.commit()

    # Returned as dev_otp because SMTP is optional for student local demos
    return {
        "message": "Password recovery OTP generated (valid for 10 minutes).",
        "dev_otp": otp,
    }


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest, request: Request, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower()).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid OTP or email.")

    otp_hash = sha256_hex(payload.otp.strip())
    token_row = (
        db.query(PasswordResetToken)
        .filter(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.otp_hash == otp_hash,
            PasswordResetToken.is_used == False,  # noqa: E712
        )
        .order_by(PasswordResetToken.created_at.desc())
        .first()
    )
    if not token_row or _ensure_utc(token_row.expires_at) < datetime.now(timezone.utc):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired OTP.")

    user.password_hash = hash_password(payload.new_password)
    token_row.is_used = True
    # Revoke active sessions upon password reset
    db.query(UserSession).filter(UserSession.user_id == user.id).update({"is_revoked": True})
    db.commit()
    record_audit_log(
        db,
        action="PASSWORD_RESET",
        status="success",
        request=request,
        user_id=user.id,
        actor_email=user.email,
        resource_type="auth",
    )
    create_notification(
        db,
        user_id=user.id,
        notif_type="security_alert",
        severity="warning",
        title="Password changed",
        message="Your TrustShare password was reset using a recovery OTP.",
    )
    return {"message": "Password reset successfully. Please log in with your new password."}


@router.get("/oauth/google")
def google_oauth_init():
    settings = get_settings()
    if not settings.GOOGLE_CLIENT_ID:
        return {
            "mode": "demo",
            "message": "GOOGLE_CLIENT_ID not configured. Use /api/auth/oauth/google/demo for local demo.",
            "auth_url": None,
        }

    params = urlencode(
        {
            "client_id": settings.GOOGLE_CLIENT_ID,
            "redirect_uri": settings.GOOGLE_REDIRECT_URI,
            "response_type": "code",
            "scope": "openid email profile",
            "access_type": "offline",
        }
    )
    return {"mode": "google", "auth_url": f"https://accounts.google.com/o/oauth2/v2/auth?{params}"}


@router.get("/oauth/google/callback", response_model=TokenResponse)
def google_oauth_callback(code: str, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    if not settings.GOOGLE_CLIENT_ID or not settings.GOOGLE_CLIENT_SECRET:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Google OAuth is not configured.")

    token_resp = httpx.post(
        "https://oauth2.googleapis.com/token",
        data={
            "code": code,
            "client_id": settings.GOOGLE_CLIENT_ID,
            "client_secret": settings.GOOGLE_CLIENT_SECRET,
            "redirect_uri": settings.GOOGLE_REDIRECT_URI,
            "grant_type": "authorization_code",
        },
        timeout=15.0,
    )
    if token_resp.status_code != 200:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Google token exchange failed.")

    access_token = token_resp.json().get("access_token")
    userinfo_resp = httpx.get(
        "https://www.googleapis.com/oauth2/v3/userinfo",
        headers={"Authorization": f"Bearer {access_token}"},
        timeout=15.0,
    )
    if userinfo_resp.status_code != 200:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Failed to fetch Google profile.")

    profile = userinfo_resp.json()
    email = profile["email"].lower()
    user = db.query(User).filter(User.email == email).first()
    if not user:
        user = User(
            email=email,
            full_name=profile.get("name") or email.split("@")[0],
            password_hash=hash_password(secrets.token_urlsafe(24)),
            role="user",
            oauth_provider="google",
        )
        db.add(user)
        db.commit()
        db.refresh(user)

    return _issue_session_tokens(user, request, db)


@router.post("/oauth/google/demo", response_model=TokenResponse)
def google_oauth_demo(payload: OAuthDemoRequest, request: Request, db: Session = Depends(get_db)):
    """Local OAuth2 simulation for academic demos without Google Cloud Console credentials."""
    email = payload.email.lower()
    user = db.query(User).filter(User.email == email).first()
    if not user:
        user = User(
            email=email,
            full_name=payload.full_name.strip(),
            password_hash=hash_password(secrets.token_urlsafe(24)),
            role="user",
            oauth_provider="google-demo",
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    return _issue_session_tokens(user, request, db)


@router.get("/admin/users", response_model=list[UserOut])
def list_all_users(
    _: User = Depends(require_role(["admin"])),
    db: Session = Depends(get_db),
):
    """Admin-only endpoint demonstrating Role-Based Access Control (RBAC)."""
    return db.query(User).order_by(User.created_at.desc()).all()
