from __future__ import annotations

from typing import Any

from rest_framework.test import APITestCase

from apps.fees_finance.tests.factories import enable_feature
from apps.school_organization.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from core.reports.tests.support import SOURCE_FEATURE, VIEW_KEY, fake_report, only_reports
from core.reports.types import ReportDefinition

RUN = "reports.report.run"
BASE = "/api/v1/reports"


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

    def run_report(self, client=None, *, key: str = "library.fake", **body: Any):
        return (client or self.client).post(f"{BASE}/{key}:run", body, format="json")

    def assert_refused(self, response, field: str) -> None:
        """422 `domain_rule_violation` naming ``field``."""
        self.assertEqual(response.status_code, 422, response.content)
        error = response.json()["error"]
        self.assertEqual(error["code"], "domain_rule_violation")
        self.assertEqual([detail["field"] for detail in error["details"]], [field])
