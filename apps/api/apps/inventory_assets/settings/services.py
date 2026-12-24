"""The inventory settings: every key of `tenant_settings.inventory`.

Rules read them through `inventory_settings()`, each with a named default (ADR-0014). Stored
values are read defensively: a malformed key falls back to its default.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass, replace
from decimal import Decimal, InvalidOperation

from django.db.models import Exists, OuterRef, Q, QuerySet

from apps.fees_finance.models import ExpenseCategory
from apps.inventory_assets.numbering import pattern_error
from apps.school_organization.services import lock_settings_row
from core.api.exceptions import DomainRuleViolation
from core.money import MONEY_MAX, quantize_money
from core.rbac.models import Role, RolePermission
from core.tenancy.models import TenantSettings

# The stored keys, and the `InventorySettings` field names.
ASSET_TAG_KEY = "asset_tag_pattern"
PO_NO_KEY = "po_no_pattern"
LIMIT_KEY = "po_auto_approve_limit"
TIERS_KEY = "po_approval_tiers"
STOCK_APPROVAL_KEY = "stock_requests_need_approval"
EXPENSE_CATEGORY_KEY = "default_expense_category_id"

# Derived, never stored.
TIERS_MALFORMED_FIELD = "po_approval_tiers_malformed"

# Every role of an approval tier must grant it.
PO_APPROVE_KEY = "inventory.purchase-order.approve"

DEFAULT_ASSET_TAG_PATTERN = "AST-{seq:05d}"
DEFAULT_PO_NO_PATTERN = "PO-{year}-{seq:05d}"
DEFAULT_PO_AUTO_APPROVE_LIMIT = Decimal("0")
DEFAULT_STOCK_REQUESTS_NEED_APPROVAL = False

MAX_APPROVAL_TIERS = 10
MAX_TIER_ROLES = 20

UNKNOWN_EXPENSE_CATEGORY = "Unknown expense category."


@dataclass(frozen=True)
class ApprovalTier:
    """Who may approve a purchase order whose total is at most ``up_to`` (None: any total)."""

    up_to: Decimal | None
    role_ids: tuple[uuid.UUID, ...]


@dataclass(frozen=True)
class InventorySettings:
    asset_tag_pattern: str = DEFAULT_ASSET_TAG_PATTERN
    po_no_pattern: str = DEFAULT_PO_NO_PATTERN
    po_auto_approve_limit: Decimal = DEFAULT_PO_AUTO_APPROVE_LIMIT
    # Empty: any holder of the approve key, whatever the total.
    po_approval_tiers: tuple[ApprovalTier, ...] = ()
    # The stored tiers cannot be used, so the empty tuple above does not mean "any holder".
    po_approval_tiers_malformed: bool = False
    stock_requests_need_approval: bool = DEFAULT_STOCK_REQUESTS_NEED_APPROVAL
    default_expense_category_id: uuid.UUID | None = None


def _pattern(value: object, default: str) -> str:
    return value if isinstance(value, str) and pattern_error(value) is None else default


def _money(value: object) -> Decimal | None:
    """A stored money string as a Decimal, or None when it is not a valid amount."""
    if not isinstance(value, str):
        return None
    try:
        amount = Decimal(value)
    except InvalidOperation:
        return None
    if not amount.is_finite() or not 0 <= amount <= MONEY_MAX:
        return None
    return quantize_money(amount)


def _uuid(value: object) -> uuid.UUID | None:
    try:
        return uuid.UUID(value) if isinstance(value, str) else None
    except ValueError:
        return None


def tier_from(value: object) -> ApprovalTier | None:
    """A stored tier, or None when it is not a valid one."""
    if not isinstance(value, dict) or not isinstance(value.get("role_ids"), list):
        return None
    up_to = _money(value.get("up_to"))
    role_ids = [_uuid(role_id) for role_id in value["role_ids"]]
    known = tuple(role_id for role_id in role_ids if role_id is not None)
    if not known or len(known) != len(role_ids):
        return None
    if up_to is None and value.get("up_to") is not None:
        return None
    return ApprovalTier(up_to=up_to, role_ids=known)


def tier_state(tier: ApprovalTier) -> dict:
    """The tier as JSON; `tier_from` reads it back."""
    return {"up_to": _money_text(tier.up_to), "role_ids": [str(pk) for pk in tier.role_ids]}


def _tiers(value: object) -> tuple[ApprovalTier, ...] | None:
    """The stored tiers, or None when any of them, or their order, is not valid."""
    if not isinstance(value, list):
        return None
    tiers = tuple(tier for tier in map(tier_from, value) if tier is not None)
    return tiers if len(tiers) == len(value) and not _tier_order_errors(tiers) else None


def inventory_settings_from(stored: dict) -> InventorySettings:
    """The effective settings of an `inventory` JSON dict, defaults applied."""
    limit = _money(stored.get(LIMIT_KEY))
    tiers = _tiers(stored.get(TIERS_KEY, []))
    needs_approval = stored.get(STOCK_APPROVAL_KEY)
    return InventorySettings(
        asset_tag_pattern=_pattern(stored.get(ASSET_TAG_KEY), DEFAULT_ASSET_TAG_PATTERN),
        po_no_pattern=_pattern(stored.get(PO_NO_KEY), DEFAULT_PO_NO_PATTERN),
        po_auto_approve_limit=DEFAULT_PO_AUTO_APPROVE_LIMIT if limit is None else limit,
        po_approval_tiers=tiers or (),
        po_approval_tiers_malformed=tiers is None,
        stock_requests_need_approval=(
            needs_approval
            if isinstance(needs_approval, bool)
            else DEFAULT_STOCK_REQUESTS_NEED_APPROVAL
        ),
        default_expense_category_id=_uuid(stored.get(EXPENSE_CATEGORY_KEY)),
    )


def inventory_settings() -> InventorySettings:
    """The bound tenant's effective inventory settings. One query."""
    row = TenantSettings.objects.first()
    return inventory_settings_from(_stored(row) if row is not None else {})


def _stored(row: TenantSettings) -> dict:
    """The stored keys; the tiers of a column that is not an object are malformed."""
    return dict(row.inventory) if isinstance(row.inventory, dict) else {TIERS_KEY: None}


def _money_text(value: Decimal | None) -> str | None:
    return None if value is None else str(quantize_money(value))


def settings_state(config: InventorySettings) -> dict:
    """The settings as JSON, money as strings: what the API returns and the audit records."""
    category_id = config.default_expense_category_id
    return {
        ASSET_TAG_KEY: config.asset_tag_pattern,
        PO_NO_KEY: config.po_no_pattern,
        LIMIT_KEY: _money_text(config.po_auto_approve_limit),
        TIERS_KEY: [tier_state(tier) for tier in config.po_approval_tiers],
        TIERS_MALFORMED_FIELD: config.po_approval_tiers_malformed,
        STOCK_APPROVAL_KEY: config.stock_requests_need_approval,
        EXPENSE_CATEGORY_KEY: str(category_id) if category_id else None,
    }


def _tier_order_errors(tiers: tuple[ApprovalTier, ...]) -> dict[str, str]:
    """Limits ascend and only the last tier is open, so every total matches exactly one tier."""
    errors: dict[str, str] = {}
    previous: Decimal | None = None
    for index, tier in enumerate(tiers):
        field = f"{TIERS_KEY}.{index}.up_to"
        is_last = index == len(tiers) - 1
        if is_last and tier.up_to is not None:
            errors[field] = "The last tier must have no limit, so every total has an approver."
        elif not is_last and tier.up_to is None:
            errors[field] = "Only the last tier may have no limit."
        elif tier.up_to is not None and previous is not None and tier.up_to <= previous:
            errors[field] = "Each tier's limit must be above the one before it."
        previous = tier.up_to
    return errors


def _limit_errors(config: InventorySettings, *, changes: dict) -> dict[str, str]:
    """A tier at or below the auto-approve limit can never be reached.

    Reported on the key the caller sent.
    """
    unreachable = [
        index
        for index, tier in enumerate(config.po_approval_tiers)
        if tier.up_to is not None and tier.up_to <= config.po_auto_approve_limit
    ]
    if not unreachable:
        return {}
    if TIERS_KEY in changes:
        message = "A tier's limit must be above the auto-approve limit."
        return {f"{TIERS_KEY}.{index}.up_to": message for index in unreachable}
    return {LIMIT_KEY: "The auto-approve limit must be below every approval tier's limit."}


def _may_approve() -> Exists:
    """Whether a role holds the key that approves orders."""
    return Exists(
        RolePermission.objects.filter(role=OuterRef("pk"), permission__key=PO_APPROVE_KEY)
    )


def _staff_roles(tenant_id: uuid.UUID) -> QuerySet[Role]:
    """Live staff roles of this school or shared defaults.

    `roles` has no RLS, so the tenant filter here is what keeps another school's role out.
    """
    return Role.objects.filter(
        Q(tenant_id=tenant_id) | Q(tenant__isnull=True),
        deleted_at__isnull=True,
        is_platform=False,
        is_restricted_principal=False,
    )


def approver_roles(tenant_id: uuid.UUID) -> QuerySet[Role]:
    """The roles an approval tier may name: exactly those `_role_errors` accepts."""
    return _staff_roles(tenant_id).filter(_may_approve())


def _usable_roles(role_ids: Iterable[uuid.UUID], *, tenant_id: uuid.UUID) -> dict[uuid.UUID, bool]:
    """Those of ``role_ids`` this school can use, each with whether it may approve orders."""
    roles = (
        _staff_roles(tenant_id).filter(pk__in=set(role_ids)).annotate(can_approve=_may_approve())
    )
    return dict(roles.values_list("pk", "can_approve"))


def _role_errors(tiers: tuple[ApprovalTier, ...], *, tenant_id: uuid.UUID) -> dict[str, str]:
    usable = _usable_roles(
        (role_id for tier in tiers for role_id in tier.role_ids), tenant_id=tenant_id
    )
    errors: dict[str, str] = {}
    for index, tier in enumerate(tiers):
        field = f"{TIERS_KEY}.{index}.role_ids"
        missing = [str(role_id) for role_id in tier.role_ids if role_id not in usable]
        powerless = [str(role_id) for role_id in tier.role_ids if usable.get(role_id) is False]
        if missing:
            errors[field] = f"Unknown role: {', '.join(missing)}."
        elif powerless:
            errors[field] = (
                f"This role is not allowed to approve purchase orders: {', '.join(powerless)}."
            )
    return errors


def is_usable_expense_category(category_id: uuid.UUID) -> bool:
    """Whether it is an active category of this school; the scoped manager hides others."""
    return ExpenseCategory.objects.alive().filter(pk=category_id, is_active=True).exists()


def _change_errors(
    config: InventorySettings, *, changes: dict, tenant_id: uuid.UUID
) -> dict[str, str]:
    """Every rule the changed keys break in ``config`` (the merged settings), by field.

    Unchanged keys are not judged again: a role deleted since must not block another edit.
    """
    errors: dict[str, str] = {}
    for key, pattern in (
        (ASSET_TAG_KEY, config.asset_tag_pattern),
        (PO_NO_KEY, config.po_no_pattern),
    ):
        error = pattern_error(pattern) if key in changes else None
        if error:
            errors[key] = error

    if TIERS_KEY in changes:
        errors |= _role_errors(config.po_approval_tiers, tenant_id=tenant_id)
        errors |= _tier_order_errors(config.po_approval_tiers)
    if TIERS_KEY in changes or LIMIT_KEY in changes:
        errors |= _limit_errors(config, changes=changes)

    category_id = changes.get(EXPENSE_CATEGORY_KEY)
    if category_id is not None and not is_usable_expense_category(category_id):
        errors[EXPENSE_CATEGORY_KEY] = UNKNOWN_EXPENSE_CATEGORY
    return errors


def update_inventory_settings(
    *, tenant_id: uuid.UUID, changes: dict, actor_id: uuid.UUID
) -> tuple[TenantSettings, InventorySettings, InventorySettings]:
    """Merge ``changes`` (`InventorySettings` fields) under the row lock; (row, before, after).

    Only the changed keys are written, so an untouched key keeps following its default. The
    rules are checked on the locked row, because a tier and the limit may arrive separately.
    The caller holds the transaction.
    """
    row = lock_settings_row(tenant_id=tenant_id, actor_id=actor_id)
    stored = _stored(row)
    before = inventory_settings_from(stored)
    after = replace(before, **changes)
    if TIERS_KEY in changes:
        after = replace(after, po_approval_tiers_malformed=False)

    errors = _change_errors(after, changes=changes, tenant_id=tenant_id)
    if errors:
        raise DomainRuleViolation(errors)

    state = settings_state(after)
    row.inventory = {**stored, **{key: state[key] for key in changes}}
    row.updated_by = actor_id
    row.save(update_fields=["inventory", "updated_by", "updated_at"])
    return row, before, after
