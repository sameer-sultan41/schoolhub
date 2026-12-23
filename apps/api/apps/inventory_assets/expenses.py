"""How this module's costs become finance expenses (ADR-0046)."""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Iterator, Mapping
from contextlib import contextmanager
from typing import Any

from apps.fees_finance.services import live_module_expense
from apps.inventory_assets.settings.services import inventory_settings
from core.api.exceptions import DomainRuleViolation
from core.tenancy.features import is_feature_enabled

# Names this module on every expense it records.
SOURCE_MODULE = "inventory_assets"


def finance_enabled(tenant_id: uuid.UUID) -> bool:
    return is_feature_enabled("module.fees_finance", tenant_id=tenant_id)


def assert_no_live_expense(
    *, tenant_id: uuid.UUID, source_id: uuid.UUID, fields: Iterable[str]
) -> None:
    """Refuse a change of ``fields`` finance was sent, until it rejects or reverses the expense."""
    refused = sorted(fields)
    if not refused:
        return
    expense = live_module_expense(
        tenant_id=tenant_id, source_module=SOURCE_MODULE, source_reference=source_id
    )
    if expense is not None:
        message = (
            f"{expense.expense_no} is already recorded with this. "
            "Finance has to reject or reverse it first."
        )
        raise DomainRuleViolation(dict.fromkeys(refused, message))


def resolve_expense_category(*chosen: uuid.UUID | None) -> uuid.UUID:
    """The first category of ``chosen``, else the default of the settings; refused without one."""
    candidates = (*chosen, inventory_settings().default_expense_category_id)
    category_id = next((candidate for candidate in candidates if candidate is not None), None)
    if category_id is None:
        raise DomainRuleViolation(
            {
                "expense_category_id": (
                    "Choose an expense category, or set a default one in the inventory settings."
                )
            }
        )
    return category_id


@contextmanager
def refusals_as(our_fields: Mapping[str, str]) -> Iterator[None]:
    """Raise finance's refusals under this API's field names, all those of one field together."""
    try:
        yield
    except DomainRuleViolation as exc:
        if not isinstance(exc.detail, dict):
            raise
        refusals: dict[str, list[Any]] = {}
        for field, issue in exc.detail.items():
            issues = issue if isinstance(issue, list) else [issue]
            refusals.setdefault(our_fields.get(field, field), []).extend(issues)
        raise DomainRuleViolation(refusals) from exc
