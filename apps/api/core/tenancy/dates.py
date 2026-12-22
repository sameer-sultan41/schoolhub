"""The school's date and timezone when only its id is in scope (a task, a service).

A view has `request.tenant`; use `request.tenant.local_date()` and `request.tenant.zone` there.
"""

from __future__ import annotations

import datetime
import uuid
from zoneinfo import ZoneInfo

from core.tenancy.models import Tenant


def zone_for(tenant_id: uuid.UUID) -> ZoneInfo:
    """The school's timezone."""
    return Tenant.objects.only("timezone").get(pk=tenant_id).zone


def local_date_for(tenant_id: uuid.UUID) -> datetime.date:
    """Today in the school's timezone; `timezone.localdate()` is the UTC date."""
    return Tenant.objects.only("timezone").get(pk=tenant_id).local_date()
