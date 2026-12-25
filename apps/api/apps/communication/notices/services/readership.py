"""How many published notices reached each account, and how many it has read."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Collection
from typing import TYPE_CHECKING, Any, NamedTuple
from zoneinfo import ZoneInfo

from django.db.models import Count, Q

from apps.communication.notifications import NOTICE_PUBLISHED
from core.notifications.models import Notification

if TYPE_CHECKING:
    from django.db.models import QuerySet


class NoticeCounts(NamedTuple):
    sent: int
    read: int


def notice_counts_by_user(
    user_ids: Collection[uuid.UUID] | QuerySet[Any],
    *,
    start_date: datetime.date,
    end_date: datetime.date,
    tz: ZoneInfo,
) -> dict[uuid.UUID, NoticeCounts]:
    """The notices published from ``start_date`` to ``end_date``, days in ``tz``, in one query.

    An account that got none is absent. Read from the row each recipient gets at publish, where
    an acknowledgement counts as reading: `acknowledge_notice` leaves `read_at` empty.
    """
    is_read = Q(read_at__isnull=False) | Q(acknowledged_at__isnull=False)
    rows = (
        Notification.objects.alive()
        .filter(
            event_key=NOTICE_PUBLISHED,
            user_id__in=user_ids,
            created_at__gte=datetime.datetime.combine(start_date, datetime.time.min, tzinfo=tz),
            created_at__lte=datetime.datetime.combine(end_date, datetime.time.max, tzinfo=tz),
        )
        .order_by()
        .values("user_id")
        .annotate(sent=Count("pk"), read=Count("pk", filter=is_read))
    )
    return {row["user_id"]: NoticeCounts(row["sent"], row["read"]) for row in rows}
