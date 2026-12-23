"""What maintenance cost per asset, and how long it kept the asset out of service."""

from __future__ import annotations

import datetime
import uuid
from collections import defaultdict
from collections.abc import Iterable
from typing import Any

from django.db.models import Case, Count, Exists, F, OuterRef, Q, QuerySet, Sum, Value, When
from django.db.models.functions import Coalesce
from django.utils import timezone

from apps.inventory_assets.models import Asset, AssetMaintenance, MaintenanceStatus
from apps.inventory_assets.reports.filters import InventoryReportFilters
from apps.inventory_assets.reports.measures import elapsed_days
from core.money import ZERO
from core.rbac.permissions import AnyOf, RbacUser, scope_queryset

Span = tuple[datetime.datetime, datetime.datetime]

# Net of tax, which the report shows in its own column.
COST_TOTAL = Sum("cost", default=ZERO)


def build(
    *,
    filters: InventoryReportFilters,
    user: RbacUser,
    permission: str | AnyOf,
    limit: int | None = None,
) -> list[dict[str, Any]]:
    now = timezone.now()
    start = filters.period_start
    end = min(filters.period_end or now, now)
    completed = completed_in_period(filters)
    outages = _outages(start=start, end=end, now=now)
    of_asset = Q(asset=OuterRef("pk"))
    assets = list(
        scope_queryset(Asset.objects.alive(), user, permission=permission)
        .filter(filters.on_campus("campus_id"))
        .filter(Exists(completed.filter(of_asset)) | Exists(outages.filter(of_asset)))
        .select_related("asset_category", "campus")
        .order_by("asset_tag", "id")[:limit]
    )
    asset_ids = [asset.pk for asset in assets]
    done = {
        group["asset_id"]: group
        for group in completed.filter(asset__in=asset_ids)
        .order_by()
        .values("asset_id")
        .annotate(
            work_count=Count("pk"),
            cost_total=COST_TOTAL,
            tax_total=Sum("tax_amount", default=ZERO),
        )
    }
    spans: dict[uuid.UUID, list[Span]] = defaultdict(list)
    for asset_id, out_from, out_until in outages.filter(asset__in=asset_ids).values_list(
        "asset_id", "out_from", "out_until"
    ):
        spans[asset_id].append((max(out_from, start) if start else out_from, min(out_until, end)))
    nothing: dict[str, Any] = {"work_count": 0, "cost_total": ZERO, "tax_total": ZERO}
    return [
        {
            "asset_tag": asset.asset_tag,
            "name": asset.name,
            "category": asset.asset_category.name if asset.asset_category else "",
            "campus": asset.campus.name,
            "completed_work": done.get(asset.pk, nothing)["work_count"],
            "cost": done.get(asset.pk, nothing)["cost_total"],
            "tax": done.get(asset.pk, nothing)["tax_total"],
            "days_out_of_service": elapsed_days(time_covered(spans[asset.pk])),
        }
        for asset in assets
    ]


def completed_in_period(filters: InventoryReportFilters) -> QuerySet[Any]:
    """The maintenance that was completed in the period of ``filters``."""
    return AssetMaintenance.objects.alive().filter(
        filters.in_period("finished_at"), status=MaintenanceStatus.COMPLETED
    )


def time_covered(spans: Iterable[Span]) -> datetime.timedelta:
    """The time in at least one of ``spans``: overlapping repairs count once."""
    total = datetime.timedelta()
    covered_until: datetime.datetime | None = None
    for start, end in sorted(spans):
        begin = start if covered_until is None else max(start, covered_until)
        if end > begin:
            total += end - begin
            covered_until = end
    return total


def _outages(
    *, start: datetime.datetime | None, end: datetime.datetime, now: datetime.datetime
) -> QuerySet[Any]:
    """Maintenance that kept its asset out of service between ``start`` and ``end``.

    A canceled record is left out: it stores no end, so its time is not known.
    """
    records: QuerySet[Any] = (
        AssetMaintenance.objects.alive()
        .exclude(status=MaintenanceStatus.CANCELED)
        .annotate(
            # A fault staff report takes the asset out of use before the repair starts.
            out_from=Case(
                When(reported_by__isnull=False, then=F("created_at")), default=F("started_at")
            ),
            out_until=Coalesce(F("finished_at"), Value(now)),
        )
        .filter(out_from__lt=end)
    )
    return records.filter(out_until__gt=start) if start else records
