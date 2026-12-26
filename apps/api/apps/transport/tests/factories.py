"""The transport tests' fixture vocabulary; other modules' factories are re-exported."""

from __future__ import annotations

import datetime

import factory

from apps.fees_finance.tests.factories import (
    FeeHeadFactory,
    disable_feature,
    enable_feature,
    income_account,
    jwt_only_client,
)
from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
    grant_default_role,
)
from apps.staff_management.tests.factories import StaffFactory
from apps.transport.models import Driver, Vehicle, VehicleType
from core.files.tests.factories import FileFactory

__all__ = [
    "CampusFactory",
    "DriverFactory",
    "FeeHeadFactory",
    "FileFactory",
    "StaffFactory",
    "TenantFactory",
    "UserFactory",
    "VehicleFactory",
    "authenticate",
    "disable_feature",
    "enable_feature",
    "grant",
    "grant_default_role",
    "income_account",
    "jwt_only_client",
]


class VehicleFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Vehicle

    registration_no = factory.Sequence(lambda n: f"LEA {1000 + n}")
    vehicle_type = VehicleType.BUS
    capacity = 40


class DriverFactory(factory.django.DjangoModelFactory):
    """Callers pass `staff`, which must belong to the same school."""

    class Meta:
        model = Driver

    license_no = factory.Sequence(lambda n: f"LIC-{n}")
    license_expiry = datetime.date(2099, 1, 1)
