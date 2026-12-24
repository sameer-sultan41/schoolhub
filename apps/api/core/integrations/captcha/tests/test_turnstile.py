"""The Turnstile adapter and `require_captcha`: what is sent, and that every doubt fails closed.

Most tests replace `turnstile._post_json`; `TurnstileTransportTests` replace
`http.client.HTTPSConnection` instead, so the real transport code runs. No test reaches Cloudflare.
"""

from __future__ import annotations

import json
import uuid
from unittest import mock

from django.core.cache import cache
from django.test import SimpleTestCase, override_settings

from core.integrations.captcha.base import CaptchaFailed, CaptchaResult
from core.integrations.captcha.fake import FakeCaptchaVerifier
from core.integrations.captcha.registry import require_captcha
from core.integrations.captcha.testing import fake_captcha_token
from core.integrations.captcha.turnstile import TurnstileVerifier

VERIFY_URL = "https://verify.test/turnstile/v0/siteverify"
KEY = uuid.UUID("11111111-2222-3333-4444-555555555555")
POST = "core.integrations.captcha.turnstile._post_json"
GET_VERIFIER = "core.integrations.captcha.registry.get_verifier"


def _success(**overrides: object) -> dict[str, object]:
    return {
        "success": True,
        "hostname": "school.test",
        "action": "admissions-apply",
        "error-codes": [],
        **overrides,
    }


@override_settings(TURNSTILE_SECRET_KEY="test-secret-value", TURNSTILE_VERIFY_URL=VERIFY_URL)
class TurnstileVerifierTests(SimpleTestCase):
    def test_turnstile_posts_secret_response_remoteip(self) -> None:
        with mock.patch(POST, return_value=_success()) as post:
            result = TurnstileVerifier().verify(
                token="tok", remote_ip="203.0.113.9", idempotency_key=KEY
            )

        post.assert_called_once()
        url, payload = post.call_args.args[:2]
        self.assertEqual(url, VERIFY_URL)
        self.assertEqual(
            payload,
            {
                "secret": "test-secret-value",
                "response": "tok",
                "remoteip": "203.0.113.9",
                "idempotency_key": str(KEY),
            },
        )
        self.assertEqual(
            result,
            CaptchaResult(
                ok=True, error_codes=(), hostname="school.test", action="admissions-apply"
            ),
        )

    def test_turnstile_omits_remoteip_when_unknown(self) -> None:
        with mock.patch(POST, return_value=_success()) as post:
            TurnstileVerifier().verify(token="tok", remote_ip=None, idempotency_key=KEY)

        self.assertNotIn("remoteip", post.call_args.args[1])

    def test_turnstile_failure_carries_the_error_codes(self) -> None:
        body = {"success": False, "error-codes": ["timeout-or-duplicate"]}
        with mock.patch(POST, return_value=body):
            result = TurnstileVerifier().verify(token="tok", remote_ip=None, idempotency_key=KEY)

        self.assertFalse(result.ok)
        self.assertEqual(result.error_codes, ("timeout-or-duplicate",))

    def test_turnstile_network_error_fails_closed(self) -> None:
        with mock.patch(POST, side_effect=TimeoutError("timed out")):
            result = TurnstileVerifier().verify(token="tok", remote_ip=None, idempotency_key=KEY)

        self.assertFalse(result.ok)
        self.assertEqual(result.error_codes, ("internal-error",))

    def test_turnstile_unreadable_response_fails_closed(self) -> None:
        with mock.patch(POST, side_effect=ValueError("not json")):
            result = TurnstileVerifier().verify(token="tok", remote_ip=None, idempotency_key=KEY)

        self.assertFalse(result.ok)
        self.assertEqual(result.error_codes, ("internal-error",))

    def test_turnstile_success_without_boolean_true_is_not_ok(self) -> None:
        with mock.patch(POST, return_value=_success(success="true")):
            result = TurnstileVerifier().verify(token="tok", remote_ip=None, idempotency_key=KEY)

        self.assertFalse(result.ok)

    def test_turnstile_oversized_token_fails_without_a_network_call(self) -> None:
        with mock.patch(POST) as post:
            result = TurnstileVerifier().verify(
                token="x" * 2049, remote_ip=None, idempotency_key=KEY
            )

        post.assert_not_called()
        self.assertFalse(result.ok)
        self.assertEqual(result.error_codes, ("invalid-input-response",))


class RequireCaptchaTests(SimpleTestCase):
    def _require(self, result: CaptchaResult | None, **overrides: object) -> None:
        verifier = mock.Mock(provider="turnstile", single_use_tokens=False)
        if result is not None:
            verifier.verify.return_value = result
        kwargs: dict[str, object] = {
            "token": "tok",
            "remote_ip": None,
            "expected_hosts": {"school.test"},
            "expected_action": "admissions-apply",
            "idempotency_key": KEY,
        }
        kwargs.update(overrides)
        with mock.patch(GET_VERIFIER, return_value=verifier):
            require_captcha(**kwargs)  # type: ignore[arg-type]

    def test_require_captcha_accepts_a_matching_success(self) -> None:
        self._require(CaptchaResult(True, (), "school.test", "admissions-apply"))

    def test_require_captcha_rejects_hostname_mismatch(self) -> None:
        with self.assertRaises(CaptchaFailed):
            self._require(CaptchaResult(True, (), "evil.test", "admissions-apply"))

    def test_require_captcha_rejects_action_mismatch(self) -> None:
        with self.assertRaises(CaptchaFailed):
            self._require(
                CaptchaResult(True, (), "school.test", "admissions-apply"),
                expected_action="admissions-enquiry",
            )

    def test_require_captcha_rejects_a_success_with_no_action(self) -> None:
        # The shape Cloudflare's always-pass test secret returns: success, no action.
        with self.assertRaises(CaptchaFailed):
            self._require(CaptchaResult(True, (), "school.test", None))

    def test_require_captcha_rejects_a_success_with_no_hostname(self) -> None:
        with self.assertRaises(CaptchaFailed):
            self._require(CaptchaResult(True, (), None, "admissions-apply"))

    def test_require_captcha_rejects_a_failed_verification(self) -> None:
        with self.assertRaises(CaptchaFailed):
            self._require(CaptchaResult(False, ("timeout-or-duplicate",), None, None))

    def test_require_captcha_missing_token(self) -> None:
        for token in (None, ""):
            with self.subTest(token=token), self.assertRaises(CaptchaFailed):
                self._require(None, token=token)

    def test_captcha_failed_is_a_400_with_its_own_code(self) -> None:
        error = CaptchaFailed()
        self.assertEqual(error.status_code, 400)
        self.assertEqual(error.default_code, "captcha_failed")


@override_settings(CAPTCHA_PROVIDER="turnstile")
class TokenClaimTests(SimpleTestCase):
    def test_a_token_is_refused_under_a_second_key_before_siteverify(self) -> None:
        cache.clear()
        # Siteverify accepts everything here, as it can for requests sent close together.
        accept = CaptchaResult(True, (), "school.test", "admissions-apply")
        with mock.patch.object(TurnstileVerifier, "verify", return_value=accept) as verify:

            def require(key: uuid.UUID) -> None:
                require_captcha(
                    token="claimed-once",
                    remote_ip=None,
                    expected_hosts={"school.test"},
                    expected_action="admissions-apply",
                    idempotency_key=key,
                )

            require(KEY)
            require(KEY)  # a retry of the same request
            with self.assertRaises(CaptchaFailed):
                require(uuid.uuid4())

        self.assertEqual(verify.call_count, 2)


@override_settings(CAPTCHA_PROVIDER="fake")
class FakeCaptchaVerifierTests(SimpleTestCase):
    def _require(self, token: str, **overrides: object) -> None:
        kwargs: dict[str, object] = {
            "token": token,
            "remote_ip": None,
            "expected_hosts": {"school.test"},
            "expected_action": "admissions-apply",
            "idempotency_key": KEY,
        }
        kwargs.update(overrides)
        require_captcha(**kwargs)  # type: ignore[arg-type]

    def test_fake_verifier_tokens(self) -> None:
        fake = FakeCaptchaVerifier()
        ok = fake.verify(
            token="pass:admissions-apply@school.test", remote_ip=None, idempotency_key=KEY
        )
        self.assertEqual(ok, CaptchaResult(True, (), "school.test", "admissions-apply"))
        spent = fake.verify(token="spent", remote_ip=None, idempotency_key=KEY)
        self.assertEqual((spent.ok, spent.error_codes), (False, ("timeout-or-duplicate",)))
        for token in ("whatever", "pass", "pass:", "pass:admissions-apply", "pass:@school.test"):
            with self.subTest(token=token):
                other = fake.verify(token=token, remote_ip=None, idempotency_key=KEY)
                self.assertEqual(
                    (other.ok, other.error_codes), (False, ("invalid-input-response",))
                )

    def test_fake_token_helper_builds_a_token_the_fake_accepts(self) -> None:
        token = fake_captcha_token("admissions-apply", "school.test")

        self.assertEqual(token, "pass:admissions-apply@school.test")
        self._require(token)

    def test_a_single_use_token_redeems_for_one_idempotency_key(self) -> None:
        token = fake_captcha_token("admissions-apply", "school.test", single_use=str(uuid.uuid4()))

        self._require(token)
        self._require(token)

        with self.assertRaises(CaptchaFailed):
            self._require(token, idempotency_key=uuid.uuid4())

    def test_the_fake_runs_the_same_scope_checks_as_a_real_provider(self) -> None:
        for token in (
            fake_captcha_token("admissions-apply", "evil.test"),
            fake_captcha_token("admissions-enquiry", "school.test"),
            "pass",
            "spent",
        ):
            with self.subTest(token=token), self.assertRaises(CaptchaFailed):
                self._require(token)


def _connection(*, status: int = 200, body: bytes = b"{}") -> mock.MagicMock:
    connection = mock.MagicMock()
    response = connection.getresponse.return_value
    response.status = status
    response.read.return_value = body
    return connection


HTTPS = "core.integrations.captcha.turnstile.http.client.HTTPSConnection"


@override_settings(TURNSTILE_SECRET_KEY="test-secret-value", TURNSTILE_VERIFY_URL=VERIFY_URL)
class TurnstileTransportTests(SimpleTestCase):
    """The real `_post_json` runs; only the socket-level connection class is replaced."""

    def _verify(self) -> CaptchaResult:
        return TurnstileVerifier().verify(token="tok", remote_ip=None, idempotency_key=KEY)

    def test_transport_200_json_body_is_parsed(self) -> None:
        connection = _connection(body=json.dumps(_success()).encode())
        with mock.patch(HTTPS, return_value=connection) as connection_class:
            result = self._verify()

        self.assertTrue(result.ok)
        self.assertEqual(result.hostname, "school.test")
        connection_class.assert_called_once()
        self.assertEqual(
            connection.request.call_args.args[:2], ("POST", "/turnstile/v0/siteverify")
        )
        connection.close.assert_called_once()

    def test_transport_500_fails_closed(self) -> None:
        connection = _connection(status=500, body=json.dumps(_success()).encode())
        with mock.patch(HTTPS, return_value=connection):
            result = self._verify()

        self.assertFalse(result.ok)
        self.assertEqual(result.error_codes, ("internal-error",))
        connection.close.assert_called_once()

    def test_transport_non_object_json_fails_closed(self) -> None:
        with mock.patch(HTTPS, return_value=_connection(body=b"[true]")):
            result = self._verify()

        self.assertFalse(result.ok)
        self.assertEqual(result.error_codes, ("internal-error",))

    def test_transport_socket_timeout_fails_closed(self) -> None:
        connection = _connection()
        connection.getresponse.side_effect = TimeoutError("timed out")
        with mock.patch(HTTPS, return_value=connection):
            result = self._verify()

        self.assertFalse(result.ok)
        self.assertEqual(result.error_codes, ("internal-error",))
        connection.close.assert_called_once()
