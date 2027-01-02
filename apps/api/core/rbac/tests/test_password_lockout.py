"""The per-account limit on wrong passwords (ADR-0084)."""

from __future__ import annotations

import io
from contextlib import AbstractContextManager
from datetime import timedelta
from itertools import count
from unittest import mock

from django.conf import settings
from django.contrib.auth.hashers import MD5PasswordHasher, make_password
from django.core.cache import cache
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import RequestFactory, TransactionTestCase, override_settings
from django.utils import timezone
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode
from rest_framework import status
from rest_framework.test import APITestCase

from apps.school_organization.tests.factories import (
    TEST_PASSWORD,
    TenantFactory,
    UserFactory,
    authenticate,
)
from core.audit.models import AuditLog
from core.rbac import password_lockout
from core.rbac.backends import AmbiguousPrincipal, IdentifierBackend
from core.rbac.models import User
from core.rbac.password_lockout import MAX_COUNTED_ATTEMPTS
from core.rbac.password_reset.tokens import reset_token_generator
from core.rbac.tests.link_helpers import (
    LINK_SETTINGS,
    invite,
    invited_user,
    without_app_eligibility_hooks,
)
from core.rbac.tests.test_platform_scope import platform_user
from core.tenancy.tests.concurrency import RaceMixin

LOGIN = "/api/v1/auth/login"
CHANGE = "/api/v1/auth/change-password"
RESET_CONFIRM = "/api/v1/auth/password-reset:confirm"
ACCEPT = "/api/v1/auth/invitations:accept"
WRONG = "not-the-password-1"
NEW_PASSWORD = "a-brand-new-passphrase-42"
OPERATOR_PASSWORD = "x-platform-pass-1"  # platform_user's password
LIMIT = settings.PASSWORD_MAX_FAILED_ATTEMPTS
LONGEST_LOCK = settings.PASSWORD_LOCKOUT_MAX_SECONDS


def set_failures(user: User, attempts: int, *, seconds_ago: float = 0) -> None:
    User.objects.filter(pk=user.pk).update(
        password_failed_attempts=attempts,
        password_last_failed_at=timezone.now() - timedelta(seconds=seconds_ago),
    )


def failures(user: User) -> int:
    user.refresh_from_db()
    return user.password_failed_attempts


class LockoutTestCase(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        cache.clear()
        self.addresses = count(1)
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant, email="holder@example.test")

    def next_address(self) -> str:
        """A new address for each request, so the per-address throttle never answers."""
        number = next(self.addresses)
        return f"10.0.{number // 250}.{number % 250 + 1}"

    def sign_in(self, password: str = TEST_PASSWORD, *, identifier: str | None = None):
        return self.client.post(
            LOGIN,
            {"identifier": identifier or self.user.email, "password": password},
            format="json",
            REMOTE_ADDR=self.next_address(),
        )

    def assert_refused(self, response) -> None:
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED, response.content)
        self.assertEqual(response.json()["error"]["code"], "invalid_credentials")

    def assert_signs_in(self, password: str = TEST_PASSWORD) -> None:
        response = self.sign_in(password)
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)


class SignInLockoutTests(LockoutTestCase):
    def test_ten_wrong_passwords_lock_the_account_whatever_the_address(self) -> None:
        for _ in range(LIMIT - 1):
            self.assert_refused(self.sign_in(WRONG))
        self.assertEqual(failures(self.user), LIMIT - 1)
        self.assert_refused(self.sign_in(WRONG))

        locked = self.sign_in()

        self.assert_refused(locked)
        unknown = self.sign_in(identifier="nobody@example.test")
        self.assertEqual(self.body(locked), self.body(unknown))

        set_failures(self.user, LIMIT, seconds_ago=settings.PASSWORD_LOCKOUT_SECONDS + 1)
        self.assert_signs_in()
        self.assertEqual(failures(self.user), 0)
        self.assertIsNone(self.user.password_last_failed_at)

    def body(self, response) -> dict:
        body = response.json()
        body["error"].pop("request_id")
        return body

    def test_nine_wrong_passwords_do_not_lock(self) -> None:
        set_failures(self.user, LIMIT - 1)

        self.assert_signs_in()

    def test_each_failure_after_a_lock_doubles_it_up_to_the_longest(self) -> None:
        for number, length in enumerate((60, 120, 240, 480, 900, 900)):
            attempts = LIMIT + number
            with self.subTest(attempts=attempts):
                set_failures(self.user, attempts, seconds_ago=length - 10)
                self.user.refresh_from_db()
                last_failed_at = self.user.password_last_failed_at
                self.assert_refused(self.sign_in())
                self.assert_refused(self.sign_in(WRONG))
                self.assertEqual(failures(self.user), attempts)
                self.assertEqual(self.user.password_last_failed_at, last_failed_at)

                set_failures(self.user, attempts, seconds_ago=length + 1)
                self.assert_refused(self.sign_in(WRONG))
                self.assertEqual(failures(self.user), attempts + 1)

    def test_a_very_long_run_of_failures_still_answers(self) -> None:
        for attempts, counted in ((59, 60), (MAX_COUNTED_ATTEMPTS, MAX_COUNTED_ATTEMPTS)):
            with self.subTest(attempts=attempts):
                set_failures(self.user, attempts, seconds_ago=LONGEST_LOCK + 1)

                self.assert_refused(self.sign_in(WRONG))

                self.assertEqual(failures(self.user), counted)
                self.assert_refused(self.sign_in())

    def test_a_day_without_failures_starts_the_count_again(self) -> None:
        a_day = settings.PASSWORD_FAILURE_RESET_SECONDS
        for seconds_ago, counted in ((a_day - 60, 16), (a_day + 1, 1)):
            with self.subTest(seconds_ago=seconds_ago):
                set_failures(self.user, 15, seconds_ago=seconds_ago)

                self.assert_refused(self.sign_in(WRONG))

                self.assertEqual(failures(self.user), counted)

    def test_a_lock_is_recorded_once_and_kept_though_the_sign_in_is_refused(self) -> None:
        for _ in range(LIMIT + 2):  # two of them during the lock
            self.assert_refused(self.sign_in(WRONG))

        event = AuditLog.objects.get(action="auth.password.locked")
        self.assertEqual(event.after, {"user_id": str(self.user.pk)})
        self.assertEqual(event.tenant_id, self.tenant.pk)
        self.assertEqual(AuditLog.objects.filter(action="auth.login.failed").count(), LIMIT + 2)


class HashCountTests(LockoutTestCase):
    """The time an answer takes comes from the hashing, so each path hashes once."""

    def counted_hashes(self) -> AbstractContextManager[mock.MagicMock]:
        return mock.patch.object(
            MD5PasswordHasher, "encode", autospec=True, side_effect=MD5PasswordHasher.encode
        )

    def test_every_refusal_costs_one_hash(self) -> None:
        invited_user(self.tenant, email="invited@example.test")
        UserFactory(tenant=self.tenant, email="left@example.test", is_active=False)
        locked = UserFactory(tenant=self.tenant, email="locked@example.test")
        set_failures(locked, LIMIT)
        for identifier, password in (
            ("nobody@example.test", WRONG),
            (self.user.email, WRONG),
            (locked.email, WRONG),
            (locked.email, TEST_PASSWORD),
            ("invited@example.test", WRONG),
            ("left@example.test", TEST_PASSWORD),
        ):
            with (
                self.subTest(identifier=identifier, password=password),
                self.counted_hashes() as encode,
            ):
                self.assert_refused(self.sign_in(password, identifier=identifier))
                self.assertEqual(encode.call_count, 1)


@override_settings(
    PASSWORD_HASHERS=[
        "django.contrib.auth.hashers.MD5PasswordHasher",
        "django.contrib.auth.hashers.PBKDF2PasswordHasher",
    ]
)
class HashUpgradeTests(LockoutTestCase):
    """A password stored with an older hasher moves to the current one when its holder signs in."""

    def setUp(self) -> None:
        super().setUp()
        self.old_hash = make_password(TEST_PASSWORD, hasher="pbkdf2_sha256")
        User.objects.filter(pk=self.user.pk).update(password=self.old_hash)

    def test_a_sign_in_upgrades_an_old_hash(self) -> None:
        self.assert_signs_in()

        self.user.refresh_from_db()
        self.assertTrue(self.user.password.startswith("md5$"), self.user.password)
        self.assert_signs_in()

    def test_the_right_password_during_a_lock_leaves_the_old_hash(self) -> None:
        """An upgrade during the check would lock rows out of order, before the lock is seen."""
        set_failures(self.user, LIMIT)

        self.assert_refused(self.sign_in())

        self.user.refresh_from_db()
        self.assertEqual(self.user.password, self.old_hash)


class SeveralSchoolsTests(LockoutTestCase):
    """One address with an account at two schools, signing in without naming the school."""

    def setUp(self) -> None:
        super().setUp()
        self.other = UserFactory(
            tenant=TenantFactory(), email=self.user.email, password="the-other-password-9"
        )

    def test_a_password_no_account_has_counts_against_each_unlocked_one(self) -> None:
        set_failures(self.other, LIMIT)
        inactive = UserFactory(tenant=TenantFactory(), email=self.user.email, is_active=False)

        self.assert_refused(self.sign_in(WRONG))

        self.assertEqual(
            [failures(user) for user in (self.user, self.other, inactive)], [1, LIMIT, 0]
        )

    def test_one_unlocked_match_signs_in_and_clears_only_that_account(self) -> None:
        set_failures(self.user, 3)
        set_failures(self.other, 4)

        response = self.sign_in()

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        self.assertEqual(response.json()["data"]["user"]["id"], str(self.user.pk))
        self.assertEqual((failures(self.user), failures(self.other)), (0, 4))

    def test_one_locked_match_is_refused_and_nothing_is_counted(self) -> None:
        set_failures(self.user, LIMIT)

        self.assert_refused(self.sign_in())

        self.assertEqual((failures(self.user), failures(self.other)), (LIMIT, 0))

    def test_several_matches_ask_which_school_even_when_one_is_locked(self) -> None:
        self.other.set_password(TEST_PASSWORD)
        self.other.save(update_fields=["password"])
        set_failures(self.user, LIMIT)
        set_failures(self.other, 2)

        # The sign-in view answers this refusal with the same 401, so the backend is asked.
        with self.assertRaises(AmbiguousPrincipal):
            IdentifierBackend().authenticate(None, username=self.user.email, password=TEST_PASSWORD)

        self.assertEqual((failures(self.user), failures(self.other)), (LIMIT, 2))

    def test_a_match_on_an_inactive_account_alone_counts_nothing(self) -> None:
        User.objects.filter(pk=self.user.pk).update(is_active=False)

        self.assert_refused(self.sign_in())

        self.assertEqual((failures(self.user), failures(self.other)), (0, 0))


class EndingALockTests(LockoutTestCase):
    def setUp(self) -> None:
        super().setUp()
        set_failures(self.user, LIMIT + 5)
        self.assert_refused(self.sign_in())

    def test_a_password_reset_ends_the_lock(self) -> None:
        self.user.refresh_from_db()
        response = self.client.post(
            RESET_CONFIRM,
            {
                "school": self.tenant.slug,
                "uid": urlsafe_base64_encode(force_bytes(self.user.pk)),
                "token": reset_token_generator.make_token(self.user),
                "new_password": NEW_PASSWORD,
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.content)

        self.assert_signs_in(NEW_PASSWORD)

    def test_an_accepted_invitation_ends_the_lock(self) -> None:
        """Someone who left with a locked account and is invited back."""
        without_app_eligibility_hooks(self)
        User.objects.filter(pk=self.user.pk).update(is_active=False)
        self.user.refresh_from_db()
        with self.settings(**LINK_SETTINGS):
            _, token = invite(self, self.user)
        response = self.client.post(
            ACCEPT,
            {"school": self.tenant.slug, "token": token, "password": NEW_PASSWORD},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.content)

        self.assert_signs_in(NEW_PASSWORD)

    def test_a_signed_in_holder_changes_the_password_during_a_lock_and_ends_it(self) -> None:
        authenticate(self.client, self.user)
        response = self.client.post(
            CHANGE,
            {"current_password": TEST_PASSWORD, "new_password": NEW_PASSWORD},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.content)

        self.client.credentials()
        self.assert_signs_in(NEW_PASSWORD)

    def test_an_operator_is_unlocked_by_the_command(self) -> None:
        operator = platform_user(mfa_enabled=False)
        set_failures(operator, LIMIT)
        self.assert_refused(self.sign_in(OPERATOR_PASSWORD, identifier=operator.email))

        self.unlock(operator.email)

        self.assertEqual(failures(operator), 0)
        response = self.sign_in(OPERATOR_PASSWORD, identifier=operator.email)
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        event = AuditLog.objects.get(action="auth.password.unlocked")
        self.assertEqual(event.resource_id, operator.pk)

    def test_the_command_leaves_a_schools_account_alone(self) -> None:
        with self.assertRaises(CommandError):
            self.unlock(self.user.email)

        self.assertEqual(failures(self.user), LIMIT + 5)

    def test_the_command_takes_one_recovery_flag_at_a_time(self) -> None:
        operator = platform_user()

        with self.assertRaises(CommandError):
            self.unlock(operator.email, reset_mfa=True)

        operator.refresh_from_db()
        self.assertTrue(operator.mfa_enabled)

    def unlock(self, email: str, **flags: bool) -> None:
        call_command(
            "create_platform_admin",
            email=email,
            unlock_password=True,
            stdout=io.StringIO(),
            **flags,
        )


class SignedInPasswordCheckTests(LockoutTestCase):
    """Its own limit: it neither feeds the sign-in lockout nor is stopped by it."""

    def check(self):
        return self.client.post(
            CHANGE,
            {"current_password": WRONG, "new_password": NEW_PASSWORD},
            format="json",
            REMOTE_ADDR=self.next_address(),
        )

    def test_the_eleventh_check_in_an_hour_is_429_for_that_user_only(self) -> None:
        authenticate(self.client, self.user)
        for _ in range(10):  # the `password_check` rate (tests/test_throttle_rates.py)
            self.assertEqual(self.check().status_code, status.HTTP_400_BAD_REQUEST)

        self.assertEqual(self.check().status_code, status.HTTP_429_TOO_MANY_REQUESTS)

        self.assertEqual(failures(self.user), 0)
        authenticate(self.client, UserFactory(tenant=self.tenant))
        self.assertEqual(self.check().status_code, status.HTTP_400_BAD_REQUEST)


class ConcurrentSignInTests(RaceMixin, TransactionTestCase):
    """The first guess stays uncommitted until the second waits for its row; the outcome decides."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)

    def guess(self, password: str) -> User | None:
        request = RequestFactory().post(LOGIN)
        return IdentifierBackend().authenticate(
            request, username=self.user.email, password=password
        )

    def test_two_wrong_guesses_at_once_count_as_two(self) -> None:
        self.race(lambda: self.guess(WRONG), lambda: self.guess(WRONG))

        self.assertEqual(failures(self.user), 2)

    def set_new_password(self) -> None:
        user = User.objects.get(pk=self.user.pk)
        user.set_password(NEW_PASSWORD)
        user.save(update_fields=["password"])
        password_lockout.clear(user)

    def test_the_old_password_is_refused_once_a_new_one_is_set(self) -> None:
        signed_in = self.race(self.set_new_password, lambda: self.guess(TEST_PASSWORD))

        self.assertIsNone(signed_in)
        self.assertEqual(self.guess(NEW_PASSWORD), self.user)

    def test_a_wrong_guess_at_the_old_password_does_not_count_against_the_new_one(self) -> None:
        self.race(self.set_new_password, lambda: self.guess(WRONG))

        self.assertEqual(failures(self.user), 0)

    def test_a_right_password_is_refused_once_a_lock_has_started(self) -> None:
        set_failures(self.user, LIMIT - 1)

        signed_in = self.race(lambda: self.guess(WRONG), lambda: self.guess(TEST_PASSWORD))

        self.assertIsNone(signed_in)
        self.assertEqual(failures(self.user), LIMIT)
