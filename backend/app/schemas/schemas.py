from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, EmailStr, Field


# --- Module 1: Auth & Session Schemas ---
class RegisterRequest(BaseModel):
    email: EmailStr
    full_name: str = Field(..., min_length=2, max_length=120)
    password: str = Field(..., min_length=8, max_length=72)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1, max_length=72)
    mfa_code: str | None = Field(default=None, max_length=10)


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
