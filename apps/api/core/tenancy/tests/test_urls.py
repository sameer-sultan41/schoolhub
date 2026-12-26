"""Dashboard links are built from settings alone."""

from __future__ import annotations

from django.test import SimpleTestCase, override_settings

from core.tenancy.urls import platform_app_url


@override_settings(
    PLATFORM_DOMAIN="schools.example", DASHBOARD_URL_SCHEME="https", DASHBOARD_URL_PORT=""
)
class PlatformAppUrlTests(SimpleTestCase):
    def test_platform_app_url_ignores_request_host(self) -> None:
        self.assertEqual(platform_app_url("/verify/abc"), "https://app.schools.example/verify/abc")

    @override_settings(DASHBOARD_URL_SCHEME="http", DASHBOARD_URL_PORT="3000")
    def test_a_configured_port_is_included(self) -> None:
        self.assertEqual(platform_app_url("/verify"), "http://app.schools.example:3000/verify")

    def test_a_path_without_a_leading_slash_is_refused(self) -> None:
        with self.assertRaises(ValueError):
            platform_app_url("verify")
