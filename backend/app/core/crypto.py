import base64
import hashlib
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import get_settings


def _get_master_kek() -> bytes:
    """Decode and validate the 256-bit Master Key Encryption Key (KEK)."""
    settings = get_settings()
    raw = base64.b64decode(settings.MASTER_ENCRYPTION_KEY)
    if len(raw) != 32:
        raise ValueError("MASTER_ENCRYPTION_KEY must decode to exactly 32 bytes (256 bits).")
    return raw


def encrypt_file_bytes(
    plaintext: bytes,
    associated_data: bytes = b"",
) -> tuple[bytes, str, str, str, str]:
    """
    Encrypt plaintext bytes using AES-256-GCM envelope encryption.

    Generates a unique per-file 256-bit Data Encryption Key (DEK), encrypts
    the file with AES-256-GCM, and wraps the DEK using the server Master KEK.

    Returns:
        (ciphertext, wrapped_dek_b64, file_nonce_b64, wrap_nonce_b64, sha256_hex)
    """
    kek = _get_master_kek()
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
) -> bytes:
    """
    Unwrap the per-file DEK with the Master KEK and decrypt/authenticate ciphertext.
    Raises cryptography.exceptions.InvalidTag if ciphertext or metadata was tampered with.
    """
    kek = _get_master_kek()
    wrapped_dek = base64.b64decode(wrapped_dek_b64)
    file_nonce = base64.b64decode(file_nonce_b64)
    wrap_nonce = base64.b64decode(wrap_nonce_b64)

    dek = AESGCM(kek).decrypt(wrap_nonce, wrapped_dek, associated_data)
    return AESGCM(dek).decrypt(file_nonce, ciphertext, associated_data)
