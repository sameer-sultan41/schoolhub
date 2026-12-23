"""AI-INV-01: when each stock item runs out at its past use, and how much to order."""

from __future__ import annotations

import datetime
from typing import Any

from django.db.models import (
    BooleanField,
    Case,
    DateField,
    DecimalField,
    DurationField,
    ExpressionWrapper,
    F,
    Min,
    OuterRef,
    Q,
    QuerySet,
    Subquery,
    Sum,
    Value,
    When,
)
from django.db.models.functions import (
    Ceil,
    Coalesce,
    ExtractDay,
    Greatest,
    Least,
    NullIf,
    TruncDate,
)

from apps.inventory_assets.models import (
    OPEN_STATUSES,
    PurchaseOrderItem,
    StockItem,
    StockItemStatus,
    StockMovement,
)
from apps.inventory_assets.reports.consumption import CONSUMPTION_TYPES, NET_QUANTITY
from apps.inventory_assets.reports.filters import InventoryReportFilters
from core.money import ZERO

USE_WINDOW_DAYS = 90
MIN_HISTORY_DAYS = 30
SUPPLY_DAYS = 30


def with_reorder_figures(
    items: QuerySet[StockItem], *, today: datetime.date, timezone: str
) -> QuerySet[Any]:
    """The active ``items`` with the figures behind their suggestion, soonest empty first."""
    window = InventoryReportFilters(
        date_from=today - datetime.timedelta(days=USE_WINDOW_DAYS - 1),
        date_to=today,
        timezone=timezone,
    )
    movements = StockMovement.objects.filter(stock_item=OuterRef("pk"))
    used = movements.filter(window.in_period("moved_at"), movement_type__in=CONSUMPTION_TYPES)
    open_lines = PurchaseOrderItem.objects.filter(
        stock_item=OuterRef("pk"), purchase_order__status__in=OPEN_STATUSES
    )
    known = Q(insufficient_history=False)
    return (
        items.filter(status=StockItemStatus.ACTIVE)
        .select_related("campus")
        # A subquery each: joining movements and order lines would multiply the sums.
        .annotate(
            first_moved_at=_per_item(movements, Min("moved_at")),
            net_use=Greatest(
                Coalesce(_per_item(used, NET_QUANTITY), _zero()), _zero(), output_field=_quantity()
            ),
            on_order=Coalesce(
                _per_item(open_lines, Sum(F("quantity") - F("received_quantity"))),
                _zero(),
                output_field=_quantity(),
            ),
        )
        .annotate(
            history_days=Least(
                # 0 for an item that never moved: LEAST skips a null.
                Coalesce(_days_since("first_moved_at", today, window), 0),
                USE_WINDOW_DAYS,
            )
        )
        .annotate(
            insufficient_history=ExpressionWrapper(
                Q(history_days__lt=MIN_HISTORY_DAYS), output_field=BooleanField()
            )
        )
        # Each multiplies before it divides, so a whole result stays exact.
        .annotate(
            average_daily_use=_when(known, F("net_use") / F("history_days")),
            days_until_empty=_when(
                known, F("current_quantity") * F("history_days") / NullIf(F("net_use"), _zero())
            ),
            suggested_quantity=_when(
                known,
                Ceil(
                    Greatest(
                        F("net_use") * SUPPLY_DAYS / F("history_days")
                        + F("reorder_level")
                        - F("current_quantity")
                        - F("on_order"),
                        _zero(),
                        output_field=_quantity(),
                    )
                ),
            ),
        )
        .order_by("insufficient_history", F("days_until_empty").asc(nulls_last=True), "name", "id")
    )


def _per_item(rows: QuerySet[Any], figure: Any) -> Subquery:
    # `order_by()` drops the default ordering, which would split the group.
    return Subquery(rows.order_by().values("stock_item").annotate(figure=figure).values("figure"))


def _days_since(field: str, today: datetime.date, window: InventoryReportFilters) -> ExtractDay:
    """The school's own days from ``field`` to ``today``."""
    first_day = TruncDate(field, tzinfo=window.zone)
    elapsed = Value(today, output_field=DateField()) - first_day
    return ExtractDay(ExpressionWrapper(elapsed, output_field=DurationField()))


def _when(condition: Q, value: Any) -> Case:
    return Case(When(condition, then=value), output_field=_quantity())


def _quantity() -> DecimalField:
    return DecimalField(max_digits=18, decimal_places=2)


def _zero() -> Value:
    return Value(ZERO, output_field=_quantity())
