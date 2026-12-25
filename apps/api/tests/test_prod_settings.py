"""`config.settings.prod` refuses to boot without each setting production requires."""

from __future__ import annotations

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.test import SimpleTestCase

from tests.prod_settings import PROD_REQUIRED_ENV, load_prod_settings


class ProductionRequiredSettingsTests(SimpleTestCase):
    def test_the_shared_environment_boots(self) -> None:
        prod = load_prod_settings()
        self.assertEqual(prod.WEBSITE_CNAME_TARGET, PROD_REQUIRED_ENV["WEBSITE_CNAME_TARGET"])

    def test_each_required_variable_is_required(self) -> None:
        # Every other variable is present, so the refusal can only come from this one.
        for name in PROD_REQUIRED_ENV:
            with self.subTest(missing=name), self.assertRaises(ImproperlyConfigured):
                load_prod_settings(**{name: None})

    def test_an_empty_cname_target_is_refused(self) -> None:
        with self.assertRaises(ImproperlyConfigured):
            load_prod_settings(WEBSITE_CNAME_TARGET="")

    def test_mail_goes_to_the_configured_relay_over_tls(self) -> None:
        # An environment naming the console backend must not switch real mail off.
        prod = load_prod_settings(EMAIL_BACKEND="django.core.mail.backends.console.EmailBackend")
        self.assertEqual(prod.EMAIL_BACKEND, "django.core.mail.backends.smtp.EmailBackend")
        self.assertEqual(prod.EMAIL_HOST, PROD_REQUIRED_ENV["EMAIL_HOST"])
        self.assertEqual(prod.DEFAULT_FROM_EMAIL, PROD_REQUIRED_ENV["DEFAULT_FROM_EMAIL"])
        self.assertTrue(prod.EMAIL_USE_TLS)
        self.assertGreater(prod.EMAIL_TIMEOUT, 0)

    def test_an_empty_mail_setting_is_refused(self) -> None:
        names = ("EMAIL_HOST", "EMAIL_HOST_USER", "EMAIL_HOST_PASSWORD", "DEFAULT_FROM_EMAIL")
        for name in names:
            with self.subTest(empty=name), self.assertRaises(ImproperlyConfigured):
                load_prod_settings(**{name: ""})

    def test_an_empty_dashboard_client_ip_key_list_is_refused(self) -> None:
        with self.assertRaises(ImproperlyConfigured):
            load_prod_settings(DASHBOARD_CLIENT_IP_SECRETS="")

    def test_a_short_dashboard_client_ip_key_is_refused(self) -> None:
        minimum = settings.DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH
        with self.assertRaises(ImproperlyConfigured):
            load_prod_settings(DASHBOARD_CLIENT_IP_SECRETS=f"{'n' * minimum},{'o' * (minimum - 1)}")

    def test_a_key_of_the_minimum_length_boots(self) -> None:
        minimum = settings.DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH
        prod = load_prod_settings(DASHBOARD_CLIENT_IP_SECRETS="k" * minimum)
        self.assertEqual(prod.DASHBOARD_CLIENT_IP_SECRETS, ["k" * minimum])

    def test_padded_keys_are_stripped(self) -> None:
        minimum = settings.DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH
        new, old = "n" * minimum, "o" * minimum
        prod = load_prod_settings(DASHBOARD_CLIENT_IP_SECRETS=f"{new}\n, {old} ")
        self.assertEqual(prod.DASHBOARD_CLIENT_IP_SECRETS, [new, old])
