"""`/notification-templates` — HTTP endpoint round trips."""

from __future__ import annotations

from rest_framework import status

from apps.communication.tests.base import CommunicationAPITestCase, PlatformTemplateFixtureMixin
from apps.communication.tests.factories import (
    NotificationTemplateOverrideFactory,
    UserFactory,
    authenticate,
    grant,
)
from core.notifications.catalog import registry as catalog
from core.notifications.models import NotificationCategory, NotificationChannel
from core.notifications.templates import registry as platform_templates
from core.tenancy.context import tenant_context

CODE = "communication-api-test.event"


class TemplateEndpointTests(PlatformTemplateFixtureMixin, CommunicationAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        platform_templates.register(
            CODE,
            channel=NotificationChannel.IN_APP,
            subject="Hi {{ name }}",
            body="Body for {{ name }}",
            variables={"name"},
        )

    def test_creating_an_override_with_an_undeclared_variable_is_refused(self) -> None:
        response = self.client.post(
            "/api/v1/notification-templates",
            {
                "code": CODE,
                "name": "Custom",
                "channel": NotificationChannel.IN_APP,
                "subject": "Hi {{ secret }}",
                "body": "Body",
            },
            format="json",
        )

        # DomainRuleViolation (assert_override_is_valid), not a plain
        # serializer ValidationError — see core/api/exceptions.py.
        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_creating_a_valid_override_derives_its_variables(self) -> None:
        response = self.client.post(
            "/api/v1/notification-templates",
            {
                "code": CODE,
                "name": "Custom",
                "channel": NotificationChannel.IN_APP,
                "subject": "Hi {{ name }}",
                "body": "Custom body",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        self.assertEqual(response.data["variables"], ["name"])

    def test_changing_the_code_of_an_existing_override_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            override = NotificationTemplateOverrideFactory(
                tenant=self.tenant,
                code=CODE,
                channel=NotificationChannel.IN_APP,
                subject="Hi {{ name }}",
                body="Body",
                variables=["name"],
            )

        response = self.client.patch(
            f"/api/v1/notification-templates/{override.pk}",
            {"code": "some.other-code"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_preview_renders_with_sample_data_and_persists_nothing(self) -> None:
        with tenant_context(self.tenant.id):
            override = NotificationTemplateOverrideFactory(
                tenant=self.tenant,
                code=CODE,
                channel=NotificationChannel.IN_APP,
                subject="Hi {{ name }}",
                body="Body for {{ name }}",
                variables=["name"],
            )

        response = self.client.post(f"/api/v1/notification-templates/{override.pk}:preview")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual(response.data["subject"], "Hi [name]")
        self.assertEqual(response.data["body"], "Body for [name]")


class PlatformDefaultsEndpointTests(PlatformTemplateFixtureMixin, CommunicationAPITestCase):
    URL = "/api/v1/notification-templates:defaults"

    def setUp(self) -> None:
        super().setUp()
        self._saved_catalog = catalog._triggers.copy()
        catalog.register(
            CODE,
            template_code=CODE,
            category=NotificationCategory.GENERAL,
            variables={"name", "school"},
            description="Sent when the test event happens.",
        )
        platform_templates.register(
            CODE,
            channel=NotificationChannel.SMS,
            body="{{ school }}: hello {{ name }}",
            variables={"school", "name"},
        )

    def tearDown(self) -> None:
        catalog._triggers = self._saved_catalog
        super().tearDown()

    def test_defaults_lists_registry_templates(self) -> None:
        with tenant_context(self.tenant.id):
            # An override must not replace the default it overrides in this list.
            NotificationTemplateOverrideFactory(
                tenant=self.tenant,
                code=CODE,
                channel=NotificationChannel.SMS,
                subject=None,
                body="Override {{ name }}",
                variables=["name"],
            )

        response = self.client.get(self.URL)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        rows = {(row["code"], row["channel"]): row for row in response.json()["data"]}
        self.assertEqual(
            rows[(CODE, NotificationChannel.SMS)],
            {
                "code": CODE,
                "channel": NotificationChannel.SMS,
                "subject": None,
                "body": "{{ school }}: hello {{ name }}",
                "variables": ["name", "school"],
                "description": "Sent when the test event happens.",
            },
        )
        self.assertIn(("communication.notice-published", NotificationChannel.EMAIL), rows)

    def test_defaults_needs_template_view(self) -> None:
        with tenant_context(self.tenant.id):
            other = UserFactory(tenant=self.tenant)
            grant(other, "communication.delivery-log.view")
        authenticate(self.client, other)

        response = self.client.get(self.URL)

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_defaults_is_not_paginated(self) -> None:
        response = self.client.get(f"{self.URL}?page_size=1")

        body = response.json()
        self.assertEqual(response.status_code, status.HTTP_200_OK, body)
        self.assertIsInstance(body["data"], list)
        self.assertGreater(len(body["data"]), 1)
        self.assertNotIn("pagination", body.get("meta", {}))
