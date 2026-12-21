import secrets
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.core.crypto import encrypt_file_bytes
from app.core.monitoring import ensure_active_key
from app.core.security import hash_password, sha256_hex
from app.core.storage import get_storage_backend
from app.models.models import (
    FileRecord,
    FileVersion,
    Organization,
    OrganizationFile,
    OrganizationMember,
    ShareLink,
    User,
)

DEMO_PASSWORD = "TrustShare@2026"

DEMO_ACCOUNTS = [
    {
        "email": "admin@trustshare.app",
        "full_name": "Platform Admin",
        "role": "admin",
    },
    {
        "email": "org@trustshare.app",
        "full_name": "TrustShare Enterprise",
        "role": "organization",
    },
    {
        "email": "individual@trustshare.app",
        "full_name": "Aarav Sharma",
        "role": "user",
    },
    {
        "email": "external@trustshare.app",
        "full_name": "External Reviewer",
        "role": "guest",
    },
]

SAMPLE_POLICY_CONTENT = (
    b"TrustShare Encrypted Workspace Policy\n"
    b"=====================================\n\n"
    b"This sample document is encrypted at rest using AES-256-GCM envelope encryption.\n"
    b"Every file receives a unique 256-bit Data Encryption Key (DEK) wrapped by a versioned\n"
    b"Master Key Encryption Key (KEK) derived via HKDF-SHA256.\n\n"
    b"Role Views:\n"
    b"- Individual User: Personal encrypted vault, invited teams, share links, insights.\n"
    b"- Organization: Create & manage workspaces, add members/guests, share org files.\n"
    b"- External User: Read-only portal for files explicitly shared with your email.\n"
    b"- Admin: Platform KPIs, 12-service health, user/role management, SIEM & anomalies.\n"
)


def seed_demo_data(db: Session) -> dict[str, int]:
    """Idempotently seed 4 demo role accounts, a sample org, and one encrypted shared file."""
    created_users = 0
    users_by_email: dict[str, User] = {}

    for spec in DEMO_ACCOUNTS:
        existing = db.query(User).filter(User.email == spec["email"]).first()
        if existing:
            users_by_email[spec["email"]] = existing
            continue
        user = User(
            email=spec["email"],
            full_name=spec["full_name"],
            password_hash=hash_password(DEMO_PASSWORD),
            role=spec["role"],
        )
        db.add(user)
        db.flush()
        users_by_email[spec["email"]] = user
        created_users += 1

    db.commit()

    org_user = users_by_email["org@trustshare.app"]
    ind_user = users_by_email["individual@trustshare.app"]
    ext_user = users_by_email["external@trustshare.app"]

    # Sample Organization workspace
    org = db.query(Organization).filter(Organization.owner_id == org_user.id).first()
    if not org:
        org = Organization(
            name="TrustShare Enterprise",
            slug="trustshare-enterprise-demo",
            description="Sample organization workspace for cross-team and external encrypted collaboration.",
            owner_id=org_user.id,
        )
        db.add(org)
        db.flush()
        db.add(OrganizationMember(org_id=org.id, user_id=org_user.id, role="owner"))
        db.add(OrganizationMember(org_id=org.id, user_id=ind_user.id, role="member"))
        db.add(OrganizationMember(org_id=org.id, user_id=ext_user.id, role="guest"))
        db.commit()
    else:
        for target, m_role in ((org_user, "owner"), (ind_user, "member"), (ext_user, "guest")):
            has_m = (
                db.query(OrganizationMember)
                .filter(OrganizationMember.org_id == org.id, OrganizationMember.user_id == target.id)
                .first()
            )
            if not has_m:
                db.add(OrganizationMember(org_id=org.id, user_id=target.id, role=m_role))
        db.commit()

    # Sample encrypted file shared with the Organization and External Reviewer
    sample_file = (
        db.query(FileRecord)
        .filter(
            FileRecord.owner_id == org_user.id,
            FileRecord.original_name == "TrustShare_Security_Overview.txt",
        )
        .first()
    )
    if not sample_file:
        active_key = ensure_active_key(db)
        storage = get_storage_backend()

        sample_file = FileRecord(
            owner_id=org_user.id,
            folder_id=None,
            original_name="TrustShare_Security_Overview.txt",
            mime_type="text/plain",
            size_bytes=len(SAMPLE_POLICY_CONTENT),
            category="documents",
            description="Sample AES-256-GCM encrypted document shared across Organization & External portals.",
            tags="demo,security,policy",
            current_version=1,
        )
        db.add(sample_file)
        db.flush()

        aad = f"file:{sample_file.id}:v:1".encode("utf-8")
        ciphertext, wrapped_dek, file_nonce, wrap_nonce, sha256_digest = encrypt_file_bytes(
            SAMPLE_POLICY_CONTENT,
            associated_data=aad,
            key_version=active_key.version_label,
        )
        storage_key = f"{uuid.uuid4().hex}.enc"
        storage.save(storage_key, ciphertext)

        db.add(
            FileVersion(
                file_id=sample_file.id,
                version_num=1,
                storage_key=storage_key,
                size_bytes=len(SAMPLE_POLICY_CONTENT),
                sha256_hash=sha256_digest,
                wrapped_dek=wrapped_dek,
                file_nonce=file_nonce,
                wrap_nonce=wrap_nonce,
                key_version=active_key.version_label,
            )
        )
        db.add(
            OrganizationFile(
                org_id=org.id,
                file_id=sample_file.id,
                shared_by=org_user.id,
                permission="download",
            )
        )
        db.commit()

    # Ensure External Reviewer has a direct email-locked share so /shared is immediately populated
    existing_share = (
        db.query(ShareLink)
        .filter(
            ShareLink.file_id == sample_file.id,
            ShareLink.allowed_email == ext_user.email,
            ShareLink.is_revoked == False,  # noqa: E712
        )
        .first()
    )
    if not existing_share:
        raw_token = secrets.token_urlsafe(32)
        db.add(
            ShareLink(
                file_id=sample_file.id,
                created_by=org_user.id,
                token_hash=sha256_hex(raw_token),
                label="External Reviewer Welcome Document",
                permission="download",
                access_level="specific_email",
                allowed_email=ext_user.email,
                expires_at=datetime.now(timezone.utc) + timedelta(days=365),
                max_downloads=None,
            )
        )
        db.commit()

    return {"created_users": created_users, "total_demo_users": len(users_by_email)}
