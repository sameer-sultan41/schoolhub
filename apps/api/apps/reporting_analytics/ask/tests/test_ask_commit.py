"""AI-RPT-01 as production runs it: a bearer token, no session, real transactions.

Under `TestCase` the test-wide transaction and `force_login`'s session both hide a missing
tenant binding (L63, L68).
"""

from __future__ import annotations

import json
from typing import Any
from unittest import mock

from django.db import connection
from rest_framework.test import APITransactionTestCase

from apps.fees_finance.tests.factories import enable_feature, jwt_only_client
from apps.reporting_analytics import ai
from apps.reporting_analytics.permissions import QUERY_KEY
from apps.reporting_analytics.tests.base import BASE, RUN
from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    grant,
)
from core.ai.models import AIOutcome, AIRequest
from core.ai.providers.fake import fake_provider, ok_result
from core.audit.models import AuditLog
from core.reports.tests.support import SOURCE_FEATURE, VIEW_KEY, fake_report, only_reports
from core.reports.types import FilterSpec, ReportContext, ReportRows
from core.tenancy.context import tenant_atomic


def _campuses(context: ReportContext) -> ReportRows:
    rows = Campus.objects.alive().filter(pk=context.filters["campus"])
    return ReportRows(rows=list(rows.values("name")))


class AskUnderTokenAuthTests(APITransactionTestCase):
    def test_ask_with_bearer_token_binds_tenant(self) -> None:
        tenant = TenantFactory()
        with tenant_atomic(tenant.id):
            for key in ("module.reports", SOURCE_FEATURE, ai.FEATURE_FLAG):
                enable_feature(tenant, key)
            campus = CampusFactory(tenant=tenant, name="Ours")
            user = UserFactory(tenant=tenant)
            grant(user, RUN, VIEW_KEY, QUERY_KEY)
        report = fake_report(
            filters=(FilterSpec("campus", "reference", options="campus"),), build=_campuses
        )
        in_transaction: list[bool] = []

        def complete(**kwargs: Any):
            in_transaction.append(connection.in_atomic_block)
            return ok_result(
                json.dumps(
                    {
                        "report": "library.fake",
                        "filters": {"campus": "campus-1"},
                        "period": None,
                        "compare": None,
                        "complete": True,
                        "alternatives": [],
                        "confidence": 1,
                    }
                )
            )

        with (
            only_reports(report),
            mock.patch.object(fake_provider, "complete", side_effect=complete),
        ):
            response = jwt_only_client(user).post(
                f"{BASE}:query", {"question": "our campus"}, format="json"
            )

        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual(data["resolved"]["filters"], {"campus": str(campus.pk)})
        self.assertEqual(data["result"]["rows"], [{"name": "Ours"}])
        self.assertEqual(in_transaction, [False])
        with tenant_atomic(tenant.id):
            asked = AIRequest.objects.get()
        self.assertEqual(asked.outcome, AIOutcome.OK)
        self.assertTrue(AuditLog.objects.filter(action="query", resource_id=asked.pk).exists())
