"""The published notices that reached one user."""

from __future__ import annotations

from django.db.models import OuterRef, QuerySet, Subquery

from apps.communication.models import Notice, NoticeStatus
from core.notifications.models import Notification


def received_notices(user) -> QuerySet[Notice]:
    """Whatever scope the user's role carries, each with their own `acknowledged_at`."""
    own_ack = (
        Notification.objects.alive()
        .filter(
            tenant_id=user.tenant_id,
            user_id=user.pk,
            source_type="notice",
            source_id=OuterRef("pk"),
            acknowledged_at__isnull=False,
        )
        .order_by("acknowledged_at")
        .values("acknowledged_at")[:1]
    )
    published = Notice.objects.alive().filter(
        tenant_id=user.tenant_id, status=NoticeStatus.PUBLISHED
    )
    return Notice.filter_owned_by_user(published, user).annotate(acknowledged_at=Subquery(own_ack))
