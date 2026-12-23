"""AI-INV-03: the assets repaired often, or for much of what they cost."""

from __future__ import annotations

import calendar
import datetime
from decimal import Decimal
from typing import Any

from django.db.models import (
    BooleanField,
    Count,
    DecimalField,
    ExpressionWrapper,
    F,
    IntegerField,
    OuterRef,
    Q,
    QuerySet,
    Subquery,
    TextChoices,
    Value,
)
from django.db.models.functions import Coalesce, NullIf

from apps.inventory_assets.models import GONE_ASSET_STATUSES, Asset, MaintenanceType
from apps.inventory_assets.reports.filters import InventoryReportFilters
from apps.inventory_assets.reports.maintenance_cost import COST_TOTAL, completed_in_period
from core.money import ZERO

REPAIR_WINDOW_MONTHS = 12
MIN_REPAIRS = 3
MAX_COST_RATIO = Decimal("0.50")


class MaintenanceRule(TextChoices):
    REPAIR_COUNT = "repair_count", "Repaired often"
    REPAIR_COST = "repair_cost", "Repairs cost much of the purchase cost"


def with_repair_figures(
    assets: QuerySet[Asset], *, today: datetime.date, timezone: str
) -> QuerySet[Any]:
    """Those of ``assets`` that match a rule, with their figures, the most repaired first."""
    window = InventoryReportFilters(
        date_from=months_before(today, REPAIR_WINDOW_MONTHS) + datetime.timedelta(days=1),
        date_to=today,
        timezone=timezone,
    )
    repairs = completed_in_period(window).filter(
        asset=OuterRef("pk"), maintenance_type=MaintenanceType.REPAIR
    )
    return (
        assets.exclude(status__in=GONE_ASSET_STATUSES)
        .select_related("campus")
        .annotate(
            repair_count=Coalesce(_per_asset(repairs, Count("pk")), 0, output_field=IntegerField()),
            repair_cost=Coalesce(
                _per_asset(repairs, COST_TOTAL), Value(ZERO), output_field=_money()
            ),
        )
        .annotate(
            repaired_often=_is(Q(repair_count__gte=MIN_REPAIRS)),
            repairs_cost_much=_is(
                Q(purchase_cost__gt=0, repair_cost__gt=F("purchase_cost") * MAX_COST_RATIO)
            ),
            repair_cost_ratio=ExpressionWrapper(
                F("repair_cost") / NullIf(F("purchase_cost"), Value(ZERO)), output_field=_money()
            ),
        )
        .filter(Q(repaired_often=True) | Q(repairs_cost_much=True))
        .order_by("-repair_count", "-repair_cost", "id")
    )


def matched_rules(asset: Any) -> list[str]:
    """The rules an asset from `with_repair_figures` matched."""
    matches = (
        (MaintenanceRule.REPAIR_COUNT, asset.repaired_often),
        (MaintenanceRule.REPAIR_COST, asset.repairs_cost_much),
    )
    return [rule.value for rule, matched in matches if matched]


def months_before(day: datetime.date, months: int) -> datetime.date:
    """The same day ``months`` earlier, or the last of that month when it has no such day."""
    year, month = divmod(day.year * 12 + day.month - 1 - months, 12)
    last = calendar.monthrange(year, month + 1)[1]
    return datetime.date(year, month + 1, min(day.day, last))


def _per_asset(rows: QuerySet[Any], figure: Any) -> Subquery:
    # `order_by()` drops the default ordering, which would split the group.
    return Subquery(rows.order_by().values("asset").annotate(figure=figure).values("figure"))


def _is(condition: Q) -> ExpressionWrapper:
    return ExpressionWrapper(condition, output_field=BooleanField())


def _money() -> DecimalField:
    return DecimalField(max_digits=18, decimal_places=2)
