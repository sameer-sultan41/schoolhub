"""Asking for a certificate has its own limit, and reading does not share it."""

from __future__ import annotations

from unittest import mock

from django.core.cache import cache

from apps.certificates_documents.my_certificates.tests.base import (
    MY_CERTIFICATES,
    OPTIONS,
    PortalAPITestCase,
)
from core.api.throttling import CertificateRequestThrottle


class RequestThrottleTests(PortalAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        cache.clear()
        self.addCleanup(cache.clear)
        rates = {**CertificateRequestThrottle.THROTTLE_RATES, "certificate_request": "1/min"}
        patched = mock.patch.object(CertificateRequestThrottle, "THROTTLE_RATES", rates)
        patched.start()
        self.addCleanup(patched.stop)

    def test_asking_again_is_refused_while_the_other_routes_answer(self) -> None:
        # Reading first spends nothing from the bucket.
        self.assertEqual(self.portal.get(MY_CERTIFICATES).status_code, 200)
        first = self.ask(self.requestable())
        self.assertEqual(first.status_code, 201, first.json())

        self.assertEqual(self.ask(self.requestable()).status_code, 429)

        document_id = first.json()["data"]["id"]
        for response in (
            self.portal.get(MY_CERTIFICATES),
            self.portal.get(OPTIONS, {"student": self.student.pk}),
            self.portal.get(f"{MY_CERTIFICATES}/{document_id}"),
            self.drop(document_id),
        ):
            self.assertEqual(response.status_code, 200, response.json())

    def test_the_limit_is_per_user(self) -> None:
        other_parent = self.bearer_client(self.guardian_of(self.student))
        self.assertEqual(self.ask(self.requestable()).status_code, 201)

        response = self.ask(self.requestable(), client=other_parent)

        self.assertEqual(response.status_code, 201, response.json())
