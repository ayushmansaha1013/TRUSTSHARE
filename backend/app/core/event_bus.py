from sqlalchemy.orm import Session

from app.models.models import EventBusLog


def publish_event(
    db: Session,
    event_type: str,
    source_service: str,
    payload: dict | None = None,
    status: str = "processed",
) -> EventBusLog:
    """
    Publish a domain event through the TrustShare Event Bus.

    Replaces heavy RabbitMQ/Kafka brokers in single-node deployments while
    preserving decoupled event logging and observability.
    """
    entry = EventBusLog(
        event_type=event_type,
        source_service=source_service,
        status=status,
        payload=payload,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return entry
