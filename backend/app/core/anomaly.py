import math
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.core.monitoring import ensure_utc
from app.models.models import AuditLog, SecurityAlert


def compute_anomaly_scores(db: Session, raise_alerts: bool = False) -> list[dict]:
    """
    Statistical behavioral anomaly detector over the last 24 hours of audit_logs.

    Computes a 0-100 risk score per active actor using:
    - Failed login ratio & volume
    - Denied share access attempts
    - Download volume z-score vs. cohort mean
    - Multi-IP hopping from the same account
    """
    cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
    recent_logs = (
        db.query(AuditLog)
        .order_by(AuditLog.created_at.desc())
        .limit(1000)
        .all()
    )
    window_logs = [l for l in recent_logs if ensure_utc(l.created_at) >= cutoff]
    if not window_logs:
        return []

    by_actor: dict[str, dict] = {}
    for row in window_logs:
        actor = (row.actor_email or "anonymous").lower()
        bucket = by_actor.setdefault(
            actor,
            {
                "actor_email": actor,
                "user_id": row.user_id,
                "events": 0,
                "failed_logins": 0,
                "downloads": 0,
                "denied_shares": 0,
                "ips": set(),
            },
        )
        bucket["events"] += 1
        if bucket["user_id"] is None and row.user_id is not None:
            bucket["user_id"] = row.user_id
        if row.ip_address:
            bucket["ips"].add(row.ip_address)
        if row.action in ("LOGIN_FAILED", "MFA_FAILED"):
            bucket["failed_logins"] += 1
        elif row.action in ("FILE_DOWNLOAD", "SHARE_ACCESSED"):
            bucket["downloads"] += 1
        elif row.action == "SHARE_DENIED":
            bucket["denied_shares"] += 1

    # Cohort stats for download z-score
    dl_counts = [b["downloads"] for b in by_actor.values()]
    mean_dl = sum(dl_counts) / len(dl_counts)
    variance_dl = sum((x - mean_dl) ** 2 for x in dl_counts) / len(dl_counts)
    std_dl = math.sqrt(variance_dl) if variance_dl > 0 else 1.0

    results = []
    for bucket in by_actor.values():
        score = 0
        factors: list[str] = []

        if bucket["failed_logins"] >= 3:
            add = min(45, bucket["failed_logins"] * 9)
            score += add
            factors.append(f"{bucket['failed_logins']} failed logins in 24h")
        elif bucket["failed_logins"] > 0:
            score += bucket["failed_logins"] * 5

        if bucket["denied_shares"] >= 2:
            add = min(35, bucket["denied_shares"] * 8)
            score += add
            factors.append(f"{bucket['denied_shares']} denied share attempts")

        z_dl = (bucket["downloads"] - mean_dl) / std_dl
        if bucket["downloads"] >= 5 and z_dl >= 1.5:
            score += 25
            factors.append(f"High download burst (z={z_dl:.1f})")

        if len(bucket["ips"]) >= 3:
            score += 20
            factors.append(f"Accessed from {len(bucket['ips'])} distinct IPs")

        if bucket["events"] >= 10 and (bucket["failed_logins"] + bucket["denied_shares"]) / bucket["events"] > 0.4:
            score += 15
            factors.append("Elevated error/denial ratio (>40%)")

        score = min(100, score)
        if score >= 75:
            level = "critical"
        elif score >= 50:
            level = "high"
        elif score >= 25:
            level = "medium"
        else:
            level = "low"

        if not factors:
            factors.append("Normal behavioral baseline")

        if raise_alerts and score >= 70 and bucket["actor_email"] != "anonymous":
            existing = (
                db.query(SecurityAlert)
                .filter(
                    SecurityAlert.alert_type == "ML_ANOMALY_DETECTED",
                    SecurityAlert.actor_email == bucket["actor_email"],
                    SecurityAlert.is_resolved == False,  # noqa: E712
                )
                .first()
            )
            if not existing:
                db.add(
                    SecurityAlert(
                        user_id=bucket["user_id"],
                        alert_type="ML_ANOMALY_DETECTED",
                        severity="high" if score < 85 else "critical",
                        ip_address=next(iter(bucket["ips"]), None),
                        actor_email=bucket["actor_email"],
                        description=f"Anomaly detector flagged risk score {score}/100: {', '.join(factors)}.",
                    )
                )
                db.commit()

        results.append(
            {
                "actor_email": bucket["actor_email"],
                "user_id": bucket["user_id"],
                "risk_score": score,
                "risk_level": level,
                "factors": factors,
                "events_24h": bucket["events"],
                "failed_logins_24h": bucket["failed_logins"],
                "downloads_24h": bucket["downloads"],
                "denied_shares_24h": bucket["denied_shares"],
            }
        )

    results.sort(key=lambda r: r["risk_score"], reverse=True)
    return results
