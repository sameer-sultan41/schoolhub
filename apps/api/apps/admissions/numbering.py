"""Application numbers (module doc §6: per-tenant application numbering).

The pattern is the school's `TenantSettings.academic["application_number_pattern"]`,
rendered by the shared `core.tenancy.numbering` helpers, with its own sequence scope so
application numbers never share a counter with student admission numbers.
"""

from __future__ import annotations

import datetime
import uuid

from core.tenancy.models import TenantSettings
from core.tenancy.numbering import assert_pattern_tokens_valid, render_pattern, render_series
from core.tenancy.sequences import allocate_number

PATTERN_SETTING = "application_number_pattern"
DEFAULT_PATTERN = "APP-{year}-{seq:05d}"
SEQUENCE_SCOPE = "application_number"


def allocate_application_number(*, tenant_id: uuid.UUID, on_date: datetime.date) -> str:
    """Reserve the next number. Runs inside the transaction that inserts the application."""
    row = TenantSettings.all_tenants.filter(tenant_id=tenant_id).first()
    academic = (row.academic or {}) if row else {}
    pattern = str(academic.get(PATTERN_SETTING) or "").strip() or DEFAULT_PATTERN
    assert_pattern_tokens_valid(pattern, field=PATTERN_SETTING)
    series = render_series(pattern, on_date=on_date)
    sequence = allocate_number(scope=SEQUENCE_SCOPE, series=series, tenant_id=tenant_id)
    return render_pattern(pattern, seq=sequence, on_date=on_date)
