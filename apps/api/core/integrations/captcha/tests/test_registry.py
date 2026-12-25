"""Provider selection, the siteverify idempotency key, and production's refusal of the fake."""

from __future__ import annotations

import uuid
from unittest import mock

from django.core.exceptions import ImproperlyConfigured
from django.test import SimpleTestCase, override_settings

from core.integrations.captcha.fake import FakeCaptchaVerifier
from core.integrations.captcha.registry import captcha_idempotency_key, get_verifier
from core.integrations.captcha.turnstile import TurnstileVerifier
from tests.prod_settings import load_prod_settings


class GetVerifierTests(SimpleTestCase):
    @override_settings(CAPTCHA_PROVIDER="fake")
    def test_fake_provider(self) -> None:
        self.assertIsInstance(get_verifier(), FakeCaptchaVerifier)

    @override_settings(CAPTCHA_PROVIDER="turnstile")
    def test_turnstile_provider(self) -> None:
        self.assertIsInstance(get_verifier(), TurnstileVerifier)

    @override_settings(CAPTCHA_PROVIDER="hcaptcha")
    def test_unknown_provider_is_refused(self) -> None:
        with self.assertRaises(ImproperlyConfigured):
            get_verifier()


class IdempotencyKeyTests(SimpleTestCase):
    def test_captcha_idempotency_key_is_stable_uuid5(self) -> None:
        tenant = uuid.UUID("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")

        def derive(
            *,
            tenant_id: uuid.UUID = tenant,
            client_key: str = "client-key-1",
            fingerprint: str = "body-1",
        ) -> uuid.UUID:
            return captcha_idempotency_key(
                tenant_id=tenant_id, client_key=client_key, fingerprint=fingerprint
            )

        key = derive()

        self.assertEqual(key, uuid.uuid5(tenant, "client-key-1:body-1"))
        self.assertEqual(key, derive())
        self.assertNotEqual(key, derive(client_key="client-key-2"))
        self.assertNotEqual(key, derive(fingerprint="body-2"))
        self.assertNotEqual(key, derive(tenant_id=uuid.uuid4()))


class ProdSettingsTests(SimpleTestCase):
    def test_prod_settings_refuse_fake_provider(self) -> None:
        from config.settings import base

        with (
            mock.patch.object(base, "CAPTCHA_PROVIDER", "fake"),
            self.assertRaisesMessage(ImproperlyConfigured, "CAPTCHA_PROVIDER"),
        ):
            load_prod_settings()

    def test_prod_settings_require_the_turnstile_secret(self) -> None:
        with self.assertRaises(ImproperlyConfigured):
            load_prod_settings(TURNSTILE_SECRET_KEY=None)

    def test_prod_settings_use_turnstile(self) -> None:
        prod = load_prod_settings(TURNSTILE_SECRET_KEY="placeholder-turnstile-secret-not-real")

        self.assertEqual(prod.CAPTCHA_PROVIDER, "turnstile")
        self.assertEqual(prod.TURNSTILE_SECRET_KEY, "placeholder-turnstile-secret-not-real")
