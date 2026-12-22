"""Applications — HTTP round trips (module doc §6, §11, §16; D3, D5, D8).

URLs are literal strings: the URL is the contract.
"""

from __future__ import annotations

import datetime

from rest_framework import status

from apps.admissions.applications.tests.base import APPLICATIONS_URL as URL
from apps.admissions.applications.tests.base import ApplicationsTestCase
from apps.admissions.models import (
    Application,
    ApplicationStatus,
    CampaignStatus,
    DecisionStatus,
    LeadStage,
    SubmittedVia,
)
from apps.admissions.tests.factories import (
    AdmissionCampaignFactory,
    CampusFactory,
    UserFactory,
    authenticate,
    grant,
)
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

# Creating needs the campaign to be readable too: it is resolved under the caller's scope.
CREATE = ("admissions.application.create", "admissions.campaign.view")
# An action finds its row under the read key and its own (ADR-0031 decision 3).
UPDATE = ("admissions.application.view", "admissions.application.update")

FORM = {
    "fields": [
        {"key": "transport", "label": "Needs transport", "type": "boolean", "required": True},
        {"key": "previous_school", "label": "Previous school", "type": "text"},
    ]
}


class ApplicationCreateTests(ApplicationsTestCase):
    def test_creating_needs_the_create_key(self) -> None:
        self.allow("admissions.application.view")
        self.assertEqual(
            self.client.post(URL, self.payload(), format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        self.allow(*CREATE)
        response = self.client.post(URL, self.payload(status="accepted"), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual(data["status"], ApplicationStatus.DRAFT)
        self.assertEqual(data["submitted_via"], SubmittedVia.DASHBOARD)
        self.assertNotIn("public_token", data)
        self.assertNotIn("tracking_link_hash", data)

    def test_a_draft_gets_its_number_at_creation(self) -> None:
        self.allow(*CREATE)
        year = self.tenant.local_date().year

        first = self.client.post(URL, self.payload(), format="json").json()["data"]
        second = self.client.post(URL, self.payload(), format="json").json()["data"]

        self.assertEqual(first["application_no"], f"APP-{year}-00001")
        self.assertEqual(second["application_no"], f"APP-{year}-00002")

    def test_closed_campaign_refuses_without_override(self) -> None:
        self.allow(*CREATE)
        self.set_campaign(status=CampaignStatus.CLOSED)

        response = self.client.post(URL, self.payload(), format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("admission_campaign_id", self.error_fields(response))

    def test_an_ended_campaign_refuses_without_override(self) -> None:
        self.allow(*CREATE)
        yesterday = self.tenant.local_date() - datetime.timedelta(days=1)
        self.set_campaign(start_date=yesterday - datetime.timedelta(days=30), end_date=yesterday)

        response = self.client.post(URL, self.payload(), format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("admission_campaign_id", self.error_fields(response))

    def test_late_override_needs_campaign_update_key_and_is_audited(self) -> None:
        self.allow(*CREATE)
        self.set_campaign(status=CampaignStatus.CLOSED)
        self.assertEqual(
            self.client.post(URL, self.payload(), format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )

        self.allow("admissions.campaign.update")
        response = self.client.post(URL, self.payload(), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        application_id = response.json()["data"]["id"]
        entry = self.audit_entry(action="late_override", resource_id=application_id)
        self.assertEqual(entry.actor_id, self.user.pk)
        self.assertEqual(entry.after["admission_campaign_id"], str(self.campaign.pk))

    def test_an_open_campaign_writes_no_late_override_entry(self) -> None:
        self.allow(*CREATE, "admissions.campaign.update")

        response = self.client.post(URL, self.payload(), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertIsNone(self.audit_entry(action="late_override"))

    def test_a_draft_campaign_refuses_even_with_override(self) -> None:
        self.allow(*CREATE, "admissions.campaign.update")
        self.set_campaign(status=CampaignStatus.DRAFT)

        response = self.client.post(URL, self.payload(), format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_the_class_must_be_one_the_campaign_targets(self) -> None:
        self.allow(*CREATE)
        with tenant_context(self.tenant.id):
            from apps.admissions.tests.factories import ClassFactory

            other_class = ClassFactory(tenant=self.tenant)

        response = self.client.post(URL, self.payload(class_id=str(other_class.pk)), format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("class_id", self.error_fields(response))

    def test_a_campaign_campus_wins_and_a_different_campus_is_refused(self) -> None:
        self.allow(*CREATE)
        self.set_campaign(campus=self.campus)
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)

        refused = self.client.post(URL, self.payload(campus_id=str(elsewhere.pk)), format="json")
        created = self.client.post(URL, self.payload(), format="json")

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("campus_id", self.error_fields(refused))
        self.assertEqual(created.json()["data"]["campus_id"], str(self.campus.pk))

    def test_a_campaign_outside_the_callers_campus_scope_is_404(self) -> None:
        self.set_campaign(campus=self.campus)
        with tenant_context(self.tenant.id):
            elsewhere = AdmissionCampaignFactory(
                tenant=self.tenant,
                academic_session=self.session,
                campus=CampusFactory(tenant=self.tenant),
                target_class_ids=[str(self.school_class.pk)],
            )
        scoped = UserFactory(tenant=self.tenant)
        grant(scoped, *CREATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, scoped)

        refused = self.client.post(
            URL, self.payload(admission_campaign_id=str(elsewhere.pk)), format="json"
        )
        created = self.client.post(URL, self.payload(), format="json")

        self.assertEqual(refused.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())

    def test_the_guardian_phone_is_normalized(self) -> None:
        self.allow(*CREATE)

        response = self.client.post(
            URL, self.payload(guardian_phone="+92 300-111 2233"), format="json"
        )

        self.assertEqual(response.json()["data"]["guardian_phone"], "+923001112233")

    def test_a_guardian_phone_with_no_digits_is_refused(self) -> None:
        self.allow(*CREATE)

        response = self.client.post(URL, self.payload(guardian_phone=" - ( ) "), format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("guardian_phone", self.error_fields(response))


class ApplicationFormDataTests(ApplicationsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.set_campaign(form_schema=FORM)
        self.allow(*CREATE, *UPDATE)

    def test_form_data_errors_are_keyed_under_form_data(self) -> None:
        response = self.client.post(
            URL, self.payload(form_data={"transport": "yes", "colour": "red"}), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"form_data.transport", "form_data.colour"})

    def test_a_draft_may_leave_a_required_answer_blank(self) -> None:
        response = self.client.post(
            URL, self.payload(form_data={"previous_school": "Beacon"}), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["data"]["form_data"], {"previous_school": "Beacon"})

    def test_submitting_needs_every_required_answer(self) -> None:
        draft = self.client.post(URL, self.payload(), format="json").json()["data"]

        refused = self.client.post(f"{URL}/{draft['id']}:submit", format="json")
        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(refused), {"form_data.transport"})

        self.client.patch(f"{URL}/{draft['id']}", {"form_data": {"transport": True}}, format="json")
        submitted = self.client.post(f"{URL}/{draft['id']}:submit", format="json")
        self.assertEqual(submitted.status_code, status.HTTP_200_OK, submitted.json())


class ApplicationLifecycleTests(ApplicationsTestCase):
    def test_submit_sets_submitted_at_and_converts_the_lead(self) -> None:
        self.allow(*UPDATE)
        lead = self.make_lead(stage=LeadStage.APPLICATION_STARTED)
        application = self.make_application(lead=lead)

        response = self.client.post(f"{URL}/{application.pk}:submit", format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["status"], ApplicationStatus.SUBMITTED)
        self.assertIsNotNone(self.reload(application).submitted_at)
        self.assertEqual(self.reload(lead).stage, LeadStage.CONVERTED)

    def test_submitting_twice_is_409_invalid_transition(self) -> None:
        self.allow(*UPDATE)
        application = self.make_application(status=ApplicationStatus.SUBMITTED)

        response = self.client.post(f"{URL}/{application.pk}:submit", format="json")

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(response.json()["error"]["code"], "invalid_transition")

    def test_the_actions_need_the_update_key(self) -> None:
        self.allow("admissions.application.view")
        for verb in ("submit", "withdraw", "review", "reissue-token"):
            with self.subTest(verb=verb):
                response = self.client.post(
                    f"{URL}/{self.application.pk}:{verb}", {"reason": "x"}, format="json"
                )
                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_review_sets_reviewer_and_notes(self) -> None:
        self.allow(*UPDATE)
        application = self.make_application(status=ApplicationStatus.SUBMITTED)

        response = self.client.post(
            f"{URL}/{application.pk}:review", {"review_notes": "Looks fine."}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        application = self.reload(application)
        self.assertEqual(application.status, ApplicationStatus.UNDER_REVIEW)
        self.assertEqual(application.reviewed_by, self.user.pk)
        self.assertEqual(application.review_notes, "Looks fine.")

    def test_review_only_starts_from_submitted_or_documents_pending(self) -> None:
        self.allow(*UPDATE)
        application = self.make_application(status=ApplicationStatus.DECISION_PENDING)
        decision = self.make_decision(application=application)

        response = self.client.post(f"{URL}/{application.pk}:review", {}, format="json")

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(response.json()["error"]["code"], "invalid_transition")
        self.assertEqual(self.reload(application).status, ApplicationStatus.DECISION_PENDING)
        self.assertEqual(self.reload(decision).status, DecisionStatus.PENDING_APPROVAL)

    def test_submit_rechecks_the_placement(self) -> None:
        self.allow(*UPDATE)
        with tenant_context(self.tenant.id):
            self.school_class.is_active = False
            self.school_class.save(update_fields=["is_active"])

        response = self.client.post(f"{URL}/{self.application.pk}:submit", format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"class_id"})
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.DRAFT)

    def test_withdraw_keeps_the_reason_on_the_row_and_audits_only_its_length(self) -> None:
        self.allow(*UPDATE)
        application = self.make_application(status=ApplicationStatus.UNDER_REVIEW)
        reason = "Moving city; call 0300-1234567."

        refused = self.client.post(f"{URL}/{application.pk}:withdraw", {}, format="json")
        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("reason", self.error_fields(refused))

        response = self.client.post(
            f"{URL}/{application.pk}:withdraw", {"reason": reason}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        row = self.reload(application)
        self.assertEqual(row.status, ApplicationStatus.WITHDRAWN)
        self.assertEqual(row.withdrawal_reason, reason)
        entry = self.audit_entry(action="withdraw", resource_id=application.pk)
        self.assertEqual(entry.after["reason_length"], len(reason))
        self.assertNotIn("reason", entry.after)
        self.assertNotIn(reason, str(entry.after))

    def test_withdrawing_an_enrolled_application_is_409(self) -> None:
        self.allow(*UPDATE)
        application = self.make_application(status=ApplicationStatus.ENROLLED)

        response = self.client.post(
            f"{URL}/{application.pk}:withdraw", {"reason": "Late."}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)

    def test_a_decided_application_refuses_edits(self) -> None:
        self.allow(*UPDATE)
        application = self.make_application(status=ApplicationStatus.ACCEPTED)

        response = self.client.patch(
            f"{URL}/{application.pk}", {"applicant_name": "Changed"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_put_and_delete_are_not_routed(self) -> None:
        self.allow_everything()
        url = f"{URL}/{self.application.pk}"

        self.assertEqual(self.client.put(url, self.payload(), format="json").status_code, 405)
        self.assertEqual(self.client.delete(url).status_code, 405)


class DuplicateApplicantTests(ApplicationsTestCase):
    def test_duplicate_applicant_flagged(self) -> None:
        self.allow(*UPDATE)
        dob = datetime.date(2020, 5, 1)
        earlier = self.make_application(
            applicant_name="Ali Khan",
            applicant_dob=dob,
            guardian_phone="+923001112233",
            status=ApplicationStatus.SUBMITTED,
        )
        with tenant_context(self.tenant.id):
            other_campaign = AdmissionCampaignFactory(
                tenant=self.tenant,
                academic_session=self.session,
                target_class_ids=[str(self.school_class.pk)],
            )
        elsewhere = self.make_application(
            admission_campaign=other_campaign,
            applicant_name="Ali Khan",
            applicant_dob=dob,
            guardian_phone="+923001112233",
        )
        application = self.make_application(
            applicant_name="ali khan", applicant_dob=dob, guardian_phone="+923001112233"
        )

        response = self.client.post(f"{URL}/{application.pk}:submit", format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        duplicates = response.json()["meta"]["duplicates"]
        self.assertEqual(duplicates, [str(earlier.pk)])
        self.assertNotIn(str(elsewhere.pk), duplicates)

    def test_no_duplicate_gives_an_empty_list(self) -> None:
        self.allow(*UPDATE)

        response = self.client.post(f"{URL}/{self.application.pk}:submit", format="json")

        self.assertEqual(response.json()["meta"]["duplicates"], [])


class ApplicationListTests(ApplicationsTestCase):
    def test_the_list_filters_by_campaign_and_status(self) -> None:
        self.allow("admissions.application.view")
        submitted = self.make_application(status=ApplicationStatus.SUBMITTED)

        rows = self.client.get(URL, {"campaign": str(self.campaign.pk), "status": "submitted"})

        self.assertEqual(rows.status_code, status.HTTP_200_OK)
        self.assertEqual([row["id"] for row in rows.json()["data"]], [str(submitted.pk)])
        self.assertIn("page", rows.json()["meta"]["pagination"])

    def test_reissue_token_returns_it_once_and_stores_only_its_hash(self) -> None:
        self.allow(*UPDATE)

        response = self.client.post(f"{URL}/{self.application.pk}:reissue-token", format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        token = response.json()["data"]["token"]
        self.assertGreaterEqual(len(token), 40)
        self.assertEqual(response["Cache-Control"], "no-store")
        detail = self.client.get(f"{URL}/{self.application.pk}")
        self.assertNotIn(token, detail.content.decode())
        with tenant_context(self.tenant.id):
            self.assertFalse(Application.objects.filter(public_token=token).exists())
        entry = self.audit_entry(action="reissue_token", resource_id=self.application.pk)
        self.assertNotIn(token, str(entry.after))
