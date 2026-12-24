"""The applicant's own routes: apply, track, edit a draft, submit, confirm, withdraw (D3, D5).

The session token travels in `X-Application-Token` and is stored only as its sha256. It is
returned by `POST applications` (minted after the idempotency layer, so a replay rotates it)
and by `:exchange-link`, never by a read. Every token failure is the same 404 body.
"""

from __future__ import annotations

import datetime
import hashlib
import re
import uuid
from unittest import mock

from django.conf import settings
from django.core.cache import cache
from django.db import connection
from django.utils import timezone
from psycopg import sql
from rest_framework.test import APIRequestFactory

from apps.admissions import tasks
from apps.admissions.applications import services as application_services
from apps.admissions.models import (
    AdmissionDecision,
    Application,
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
    Interview,
    InterviewStatus,
    SubmittedVia,
)
from apps.admissions.public.tests.base import (
    APPLICATION_URL,
    APPLICATIONS_URL,
    APPLY_ACTION,
    PLATFORM,
    REQUEST_LINK_ACTION,
    SUBMIT_ACTION,
    PublicAdmissionsCase,
    make_school,
)
from apps.admissions.tests.factories import (
    AdmissionDecisionFactory,
    ApplicationFactory,
    CampusFactory,
    ClassFactory,
    InterviewFactory,
    StaffFactory,
)
from apps.website_cms.models import WebsiteSettings
from core.audit.models import AuditLog
from core.integrations.captcha.testing import fake_captcha_token
from core.notifications.models import Notification
from core.tenancy.context import tenant_context

TRACKING_LINK_EVENT = "admissions.tracking-link"
TOKEN_BUCKET = "core.api.throttling.PublicApplicationTokenThrottle"
REQUEST_ID = str(uuid.UUID(int=7))
#: The tables D5 says never hold a raw session token.
TOKEN_FREE_TABLES = (
    "applications",
    "idempotency_records",
    "notifications",
    "delivery_logs",
    "audit_logs",
)


def sha256(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


class PublicApplicationCase(PublicAdmissionsCase):
    def apply_body(self, **overrides) -> dict:
        body = {
            "campaign_id": str(self.campaign.pk),
            "applicant_name": "Ali Khan",
            "applicant_dob": "2020-05-01",
            "guardian_name": "Sara Khan",
            "guardian_phone": "+92 300 1112233",
            "guardian_email": "sara@example.test",
            "class_id": str(self.school_class.pk),
            "form_data": {},
            "submit": False,
        }
        body.update(overrides)
        return body

    def apply(self, body=None, **header_overrides):
        payload = body if body is not None else self.apply_body()
        headers = self.headers(action=APPLY_ACTION, **header_overrides)
        return self.client.post(APPLICATIONS_URL, payload, format="json", **headers)

    def applied_token(self, **body) -> str:
        response = self.apply(self.apply_body(**body))
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["data"]["token"]

    def status_of(self, token, **header_overrides):
        headers = self.headers(captcha=None, key=None, token=token, **header_overrides)
        return self.client.get(APPLICATION_URL, **headers)

    def patch(self, token, body, **header_overrides):
        headers = self.headers(captcha=None, key=None, token=token, **header_overrides)
        return self.client.patch(APPLICATION_URL, body, format="json", **headers)

    def act(self, name, token, body=None, *, action=None, **header_overrides):
        """`POST application:<name>`; a CAPTCHA only when ``action`` names one."""
        captcha = "default" if action is not None else None
        headers = self.headers(
            captcha=captcha, action=action or APPLY_ACTION, token=token, **header_overrides
        )
        return self.client.post(f"{APPLICATION_URL}:{name}", body or {}, format="json", **headers)

    def request_link(self, body, **header_overrides):
        headers = self.headers(key=None, action=REQUEST_LINK_ACTION, **header_overrides)
        return self.client.post(f"{APPLICATION_URL}:request-link", body, format="json", **headers)

    def exchange(self, link, **header_overrides):
        headers = self.headers(captcha=None, key=None, **header_overrides)
        return self.client.post(
            f"{APPLICATION_URL}:exchange-link", {"link_token": link}, format="json", **headers
        )

    def application(self, tenant=None) -> Application:
        with tenant_context((tenant or self.tenant).id):
            return Application.objects.get()

    def seeded(self, tenant, **fields) -> tuple[Application, str]:
        """An application of ``tenant`` made by staff, with a session token issued."""
        campaign = self.campaign if tenant == self.tenant else self.make_campaign(tenant=tenant)
        with tenant_context(tenant.id):
            school_class = (
                self.school_class if tenant == self.tenant else ClassFactory(tenant=tenant)
            )
            row = ApplicationFactory(
                tenant=tenant, admission_campaign=campaign, school_class=school_class, **fields
            )
            return row, application_services.issue_public_token(row)

    def set_status(self, application: Application, status: str) -> None:
        with tenant_context(self.tenant.id):
            Application.objects.filter(pk=application.pk).update(status=status)

    def offer(self, application: Application, **fields) -> AdmissionDecision:
        self.set_status(application, ApplicationStatus.ACCEPTED)
        values = {
            "tenant": self.tenant,
            "application": application,
            "decision": DecisionOutcome.ACCEPTED,
            "status": DecisionStatus.APPROVED,
            "created_by": uuid.uuid4(),
            "decided_by": uuid.uuid4(),
            "decided_at": timezone.now(),
            "offer_expires_at": timezone.now() + datetime.timedelta(days=7),
        }
        values.update(fields)
        with tenant_context(self.tenant.id):
            return AdmissionDecisionFactory(**values)

    def refusal_setup(self) -> tuple[str, dict[str, tuple[str, str | None]]]:
        """This school's good token, and each refusal as `(slug, token)`.

        Every refusal must read alike: a missing, wrong or malformed token, another school's,
        this one at another school, a deleted application's, one past its lifetime, the module
        off and an unknown school.
        """
        token = self.applied_token()
        make_school("other")
        _, other_token = self.seeded(make_school("third"))
        nomodule = make_school("nomodule", admissions=False)
        _, nomodule_token = self.seeded(nomodule)
        deleted, deleted_token = self.seeded(self.tenant)
        with tenant_context(self.tenant.id):
            application_services.soft_delete_application(application=deleted, actor_id=None)
        lifetime = datetime.timedelta(days=settings.ADMISSIONS_PUBLIC_TOKEN_TTL_DAYS)
        with mock.patch("django.utils.timezone.now", return_value=timezone.now() - lifetime):
            _, expired_token = self.seeded(self.tenant)
        return token, {
            "missing": ("greenfield", None),
            "wrong": ("greenfield", "x" * 43),
            "non-ascii": ("greenfield", "\u00e9" * 43),
            "over 4 KB": ("greenfield", "a" * 5000),
            "other school's token": ("greenfield", other_token),
            "this token at another school": ("other", token),
            "deleted": ("greenfield", deleted_token),
            "expired": ("greenfield", expired_token),
            "module off": ("nomodule", nomodule_token),
            "unknown school": ("no-such-school", token),
        }

    def refusal_headers(self, slug: str, token: str | None) -> dict:
        """The same request headers in every case but the slug and the token.

        No `Origin` in any case (a mobile client sends none), so every refusal reaches the
        check it names rather than the `Origin` cross-check, and the CORS headers match.
        """
        headers = {
            "HTTP_X_TENANT_SLUG": slug,
            "HTTP_X_REQUEST_ID": REQUEST_ID,
            "HTTP_IDEMPOTENCY_KEY": "refusal-key",
            "HTTP_CF_TURNSTILE_RESPONSE": "refusal-captcha",
        }
        if token is not None:
            headers["HTTP_X_APPLICATION_TOKEN"] = token
        return headers

    def assert_refused_alike(self, responses: dict) -> None:
        for label, response in responses.items():
            with self.subTest(label):
                self.assertEqual(response.status_code, 404, response.content)
        self.assertEqual(len({response.content for response in responses.values()}), 1)
        header_sets = {
            label: {(k, v) for k, v in response.headers.items() if k.lower() != "date"}
            for label, response in responses.items()
        }
        first = next(iter(header_sets.values()))
        for label, headers in header_sets.items():
            with self.subTest(f"headers: {label}"):
                self.assertEqual(headers, first)


class PublicApplyTests(PublicApplicationCase):
    def test_create_returns_token_once_and_get_never_returns_it(self) -> None:
        response = self.apply()

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response["Cache-Control"], "no-store")
        data = response.json()["data"]
        self.assertEqual(set(data), {"application_no", "status", "token"})
        self.assertEqual(data["status"], "draft")
        token = data["token"]
        row = self.application()
        self.assertEqual(row.public_token, sha256(token))
        self.assertEqual(row.submitted_via, SubmittedVia.PUBLIC_WEBSITE)
        self.assertIsNone(row.created_by)
        self.assertEqual(row.guardian_phone, "+923001112233")

        tracked = self.status_of(token)

        self.assertEqual(tracked.status_code, 200)
        self.assertEqual(tracked.json()["data"]["application_no"], data["application_no"])
        self.assertNotIn("token", tracked.json()["data"])
        self.assertNotIn(token.encode(), tracked.content)
        self.assertNotIn(row.public_token.encode(), tracked.content)

    def test_apply_and_submit_in_one_request(self) -> None:
        with self.captureOnCommitCallbacks(execute=True):
            response = self.apply(self.apply_body(submit=True))

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["data"]["status"], "submitted")
        row = self.application()
        self.assertEqual(row.status, ApplicationStatus.SUBMITTED)
        self.assertIsNotNone(row.submitted_at)

    def test_apply_needs_captcha_key_and_an_open_campaign(self) -> None:
        self.assertEqual(self.apply(captcha=None).json()["error"]["code"], "captcha_failed")
        missing_key = self.apply(key=None)
        self.assertEqual(missing_key.json()["error"]["code"], "idempotency_key_required")
        hidden = self.make_campaign(name="Hidden", is_published_on_website=False)
        refused = self.apply(self.apply_body(campaign_id=str(hidden.pk)))

        self.assertEqual(refused.status_code, 400)
        self.assertIn("campaign_id", [row["field"] for row in refused.json()["error"]["details"]])
        with tenant_context(self.tenant.id):
            self.assertEqual(Application.objects.count(), 0)

    def test_honeypot_stores_nothing(self) -> None:
        response = self.apply(self.apply_body(company_website="http://spam.example"))

        self.assertEqual(response.status_code, 201)
        with tenant_context(self.tenant.id):
            self.assertEqual(Application.objects.count(), 0)
        # The decoy looks like a real answer: a number in the school's pattern and a token.
        data = response.json()["data"]
        self.assertRegex(data["application_no"], rf"^APP-{self.today.year}-\d{{5}}$")
        self.assertEqual(data["status"], "draft")
        self.assertGreaterEqual(len(data["token"]), 43)
        self.assertEqual(self.status_of(data["token"]).status_code, 404)

    def test_unset_strings_are_stored_empty(self) -> None:
        body = self.apply_body()
        body.pop("guardian_email")

        self.assertEqual(self.apply(body).status_code, 201)
        row = self.application()
        self.assertEqual((row.guardian_email, row.applicant_gender), ("", ""))

    def test_form_data_validated_against_campaign_schema(self) -> None:
        schema = {
            "fields": [
                {
                    "key": "previous_school",
                    "label": "Previous school",
                    "type": "text",
                    "required": True,
                }
            ]
        }
        with tenant_context(self.tenant.id):
            self.campaign.form_schema = schema
            self.campaign.save()

        unknown = self.apply(self.apply_body(form_data={"shoe_size": "4"}))
        unanswered_submit = self.apply(self.apply_body(submit=True))
        unanswered_draft = self.apply(self.apply_body())

        for response in (unknown, unanswered_submit):
            self.assertEqual(response.status_code, 400, response.content)
            fields = [row["field"] for row in response.json()["error"]["details"]]
            self.assertTrue(any(field.startswith("form_data") for field in fields), fields)
        # A draft may leave a required answer for later; only one application was stored.
        self.assertEqual(unanswered_draft.status_code, 201)
        with tenant_context(self.tenant.id):
            self.assertEqual(Application.objects.count(), 1)

    def test_replay_issues_fresh_token_and_old_one_is_404(self) -> None:
        first = self.apply(key="apply-once")
        second = self.apply(key="apply-once")

        self.assertEqual((first.status_code, second.status_code), (201, 201))
        old, new = first.json()["data"]["token"], second.json()["data"]["token"]
        self.assertNotEqual(old, new)
        self.assertEqual(
            first.json()["data"]["application_no"], second.json()["data"]["application_no"]
        )
        with tenant_context(self.tenant.id):
            self.assertEqual(Application.objects.count(), 1)
        self.assertEqual(self.status_of(old).status_code, 404)
        self.assertEqual(self.status_of(new).status_code, 200)


class PublicTokenTests(PublicApplicationCase):
    def test_token_from_other_tenant_is_404_and_indistinguishable(self) -> None:
        token, cases = self.refusal_setup()

        refusals = {}
        for label, (slug, raw) in cases.items():
            cache.clear()  # each case on a fresh per-IP bucket
            refusals[label] = self.client.get(APPLICATION_URL, **self.refusal_headers(slug, raw))

        self.assert_refused_alike(refusals)
        self.assertEqual(self.status_of(token).status_code, 200)

    def test_every_token_route_refuses_alike(self) -> None:
        token, cases = self.refusal_setup()
        routes = {
            "GET application": lambda h: self.client.get(APPLICATION_URL, **h),
            "PATCH application": lambda h: self.client.patch(
                APPLICATION_URL, {"applicant_name": "Changed"}, format="json", **h
            ),
            ":submit": lambda h: self.client.post(
                f"{APPLICATION_URL}:submit", {}, format="json", **h
            ),
            ":withdraw": lambda h: self.client.post(
                f"{APPLICATION_URL}:withdraw", {"reason": "Moved away"}, format="json", **h
            ),
            ":confirm-offer": lambda h: self.client.post(
                f"{APPLICATION_URL}:confirm-offer", {}, format="json", **h
            ),
        }
        bodies = set()
        for route, send in routes.items():
            refusals = {}
            for label, (slug, raw) in cases.items():
                cache.clear()
                refusals[label] = send(self.refusal_headers(slug, raw))
            with self.subTest(route):
                self.assert_refused_alike(refusals)
            bodies |= {response.content for response in refusals.values()}

        # `:request-link` takes no token: only the school-level refusals apply to it.
        link_refusals = {}
        for label in ("module off", "unknown school"):
            cache.clear()
            slug, _ = cases[label]
            link_refusals[label] = self.client.post(
                f"{APPLICATION_URL}:request-link",
                {"application_no": "APP-2026-00001", "guardian_email": "sara@example.test"},
                format="json",
                **self.refusal_headers(slug, None),
            )
        self.assert_refused_alike(link_refusals)
        bodies |= {response.content for response in link_refusals.values()}

        self.assertEqual(len(bodies), 1)
        with tenant_context(self.tenant.id):
            mine = application_services.application_for_token(tenant=self.tenant, raw_token=token)
        self.assertEqual(mine.status, ApplicationStatus.DRAFT)

    def test_status_payload_hides_staff_fields(self) -> None:
        token = self.applied_token()
        row = self.application()
        with tenant_context(self.tenant.id):
            Application.objects.filter(pk=row.pk).update(
                review_notes="Staff only: sibling discount", reviewed_by=uuid.uuid4()
            )
            campus = CampusFactory(tenant=self.tenant)
            interviewer = StaffFactory(
                tenant=self.tenant, campus=campus, first_name="Ayesha", last_name="Interviewer"
            )
            InterviewFactory(
                tenant=self.tenant,
                application=row,
                interviewer=interviewer,
                status=InterviewStatus.SCHEDULED,
                remarks="Staff only: shy",
                score="7.50",
            )
        self.offer(
            row,
            decision=DecisionOutcome.WAITLISTED,
            offer_expires_at=None,
            waitlist_position=3,
            reason="Staff only: full",
        )

        response = self.status_of(token)

        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual(
            set(data),
            {
                "application_no",
                "status",
                "submitted_at",
                "campaign",
                "class",
                "applicant_name",
                "applicant_dob",
                "applicant_gender",
                "guardian_name",
                "guardian_phone",
                "guardian_email",
                "form_data",
                "required_documents",
                "documents",
                "can_upload",
                "next_interview",
                "decision",
            },
        )
        self.assertEqual(
            set(data["next_interview"]), {"scheduled_at", "duration_minutes", "mode", "location"}
        )
        self.assertEqual(
            set(data["decision"]), {"outcome", "offer_expires_at", "offer_confirmed_at"}
        )
        text = response.content.decode()
        for hidden in (
            "review_notes",
            "reviewed_by",
            "remarks",
            "score",
            "waitlist_position",
            "Staff only",
            "Ayesha",
            "interviewer",
            "decided_by",
            "created_by",
        ):
            self.assertNotIn(hidden, text)

    def test_a_pending_decision_is_not_shown(self) -> None:
        token = self.applied_token()
        row = self.application()
        self.offer(row, status=DecisionStatus.PENDING_APPROVAL, decided_by=None, decided_at=None)

        self.assertIsNone(self.status_of(token).json()["data"]["decision"])

    def test_patch_only_while_draft(self) -> None:
        token = self.applied_token()

        edited = self.patch(token, {"applicant_name": "Ali Raza"})

        self.assertEqual(edited.status_code, 200, edited.content)
        self.assertEqual(edited.json()["data"]["applicant_name"], "Ali Raza")
        self.set_status(self.application(), ApplicationStatus.SUBMITTED)

        refused = self.patch(token, {"applicant_name": "Someone Else"})

        self.assertEqual(refused.status_code, 409)
        self.assertEqual(self.application().applicant_name, "Ali Raza")

    def test_submit_via_token(self) -> None:
        token = self.applied_token()

        missing_key = self.act("submit", token, action=SUBMIT_ACTION, key=None)
        no_captcha = self.act("submit", token)
        with self.captureOnCommitCallbacks(execute=True):
            submitted = self.act("submit", token, action=SUBMIT_ACTION)

        self.assertEqual(missing_key.status_code, 400)
        self.assertEqual(no_captcha.json()["error"]["code"], "captcha_failed")
        self.assertEqual(submitted.status_code, 200, submitted.content)
        self.assertEqual(submitted.json()["data"]["status"], "submitted")
        self.assertNotIn("token", submitted.json()["data"])
        self.assertEqual(self.application().status, ApplicationStatus.SUBMITTED)

    def test_one_captcha_solve_cannot_submit_two_applications(self) -> None:
        # `:submit` has no body, so only the application tells these two requests apart.
        first = self.applied_token()
        second = self.applied_token(applicant_name="Sara Ali", applicant_dob="2019-03-02")
        solve = fake_captcha_token(SUBMIT_ACTION, f"greenfield.{PLATFORM}", single_use="one")
        # No `action=`: `act` would replace this header with a reusable token.
        headers = {"key": "shared", "HTTP_CF_TURNSTILE_RESPONSE": solve}

        with self.captureOnCommitCallbacks(execute=True):
            submitted = self.act("submit", first, **headers)
            refused = self.act("submit", second, **headers)

        self.assertEqual(submitted.status_code, 200, submitted.content)
        self.assertEqual(refused.status_code, 400, refused.content)
        self.assertEqual(refused.json()["error"]["code"], "captcha_failed")

    def test_confirm_offer_via_token(self) -> None:
        token = self.applied_token()
        decision = self.offer(self.application())

        confirmed = self.act("confirm-offer", token)
        again = self.act("confirm-offer", token)

        self.assertEqual(confirmed.status_code, 200, confirmed.content)
        self.assertIsNotNone(confirmed.json()["data"]["decision"]["offer_confirmed_at"])
        # A retry after a lost response is already done, not an error.
        self.assertEqual(again.status_code, 200)
        self.assertEqual(again.json()["data"]["decision"], confirmed.json()["data"]["decision"])
        with tenant_context(self.tenant.id):
            decision.refresh_from_db()
        self.assertIsNotNone(decision.offer_confirmed_at)
        self.assertIsNone(decision.updated_by)

    def test_confirm_an_expired_offer_is_409(self) -> None:
        token = self.applied_token()
        expired = timezone.now() - datetime.timedelta(hours=1)
        self.offer(self.application(), offer_expires_at=expired)

        response = self.act("confirm-offer", token)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"]["code"], "offer_expired")

    def test_withdraw_via_token(self) -> None:
        token = self.applied_token()
        row = self.application()
        with tenant_context(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
            interview = InterviewFactory(
                tenant=self.tenant,
                application=row,
                interviewer=StaffFactory(tenant=self.tenant, campus=campus),
                status=InterviewStatus.SCHEDULED,
            )

        no_reason = self.act("withdraw", token, {})
        withdrawn = self.act("withdraw", token, {"reason": "We moved to Lahore."})

        self.assertEqual(no_reason.status_code, 400)
        self.assertEqual(withdrawn.status_code, 200, withdrawn.content)
        self.assertEqual(withdrawn.json()["data"]["status"], "withdrawn")
        self.assertEqual(self.application().status, ApplicationStatus.WITHDRAWN)
        with tenant_context(self.tenant.id):
            self.assertEqual(
                Interview.objects.get(pk=interview.pk).status, InterviewStatus.CANCELED
            )

    def test_withdraw_keeps_the_reason_on_the_row_and_out_of_the_audit(self) -> None:
        token = self.applied_token()
        reason = "We moved to Lahore; call 0300-1234567."

        withdrawn = self.act("withdraw", token, {"reason": reason})

        self.assertEqual(withdrawn.status_code, 200, withdrawn.content)
        row = self.application()
        self.assertEqual(row.withdrawal_reason, reason)
        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(action="withdraw", resource_id=row.pk)
        self.assertEqual(entry.after, {"via": "public_website", "reason_length": len(reason)})

    def test_token_throttle_per_token(self) -> None:
        first = self.applied_token()
        second = self.applied_token(applicant_name="Bilal Khan")

        with mock.patch(f"{TOKEN_BUCKET}.get_rate", return_value="2/min"):
            statuses = [self.status_of(first).status_code for _ in range(3)]
            other = self.status_of(second).status_code

        self.assertEqual(statuses, [200, 200, 429])
        self.assertEqual(other, 200)

    def test_token_writes_spend_the_form_rate_and_reads_the_browse_rate(self) -> None:
        token = self.applied_token()
        cache.clear()

        reads = [self.status_of(token).status_code for _ in range(6)]
        patches = [self.patch(token, {"applicant_name": "Ali Raza"}).status_code for _ in range(6)]

        self.assertEqual(reads, [200] * 6)
        # `public_form` is 5/min per IP; the browse rate (`anon`) is 20/min.
        self.assertEqual(patches, [200] * 5 + [429])

    def test_token_throttle_keys_on_the_hash_never_the_raw_token(self) -> None:
        from core.api.throttling import PublicApplicationTokenThrottle

        raw = "raw-session-token-value"
        request = APIRequestFactory().get("/", HTTP_X_APPLICATION_TOKEN=raw)

        key = PublicApplicationTokenThrottle().get_cache_key(request, None)

        self.assertIn(sha256(raw), key)
        self.assertNotIn(raw, key)

    def test_token_routes_work_when_site_offline(self) -> None:
        token = self.applied_token()
        with tenant_context(self.tenant.id):
            WebsiteSettings.objects.update(is_published=False)

        self.assertEqual(self.status_of(token).status_code, 200)
        self.assertEqual(self.patch(token, {"applicant_name": "Ali Raza"}).status_code, 200)
        # A new application still needs a live site.
        self.assertEqual(self.apply().status_code, 404)


class PublicTrackingLinkTests(PublicApplicationCase):
    def tracking_emails(self) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key=TRACKING_LINK_EVENT))

    def test_request_link_always_202_unknown_or_mismatched_email(self) -> None:
        self.applied_token()
        number = self.application().application_no
        cases = {
            "unknown application": {
                "application_no": "APP-0000-99999",
                "guardian_email": "sara@example.test",
            },
            "mismatched email": {
                "application_no": number,
                "guardian_email": "someone@example.test",
            },
            "match": {"application_no": number, "guardian_email": " Sara@Example.test "},
        }
        responses = {}
        with (
            mock.patch("apps.admissions.public.application_views.send_tracking_link") as send,
            self.captureOnCommitCallbacks(execute=True),
        ):
            for n, (label, body) in enumerate(cases.items()):
                responses[label] = self.request_link(
                    body, HTTP_X_REQUEST_ID=REQUEST_ID, REMOTE_ADDR=f"10.0.1.{n}"
                )

        for label, response in responses.items():
            with self.subTest(label):
                self.assertEqual(response.status_code, 202)
        self.assertEqual(len({response.content for response in responses.values()}), 1)
        # The match is decided off the request path: every case queues the same work.
        self.assertEqual(send.delay.call_count, 3)
        for call in send.delay.call_args_list:
            self.assertNotIn("sara@example.test", str(call).lower())

        with self.captureOnCommitCallbacks(execute=True):
            for n, body in enumerate(cases.values()):
                self.request_link(body, REMOTE_ADDR=f"10.0.2.{n}")

        emails = self.tracking_emails()
        self.assertEqual(len(emails), 1)
        self.assertEqual(emails[0].recipient_email, "sara@example.test")
        self.assertIn(f"https://greenfield.{PLATFORM}/admissions/track#l=", emails[0].body)

    def test_the_tracking_task_is_queued_only_after_the_request_commits(self) -> None:
        self.applied_token()
        number = self.application().application_no
        body = {"application_no": number, "guardian_email": "sara@example.test"}
        with mock.patch("apps.admissions.public.application_views.send_tracking_link") as send:
            with self.captureOnCommitCallbacks(execute=False) as callbacks:
                self.assertEqual(self.request_link(body).status_code, 202)
                queued_before_commit = send.delay.call_count
            for callback in callbacks:
                callback()

        self.assertEqual(queued_before_commit, 0)
        self.assertEqual(send.delay.call_count, 1)

    def test_request_link_needs_captcha(self) -> None:
        response = self.request_link(
            {"application_no": "APP-0000-00001", "guardian_email": "a@example.test"}, captcha=None
        )

        self.assertEqual(response.json()["error"]["code"], "captcha_failed")

    def test_exchange_link_single_use(self) -> None:
        old = self.applied_token()
        row = self.application()
        with tenant_context(self.tenant.id):
            link = application_services.issue_tracking_link(row)

        exchanged = self.exchange(link)
        again = self.exchange(link)

        self.assertEqual(exchanged.status_code, 200, exchanged.content)
        self.assertEqual(exchanged["Cache-Control"], "no-store")
        token = exchanged.json()["data"]["token"]
        self.assertEqual(self.status_of(token).status_code, 200)
        self.assertEqual(self.status_of(old).status_code, 404)
        self.assertEqual(again.status_code, 404)

    def test_exchange_link_works_when_site_offline(self) -> None:
        self.applied_token()
        with tenant_context(self.tenant.id):
            link = application_services.issue_tracking_link(self.application())
            WebsiteSettings.objects.update(is_published=False)

        self.assertEqual(self.exchange(link).status_code, 200)


class RawTokenStorageTests(PublicApplicationCase):
    def text_columns(self) -> list[tuple[str, str]]:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT table_name, column_name FROM information_schema.columns "
                "WHERE table_schema = current_schema() AND table_name = ANY(%s) "
                "AND data_type IN ('text', 'character varying', 'json', 'jsonb')",
                [list(TOKEN_FREE_TABLES)],
            )
            return cursor.fetchall()

    def tables_holding(self, value: str) -> set[str]:
        found = set()
        query = sql.SQL("SELECT 1 FROM {} WHERE {}::text LIKE %s LIMIT 1")
        with tenant_context(self.tenant.id), connection.cursor() as cursor:
            for table, column in self.text_columns():
                cursor.execute(
                    query.format(sql.Identifier(table), sql.Identifier(column)), [f"%{value}%"]
                )
                if cursor.fetchone():
                    found.add(table)
        return found

    def test_raw_token_in_no_table(self) -> None:
        columns = self.text_columns()
        self.assertEqual({table for table, _ in columns}, set(TOKEN_FREE_TABLES))

        tokens = []
        with self.captureOnCommitCallbacks(execute=True):
            created = self.apply(key="token-scan")
            tokens.append(created.json()["data"]["token"])
            tokens.append(self.apply(key="token-scan").json()["data"]["token"])
            submitted = self.act("submit", tokens[-1], action=SUBMIT_ACTION)
            self.assertEqual(submitted.status_code, 200, submitted.content)
            number = created.json()["data"]["application_no"]
            self.request_link({"application_no": number, "guardian_email": "sara@example.test"})
        row = self.application()
        with tenant_context(self.tenant.id):
            link_email = Notification.objects.get(event_key=TRACKING_LINK_EVENT)
            link = re.search(r"#l=([A-Za-z0-9_-]+)", link_email.body).group(1)
            _, exchanged = application_services.exchange_tracking_link(
                tenant=self.tenant, raw_link=link
            )
        tokens.append(exchanged)
        decision = self.offer(row)
        with self.captureOnCommitCallbacks(execute=True):
            tasks.notify_decision_outcome(
                tenant_id=str(self.tenant.pk), decision_id=str(decision.pk)
            )

        # The scan reads real rows: the number and the emailed link are found where expected.
        self.assertIn("applications", self.tables_holding(number))
        self.assertIn("notifications", self.tables_holding(link))
        self.assertIn("audit_logs", self.tables_holding("public_website"))
        with tenant_context(self.tenant.id):
            outcome = Notification.objects.filter(event_key="admissions.decision-outcome")
            self.assertTrue(outcome.exists())
        for token in tokens:
            with self.subTest(token=token[:6]):
                self.assertEqual(self.tables_holding(token), set())
