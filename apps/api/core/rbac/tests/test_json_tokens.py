"""Sign-in, refresh and logout for a client that is not a browser (ADR-0065).

The rule these tests hold: a response body carries a refresh token only when the request sent
credentials with the opt-in, or a refresh token of its own. The cookie's token never does, so a
script in a page cannot read it out.
"""

from __future__ import annotations

from unittest import mock

import pyotp
from django.core.cache import cache
from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from apps.school_organization.tests.factories import TEST_PASSWORD, TenantFactory, UserFactory
from core.api.throttling import AuthEndpointThrottle
from core.audit.models import AuditLog
from core.rbac.serializers import issue_token_pair
from core.rbac.tests.test_mfa import (
    CONFIRM,
    ENROLL,
    ENROLL_BODY,
    PASSWORD,
    VERIFY,
    MfaTestCase,
    enable_mfa,
)
from core.rbac.views import REFRESH_COOKIE_NAME
from core.tenancy.models import Tenant, TenantStatus

LOGIN = "/api/v1/auth/login"
REFRESH = "/api/v1/auth/refresh"
LOGOUT = "/api/v1/auth/logout"


class JsonTokenTestCase(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        # The auth throttle is keyed on the test client's one IP, across tests.
        cache.clear()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)

    def login(self, **extra):
        return self.client.post(
            LOGIN,
            {"identifier": self.user.email, "password": TEST_PASSWORD, **extra},
            format="json",
        )

    def token(self) -> str:
        return str(issue_token_pair(self.user, amr=["pwd"]))

    def post_refresh(self, body=None, *, cookie: str | None = None):
        client = APIClient()
        if cookie is not None:
            client.cookies[REFRESH_COOKIE_NAME] = cookie
        return client.post(REFRESH, body, format="json")

    def assert_live(self, raw_token: str) -> None:
        response = self.post_refresh({"refresh_token": raw_token})
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)

    def assert_ended(self, raw_token: str) -> None:
        response = self.post_refresh({"refresh_token": raw_token})
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED, response.content)


class SignInTests(JsonTokenTestCase):
    def test_opting_in_returns_the_refresh_token_and_sets_no_cookie(self) -> None:
        response = self.login(return_refresh_token=True)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        self.assertNotIn(REFRESH_COOKIE_NAME, response.cookies)
        self.assertEqual(response["Cache-Control"], "no-store")
        self.assert_live(response.json()["data"]["refresh_token"])

    def test_a_browser_sign_in_keeps_the_refresh_token_out_of_the_body(self) -> None:
        for extra in ({}, {"return_refresh_token": False}):
            with self.subTest(extra=extra):
                response = self.login(**extra)

                self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
                self.assertEqual(
                    set(response.json()["data"]), {"access_token", "expires_in", "user"}
                )
                self.assertTrue(response.cookies[REFRESH_COOKIE_NAME].value)

    def test_a_bad_flag_is_a_400_not_a_failed_login(self) -> None:
        response = self.login(return_refresh_token="maybe")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.content)
        self.assertFalse(AuditLog.objects.filter(action="auth.login.failed").exists())

    def test_a_suspended_school_is_refused_the_same(self) -> None:
        Tenant.objects.filter(pk=self.tenant.pk).update(status=TenantStatus.SUSPENDED)

        response = self.login(return_refresh_token=True)

        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED, response.content)
        self.assertEqual(response.json()["error"]["code"], "invalid_credentials")

    def test_sign_ins_are_audited_the_same(self) -> None:
        self.login(return_refresh_token=True)
        self.client.post(
            LOGIN,
            {"identifier": self.user.email, "password": "wrong", "return_refresh_token": True},
            format="json",
        )

        for action in ("auth.login.succeeded", "auth.login.failed"):
            with self.subTest(action=action):
                self.assertEqual(AuditLog.objects.filter(action=action).count(), 1)


class SecondFactorTests(MfaTestCase):
    def test_verify_returns_the_refresh_token_only_when_asked(self) -> None:
        totp = enable_mfa(self.user)

        response = self.client.post(
            VERIFY,
            {"mfa_token": self.challenge(), "code": totp.now(), "return_refresh_token": True},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        self.assertTrue(response.json()["data"]["refresh_token"])
        self.assertNotIn(REFRESH_COOKIE_NAME, response.cookies)

    def test_verify_keeps_it_in_the_cookie_by_default(self) -> None:
        totp = enable_mfa(self.user)

        response = self.verify(self.challenge(), code=totp.now())

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        self.assertNotIn("refresh_token", response.json()["data"])
        self.assertIn(REFRESH_COOKIE_NAME, response.cookies)

    def test_opting_in_at_login_still_only_challenges(self) -> None:
        enable_mfa(self.user)

        response = self.client.post(
            LOGIN,
            {
                "identifier": self.user.email,
                "password": PASSWORD,
                "return_refresh_token": True,
            },
            format="json",
        )

        self.assertEqual(set(response.json()["data"]), {"mfa_required", "mfa_token"})

    def test_confirm_never_returns_a_refresh_token(self) -> None:
        """A page script that got hold of the password could enrol and confirm."""
        access = self.login().json()["data"]["access_token"]
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
        secret = self.client.post(ENROLL, ENROLL_BODY, format="json").json()["data"]["secret"]

        response = self.client.post(
            CONFIRM,
            {"code": pyotp.TOTP(secret).now(), "return_refresh_token": True},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        self.assertNotIn("refresh_token", response.json()["data"])
        self.assertIn(REFRESH_COOKIE_NAME, response.cookies)


class RefreshTests(JsonTokenTestCase):
    def test_a_body_token_rotates_in_the_body(self) -> None:
        original = self.token()

        response = self.post_refresh({"refresh_token": original})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        self.assertNotIn(REFRESH_COOKIE_NAME, response.cookies)
        self.assertEqual(response["Cache-Control"], "no-store")
        data = response.json()["data"]
        self.assertEqual(set(data), {"access_token", "expires_in", "refresh_token"})
        self.assertNotEqual(data["refresh_token"], original)
        self.assert_ended(original)
        self.assert_live(data["refresh_token"])

    def test_the_cookies_token_is_never_returned_in_a_body(self) -> None:
        """What a script in the page could send along with the cookie it cannot read."""
        for body in (None, {}, {"return_refresh_token": True}):
            with self.subTest(body=body):
                response = self.post_refresh(body, cookie=self.token())

                self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
                self.assertEqual(set(response.json()["data"]), {"access_token", "expires_in"})
                self.assertIn(REFRESH_COOKIE_NAME, response.cookies)

    def test_an_unusable_body_never_falls_back_to_the_cookie(self) -> None:
        cookie = self.token()
        for body in (
            {"refresh_token": ""},
            {"refresh_token": None},
            {"refresh_token": {"a": 1}},
            ["refresh_token"],
            "refresh_token",
        ):
            with self.subTest(body=body):
                response = self.post_refresh(body, cookie=cookie)

                self.assertEqual(
                    response.status_code, status.HTTP_400_BAD_REQUEST, response.content
                )
                self.assertNotIn(REFRESH_COOKIE_NAME, response.cookies)
        form = APIClient()
        form.cookies[REFRESH_COOKIE_NAME] = cookie
        response = form.post(REFRESH, {"refresh_token": ""}, format="multipart")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.content)
        self.assert_live(cookie)

    def test_a_body_token_leaves_the_cookies_session_alone(self) -> None:
        cookie = self.token()

        for sent, expected in ((self.token(), 200), ("not-a-token", 401)):
            with self.subTest(sent=expected):
                response = self.post_refresh({"refresh_token": sent}, cookie=cookie)

                self.assertEqual(response.status_code, expected, response.content)
                self.assertNotIn(REFRESH_COOKIE_NAME, response.cookies)
        self.assert_live(cookie)

    def test_refusals_match_the_cookies(self) -> None:
        """Not a refresh token, an inactive user, a suspended school: one 401."""
        access = str(issue_token_pair(self.user, amr=["pwd"]).access_token)
        inactive_user = UserFactory(tenant=self.tenant)
        inactive = str(issue_token_pair(inactive_user, amr=["pwd"]))
        inactive_user.is_active = False
        inactive_user.save(update_fields=["is_active"])
        suspended_school = TenantFactory()
        suspended = str(issue_token_pair(UserFactory(tenant=suspended_school), amr=["pwd"]))
        Tenant.objects.filter(pk=suspended_school.pk).update(status=TenantStatus.SUSPENDED)

        for name, raw in (("access", access), ("inactive", inactive), ("suspended", suspended)):
            with self.subTest(token=name):
                response = self.post_refresh({"refresh_token": raw})

                self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
                self.assertEqual(response.json()["error"]["code"], "unauthenticated")

    def test_body_refreshes_spend_the_auth_throttle(self) -> None:
        with mock.patch.object(AuthEndpointThrottle, "get_rate", return_value="1/min"):
            first = self.post_refresh({"refresh_token": self.token()})
            second = self.post_refresh({"refresh_token": self.token()})

        self.assertEqual(first.status_code, status.HTTP_200_OK, first.content)
        self.assertEqual(second.status_code, status.HTTP_429_TOO_MANY_REQUESTS)


class LogoutTests(JsonTokenTestCase):
    def logout(self, body=None, *, cookie: str | None = None):
        client = APIClient()
        access = issue_token_pair(self.user, amr=["pwd"]).access_token
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
        if cookie is not None:
            client.cookies[REFRESH_COOKIE_NAME] = cookie
        return client.post(LOGOUT, body, format="json")

    def test_a_body_token_ends_that_session_and_not_the_cookies(self) -> None:
        mine, cookie = self.token(), self.token()

        response = self.logout({"refresh_token": mine}, cookie=cookie)

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.content)
        self.assertNotIn(REFRESH_COOKIE_NAME, response.cookies)
        self.assert_ended(mine)
        self.assert_live(cookie)
        self.assertEqual(AuditLog.objects.filter(action="auth.logout").count(), 1)

    def test_a_browser_logout_still_ends_the_cookies_session(self) -> None:
        cookie = self.token()

        response = self.logout(cookie=cookie)

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.content)
        self.assertEqual(response.cookies[REFRESH_COOKIE_NAME].value, "")
        self.assert_ended(cookie)
