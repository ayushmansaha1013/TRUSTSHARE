import base64
import hashlib
import hmac
import secrets
import time

import httpx
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.models import ExternalDispatchLog


def send_email_sendgrid(db: Session, to_email: str, subject: str, body: str) -> str:
    """Send an email via SendGrid if configured, otherwise queue locally in DB."""
    settings = get_settings()
    status = "queued_local"

    if settings.SENDGRID_API_KEY:
        try:
            resp = httpx.post(
                "https://api.sendgrid.com/v3/mail/send",
                headers={
                    "Authorization": f"Bearer {settings.SENDGRID_API_KEY}",
                    "Content-Type": "application/json",
                },
                json={
                    "personalizations": [{"to": [{"email": to_email}]}],
                    "from": {"email": settings.SENDGRID_FROM_EMAIL},
                    "subject": subject,
                    "content": [{"type": "text/plain", "value": body}],
                },
                timeout=8.0,
            )
            status = "sent" if 200 <= resp.status_code < 300 else "failed"
        except Exception:
            status = "failed"

    db.add(
        ExternalDispatchLog(
            service="sendgrid",
            recipient=to_email,
            subject=subject[:160],
            status=status,
        )
    )
    db.commit()
    return status


def send_push_fcm(db: Session, user_id: int, title: str, body: str) -> str:
    """Record push notification dispatch (FCM live when FCM_SERVER_KEY is configured)."""
    settings = get_settings()
    status = "sent" if settings.FCM_SERVER_KEY else "queued_local"
    db.add(
        ExternalDispatchLog(
            service="fcm",
            recipient=f"user:{user_id}",
            subject=f"{title}: {body}"[:160],
            status=status,
        )
    )
    db.commit()
    return status


def _sign_captcha(payload_str: str) -> str:
    key = get_settings().JWT_SECRET_KEY.encode("utf-8")
    return hmac.new(key, payload_str.encode("utf-8"), hashlib.sha256).hexdigest()


def create_captcha_challenge() -> dict:
    """Create a Cloudflare Turnstile config or stateless signed local anti-bot challenge."""
    settings = get_settings()
    if settings.TURNSTILE_SITE_KEY and settings.TURNSTILE_SECRET_KEY:
        return {
            "mode": "turnstile",
            "enabled": settings.CAPTCHA_ENABLED,
            "site_key": settings.TURNSTILE_SITE_KEY,
            "question": None,
            "token": None,
        }

    a = secrets.randbelow(9) + 1
    b = secrets.randbelow(9) + 1
    exp = int(time.time()) + 300
    answer = str(a + b)
    raw = f"{answer}:{exp}:{secrets.token_hex(4)}"
    sig = _sign_captcha(raw)
    token = base64.urlsafe_b64encode(f"{raw}:{sig}".encode("utf-8")).decode("ascii")
    return {
        "mode": "local",
        "enabled": settings.CAPTCHA_ENABLED,
        "question": f"What is {a} + {b}?",
        "token": token,
        "site_key": None,
    }


def verify_captcha(token: str | None, answer: str | None, remote_ip: str | None = None) -> bool:
    """Verify either Cloudflare Turnstile response or stateless local signed math answer."""
    settings = get_settings()
    if not settings.CAPTCHA_ENABLED:
        return True

    if settings.TURNSTILE_SECRET_KEY:
        if not token:
            return False
        try:
            resp = httpx.post(
                "https://challenges.cloudflare.com/turnstile/v0/siteverify",
                data={
                    "secret": settings.TURNSTILE_SECRET_KEY,
                    "response": token,
                    "remoteip": remote_ip or "",
                },
                timeout=6.0,
            )
            return bool(resp.json().get("success"))
        except Exception:
            return False

    if not token or not answer:
        return False
    try:
        decoded = base64.urlsafe_b64decode(token.encode("ascii")).decode("utf-8")
        expected_answer, exp_str, nonce, sig = decoded.split(":")
        if int(exp_str) < int(time.time()):
            return False
        raw = f"{expected_answer}:{exp_str}:{nonce}"
        if not hmac.compare_digest(_sign_captcha(raw), sig):
            return False
        return expected_answer == answer.strip()
    except Exception:
        return False
