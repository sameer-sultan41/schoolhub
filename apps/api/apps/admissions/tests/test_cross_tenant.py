"""Cross-tenant isolation for the admissions module.

testing-strategy.md §3 and AGENTS.md invariant 2: a tenant-A caller reaching for a
tenant-B resource gets **404, never 403**. The acting user holds every key in the
module and the flag is on for both tenants, so a denial can only come from tenancy.

The module has no routes yet (they arrive per resource, each with its entries here),
so today this pins the database half: under tenant A's context no admissions table
returns tenant B's rows, even through the unscoped `all_tenants` manager, because the
RLS policy and not the manager is the boundary.
"""

from __future__ import annotations

import datetime
import uuid
from unittest import mock

from django.core.cache import cache
from django.db import InternalError, ProgrammingError, transaction
from django.utils import timezone

from apps.admissions.applications.services import issue_public_token, issue_tracking_link
from apps.admissions.models import (
    AdmissionCampaign,
    AdmissionDecision,
    Application,
    ApplicationDocument,
    ApplicationDocumentUpload,
    ApplicationStatus,
    CampaignStatus,
    Enquiry,
    Interview,
    Lead,
)
from apps.admissions.public.tests.base import PLATFORM as PUBLIC_PLATFORM
from apps.admissions.public.tests.base import PublicAdmissionsCase, make_school
from apps.admissions.tests.base import AdmissionsAPITestCase
from apps.admissions.tests.factories import (
    AcademicSessionFactory,
    AdmissionCampaignFactory,
    AdmissionDecisionFactory,
    ApplicationDocumentFactory,
    ApplicationFactory,
    CampusFactory,
    ClassFactory,
    EnquiryFactory,
    FileFactory,
    InterviewFactory,
    LeadFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
)
from apps.admissions.views import FEATURE
from apps.school_organization.tests.factories import SectionFactory
from apps.student_management.models import Student, StudentGuardian
from apps.student_management.tests.factories import GuardianFactory
from core.files.storage import NullPresigner
from core.jobs.models import BackgroundJob
from core.rbac.registry import registry
from core.tenancy.context import tenant_context


def _build_world(tenant) -> dict:
    """One row in every admissions table, all inside ``tenant``."""
    with tenant_context(tenant.id):
        campus = CampusFactory(tenant=tenant)
        school_class = ClassFactory(tenant=tenant)
        campaign = AdmissionCampaignFactory(
            tenant=tenant, academic_session=AcademicSessionFactory(tenant=tenant), campus=campus
        )
        enquiry = EnquiryFactory(tenant=tenant, admission_campaign=campaign)
        lead = LeadFactory(tenant=tenant, enquiry=enquiry, admission_campaign=campaign)
        application = ApplicationFactory(
            tenant=tenant,
            admission_campaign=campaign,
            lead=lead,
            school_class=school_class,
            campus=campus,
        )
        document = ApplicationDocumentFactory(
            tenant=tenant,
            application=application,
            file=FileFactory(tenant=tenant, purpose="admissions.application-document"),
        )
        upload = ApplicationDocumentUpload.objects.create(
            tenant=tenant,
            application=application,
            document_type="photo",
            file=FileFactory(tenant=tenant, purpose="admissions.application-document"),
        )
        interview = InterviewFactory(
            tenant=tenant,
            application=application,
            interviewer=StaffFactory(tenant=tenant, campus=campus),
        )
        decision = AdmissionDecisionFactory(tenant=tenant, application=application)
    return {
        AdmissionCampaign: campaign,
        Enquiry: enquiry,
        Lead: lead,
        Application: application,
        ApplicationDocument: document,
        ApplicationDocumentUpload: upload,
        Interview: interview,
        AdmissionDecision: decision,
    }


class AdmissionsCrossTenantTestCase(AdmissionsAPITestCase):
    """A complete, self-consistent second tenant alongside the first."""

    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, FEATURE)
        self.own_rows = _build_world(self.tenant)
        self.other_rows = _build_world(self.other)


class RowLevelIsolationTests(AdmissionsCrossTenantTestCase):
    def test_no_admissions_table_returns_another_tenants_rows(self) -> None:
        with tenant_context(self.tenant.id):
            for model, row in self.other_rows.items():
                with self.subTest(table=model._meta.db_table):
                    self.assertFalse(model.all_tenants.filter(pk=row.pk).exists())

    def test_an_update_aimed_at_a_foreign_row_matches_nothing(self) -> None:
        """USING: the foreign row is outside what the update can see."""
        with tenant_context(self.tenant.id):
            updated = Application.all_tenants.filter(pk=self.other_rows[Application].pk).update(
                review_notes="leaked", updated_at=timezone.now()
            )

        self.assertEqual(updated, 0)

    def test_moving_an_own_row_into_another_tenant_is_rejected(self) -> None:
        """WITH CHECK: an own row cannot be rewritten to carry another school's tenant_id."""
        for model, row in self.own_rows.items():
            with (
                self.subTest(table=model._meta.db_table),
                tenant_context(self.tenant.id),
                self.assertRaises((InternalError, ProgrammingError)),
                transaction.atomic(),
            ):
                model.all_tenants.filter(pk=row.pk).update(tenant_id=self.other.id)


class PositiveControlTests(AdmissionsCrossTenantTestCase):
    """Without this, every assertion above could pass for the wrong reason."""

    def test_the_same_lookups_find_the_callers_own_rows(self) -> None:
        with tenant_context(self.tenant.id):
            for model, row in self.own_rows.items():
                with self.subTest(table=model._meta.db_table):
                    self.assertTrue(model.all_tenants.filter(pk=row.pk).exists())


class CampaignRouteIsolationTests(AdmissionsCrossTenantTestCase):
    """Every `/admission-campaigns` route: a foreign campaign is 404, never 403."""

    URL = "/api/v1/admission-campaigns"

    def setUp(self) -> None:
        super().setUp()
        self.foreign = self.other_rows[AdmissionCampaign]

    def test_the_list_never_contains_another_tenants_campaign(self) -> None:
        ids = {row["id"] for row in self.client.get(self.URL).json()["data"]}

        self.assertIn(str(self.own_rows[AdmissionCampaign].pk), ids)
        self.assertNotIn(str(self.foreign.pk), ids)

    def test_reading_another_tenants_campaign_is_404(self) -> None:
        response = self.client.get(f"{self.URL}/{self.foreign.pk}")

        self.assertEqual(response.status_code, 404)

    def test_patching_another_tenants_campaign_is_404(self) -> None:
        response = self.client.patch(
            f"{self.URL}/{self.foreign.pk}", {"seats_target": 1}, format="json"
        )

        self.assertEqual(response.status_code, 404)

    def test_every_colon_action_on_another_tenants_campaign_is_404(self) -> None:
        own_session = self.own_rows[AdmissionCampaign].academic_session_id
        counts_before = self._campaign_counts()
        for verb, body in (
            ("publish", {}),
            ("close", {}),
            ("clone", {"academic_session_id": str(own_session)}),
        ):
            with self.subTest(verb=verb):
                response = self.client.post(
                    f"{self.URL}/{self.foreign.pk}:{verb}", body, format="json"
                )
                self.assertEqual(response.status_code, 404)
        with tenant_context(self.other.id):
            self.foreign.refresh_from_db()
        # Status and the flag together: a leaked publish then close would net to unpublished.
        self.assertEqual(self.foreign.status, CampaignStatus.OPEN)
        self.assertFalse(self.foreign.is_published_on_website)
        self.assertEqual(self._campaign_counts(), counts_before, "a clone was created")

    def _campaign_counts(self) -> tuple[int, int]:
        counts = []
        for tenant in (self.tenant, self.other):
            with tenant_context(tenant.id):
                counts.append(AdmissionCampaign.objects.count())
        return counts[0], counts[1]

    def test_creating_in_another_tenants_session_or_class_is_rejected(self) -> None:
        own = self.own_rows[AdmissionCampaign]
        other = self.foreign
        base = {
            "name": "Smuggled",
            "academic_session_id": str(own.academic_session_id),
            "start_date": own.start_date.isoformat(),
            "end_date": own.end_date.isoformat(),
        }
        foreign_class = self.other_rows[Application].school_class_id
        for body in (
            {**base, "academic_session_id": str(other.academic_session_id)},
            {**base, "target_class_ids": [str(foreign_class)]},
        ):
            with self.subTest(body=body):
                response = self.client.post(self.URL, body, format="json")
                self.assertEqual(response.status_code, 400)

    def test_cloning_an_own_campaign_into_another_tenants_session_is_rejected(self) -> None:
        own = self.own_rows[AdmissionCampaign]
        response = self.client.post(
            f"{self.URL}/{own.pk}:clone",
            {"academic_session_id": str(self.foreign.academic_session_id)},
            format="json",
        )

        self.assertEqual(response.status_code, 400)


class EnquiryRouteIsolationTests(AdmissionsCrossTenantTestCase):
    """Every `/enquiries` route: a foreign enquiry is 404, never 403."""

    URL = "/api/v1/enquiries"

    def setUp(self) -> None:
        super().setUp()
        self.foreign = self.other_rows[Enquiry]
        self.own = self.own_rows[Enquiry]

    def test_the_list_never_contains_another_tenants_enquiry(self) -> None:
        ids = {row["id"] for row in self.client.get(self.URL).json()["data"]}

        self.assertIn(str(self.own.pk), ids)
        self.assertNotIn(str(self.foreign.pk), ids)

    def test_reading_or_patching_another_tenants_enquiry_is_404(self) -> None:
        url = f"{self.URL}/{self.foreign.pk}"

        self.assertEqual(self.client.get(url).status_code, 404)
        response = self.client.patch(url, {"enquirer_name": "Leaked"}, format="json")
        self.assertEqual(response.status_code, 404)

    def test_every_colon_action_on_another_tenants_enquiry_is_404(self) -> None:
        for verb, body in (
            ("convert-to-lead", {"student_name": "Leaked"}),
            ("merge", {"drop_id": str(self.own.pk)}),
        ):
            with self.subTest(verb=verb):
                response = self.client.post(
                    f"{self.URL}/{self.foreign.pk}:{verb}", body, format="json"
                )
                self.assertEqual(response.status_code, 404)
        with tenant_context(self.other.id):
            self.foreign.refresh_from_db()
            self.assertEqual(Lead.objects.filter(enquiry=self.foreign).count(), 1)
        self.assertEqual(self.foreign.status, "new")

    def test_merging_another_tenants_enquiry_into_an_own_one_is_404(self) -> None:
        response = self.client.post(
            f"{self.URL}/{self.own.pk}:merge", {"drop_id": str(self.foreign.pk)}, format="json"
        )

        self.assertEqual(response.status_code, 404)
        with tenant_context(self.other.id):
            self.foreign.refresh_from_db()
        self.assertEqual(self.foreign.status, "new")

    def test_creating_against_another_tenants_campaign_or_class_is_rejected(self) -> None:
        base = {"enquirer_name": "Sara", "phone": "+923001112233"}
        for body in (
            {**base, "admission_campaign_id": str(self.other_rows[AdmissionCampaign].pk)},
            {**base, "class_id": str(self.other_rows[Application].school_class_id)},
        ):
            with self.subTest(body=body):
                response = self.client.post(self.URL, body, format="json")
                self.assertEqual(response.status_code, 400)

    def test_a_foreign_enquiry_with_the_same_phone_is_not_a_duplicate(self) -> None:
        response = self.client.post(
            self.URL,
            {"enquirer_name": "Sara", "phone": self.foreign.phone},
            format="json",
        )

        self.assertEqual(response.status_code, 201, response.json())
        self.assertNotIn("duplicate_of", response.json().get("meta", {}))


class LeadRouteIsolationTests(AdmissionsCrossTenantTestCase):
    """Every `/leads` route: a foreign lead is 404, never 403."""

    URL = "/api/v1/leads"

    def setUp(self) -> None:
        super().setUp()
        self.foreign = self.other_rows[Lead]
        self.own = self.own_rows[Lead]

    def test_the_list_never_contains_another_tenants_lead(self) -> None:
        ids = {row["id"] for row in self.client.get(self.URL).json()["data"]}

        self.assertIn(str(self.own.pk), ids)
        self.assertNotIn(str(self.foreign.pk), ids)

    def test_reading_or_patching_another_tenants_lead_is_404(self) -> None:
        url = f"{self.URL}/{self.foreign.pk}"

        self.assertEqual(self.client.get(url).status_code, 404)
        response = self.client.patch(url, {"notes": "Leaked"}, format="json")
        self.assertEqual(response.status_code, 404)

    def test_converting_another_tenants_lead_is_404(self) -> None:
        response = self.client.post(
            f"{self.URL}/{self.foreign.pk}:convert",
            {"admission_campaign_id": str(self.own_rows[AdmissionCampaign].pk)},
            format="json",
        )

        self.assertEqual(response.status_code, 404)
        with tenant_context(self.other.id):
            self.assertEqual(Application.objects.filter(lead=self.foreign).count(), 1)

    def test_converting_into_another_tenants_campaign_is_404(self) -> None:
        response = self.client.post(
            f"{self.URL}/{self.own.pk}:convert",
            {"admission_campaign_id": str(self.other_rows[AdmissionCampaign].pk)},
            format="json",
        )

        self.assertEqual(response.status_code, 404)

    def test_creating_against_another_tenants_rows_or_users_is_rejected(self) -> None:
        stranger = UserFactory(tenant=self.other)
        base = {"guardian_name": "Sara", "phone": "+923001112233", "student_name": "Ali"}
        for body in (
            {**base, "admission_campaign_id": str(self.other_rows[AdmissionCampaign].pk)},
            {**base, "class_id": str(self.other_rows[Application].school_class_id)},
            {**base, "assigned_to": str(stranger.pk)},
        ):
            with self.subTest(body=body):
                response = self.client.post(self.URL, body, format="json")
                self.assertEqual(response.status_code, 400)

    def test_an_import_neither_sees_nor_writes_another_tenants_leads(self) -> None:
        import io

        from core.jobs.models import BackgroundJob
        from core.jobs.tests.base import run_on_commit

        file = io.BytesIO(
            f"guardian_name,phone,student_name\nSara,{self.foreign.phone},Ali\n".encode()
        )
        file.name = "leads.csv"
        response = run_on_commit(
            self,
            lambda: self.client.post(f"{self.URL}:import", {"file": file}, format="multipart"),
        )

        self.assertEqual(response.status_code, 202, response.json())
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])
            self.assertEqual(job.result["succeeded"], 1, job.result)
            self.assertTrue(Lead.objects.filter(phone=self.foreign.phone).exists())
        with tenant_context(self.other.id):
            self.assertEqual(Lead.objects.filter(phone=self.foreign.phone).count(), 1)


class ApplicationRouteIsolationTests(AdmissionsCrossTenantTestCase):
    """Every `/applications` route: a foreign application is 404, never 403."""

    URL = "/api/v1/applications"

    def setUp(self) -> None:
        super().setUp()
        self.foreign = self.other_rows[Application]
        self.own = self.own_rows[Application]

    def test_the_list_never_contains_another_tenants_application(self) -> None:
        ids = {row["id"] for row in self.client.get(self.URL).json()["data"]}

        self.assertIn(str(self.own.pk), ids)
        self.assertNotIn(str(self.foreign.pk), ids)

    def test_reading_or_patching_another_tenants_application_is_404(self) -> None:
        url = f"{self.URL}/{self.foreign.pk}"

        self.assertEqual(self.client.get(url).status_code, 404)
        response = self.client.patch(url, {"applicant_name": "Leaked"}, format="json")
        self.assertEqual(response.status_code, 404)

    def test_every_colon_action_on_another_tenants_application_is_404(self) -> None:
        for verb, body in (
            ("submit", {}),
            ("withdraw", {"reason": "Leaked"}),
            ("review", {"review_notes": "Leaked"}),
            ("reissue-token", {}),
        ):
            with self.subTest(verb=verb):
                response = self.client.post(
                    f"{self.URL}/{self.foreign.pk}:{verb}", body, format="json"
                )
                self.assertEqual(response.status_code, 404)
                self.assertNotIn("token", response.json().get("data") or {})
        with tenant_context(self.other.id):
            self.foreign.refresh_from_db()
        self.assertEqual(self.foreign.status, "draft")
        self.assertEqual(self.foreign.public_token, "")
        self.assertEqual(self.foreign.review_notes, "")

    def test_creating_against_another_tenants_campaign_class_or_campus_is_rejected(self) -> None:
        own_campaign = self.own_rows[AdmissionCampaign]
        base = {
            "admission_campaign_id": str(own_campaign.pk),
            "applicant_name": "Ali",
            "applicant_dob": "2020-05-01",
            "guardian_name": "Sara",
            "guardian_phone": "+923001112233",
            "class_id": str(self.own.school_class_id),
        }
        for body, expected in (
            ({**base, "admission_campaign_id": str(self.other_rows[AdmissionCampaign].pk)}, 404),
            ({**base, "class_id": str(self.foreign.school_class_id)}, 400),
            ({**base, "campus_id": str(self.foreign.campus_id)}, 400),
        ):
            with self.subTest(body=body):
                response = self.client.post(self.URL, body, format="json")
                self.assertEqual(response.status_code, expected)
        with tenant_context(self.other.id):
            self.assertEqual(Application.objects.count(), 1)

    def test_a_foreign_application_with_the_same_applicant_is_not_a_duplicate(self) -> None:
        with tenant_context(self.tenant.id):
            Application.objects.filter(pk=self.own.pk).update(
                applicant_name=self.foreign.applicant_name,
                applicant_dob=self.foreign.applicant_dob,
                guardian_phone=self.foreign.guardian_phone,
            )

        response = self.client.post(f"{self.URL}/{self.own.pk}:submit", format="json")

        self.assertEqual(response.status_code, 200, response.json())
        self.assertEqual(response.json()["meta"]["duplicates"], [])


class ApplicationDocumentRouteIsolationTests(AdmissionsCrossTenantTestCase):
    """Every `/application-documents` route: a foreign document is 404, never 403."""

    URL = "/api/v1/application-documents"

    def setUp(self) -> None:
        super().setUp()
        self.foreign = self.other_rows[ApplicationDocument]
        self.own = self.own_rows[ApplicationDocument]

    def test_the_list_never_contains_another_tenants_document(self) -> None:
        everything = {row["id"] for row in self.client.get(self.URL).json()["data"]}
        by_foreign_application = self.client.get(
            self.URL, {"application": str(self.other_rows[Application].pk)}
        ).json()["data"]

        self.assertIn(str(self.own.pk), everything)
        self.assertNotIn(str(self.foreign.pk), everything)
        self.assertEqual(by_foreign_application, [])

    def test_reading_another_tenants_document_is_404(self) -> None:
        self.assertEqual(self.client.get(f"{self.URL}/{self.foreign.pk}").status_code, 404)

    def test_verifying_or_rejecting_another_tenants_document_is_404(self) -> None:
        for verb, body in (("verify", {}), ("reject", {"reason": "Leaked"})):
            with self.subTest(verb=verb):
                response = self.client.post(
                    f"{self.URL}/{self.foreign.pk}:{verb}", body, format="json"
                )
                self.assertEqual(response.status_code, 404)
        with tenant_context(self.other.id):
            self.foreign.refresh_from_db()
        self.assertEqual(self.foreign.verification_status, "pending")

    def test_downloading_another_tenants_document_is_404(self) -> None:
        response = self.client.post(f"{self.URL}/{self.foreign.pk}:download")

        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.client.post(f"{self.URL}/{self.own.pk}:download").status_code, 200)

    def test_attaching_to_a_foreign_application_or_with_a_foreign_file_is_rejected(self) -> None:
        with tenant_context(self.tenant.id):
            own_file = FileFactory(tenant=self.tenant, purpose="admissions.application-document")
        base = {
            "application_id": str(self.own_rows[Application].pk),
            "document_type": "photo",
            "file_id": str(own_file.pk),
        }
        for body in (
            {**base, "application_id": str(self.other_rows[Application].pk)},
            {**base, "file_id": str(self.foreign.file_id)},
        ):
            with self.subTest(body=body):
                response = self.client.post(self.URL, body, format="json")
                self.assertEqual(response.status_code, 404)
        with tenant_context(self.other.id):
            self.assertEqual(ApplicationDocument.objects.count(), 1)


class InterviewRouteIsolationTests(AdmissionsCrossTenantTestCase):
    """Every `/interviews` route: a foreign interview is 404, never 403."""

    URL = "/api/v1/interviews"

    def setUp(self) -> None:
        super().setUp()
        self.foreign = self.other_rows[Interview]
        self.own = self.own_rows[Interview]

    def test_the_list_never_contains_another_tenants_interview(self) -> None:
        everything = {row["id"] for row in self.client.get(self.URL).json()["data"]}
        by_foreign_interviewer = self.client.get(
            self.URL, {"interviewer": str(self.foreign.interviewer_id)}
        ).json()["data"]
        by_foreign_application = self.client.get(
            self.URL, {"application": str(self.foreign.application_id)}
        ).json()["data"]

        self.assertIn(str(self.own.pk), everything)
        self.assertNotIn(str(self.foreign.pk), everything)
        self.assertEqual(by_foreign_interviewer, [])
        self.assertEqual(by_foreign_application, [])

    def test_reading_another_tenants_interview_is_404(self) -> None:
        self.assertEqual(self.client.get(f"{self.URL}/{self.foreign.pk}").status_code, 404)

    def test_every_colon_action_on_another_tenants_interview_is_404(self) -> None:
        later = (self.foreign.scheduled_at + datetime.timedelta(days=1)).isoformat()
        for verb, body in (
            ("record-result", {"status": "no_show"}),
            ("reschedule", {"scheduled_at": later}),
            ("cancel", {}),
        ):
            with self.subTest(verb=verb):
                response = self.client.post(
                    f"{self.URL}/{self.foreign.pk}:{verb}", body, format="json"
                )
                self.assertEqual(response.status_code, 404)
        with tenant_context(self.other.id):
            self.foreign.refresh_from_db()
            self.assertEqual(Interview.objects.count(), 1)
        self.assertEqual(self.foreign.status, "scheduled")

    def test_scheduling_for_a_foreign_application_or_interviewer_is_rejected(self) -> None:
        own_application = self.own_rows[Application]
        with tenant_context(self.tenant.id):
            own_application.status = "under_review"
            own_application.save()
            Interview.objects.filter(pk=self.own.pk).update(status="canceled")
            own_interviewer = self.own.interviewer
            own_interviewer.user_id = self.user.pk
            own_interviewer.save()
        base = {
            "application_id": str(own_application.pk),
            "interviewer_id": str(own_interviewer.pk),
            "scheduled_at": (self.own.scheduled_at + datetime.timedelta(days=3)).isoformat(),
        }

        foreign_application = self.client.post(
            self.URL, {**base, "application_id": str(self.foreign.application_id)}, format="json"
        )
        foreign_interviewer = self.client.post(
            self.URL, {**base, "interviewer_id": str(self.foreign.interviewer_id)}, format="json"
        )
        own = self.client.post(self.URL, base, format="json")

        self.assertEqual(foreign_application.status_code, 404)
        self.assertEqual(foreign_interviewer.status_code, 400)
        self.assertEqual(own.status_code, 201, own.json())
        with tenant_context(self.other.id):
            self.assertEqual(Interview.objects.count(), 1)


class DecisionRouteIsolationTests(AdmissionsCrossTenantTestCase):
    """Every `/admission-decisions` route: a foreign decision is 404, never 403."""

    URL = "/api/v1/admission-decisions"

    def setUp(self) -> None:
        super().setUp()
        self.foreign = self.other_rows[AdmissionDecision]
        self.own = self.own_rows[AdmissionDecision]
        with tenant_context(self.other.id):
            Application.objects.filter(pk=self.foreign.application_id).update(
                status="decision_pending"
            )

    def test_the_list_never_contains_another_tenants_decision(self) -> None:
        everything = {row["id"] for row in self.client.get(self.URL).json()["data"]}
        by_foreign_campaign = self.client.get(
            self.URL, {"campaign": str(self.other_rows[AdmissionCampaign].pk)}
        ).json()["data"]

        self.assertIn(str(self.own.pk), everything)
        self.assertNotIn(str(self.foreign.pk), everything)
        self.assertEqual(by_foreign_campaign, [])

    def test_reading_another_tenants_decision_is_404(self) -> None:
        self.assertEqual(self.client.get(f"{self.URL}/{self.foreign.pk}").status_code, 404)

    def test_every_colon_action_on_another_tenants_decision_is_404(self) -> None:
        for verb, body in (("approve", {}), ("return", {"comment": "Recheck."})):
            with self.subTest(verb=verb):
                response = self.client.post(
                    f"{self.URL}/{self.foreign.pk}:{verb}", body, format="json"
                )
                self.assertEqual(response.status_code, 404)
        with tenant_context(self.other.id):
            self.foreign.refresh_from_db()
        self.assertEqual(self.foreign.status, "pending_approval")
        self.assertIsNone(self.foreign.decided_by)

    def test_confirming_another_tenants_offer_is_404(self) -> None:
        with tenant_context(self.other.id):
            AdmissionDecision.objects.filter(pk=self.foreign.pk).update(
                status="approved", decided_by=uuid.uuid4(), decided_at=timezone.now()
            )
            Application.objects.filter(pk=self.foreign.application_id).update(status="accepted")

        response = self.client.post(
            f"{self.URL}/{self.foreign.pk}:confirm-offer", {}, format="json"
        )

        self.assertEqual(response.status_code, 404)
        with tenant_context(self.other.id):
            self.foreign.refresh_from_db()
        self.assertIsNone(self.foreign.offer_confirmed_at)

    def test_drafting_for_a_foreign_application_is_404(self) -> None:
        own_application = self.own_rows[Application]
        with tenant_context(self.tenant.id):
            AdmissionDecision.objects.filter(pk=self.own.pk).update(status="returned")
            own_application.status = "under_review"
            own_application.save()
        expires = (timezone.now() + datetime.timedelta(days=7)).isoformat()
        base = {"decision": "accepted", "offer_expires_at": expires}

        foreign = self.client.post(
            self.URL,
            {**base, "application_id": str(self.foreign.application_id)},
            format="json",
        )
        own = self.client.post(
            self.URL, {**base, "application_id": str(own_application.pk)}, format="json"
        )

        self.assertEqual(foreign.status_code, 404)
        self.assertEqual(own.status_code, 201, own.json())
        with tenant_context(self.other.id):
            self.assertEqual(AdmissionDecision.objects.count(), 1)
            self.assertEqual(
                Application.objects.get(pk=self.foreign.application_id).status,
                "decision_pending",
            )


class EnrollRouteIsolationTests(AdmissionsCrossTenantTestCase):
    """`:enroll` and `/guardian-candidates`: a foreign decision is 404, a foreign body id 400."""

    URL = "/api/v1/admission-decisions"

    def setUp(self) -> None:
        super().setUp()
        self.allow("students.student.create", "students.guardian.view")
        self.own = self.own_rows[AdmissionDecision]
        self.foreign = self.other_rows[AdmissionDecision]
        own_application = self.own_rows[Application]
        for tenant, decision in ((self.tenant, self.own), (self.other, self.foreign)):
            with tenant_context(tenant.id):
                AdmissionDecision.objects.filter(pk=decision.pk).update(
                    status="approved",
                    offer_confirmed_at=timezone.now(),
                    decided_by=uuid.uuid4(),
                    decided_at=timezone.now(),
                )
                Application.objects.filter(pk=decision.application_id).update(status="accepted")
        with tenant_context(self.tenant.id):
            self.section = SectionFactory(
                tenant=self.tenant,
                school_class=own_application.school_class,
                campus=own_application.campus,
            )
        with tenant_context(self.other.id):
            foreign_application = self.other_rows[Application]
            self.foreign_section = SectionFactory(
                tenant=self.other,
                school_class=foreign_application.school_class,
                campus=foreign_application.campus,
            )
            self.foreign_guardian = GuardianFactory(
                tenant=self.other, phone=foreign_application.guardian_phone
            )

    def body(self, **overrides) -> dict:
        body = {
            "first_name": "Ali",
            "last_name": "Khan",
            "gender": "male",
            "section_id": str(self.section.pk),
            "admission_date": "2026-12-01",
            "relationship": "father",
            "new_guardian": {"first_name": "Omar", "last_name": "Khan", "phone": "+923001112233"},
        }
        body.update(overrides)
        return body

    def test_enrolling_or_listing_candidates_on_a_foreign_decision_is_404(self) -> None:
        enroll = self.client.post(
            f"{self.URL}/{self.foreign.pk}:enroll",
            self.body(section_id=str(self.foreign_section.pk)),
            format="json",
        )
        candidates = self.client.get(f"{self.URL}/{self.foreign.pk}/guardian-candidates")

        self.assertEqual(enroll.status_code, 404)
        self.assertEqual(candidates.status_code, 404)
        with tenant_context(self.other.id):
            self.assertEqual(Student.objects.count(), 0)
            self.assertEqual(
                Application.objects.get(pk=self.foreign.application_id).status, "accepted"
            )

    def test_candidates_never_list_another_tenants_guardian(self) -> None:
        with tenant_context(self.tenant.id):
            Application.objects.filter(pk=self.own.application_id).update(
                guardian_phone=self.foreign_guardian.phone
            )

        response = self.client.get(f"{self.URL}/{self.own.pk}/guardian-candidates")

        self.assertEqual(response.status_code, 200, response.json())
        self.assertEqual(response.json()["data"], [])

    def test_enrolling_with_a_foreign_guardian_section_or_campus_is_rejected(self) -> None:
        foreign_campus = self.other_rows[AdmissionCampaign].campus_id
        for overrides in (
            {"new_guardian": None, "guardian_id": str(self.foreign_guardian.pk)},
            {"section_id": str(self.foreign_section.pk)},
            {"campus_id": str(foreign_campus)},
        ):
            with self.subTest(overrides=overrides):
                response = self.client.post(
                    f"{self.URL}/{self.own.pk}:enroll", self.body(**overrides), format="json"
                )
                self.assertEqual(response.status_code, 400, response.json())
        with tenant_context(self.tenant.id):
            self.assertEqual(Student.objects.count(), 0)
        with tenant_context(self.other.id):
            self.assertEqual(StudentGuardian.objects.count(), 0)


class PublicRouteIsolationTests(PublicAdmissionsCase):
    """The anonymous routes: the school is `X-Tenant-Slug`, and an `Origin` of another
    school is the public form of a cross-tenant request, refused as 404."""

    def setUp(self) -> None:
        super().setUp()
        self.other = make_school("other")
        self.other_origin = f"https://other.{PUBLIC_PLATFORM}"
        self.other_campaign = self.make_campaign(tenant=self.other, name="Other intake")
        with tenant_context(self.other.id):
            self.other_class = ClassFactory(tenant=self.other)

    def test_the_campaign_list_never_contains_another_schools_campaign(self) -> None:
        names = [row["name"] for row in self.list_campaigns().json()["data"]]

        self.assertEqual(names, ["Open intake"])

    def test_listing_campaigns_with_another_schools_origin_is_404(self) -> None:
        self.assertEqual(self.list_campaigns(origin=self.other_origin).status_code, 404)

    def test_an_enquiry_with_another_schools_origin_is_404(self) -> None:
        response = self.post_enquiry(origin=self.other_origin)

        self.assertEqual(response.status_code, 404)
        self.assertEqual((self.stored(), self.stored(self.other)), (0, 0))

    def test_an_enquiry_naming_another_schools_campaign_or_class_is_rejected(self) -> None:
        for field, value in (
            ("admission_campaign_id", self.other_campaign.pk),
            ("class_id", self.other_class.pk),
        ):
            with self.subTest(field):
                body = self.body(**{field: str(value)})
                if field == "admission_campaign_id":
                    body.pop("class_id")
                response = self.post_enquiry(body)
                self.assertEqual(response.status_code, 400)
                self.assertIn(field, [row["field"] for row in response.json()["error"]["details"]])
        self.assertEqual((self.stored(), self.stored(self.other)), (0, 0))

    def test_a_token_or_link_of_this_school_is_404_on_every_route_at_another(self) -> None:
        with tenant_context(self.tenant.id):
            application = ApplicationFactory(
                tenant=self.tenant,
                admission_campaign=self.campaign,
                school_class=self.school_class,
                status=ApplicationStatus.DRAFT,
            )
            token = issue_public_token(application)
            link = issue_tracking_link(application)
        name = application.applicant_name
        url = "/api/v1/public/admissions/application"
        headers = self.headers(slug="other", origin=self.other_origin, captcha=None, token=token)
        routes = {
            "GET application": lambda: self.client.get(url, **headers),
            "PATCH application": lambda: self.client.patch(
                url, {"applicant_name": "Changed"}, format="json", **headers
            ),
            ":submit": lambda: self.client.post(f"{url}:submit", {}, format="json", **headers),
            ":confirm-offer": lambda: self.client.post(
                f"{url}:confirm-offer", {}, format="json", **headers
            ),
            ":withdraw": lambda: self.client.post(
                f"{url}:withdraw", {"reason": "x"}, format="json", **headers
            ),
            ":exchange-link": lambda: self.client.post(
                f"{url}:exchange-link", {"link_token": link}, format="json", **headers
            ),
            "POST application/documents": lambda: self.client.post(
                f"{url}/documents",
                {
                    "document_type": "other",
                    "title": "Letter",
                    "original_name": "letter.pdf",
                    "mime_type": "application/pdf",
                    "size_bytes": 10,
                },
                format="json",
                **headers,
            ),
            "documents/{upload_id}:confirm": lambda: self.client.post(
                f"{url}/documents/{uuid.uuid4()}:confirm", {}, format="json", **headers
            ),
        }

        for label, call in routes.items():
            with self.subTest(label):
                cache.clear()  # token writes share one per-IP rate; each route starts fresh
                self.assertEqual(call().status_code, 404)
        with tenant_context(self.tenant.id):
            application.refresh_from_db()
        self.assertEqual(
            (application.applicant_name, application.status), (name, ApplicationStatus.DRAFT)
        )
        self.assertNotEqual(application.tracking_link_hash, "")


class ReportCrossTenantTests(AdmissionsCrossTenantTestCase):
    """A report is a list, so another school's rows are absent and its ids match nothing."""

    KINDS = (
        "funnel",
        "campaign-performance",
        "lead-pipeline",
        "application-register",
        "interview-outcomes",
        "waitlist",
    )

    def test_no_report_contains_another_tenants_rows(self) -> None:
        foreign = {str(row.pk) for row in self.other_rows.values()}
        foreign.add(self.other_rows[Application].application_no)
        for kind in self.KINDS:
            with self.subTest(kind=kind):
                response = self.client.get(f"/api/v1/reports/admissions-{kind}")
                self.assertEqual(response.status_code, 200, response.json())
                values = {str(value) for row in response.json()["data"] for value in row.values()}
                self.assertFalse(values & foreign, kind)

    def test_filtering_by_another_tenants_ids_matches_nothing(self) -> None:
        campaign = self.other_rows[AdmissionCampaign]
        params = {
            "campaign_id": str(campaign.pk),
            "campus_id": str(campaign.campus_id),
            "academic_session_id": str(campaign.academic_session_id),
        }
        for kind in self.KINDS:
            with self.subTest(kind=kind):
                response = self.client.get(f"/api/v1/reports/admissions-{kind}", params)
                self.assertEqual(response.status_code, 200, response.json())
                rows = response.json()["data"]
                if kind == "funnel":
                    self.assertEqual([row["count"] for row in rows], [0] * 6)
                else:
                    self.assertEqual(rows, [])

    @staticmethod
    def presigner() -> mock.Mock:
        return mock.Mock(spec=NullPresigner)

    def test_exporting_with_another_tenants_campaign_exports_nothing(self) -> None:
        presigner = self.presigner()
        with (
            mock.patch("core.files.services.get_presigner", return_value=presigner),
            self.captureOnCommitCallbacks(execute=True),
        ):
            response = self.client.post(
                "/api/v1/reports/admissions-application-register",
                {"format": "csv", "campaign_id": str(self.other_rows[AdmissionCampaign].pk)},
                format="json",
            )

        self.assertEqual(response.status_code, 202, response.json())
        self.assertEqual(presigner.put.call_args.kwargs["data"], b"no rows matched this report\n")

    def test_downloading_another_tenants_export_is_404(self) -> None:
        with (
            mock.patch("core.files.services.get_presigner", return_value=self.presigner()),
            self.captureOnCommitCallbacks(execute=True),
        ):
            exported = self.client.post(
                "/api/v1/reports/admissions-application-register",
                {"format": "csv"},
                format="json",
            )
        self.assertEqual(exported.status_code, 202, exported.json())
        job_id = exported.json()["data"]["job_id"]
        intruder = UserFactory(tenant=self.other)
        grant(intruder, *(spec.key for spec in registry.for_module("admissions")))
        # Make the intruder the job's requester, so only the tenant scope can hide it.
        with tenant_context(self.tenant.id):
            updated = BackgroundJob.objects.filter(pk=job_id).update(created_by=intruder.pk)
        self.assertEqual(updated, 1)
        authenticate(self.client, intruder)

        response = self.client.post(f"/api/v1/reports/admissions-exports/{job_id}:download")

        self.assertEqual(response.status_code, 404)
        # The job lookup's message: the File lookup behind it refuses with another one.
        self.assertEqual(response.json()["error"]["message"], "Export not found.")
