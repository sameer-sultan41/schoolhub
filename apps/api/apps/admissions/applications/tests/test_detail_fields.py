"""The application detail's server-driven fields (`allowed_actions`, `missing`,
`submit_requires_override`), the late-override reason on `:submit`, and the tracking URL
`:reissue-token` returns."""

from __future__ import annotations

import datetime
from urllib.parse import parse_qs, urlsplit

from rest_framework import status

from apps.admissions.applications.tests.base import APPLICATIONS_URL as URL
from apps.admissions.applications.tests.base import ApplicationsTestCase
from apps.admissions.models import (
    ApplicationStatus,
    CampaignStatus,
    DocumentType,
    VerificationStatus,
)
from apps.website_cms.urls_builder import platform_site_url
from core.tenancy.context import tenant_context

S = ApplicationStatus
UPDATE = ("admissions.application.view", "admissions.application.update")

#: Order is the API's: edit, submit, review, draft_decision, withdraw, reissue_token.
ACTIONS_BY_STATUS = {
    S.DRAFT: ["edit", "submit", "withdraw", "reissue_token"],
    S.SUBMITTED: ["edit", "review", "withdraw", "reissue_token"],
    S.UNDER_REVIEW: ["edit", "draft_decision", "withdraw", "reissue_token"],
    S.DOCUMENTS_PENDING: ["edit", "review", "withdraw", "reissue_token"],
    S.INTERVIEW_SCHEDULED: ["edit", "withdraw", "reissue_token"],
    S.DECISION_PENDING: ["withdraw", "reissue_token"],
    S.WAITLISTED: ["draft_decision", "withdraw", "reissue_token"],
    S.ACCEPTED: ["withdraw", "reissue_token"],
    S.REJECTED: ["reissue_token"],
    S.WITHDRAWN: ["reissue_token"],
    S.ENROLLED: ["reissue_token"],
    S.OFFER_LAPSED: ["reissue_token"],
}


class AllowedActionsTests(ApplicationsTestCase):
    def detail(self, application) -> dict:
        response = self.client.get(f"{URL}/{application.pk}")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return response.json()["data"]

    def test_the_detail_offers_what_the_state_machine_allows_per_status(self) -> None:
        self.allow(*UPDATE)
        self.assertEqual(set(ACTIONS_BY_STATUS), set(ApplicationStatus.values))

        for application_status, actions in ACTIONS_BY_STATUS.items():
            with self.subTest(status=application_status):
                application = self.make_application(status=application_status)
                self.assertEqual(self.detail(application)["allowed_actions"], actions)

    def test_edit_is_offered_exactly_where_the_api_accepts_one(self) -> None:
        self.allow(*UPDATE)

        for application_status in ApplicationStatus.values:
            with self.subTest(status=application_status):
                application = self.make_application(status=application_status)
                offered = "edit" in self.detail(application)["allowed_actions"]

                response = self.client.patch(
                    f"{URL}/{application.pk}", {"guardian_name": "Sana Raza"}, format="json"
                )

                self.assertEqual(response.status_code == status.HTTP_200_OK, offered)

    def test_the_list_carries_none_of_the_detail_fields(self) -> None:
        self.allow(*UPDATE)

        row = self.client.get(URL).json()["data"][0]

        for name in ("allowed_actions", "missing", "submit_requires_override"):
            self.assertNotIn(name, row)


class MissingTests(ApplicationsTestCase):
    def missing(self, application=None) -> list[str]:
        application = application or self.application
        return self.client.get(f"{URL}/{application.pk}").json()["data"]["missing"]

    def test_a_complete_application_misses_nothing(self) -> None:
        self.allow(*UPDATE)

        self.assertEqual(self.missing(), [])

    def test_it_names_a_blank_required_field_an_unanswered_question_and_a_document(self) -> None:
        self.allow(*UPDATE)
        self.set_campaign(
            form_schema={
                "fields": [
                    {
                        "key": "transport",
                        "label": "Needs transport",
                        "type": "boolean",
                        "required": True,
                    }
                ]
            },
            required_documents=[DocumentType.BIRTH_CERTIFICATE],
        )
        application = self.make_application(guardian_name="")

        self.assertEqual(
            self.missing(application),
            ["guardian_name", "form_data.transport", "documents.birth_certificate"],
        )

    def test_only_a_verified_document_counts(self) -> None:
        self.allow(*UPDATE)
        self.set_campaign(required_documents=[DocumentType.BIRTH_CERTIFICATE])
        document = self.make_document(verification_status=VerificationStatus.PENDING)
        self.assertEqual(self.missing(), ["documents.birth_certificate"])

        document.verification_status = VerificationStatus.VERIFIED
        with tenant_context(self.tenant.id):
            document.save()

        self.assertEqual(self.missing(), [])


class SubmitRequiresOverrideTests(ApplicationsTestCase):
    def flag(self) -> bool:
        response = self.client.get(f"{URL}/{self.application.pk}")
        return response.json()["data"]["submit_requires_override"]

    def test_an_open_campaign_in_its_window_needs_none(self) -> None:
        self.allow(*UPDATE)

        self.assertFalse(self.flag())

    def test_a_closed_campaign_needs_one(self) -> None:
        self.allow(*UPDATE)
        self.set_campaign(status=CampaignStatus.CLOSED)

        self.assertTrue(self.flag())

    def test_an_ended_open_campaign_needs_one_by_the_school_s_local_date(self) -> None:
        self.allow(*UPDATE)
        yesterday = self.tenant.local_date() - datetime.timedelta(days=1)
        self.set_campaign(start_date=yesterday - datetime.timedelta(days=30), end_date=yesterday)

        self.assertTrue(self.flag())

    def test_a_campaign_an_override_cannot_reopen_needs_none(self) -> None:
        self.allow(*UPDATE)
        for campaign_status in (CampaignStatus.DRAFT, CampaignStatus.ARCHIVED):
            with self.subTest(status=campaign_status):
                self.set_campaign(status=campaign_status)
                self.assertFalse(self.flag())

    def test_an_application_past_draft_needs_none(self) -> None:
        self.allow(*UPDATE)
        self.set_campaign(status=CampaignStatus.CLOSED)
        submitted = self.make_application(status=S.SUBMITTED)

        response = self.client.get(f"{URL}/{submitted.pk}")

        self.assertFalse(response.json()["data"]["submit_requires_override"])


class LateSubmitReasonTests(ApplicationsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*UPDATE)
        self.set_campaign(status=CampaignStatus.CLOSED)

    def submit(self, body: dict | None = None):
        return self.client.post(f"{URL}/{self.application.pk}:submit", body or {}, format="json")

    def test_a_late_override_needs_a_reason(self) -> None:
        self.allow("admissions.campaign.update")
        for body in ({}, {"override_reason": ""}, {"override_reason": "   "}):
            with self.subTest(body=body):
                response = self.submit(body)
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.error_fields(response), {"override_reason"})
        self.assertEqual(self.reload(self.application).status, S.DRAFT)

    def test_the_reason_is_stored_in_the_audit_entry(self) -> None:
        self.allow("admissions.campaign.update")
        response = self.submit({"override_reason": "  Board approved a late seat.  "})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        entry = self.audit_entry(action="late_override", resource_id=self.application.pk)
        self.assertEqual(entry.after["override_reason"], "Board approved a late seat.")
        self.assertEqual(entry.after["step"], "submit")

    def test_an_on_time_submit_needs_and_audits_no_reason(self) -> None:
        self.allow("admissions.campaign.update")
        self.set_campaign(status=CampaignStatus.OPEN)

        response = self.submit()

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertIsNone(self.audit_entry(action="late_override"))

    def test_without_the_key_a_late_submit_is_refused_for_the_campaign_not_the_reason(self) -> None:
        response = self.submit({"override_reason": "Please."})

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"admission_campaign_id"})


class ReissueTrackingUrlTests(ApplicationsTestCase):
    def test_it_returns_the_platform_site_link_with_the_token_in_the_t_fragment(self) -> None:
        self.allow(*UPDATE)

        response = self.client.post(f"{URL}/{self.application.pk}:reissue-token", format="json")

        data = response.json()["data"]
        parts = urlsplit(data["tracking_url"])
        self.assertEqual(parts.path, "/admissions/track")
        self.assertEqual(parse_qs(parts.fragment), {"t": [data["token"]]})
        self.assertEqual(parts.query, "")
        self.assertEqual(
            data["tracking_url"],
            platform_site_url(self.tenant, f"/admissions/track#t={data['token']}"),
        )

    def test_it_reissues_on_every_status(self) -> None:
        self.allow(*UPDATE)

        for application_status in ApplicationStatus.values:
            with self.subTest(status=application_status):
                application = self.make_application(status=application_status)
                response = self.client.post(f"{URL}/{application.pk}:reissue-token", format="json")
                self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_the_new_link_is_not_cached(self) -> None:
        self.allow(*UPDATE)

        response = self.client.post(f"{URL}/{self.application.pk}:reissue-token", format="json")

        self.assertEqual(response["Cache-Control"], "no-store")
