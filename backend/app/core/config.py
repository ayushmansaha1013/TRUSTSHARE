from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    APP_NAME: str = "TrustShare API"
    DATABASE_URL: str = "sqlite:///./trustshare.db"
    DB_SSL: bool = False

    JWT_SECRET_KEY: str = "dev-jwt-secret-key-trustshare-change-in-prod-9f4e2a"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    MASTER_ENCRYPTION_KEY: str = "c2VjdXJlLXRydXN0c2hhcmUtMzItYnl0ZS1rZXktMDE="
    KEY_VERSION: str = "v1"

    STORAGE_BACKEND: str = "local"
    LOCAL_STORAGE_DIR: str = "./encrypted_storage"
    SUPABASE_URL: str = ""
    SUPABASE_SERVICE_KEY: str = ""
    SUPABASE_BUCKET: str = "trustshare-encrypted"

    MAX_UPLOAD_SIZE_BYTES: int = 25 * 1024 * 1024  # 25 MB
    FRONTEND_URL: str = "http://localhost:3000"
    CORS_ORIGINS: str = ""

    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://localhost:8000/api/auth/oauth/google/callback"

    # Gateway rate limiting (requests per minute per IP)
    RATE_LIMIT_PER_MINUTE: int = 240

    # External Services (optional real keys; falls back to local queue/simulation)
    SENDGRID_API_KEY: str = ""
    SENDGRID_FROM_EMAIL: str = "noreply@trustshare.local"
    FCM_SERVER_KEY: str = ""
    TURNSTILE_SECRET_KEY: str = ""
    TURNSTILE_SITE_KEY: str = ""
    CAPTCHA_ENABLED: bool = False

    # Demo accounts seeding (4 role-based accounts for instant portal login)
    SEED_DEMO_USERS: bool = True
    # Optional secret required to register as "admin"; set in production env to lock down admin signup
    ADMIN_SETUP_CODE: str = ""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")


@lru_cache
def get_settings() -> Settings:
    return Settings()
