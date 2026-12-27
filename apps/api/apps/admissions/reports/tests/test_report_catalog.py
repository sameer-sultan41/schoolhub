"""The admissions reports in the reporting catalog: the same rows as `/reports/admissions-*`."""

from __future__ import annotations

import datetime

from django.utils import timezone
from rest_framework.test import APIClient

from apps.admissions.models import ApplicationStatus, DecisionOutcome, EnquirySource, LeadStage
from apps.admissions.reports.serializers import ROW_SERIALIZERS
from apps.admissions.reports.tests.test_reports import (
    APPLICATIONS,
    EXPORT,
    VIEW,
    ReportTestCase,
    url,
)
from apps.admissions.tests.factories import (
    AcademicSessionFactory,
    AdmissionCampaignFactory,
    CampusFactory,
    ClassFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
)
from core.rbac.models import RecordScope
from core.reports import options
from core.reports.tests.parity import CatalogParityTests, ParityCase, TileCase
from core.reports.tiles import tiles
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

CATALOG_URL = "/api/v1/reports"
OPEN_STATUSES = {
    "submitted",
    "under_review",
    "documents_pending",
    "interview_scheduled",
    "decision_pending",
    "waitlisted",
    "accepted",
}
RUN = "reports.report.run"
#: The endpoint's name for each filter that has another one there.
QUERY_NAMES = {
    "campaign": "campaign_id",
    "session": "academic_session_id",
    "campus": "campus_id",
    "class": "class_id",
    "start_date": "date_from",
    "end_date": "date_to",
}


class AdmissionsCatalogTestCase(ReportTestCase):
    """One campaign per campus, beside the base class's campaign for the whole school."""

    def setUp(self) -> None:
        super().setUp()
        self.here = self.campus
        with tenant_context(self.tenant.id):
            self.there = CampusFactory(tenant=self.tenant)
            self.campaign_here = AdmissionCampaignFactory(
                tenant=self.tenant, academic_session=self.session, campus=self.here
            )
            self.campaign_there = AdmissionCampaignFactory(
                tenant=self.tenant,
                academic_session=AcademicSessionFactory(tenant=self.tenant, name="Next year"),
                campus=self.there,
            )


class AdmissionsCatalogParityTests(CatalogParityTests, AdmissionsCatalogTestCase):
    places_given = 0

    def setUp(self) -> None:
        super().setUp()
        self._family(self.campaign_here, self.school_class, EnquirySource.WALK_IN, LeadStage.NEW)
        with tenant_context(self.tenant.id):
            other_class = ClassFactory(tenant=self.tenant)
        self._family(self.campaign_there, other_class, EnquirySource.WEBSITE, LeadStage.CONTACTED)

    def _family(self, campaign, school_class, source: str, stage: str) -> None:
        """An enquiry and its lead, then an enrolled, a waitlisted and a lapsed application."""
        placed = {"admission_campaign": campaign, "school_class": school_class}
        enquiry = self.make_enquiry(source=source, **placed)
        owner = UserFactory(tenant=self.tenant)
        lead = self.make_lead(enquiry=enquiry, stage=stage, assigned_to=owner.pk, **placed)

        def apply(status: str):
            return self.make_application(
                lead=lead,
                campus=campaign.campus,
                status=status,
                submitted_at=timezone.now(),
                **placed,
            )

        enrolled = apply(ApplicationStatus.ENROLLED)
        with tenant_context(self.tenant.id):
            interviewer = StaffFactory(tenant=self.tenant, campus=campaign.campus)
        self.interviewed(enrolled, interviewer=interviewer)
        self.approved(enrolled, DecisionOutcome.ACCEPTED)
        self.places_given += 1
        self.approved(
            apply(ApplicationStatus.WAITLISTED),
            DecisionOutcome.WAITLISTED,
            waitlist_position=self.places_given,
        )
        self.approved(
            apply(ApplicationStatus.OFFER_LAPSED),
            DecisionOutcome.ACCEPTED,
            offer_expires_at=timezone.now() - datetime.timedelta(days=1),
        )

    def add_rows(self) -> None:
        self._family(self.campaign_here, self.school_class, EnquirySource.PHONE, LeadStage.NEW)

    def _week(self) -> dict[str, datetime.date]:
        # The interviews were yesterday, everything else today.
        today = timezone.localdate()
        return {
            "start_date": today - datetime.timedelta(days=3),
            "end_date": today + datetime.timedelta(days=3),
        }

    def tile_cases(self) -> list[TileCase]:
        def still_open(rows, totals) -> dict[str, int]:
            return {"open_applications": sum(row["status"] in OPEN_STATUSES for row in rows)}

        # The funnel counts a period's applications by stage, never the open ones.
        register = ParityCase("admissions.application-register", self._week())
        return [TileCase("admissions.open-applications", still_open, instead=register)]

    def test_open_applications_are_submitted_and_undecided_or_not_enrolled(self) -> None:
        tile = tiles.get("admissions.open-applications")
        reader, _ = self._reader(ParityCase("admissions.funnel"), VIEW)
        before = self._figures(reader, tile)["open_applications"]

        for status in ApplicationStatus.values:
            submitted_at = None if status == ApplicationStatus.DRAFT else timezone.now()
            self.make_application(status=status, submitted_at=submitted_at)

        after = self._figures(reader, tile)["open_applications"]
        self.assertEqual(after - before, len(OPEN_STATUSES))

    def parity_cases(self) -> list[ParityCase]:
        week = self._week()
        placement = {
            "campaign": self.campaign_here.pk,
            "session": self.session.pk,
            "campus": self.here.pk,
            "class": self.school_class.pk,
        }
        sourced = {**placement, "source": "walk_in"}
        return [
            ParityCase("admissions.funnel", week, sourced),
            ParityCase(
                "admissions.campaign-performance", week, sourced, frozenset({"campaign_id"})
            ),
            ParityCase(
                "admissions.lead-pipeline",
                week,
                {**sourced, "stage": "new"},
                frozenset({"owner_id"}),
            ),
            ParityCase(
                "admissions.application-register",
                week,
                {**sourced, "stage": "waitlisted"},
                frozenset({"application_id"}),
            ),
            ParityCase(
                "admissions.interview-outcomes", week, placement, frozenset({"interviewer_id"})
            ),
            ParityCase("admissions.waitlist", {}, placement),
        ]

    def _kind(self, case: ParityCase) -> str:
        return case.key.removeprefix("admissions.")

    def _query(self, case: ParityCase) -> dict[str, str]:
        return {QUERY_NAMES.get(name, name): str(value) for name, value in case.filters.items()}

    def source_rows(self, client, case):
        response = client.get(url(self._kind(case)), self._query(case))
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def request_source_export(self, client, case):
        return client.post(url(self._kind(case)), self._query(case), format="json")

    def as_wire_rows(self, case, rows):
        return ROW_SERIALIZERS[self._kind(case)](rows, many=True).data

    def test_days_are_the_schools(self) -> None:
        day = datetime.date(2026, 6, 10)
        case = ParityCase("admissions.funnel", {"start_date": day, "end_date": day})
        user, _ = self._reader(case, VIEW)
        # 02:00 on 10 June in Karachi is still 9 June in UTC.
        with school_clock(self.tenant, datetime.datetime(2026, 6, 10, 2)):
            self.make_enquiry(admission_campaign=self.campaign)
            rows = self._build(user, case)

        self.assertEqual((rows[0]["stage"], rows[0]["count"]), ("enquiry", 1))


class AdmissionsCatalogRunTests(AdmissionsCatalogTestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.reports")

    def reader(self, *keys: str) -> APIClient:
        user = UserFactory(tenant=self.tenant)
        grant(user, RUN, *keys)
        client = APIClient()
        authenticate(client, user)
        return client

    def run_report(self, client, key: str, **filters):
        period = {"name": "last_7_days"}
        return client.post(
            f"{CATALOG_URL}/{key}:run", {"filters": filters, "period": period}, format="json"
        )

    def test_application_register_is_hidden_without_the_application_key(self) -> None:
        key = "admissions.application-register"
        for client, listed, answer in (
            (self.reader(VIEW, EXPORT), False, 403),
            (self.reader(VIEW, APPLICATIONS), True, 200),
        ):
            with self.subTest(listed=listed):
                keys = {report["key"] for report in client.get(CATALOG_URL).json()["data"]}

                self.assertIn("admissions.funnel", keys)
                self.assertEqual(key in keys, listed)
                self.assertEqual(self.run_report(client, key).status_code, answer)

    def test_each_report_takes_only_its_own_stages(self) -> None:
        client = self.reader(VIEW, APPLICATIONS)
        pipeline, register = "admissions.lead-pipeline", "admissions.application-register"
        lead_stage, application_status = LeadStage.CONTACTED, ApplicationStatus.WAITLISTED

        for key, stage, answer in (
            (pipeline, lead_stage, 200),
            (pipeline, application_status, 422),
            (register, application_status, 200),
            (register, lead_stage, 422),
        ):
            with self.subTest(key, stage=stage):
                response = self.run_report(client, key, stage=stage)

                self.assertEqual(response.status_code, answer, response.content)


class CampaignOptionTests(AdmissionsCatalogTestCase):
    def labels(self, user, search: str = "") -> list[str]:
        with tenant_context(self.tenant.id):
            found = options.search("campaign", user=user, permission=VIEW, search=search, limit=10)
        return [option.label for option in found]

    def test_a_campus_reader_picks_its_own_and_the_schools_campaigns(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        grant(reader, VIEW, scope=RecordScope.CAMPUS, scope_ref=self.here.pk)
        own = f"{self.campaign_here.name} ({self.session.name}, {self.here.name})"

        self.assertCountEqual(
            self.labels(reader), [own, f"{self.campaign.name} ({self.session.name})"]
        )
        self.assertEqual(self.labels(reader, self.here.name), [own])

    def test_campaigns_need_the_reports_key_and_stay_in_the_school(self) -> None:
        self.allow(VIEW)
        nobody, other_tenant = UserFactory(tenant=self.tenant), TenantFactory()
        with tenant_context(other_tenant.id):
            theirs = AdmissionCampaignFactory(
                tenant=other_tenant, academic_session=AcademicSessionFactory(tenant=other_tenant)
            )

        self.assertEqual(self.labels(nobody), [])
        with tenant_context(self.tenant.id):
            found = [
                options.resolve("campaign", user=self.user, permission=VIEW, id=pk)
                for pk in (self.campaign.pk, theirs.pk)
            ]
        self.assertEqual([option is None for option in found], [False, True])
