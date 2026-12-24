"""The anonymous admissions API: open campaigns and the enquiry form (module doc §16, D2, D2b).

The tenant comes from `X-Tenant-Slug`, cross-checked against `Origin` as the contact form
does; every refusal is a 404. Writes need a CAPTCHA token in `CF-Turnstile-Response` and an
`Idempotency-Key`, and a replay never verifies the CAPTCHA again.
"""

from __future__ import annotations

import datetime
from unittest import mock

from rest_framework.test import APIRequestFactory

from apps.admissions.constants import PUBLIC_BODY_MAX_BYTES
from apps.admissions.models import CampaignStatus, Enquiry, EnquirySource
from apps.admissions.public.tests.base import (
    ENQUIRY_ACTION,
    NOTIFY,
    PLATFORM,
    PublicAdmissionsCase,
    make_school,
)
from apps.admissions.tests.factories import ClassFactory
from apps.admissions.views import FEATURE
from apps.website_cms.models import CustomDomainStatus
from apps.website_cms.tests.factories import TenantFactory, enable_feature, make_custom_domain
from core.api.throttling import PublicFormTenantThrottle
from core.integrations.captcha.fake import FakeCaptchaVerifier
from core.integrations.captcha.testing import fake_captcha_token
from core.tenancy.context import tenant_context

ADMISSIONS_BUCKET = "core.api.throttling.PublicAdmissionsTenantThrottle"


class PublicCampaignListTests(PublicAdmissionsCase):
    def test_lists_open_published_campaigns_with_public_fields_only(self) -> None:
        response = self.list_campaigns()

        self.assertEqual(response.status_code, 200)
        rows = response.json()["data"]
        self.assertEqual([row["name"] for row in rows], ["Open intake"])
        row = rows[0]
        self.assertEqual(
            set(row),
            {
                "id",
                "name",
                "description",
                "start_date",
                "end_date",
                "application_fee",
                "form_schema",
                "required_documents",
                "classes",
            },
        )
        self.assertEqual(row["classes"], [{"id": str(self.school_class.pk), "name": "Grade 1"}])

    def test_unpublished_or_closed_campaign_not_listed(self) -> None:
        yesterday = self.today - datetime.timedelta(days=1)
        tomorrow = self.today + datetime.timedelta(days=1)
        self.make_campaign(name="Unpublished", is_published_on_website=False)
        self.make_campaign(name="Closed", status=CampaignStatus.CLOSED)
        self.make_campaign(name="Draft", status=CampaignStatus.DRAFT)
        self.make_campaign(
            name="Ended", start_date=yesterday - datetime.timedelta(days=5), end_date=yesterday
        )
        self.make_campaign(
            name="Not started", start_date=tomorrow, end_date=tomorrow + datetime.timedelta(days=5)
        )
        deleted = self.make_campaign(name="Deleted")
        with tenant_context(self.tenant.id):
            deleted.deleted_at = deleted.created_at
            deleted.save()

        names = [row["name"] for row in self.list_campaigns().json()["data"]]

        self.assertEqual(names, ["Open intake"])

    def test_module_off_is_404(self) -> None:
        make_school("nomodule", admissions=False)

        listed = self.list_campaigns(slug="nomodule", origin=None)
        posted = self.post_enquiry(slug="nomodule", origin=None)

        self.assertEqual((listed.status_code, posted.status_code), (404, 404))

    def test_site_not_live_is_404(self) -> None:
        draft = TenantFactory(slug="draft")
        enable_feature(draft, "module.website")
        enable_feature(draft, FEATURE)

        self.assertEqual(self.list_campaigns(slug="draft", origin=None).status_code, 404)

    def test_origin_of_other_school_is_404(self) -> None:
        make_school("other")

        listed = self.list_campaigns(origin=f"https://other.{PLATFORM}")
        posted = self.post_enquiry(origin=f"https://other.{PLATFORM}")

        self.assertEqual((listed.status_code, posted.status_code), (404, 404))
        self.assertEqual(self.stored(), 0)

    def test_unknown_slug_is_404(self) -> None:
        self.assertEqual(self.list_campaigns(slug="nobody", origin=None).status_code, 404)


class PublicEnquiryCreateTests(PublicAdmissionsCase):
    def test_enquiry_created_from_the_website_and_staff_notified(self) -> None:
        with mock.patch(NOTIFY) as notify, self.captureOnCommitCallbacks(execute=True):
            response = self.post_enquiry()

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["data"], {"status": "received"})
        with tenant_context(self.tenant.id):
            row = Enquiry.objects.get()
        self.assertEqual(row.source, EnquirySource.WEBSITE)
        self.assertEqual(row.phone, "+923001234567")
        self.assertIsNone(row.created_by)
        self.assertEqual(row.admission_campaign_id, self.campaign.pk)
        notify.delay.assert_called_once()

    def test_unset_strings_are_stored_empty(self) -> None:
        body = {"enquirer_name": "Amina Khan", "phone": "+92 300 1234567"}

        self.assertEqual(self.post_enquiry(body).status_code, 201)
        with tenant_context(self.tenant.id):
            row = Enquiry.objects.get()
        self.assertEqual((row.email, row.child_name, row.message), ("", "", ""))
        self.assertIsNone(row.admission_campaign_id)

    def test_a_spent_captcha_token_cannot_submit_a_second_body(self) -> None:
        token = fake_captcha_token(ENQUIRY_ACTION, f"greenfield.{PLATFORM}", single_use="one")
        first = self.post_enquiry(captcha=token, key="shared")
        self.forget_idempotency_records()

        second = self.post_enquiry(self.body(message="Another"), captcha=token, key="shared")

        self.assertEqual(first.status_code, 201)
        self.assertEqual(second.status_code, 400)
        self.assertEqual(second.json()["error"]["code"], "captcha_failed")
        self.assertEqual(self.stored(), 1)

    def test_a_concurrent_retry_of_the_same_body_passes_the_captcha_again(self) -> None:
        token = fake_captcha_token(ENQUIRY_ACTION, f"greenfield.{PLATFORM}", single_use="one")
        first = self.post_enquiry(captcha=token, key="shared")
        self.forget_idempotency_records()

        second = self.post_enquiry(captcha=token, key="shared")

        self.assertEqual((first.status_code, second.status_code), (201, 201))

    def test_enquiry_requires_captcha(self) -> None:
        cases = {
            "missing": None,
            "invalid": "nonsense",
            "spent": "spent",
            "other action": fake_captcha_token("admissions-apply", f"greenfield.{PLATFORM}"),
            "other host": fake_captcha_token(ENQUIRY_ACTION, "evil.example"),
        }
        for label, token in cases.items():
            with self.subTest(label):
                response = self.post_enquiry(captcha=token)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()["error"]["code"], "captcha_failed")
        self.assertEqual(self.stored(), 0)

    def test_honeypot_returns_201_and_stores_nothing(self) -> None:
        original = FakeCaptchaVerifier.verify
        with (
            mock.patch(NOTIFY) as notify,
            mock.patch.object(
                FakeCaptchaVerifier, "verify", autospec=True, side_effect=original
            ) as verify,
            self.captureOnCommitCallbacks(execute=True),
        ):
            response = self.post_enquiry(self.body(company_website="http://spam.example"))

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["data"], {"status": "received"})
        self.assertEqual(self.stored(), 0)
        notify.delay.assert_not_called()
        # A bot is answered before the CAPTCHA, so it never spends a siteverify call.
        self.assertEqual(verify.call_count, 0)

    def test_body_over_8kb_is_413(self) -> None:
        response = self.post_enquiry(self.body(message="x" * (PUBLIC_BODY_MAX_BYTES + 1)))

        self.assertEqual(response.status_code, 413)
        self.assertEqual(self.stored(), 0)

    def test_missing_idempotency_key_is_400(self) -> None:
        response = self.post_enquiry(key=None)

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["error"]["code"], "idempotency_key_required")
        self.assertEqual(self.stored(), 0)

    def test_replayed_submission_does_not_reverify_captcha(self) -> None:
        original = FakeCaptchaVerifier.verify
        with mock.patch.object(
            FakeCaptchaVerifier, "verify", autospec=True, side_effect=original
        ) as verify:
            first = self.post_enquiry(key="same-key")
            second = self.post_enquiry(key="same-key")

        self.assertEqual((first.status_code, second.status_code), (201, 201))
        self.assertEqual(verify.call_count, 1)
        self.assertEqual(self.stored(), 1)

    def test_retry_with_new_captcha_header_replays_not_422(self) -> None:
        first = self.post_enquiry(key="same-key")
        # After `turnstile.reset()` the widget hands out a new token; the old one is spent.
        retry = self.post_enquiry(key="same-key", captcha="spent")

        self.assertEqual((first.status_code, retry.status_code), (201, 201))
        self.assertEqual(retry.json()["data"], first.json()["data"])
        self.assertEqual(self.stored(), 1)

    def test_captcha_expected_host_is_platform_subdomain_even_on_custom_domain_origin(
        self,
    ) -> None:
        make_custom_domain(self.tenant, "www.greenfield.example", CustomDomainStatus.ACTIVE)
        custom = "https://www.greenfield.example"

        on_custom_host = self.post_enquiry(
            origin=custom, captcha=fake_captcha_token(ENQUIRY_ACTION, "www.greenfield.example")
        )
        on_platform_host = self.post_enquiry(
            origin=custom, captcha=fake_captcha_token(ENQUIRY_ACTION, f"greenfield.{PLATFORM}")
        )

        self.assertEqual(on_custom_host.status_code, 400)
        self.assertEqual(on_custom_host.json()["error"]["code"], "captcha_failed")
        self.assertEqual(on_platform_host.status_code, 201)
        self.assertEqual(self.stored(), 1)

    def test_closed_or_unpublished_campaign_is_refused(self) -> None:
        closed = self.make_campaign(name="Closed", status=CampaignStatus.CLOSED)
        hidden = self.make_campaign(name="Hidden", is_published_on_website=False)
        for campaign in (closed, hidden):
            with self.subTest(campaign.name):
                response = self.post_enquiry(self.body(admission_campaign_id=str(campaign.pk)))
                self.assertEqual(response.status_code, 400)
                self.assertIn(
                    "admission_campaign_id",
                    [row["field"] for row in response.json()["error"]["details"]],
                )
        self.assertEqual(self.stored(), 0)

    def test_class_the_campaign_does_not_admit_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            other_class = ClassFactory(tenant=self.tenant)

        response = self.post_enquiry(self.body(class_id=str(other_class.pk)))

        self.assertEqual(response.status_code, 400)
        self.assertIn("class_id", [row["field"] for row in response.json()["error"]["details"]])

    def test_phone_is_required(self) -> None:
        response = self.post_enquiry(self.body(phone="---"))

        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.stored(), 0)

    def test_ip_throttle_429(self) -> None:
        statuses = [self.post_enquiry().status_code for _ in range(6)]

        self.assertEqual(statuses, [201] * 5 + [429])

    def test_tenant_throttle_429(self) -> None:
        with mock.patch(f"{ADMISSIONS_BUCKET}.get_rate", return_value="2/hour"):
            statuses = [self.post_enquiry(REMOTE_ADDR=f"10.0.0.{n}").status_code for n in range(3)]

        self.assertEqual(statuses, [201, 201, 429])

    def test_a_refused_request_stores_and_notifies_nothing(self) -> None:
        with (
            mock.patch(f"{ADMISSIONS_BUCKET}.get_rate", return_value="1/hour"),
            mock.patch(NOTIFY) as notify,
            self.captureOnCommitCallbacks(execute=True),
        ):
            self.post_enquiry(REMOTE_ADDR="10.0.0.1")
            refused = self.post_enquiry(REMOTE_ADDR="10.0.0.2")

        self.assertEqual(refused.status_code, 429)
        self.assertEqual(self.stored(), 1)
        notify.delay.assert_called_once()

    def test_an_exhausted_contact_bucket_still_takes_an_enquiry(self) -> None:
        contact_request = APIRequestFactory().post("/", HTTP_X_TENANT_SLUG="greenfield")
        # Patched on the contact class, so both buckets get the same one-per-hour rate.
        with mock.patch.object(PublicFormTenantThrottle, "get_rate", return_value="1/hour"):
            self.assertTrue(PublicFormTenantThrottle().allow_request(contact_request, None))
            self.assertFalse(PublicFormTenantThrottle().allow_request(contact_request, None))

            response = self.post_enquiry()

        self.assertEqual(response.status_code, 201)
        self.assertEqual(self.stored(), 1)
