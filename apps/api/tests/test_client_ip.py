"""`client_ip` trusts the dashboard's forwarded client IP only when it is signed and fresh."""

from __future__ import annotations

import hashlib
import hmac
from unittest import mock

from django.conf import settings
from django.core.cache import cache
from django.http import HttpRequest
from django.test import RequestFactory, SimpleTestCase, override_settings
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory
from rest_framework.views import APIView

from config.settings import base
from core.api.client_ip import client_ip, signed_client_ip
from core.api.throttling import AuthEndpointThrottle

NOW = 1_700_000_000
NEW_KEY = "n" * settings.DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH
OLD_KEY = "o" * settings.DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH
REMOTE = "10.0.0.9"
FORWARDED = "203.0.113.7"


def sign(ip: str, key: str = NEW_KEY, t: int | str = NOW) -> str:
    v1 = hmac.new(key.encode(), f"{t}.{ip}".encode(), hashlib.sha256).hexdigest()
    return f"t={t},v1={v1}"


def signed_headers(ip: str = FORWARDED, signature: str | None = None) -> dict[str, str]:
    return {
        "HTTP_X_SCHOOLHUB_CLIENT_IP": ip,
        "HTTP_X_SCHOOLHUB_CLIENT_IP_SIG": signature if signature is not None else sign(ip),
    }


class EchoClientIpView(APIView):
    """Returns `client_ip(request)`, so a raise inside it would surface as a 500."""

    authentication_classes = ()
    permission_classes = (AllowAny,)
    throttle_classes = ()

    def get(self, request: Request) -> Response:
        return Response({"ip": client_ip(request)})


@override_settings(DASHBOARD_CLIENT_IP_SECRETS=[NEW_KEY, OLD_KEY])
@mock.patch("core.api.client_ip.time.time", return_value=float(NOW))
class SignedClientIpTests(SimpleTestCase):
    def through_view(self, headers: dict[str, str]) -> tuple[int, object]:
        request = APIRequestFactory().get("/echo", REMOTE_ADDR=REMOTE, **headers)
        response = EchoClientIpView.as_view()(request)
        return response.status_code, response.data.get("ip")

    def test_uses_the_forwarded_ip_when_the_signature_is_valid(self, _time: mock.Mock) -> None:
        self.assertEqual(self.through_view(signed_headers()), (200, FORWARDED))

    def test_falls_back_when_the_signature_or_its_format_is_off(self, _time: mock.Mock) -> None:
        cases = {
            "wrong signature": signed_headers(signature=sign("198.51.100.1")),
            "61 s old": signed_headers(signature=sign(FORWARDED, t=NOW - 61)),
            "61 s in the future": signed_headers(signature=sign(FORWARDED, t=NOW + 61)),
            "signature header missing": {"HTTP_X_SCHOOLHUB_CLIENT_IP": FORWARDED},
            "ip header missing": {"HTTP_X_SCHOOLHUB_CLIENT_IP_SIG": sign(FORWARDED)},
            "ip not an address": signed_headers(ip="not-an-ip"),
            "malformed": signed_headers(signature="v1=abc"),
            "v1 non-ascii": signed_headers(signature=f"t={NOW},v1=\u00e9{'a' * 63}"),
            "v1 63 hex": signed_headers(signature=f"t={NOW},v1={'a' * 63}"),
            "v1 65 hex": signed_headers(signature=f"t={NOW},v1={'a' * 65}"),
            "t non-numeric": signed_headers(signature=f"t=abc,v1={'a' * 64}"),
            "t 13 digits": signed_headers(signature=f"t={'1' * 13},v1={'a' * 64}"),
            # The right time and a valid HMAC: only the 12-digit bound refuses it.
            "t 0-padded, 13 digits": signed_headers(signature=sign(FORWARDED, t=f"{NOW:013d}")),
            "t non-ascii digits": signed_headers(signature=f"t=\u0661\u0662\u0663,v1={'a' * 64}"),
        }
        for label, headers in cases.items():
            with self.subTest(label):
                self.assertEqual(self.through_view(headers), (200, REMOTE))

    # override_settings bypasses key_list() (which already drops empties), so the empty key
    # reaches signed_client_ip; only its own filter keeps a keyless signature out.
    @override_settings(DASHBOARD_CLIENT_IP_SECRETS=[""])
    def test_ignores_the_headers_when_only_an_empty_key_is_configured(
        self, _time: mock.Mock
    ) -> None:
        headers = signed_headers(signature=sign(FORWARDED, key=""))
        request = RequestFactory().get("/", REMOTE_ADDR=REMOTE, **headers)
        self.assertIsNone(signed_client_ip(request))
        self.assertEqual(client_ip(request), REMOTE)

    def test_logs_a_rejected_signature_without_key_or_ip(self, _time: mock.Mock) -> None:
        headers = signed_headers(signature=sign(FORWARDED, key="x" * 32))
        request = RequestFactory().get("/", REMOTE_ADDR=REMOTE, **headers)
        with self.assertLogs("core.api.client_ip", "WARNING") as logs:
            self.assertIsNone(signed_client_ip(request))
        output = "\n".join(logs.output)
        self.assertIn("mismatch", output)
        self.assertNotIn(FORWARDED, output)
        self.assertNotIn(NEW_KEY, output)

    def test_accepts_a_signature_under_the_second_old_key(self, _time: mock.Mock) -> None:
        headers = signed_headers(signature=sign(FORWARDED, key=OLD_KEY))
        request = RequestFactory().get("/", REMOTE_ADDR=REMOTE, **headers)
        self.assertEqual(client_ip(request), FORWARDED)

    def test_rejects_a_key_not_in_the_list(self, _time: mock.Mock) -> None:
        other = "x" * settings.DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH
        headers = signed_headers(signature=sign(FORWARDED, key=other))
        request = RequestFactory().get("/", REMOTE_ADDR=REMOTE, **headers)
        self.assertEqual(client_ip(request), REMOTE)

    @override_settings(DASHBOARD_CLIENT_IP_SECRETS=["schoolhub-client-ip-test-vector-key-01"])
    def test_the_shared_hmac_vector(self, _time: mock.Mock) -> None:
        # The same vector as apps/dashboard/src/lib/__tests__/client-ip-signature.test.ts,
        # verified by the production code at the vector's own time (NOW is 1_700_000_000).
        signature = (
            "t=1700000000,v1=2d116cf9bf1c28f3c9c5915d7bc52f9155b649d66c636bc525185d5ef90b72ee"
        )
        request = RequestFactory().get(
            "/", REMOTE_ADDR=REMOTE, **signed_headers("203.0.113.7", signature)
        )
        self.assertEqual(signed_client_ip(request), "203.0.113.7")


class KeyListTests(SimpleTestCase):
    def test_strips_padded_keys_and_drops_empties(self) -> None:
        # A secret pasted with a trailing newline, or written "new, old", must still verify.
        environ = {"DASHBOARD_CLIENT_IP_SECRETS": f" {NEW_KEY}\n, {OLD_KEY} ,,"}
        with mock.patch.object(base.env, "ENVIRON", environ):
            raw = base.env.list("DASHBOARD_CLIENT_IP_SECRETS", default=[])
            self.assertEqual(base.key_list(raw), [NEW_KEY, OLD_KEY])


@override_settings(DASHBOARD_CLIENT_IP_SECRETS=[NEW_KEY])
@mock.patch("core.api.client_ip.time.time", return_value=float(NOW))
class AuthThrottleForwardedIpTests(SimpleTestCase):
    def setUp(self) -> None:
        cache.clear()

    def request_from(self, ip: str) -> HttpRequest:
        return RequestFactory().post(
            "/", REMOTE_ADDR=REMOTE, HTTP_X_FORWARDED_FOR=REMOTE, **signed_headers(ip)
        )

    def test_keys_separate_buckets_per_forwarded_ip(self, _time: mock.Mock) -> None:
        throttle = AuthEndpointThrottle()
        first, second = self.request_from("203.0.113.7"), self.request_from("198.51.100.1")
        self.assertNotEqual(
            throttle.get_cache_key(first, None), throttle.get_cache_key(second, None)
        )

        allowed = [AuthEndpointThrottle().allow_request(first, None) for _ in range(11)]
        self.assertEqual(allowed, [True] * 10 + [False])
        self.assertTrue(AuthEndpointThrottle().allow_request(second, None))
