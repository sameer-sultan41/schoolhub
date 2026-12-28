"""Two-factor sign-in for a school's own users (ADR-0085).

What a school user can do that a platform user can't, and the reverse; the mechanism both share
is in `test_mfa.py`. Resetting a colleague's is in `staff_management/staff/tests`.
"""

from __future__ import annotations

import io
import time
from urllib.parse import parse_qs, unquote, urlsplit

import pyotp
from django.core import mail
from django.core.management import call_command
from django.core.management.base import CommandError
from rest_framework import status
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken
from rest_framework_simplejwt.tokens import RefreshToken

from apps.school_organization.tests.factories import TenantFactory, UserFactory, grant
from apps.staff_management.tests.factories import give_shared
from core.audit.models import AuditLog
from core.rbac import mfa
from core.rbac.models import MfaRecoveryCode, User
from core.rbac.tests.test_mfa import (
    CONFIRM,
    DISABLE,
    ENROLL,
    ENROLL_BODY,
    PASSWORD,
    REFRESH,
    MfaTestCase,
    amr_of,
    enable_mfa,
    wrong_code,
)
from core.rbac.tests.test_platform_scope import bearer


class SchoolMfaTestCase(MfaTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory.create(name="City School: North")
        self.user = UserFactory.create(tenant=self.tenant, password=PASSWORD)
        self.sign_in_as(self.user)

    def sign_in_as(self, user: User) -> None:
        """Only a bearer token, as the dashboard sends: no school is bound to the request."""
        self.client.credentials(HTTP_AUTHORIZATION=bearer(user, amr=["pwd"]))

    def start(self) -> pyotp.TOTP:
        response = self.client.post(ENROLL, ENROLL_BODY, format="json")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        return pyotp.TOTP(response.json()["data"]["secret"])

    def disable(self, *, password: str = PASSWORD, **factor: str):
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(
                DISABLE, {"current_password": password, **factor}, format="json"
            )

    def assert_still_on(self, *, attempts: int) -> None:
        self.user.refresh_from_db()
        self.assertTrue(self.user.mfa_enabled)
        self.assertEqual(self.user.mfa_failed_attempts, attempts)

    def assert_event(self, action: str) -> None:
        events = AuditLog.objects.filter(action=action, tenant=self.tenant)
        self.assertEqual(events.count(), 1, action)


class TurnOnTests(SchoolMfaTestCase):
    def test_turns_on_signs_in_with_a_code_and_turns_off_with_a_recovery_code(self) -> None:
        now = time.time()
        totp = self.start()
        confirmed = self.client.post(CONFIRM, {"code": totp.at(now)}, format="json")
        self.assertEqual(confirmed.status_code, status.HTTP_200_OK, confirmed.content)
        codes = confirmed.json()["data"]["recovery_codes"]

        self.client.credentials()
        # The next step's code: the first one is spent.
        signed_in = self.verify(self.challenge(), code=totp.at(now + totp.interval))
        self.assertEqual(signed_in.status_code, status.HTTP_200_OK, signed_in.content)
        access = signed_in.json()["data"]["access_token"]
        self.assertEqual(amr_of(access), ["pwd", "otp"])

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
        self.assertEqual(
            self.disable(recovery_code=codes[0]).status_code, status.HTTP_204_NO_CONTENT
        )
        self.client.credentials()
        self.assertIn("access_token", self.login().json()["data"])

    def test_turning_it_on_ends_every_other_session_and_keeps_the_new_one(self) -> None:
        other = RefreshToken.for_user(self.user)
        totp = self.start()

        confirmed = self.client.post(CONFIRM, {"code": totp.now()}, format="json")

        self.assertEqual(confirmed.status_code, status.HTTP_200_OK, confirmed.content)
        self.assertTrue(BlacklistedToken.objects.filter(token__jti=other["jti"]).exists())
        self.assertEqual(self.client.post(REFRESH).status_code, status.HTTP_200_OK)

    def test_the_holder_gets_one_email_and_the_event_names_the_school(self) -> None:
        totp = self.start()

        with self.captureOnCommitCallbacks(execute=True):
            self.client.post(CONFIRM, {"code": totp.now()}, format="json")

        [message] = mail.outbox
        self.assertEqual(message.to, [self.user.email])
        self.assertIn("is on", message.subject)
        self.assert_event("auth.mfa.enrolment_started")
        self.assert_event("auth.mfa.enabled")

    def test_the_authenticator_entry_names_the_school(self) -> None:
        response = self.client.post(ENROLL, ENROLL_BODY, format="json")

        uri = urlsplit(response.json()["data"]["otpauth_uri"])
        self.assertEqual(parse_qs(uri.query)["issuer"], ["City School North"])
        self.assertEqual(unquote(uri.path), f"/City School North:{self.user.email}")

    def test_guardians_and_students_are_not_offered_it(self) -> None:
        for slug in ("guardian", "student"):
            with self.subTest(slug=slug):
                user = UserFactory.create(tenant=self.tenant, password=PASSWORD)
                give_shared(user, slug)
                self.sign_in_as(user)

                started = self.client.post(ENROLL, ENROLL_BODY, format="json")
                confirmed = self.client.post(CONFIRM, {"code": "123456"}, format="json")

                self.assertEqual(started.status_code, status.HTTP_404_NOT_FOUND)
                self.assertEqual(confirmed.status_code, status.HTTP_404_NOT_FOUND)
                user.refresh_from_db()
                self.assertIsNone(user.mfa_secret)


class TurnOffTests(SchoolMfaTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.totp = enable_mfa(self.user)

    def test_the_password_and_a_code_turn_it_off(self) -> None:
        mfa.generate_recovery_codes(self.user)

        response = self.disable(code=self.totp.now())

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.content)
        self.user.refresh_from_db()
        self.assertFalse(self.user.mfa_enabled)
        self.assertIsNone(self.user.mfa_secret)
        self.assertFalse(MfaRecoveryCode.objects.filter(user=self.user).exists())
        [message] = mail.outbox
        self.assertEqual(message.to, [self.user.email])
        self.assertIn("is off", message.subject)
        self.assert_event("auth.mfa.disabled")

    def test_a_wrong_password_is_refused_before_the_code_is_counted(self) -> None:
        """A stolen session must not be able to lock the owner out at sign-in."""
        response = self.disable(password="not-the-password-1", code=wrong_code(self.totp))

        self.assert_error(response, status.HTTP_400_BAD_REQUEST, "validation_error")
        self.assertEqual(response.json()["error"]["details"][0]["field"], "current_password")
        self.assert_still_on(attempts=0)
        self.assert_event("auth.password.check_failed")

    def test_a_wrong_code_leaves_it_on_and_is_counted_although_refused(self) -> None:
        response = self.disable(code=wrong_code(self.totp))

        self.assert_error(response, status.HTTP_400_BAD_REQUEST, "invalid_mfa_code")
        self.assert_still_on(attempts=1)
        self.assertEqual(mail.outbox, [])
        self.assert_event("auth.mfa.failed")

    def test_a_wrong_recovery_code_leaves_it_on(self) -> None:
        response = self.disable(recovery_code="AAAA-AAAA-AAAA-AAAA")

        self.assert_error(response, status.HTTP_400_BAD_REQUEST, "invalid_mfa_code")
        self.assert_still_on(attempts=1)

    def test_the_password_alone_is_not_enough(self) -> None:
        self.assert_error(self.disable(), status.HTTP_400_BAD_REQUEST, "validation_error")
        self.assert_still_on(attempts=0)

    def test_turning_it_off_twice_is_409(self) -> None:
        self.disable(code=self.totp.now())

        self.assert_error(
            self.disable(code=self.totp.now()), status.HTTP_409_CONFLICT, "mfa_not_enabled"
        )

    def test_a_login_that_became_a_parents_too_can_still_turn_it_off(self) -> None:
        grant(self.user, is_restricted_principal=True)

        response = self.disable(code=self.totp.now())

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.content)


class ResetSchoolUserCommandTests(SchoolMfaTestCase):
    """Two schools share the address; only the named school's account may change."""

    def setUp(self) -> None:
        super().setUp()
        self.elsewhere = UserFactory.create(tenant=TenantFactory.create(), email=self.user.email)
        for user in (self.user, self.elsewhere):
            enable_mfa(user)
            User.objects.filter(pk=user.pk).update(mfa_failed_attempts=100)

    def run_command(self, **options) -> None:
        with self.captureOnCommitCallbacks(execute=True):
            call_command(
                "reset_school_user_mfa",
                school=self.tenant.slug,
                email=self.user.email.upper(),
                stdout=io.StringIO(),
                **options,
            )
        self.user.refresh_from_db()
        self.elsewhere.refresh_from_db()

    def assert_elsewhere_untouched(self) -> None:
        self.assertTrue(self.elsewhere.mfa_enabled)
        self.assertEqual(self.elsewhere.mfa_failed_attempts, 100)

    def test_resets_the_named_schools_account(self) -> None:
        session = RefreshToken.for_user(self.user)

        self.run_command()

        self.assertFalse(self.user.mfa_enabled)
        self.assertEqual(self.user.mfa_failed_attempts, 0)
        self.assertTrue(BlacklistedToken.objects.filter(token__jti=session["jti"]).exists())
        self.assert_elsewhere_untouched()
        [message] = mail.outbox
        self.assertEqual(message.to, [self.user.email])
        self.assertIn("was reset", message.subject)
        self.assert_event("auth.mfa.reset")

    def test_unlock_keeps_the_factor(self) -> None:
        self.run_command(unlock=True)

        self.assertTrue(self.user.mfa_enabled)
        self.assertEqual(self.user.mfa_failed_attempts, 0)
        self.assert_elsewhere_untouched()
        self.assertEqual(mail.outbox, [])
        self.assert_event("auth.mfa.unlocked")

    def test_refuses_an_unknown_school_or_email(self) -> None:
        for school, email in (
            ("no-such-school", self.user.email),
            (self.tenant.slug, "nobody@example.test"),
        ):
            with self.subTest(school=school, email=email), self.assertRaises(CommandError):
                call_command("reset_school_user_mfa", school=school, email=email)
