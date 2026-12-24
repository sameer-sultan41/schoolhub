"""The browser preflight lets the dashboard's and the public forms' request headers through.

The dashboard calls the API cross-origin, so the browser asks first (an OPTIONS preflight)
and refuses to send any header the answer doesn't list. A header left off fails the request
before it reaches a view, which the dashboard can only report as an unreachable server.
"""

from __future__ import annotations

from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings

from apps.website_cms.tests.factories import TenantFactory, WebsiteSettingsFactory, enable_feature
from core.rbac.views import REFRESH_COOKIE_PATH
from core.tenancy.context import tenant_context

DASHBOARD_ORIGIN = "http://dashboard.test"
PLATFORM = "schools.test"


@override_settings(CORS_ALLOWED_ORIGINS=[DASHBOARD_ORIGIN], CORS_ALLOWED_ORIGIN_REGEXES=[])
class CorsPreflightTests(SimpleTestCase):
    def allowed_headers(self, requested_headers: str) -> set[str]:
        response = self.client.options(
            "/api/v1/student-attendance:bulk-mark",
            HTTP_ORIGIN=DASHBOARD_ORIGIN,
            HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST",
            HTTP_ACCESS_CONTROL_REQUEST_HEADERS=requested_headers,
        )
        self.assertEqual(response.headers["Access-Control-Allow-Origin"], DASHBOARD_ORIGIN)
        value = response.headers["Access-Control-Allow-Headers"]
        return {header.strip().lower() for header in value.split(",")}

    def test_the_idempotency_key_header_is_allowed(self) -> None:
        allowed = self.allowed_headers("authorization, content-type, idempotency-key")

        self.assertIn("idempotency-key", allowed)

    def test_the_default_headers_are_extended_not_replaced(self) -> None:
        allowed = self.allowed_headers("authorization, content-type")

        self.assertLessEqual({"accept", "authorization", "content-type"}, allowed)


@override_settings(PLATFORM_DOMAIN=PLATFORM)
class PublicAdmissionsPreflightTests(TestCase):
    """The applicant's browser sends the CAPTCHA token and the application token as headers."""

    def setUp(self) -> None:
        super().setUp()
        cache.clear()
        tenant = TenantFactory(slug="greenfield")
        enable_feature(tenant, "module.website")
        with tenant_context(tenant.id):
            WebsiteSettingsFactory(tenant=tenant, is_published=True)
        self.origin = f"https://greenfield.{PLATFORM}"

    def test_preflight_allows_token_and_captcha_headers_for_tenant_origin(self) -> None:
        response = self.client.options(
            "/api/v1/public/admissions/application",
            HTTP_ORIGIN=self.origin,
            HTTP_ACCESS_CONTROL_REQUEST_METHOD="PATCH",
            HTTP_ACCESS_CONTROL_REQUEST_HEADERS=(
                "content-type, x-tenant-slug, x-application-token, cf-turnstile-response"
            ),
        )

        self.assertEqual(response.headers["Access-Control-Allow-Origin"], self.origin)
        value = response.headers["Access-Control-Allow-Headers"]
        allowed = {header.strip().lower() for header in value.split(",")}
        self.assertLessEqual({"x-application-token", "cf-turnstile-response"}, allowed)
        methods = response.headers["Access-Control-Allow-Methods"]
        self.assertIn("PATCH", {method.strip() for method in methods.split(",")})

    def test_preflight_from_an_unknown_origin_gets_no_allowed_headers(self) -> None:
        response = self.client.options(
            "/api/v1/public/admissions/application",
            HTTP_ORIGIN="https://evil.example",
            HTTP_ACCESS_CONTROL_REQUEST_METHOD="PATCH",
            HTTP_ACCESS_CONTROL_REQUEST_HEADERS="content-type, x-tenant-slug, x-application-token",
        )

        self.assertNotIn("Access-Control-Allow-Origin", response.headers)
        self.assertNotIn("Access-Control-Allow-Headers", response.headers)


class RefreshCookieScopeTests(SimpleTestCase):
    """`CORS_ALLOW_CREDENTIALS` is global, so the public prefixes that grant CORS to school
    sites must never be a path the refresh cookie is sent to."""

    def test_refresh_cookie_stays_under_api_auth(self) -> None:
        self.assertTrue(
            REFRESH_COOKIE_PATH == "/api/auth" or REFRESH_COOKIE_PATH.startswith("/api/auth/"),
            REFRESH_COOKIE_PATH,
        )
