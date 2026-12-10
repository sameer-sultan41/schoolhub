"""Applications under a campus-scoped role (ADR-0031): what a body may name, what it sees.

Each test pairs the refusal with the same call on the caller's own campus, so a
refusal can only come from the campus rule.
"""

from __future__ import annotations

import datetime

from rest_framework import status

from apps.admissions.applications.tests.base import APPLICATIONS_URL as URL
from apps.admissions.applications.tests.base import ApplicationsTestCase
from apps.admissions.models import Application, ApplicationStatus, CampaignStatus
from apps.admissions.tests.factories import CampusFactory, UserFactory, authenticate, grant
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

CREATE = ("admissions.application.create", "admissions.campaign.view")
UPDATE = ("admissions.application.view", "admissions.application.update")


class CampusScopeTests(ApplicationsTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.elsewhere = CampusFactory(tenant=self.tenant)
        self.scoped = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.scoped)

    def on_own_campus(self, *keys: str) -> None:
        grant(self.scoped, *keys, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

    def test_a_create_on_a_campus_outside_reach_is_refused(self) -> None:
        self.on_own_campus(*CREATE)

        refused = self.client.post(
            URL, self.payload(campus_id=str(self.elsewhere.pk)), format="json"
        )
        created = self.client.post(URL, self.payload(campus_id=str(self.campus.pk)), format="json")

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(refused), {"campus_id"})
        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())
        self.assertEqual(created.json()["data"]["campus_id"], str(self.campus.pk))

    def test_a_patch_onto_a_campus_outside_reach_changes_nothing(self) -> None:
        self.on_own_campus(*UPDATE)
        application = self.make_application(campus=self.campus)
        detail = f"{URL}/{application.pk}"

        refused = self.client.patch(detail, {"campus_id": str(self.elsewhere.pk)}, format="json")
        after_refusal = self.reload(application).campus_id
        kept = self.client.patch(detail, {"campus_id": str(self.campus.pk)}, format="json")

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(refused), {"campus_id"})
        self.assertEqual(after_refusal, self.campus.pk)
        self.assertEqual(kept.status_code, status.HTTP_200_OK, kept.json())
        self.assertEqual(self.reload(application).campus_id, self.campus.pk)

    def test_a_patch_clearing_the_campus_is_refused_below_all(self) -> None:
        # A null campus on a school-wide campaign is readable on every campus.
        self.on_own_campus(*UPDATE)
        application = self.make_application(campus=self.campus)
        detail = f"{URL}/{application.pk}"

        refused = self.client.patch(detail, {"campus_id": None}, format="json")

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(refused), {"campus_id"})
        self.assertEqual(self.reload(application).campus_id, self.campus.pk)

    def test_a_create_with_no_campus_on_a_school_wide_campaign_is_refused_below_all(self) -> None:
        self.on_own_campus(*CREATE)
        with tenant_context(self.tenant.id):
            before = Application.objects.count()

        refused = self.client.post(URL, self.payload(), format="json")
        with tenant_context(self.tenant.id):
            after = Application.objects.count()
        created = self.client.post(URL, self.payload(campus_id=str(self.campus.pk)), format="json")

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(refused), {"campus_id"})
        self.assertEqual(after, before)
        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())

    def test_a_deleted_campus_is_refused(self) -> None:
        self.allow(*CREATE)
        authenticate(self.client, self.user)
        with tenant_context(self.tenant.id):
            self.elsewhere.deleted_at = self.elsewhere.created_at
            self.elsewhere.save(update_fields=["deleted_at"])

        response = self.client.post(
            URL, self.payload(campus_id=str(self.elsewhere.pk)), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"campus_id"})

    def test_a_late_override_held_on_another_campus_does_not_apply(self) -> None:
        self.set_campaign(campus=self.campus, status=CampaignStatus.CLOSED)
        grant(self.scoped, *CREATE)
        grant(
            self.scoped,
            "admissions.campaign.update",
            scope=RecordScope.CAMPUS,
            scope_ref=self.elsewhere.pk,
        )
        refused = self.client.post(URL, self.payload(), format="json")

        grant(
            self.scoped,
            "admissions.campaign.update",
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        overridden = self.client.post(URL, self.payload(), format="json")

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(refused), {"admission_campaign_id"})
        self.assertEqual(overridden.status_code, status.HTTP_201_CREATED, overridden.json())

    def test_a_duplicate_on_another_campus_is_not_named(self) -> None:
        self.on_own_campus(*UPDATE)
        same = {
            "applicant_name": "Ali Khan",
            "applicant_dob": datetime.date(2020, 5, 1),
            "guardian_phone": "+923001112233",
            "status": ApplicationStatus.SUBMITTED,
        }
        visible = self.make_application(campus=self.campus, **same)
        self.make_application(campus=self.elsewhere, **same)
        application = self.make_application(
            campus=self.campus, **{**same, "status": ApplicationStatus.DRAFT}
        )

        response = self.client.post(f"{URL}/{application.pk}:submit", format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["meta"]["duplicates"], [str(visible.pk)])


class CampusNumberingTests(ApplicationsTestCase):
    def test_the_application_campus_numbers_a_school_wide_campaign(self) -> None:
        # The campaign spans every campus, so only the application's own campus has a code.
        TenantSettings.all_tenants.update_or_create(
            tenant=self.tenant,
            defaults={"academic": {"application_number_pattern": "{campus}-{seq:03d}"}},
        )
        self.allow(*CREATE)

        response = self.client.post(URL, self.payload(campus_id=str(self.campus.pk)), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["data"]["application_no"], f"{self.campus.code}-001")
