"""Set the clock in tests: freeze it at a school's local time, or run it from a fixed moment."""

from __future__ import annotations

import datetime
from unittest import mock
from zoneinfo import ZoneInfo

from core.tenancy.models import Tenant

# UTC+5 with no DST: before 05:00 there, the UTC date is still the day before.
KARACHI = ZoneInfo("Asia/Karachi")


def school_clock(tenant: Tenant, local: datetime.datetime, *, zone: ZoneInfo = KARACHI):
    """Put ``tenant`` in ``zone`` and freeze `timezone.now` at ``local``, read in that zone.

    A naive ``local`` is taken as a ``zone`` time. Returns the patcher; use it as a context manager.
    """
    Tenant.objects.filter(pk=tenant.pk).update(timezone=str(zone))
    tenant.refresh_from_db()
    if local.tzinfo is None:
        local = local.replace(tzinfo=zone)
    return mock.patch("django.utils.timezone.now", return_value=local.astimezone(datetime.UTC))


def clock_running_from(moment: datetime.datetime):
    """Run `timezone.now` from ``moment`` at normal speed, for fixtures bound to one school year.

    Not frozen, so rows written one after another keep distinct, ordered timestamps.
    A field declared `default=timezone.now` keeps the real clock: it bound the function at import.
    Returns the patcher; ``start()`` it in ``setUp`` with ``stop`` as a cleanup.
    """
    offset = moment - datetime.datetime.now(datetime.UTC)

    def shifted_now() -> datetime.datetime:
        return datetime.datetime.now(datetime.UTC) + offset

    return mock.patch("django.utils.timezone.now", side_effect=shifted_now)
