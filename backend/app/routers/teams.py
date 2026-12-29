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
    OrganizationRole,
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
    OrgRoleCreate,
    OrgRoleOut,
)

router = APIRouter(prefix="/api/teams", tags=["Organizations / Teams"])

BUILTIN_ORG_ROLES: dict[str, dict] = {
    "owner": {
        "name": "Owner",
        "can_share_files": True,
        "can_manage_files": True,
        "can_manage_members": True,
        "can_promote_members": True,
        "require_mfa": False,
    },
    "admin": {
        "name": "Org Admin",
        "can_share_files": True,
        "can_manage_files": True,
        "can_manage_members": True,
        "can_promote_members": True,
        "require_mfa": False,
    },
    "manager": {
        "name": "Manager",
        "can_share_files": True,
        "can_manage_files": True,
        "can_manage_members": True,
        "can_promote_members": True,
        "require_mfa": False,
    },
    "member": {
        "name": "Member",
        "can_share_files": True,
        "can_manage_files": False,
        "can_manage_members": False,
        "can_promote_members": False,
        "require_mfa": False,
    },
    "guest": {
        "name": "Guest",
        "can_share_files": False,
        "can_manage_files": False,
        "can_manage_members": False,
        "can_promote_members": False,
        "require_mfa": False,
    },
}

PERM_KEYS = ("can_share_files", "can_manage_files", "can_manage_members", "can_promote_members", "require_mfa")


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


def _resolve_role_info(db: Session, org_id: int, role_key: str) -> dict:
    if role_key in BUILTIN_ORG_ROLES:
        return BUILTIN_ORG_ROLES[role_key]
    custom = (
        db.query(OrganizationRole)
        .filter(OrganizationRole.org_id == org_id, OrganizationRole.key == role_key)
        .first()
    )
    if custom:
        return {
            "name": custom.name,
            "can_share_files": bool(custom.can_share_files),
            "can_manage_files": bool(custom.can_manage_files),
            "can_manage_members": bool(custom.can_manage_members),
            "can_promote_members": bool(custom.can_promote_members),
            "require_mfa": bool(custom.require_mfa),
        }
    return BUILTIN_ORG_ROLES["member"]


def _resolve_actor_perms(
    db: Session, org_id: int, user: User, member: OrganizationMember | None
) -> tuple[str, dict[str, bool], bool]:
    if user.role == "admin":
        full = {k: (k != "require_mfa") for k in PERM_KEYS}
        label = _resolve_role_info(db, org_id, member.role)["name"] if member else "Platform Admin"
        return label, full, False
    role_key = member.role if member else "guest"
    info = _resolve_role_info(db, org_id, role_key)
    perms = {k: bool(info[k]) for k in PERM_KEYS}
    mfa_blocked = bool(perms["require_mfa"] and not user.mfa_enabled)
    return str(info["name"]), perms, mfa_blocked


def _enforce_role_mfa(mfa_blocked: bool) -> None:
    if mfa_blocked:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Two-Factor Authentication is required for your workspace role. Enable 2FA in Security Settings.",
        )


def _validate_assignable_role(db: Session, org_id: int, role_key: str) -> str:
    if role_key == "owner":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot assign the owner role.")
    if role_key in ("admin", "manager", "member", "guest"):
        return BUILTIN_ORG_ROLES[role_key]["name"]
    custom = (
        db.query(OrganizationRole)
        .filter(OrganizationRole.org_id == org_id, OrganizationRole.key == role_key)
        .first()
    )
    if not custom:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid workspace role.")
    return custom.name


def _to_org_out(db: Session, org: Organization, user: User, member: OrganizationMember | None) -> OrgOut:
    member_count = db.query(OrganizationMember).filter(OrganizationMember.org_id == org.id).count()
    file_count = db.query(OrganizationFile).filter(OrganizationFile.org_id == org.id).count()
    my_role = member.role if member else ("admin" if user.role == "admin" else "guest")
    role_label, perms, mfa_blocked = _resolve_actor_perms(db, org.id, user, member)
    return OrgOut(
        id=org.id,
        name=org.name,
        slug=org.slug,
        description=org.description,
        owner_id=org.owner_id,
        my_role=my_role,
        my_role_label=role_label,
        my_permissions=perms,
        mfa_blocked=mfa_blocked,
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
            out.append(_to_org_out(db, org, current_user, member))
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
            out.append(_to_org_out(db, org, current_user, m))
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
    return _to_org_out(db, org, current_user, owner_member)


@router.get("/{org_id}/roles", response_model=list[OrgRoleOut])
def list_org_roles(
    org_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _require_membership(db, org_id, current_user)
    out: list[OrgRoleOut] = [
        OrgRoleOut(id=None, key=key, is_builtin=True, **meta)
        for key, meta in BUILTIN_ORG_ROLES.items()
    ]
    custom_rows = (
        db.query(OrganizationRole)
        .filter(OrganizationRole.org_id == org_id)
        .order_by(OrganizationRole.created_at.asc())
        .all()
    )
    for r in custom_rows:
        out.append(
            OrgRoleOut(
                id=r.id,
                key=r.key,
                name=r.name,
                is_builtin=False,
                can_share_files=r.can_share_files,
                can_manage_files=r.can_manage_files,
                can_manage_members=r.can_manage_members,
                can_promote_members=r.can_promote_members,
                require_mfa=r.require_mfa,
            )
        )
    return out


@router.post("/{org_id}/roles", response_model=OrgRoleOut, status_code=status.HTTP_201_CREATED)
def create_org_role(
    org_id: int,
    payload: OrgRoleCreate,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    org, actor_member = _require_membership(db, org_id, current_user)
    _label, _perms, mfa_blocked = _resolve_actor_perms(db, org_id, current_user, actor_member)
    _enforce_role_mfa(mfa_blocked)
    if current_user.role != "admin" and (not actor_member or actor_member.role not in ("owner", "admin")):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only owners or org admins can create custom roles.")

    clean_name = payload.name.strip()
    role = OrganizationRole(
        org_id=org_id,
        key=f"role-{uuid.uuid4().hex[:8]}",
        name=clean_name,
        can_share_files=payload.can_share_files,
        can_manage_files=payload.can_manage_files,
        can_manage_members=payload.can_manage_members,
        can_promote_members=payload.can_promote_members,
        require_mfa=payload.require_mfa,
    )
    db.add(role)
    db.commit()
    db.refresh(role)

    record_audit_log(
        db,
        action="ORG_ROLE_CREATED",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="organization",
        resource_id=org_id,
        details={"org": org.name, "role_name": role.name, "require_mfa": role.require_mfa},
    )
    return OrgRoleOut(
        id=role.id,
        key=role.key,
        name=role.name,
        is_builtin=False,
        can_share_files=role.can_share_files,
        can_manage_files=role.can_manage_files,
        can_manage_members=role.can_manage_members,
        can_promote_members=role.can_promote_members,
        require_mfa=role.require_mfa,
    )


@router.delete("/{org_id}/roles/{role_id}")
def delete_org_role(
    org_id: int,
    role_id: int,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    org, actor_member = _require_membership(db, org_id, current_user)
    _label, _perms, mfa_blocked = _resolve_actor_perms(db, org_id, current_user, actor_member)
    _enforce_role_mfa(mfa_blocked)
    if current_user.role != "admin" and (not actor_member or actor_member.role not in ("owner", "admin")):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only owners or org admins can delete custom roles.")

    role = (
        db.query(OrganizationRole)
        .filter(OrganizationRole.id == role_id, OrganizationRole.org_id == org_id)
        .first()
    )
    if not role:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Custom role not found.")

    role_name = role.name
    # Reset members holding the deleted custom role back to standard member
    db.query(OrganizationMember).filter(
        OrganizationMember.org_id == org_id,
        OrganizationMember.role == role.key,
    ).update({"role": "member"})
    db.delete(role)
    db.commit()

    record_audit_log(
        db,
        action="ORG_ROLE_DELETED",
        status="warning",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="organization",
        resource_id=org_id,
        details={"org": org.name, "role_name": role_name},
    )
    return {"message": f"Custom role '{role_name}' deleted."}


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
            role_label=_resolve_role_info(db, org_id, r.role)["name"],
            mfa_enabled=bool(r.user.mfa_enabled),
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
    _label, perms, mfa_blocked = _resolve_actor_perms(db, org_id, current_user, actor_member)
    _enforce_role_mfa(mfa_blocked)
    if not perms["can_manage_members"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions to add members.")

    role_label = _validate_assignable_role(db, org_id, payload.role)
    is_top_admin = current_user.role == "admin" or (actor_member is not None and actor_member.role == "owner")
    if payload.role == "admin" and not is_top_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only owners or platform admins can assign Org Admin.")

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
        details={"added_email": target.email, "role": role_label},
    )
    create_notification(
        db,
        user_id=target.id,
        notif_type="share",
        severity="info",
        title=f"Added to team '{org.name}'",
        message=f"{current_user.email} added you as {role_label} in '{org.name}'.",
    )
    return OrgMemberOut(
        id=member.id,
        user_id=target.id,
        email=target.email,
        full_name=target.full_name,
        role=member.role,
        role_label=role_label,
        mfa_enabled=bool(target.mfa_enabled),
        created_at=member.created_at,
    )


@router.patch("/{org_id}/members/{member_id}", response_model=OrgMemberOut)
def update_org_member_role(
    org_id: int,
    member_id: int,
    payload: OrgMemberRoleUpdate,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    org, actor_member = _require_membership(db, org_id, current_user)
    _label, perms, mfa_blocked = _resolve_actor_perms(db, org_id, current_user, actor_member)
    _enforce_role_mfa(mfa_blocked)
    if not perms["can_promote_members"]:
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

    is_top_admin = current_user.role == "admin" or (actor_member is not None and actor_member.role == "owner")
    if (member.role == "admin" or payload.role == "admin") and not is_top_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the team owner or platform admin can assign or modify Org Admin.",
        )

    role_label = _validate_assignable_role(db, org_id, payload.role)
    old_label = _resolve_role_info(db, org_id, member.role)["name"]
    member.role = payload.role
    db.commit()
    db.refresh(member)

    record_audit_log(
        db,
        action="ORG_MEMBER_ROLE_CHANGED",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="organization",
        resource_id=org_id,
        details={"target_email": member.user.email, "from": old_label, "to": role_label},
    )
    create_notification(
        db,
        user_id=member.user_id,
        notif_type="share",
        severity="info",
        title=f"Role updated in '{org.name}'",
        message=f"{current_user.email} updated your role to {role_label} in '{org.name}'.",
    )
    return OrgMemberOut(
        id=member.id,
        user_id=member.user_id,
        email=member.user.email,
        full_name=member.user.full_name,
        role=member.role,
        role_label=role_label,
        mfa_enabled=bool(member.user.mfa_enabled),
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
    _label, perms, mfa_blocked = _resolve_actor_perms(db, org_id, current_user, actor_member)
    member = (
        db.query(OrganizationMember)
        .filter(OrganizationMember.id == member_id, OrganizationMember.org_id == org_id)
        .first()
    )
    if not member:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found.")
    if member.role == "owner":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot remove the team owner.")

    is_self = member.user_id == current_user.id
    if not is_self:
        _enforce_role_mfa(mfa_blocked)
        if not perms["can_manage_members"]:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient team permissions.")
        is_top_admin = current_user.role == "admin" or (actor_member is not None and actor_member.role == "owner")
        if member.role == "admin" and not is_top_admin:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only owners or platform admins can remove an Org Admin.")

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
    _label, perms, mfa_blocked = _resolve_actor_perms(db, org_id, current_user, actor_member)
    _enforce_role_mfa(mfa_blocked)
    if not perms["can_share_files"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Your workspace role cannot share files to teams.")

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
    _org, actor_member = _require_membership(db, org_id, current_user)
    _label, _perms, mfa_blocked = _resolve_actor_perms(db, org_id, current_user, actor_member)
    _enforce_role_mfa(mfa_blocked)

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
    _label, perms, mfa_blocked = _resolve_actor_perms(db, org_id, current_user, actor_member)
    _enforce_role_mfa(mfa_blocked)

    org_file = (
        db.query(OrganizationFile)
        .filter(OrganizationFile.id == org_file_id, OrganizationFile.org_id == org_id)
        .first()
    )
    if not org_file:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shared team file not found.")
    if current_user.role != "admin" and org_file.shared_by != current_user.id and not perms["can_manage_files"]:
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
