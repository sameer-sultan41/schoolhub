"""Application numbers (module doc §6: per-tenant application numbering).

The pattern is the school's `TenantSettings.academic["application_number_pattern"]`,
rendered by the shared `core.tenancy.numbering` helpers, with its own sequence scope so
application numbers never share a counter with student admission numbers.

No settings endpoint validates this key yet, so the generator does. An unknown token, a
pattern with no `{seq}` (every number would be the same), `{campus}` on an all-campus
campaign and a number longer than `applications.application_no` are each a 422 on the
setting.
"""

from __future__ import annotations

import datetime
import re
import uuid

from django.db.models import Field

from apps.admissions.models import Application
from apps.school_organization.models import Campus
from core.api.exceptions import DomainRuleViolation
from core.tenancy.models import TenantSettings
from core.tenancy.numbering import assert_pattern_tokens_valid, render_pattern, render_series
from core.tenancy.sequences import allocate_number

PATTERN_SETTING = "application_number_pattern"
DEFAULT_PATTERN = "APP-{year}-{seq:05d}"
SEQUENCE_SCOPE = "application_number"

_SEQ_TOKEN = re.compile(r"\{seq(?::0\d+d)?\}")
_CAMPUS_PLACEHOLDER = "{campus}"


def application_number_pattern(*, tenant_id: uuid.UUID) -> str:
    """The school's pattern, checked; the default when it set none."""
    row = TenantSettings.all_tenants.filter(tenant_id=tenant_id).first()
    academic = (row.academic or {}) if row else {}
    pattern = str(academic.get(PATTERN_SETTING) or "").strip() or DEFAULT_PATTERN
    assert_pattern_tokens_valid(pattern, field=PATTERN_SETTING)
    if not _SEQ_TOKEN.search(pattern):
        raise DomainRuleViolation(
            {PATTERN_SETTING: "The pattern needs a {seq} token, or every number is the same."}
        )
    return pattern


def allocate_application_number(
    *, tenant_id: uuid.UUID, on_date: datetime.date, campus: Campus | None
) -> str:
    """Reserve the next number, inside the transaction that inserts the application.

    ``campus`` is the campaign's; its code fills `{campus}`, so each campus counts on its
    own series, as student admission numbers do. A refused number rolls its counter
    back with that transaction.
    """
    pattern = application_number_pattern(tenant_id=tenant_id)
    if _CAMPUS_PLACEHOLDER in pattern and campus is None:
        raise DomainRuleViolation(
            {PATTERN_SETTING: "The pattern uses {campus}, and this campaign is for every campus."}
        )
    tokens = {"campus": campus.code} if campus is not None else None
    series = render_series(pattern, on_date=on_date, tokens=tokens)
    sequence = allocate_number(scope=SEQUENCE_SCOPE, series=series, tenant_id=tenant_id)
    number = render_pattern(pattern, seq=sequence, on_date=on_date, tokens=tokens)
    column = Application._meta.get_field("application_no")
    limit = column.max_length if isinstance(column, Field) else None
    if limit is not None and len(number) > limit:
        raise DomainRuleViolation(
            {PATTERN_SETTING: f"The pattern renders numbers longer than {limit} characters."}
        )
    return number
