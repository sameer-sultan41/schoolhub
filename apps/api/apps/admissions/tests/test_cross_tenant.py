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

from django.db import InternalError, ProgrammingError, transaction
from django.utils import timezone

from apps.admissions.models import (
    AdmissionCampaign,
    AdmissionDecision,
    Application,
    ApplicationDocument,
    CampaignStatus,
    Enquiry,
    Interview,
    Lead,
)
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
    enable_feature,
)
from apps.admissions.views import FEATURE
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
