import re
import uuid
from pathlib import Path

from cryptography.exceptions import InvalidTag
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.crypto import decrypt_file_bytes, encrypt_file_bytes
from app.core.monitoring import check_bulk_download_spike, ensure_active_key, get_client_ip, record_audit_log
from app.core.security import get_current_user
from app.core.storage import get_storage_backend
from app.db.database import get_db
from app.models.models import FileRecord, FileVersion, Folder, User
from app.schemas.schemas import FileDetailOut, FileOut, FileUpdate, FileVersionOut

router = APIRouter(prefix="/api/files", tags=["Module 2: Encrypted File Management"])

CATEGORY_EXTENSIONS: dict[str, set[str]] = {
    "documents": {".pdf", ".doc", ".docx", ".txt", ".md", ".csv", ".xlsx", ".pptx", ".rtf"},
    "images": {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp"},
    "archives": {".zip", ".tar", ".gz", ".7z", ".rar"},
    "code": {".py", ".js", ".ts", ".tsx", ".jsx", ".java", ".cpp", ".c", ".html", ".css", ".json", ".sql"},
}


def _sanitize_filename(filename: str | None) -> str:
    base = Path(filename or "untitled").name
    cleaned = re.sub(r"[^A-Za-z0-9._ \-]", "_", base).strip()
    return cleaned[:255] or "untitled"


def _infer_category(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    for category, extensions in CATEGORY_EXTENSIONS.items():
        if ext in extensions:
            return category
    return "other"


def _save_encrypted_version(
    file_record: FileRecord,
    version_num: int,
    raw_bytes: bytes,
    db: Session,
) -> FileVersion:
    active_key = ensure_active_key(db)
    storage = get_storage_backend()
    aad = f"file:{file_record.id}:v:{version_num}".encode("utf-8")

    ciphertext, wrapped_dek, file_nonce, wrap_nonce, sha256_digest = encrypt_file_bytes(
        raw_bytes,
        associated_data=aad,
        key_version=active_key.version_label,
    )
    storage_key = f"{uuid.uuid4().hex}.enc"
    storage.save(storage_key, ciphertext)

    version = FileVersion(
        file_id=file_record.id,
        version_num=version_num,
        storage_key=storage_key,
        size_bytes=len(raw_bytes),
        sha256_hash=sha256_digest,
        wrapped_dek=wrapped_dek,
        file_nonce=file_nonce,
        wrap_nonce=wrap_nonce,
        key_version=active_key.version_label,
    )
    db.add(version)
    return version


@router.post("/upload", response_model=FileDetailOut, status_code=status.HTTP_201_CREATED)
async def upload_file(
    request: Request,
    uploaded_file: UploadFile = File(...),
    folder_id: int | None = Form(default=None),
    category: str | None = Form(default=None),
    description: str | None = Form(default=None),
    tags: str | None = Form(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == "guest":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Guest accounts are read-only and cannot upload files.",
        )
    settings = get_settings()
    if folder_id is not None:
        folder = (
            db.query(Folder)
            .filter(Folder.id == folder_id, Folder.owner_id == current_user.id)
            .first()
        )
        if not folder:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target folder not found.")

    raw_bytes = await uploaded_file.read()
    if not raw_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot upload an empty file.")
    if len(raw_bytes) > settings.MAX_UPLOAD_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds {settings.MAX_UPLOAD_SIZE_BYTES // (1024 * 1024)} MB limit.",
        )

    safe_name = _sanitize_filename(uploaded_file.filename)
    chosen_category = (category or "").strip().lower() or _infer_category(safe_name)

    file_record = FileRecord(
        owner_id=current_user.id,
        folder_id=folder_id,
        original_name=safe_name,
        mime_type=uploaded_file.content_type or "application/octet-stream",
        size_bytes=len(raw_bytes),
        category=chosen_category,
        description=description,
        tags=tags,
        current_version=1,
    )
    db.add(file_record)
    db.flush()

    try:
        _save_encrypted_version(file_record, 1, raw_bytes, db)
        db.commit()
    except Exception:
        db.rollback()
        raise

    db.refresh(file_record)
    record_audit_log(
        db,
        action="FILE_UPLOAD",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="file",
        resource_id=file_record.id,
        details={"filename": file_record.original_name, "size_bytes": file_record.size_bytes},
    )
    return file_record


@router.get("", response_model=list[FileOut])
def list_files(
    q: str | None = Query(default=None, description="Search by filename, description, or tags"),
    category: str | None = Query(default=None),
    folder_id: int | None = Query(default=None),
    root_only: bool = Query(default=False),
    sort: str = Query(default="newest", pattern="^(newest|name|size)$"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(FileRecord).filter(FileRecord.owner_id == current_user.id)

    if category and category != "all":
        query = query.filter(FileRecord.category == category)
    if folder_id is not None:
        query = query.filter(FileRecord.folder_id == folder_id)
    elif root_only:
        query = query.filter(FileRecord.folder_id.is_(None))

    if q:
        pattern = f"%{q.strip()}%"
        query = query.filter(
            (FileRecord.original_name.ilike(pattern))
            | (FileRecord.description.ilike(pattern))
            | (FileRecord.tags.ilike(pattern))
        )

    if sort == "name":
        query = query.order_by(FileRecord.original_name.asc())
    elif sort == "size":
        query = query.order_by(FileRecord.size_bytes.desc())
    else:
        query = query.order_by(FileRecord.updated_at.desc())

    return query.all()


@router.get("/{file_id}", response_model=FileDetailOut)
def get_file(
    file_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    file_record = (
        db.query(FileRecord)
        .filter(FileRecord.id == file_id, FileRecord.owner_id == current_user.id)
        .first()
    )
    if not file_record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")
    return file_record


@router.patch("/{file_id}", response_model=FileOut)
def update_file_metadata(
    file_id: int,
    payload: FileUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == "guest":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="External / Guest accounts are read-only.",
        )
    file_record = (
        db.query(FileRecord)
        .filter(FileRecord.id == file_id, FileRecord.owner_id == current_user.id)
        .first()
    )
    if not file_record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")

    data = payload.model_dump(exclude_unset=True)
    if "folder_id" in data and data["folder_id"] is not None:
        folder = (
            db.query(Folder)
            .filter(Folder.id == data["folder_id"], Folder.owner_id == current_user.id)
            .first()
        )
        if not folder:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target folder not found.")

    if "original_name" in data and data["original_name"]:
        data["original_name"] = _sanitize_filename(data["original_name"])

    for field, value in data.items():
        setattr(file_record, field, value)

    db.commit()
    db.refresh(file_record)
    return file_record


@router.post("/{file_id}/versions", response_model=FileDetailOut, status_code=status.HTTP_201_CREATED)
async def upload_new_version(
    file_id: int,
    request: Request,
    uploaded_file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == "guest":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Guest accounts are read-only and cannot upload files.",
        )
    settings = get_settings()
    file_record = (
        db.query(FileRecord)
        .filter(FileRecord.id == file_id, FileRecord.owner_id == current_user.id)
        .first()
    )
    if not file_record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")

    raw_bytes = await uploaded_file.read()
    if not raw_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot upload an empty version.")
    if len(raw_bytes) > settings.MAX_UPLOAD_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds {settings.MAX_UPLOAD_SIZE_BYTES // (1024 * 1024)} MB limit.",
        )

    next_version = file_record.current_version + 1
    file_record.current_version = next_version
    file_record.size_bytes = len(raw_bytes)
    if uploaded_file.content_type:
        file_record.mime_type = uploaded_file.content_type

    try:
        _save_encrypted_version(file_record, next_version, raw_bytes, db)
        db.commit()
    except Exception:
        db.rollback()
        raise

    db.refresh(file_record)
    record_audit_log(
        db,
        action="FILE_VERSION_UPLOAD",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="file",
        resource_id=file_record.id,
        details={"filename": file_record.original_name, "version": next_version},
    )
    return file_record


@router.get("/{file_id}/versions", response_model=list[FileVersionOut])
def list_file_versions(
    file_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    file_record = (
        db.query(FileRecord)
        .filter(FileRecord.id == file_id, FileRecord.owner_id == current_user.id)
        .first()
    )
    if not file_record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")
    return file_record.versions


@router.get("/{file_id}/download")
def download_file(
    file_id: int,
    request: Request,
    version: int | None = Query(default=None, ge=1),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    file_record = (
        db.query(FileRecord)
        .filter(FileRecord.id == file_id, FileRecord.owner_id == current_user.id)
        .first()
    )
    if not file_record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")

    target_version_num = version or file_record.current_version
    ver = (
        db.query(FileVersion)
        .filter(FileVersion.file_id == file_record.id, FileVersion.version_num == target_version_num)
        .first()
    )
    if not ver:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Requested version not found.")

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
            detail="Integrity check failed: encrypted file data has been tampered with.",
        ) from exc

    record_audit_log(
        db,
        action="FILE_DOWNLOAD",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="file",
        resource_id=file_record.id,
        details={"filename": file_record.original_name, "version": ver.version_num},
    )
    ip = get_client_ip(request)
    check_bulk_download_spike(db, current_user.id, current_user.email, ip, request)

    headers = {
        "Content-Disposition": f'attachment; filename="{file_record.original_name}"',
        "X-Content-Type-Options": "nosniff",
        "Content-Length": str(len(plaintext)),
    }
    return Response(content=plaintext, media_type=file_record.mime_type, headers=headers)


@router.delete("/{file_id}")
def delete_file(
    file_id: int,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == "guest":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="External / Guest accounts are read-only.",
        )
    file_record = (
        db.query(FileRecord)
        .filter(FileRecord.id == file_id, FileRecord.owner_id == current_user.id)
        .first()
    )
    if not file_record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")

    filename = file_record.original_name
    storage = get_storage_backend()
    for ver in file_record.versions:
        storage.delete(ver.storage_key)

    db.delete(file_record)
    db.commit()
    record_audit_log(
        db,
        action="FILE_DELETE",
        status="success",
        request=request,
        user_id=current_user.id,
        actor_email=current_user.email,
        resource_type="file",
        resource_id=file_id,
        details={"filename": filename},
    )
    return {"message": "File and all encrypted versions deleted."}
