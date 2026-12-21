import re
import uuid

from cryptography.exceptions import InvalidTag
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.core.crypto import decrypt_file_bytes
from app.core.monitoring import create_notification, record_audit_log
from app.core.security import get_current_user
from app.core.storage import get_storage_backend
from app.db.database import get_db
from app.models.models import (
    FileRecord,
    FileVersion,
    Organization,
    OrganizationFile,
    OrganizationMember,
    User,
)
from app.schemas.schemas import (
    OrgCreate,
    OrgFileOut,
    OrgFileShare,
    OrgMemberAdd,
    OrgMemberOut,
    OrgMemberRoleUpdate,
    OrgOut,
)

router = APIRouter(prefix="/api/teams", tags=["Organizations / Teams"])


def _slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:48] or "team"
    return f"{base}-{uuid.uuid4().hex[:6]}"


def _require_membership(db: Session, org_id: int, user: User) -> tuple[Organization, OrganizationMember | None]:
    org = db.query(Organization).filter(Organization.id == org_id).first()
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found.")
    member = (
        db.query(OrganizationMember)
        .filter(OrganizationMember.org_id == org_id, OrganizationMember.user_id == user.id)
        .first()
    )
    if not member and user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not a member of this organization.")
    return org, member


def _to_org_out(db: Session, org: Organization, my_role: str) -> OrgOut:
    member_count = db.query(OrganizationMember).filter(OrganizationMember.org_id == org.id).count()
    file_count = db.query(OrganizationFile).filter(OrganizationFile.org_id == org.id).count()
    return OrgOut(
        id=org.id,
        name=org.name,
        slug=org.slug,
        description=org.description,
        owner_id=org.owner_id,
        my_role=my_role,
        member_count=member_count,
        file_count=file_count,
        created_at=org.created_at,
    )


@router.get("", response_model=list[OrgOut])
def list_my_orgs(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if current_user.role == "admin":
        all_orgs = db.query(Organization).order_by(Organization.created_at.desc()).all()
        out = []
        for org in all_orgs:
            member = (
                db.query(OrganizationMember)
                .filter(OrganizationMember.org_id == org.id, OrganizationMember.user_id == current_user.id)
                .first()
            )
            out.append(_to_org_out(db, org, member.role if member else "admin"))
        return out

    memberships = (
        db.query(OrganizationMember)
        .filter(OrganizationMember.user_id == current_user.id)
        .all()
    )
    out = []
    for m in memberships:
        org = db.query(Organization).filter(Organization.id == m.org_id).first()
        if org:
            out.append(_to_org_out(db, org, m.role))
    return out


@router.post("", response_model=OrgOut, status_code=status.HTTP_201_CREATED)
def create_org(
    payload: OrgCreate,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role not in ("organization", "admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Organization or Admin accounts can create workspaces.",
        )

    org = Organization(
        name=payload.name.strip(),
        slug=_slugify(payload.name),
        description=payload.description,
        owner_id=current_user.id,
    )
    db.add(org)
    db.flush()

    owner_member = OrganizationMember(org_id=org.id, user_id=current_user.id, role="owner")
    db.add(owner_member)
    db.commit()
    db.refresh(org)

    record_audit_log(
        db,
        action="ORG_CREATED",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="organization",
        resource_id=org.id,
        details={"name": org.name},
    )
    return _to_org_out(db, org, "owner")


@router.get("/{org_id}/members", response_model=list[OrgMemberOut])
def list_org_members(
    org_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _require_membership(db, org_id, current_user)
    rows = (
        db.query(OrganizationMember)
        .filter(OrganizationMember.org_id == org_id)
        .order_by(OrganizationMember.created_at.asc())
        .all()
    )
    return [
        OrgMemberOut(
            id=r.id,
            user_id=r.user_id,
            email=r.user.email,
            full_name=r.user.full_name,
            role=r.role,
            created_at=r.created_at,
        )
        for r in rows
        if r.user is not None
    ]


@router.post("/{org_id}/members", response_model=OrgMemberOut, status_code=status.HTTP_201_CREATED)
def add_org_member(
    org_id: int,
    payload: OrgMemberAdd,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    org, actor_member = _require_membership(db, org_id, current_user)
    if current_user.role != "admin" and (not actor_member or actor_member.role not in ("owner", "admin")):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only team owners/admins can add members.")

    target = db.query(User).filter(User.email == payload.email.lower()).first()
    if not target:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No TrustShare account found for that email. Ask them to register first.",
        )

    existing = (
        db.query(OrganizationMember)
        .filter(OrganizationMember.org_id == org_id, OrganizationMember.user_id == target.id)
        .first()
    )
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="User is already a member of this team.")

    member = OrganizationMember(org_id=org_id, user_id=target.id, role=payload.role)
    db.add(member)
    db.commit()
    db.refresh(member)

    record_audit_log(
        db,
        action="ORG_MEMBER_ADDED",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="organization",
        resource_id=org_id,
        details={"added_email": target.email, "role": payload.role},
    )
    create_notification(
        db,
        user_id=target.id,
        notif_type="share",
        severity="info",
        title=f"Added to team '{org.name}'",
        message=f"{current_user.email} added you as {payload.role} in '{org.name}'.",
    )
    return OrgMemberOut(
        id=member.id,
        user_id=target.id,
        email=target.email,
        full_name=target.full_name,
        role=member.role,
        created_at=member.created_at,
    )


@router.patch("/{org_id}/members/{member_id}", response_model=OrgMemberOut)
def update_org_member_role(
    org_id: int,
    member_id: int,
    payload: OrgMemberRoleUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _org, actor_member = _require_membership(db, org_id, current_user)
    if current_user.role != "admin" and (not actor_member or actor_member.role not in ("owner", "admin")):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient team permissions.")

    member = (
        db.query(OrganizationMember)
        .filter(OrganizationMember.id == member_id, OrganizationMember.org_id == org_id)
        .first()
    )
    if not member:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found.")
    if member.role == "owner":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot change the team owner's role.")

    member.role = payload.role
    db.commit()
    db.refresh(member)
    return OrgMemberOut(
        id=member.id,
        user_id=member.user_id,
        email=member.user.email,
        full_name=member.user.full_name,
        role=member.role,
        created_at=member.created_at,
    )


@router.delete("/{org_id}/members/{member_id}")
def remove_org_member(
    org_id: int,
    member_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _org, actor_member = _require_membership(db, org_id, current_user)
    member = (
        db.query(OrganizationMember)
        .filter(OrganizationMember.id == member_id, OrganizationMember.org_id == org_id)
        .first()
    )
    if not member:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found.")
    if member.role == "owner":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot remove the team owner.")
    if (
        current_user.role != "admin"
        and member.user_id != current_user.id
        and (not actor_member or actor_member.role not in ("owner", "admin"))
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient team permissions.")

    db.delete(member)
    db.commit()
    return {"message": "Member removed."}


@router.get("/{org_id}/files", response_model=list[OrgFileOut])
def list_org_files(
    org_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _require_membership(db, org_id, current_user)
    rows = (
        db.query(OrganizationFile)
        .filter(OrganizationFile.org_id == org_id)
        .order_by(OrganizationFile.created_at.desc())
        .all()
    )
    out = []
    for r in rows:
        if not r.file:
            continue
        sharer = db.query(User).filter(User.id == r.shared_by).first() if r.shared_by else None
        out.append(
            OrgFileOut(
                id=r.id,
                file_id=r.file_id,
                original_name=r.file.original_name,
                category=r.file.category,
                size_bytes=r.file.size_bytes,
                current_version=r.file.current_version,
                permission=r.permission,
                shared_by_email=sharer.email if sharer else None,
                created_at=r.created_at,
            )
        )
    return out


@router.post("/{org_id}/files", response_model=OrgFileOut, status_code=status.HTTP_201_CREATED)
def share_file_with_org(
    org_id: int,
    payload: OrgFileShare,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    org, actor_member = _require_membership(db, org_id, current_user)
    if current_user.role != "admin" and actor_member and actor_member.role == "guest":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Guests cannot upload/share files to teams.")

    file_record = (
        db.query(FileRecord)
        .filter(FileRecord.id == payload.file_id, FileRecord.owner_id == current_user.id)
        .first()
    )
    if not file_record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")

    existing = (
        db.query(OrganizationFile)
        .filter(OrganizationFile.org_id == org_id, OrganizationFile.file_id == file_record.id)
        .first()
    )
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="File is already shared with this team.")

    org_file = OrganizationFile(
        org_id=org_id,
        file_id=file_record.id,
        shared_by=current_user.id,
        permission=payload.permission,
    )
    db.add(org_file)
    db.commit()
    db.refresh(org_file)

    record_audit_log(
        db,
        action="ORG_FILE_SHARED",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="organization",
        resource_id=org_id,
        details={"file": file_record.original_name, "org": org.name},
    )
    return OrgFileOut(
        id=org_file.id,
        file_id=file_record.id,
        original_name=file_record.original_name,
        category=file_record.category,
        size_bytes=file_record.size_bytes,
        current_version=file_record.current_version,
        permission=org_file.permission,
        shared_by_email=current_user.email,
        created_at=org_file.created_at,
    )


@router.get("/{org_id}/files/{org_file_id}/download")
def download_org_file(
    org_id: int,
    org_file_id: int,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _require_membership(db, org_id, current_user)
    org_file = (
        db.query(OrganizationFile)
        .filter(OrganizationFile.id == org_file_id, OrganizationFile.org_id == org_id)
        .first()
    )
    if not org_file or not org_file.file:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shared team file not found.")

    file_record = org_file.file
    ver = (
        db.query(FileVersion)
        .filter(
            FileVersion.file_id == file_record.id,
            FileVersion.version_num == file_record.current_version,
        )
        .first()
    )
    if not ver:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Encrypted version missing.")

    ciphertext = get_storage_backend().load(ver.storage_key)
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

    record_audit_log(
        db,
        action="FILE_DOWNLOAD",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="organization",
        resource_id=org_id,
        details={"file": file_record.original_name, "org_file_id": org_file_id},
    )
    disposition = "inline" if org_file.permission == "view" else "attachment"
    headers = {
        "Content-Disposition": f'{disposition}; filename="{file_record.original_name}"',
        "X-Content-Type-Options": "nosniff",
        "Content-Length": str(len(plaintext)),
    }
    return Response(content=plaintext, media_type=file_record.mime_type, headers=headers)


@router.delete("/{org_id}/files/{org_file_id}")
def unshare_org_file(
    org_id: int,
    org_file_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _org, actor_member = _require_membership(db, org_id, current_user)
    org_file = (
        db.query(OrganizationFile)
        .filter(OrganizationFile.id == org_file_id, OrganizationFile.org_id == org_id)
        .first()
    )
    if not org_file:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shared team file not found.")
    if (
        current_user.role != "admin"
        and org_file.shared_by != current_user.id
        and (not actor_member or actor_member.role not in ("owner", "admin"))
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions.")
    db.delete(org_file)
    db.commit()
    return {"message": "File removed from team."}


@router.delete("/{org_id}")
def delete_org(
    org_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    org = db.query(Organization).filter(Organization.id == org_id).first()
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found.")
    if org.owner_id != current_user.id and current_user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only owner or admin can delete team.")
    db.delete(org)
    db.commit()
    return {"message": "Organization deleted."}
