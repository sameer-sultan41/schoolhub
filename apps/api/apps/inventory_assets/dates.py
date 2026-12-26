"""Date rules the resources of this module share."""

from __future__ import annotations

import datetime
import uuid

from core.api.exceptions import DomainRuleViolation
from core.tenancy.models import Tenant


def assert_not_future(value: datetime.date, *, tenant_id: uuid.UUID, field: str) -> None:
    """Refuse a date after today, by the school's local date."""
    if value > Tenant.objects.get(pk=tenant_id).local_date():
        raise DomainRuleViolation({field: "This date is in the future."})
