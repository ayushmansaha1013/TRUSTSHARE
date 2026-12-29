from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, EmailStr, Field


# --- Module 1: Auth & Session Schemas ---
class RegisterRequest(BaseModel):
    email: EmailStr
    full_name: str = Field(..., min_length=2, max_length=120)
    password: str = Field(..., min_length=8, max_length=72)
    account_type: Literal["user", "organization", "guest", "admin"] = "user"
    organization_name: str | None = Field(default=None, max_length=120)
    admin_code: str | None = Field(default=None, max_length=120)
    captcha_token: str | None = None
    captcha_answer: str | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1, max_length=72)
    expected_role: Literal["admin", "organization", "user", "guest"] | None = None
    mfa_code: str | None = Field(default=None, max_length=16)
    captcha_token: str | None = None
    captcha_answer: str | None = None


class RefreshRequest(BaseModel):
    refresh_token: str


class LogoutRequest(BaseModel):
    refresh_token: str | None = None


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    email: EmailStr
    otp: str = Field(..., min_length=6, max_length=6)
    new_password: str = Field(..., min_length=8, max_length=72)


class MfaCodeRequest(BaseModel):
    code: str = Field(..., min_length=6, max_length=6)


class OAuthDemoRequest(BaseModel):
    email: EmailStr
    full_name: str = Field(default="Google Demo User", min_length=2, max_length=120)


class UserOut(BaseModel):
    id: int
    email: EmailStr
    full_name: str
    role: str
    mfa_enabled: bool
    oauth_provider: str | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    user: UserOut


class SessionOut(BaseModel):
    id: int
    ip_address: str | None
    user_agent: str | None
    is_revoked: bool
    expires_at: datetime
    created_at: datetime

    model_config = {"from_attributes": True}


class MfaSetupResponse(BaseModel):
    secret: str
    otpauth_url: str
    qr_code_data_url: str


# --- Module 2: Folder & File Management Schemas ---
class FolderCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    parent_id: int | None = None


class FolderUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    parent_id: int | None = None


class FolderOut(BaseModel):
    id: int
    owner_id: int
    parent_id: int | None
    name: str
    created_at: datetime

    model_config = {"from_attributes": True}


class FileUpdate(BaseModel):
    original_name: str | None = Field(default=None, min_length=1, max_length=255)
    category: str | None = Field(default=None, max_length=40)
    folder_id: int | None = None
    description: str | None = Field(default=None, max_length=2000)
    tags: str | None = Field(default=None, max_length=255)


class FileVersionOut(BaseModel):
    id: int
    version_num: int
    size_bytes: int
    sha256_hash: str
    key_version: str
    created_at: datetime

    model_config = {"from_attributes": True}


class FileOut(BaseModel):
    id: int
    owner_id: int
    folder_id: int | None
    original_name: str
    mime_type: str
    size_bytes: int
    category: str
    description: str | None
    tags: str | None
    current_version: int
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class FileDetailOut(FileOut):
    versions: list[FileVersionOut] = []


# --- Module 3: Secure Sharing & Activity Schemas ---
class ShareCreate(BaseModel):
    file_id: int
    label: str | None = Field(default=None, max_length=120)
    permission: Literal["view", "download"] = "download"
    access_level: Literal["public", "authenticated", "specific_email"] = "public"
    allowed_email: EmailStr | None = None
    password: str | None = Field(default=None, min_length=4, max_length=72)
    expires_in_hours: int | None = Field(default=24, ge=1, le=24 * 365)
    max_downloads: int | None = Field(default=None, ge=1, le=10000)


class ShareOut(BaseModel):
    id: int
    file_id: int
    file_name: str | None = None
    label: str | None
    permission: str
    access_level: str
    allowed_email: str | None
    has_password: bool = False
    expires_at: datetime | None
    max_downloads: int | None
    download_count: int
    is_revoked: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class ShareCreatedOut(ShareOut):
    token: str
    share_url: str


class ShareActivityOut(BaseModel):
    id: int
    share_link_id: int
    file_id: int
    actor_email: str | None
    action: str
    ip_address: str | None
    user_agent: str | None
    details: dict[str, Any] | None
    created_at: datetime

    model_config = {"from_attributes": True}


class PublicShareMetaOut(BaseModel):
    file_name: str
    mime_type: str
    size_bytes: int
    permission: str
    access_level: str
    requires_password: bool
    requires_auth: bool
    expires_at: datetime | None
    max_downloads: int | None
    download_count: int
    status: str  # active | expired | revoked | limit_reached


class PublicShareAccessRequest(BaseModel):
    password: str | None = None


# --- Milestone 2 (Key Management) & Milestone 3 (Monitoring, Alerts, Notifications, Analytics) ---
class AuditLogOut(BaseModel):
    id: int
    user_id: int | None
    actor_email: str | None
    action: str
    resource_type: str | None
    resource_id: int | None
    status: str
    ip_address: str | None
    user_agent: str | None
    details: dict[str, Any] | None
    created_at: datetime

    model_config = {"from_attributes": True}


class NotificationOut(BaseModel):
    id: int
    user_id: int
    notif_type: str
    severity: str
    title: str
    message: str
    is_read: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class NotificationListOut(BaseModel):
    unread_count: int
    items: list[NotificationOut]


class SecurityAlertOut(BaseModel):
    id: int
    user_id: int | None
    alert_type: str
    severity: str
    ip_address: str | None
    actor_email: str | None
    description: str
    is_resolved: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class EncryptionKeyOut(BaseModel):
    id: int
    version_label: str
    fingerprint: str
    is_active: bool
    wrapped_file_versions: int = 0
    created_at: datetime


class KeyRotateResponse(BaseModel):
    new_version: str
    previous_version: str
    files_rewrapped: int
    fingerprint: str


class CategoryStatOut(BaseModel):
    category: str
    count: int
    size_bytes: int


class DailyActivityOut(BaseModel):
    date: str
    uploads: int
    downloads: int
    denied: int


class AnalyticsSummaryOut(BaseModel):
    total_uploads: int
    total_downloads: int
    active_shares: int
    expired_or_revoked_shares: int
    failed_logins: int
    open_alerts: int


class AnalyticsOverviewOut(BaseModel):
    used_bytes: int
    quota_bytes: int
    usage_percent: float
    total_files: int
    total_versions: int
    categories: list[CategoryStatOut]
    summary: AnalyticsSummaryOut
    daily_activity: list[DailyActivityOut]


# --- Teams / Organizations ---
class OrgCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=500)


class OrgMemberAdd(BaseModel):
    email: EmailStr
    role: str = Field(default="member", min_length=2, max_length=24)


class OrgMemberRoleUpdate(BaseModel):
    role: str = Field(..., min_length=2, max_length=24)


class OrgMemberOut(BaseModel):
    id: int
    user_id: int
    email: str
    full_name: str
    role: str
    role_label: str = ""
    mfa_enabled: bool = False
    created_at: datetime


class OrgRoleCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=48)
    can_share_files: bool = True
    can_manage_files: bool = False
    can_manage_members: bool = False
    can_promote_members: bool = False
    require_mfa: bool = False


class OrgRoleOut(BaseModel):
    id: int | None = None
    key: str
    name: str
    is_builtin: bool = False
    can_share_files: bool
    can_manage_files: bool
    can_manage_members: bool
    can_promote_members: bool
    require_mfa: bool


class OrgFileShare(BaseModel):
    file_id: int
    permission: Literal["view", "download"] = "download"


class OrgFileOut(BaseModel):
    id: int
    file_id: int
    original_name: str
    category: str
    size_bytes: int
    current_version: int
    permission: str
    shared_by_email: str | None = None
    created_at: datetime


class OrgOut(BaseModel):
    id: int
    name: str
    slug: str
    description: str | None
    owner_id: int
    my_role: str
    my_role_label: str = ""
    my_permissions: dict[str, bool] = {}
    mfa_blocked: bool = False
    member_count: int
    file_count: int
    created_at: datetime


# --- Admin, Anomaly Detection, External Services & Event Bus ---
class AdminRoleUpdate(BaseModel):
    role: Literal["admin", "organization", "user", "guest"]


class ReceivedShareOut(BaseModel):
    id: int
    file_id: int
    file_name: str
    mime_type: str
    size_bytes: int
    category: str
    shared_by_email: str | None = None
    shared_by_name: str | None = None
    label: str | None = None
    permission: str
    has_password: bool
    expires_at: datetime | None = None
    max_downloads: int | None = None
    download_count: int
    status: str
    created_at: datetime


class AnomalyScoreOut(BaseModel):
    actor_email: str
    user_id: int | None
    risk_score: int
    risk_level: str  # low | medium | high | critical
    factors: list[str]
    events_24h: int
    failed_logins_24h: int
    downloads_24h: int
    denied_shares_24h: int


class EventBusLogOut(BaseModel):
    id: int
    event_type: str
    source_service: str
    status: str
    payload: dict[str, Any] | None
    created_at: datetime

    model_config = {"from_attributes": True}


class ExternalDispatchOut(BaseModel):
    id: int
    service: str
    recipient: str | None
    subject: str
    status: str
    created_at: datetime

    model_config = {"from_attributes": True}


class CaptchaChallengeOut(BaseModel):
    mode: str  # local | turnstile
    enabled: bool
    question: str | None = None
    token: str | None = None
    site_key: str | None = None
