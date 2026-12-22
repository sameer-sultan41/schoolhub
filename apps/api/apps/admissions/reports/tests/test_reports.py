"""§13's admissions reports: `GET /reports/admissions-<kind>` and the export `POST`."""

from __future__ import annotations

import csv
import datetime
import io
import uuid
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.admissions.models import (
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
    InterviewStatus,
    Recommendation,
)
from apps.admissions.tests.base import AdmissionsAPITestCase
from apps.admissions.tests.factories import (
    AdmissionCampaignFactory,
    AdmissionDecisionFactory,
    ApplicationDocumentFactory,
    CampusFactory,
    FileFactory,
    InterviewFactory,
    StaffFactory,
    UserFactory,
    authenticate,
    grant,
)
from core.audit.models import AuditLog
from core.files.models import File
from core.files.storage import NullPresigner
from core.jobs.models import BackgroundJob
from core.jobs.services import create_job
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VIEW = "admissions.report.view"
EXPORT = "admissions.report.export"
# The register lists applicants, so it needs this as well (module doc §4).
APPLICATIONS = "admissions.application.view"
KINDS = (
    "funnel",
    "campaign-performance",
    "lead-pipeline",
    "application-register",
    "interview-outcomes",
    "waitlist",
)


def url(kind: str) -> str:
    return f"/api/v1/reports/admissions-{kind}"


class ReportTestCase(AdmissionsAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.interviewer = StaffFactory(tenant=self.tenant, campus=self.campus)

    def interviewed(self, application, **overrides) -> None:
        fields = {
            "tenant": self.tenant,
            "application": application,
            "interviewer": self.interviewer,
            "scheduled_at": timezone.now() - datetime.timedelta(days=1),
            "status": InterviewStatus.COMPLETED,
            "score": Decimal("8.00"),
            "recommendation": Recommendation.RECOMMEND,
        }
        fields.update(overrides)
        with tenant_context(self.tenant.id):
            InterviewFactory(**fields)

    def approved(self, application, decision: str, **overrides):
        fields = {
            "tenant": self.tenant,
            "application": application,
            "decision": decision,
            "status": DecisionStatus.APPROVED,
            "decided_by": uuid.uuid4(),
            "decided_at": timezone.now(),
        }
        if decision != DecisionOutcome.ACCEPTED:
            fields.update(offer_expires_at=None, reason="No seat in this class yet.")
        fields.update(overrides)
        with tenant_context(self.tenant.id):
            return AdmissionDecisionFactory(**fields)

    def rows(self, kind: str, **params) -> list[dict]:
        response = self.client.get(url(kind), params)
        self.assertEqual(response.status_code, 200, response.json())
        return response.json()["data"]


class FunnelTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW)
        for _ in range(10):
            self.make_enquiry(admission_campaign=self.campaign)
        for _ in range(6):
            self.make_lead(admission_campaign=self.campaign)
        enrolled = self.make_application(status=ApplicationStatus.ENROLLED)
        accepted = self.make_application(status=ApplicationStatus.ACCEPTED)
        reviewed = self.make_application(status=ApplicationStatus.UNDER_REVIEW)
        self.make_application(status=ApplicationStatus.SUBMITTED)
        for application in (enrolled, accepted, reviewed):
            self.interviewed(application)
        for application in (enrolled, accepted):
            self.approved(application, DecisionOutcome.ACCEPTED)

    def test_funnel_counts_and_rates_on_known_fixture(self) -> None:
        """The setUp draft is not an application yet, so it is not in the funnel."""
        rows = self.rows("funnel")

        self.assertEqual(
            [
                (row["stage"], row["count"], row["conversion_rate"], row["overall_rate"])
                for row in rows
            ],
            [
                ("enquiry", 10, None, "100.00"),
                ("lead", 6, "60.00", "60.00"),
                ("application", 4, "66.67", "40.00"),
                ("interviewed", 3, "75.00", "30.00"),
                ("accepted", 2, "66.67", "20.00"),
                ("enrolled", 1, "50.00", "10.00"),
            ],
        )

    def test_a_campaign_filter_counts_only_that_campaign(self) -> None:
        with tenant_context(self.tenant.id):
            other = AdmissionCampaignFactory(tenant=self.tenant, academic_session=self.session)
        self.make_enquiry(admission_campaign=other)

        rows = self.rows("funnel", campaign_id=str(other.pk))

        self.assertEqual([row["count"] for row in rows], [1, 0, 0, 0, 0, 0])
        # A stage after an empty one has no rate, rather than a division by zero.
        self.assertEqual(
            [row["conversion_rate"] for row in rows], [None, "0.00", None, None, None, None]
        )

    def test_a_date_range_outside_every_row_counts_nothing(self) -> None:
        rows = self.rows("funnel", date_from="2020-01-01", date_to="2020-01-31")

        self.assertEqual([row["count"] for row in rows], [0] * 6)
        self.assertEqual([row["conversion_rate"] for row in rows], [None] * 6)

    def test_a_reversed_date_range_is_400(self) -> None:
        response = self.client.get(
            url("funnel"), {"date_from": "2026-05-01", "date_to": "2026-04-01"}
        )

        self.assertEqual(response.status_code, 400)

    def test_a_filter_the_kind_does_not_take_is_400(self) -> None:
        response = self.client.get(url("funnel"), {"stage": "new"})

        self.assertEqual(response.status_code, 400)


class CampusScopeTests(ReportTestCase):
    """A campus-scoped reader counts only its campuses' rows; a filter only narrows."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.other_campus = CampusFactory(tenant=self.tenant)
            self.own_campaign = AdmissionCampaignFactory(
                tenant=self.tenant, academic_session=self.session, campus=self.campus
            )
            self.other_campaign = AdmissionCampaignFactory(
                tenant=self.tenant, academic_session=self.session, campus=self.other_campus
            )
        self.make_enquiry(admission_campaign=self.own_campaign)
        for _ in range(3):
            self.make_enquiry(admission_campaign=self.other_campaign)
        self.own_app = self.make_application(
            admission_campaign=self.own_campaign,
            campus=self.campus,
            status=ApplicationStatus.SUBMITTED,
        )
        self.other_app = self.make_application(
            admission_campaign=self.other_campaign,
            campus=self.other_campus,
            status=ApplicationStatus.SUBMITTED,
        )
        self.reader = UserFactory(tenant=self.tenant)
        grant(self.reader, VIEW, APPLICATIONS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, self.reader)

    def test_a_campus_reader_counts_only_its_campus(self) -> None:
        rows = {row["stage"]: row["count"] for row in self.rows("funnel")}

        self.assertEqual(rows["enquiry"], 1)
        self.assertEqual(rows["application"], 1)

    def test_a_campus_reader_lists_only_its_campus_applications(self) -> None:
        numbers = {row["application_no"] for row in self.rows("application-register")}

        self.assertIn(self.own_app.application_no, numbers)
        self.assertNotIn(self.other_app.application_no, numbers)

    def test_a_campus_filter_outside_the_readers_reach_is_empty(self) -> None:
        funnel = self.rows("funnel", campus_id=str(self.other_campus.pk))
        register = self.rows("application-register", campus_id=str(self.other_campus.pk))
        campaigns = self.rows("campaign-performance", campus_id=str(self.other_campus.pk))

        self.assertEqual([row["count"] for row in funnel], [0] * 6)
        self.assertEqual(register, [])
        self.assertEqual(campaigns, [])


class CampaignPerformanceTests(ReportTestCase):
    def test_volumes_and_seat_fill_per_campaign_without_fee_income(self) -> None:
        self.allow(VIEW)
        with tenant_context(self.tenant.id):
            type(self.campaign).objects.filter(pk=self.campaign.pk).update(seats_target=4)
        self.make_enquiry(admission_campaign=self.campaign)
        self.make_lead(admission_campaign=self.campaign)
        accepted = self.make_application(status=ApplicationStatus.ACCEPTED)
        self.approved(accepted, DecisionOutcome.ACCEPTED)

        [row] = self.rows("campaign-performance")

        self.assertEqual(row["campaign_id"], str(self.campaign.pk))
        self.assertEqual(
            (row["enquiries"], row["leads"], row["applications"], row["accepted"]), (1, 1, 1, 1)
        )
        self.assertEqual((row["seats_target"], row["seats_filled"]), (4, 1))
        self.assertEqual(row["seat_fill_rate"], "25.00")
        self.assertFalse(any("fee" in key for key in row), row)


class LeadPipelineTests(ReportTestCase):
    def test_leads_by_owner_and_stage_with_overdue_follow_ups(self) -> None:
        self.allow(VIEW)
        owner = UserFactory(tenant=self.tenant, first_name="Hina", last_name="Raza")
        past = timezone.now() - datetime.timedelta(hours=2)
        self.make_lead(assigned_to=owner.pk, stage="contacted", next_follow_up_at=past)
        self.make_lead(assigned_to=owner.pk, stage="contacted")
        self.make_lead(
            assigned_to=owner.pk, stage="lost", lost_reason="Moved city.", next_follow_up_at=past
        )

        rows = self.rows("lead-pipeline", stage="contacted")

        self.assertEqual(
            [(r["owner_name"], r["stage"], r["leads"], r["overdue_follow_ups"]) for r in rows],
            [("Hina Raza", "contacted", 2, 1)],
        )


class InterviewOutcomeTests(ReportTestCase):
    def test_outcomes_per_interviewer_and_day(self) -> None:
        self.allow(VIEW)
        first = self.make_application(status=ApplicationStatus.UNDER_REVIEW)
        second = self.make_application(status=ApplicationStatus.UNDER_REVIEW)
        when = timezone.now() - datetime.timedelta(days=1)
        self.interviewed(first, scheduled_at=when, score=Decimal("7.00"))
        self.interviewed(
            second, scheduled_at=when, status=InterviewStatus.NO_SHOW, score=None, recommendation=""
        )

        [row] = self.rows("interview-outcomes")

        self.assertEqual(row["interviewer_id"], str(self.interviewer.pk))
        self.assertEqual((row["completed"], row["no_show"]), (1, 1))
        self.assertEqual(row["average_score"], "7.00")


class WaitlistTests(ReportTestCase):
    def test_waitlist_ordered_with_lapse_history(self) -> None:
        self.allow(VIEW)
        names = {}
        for position in (2, 1, 3):
            application = self.make_application(status=ApplicationStatus.WAITLISTED)
            self.approved(application, DecisionOutcome.WAITLISTED, waitlist_position=position)
            names[position] = application.applicant_name
        lapsed = self.make_application(status=ApplicationStatus.OFFER_LAPSED)
        expired = timezone.now() - datetime.timedelta(days=2)
        self.approved(lapsed, DecisionOutcome.ACCEPTED, offer_expires_at=expired)

        rows = self.rows("waitlist")

        self.assertEqual([row["waitlist_position"] for row in rows], [1, 2, 3])
        self.assertEqual([row["applicant_name"] for row in rows], [names[1], names[2], names[3]])
        self.assertTrue(all(row["offers_lapsed_in_class"] == 1 for row in rows), rows)
        self.assertEqual(
            datetime.datetime.fromisoformat(rows[0]["last_lapsed_offer_expired_at"]), expired
        )

    def test_a_superseded_or_unapproved_waitlist_row_is_not_listed(self) -> None:
        self.allow(VIEW)
        application = self.make_application(status=ApplicationStatus.DECISION_PENDING)
        self.approved(
            application,
            DecisionOutcome.WAITLISTED,
            status=DecisionStatus.PENDING_APPROVAL,
            decided_by=None,
            decided_at=None,
        )

        self.assertEqual(self.rows("waitlist"), [])


class RegisterStandingRowTests(ReportTestCase):
    """Which decision and which interview stand for an application in the register."""

    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, APPLICATIONS)

    def register_row(self, application) -> dict:
        rows = {row["application_no"]: row for row in self.rows("application-register")}
        return rows[application.application_no]

    def test_an_approved_decision_outranks_a_newer_pending_redraft(self) -> None:
        application = self.make_application(status=ApplicationStatus.WAITLISTED)
        self.approved(application, DecisionOutcome.WAITLISTED, waitlist_position=1)
        with tenant_context(self.tenant.id):
            AdmissionDecisionFactory(tenant=self.tenant, application=application)

        row = self.register_row(application)

        self.assertEqual(
            (row["decision"], row["decision_status"], row["offer_expires_at"]),
            ("waitlisted", "approved", None),
        )

    def test_a_completed_interview_outranks_a_later_canceled_one(self) -> None:
        application = self.make_application(status=ApplicationStatus.UNDER_REVIEW)
        self.interviewed(application, scheduled_at=timezone.now() - datetime.timedelta(days=2))
        self.interviewed(
            application,
            scheduled_at=timezone.now() + datetime.timedelta(days=2),
            status=InterviewStatus.CANCELED,
            score=None,
            recommendation="",
        )

        row = self.register_row(application)

        self.assertEqual((row["interview_status"], row["interview_score"]), ("completed", "8.00"))


class PermissionTests(ReportTestCase):
    def test_every_report_needs_the_view_key(self) -> None:
        for kind in KINDS:
            with self.subTest(kind=kind):
                self.assertEqual(self.client.get(url(kind)).status_code, 403)

    def test_export_requires_export_key(self) -> None:
        self.allow(VIEW, APPLICATIONS)
        refused = self.client.post(url("application-register"), {"format": "csv"}, format="json")

        self.allow(EXPORT)
        with self.captureOnCommitCallbacks(execute=True):
            accepted = self.client.post(
                url("application-register"), {"format": "csv"}, format="json"
            )

        self.assertEqual(refused.status_code, 403)
        self.assertEqual(accepted.status_code, 202, accepted.json())
        job_id = accepted.json()["data"]["job_id"]
        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.filter(
                tenant=self.tenant, action="export", resource_id=job_id
            ).first()
        assert entry is not None, "an export of the application register is audited"
        self.assertEqual(entry.actor_id, self.user.pk)

    def test_the_register_needs_the_application_view_key_too(self) -> None:
        self.allow(VIEW, EXPORT)

        listed = self.client.get(url("application-register"))
        exported = self.client.post(url("application-register"), {"format": "csv"}, format="json")

        self.assertEqual(listed.status_code, 403)
        self.assertEqual(exported.status_code, 403)
        with tenant_context(self.tenant.id):
            self.assertFalse(BackgroundJob.objects.filter(tenant=self.tenant).exists())
        for kind in ("funnel", "campaign-performance"):
            with self.subTest(kind=kind):
                self.assertEqual(self.client.get(url(kind)).status_code, 200)

    def test_an_unknown_kind_is_404(self) -> None:
        self.allow(VIEW)

        self.assertEqual(self.client.get(url("fee-income")).status_code, 404)


class ExportTestCase(ReportTestCase):
    """Runs an export job inline, with the storage presigner mocked."""

    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, EXPORT, APPLICATIONS)
        self.presigner = mock.Mock(spec=NullPresigner)
        patcher = mock.patch("core.files.services.get_presigner", return_value=self.presigner)
        patcher.start()
        self.addCleanup(patcher.stop)

    def export(self, kind: str) -> BackgroundJob:
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(url(kind), {"format": "csv"}, format="json")
        self.assertEqual(response.status_code, 202, response.json())
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])
        self.assertEqual(job.status, "succeeded", job.error)
        return job

    def export_csv(self, kind: str) -> list[list[str]]:
        self.export(kind)
        data = self.presigner.put.call_args.kwargs["data"]
        return list(csv.reader(io.StringIO(data.decode())))


class ExportTests(ExportTestCase):
    def test_csv_cells_spreadsheet_safe(self) -> None:
        """All four formula prefixes in user-typed text come out as text, not formulas."""
        hostile = {
            "applicant_name": '=HYPERLINK("http://evil","Click")',
            "guardian_name": "+1+1",
            "guardian_phone": "-2+3",
        }
        self.make_application(**hostile)
        self.make_application(applicant_name="@SUM(A1:A2)")

        header, *body = self.export_csv("application-register")

        cells = [
            row[header.index(column)]
            for row in body
            for column in ("applicant_name", "guardian_name", "guardian_phone")
        ]
        for text in (*hostile.values(), "@SUM(A1:A2)"):
            with self.subTest(text=text):
                self.assertIn(f"'{text}", cells)
        self.assertFalse(
            [cell for cell in cells if cell[:1] in ("=", "+", "-", "@")], "no live formula"
        )

    def test_the_export_holds_what_the_requester_could_read(self) -> None:
        """The job rebuilds the rows under the requester's scope, not every campus."""
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        own = self.make_application(campus=self.campus)
        other = self.make_application(campus=other_campus)
        reader = UserFactory(tenant=self.tenant)
        keys = (VIEW, EXPORT, APPLICATIONS)
        grant(reader, *keys, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, reader)
        self.user = reader

        header, *body = self.export_csv("application-register")

        numbers = {row[header.index("application_no")] for row in body}
        self.assertIn(own.application_no, numbers)
        self.assertNotIn(other.application_no, numbers)

    def test_the_register_export_is_narrowed_to_the_application_view_scope(self) -> None:
        """A school-wide report key does not widen a campus-scoped application read."""
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        own = self.make_application(campus=self.campus)
        other = self.make_application(campus=other_campus)
        reader = UserFactory(tenant=self.tenant)
        grant(reader, VIEW, EXPORT)
        grant(reader, APPLICATIONS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, reader)
        self.user = reader

        listed = {row["application_no"] for row in self.rows("application-register")}
        header, *body = self.export_csv("application-register")
        exported = {row[header.index("application_no")] for row in body}

        for numbers in (listed, exported):
            self.assertIn(own.application_no, numbers)
            self.assertNotIn(other.application_no, numbers)


class ExportDownloadTests(ExportTestCase):
    """An export holds applicant PII, so only its requester gets it, never `/files`."""

    def setUp(self) -> None:
        super().setUp()
        self.presigner.presign_download.side_effect = lambda **kwargs: (
            f"https://signed.invalid/{kwargs['storage_key']}"
        )
        self.make_application()
        self.job = self.export("application-register")
        self.file_id = self.job.result["result_file_id"]

    def download(self, job_id):
        return self.client.post(f"/api/v1/reports/admissions-exports/{job_id}:download")

    def sign_in(self, *keys: str) -> None:
        user = UserFactory(tenant=self.tenant)
        grant(user, *keys)
        authenticate(self.client, user)

    def test_generic_files_never_lists_or_signs_an_export(self) -> None:
        self.allow("platform.file.view")
        with tenant_context(self.tenant.id):
            ungated = FileFactory(tenant=self.tenant)

        listing = self.client.get("/api/v1/files", {"purpose": "admissions.report-export"})
        signed = self.client.post(f"/api/v1/files/{self.file_id}:download")

        self.assertEqual(listing.status_code, 200, listing.json())
        listed = {row["id"] for row in listing.json()["data"]}
        # The control: the list is not empty for some unrelated reason.
        self.assertIn(str(ungated.pk), listed)
        self.assertNotIn(self.file_id, listed)
        self.assertEqual(signed.status_code, 404)

    def test_the_requester_downloads_their_export(self) -> None:
        with tenant_context(self.tenant.id):
            stored = File.objects.get(pk=self.file_id)

        response = self.download(self.job.pk)

        self.assertEqual(response.status_code, 200, response.json())
        self.assertEqual(
            response.json()["data"]["download_url"],
            f"https://signed.invalid/{stored.storage_key}",
        )
        self.assertEqual(response["Cache-Control"], "no-store")

    def test_a_download_is_audited(self) -> None:
        self.download(self.job.pk)

        with tenant_context(self.tenant.id):
            entries = list(
                AuditLog.objects.filter(
                    tenant=self.tenant, action="export_download", resource_id=self.job.pk
                ).values_list("actor_id", "after")
            )
        self.assertEqual(entries, [(self.user.pk, {"file_id": self.file_id})])

    def test_another_exporter_of_the_school_gets_404(self) -> None:
        self.sign_in(VIEW, EXPORT)

        self.assertEqual(self.download(self.job.pk).status_code, 404)

    def test_the_download_needs_the_export_key(self) -> None:
        self.sign_in(VIEW)

        self.assertEqual(self.download(self.job.pk).status_code, 403)

    def test_another_kind_of_job_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            job = create_job(
                tenant_id=self.tenant.pk,
                job_type="import.leads",
                payload={},
                actor_id=self.user.pk,
            )

        self.assertEqual(self.download(job.pk).status_code, 404)

    def test_an_unfinished_export_is_409(self) -> None:
        with tenant_context(self.tenant.id):
            job = create_job(
                tenant_id=self.tenant.pk,
                job_type="admissions.report-export",
                payload={},
                actor_id=self.user.pk,
            )

        self.assertEqual(self.download(job.pk).status_code, 409)


class QueryCountTests(ReportTestCase):
    populated = 0

    def populate(self, count: int) -> None:
        for index in range(self.populated, self.populated + count):
            # A campaign per index, so campaign-performance grows a row each time too.
            campaign = self.campaign
            if index:
                with tenant_context(self.tenant.id):
                    campaign = AdmissionCampaignFactory(
                        tenant=self.tenant, academic_session=self.session
                    )
            self.make_enquiry(admission_campaign=campaign)
            owner = UserFactory(tenant=self.tenant)
            self.make_lead(admission_campaign=campaign, assigned_to=owner.pk)
            application = self.make_application(
                admission_campaign=campaign, status=ApplicationStatus.WAITLISTED
            )
            with tenant_context(self.tenant.id):
                ApplicationDocumentFactory(
                    tenant=self.tenant,
                    application=application,
                    file=FileFactory(tenant=self.tenant, purpose="admissions.application-document"),
                )
                interviewer = StaffFactory(tenant=self.tenant, campus=self.campus)
            self.interviewed(
                application,
                interviewer=interviewer,
                scheduled_at=timezone.now() - datetime.timedelta(days=1 + index),
            )
            self.approved(application, DecisionOutcome.WAITLISTED, waitlist_position=index + 1)
        self.populated += count

    def queries(self) -> dict[str, tuple[int, int]]:
        # Warm the RBAC caches first, so the first kind measured is not the only one to fill them.
        self.rows("funnel")
        counts = {}
        for kind in KINDS:
            with CaptureQueriesContext(connection) as captured:
                rows = self.rows(kind)
            counts[kind] = (len(captured), len(rows))
        return counts

    def test_report_query_count_constant(self) -> None:
        self.allow(VIEW, APPLICATIONS)
        self.populate(5)
        few = self.queries()
        self.populate(45)
        many = self.queries()

        for kind in KINDS:
            with self.subTest(kind=kind):
                self.assertEqual(few[kind][0], many[kind][0], (few[kind], many[kind]))
        self.assertEqual((few["campaign-performance"][1], many["campaign-performance"][1]), (5, 50))
        self.assertEqual(many["application-register"][1], 51)
        self.assertEqual(many["waitlist"][1], 50)
