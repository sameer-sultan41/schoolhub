"""AI-HRL-03 as production runs it: a bearer token, no session, real transactions.

`HrReportSummaryView` is `non_atomic_requests`, so it opens its own transactions: one
around `initial` (the tenant binding is a `SET LOCAL`, so the flag, role and throttle reads
need one) and a `tenant_atomic` around the flag check and the rows read. Under `TestCase`
both are hidden: the test-wide transaction keeps any binding alive, and `force_login`
gives the middleware a session that production never has. So these tests use a
`TransactionTestCase` and the token alone, as `fees_finance`'s commit tests do.
"""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal

from rest_framework.test import APITransactionTestCase
from rest_framework_simplejwt.tokens import AccessToken

from apps.attendance.models import LeaveRequest, LeaveStatus, RequesterType
from apps.hr_leave import ai
from apps.hr_leave.tests.factories import (
    CampusFactory,
    LeaveTypeFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
    enable_feature,
    grant,
)
from core.ai.models import AIOutcome, AIRequest
from core.ai.providers.fake import fake_provider, ok_result
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_atomic

URL = "/api/v1/hr-reports/leave-register:summarize"
BODY = {"start_date": "2026-01-01", "end_date": "2026-01-31"}


class SummaryUnderTokenAuthTests(APITransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        fake_provider.reset()
        self.addCleanup(fake_provider.reset)
        self.tenant = TenantFactory()
        # `tenant_atomic`, not `tenant_context`: outside a transaction the binding
        # would unwind before the next statement and RLS would refuse the writes.
        with tenant_atomic(self.tenant.id):
            for flag in ("module.hr", "module.attendance", ai.FEATURE_FLAG):
                enable_feature(self.tenant, flag)
            casual = LeaveTypeFactory(tenant=self.tenant, name="Casual", is_paid=True)
            self.campus = CampusFactory(tenant=self.tenant)
            for campus in (self.campus, CampusFactory(tenant=self.tenant)):
                LeaveRequest.objects.create(
                    tenant=self.tenant,
                    requester_type=RequesterType.STAFF,
                    staff=StaffFactory(tenant=self.tenant, campus=campus),
                    leave_type=casual,
                    start_date=datetime.date(2026, 1, 5),
                    end_date=datetime.date(2026, 1, 5),
                    days_count=Decimal("1.0"),
                    reason="A private medical reason.",
                    submitted_by=uuid.uuid4(),
                    status=LeaveStatus.APPROVED,
                )
            user = UserFactory(tenant=self.tenant)
            grant(
                user,
                "hr.report.view",
                "hr.report.summarize",
                scope=RecordScope.CAMPUS,
                scope_ref=self.campus.pk,
            )
        # Token only: no `force_login`, so there is no session to resolve the tenant from.
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(user)}")

    def committed_outcomes(self) -> list[str]:
        # A fresh transaction sees only what an earlier one committed.
        with tenant_atomic(self.tenant.id):
            return list(AIRequest.objects.values_list("outcome", flat=True))

    def test_summary_answers_with_the_callers_campus_staff(self) -> None:
        fake_provider.script(ok_result("{{fact:staff_count}} staff took leave."))

        response = self.client.post(URL, BODY, format="json")

        self.assertEqual(response.status_code, 200, response.content)
        facts = response.json()["data"]["facts"]
        self.assertEqual(facts["staff_count"], "1")
        self.assertEqual(facts["request_count"], "1")
        self.assertEqual(response.json()["data"]["summary"], "1 staff took leave.")
        self.assertEqual(self.committed_outcomes(), [AIOutcome.OK])

    def test_a_503_leaves_exactly_one_committed_refused_row(self) -> None:
        fake_provider.script(ok_result("Staff took 42 days of leave."))

        response = self.client.post(URL, BODY, format="json")

        self.assertEqual(response.status_code, 503, response.content)
        self.assertEqual(response.json()["error"]["code"], "ai_unavailable")
        self.assertEqual(self.committed_outcomes(), [AIOutcome.REFUSED])
