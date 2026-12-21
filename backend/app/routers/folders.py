from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.db.database import get_db
from app.models.models import FileRecord, Folder, User
from app.schemas.schemas import FolderCreate, FolderOut, FolderUpdate

router = APIRouter(prefix="/api/folders", tags=["Module 2: Folder Management"])


@router.get("", response_model=list[FolderOut])
def list_folders(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return (
        db.query(Folder)
        .filter(Folder.owner_id == current_user.id)
        .order_by(Folder.name.asc())
        .all()
    )


@router.post("", response_model=FolderOut, status_code=status.HTTP_201_CREATED)
def create_folder(
    payload: FolderCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == "guest":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="External / Guest accounts are read-only and cannot create folders.",
        )
    if payload.parent_id is not None:
        parent = (
            db.query(Folder)
            .filter(Folder.id == payload.parent_id, Folder.owner_id == current_user.id)
            .first()
        )
        if not parent:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parent folder not found.")

    folder = Folder(
        owner_id=current_user.id,
        parent_id=payload.parent_id,
        name=payload.name.strip(),
    )
    db.add(folder)
    db.commit()
    db.refresh(folder)
    return folder


@router.patch("/{folder_id}", response_model=FolderOut)
def update_folder(
    folder_id: int,
    payload: FolderUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == "guest":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="External / Guest accounts are read-only.",
        )
    folder = (
        db.query(Folder)
        .filter(Folder.id == folder_id, Folder.owner_id == current_user.id)
        .first()
    )
    if not folder:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")

    if payload.name is not None:
        folder.name = payload.name.strip()
    if payload.parent_id is not None:
        if payload.parent_id == folder.id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Folder cannot be its own parent.")
        parent = (
            db.query(Folder)
            .filter(Folder.id == payload.parent_id, Folder.owner_id == current_user.id)
            .first()
        )
        if not parent:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parent folder not found.")
        folder.parent_id = payload.parent_id

    db.commit()
    db.refresh(folder)
    return folder


@router.delete("/{folder_id}")
def delete_folder(
    folder_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == "guest":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="External / Guest accounts are read-only.",
        )
    folder = (
        db.query(Folder)
        .filter(Folder.id == folder_id, Folder.owner_id == current_user.id)
        .first()
    )
    if not folder:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")

    # Move files and subfolders to root before deleting folder
    db.query(FileRecord).filter(FileRecord.folder_id == folder.id).update({"folder_id": None})
    db.query(Folder).filter(Folder.parent_id == folder.id).update({"parent_id": None})
    db.delete(folder)
    db.commit()
    return {"message": "Folder deleted. Contained files moved to root."}
