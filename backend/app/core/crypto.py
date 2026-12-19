import base64
import hashlib
import os

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.core.config import get_settings


def _get_master_kek() -> bytes:
    """Decode and validate the 256-bit Master Key Encryption Key (KEK)."""
    settings = get_settings()
    raw = base64.b64decode(settings.MASTER_ENCRYPTION_KEY)
    if len(raw) != 32:
        raise ValueError("MASTER_ENCRYPTION_KEY must decode to exactly 32 bytes (256 bits).")
    return raw


def derive_kek(key_version: str = "v1") -> bytes:
    """
    Return the 256-bit KEK for a given key version.

    Version "v1" uses the base MASTER_ENCRYPTION_KEY directly so existing blobs
    remain compatible; rotated versions ("v2", "v3", ...) derive isolated 256-bit
    keys via HKDF-SHA256.
    """
    base_kek = _get_master_kek()
    if key_version == "v1":
        return base_kek
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=b"trustshare-kek-rotation",
        info=key_version.encode("utf-8"),
    )
    return hkdf.derive(base_kek)


def kek_fingerprint(key_version: str = "v1") -> str:
    """Return a non-sensitive SHA-256 fingerprint for a KEK version."""
    return hashlib.sha256(derive_kek(key_version)).hexdigest()


def encrypt_file_bytes(
    plaintext: bytes,
    associated_data: bytes = b"",
    key_version: str = "v1",
) -> tuple[bytes, str, str, str, str]:
    """
    Encrypt plaintext bytes using AES-256-GCM envelope encryption.

    Generates a unique per-file 256-bit Data Encryption Key (DEK), encrypts
    the file with AES-256-GCM, and wraps the DEK using the specified Master KEK version.

    Returns:
        (ciphertext, wrapped_dek_b64, file_nonce_b64, wrap_nonce_b64, sha256_hex)
    """
    kek = derive_kek(key_version)
    dek = AESGCM.generate_key(bit_length=256)
    file_nonce = os.urandom(12)
    ciphertext = AESGCM(dek).encrypt(file_nonce, plaintext, associated_data)

    wrap_nonce = os.urandom(12)
    wrapped_dek = AESGCM(kek).encrypt(wrap_nonce, dek, associated_data)

    sha256_digest = hashlib.sha256(plaintext).hexdigest()
    return (
        ciphertext,
        base64.b64encode(wrapped_dek).decode("ascii"),
        base64.b64encode(file_nonce).decode("ascii"),
        base64.b64encode(wrap_nonce).decode("ascii"),
        sha256_digest,
    )


def decrypt_file_bytes(
    ciphertext: bytes,
    wrapped_dek_b64: str,
    file_nonce_b64: str,
    wrap_nonce_b64: str,
    associated_data: bytes = b"",
    key_version: str = "v1",
) -> bytes:
    """
    Unwrap the per-file DEK with the Master KEK version and decrypt/authenticate ciphertext.
    Raises cryptography.exceptions.InvalidTag if ciphertext or metadata was tampered with.
    """
    kek = derive_kek(key_version)
    wrapped_dek = base64.b64decode(wrapped_dek_b64)
    file_nonce = base64.b64decode(file_nonce_b64)
    wrap_nonce = base64.b64decode(wrap_nonce_b64)

    dek = AESGCM(kek).decrypt(wrap_nonce, wrapped_dek, associated_data)
    return AESGCM(dek).decrypt(file_nonce, ciphertext, associated_data)


def rewrap_dek(
    wrapped_dek_b64: str,
    wrap_nonce_b64: str,
    old_version: str,
    new_version: str,
    associated_data: bytes = b"",
) -> tuple[str, str]:
    """
    Unwrap a file's DEK using old_version KEK and re-wrap it under new_version KEK
    without touching the stored encrypted blob.
    """
    old_kek = derive_kek(old_version)
    new_kek = derive_kek(new_version)

    wrapped_dek = base64.b64decode(wrapped_dek_b64)
    old_wrap_nonce = base64.b64decode(wrap_nonce_b64)
    dek = AESGCM(old_kek).decrypt(old_wrap_nonce, wrapped_dek, associated_data)

    new_wrap_nonce = os.urandom(12)
    new_wrapped_dek = AESGCM(new_kek).encrypt(new_wrap_nonce, dek, associated_data)
    return (
        base64.b64encode(new_wrapped_dek).decode("ascii"),
        base64.b64encode(new_wrap_nonce).decode("ascii"),
    )
