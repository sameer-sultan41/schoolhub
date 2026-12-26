"""The transport settings: `tenant_settings.transport` (transport.md §20).

Stored values are read defensively: a malformed key falls back to its default.
"""

from __future__ import annotations

import datetime
import uuid
from dataclasses import dataclass

from django.db import models
from rest_framework.exceptions import PermissionDenied

from apps.fees_finance.models import FeeHeadCategory
from apps.fees_finance.services import (
    FeeHeadOption,
    expense_category_options,
    fee_heads_in_category,
)
from apps.school_organization.tenant_settings import lock_settings_row
from core.api.exceptions import DomainRuleViolation
from core.tenancy.dates import local_date_for
from core.tenancy.models import TenantSettings

PART_MONTH_KEY = "part_month"
APPROVAL_KEY = "require_approval"
FEE_HEAD_KEY = "fee_head_id"
EXPENSE_CATEGORY_KEY = "default_expense_category_id"
BILLING_START_KEY = "billing_starts_on"

APPROVAL_NEEDS_SCHOOL_KEY = (
    "Changing assignment approval needs the school settings permission (school.settings.update)."
)
NOT_A_TRANSPORT_HEAD = "Choose an active fee head in the transport category."
NOT_AN_EXPENSE_CATEGORY = "Choose an active expense category."
START_NEEDED = "Choose the first month to bill. To stop billing, clear the fee head."


class PartMonth(models.TextChoices):
    """What a month costs a student who rides for only part of it."""

    DAILY = "daily", "By days ridden"
    FULL_MONTH = "full_month", "The full month"


@dataclass(frozen=True)
class TransportSettings:
    part_month: PartMonth = PartMonth.DAILY
    require_approval: bool = False
    fee_head_id: uuid.UUID | None = None
    default_expense_category_id: uuid.UUID | None = None
    # The first of a month. None with a fee head: chosen before this setting existed.
    billing_starts_on: datetime.date | None = None


def _uuid_or_none(value: object) -> uuid.UUID | None:
    if not isinstance(value, str):
        return None
    try:
        return uuid.UUID(value)
    except ValueError:
        return None


def _month_or_none(value: object) -> datetime.date | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.date.fromisoformat(value).replace(day=1)
    except ValueError:
        return None


def transport_settings_from(stored: object) -> TransportSettings:
    """The effective settings of a `transport` JSON value, defaults applied."""
    values = stored if isinstance(stored, dict) else {}
    part_month = values.get(PART_MONTH_KEY)
    return TransportSettings(
        part_month=(
            PartMonth(part_month)
            if isinstance(part_month, str) and part_month in PartMonth.values
            else PartMonth.DAILY
        ),
        require_approval=values.get(APPROVAL_KEY) is True,
        fee_head_id=_uuid_or_none(values.get(FEE_HEAD_KEY)),
        default_expense_category_id=_uuid_or_none(values.get(EXPENSE_CATEGORY_KEY)),
        billing_starts_on=_month_or_none(values.get(BILLING_START_KEY)),
    )


def transport_settings() -> TransportSettings:
    """The bound tenant's effective transport settings. One query."""
    row = TenantSettings.objects.first()
    return transport_settings_from(row.transport if row is not None else {})


def settings_state(config: TransportSettings) -> dict:
    """The settings as the API returns them and the audit log records them."""
    category_id = config.default_expense_category_id
    return {
        PART_MONTH_KEY: config.part_month.value,
        APPROVAL_KEY: config.require_approval,
        FEE_HEAD_KEY: str(config.fee_head_id) if config.fee_head_id else None,
        EXPENSE_CATEGORY_KEY: str(category_id) if category_id else None,
        BILLING_START_KEY: (
            config.billing_starts_on.isoformat() if config.billing_starts_on else None
        ),
    }


def transport_fee_heads() -> list[FeeHeadOption]:
    return fee_heads_in_category(FeeHeadCategory.TRANSPORT)


def billing_fee_head_id(config: TransportSettings) -> uuid.UUID | None:
    """The head riders are billed under: None once finance has switched it off or deleted it."""
    billable = {head.id for head in transport_fee_heads()}
    return config.fee_head_id if config.fee_head_id in billable else None


def _billing_start(
    before: TransportSettings, changes: dict, *, tenant_id: uuid.UUID
) -> datetime.date | None:
    """The month asked for, else the stored one, else this month when a head is first set."""
    if BILLING_START_KEY in changes:
        asked: datetime.date | None = changes[BILLING_START_KEY]
        if asked is not None:
            return asked.replace(day=1)
        if before.billing_starts_on is not None:
            raise DomainRuleViolation({BILLING_START_KEY: START_NEEDED})
    first_head = before.fee_head_id is None and changes.get(FEE_HEAD_KEY) is not None
    if before.billing_starts_on is None and first_head:
        return local_date_for(tenant_id).replace(day=1)
    return before.billing_starts_on


def update_transport_settings(
    *,
    tenant_id: uuid.UUID,
    changes: dict,
    actor_id: uuid.UUID,
    may_change_approval: bool,
) -> tuple[TenantSettings, TransportSettings, TransportSettings]:
    """Merge validated ``changes`` under the settings row lock; returns (row, before, after).

    The approval switch is a check on the transport manager, so changing it needs
    ``may_change_approval``. Both rules compare with the locked row, so sending back an
    unchanged value always passes. The caller holds the transaction.
    """
    locked = lock_settings_row(tenant_id=tenant_id, actor_id=actor_id)
    before = transport_settings_from(locked.transport)
    after = TransportSettings(
        part_month=PartMonth(changes.get(PART_MONTH_KEY, before.part_month)),
        require_approval=changes.get(APPROVAL_KEY, before.require_approval),
        fee_head_id=changes.get(FEE_HEAD_KEY, before.fee_head_id),
        default_expense_category_id=changes.get(
            EXPENSE_CATEGORY_KEY, before.default_expense_category_id
        ),
        billing_starts_on=_billing_start(before, changes, tenant_id=tenant_id),
    )

    if after.require_approval != before.require_approval and not may_change_approval:
        raise PermissionDenied(APPROVAL_NEEDS_SCHOOL_KEY)
    if (
        after.fee_head_id is not None
        and after.fee_head_id != before.fee_head_id
        and after.fee_head_id not in {head.id for head in transport_fee_heads()}
    ):
        raise DomainRuleViolation({FEE_HEAD_KEY: NOT_A_TRANSPORT_HEAD})
    if (
        after.default_expense_category_id is not None
        and after.default_expense_category_id != before.default_expense_category_id
        and after.default_expense_category_id
        not in {category.id for category in expense_category_options()}
    ):
        raise DomainRuleViolation({EXPENSE_CATEGORY_KEY: NOT_AN_EXPENSE_CATEGORY})

    stored = locked.transport if isinstance(locked.transport, dict) else {}
    locked.transport = {**stored, **settings_state(after)}
    locked.updated_by = actor_id
    locked.save(update_fields=["transport", "updated_by", "updated_at"])
    return locked, before, after
