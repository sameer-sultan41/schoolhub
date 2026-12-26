"""Figures more than one report works out."""

from __future__ import annotations

import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from django.db.models import OuterRef, Subquery

from apps.inventory_assets.models import StockMovement

ONE_DECIMAL = Decimal("0.1")
_MICROSECONDS_PER_DAY = datetime.timedelta(days=1) // datetime.timedelta(microseconds=1)


def last_movement(field: str, *, item: str, at: Any) -> Subquery:
    """``field`` of an item's last movement at or before ``at``, in ADR-0048's order.

    ``item`` names the item's id on the outer row.
    """
    movements = StockMovement.objects.filter(stock_item=OuterRef(item), moved_at__lte=at)
    return Subquery(movements.order_by("-moved_at", "id").values(field)[:1])


def elapsed_days(duration: datetime.timedelta) -> Decimal:
    """Elapsed time in days of 24 hours, to one decimal."""
    microseconds = duration // datetime.timedelta(microseconds=1)
    return (Decimal(microseconds) / _MICROSECONDS_PER_DAY).quantize(
        ONE_DECIMAL, rounding=ROUND_HALF_UP
    )
