"""AI-LIB-02 as production runs it: a bearer token, no session, real transactions.

Under `TestCase` the test-wide transaction and `force_login`'s session both hide a missing
tenant binding (L63, L68).
"""

from __future__ import annotations

import json
from unittest import mock

from django.db import connection
from rest_framework.test import APITransactionTestCase
from rest_framework_simplejwt.tokens import AccessToken

from apps.library import ai
from apps.library.tests.factories import (
    TenantFactory,
    UserFactory,
    enable_feature,
    grant,
    make_category,
    make_title,
)
from apps.library.views import CATALOGUE_QUERY, CATALOGUE_VIEW, FEATURE
from core.ai.models import AIOutcome, AIRequest
from core.ai.providers.fake import fake_provider, ok_result
from core.tenancy.context import tenant_atomic


class AskUnderTokenAuthTests(APITransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, FEATURE)
            enable_feature(self.tenant, ai.FEATURE_FLAG)
            self.category = make_category(self.tenant, name="Stories")
            self.title = make_title(self.tenant, title="Space", book_category=self.category)
            make_title(self.tenant, title="Cooking")
            user = UserFactory(tenant=self.tenant)
            grant(user, CATALOGUE_VIEW, CATALOGUE_QUERY)
        # Token only: no `force_login`, so there is no session to resolve the tenant from.
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(user)}")

    def test_ask_with_bearer_token_binds_tenant(self) -> None:
        filters = {
            "search": None,
            "category_id": str(self.category.pk),
            "language": None,
            "available": None,
        }
        in_transaction = []

        def complete(**kwargs):
            in_transaction.append(connection.in_atomic_block)
            # The model answers with the short key it was sent, never the id.
            return ok_result(json.dumps({**filters, "category_id": "c1", "confidence": 1}))

        with mock.patch.object(fake_provider, "complete", side_effect=complete):
            response = self.client.post(
                "/api/v1/book-titles:ask", {"question": "stories"}, format="json"
            )

        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertFalse(data["used_fallback"])
        self.assertEqual(data["interpreted_filters"], filters)
        self.assertEqual([row["id"] for row in data["results"]], [str(self.title.pk)])
        self.assertEqual(in_transaction, [False])
        with tenant_atomic(self.tenant.id):
            outcomes = list(AIRequest.objects.values_list("outcome", flat=True))
        self.assertEqual(outcomes, [AIOutcome.OK])
