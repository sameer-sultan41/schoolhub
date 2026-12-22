"""Leads — HTTP round trips, conversion and the follow-up fields (module doc §6, §11, §16).

URLs are literal strings: the URL is the contract.
"""

from __future__ import annotations

import datetime

from django.utils import timezone
from rest_framework import status

from apps.admissions.models import (
    Application,
    ApplicationStatus,
    CampaignStatus,
    Lead,
    LeadStage,
    SubmittedVia,
)
from apps.admissions.tests.base import AdmissionsAPITestCase
from apps.admissions.tests.factories import AdmissionCampaignFactory, authenticate
from apps.school_organization.tests.factories import CampusFactory, grant
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

URL = "/api/v1/leads"


class LeadTestCase(AdmissionsAPITestCase):
    def payload(self, **overrides) -> dict:
        body = {
            "guardian_name": "Sara Khan",
            "phone": "+923001112233",
            "student_name": "Ali Khan",
            "student_dob": "2019-03-04",
            "class_id": str(self.school_class.pk),
            "admission_campaign_id": str(self.campaign.pk),
        }
        body.update(overrides)
        return body

    def make_convertible_lead(self, **overrides) -> Lead:
        fields = {
            "student_dob": datetime.date(2019, 3, 4),
            "school_class": self.school_class,
            "admission_campaign": self.campaign,
        }
        fields.update(overrides)
        return self.make_lead(**fields)

    def error_fields(self, response) -> set[str]:
        return {d["field"] for d in response.json()["error"]["details"]}

    def reload(self, row):
        with tenant_context(self.tenant.id):
            row.refresh_from_db()
        return row


class LeadAuditTests(LeadTestCase):
    """`is_follow_up_due` follows the clock, so an audit row holding it shows a false change."""

    def audit_entry(self, action: str, lead_id) -> AuditLog:
        with tenant_context(self.tenant.id):
            return AuditLog.objects.get(action=action, resource_id=lead_id)

    def test_an_update_that_changes_nothing_records_no_is_follow_up_due(self) -> None:
        self.allow("admissions.lead.view", "admissions.lead.update")
        lead = self.make_lead(
            next_follow_up_at=timezone.now() - datetime.timedelta(days=1),
        )

        response = self.client.patch(f"{URL}/{lead.pk}", {}, format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertIs(response.json()["data"]["is_follow_up_due"], True)
        entry = self.audit_entry("update", lead.pk)
        self.assertNotIn("is_follow_up_due", entry.before)
        self.assertNotIn("is_follow_up_due", entry.after)

    def test_a_create_records_no_is_follow_up_due(self) -> None:
        self.allow("admissions.lead.create")

        response = self.client.post(URL, self.payload(), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertIn("is_follow_up_due", data)
        self.assertNotIn("is_follow_up_due", self.audit_entry("create", data["id"]).after)


class LeadCrudTests(LeadTestCase):
    def test_reception_can_create_lead_not_convert(self) -> None:
        """The default `reception` role: create and view, never `admissions.lead.convert`."""
        reception = self.make_staff("reception")
        authenticate(self.client, reception)

        response = self.client.post(URL, self.payload(), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        lead_id = response.json()["data"]["id"]
        self.assertEqual(self.client.get(f"{URL}/{lead_id}").status_code, status.HTTP_200_OK)
        response = self.client.post(
            f"{URL}/{lead_id}:convert",
            {"admission_campaign_id": str(self.campaign.pk)},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        with tenant_context(self.tenant.id):
            self.assertFalse(Application.objects.filter(lead_id=lead_id).exists())

    def test_a_new_lead_starts_at_stage_new_whatever_the_body_says(self) -> None:
        self.allow("admissions.lead.create")

        response = self.client.post(URL, self.payload(stage="engaged"), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual(data["stage"], LeadStage.NEW)
        self.assertIsNone(data["lead_score"])
        self.assertEqual(data["lost_reason"], "")

    def test_duplicate_phone_is_flagged_in_meta_not_blocked(self) -> None:
        self.allow("admissions.lead.view", "admissions.lead.create")
        existing = self.make_lead(phone="+923001112233")

        response = self.client.post(URL, self.payload(), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["meta"]["duplicate_of"], str(existing.pk))

    def test_lost_requires_reason(self) -> None:
        self.allow("admissions.lead.view", "admissions.lead.update")
        lead = self.make_lead()

        response = self.client.patch(f"{URL}/{lead.pk}", {"stage": "lost"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(self.error_fields(response), {"lost_reason"})
        self.assertEqual(self.reload(lead).stage, LeadStage.NEW)

        response = self.client.patch(
            f"{URL}/{lead.pk}", {"stage": "lost", "lost_reason": "Fees too high"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(lead).lost_reason, "Fees too high")

    def test_pipeline_stages_past_engaged_are_set_only_by_conversion(self) -> None:
        self.allow("admissions.lead.view", "admissions.lead.update")
        lead = self.make_lead()

        for stage in (LeadStage.APPLICATION_STARTED, LeadStage.CONVERTED):
            with self.subTest(stage=stage):
                response = self.client.patch(f"{URL}/{lead.pk}", {"stage": stage}, format="json")
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.error_fields(response), {"stage"})

    def test_patch_needs_the_update_key(self) -> None:
        self.allow("admissions.lead.view", "admissions.lead.create")
        lead = self.make_lead()

        response = self.client.patch(f"{URL}/{lead.pk}", {"notes": "Called"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_moving_the_follow_up_rearms_its_reminder(self) -> None:
        self.allow("admissions.lead.view", "admissions.lead.update")
        due = timezone.now() - datetime.timedelta(hours=1)
        lead = self.make_lead(next_follow_up_at=due, follow_up_reminded_at=timezone.now())

        response = self.client.patch(f"{URL}/{lead.pk}", {"notes": "Left a message"}, format="json")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertIsNotNone(self.reload(lead).follow_up_reminded_at)

        later = (timezone.now() + datetime.timedelta(days=1)).isoformat()
        response = self.client.patch(
            f"{URL}/{lead.pk}", {"next_follow_up_at": later}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertIsNone(self.reload(lead).follow_up_reminded_at)

    def test_the_list_filters_by_stage_and_owner_and_sorts_by_follow_up(self) -> None:
        self.allow("admissions.lead.view")
        now = timezone.now()
        later = self.make_lead(assigned_to=self.user.pk, next_follow_up_at=now)
        sooner = self.make_lead(
            assigned_to=self.user.pk, next_follow_up_at=now - datetime.timedelta(days=1)
        )
        self.make_lead(next_follow_up_at=now)
        self.make_lead(assigned_to=self.user.pk, stage=LeadStage.LOST, lost_reason="Moved")

        response = self.client.get(f"{URL}?stage=new&owner={self.user.pk}")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertIn("pagination", response.json()["meta"])
        self.assertEqual(
            [row["id"] for row in response.json()["data"]], [str(sooner.pk), str(later.pk)]
        )

    def test_is_follow_up_due_follows_the_reminder_sweep_rule(self) -> None:
        self.allow("admissions.lead.view")
        now = timezone.now()
        past = now - datetime.timedelta(hours=1)
        started = self.make_lead(stage=LeadStage.APPLICATION_STARTED, next_follow_up_at=past)
        lost = self.make_lead(stage=LeadStage.LOST, lost_reason="Moved", next_follow_up_at=past)
        future = self.make_lead(next_follow_up_at=now + datetime.timedelta(days=1))
        unset = self.make_lead(next_follow_up_at=None)

        response = self.client.get(URL)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        due = {row["id"]: row["is_follow_up_due"] for row in response.json()["data"]}
        self.assertEqual(
            due,
            {
                str(started.pk): True,
                str(lost.pk): False,
                str(future.pk): False,
                str(unset.pk): False,
            },
        )

    def test_score_filter_is_accepted(self) -> None:
        """`score__gte` is in the contract now; no lead has a score until AI-ADM-01 (D4)."""
        self.allow("admissions.lead.view")
        self.make_lead()

        response = self.client.get(f"{URL}?score__gte=50")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"], [])


class LeadConversionTests(LeadTestCase):
    def setUp(self) -> None:
        super().setUp()
        # `:convert` creates an application, so the campus it lands on must be in the reach
        # of `admissions.application.create` too.
        self.allow(
            "admissions.lead.view", "admissions.lead.convert", "admissions.application.create"
        )
        # Open today whatever today is, so the suite does not expire with the session.
        today = self.tenant.local_date()
        with tenant_context(self.tenant.id):
            self.campaign.start_date = today - datetime.timedelta(days=30)
            self.campaign.end_date = today + datetime.timedelta(days=30)
            self.campaign.save(update_fields=["start_date", "end_date"])

    def convert(self, lead: Lead, **body):
        body.setdefault("admission_campaign_id", str(self.campaign.pk))
        return self.client.post(f"{URL}/{lead.pk}:convert", body, format="json")

    def test_convert_creates_a_draft_dashboard_application(self) -> None:
        lead = self.make_convertible_lead(guardian_name="Sara Khan", student_name="Ali Khan")

        response = self.convert(lead)

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        with tenant_context(self.tenant.id):
            application = Application.objects.get(pk=data["id"])
        self.assertEqual(application.status, ApplicationStatus.DRAFT)
        self.assertEqual(application.submitted_via, SubmittedVia.DASHBOARD)
        self.assertEqual(application.lead_id, lead.pk)
        self.assertEqual(application.applicant_name, "Ali Khan")
        self.assertEqual(application.guardian_phone, lead.phone)
        self.assertEqual(application.public_token, "")
        year = timezone.now().year
        self.assertRegex(data["application_no"], rf"^APP-{year}-\d{{5}}$")
        self.assertEqual(self.reload(lead).stage, LeadStage.APPLICATION_STARTED)

    def test_application_numbers_follow_the_school_pattern(self) -> None:
        from core.tenancy.models import TenantSettings

        TenantSettings.all_tenants.update_or_create(
            tenant=self.tenant,
            defaults={"academic": {"application_number_pattern": "ADM{seq:03d}"}},
        )
        first = self.convert(self.make_convertible_lead())
        second = self.convert(self.make_convertible_lead())

        self.assertEqual(first.json()["data"]["application_no"], "ADM001")
        self.assertEqual(second.json()["data"]["application_no"], "ADM002")

    def test_a_bad_application_number_pattern_names_the_setting(self) -> None:
        from core.tenancy.models import TenantSettings

        TenantSettings.all_tenants.update_or_create(
            tenant=self.tenant,
            defaults={"academic": {"application_number_pattern": "APP-{seq:5}"}},
        )

        response = self.convert(self.make_convertible_lead())

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.error_fields(response), {"application_number_pattern"})

    def test_an_application_number_pattern_needs_a_seq_token_and_must_fit(self) -> None:
        from core.tenancy.models import TenantSettings

        for pattern in ("APP-{year}", "APPLICATION-NUMBER-{year}-{seq:020d}"):
            with self.subTest(pattern=pattern):
                TenantSettings.all_tenants.update_or_create(
                    tenant=self.tenant,
                    defaults={"academic": {"application_number_pattern": pattern}},
                )
                lead = self.make_convertible_lead()

                response = self.convert(lead)

                self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
                self.assertEqual(self.error_fields(response), {"application_number_pattern"})
                self.assertEqual(self.reload(lead).stage, LeadStage.NEW)

    def test_convert_twice_is_409(self) -> None:
        lead = self.make_convertible_lead()

        self.assertEqual(self.convert(lead).status_code, status.HTTP_201_CREATED)
        response = self.convert(lead)

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        with tenant_context(self.tenant.id):
            self.assertEqual(Application.objects.filter(lead=lead).count(), 1)

    def test_a_lost_lead_cannot_be_converted(self) -> None:
        lead = self.make_convertible_lead(stage=LeadStage.LOST, lost_reason="Moved city")

        response = self.convert(lead)

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_a_closed_campaign_takes_no_application(self) -> None:
        with tenant_context(self.tenant.id):
            self.campaign.status = CampaignStatus.CLOSED
            self.campaign.save(update_fields=["status"])

        response = self.convert(self.make_convertible_lead())

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(self.error_fields(response), {"admission_campaign_id"})

    def test_missing_date_of_birth_or_class_must_come_in_the_body(self) -> None:
        lead = self.make_lead(admission_campaign=self.campaign)

        response = self.convert(lead)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(self.error_fields(response), {"applicant_dob", "class_id"})

        response = self.convert(
            lead, applicant_dob="2019-03-04", class_id=str(self.school_class.pk)
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_the_class_must_be_one_the_campaign_targets(self) -> None:
        from apps.admissions.tests.factories import ClassFactory

        with tenant_context(self.tenant.id):
            other_class = ClassFactory(tenant=self.tenant)

        response = self.convert(self.make_convertible_lead(school_class=other_class))

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(self.error_fields(response), {"class_id"})


class LeadCampaignScopeTests(LeadTestCase):
    """A campaign named in a body resolves through the caller's record scope (ADR-0031)."""

    def setUp(self) -> None:
        super().setUp()
        grant(
            self.user,
            "admissions.lead.view",
            "admissions.lead.create",
            "admissions.lead.update",
            "admissions.lead.convert",
            "admissions.application.create",
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        today = self.tenant.local_date()
        with tenant_context(self.tenant.id):
            self.other_campus = CampusFactory(tenant=self.tenant)
            self.own_campaign, self.other_campaign = (
                AdmissionCampaignFactory(
                    tenant=self.tenant,
                    academic_session=self.session,
                    campus=campus,
                    start_date=today - datetime.timedelta(days=30),
                    end_date=today + datetime.timedelta(days=30),
                    target_class_ids=[str(self.school_class.pk)],
                )
                for campus in (self.campus, self.other_campus)
            )

    def convert(self, lead: Lead, campaign_id) -> object:
        body = {"admission_campaign_id": str(campaign_id)}
        return self.client.post(f"{URL}/{lead.pk}:convert", body, format="json")

    def applications(self) -> int:
        with tenant_context(self.tenant.id):
            return Application.objects.count()

    def test_converting_into_another_campus_campaign_is_404(self) -> None:
        lead = self.make_lead(student_dob=datetime.date(2019, 3, 4), school_class=self.school_class)
        before = self.applications()

        for campaign_id in (self.other_campaign.pk, "00000000-0000-4000-8000-000000000000"):
            with self.subTest(campaign_id=campaign_id):
                response = self.convert(lead, campaign_id)

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.applications(), before)
        self.assertEqual(self.reload(lead).stage, LeadStage.NEW)

        self.assertEqual(
            self.convert(lead, self.own_campaign.pk).status_code, status.HTTP_201_CREATED
        )

    def open_school_wide_campaign(self) -> None:
        with tenant_context(self.tenant.id):
            self.campaign.start_date = self.own_campaign.start_date
            self.campaign.end_date = self.own_campaign.end_date
            self.campaign.save(update_fields=["start_date", "end_date"])

    def test_a_school_wide_conversion_below_all_needs_the_callers_campus(self) -> None:
        # With no campus the application would be readable on every campus.
        self.open_school_wide_campaign()
        lead = self.make_lead(student_dob=datetime.date(2019, 3, 4), school_class=self.school_class)
        before = self.applications()

        refused = self.convert(lead, self.campaign.pk)
        elsewhere = self.client.post(
            f"{URL}/{lead.pk}:convert",
            {
                "admission_campaign_id": str(self.campaign.pk),
                "campus_id": str(self.other_campus.pk),
            },
            format="json",
        )
        after_refusals = self.applications()
        placed = self.client.post(
            f"{URL}/{lead.pk}:convert",
            {"admission_campaign_id": str(self.campaign.pk), "campus_id": str(self.campus.pk)},
            format="json",
        )

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(refused), {"admission_campaign_id"})
        self.assertEqual(elsewhere.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(elsewhere), {"campus_id"})
        self.assertEqual(after_refusals, before)
        self.assertEqual(placed.status_code, status.HTTP_201_CREATED, placed.json())
        with tenant_context(self.tenant.id):
            application = Application.objects.get(pk=placed.json()["data"]["id"])
        self.assertEqual(application.campus_id, self.campus.pk)

    def test_a_campus_campaign_keeps_its_own_campus(self) -> None:
        self.allow("admissions.application.create")
        lead = self.make_lead(student_dob=datetime.date(2019, 3, 4), school_class=self.school_class)

        response = self.client.post(
            f"{URL}/{lead.pk}:convert",
            {
                "admission_campaign_id": str(self.own_campaign.pk),
                "campus_id": str(self.other_campus.pk),
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"campus_id"})
        self.assertEqual(self.reload(lead).stage, LeadStage.NEW)

    def test_a_lead_cannot_name_another_campus_campaign(self) -> None:
        response = self.client.post(
            URL, self.payload(admission_campaign_id=str(self.other_campaign.pk)), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"admission_campaign_id"})

    def test_a_lead_cannot_be_moved_onto_another_campus_campaign(self) -> None:
        lead = self.make_lead(admission_campaign=self.own_campaign)

        response = self.client.patch(
            f"{URL}/{lead.pk}",
            {"admission_campaign_id": str(self.other_campaign.pk)},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"admission_campaign_id"})
        self.assertEqual(self.reload(lead).admission_campaign_id, self.own_campaign.pk)

    def test_campus_numbers_count_per_campus_and_need_a_campus(self) -> None:
        from core.tenancy.models import TenantSettings

        TenantSettings.all_tenants.update_or_create(
            tenant=self.tenant,
            defaults={"academic": {"application_number_pattern": "{campus}-{seq:03d}"}},
        )
        lead = self.make_lead(student_dob=datetime.date(2019, 3, 4), school_class=self.school_class)

        response = self.convert(lead, self.own_campaign.pk)

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["data"]["application_no"], f"{self.campus.code}-001")

        # The base campaign has no campus: it is for every campus, so it has no code. Only a
        # role reaching every campus may leave the application's campus empty.
        self.allow("admissions.application.create")
        school_wide = self.make_lead(
            student_dob=datetime.date(2019, 3, 4), school_class=self.school_class
        )
        with tenant_context(self.tenant.id):
            self.campaign.start_date = self.own_campaign.start_date
            self.campaign.end_date = self.own_campaign.end_date
            self.campaign.save(update_fields=["start_date", "end_date"])
        response = self.convert(school_wide, self.campaign.pk)

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.error_fields(response), {"application_number_pattern"})

    def test_each_campus_counts_its_own_series(self) -> None:
        from core.tenancy.models import TenantSettings

        self.allow("admissions.campaign.view", "admissions.application.create")
        TenantSettings.all_tenants.update_or_create(
            tenant=self.tenant,
            defaults={"academic": {"application_number_pattern": "{campus}-{seq:03d}"}},
        )
        numbers = []
        for campaign in (self.own_campaign, self.other_campaign, self.own_campaign):
            lead = self.make_lead(
                student_dob=datetime.date(2019, 3, 4), school_class=self.school_class
            )
            response = self.convert(lead, campaign.pk)
            self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
            numbers.append(response.json()["data"]["application_no"])

        own, other = self.campus.code, self.other_campus.code
        self.assertEqual(numbers, [f"{own}-001", f"{other}-001", f"{own}-002"])
