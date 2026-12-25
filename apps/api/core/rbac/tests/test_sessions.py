"""Ending sessions: ``revoke_refresh_tokens``, and a password change (ADR-0065)."""

from __future__ import annotations

from django.core.cache import cache
from rest_framework import status
from rest_framework.test import APIClient, APITestCase
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

from apps.school_organization.tests.factories import TEST_PASSWORD, TenantFactory, UserFactory
from core.rbac.serializers import issue_token_pair
from core.rbac.sessions import revoke_refresh_tokens
from core.rbac.views import REFRESH_COOKIE_NAME

REFRESH_URL = "/api/v1/auth/refresh"
CHANGE_URL = "/api/v1/auth/change-password"
NEW_PASSWORD = "a-new-pass-123456"


class RevokeRefreshTokensTests(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        cache.clear()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)

    def refresh(self, raw_token: str):
        self.client.cookies[REFRESH_COOKIE_NAME] = raw_token
        return self.client.post(REFRESH_URL)

    def test_revoke_refresh_tokens_covers_a_rotated_token(self) -> None:
        original = str(RefreshToken.for_user(self.user))
        rotated_response = self.refresh(original)
        self.assertEqual(rotated_response.status_code, status.HTTP_200_OK)
        rotated = rotated_response.cookies[REFRESH_COOKIE_NAME].value
        self.assertNotEqual(rotated, original)

        revoke_refresh_tokens(self.user.id)

        self.assertEqual(self.refresh(rotated).status_code, status.HTTP_401_UNAUTHORIZED)

    def test_revoke_refresh_tokens_leaves_other_users_alone(self) -> None:
        other = UserFactory(tenant=self.tenant)
        others_token = str(RefreshToken.for_user(other))
        RefreshToken.for_user(self.user)

        revoke_refresh_tokens(self.user.id)

        self.assertEqual(self.refresh(others_token).status_code, status.HTTP_200_OK)


class PasswordChangeEndsOtherSessionsTests(APITestCase):
    """Every client here is its own cookie jar, as every device is."""

    def setUp(self) -> None:
        super().setUp()
        cache.clear()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)

    def sign_in(self, user=None) -> RefreshToken:
        return issue_token_pair(user or self.user, amr=["pwd"])

    def change(
        self,
        session: RefreshToken,
        *,
        cookie: str | None = None,
        current: str = TEST_PASSWORD,
        **body: str,
    ):
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {session.access_token}")
        if cookie is not None:
            client.cookies[REFRESH_COOKIE_NAME] = cookie
        return client.post(
            CHANGE_URL,
            {"current_password": current, "new_password": NEW_PASSWORD, **body},
            format="json",
        )

    def rotate(self, raw_token: str):
        return APIClient().post(REFRESH_URL, {"refresh_token": raw_token}, format="json")

    def assert_live(self, raw_token: str) -> None:
        self.assertEqual(self.rotate(raw_token).status_code, status.HTTP_200_OK)

    def assert_ended(self, raw_token: str) -> None:
        self.assertEqual(self.rotate(raw_token).status_code, status.HTTP_401_UNAUTHORIZED)

    def test_a_browser_keeps_its_session_and_every_other_one_ends(self) -> None:
        mine, other = self.sign_in(), self.sign_in()

        response = self.change(mine, cookie=str(mine))

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.content)
        self.assertEqual(response.content, b"")
        self.assert_ended(str(other))
        self.assert_live(response.cookies[REFRESH_COOKIE_NAME].value)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password(NEW_PASSWORD))

    def test_a_json_client_keeps_its_session_and_every_other_one_ends(self) -> None:
        mine, other = self.sign_in(), self.sign_in()

        response = self.change(mine, refresh_token=str(mine))

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        self.assertNotIn(REFRESH_COOKIE_NAME, response.cookies)
        self.assertEqual(response["Cache-Control"], "no-store")
        data = response.json()["data"]
        self.assertEqual(set(data), {"access_token", "expires_in", "refresh_token"})
        self.assert_ended(str(other))
        self.assert_live(data["refresh_token"])

    def test_a_stolen_copy_of_the_kept_token_ends_too(self) -> None:
        mine = self.sign_in()

        self.change(mine, cookie=str(mine))

        self.assert_ended(str(mine))

    def test_a_token_a_thief_already_rotated_ends(self) -> None:
        mine = self.sign_in()
        stolen = self.rotate(str(mine)).json()["data"]["refresh_token"]

        response = self.change(mine, cookie=str(mine))

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.content)
        self.assertNotIn(REFRESH_COOKIE_NAME, response.cookies)
        self.assert_ended(stolen)

    def test_without_a_refresh_token_every_session_ends(self) -> None:
        mine, other = self.sign_in(), self.sign_in()

        response = self.change(mine)

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.content)
        self.assertNotIn(REFRESH_COOKIE_NAME, response.cookies)
        self.assert_ended(str(mine))
        self.assert_ended(str(other))

    def test_another_users_token_renews_nothing_and_is_left_alone(self) -> None:
        mine = self.sign_in()
        theirs = self.sign_in(UserFactory(tenant=self.tenant))

        for body in ({"cookie": str(theirs)}, {"refresh_token": str(theirs)}):
            with self.subTest(sent_as=next(iter(body))):
                self.user.set_password(TEST_PASSWORD)
                self.user.save(update_fields=["password"])

                response = self.change(mine, **body)

                self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
                self.assertNotIn(REFRESH_COOKIE_NAME, response.cookies)
        self.assert_ended(str(mine))
        self.assert_live(str(theirs))

    def test_an_access_token_is_not_a_refresh_token(self) -> None:
        mine = self.sign_in()

        response = self.change(mine, refresh_token=str(mine.access_token))

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.content)
        self.assert_ended(str(mine))

    def test_a_refused_change_ends_nothing(self) -> None:
        mine, other = self.sign_in(), self.sign_in()

        response = self.change(mine, cookie=str(mine), current="not-the-password")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.content)
        self.assert_live(str(mine))
        self.assert_live(str(other))

    def test_a_blank_body_token_is_refused_and_never_falls_back_to_the_cookie(self) -> None:
        mine = self.sign_in()

        response = self.change(mine, cookie=str(mine), refresh_token="")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.content)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password(TEST_PASSWORD))
        self.assert_live(str(mine))

    def test_the_renewed_session_keeps_its_factors(self) -> None:
        mine = issue_token_pair(self.user, amr=["pwd", "otp"])

        response = self.change(mine, refresh_token=str(mine))

        access = AccessToken(response.json()["data"]["access_token"])
        self.assertEqual(access["amr"], ["pwd", "otp"])
