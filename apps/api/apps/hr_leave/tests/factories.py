"""Factories for the hr_leave tests.

See school_organization/tests/factories.py's module docstring for why every factory writes
through the tenant-scoped default manager inside ``tenant_context(...)``. The factories that
belong to other modules are re-exported here, as attendance's do, so a test imports its whole
fixture vocabulary from one place.
"""

from __future__ import annotations

import datetime
from decimal import Decimal

import factory

from apps.attendance.models import (
    AccrualFrequency,
    LeaveAppliesTo,
    LeaveBalance,
    LeavePolicy,
    LeaveType,
)
from apps.attendance.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    disable_feature,
    enable_feature,
    grant,
)
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

__all__ = [
    "AcademicSessionFactory",
    "CampusFactory",
    "LeaveBalanceFactory",
    "LeavePolicyFactory",
    "LeaveTypeFactory",
    "StaffFactory",
    "TenantFactory",
    "UserFactory",
    "authenticate",
    "configure_hr",
    "disable_feature",
    "enable_feature",
    "grant",
]


def configure_hr(tenant, **keys) -> None:
    """Merge keys into the tenant's `hr` settings, leaving the rest alone.

    Merge rather than replace, as `configure_academic` does: staff-management keeps its own
    keys in the same column.
    """
    with tenant_context(tenant.id):
        row, _ = TenantSettings.objects.get_or_create(tenant=tenant)
        row.hr = {**(row.hr or {}), **keys}
        row.save(update_fields=["hr", "updated_at"])


class LeaveTypeFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = LeaveType

    name = factory.Sequence(lambda n: f"Leave type {n}")
    code = factory.Sequence(lambda n: f"LT{n}")
    applies_to = LeaveAppliesTo.STAFF


class LeavePolicyFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = LeavePolicy

    name = factory.Sequence(lambda n: f"Policy {n}")
    annual_quota_days = Decimal("12.0")
    accrual_frequency = AccrualFrequency.ANNUAL
    effective_from = datetime.date(2020, 1, 1)
    # `leave_type` is passed by the caller: it must belong to the same tenant.


class LeaveBalanceFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = LeaveBalance

    period_start = datetime.date(2026, 7, 1)
    period_end = datetime.date(2027, 6, 30)
    entitled_days = Decimal("12.0")
    # `staff`, `leave_type` and `leave_policy` are passed by the caller, same tenant.
