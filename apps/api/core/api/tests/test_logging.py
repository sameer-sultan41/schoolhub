"""`JSONFormatter`: a request's query string, which can hold a secret, never reaches a log line."""

from __future__ import annotations

import json
import logging

from django.test import RequestFactory, SimpleTestCase

from core.api.logging import JSONFormatter

CODE = "MARKER-code-from-a-printed-certificate"


class RequestInLogLineTests(SimpleTestCase):
    def test_a_response_line_carries_the_path_without_its_query(self) -> None:
        """Shaped as Django's `log_response` writes it, with the request as an extra."""
        request = RequestFactory().get("/api/v1/public/certificates:verify", {"code": CODE})
        self.assertIn(CODE, repr(request))
        record = logging.getLogger("django.request").makeRecord(
            "django.request",
            logging.WARNING,
            __file__,
            1,
            "%s: %s",
            ("Not Found", request.path),
            None,
            extra={"status_code": 404, "request": request},
        )

        line = JSONFormatter().format(record)

        self.assertNotIn(CODE, line)
        self.assertEqual(json.loads(line)["request"], "GET /api/v1/public/certificates:verify")
