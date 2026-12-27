from __future__ import annotations

from typing import Any

from rest_framework.test import APIClient, APITestCase

from apps.fees_finance.tests.factories import enable_feature, jwt_only_client
from apps.school_organization.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from core.rbac.cache import evict_rbac_caches
from core.rbac.models import User, UserRole
from core.reports.tests.support import SOURCE_FEATURE, VIEW_KEY, fake_report, only_reports
from core.reports.types import ReportDefinition
from core.tenancy.models import Tenant

RUN = "reports.report.run"
EXPORT = "reports.report.export"
SAVED_KEYS = tuple(
    f"reports.saved-report.{name}" for name in ("view", "create", "update", "delete")
)
SCHEDULE_KEYS = tuple(
    f"reports.report-schedule.{name}" for name in ("view", "create", "update", "delete")
)
BASE = "/api/v1/reports"
SAVED = "/api/v1/saved-reports"
SCHEDULES = "/api/v1/report-schedules"
DELIVERIES = "/api/v1/report-deliveries"


class ReportingTestCase(APITestCase):
    """A school with reporting and one source module on, and a signed-in member of staff."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        enable_feature(self.tenant, "module.reports")
        enable_feature(self.tenant, SOURCE_FEATURE)
        self.user = UserFactory(tenant=self.tenant)
        grant(self.user, RUN, VIEW_KEY)
        authenticate(self.client, self.user)

    def register(self, **overrides: Any) -> ReportDefinition:
        """Make one fake report the whole catalog until the test ends."""
        definition = fake_report(**overrides)
        self.enterContext(only_reports(definition))
        return definition

    def staff(
        self, *keys: str, tenant: Tenant | None = None, **scope: Any
    ) -> tuple[User, APIClient]:
        """Someone else on the staff, holding ``keys``, and their client."""
        user = UserFactory(tenant=tenant or self.tenant)
        grant(user, *keys, **scope)
        return user, jwt_only_client(user)

    def lose_all_keys(self, user: User) -> None:
        UserRole.objects.filter(user=user).delete()
        evict_rbac_caches([user.pk])

    def save_report(self, client=None, **body: Any) -> dict[str, Any]:
        body = {"name": "Mine", "report_key": "library.fake", "config": {}, **body}
        response = (client or self.client).post(SAVED, body, format="json")
        self.assertEqual(response.status_code, 201, response.content)
        data: dict[str, Any] = response.json()["data"]
        return data

    def run_report(self, client=None, *, key: str = "library.fake", **body: Any):
        return (client or self.client).post(f"{BASE}/{key}:run", body, format="json")

    def assert_refused(self, response, field: str) -> None:
        """422 `domain_rule_violation` naming ``field``."""
        self.assertEqual(response.status_code, 422, response.content)
        error = response.json()["error"]
        self.assertEqual(error["code"], "domain_rule_violation")
        self.assertEqual([detail["field"] for detail in error["details"]], [field])
