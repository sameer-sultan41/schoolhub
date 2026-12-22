"""`GET /public/certificates:verify`: what a stranger learns from a printed code, and no more."""

from __future__ import annotations

import datetime
from unittest import mock

from django.core.cache import cache
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.certificates_documents.models import IssuedCertificate, TemplateCategory
from apps.certificates_documents.registry.services import REVOKE_KEY
from apps.certificates_documents.registry.tests.base import IssueAPITestCase
from apps.certificates_documents.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    disable_feature,
)
from core.api.throttling import CertificateVerifyThrottle
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantStatus

VERIFY = "/api/v1/public/certificates:verify"
UNKNOWN = "A" * 43


class VerifyTests(IssueAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        cache.clear()  # the throttle's counts
        self.addCleanup(cache.clear)
        self.anyone = APIClient()
        self.original = self.issued(self.approved())

    def verify(self, code: str | None = None, *, client=None, **headers):
        return (client or self.anyone).get(
            VERIFY, {"code": code or self.original.verification_code}, **headers
        )

    def shown(self, certificate: IssuedCertificate | None = None) -> dict:
        response = self.verify((certificate or self.original).verification_code)
        self.assertEqual(response.status_code, 200, response.json())
        return response.json()["data"]

    def change(self, **values) -> None:
        with tenant_context(self.tenant.id):
            IssuedCertificate.objects.filter(pk=self.original.pk).update(**values)

    def test_verify_returns_only_the_public_fields(self) -> None:
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])
        self.change(issued_at=datetime.datetime(2026, 3, 10, 20, tzinfo=datetime.UTC))

        response = self.verify()

        self.assertEqual(response.status_code, 200, response.json())
        body = response.json()
        self.assertEqual(body.keys(), {"data", "meta"})
        self.assertEqual(body["meta"].keys(), {"request_id"})
        self.assertEqual(
            body["data"],
            {
                "certificate_type": TemplateCategory.BONAFIDE,
                "holder_name": "Ayesha Khan",
                "issued_on": "2026-03-11",
                "status": "valid",
                "school_name": self.tenant.name,
            },
        )

    def test_a_duplicate_is_not_marked_as_one(self) -> None:
        copy = self.duplicated(self.original)

        self.assertEqual(self.shown(copy).keys(), self.shown().keys())
        self.assertEqual(self.shown(copy)["status"], "valid")

    def test_a_revoked_certificate_and_its_copies_are_not_valid(self) -> None:
        self.allow(REVOKE_KEY)
        copy = self.duplicated(self.original)
        # Expired as well: revoked comes first.
        self.change(expires_at=timezone.now() - datetime.timedelta(days=1))
        revoked = self.post_revoke(self.original, reason="MARKER-4410")
        self.assertEqual(revoked.status_code, 200, revoked.json())

        for certificate in (self.original, copy):
            shown = self.shown(certificate)
            self.assertEqual(shown["status"], "revoked")
            self.assertNotIn("MARKER-4410", str(shown))

    def test_expired_certificate_is_not_valid(self) -> None:
        self.change(expires_at=timezone.now() + datetime.timedelta(hours=1))
        self.assertEqual(self.shown()["status"], "valid")

        self.change(expires_at=timezone.now() - datetime.timedelta(seconds=1))
        self.assertEqual(self.shown()["status"], "expired")

    def test_verify_works_for_suspended_school_and_disabled_module(self) -> None:
        disable_feature(self.tenant, "module.certificates")
        self.tenant.status = TenantStatus.SUSPENDED
        self.tenant.save(update_fields=["status"])

        self.assertEqual(self.shown()["status"], "valid")

    def test_malformed_and_unknown_codes_answer_the_same(self) -> None:
        code = self.original.verification_code
        bodies = {}
        for name, query in {
            "unknown": {"code": UNKNOWN},
            "missing": {},
            "blank": {"code": ""},
            "too short": {"code": code[:-1]},
            "too long": {"code": f"{code}A"},
            "trailing newline": {"code": f"{code}\n"},
            "NUL byte": {"code": f"{code[:-1]}\x00"},
            "another alphabet": {"code": "é" * 43},
            "an id": {"code": str(self.original.pk)},
        }.items():
            response = self.anyone.get(VERIFY, query)

            self.assertEqual(response.status_code, 404, name)
            error = response.json()["error"]
            error.pop("request_id")
            bodies[name] = error
        for name, error in bodies.items():
            self.assertEqual(error, bodies["unknown"], name)

    def test_no_answer_may_be_stored(self) -> None:
        for response in (self.verify(), self.verify(UNKNOWN)):
            self.assertIn("no-store", response.headers["Cache-Control"])

    @override_settings(ALLOWED_HOSTS=["*"])
    def test_the_callers_own_school_changes_nothing(self) -> None:
        other = TenantFactory()
        stranger = UserFactory(tenant=other)
        signed_in = APIClient()
        authenticate(signed_in, stranger)
        expected = self.shown()

        for name, response in {
            "bearer token": self.verify(client=self.bearer_client(stranger)),
            "session": self.verify(client=signed_in),
            "invalid token": self.verify(HTTP_AUTHORIZATION="Bearer not-a-token"),
            "tenant header": self.verify(HTTP_X_TENANT_SLUG=other.slug),
            "host": self.verify(HTTP_HOST=f"{other.slug}.example.com"),
        }.items():
            self.assertEqual(response.status_code, 200, name)
            self.assertEqual(response.json()["data"], expected, name)

    def test_verify_has_its_own_throttle_bucket(self) -> None:
        rates = {**CertificateVerifyThrottle.THROTTLE_RATES, "certificate_verify": "1/min"}
        with mock.patch.object(CertificateVerifyThrottle, "THROTTLE_RATES", rates):
            first = self.verify()
            second = self.verify(UNKNOWN)
            elsewhere = self.verify(REMOTE_ADDR="198.51.100.7")

        self.assertEqual(
            [first.status_code, second.status_code, elsewhere.status_code], [200, 429, 200]
        )
        self.assertIn("no-store", second.headers["Cache-Control"])
