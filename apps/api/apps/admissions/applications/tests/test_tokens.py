"""Applicant tokens (D5): stored hashed, rotated on reissue, single-use expiring links."""

from __future__ import annotations

import datetime
import hashlib
from unittest import mock

from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.admissions.applications import services
from apps.admissions.applications.tests.base import ApplicationsTestCase
from apps.admissions.constants import TRACKING_LINK_TTL
from apps.admissions.models import Application
from apps.admissions.tests.factories import TenantFactory
from core.tenancy.context import tenant_context


def _sha256(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


class PublicTokenTests(ApplicationsTestCase):
    def test_token_stored_hashed(self) -> None:
        with tenant_context(self.tenant.id):
            raw = services.issue_public_token(self.application)
            row = Application.objects.get(pk=self.application.pk)

        self.assertEqual(row.public_token, _sha256(raw))
        stored = [str(getattr(row, field.attname)) for field in Application._meta.concrete_fields]
        self.assertFalse([value for value in stored if raw in value])

    def test_reissue_token_invalidates_previous(self) -> None:
        with tenant_context(self.tenant.id):
            first = services.issue_public_token(self.application)
            second = services.issue_public_token(self.application)

            self.assertNotEqual(first, second)
            self.assertIsNone(services.application_for_token(tenant=self.tenant, raw_token=first))
            found = services.application_for_token(tenant=self.tenant, raw_token=second)
        self.assertEqual(found, self.application)

    def test_a_token_does_not_open_another_schools_application(self) -> None:
        with tenant_context(self.tenant.id):
            raw = services.issue_public_token(self.application)
        other = TenantFactory()

        with tenant_context(other.id):
            self.assertIsNone(services.application_for_token(tenant=other, raw_token=raw))

    def test_a_blank_token_matches_nothing(self) -> None:
        with tenant_context(self.tenant.id):
            self.assertIsNone(services.application_for_token(tenant=self.tenant, raw_token=""))


class TrackingLinkTests(ApplicationsTestCase):
    def test_tracking_link_single_use_and_expires(self) -> None:
        with tenant_context(self.tenant.id):
            link = services.issue_tracking_link(self.application)
            row = Application.objects.get(pk=self.application.pk)
            self.assertEqual(row.tracking_link_hash, _sha256(link))
            self.assertNotIn(link, row.tracking_link_hash)

            application, token = services.exchange_tracking_link(tenant=self.tenant, raw_link=link)
            self.assertEqual(application, self.application)
            self.assertEqual(
                services.application_for_token(tenant=self.tenant, raw_token=token),
                self.application,
            )
            row.refresh_from_db()
            self.assertEqual(row.tracking_link_hash, "")
            self.assertIsNone(row.tracking_link_expires_at)

            with self.assertRaises(NotFound):
                services.exchange_tracking_link(tenant=self.tenant, raw_link=link)

            stale = services.issue_tracking_link(self.application)
            later = timezone.now() + TRACKING_LINK_TTL + datetime.timedelta(seconds=1)
            with (
                mock.patch("django.utils.timezone.now", return_value=later),
                self.assertRaises(NotFound),
            ):
                services.exchange_tracking_link(tenant=self.tenant, raw_link=stale)

    def test_exchanging_a_link_rotates_the_session_token(self) -> None:
        with tenant_context(self.tenant.id):
            old = services.issue_public_token(self.application)
            link = services.issue_tracking_link(self.application)

            _, new = services.exchange_tracking_link(tenant=self.tenant, raw_link=link)

            self.assertNotEqual(old, new)
            self.assertIsNone(services.application_for_token(tenant=self.tenant, raw_token=old))

    def test_a_link_expires_after_the_ttl(self) -> None:
        with tenant_context(self.tenant.id):
            before = timezone.now()
            services.issue_tracking_link(self.application)
            row = Application.objects.get(pk=self.application.pk)

        self.assertIsNotNone(row.tracking_link_expires_at)
        delta = row.tracking_link_expires_at - before
        self.assertLessEqual(abs(delta - TRACKING_LINK_TTL), datetime.timedelta(seconds=5))
