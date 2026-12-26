"""AI-CRT-02 as production runs it: a bearer token, no session, real transactions.

`TemplateDraftView` is `non_atomic_requests` and opens its own transactions. A `TestCase` hides a
missing one, because its own transaction keeps any tenant binding alive.
"""

from __future__ import annotations

from rest_framework.test import APITransactionTestCase
from rest_framework_simplejwt.tokens import AccessToken

from apps.certificates_documents import ai
from apps.certificates_documents.models import DocumentTemplate
from apps.certificates_documents.templates.tests.base import CREATE, TEMPLATES
from apps.certificates_documents.tests.factories import (
    TenantFactory,
    UserFactory,
    enable_feature,
    grant,
)
from core.ai.models import AIOutcome, AIRequest
from core.ai.providers.fake import fake_provider, ok_result
from core.audit.models import AuditLog
from core.tenancy.context import tenant_atomic

URL = f"{TEMPLATES}:draft-with-ai"
REQUEST = {"category": "bonafide", "subject_type": "student", "instructions": "Formal and short."}


class TemplateDraftUnderTokenAuthTests(APITransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        fake_provider.reset()
        self.addCleanup(fake_provider.reset)
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.certificates")
            enable_feature(self.tenant, ai.FEATURE_KEY)
            user = UserFactory(tenant=self.tenant)
            grant(user, CREATE)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(user)}")

    def committed(self) -> tuple[list[str], int, int]:
        """The `ai_requests` outcomes, and how many draft audits and templates there are."""
        with tenant_atomic(self.tenant.id):
            return (
                list(AIRequest.objects.values_list("outcome", flat=True)),
                AuditLog.objects.filter(action="draft-with-ai").count(),
                DocumentTemplate.objects.count(),
            )

    def test_a_draft_commits_its_request_and_audit_rows_and_no_template(self) -> None:
        fake_provider.script(ok_result("<p>{{student.full_name}}</p>"))

        response = self.client.post(URL, REQUEST, format="json")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.committed(), ([AIOutcome.OK], 1, 0))

    def test_a_503_leaves_exactly_one_committed_refused_row(self) -> None:
        fake_provider.script(ok_result("<p>{{student.blood_group}}</p>"))

        response = self.client.post(URL, REQUEST, format="json")

        self.assertEqual(response.status_code, 503, response.content)
        self.assertEqual(response.json()["error"]["code"], "ai_unavailable")
        self.assertEqual(self.committed(), ([AIOutcome.REFUSED], 0, 0))
