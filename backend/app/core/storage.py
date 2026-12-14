from abc import ABC, abstractmethod
from pathlib import Path

import httpx

from app.core.config import get_settings


class StorageBackend(ABC):
    """Abstract object storage interface for encrypted file blobs."""

    @abstractmethod
    def save(self, key: str, data: bytes) -> None:
        ...

    @abstractmethod
    def load(self, key: str) -> bytes:
        ...

    @abstractmethod
    def delete(self, key: str) -> None:
        ...


class LocalEncryptedStorage(StorageBackend):
    """Stores encrypted ciphertext blobs on local disk."""

    def __init__(self, base_dir: str) -> None:
        self.base_path = Path(base_dir).resolve()
        self.base_path.mkdir(parents=True, exist_ok=True)

    def _resolve_key(self, key: str) -> Path:
        safe_name = Path(key).name
        if not safe_name or safe_name != key:
            raise ValueError("Invalid storage key.")
        target = (self.base_path / safe_name).resolve()
        if target.parent != self.base_path:
            raise ValueError("Storage path traversal rejected.")
        return target

    def save(self, key: str, data: bytes) -> None:
        self._resolve_key(key).write_bytes(data)

    def load(self, key: str) -> bytes:
        path = self._resolve_key(key)
        if not path.exists():
            raise FileNotFoundError(f"Encrypted blob '{key}' not found.")
        return path.read_bytes()

    def delete(self, key: str) -> None:
        path = self._resolve_key(key)
        if path.exists():
            path.unlink()


class SupabaseStorageBackend(StorageBackend):
    """Stores encrypted ciphertext blobs in a private Supabase Storage bucket."""

    def __init__(self, url: str, service_key: str, bucket: str) -> None:
        self.base_url = url.rstrip("/")
        self.service_key = service_key
        self.bucket = bucket
        if not self.base_url or not self.service_key:
            raise ValueError("SUPABASE_URL and SUPABASE_SERVICE_KEY are required for supabase storage.")

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.service_key}",
            "apikey": self.service_key,
        }

    def save(self, key: str, data: bytes) -> None:
        endpoint = f"{self.base_url}/storage/v1/object/{self.bucket}/{key}"
        headers = {**self._headers(), "Content-Type": "application/octet-stream", "x-upsert": "true"}
        resp = httpx.post(endpoint, headers=headers, content=data, timeout=60.0)
        resp.raise_for_status()

    def load(self, key: str) -> bytes:
        endpoint = f"{self.base_url}/storage/v1/object/{self.bucket}/{key}"
        resp = httpx.get(endpoint, headers=self._headers(), timeout=60.0)
        if resp.status_code == 404:
            raise FileNotFoundError(f"Encrypted blob '{key}' not found in Supabase.")
        resp.raise_for_status()
        return resp.content

    def delete(self, key: str) -> None:
        endpoint = f"{self.base_url}/storage/v1/object/{self.bucket}"
        resp = httpx.request("DELETE", endpoint, headers=self._headers(), json={"prefixes": [key]}, timeout=30.0)
        if resp.status_code not in (200, 204, 404):
            resp.raise_for_status()


def get_storage_backend() -> StorageBackend:
    settings = get_settings()
    if settings.STORAGE_BACKEND.lower() == "supabase":
        return SupabaseStorageBackend(
            url=settings.SUPABASE_URL,
            service_key=settings.SUPABASE_SERVICE_KEY,
            bucket=settings.SUPABASE_BUCKET,
        )
    return LocalEncryptedStorage(settings.LOCAL_STORAGE_DIR)
