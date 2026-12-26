"""The daily digests: warranties ending, overdue returns, maintenance due (§12).

A row keeps the date its notice was sent for, so each date is told once and a changed date is
told again. The rows are stamped in the transaction that sends the notice.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from collections import defaultdict
from collections.abc import Callable, Iterable, Sequence

from django.db.models import Exists, F, Model, OuterRef, Q, QuerySet, Subquery

from apps.inventory_assets import notifications
from apps.inventory_assets.assets.services import lock_assets
from apps.inventory_assets.models import (
    GONE_ASSET_STATUSES,
    OPEN_MAINTENANCE_STATUSES,
    Asset,
    AssetAssignment,
    AssetMaintenance,
    AssignmentStatus,
    MaintenanceStatus,
)
from apps.inventory_assets.views import FEATURE
from core.notifications.services import Recipient, notify
from core.rbac.models import User
from core.rbac.permissions import holders_reaching_campus
from core.tenancy.context import tenant_atomic
from core.tenancy.features import is_feature_enabled
from core.tenancy.models import Tenant

logger = logging.getLogger(__name__)

WARRANTY_NOTICE_DAYS = 30
MAX_LISTED_TAGS = 10


def send_daily_notices(tenant_id: uuid.UUID) -> int:
    """Send the school's due digests; how many rows they covered.

    A failed notice does not stop the others. It is raised at the end, so that the sweep counts
    the school as failed; call this outside a transaction, or that undoes the notices sent.
    """
    with tenant_atomic(tenant_id):
        if not is_feature_enabled(FEATURE, tenant_id=tenant_id):
            return 0
        today = Tenant.objects.get(pk=tenant_id).local_date()
    covered = 0
    failed: list[str] = []
    for name, send in (
        ("warranty", _warranties_ending),
        ("overdue return", _returns_overdue),
        ("maintenance due", _maintenance_due),
    ):
        try:
            with tenant_atomic(tenant_id):
                covered += send(tenant_id, today)
        except Exception:
            logger.exception("%s notice failed for tenant %s", name, tenant_id)
            failed.append(name)
    if failed:
        raise RuntimeError(f"Notices not sent: {', '.join(failed)}")
    return covered


def _warranties_ending(tenant_id: uuid.UUID, today: datetime.date) -> int:
    last_day = today + datetime.timedelta(days=WARRANTY_NOTICE_DAYS)
    due = lock_assets(
        Asset.objects.alive()
        .filter(
            _not_told("warranty_notified_for", "warranty_expiry"),
            warranty_expiry__range=(today, last_day),
        )
        .exclude(status__in=GONE_ASSET_STATUSES)
    )
    told: list[Asset] = []
    for campus_id, assets in _grouped(due, by=lambda asset: asset.campus_id).items():
        keepers = holders_reaching_campus(
            "inventory.asset.view", tenant_id=tenant_id, campus_id=campus_id
        )
        if _send(notifications.WARRANTY_EXPIRY, assets, to=keepers, tenant_id=tenant_id):
            told += assets
    return _stamp(
        Asset.objects.filter(pk__in=_ids(told)), "warranty_notified_for", "warranty_expiry"
    )


def _returns_overdue(tenant_id: uuid.UUID, today: datetime.date) -> int:
    overdue = AssetAssignment.objects.alive().filter(
        _not_told("overdue_notified_for", "due_back_on"),
        status=AssignmentStatus.ACTIVE,
        due_back_on__lt=today,
    )
    due = _lock_with_assets(overdue.select_related("asset", "staff"))
    told: set[uuid.UUID] = set()

    held: dict[uuid.UUID, list[AssetAssignment]] = defaultdict(list)
    for row in due:
        if row.staff and row.staff.user_id:
            held[row.staff.user_id].append(row)
    holders = User.objects.filter(
        pk__in=held, tenant_id=tenant_id, is_active=True, deleted_at__isnull=True
    )
    for user_id in holders.values_list("pk", flat=True):
        assets = [row.asset for row in held[user_id]]
        _send(notifications.OVERDUE_RETURN, assets, to=[user_id], tenant_id=tenant_id)
        told.update(_ids(held[user_id]))

    for campus_id, rows in _grouped(due, by=lambda row: row.asset.campus_id).items():
        keepers = holders_reaching_campus(
            "inventory.asset.assign", tenant_id=tenant_id, campus_id=campus_id
        )
        assets = [row.asset for row in rows]
        if _send(notifications.OVERDUE_RETURN, assets, to=keepers, tenant_id=tenant_id):
            told.update(_ids(rows))

    return _stamp(
        AssetAssignment.objects.filter(pk__in=told), "overdue_notified_for", "due_back_on"
    )


def _maintenance_due(tenant_id: uuid.UUID, today: datetime.date) -> int:
    of_asset = AssetMaintenance.objects.alive().filter(asset_id=OuterRef("asset_id"))
    # By type: a repair, which rarely names a next date, does not replace a service.
    latest = of_asset.filter(
        maintenance_type=OuterRef("maintenance_type"), status=MaintenanceStatus.COMPLETED
    ).order_by("-performed_on", "-finished_at", "-id")
    due = _lock_with_assets(
        AssetMaintenance.objects.alive()
        .filter(
            _not_told("due_notified_for", "next_due_on"),
            ~Exists(of_asset.filter(status__in=OPEN_MAINTENANCE_STATUSES)),
            pk=Subquery(latest.values("pk")[:1]),
            next_due_on__lte=today,
            asset__deleted_at__isnull=True,
        )
        .exclude(asset__status__in=GONE_ASSET_STATUSES)
        .select_related("asset")
    )
    told: list[AssetMaintenance] = []
    for campus_id, rows in _grouped(due, by=lambda row: row.asset.campus_id).items():
        keepers = holders_reaching_campus(
            "inventory.maintenance.update", tenant_id=tenant_id, campus_id=campus_id
        )
        # An asset can be due for two types at once; the digest counts it once.
        assets = list({row.asset_id: row.asset for row in rows}.values())
        if _send(notifications.MAINTENANCE_DUE, assets, to=keepers, tenant_id=tenant_id):
            told += rows
    return _stamp(
        AssetMaintenance.objects.filter(pk__in=_ids(told)), "due_notified_for", "next_due_on"
    )


def _not_told(notified_for: str, date: str) -> Q:
    """No notice was sent for the row's present date."""
    return Q(**{f"{notified_for}__isnull": True}) | ~Q(**{notified_for: F(date)})


def _stamp[M: Model](rows: QuerySet[M], notified_for: str, date: str) -> int:
    return rows.update(**{notified_for: F(date)})


def _lock_with_assets[M: (AssetAssignment, AssetMaintenance)](due: QuerySet[M]) -> list[M]:
    """``due`` with its assets locked first, then read again: a change may have come between."""
    assets = lock_assets(Asset.objects.filter(pk__in=due.values("asset_id")))
    return list(
        due.filter(asset_id__in=_ids(assets))
        .order_by("asset_id", "id")
        .select_for_update(of=("self",), no_key=True)
    )


def _grouped[M: Model](
    rows: Iterable[M], *, by: Callable[[M], uuid.UUID]
) -> dict[uuid.UUID, list[M]]:
    groups: dict[uuid.UUID, list[M]] = defaultdict(list)
    for row in rows:
        groups[by(row)].append(row)
    return groups


def _ids(rows: Iterable[Model]) -> list[uuid.UUID]:
    return [row.pk for row in rows]


def _send(
    event_key: str, assets: Sequence[Asset], *, to: Sequence[uuid.UUID], tenant_id: uuid.UUID
) -> bool:
    """One digest of ``assets`` to each user; False when there is nobody to tell."""
    if not to:
        return False
    tags = sorted(asset.asset_tag for asset in assets)
    listed = ", ".join(tags[:MAX_LISTED_TAGS])
    if len(tags) > MAX_LISTED_TAGS:
        listed += f" and {len(tags) - MAX_LISTED_TAGS} more"
    notify(
        event_key,
        tenant_id=tenant_id,
        recipients=[Recipient(user_id=user_id) for user_id in to],
        context={"asset.count": len(tags), "asset.tags": listed},
    )
    return True
