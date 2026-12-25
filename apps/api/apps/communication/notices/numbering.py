"""Gapless notice numbers.

The pattern mechanics are `core.tenancy.number_patterns`' (ADR-0047).

The pattern lives in `TenantSettings.communication`, this module's own
namespace beside `hr`/`finance`.
"""

from __future__ import annotations

import datetime
import uuid

from core.tenancy import number_patterns

DEFAULT_NOTICE_PATTERN = "NOT-{year}-{seq:05d}"

_TOKENS = ("year",)


def _pattern(*, tenant_id: uuid.UUID) -> str:
    from core.tenancy.models import TenantSettings

    settings = TenantSettings.objects.filter(tenant_id=tenant_id).first()
    communication = (settings.communication if settings else None) or {}
    pattern = (communication.get("notice_number_pattern") or DEFAULT_NOTICE_PATTERN).strip()
    pattern = pattern or DEFAULT_NOTICE_PATTERN
    number_patterns.assert_pattern_is_valid(
        pattern, field="notice_number_pattern", tokens=_TOKENS, require_seq=True, strict=False
    )
    return pattern


def allocate_notice_no(*, tenant_id: uuid.UUID, on_date: datetime.date) -> str:
    return number_patterns.allocate(
        tenant_id=tenant_id,
        scope="notice_number",
        pattern=_pattern(tenant_id=tenant_id),
        values={"year": str(on_date.year)},
    )
