"""Admission campaigns — HTTP round trips (module doc §6, §11, §16).

URLs are literal strings: the URL is the contract.
"""

from __future__ import annotations

import datetime

from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework import status
from rest_framework.exceptions import ValidationError

from apps.admissions.campaigns.services import campaign_is_open, publish_campaign
from apps.admissions.models import (
    AdmissionCampaign,
    ApplicationStatus,
    CampaignStatus,
    DecisionOutcome,
    DecisionStatus,
)
from apps.admissions.tests.base import AdmissionsAPITestCase
from apps.admissions.tests.factories import (
    AcademicSessionFactory,
    AdmissionCampaignFactory,
    ClassFactory,
    TenantFactory,
)
from apps.school_organization.tests.factories import (
    SESSION_END,
    SESSION_START,
    CampusFactory,
    grant,
)
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

URL = "/api/v1/admission-campaigns"


class CampaignTestCase(AdmissionsAPITestCase):
    def payload(self, **overrides) -> dict:
        body = {
            "name": "Spring intake",
            "academic_session_id": str(self.session.pk),
            "target_class_ids": [str(self.school_class.pk)],
            "start_date": SESSION_START.isoformat(),
            "end_date": (SESSION_START + datetime.timedelta(days=60)).isoformat(),
            "seats_target": 40,
            "application_fee": "1500.00",
            "form_schema": {
                "fields": [
                    {
                        "key": "previous_school",
                        "label": "Previous school",
                        "type": "text",
                        "required": True,
                    }
                ]
            },
            "required_documents": ["birth_certificate", "photo"],
        }
        body.update(overrides)
        return body

    def make_campaign(self, **overrides) -> AdmissionCampaign:
        fields = {"tenant": self.tenant, "academic_session": self.session}
        fields.update(overrides)
        with tenant_context(self.tenant.id):
            return AdmissionCampaignFactory(**fields)

    def error_fields(self, response) -> set[str]:
        return {d["field"] for d in response.json()["error"]["details"]}


class CampaignCrudTests(CampaignTestCase):
    def test_listing_needs_the_campaign_view_key(self) -> None:
        self.assertEqual(self.client.get(URL).status_code, status.HTTP_403_FORBIDDEN)

        self.allow("admissions.campaign.view")
        response = self.client.get(URL)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("pagination", response.json()["meta"])
        self.assertEqual([row["id"] for row in response.json()["data"]], [str(self.campaign.pk)])

    def test_creating_a_campaign_starts_it_as_an_unpublished_draft(self) -> None:
        self.allow("admissions.campaign.view")
        self.assertEqual(
            self.client.post(URL, self.payload(), format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        self.allow("admissions.campaign.create")
        response = self.client.post(
            URL, self.payload(status="open", is_published_on_website=True), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual(data["status"], CampaignStatus.DRAFT)
        self.assertIs(data["is_published_on_website"], False)
        self.assertEqual(data["seats_filled"], 0)
        self.assertEqual(data["description"], "")
        with tenant_context(self.tenant.id):
            campaign = AdmissionCampaign.objects.get(pk=data["id"])
        self.assertEqual(campaign.created_by, self.user.pk)

    def test_dates_outside_session_rejected(self) -> None:
        self.allow("admissions.campaign.create")
        early = (SESSION_START - datetime.timedelta(days=1)).isoformat()
        late = (SESSION_END + datetime.timedelta(days=1)).isoformat()

        response = self.client.post(URL, self.payload(start_date=early), format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"start_date"})

        response = self.client.post(URL, self.payload(end_date=late), format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"end_date"})

    def test_end_before_start_is_rejected(self) -> None:
        self.allow("admissions.campaign.create")
        response = self.client.post(
            URL,
            self.payload(start_date="2026-06-10", end_date="2026-06-09"),
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"end_date"})

    def test_target_classes_must_belong_to_session(self) -> None:
        """Classes are tenant-structural (school_organization.Class), so a target must be
        one of this school's live, active classes; an inactive, deleted or unknown id is a
        400 on `target_class_ids`."""
        self.allow("admissions.campaign.create")
        with tenant_context(self.tenant.id):
            inactive = ClassFactory(tenant=self.tenant, is_active=False)
            deleted = ClassFactory(tenant=self.tenant)
            deleted.deleted_at = datetime.datetime.now(tz=datetime.UTC)
            deleted.save(update_fields=["deleted_at"])

        for bad in (inactive.pk, deleted.pk, "00000000-0000-0000-0000-000000000000"):
            with self.subTest(bad=str(bad)):
                response = self.client.post(
                    URL, self.payload(target_class_ids=[str(bad)]), format="json"
                )
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.error_fields(response), {"target_class_ids"})

        response = self.client.post(
            URL,
            self.payload(target_class_ids=[str(self.school_class.pk), str(self.school_class.pk)]),
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"target_class_ids"})

    def test_patching_in_another_schools_class_is_rejected(self) -> None:
        self.allow("admissions.campaign.view", "admissions.campaign.update")
        campaign = self.make_campaign(status=CampaignStatus.DRAFT)
        other = TenantFactory()
        with tenant_context(other.id):
            foreign_class = ClassFactory(tenant=other)

        response = self.client.patch(
            f"{URL}/{campaign.pk}", {"target_class_ids": [str(foreign_class.pk)]}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"target_class_ids"})

    def test_an_unrelated_patch_ignores_a_target_class_deactivated_since(self) -> None:
        """Only the rules an edit touches are rechecked, so a stale class cannot block it."""
        self.allow("admissions.campaign.view", "admissions.campaign.update")
        with tenant_context(self.tenant.id):
            retired = ClassFactory(tenant=self.tenant)
        campaign = self.make_campaign(
            status=CampaignStatus.DRAFT, target_class_ids=[str(retired.pk)]
        )
        with tenant_context(self.tenant.id):
            retired.is_active = False
            retired.save(update_fields=["is_active"])

        response = self.client.patch(f"{URL}/{campaign.pk}", {"seats_target": 12}, format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["seats_target"], 12)
        # Naming the classes again does recheck them.
        response = self.client.patch(
            f"{URL}/{campaign.pk}", {"target_class_ids": [str(retired.pk)]}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_form_schema_and_documents_are_validated_on_write(self) -> None:
        self.allow("admissions.campaign.create")
        bad_key = {"fields": [{"key": "Bad Key", "label": "x", "type": "text"}]}

        response = self.client.post(URL, self.payload(form_schema=bad_key), format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"form_schema.fields.0.key"})

        response = self.client.post(
            URL, self.payload(required_documents=["passport"]), format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"required_documents"})

    def test_patch_revalidates_dates_against_the_stored_ones(self) -> None:
        self.allow("admissions.campaign.view", "admissions.campaign.update")
        campaign = self.make_campaign(status=CampaignStatus.DRAFT)

        response = self.client.patch(
            f"{URL}/{campaign.pk}",
            {"end_date": (SESSION_END + datetime.timedelta(days=1)).isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

        response = self.client.patch(f"{URL}/{campaign.pk}", {"seats_target": 12}, format="json")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["seats_target"], 12)

    def test_patch_needs_the_update_key(self) -> None:
        self.allow("admissions.campaign.view", "admissions.campaign.create")
        response = self.client.patch(
            f"{URL}/{self.campaign.pk}", {"seats_target": 3}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_put_and_delete_are_not_routed(self) -> None:
        self.allow_everything()
        self.assertEqual(
            self.client.put(f"{URL}/{self.campaign.pk}", self.payload(), format="json").status_code,
            status.HTTP_405_METHOD_NOT_ALLOWED,
        )
        self.assertEqual(
            self.client.delete(f"{URL}/{self.campaign.pk}").status_code,
            status.HTTP_405_METHOD_NOT_ALLOWED,
        )

    def test_a_closed_campaign_is_not_editable(self) -> None:
        self.allow("admissions.campaign.view", "admissions.campaign.update")
        campaign = self.make_campaign(status=CampaignStatus.CLOSED)

        response = self.client.patch(f"{URL}/{campaign.pk}", {"seats_target": 5}, format="json")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)


class CampaignCampusScopeTests(CampaignTestCase):
    """A campus-scoped role writes campaigns for its own campuses only (ADR-0031)."""

    def setUp(self) -> None:
        super().setUp()
        grant(
            self.user,
            "admissions.campaign.view",
            "admissions.campaign.create",
            "admissions.campaign.update",
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        with tenant_context(self.tenant.id):
            self.other_campus = CampusFactory(tenant=self.tenant)

    def test_a_campus_role_creates_only_on_its_own_campus(self) -> None:
        refused = (
            {"campus_id": str(self.other_campus.pk)},
            {"campus_id": None},
            {},
        )
        for body in refused:
            with self.subTest(body=body):
                response = self.client.post(URL, self.payload(**body), format="json")

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.error_fields(response), {"campus_id"})
        with tenant_context(self.tenant.id):
            self.assertFalse(AdmissionCampaign.objects.filter(name="Spring intake").exists())

        response = self.client.post(URL, self.payload(campus_id=str(self.campus.pk)), format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_a_campus_role_cannot_move_a_campaign_off_its_campus_or_edit_a_school_wide_one(
        self,
    ) -> None:
        own = self.make_campaign(campus=self.campus)
        school_wide = self.make_campaign(campus=None)

        for campaign, body in (
            (own, {"campus_id": str(self.other_campus.pk)}),
            (own, {"campus_id": None}),
            (school_wide, {"name": "Renamed"}),
            # Claiming a school-wide campaign for one campus takes it from every other.
            (school_wide, {"campus_id": str(self.campus.pk)}),
        ):
            with self.subTest(body=body):
                response = self.client.patch(f"{URL}/{campaign.pk}", body, format="json")

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.error_fields(response), {"campus_id"})
        with tenant_context(self.tenant.id):
            own.refresh_from_db()
            school_wide.refresh_from_db()
        self.assertEqual(own.campus_id, self.campus.pk)
        self.assertNotEqual(school_wide.name, "Renamed")
        self.assertIsNone(school_wide.campus_id)

        response = self.client.patch(f"{URL}/{own.pk}", {"name": "Renamed"}, format="json")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_a_campus_role_cannot_publish_or_close_a_school_wide_campaign(self) -> None:
        grant(
            self.user,
            "admissions.campaign.publish",
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        end_date = self.tenant.local_date() + datetime.timedelta(days=30)
        school_wide = self.make_campaign(
            campus=None, status=CampaignStatus.DRAFT, end_date=end_date
        )

        for verb in ("publish", "close"):
            with self.subTest(verb=verb):
                response = self.client.post(f"{URL}/{school_wide.pk}:{verb}", {}, format="json")

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.error_fields(response), {"campus_id"})
        with tenant_context(self.tenant.id):
            school_wide.refresh_from_db()
        self.assertEqual(school_wide.status, CampaignStatus.DRAFT)
        self.assertFalse(school_wide.is_published_on_website)

        own = self.make_campaign(campus=self.campus, status=CampaignStatus.DRAFT, end_date=end_date)
        response = self.client.post(f"{URL}/{own.pk}:publish", {}, format="json")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())


class SeatsFilledTests(CampaignTestCase):
    def test_seats_filled_counts_approved_accepts_and_enrolments_once_each(self) -> None:
        self.allow("admissions.campaign.view")
        accepted = self.make_application(status=ApplicationStatus.ACCEPTED)
        self.make_decision(
            application=accepted, status=DecisionStatus.APPROVED, decision=DecisionOutcome.ACCEPTED
        )
        # Enrolled keeps its approved accept: counted once, not twice.
        enrolled = self.make_application(status=ApplicationStatus.ENROLLED)
        self.make_decision(
            application=enrolled, status=DecisionStatus.APPROVED, decision=DecisionOutcome.ACCEPTED
        )
        # Not seats: a pending accept, an approved reject, a lapsed offer.
        pending = self.make_application(status=ApplicationStatus.DECISION_PENDING)
        self.make_decision(application=pending)
        rejected = self.make_application(status=ApplicationStatus.REJECTED)
        self.make_decision(
            application=rejected,
            status=DecisionStatus.APPROVED,
            decision=DecisionOutcome.REJECTED,
            reason="Full",
        )
        lapsed = self.make_application(status=ApplicationStatus.OFFER_LAPSED)
        self.make_decision(
            application=lapsed, status=DecisionStatus.APPROVED, decision=DecisionOutcome.ACCEPTED
        )

        response = self.client.get(f"{URL}/{self.campaign.pk}")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json()["data"]["seats_filled"], 2)

    def test_the_list_counts_seats_without_a_query_per_row(self) -> None:
        self.allow("admissions.campaign.view")
        self.client.get(URL)  # warm the permission caches
        with CaptureQueriesContext(connection) as one:
            self.client.get(URL)
        for _ in range(4):
            campaign = self.make_campaign()
            app = self.make_application(
                admission_campaign=campaign, status=ApplicationStatus.ENROLLED
            )
            self.make_decision(application=app)
        with CaptureQueriesContext(connection) as five:
            response = self.client.get(URL)

        self.assertEqual(len(response.json()["data"]), 5)
        self.assertEqual(len(five), len(one))


class PublishAndCloseTests(CampaignTestCase):
    def test_publish_requires_publish_key(self) -> None:
        campaign = self.make_campaign(
            status=CampaignStatus.DRAFT,
            end_date=self.tenant.local_date() + datetime.timedelta(days=30),
        )
        self.allow("admissions.campaign.view", "admissions.campaign.update")

        response = self.client.post(f"{URL}/{campaign.pk}:publish", {}, format="json")
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

        self.allow("admissions.campaign.publish")
        response = self.client.post(f"{URL}/{campaign.pk}:publish", {}, format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["status"], CampaignStatus.OPEN)
        self.assertIs(response.json()["data"]["is_published_on_website"], True)

    def test_a_campaign_that_has_ended_cannot_be_published(self) -> None:
        self.allow("admissions.campaign.view", "admissions.campaign.publish")
        ended = self.tenant.local_date() - datetime.timedelta(days=1)
        campaign = self.make_campaign(
            status=CampaignStatus.DRAFT,
            start_date=ended - datetime.timedelta(days=30),
            end_date=ended,
        )

        response = self.client.post(f"{URL}/{campaign.pk}:publish", {}, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"end_date"})
        with tenant_context(self.tenant.id), self.assertRaises(ValidationError) as caught:
            publish_campaign(campaign=campaign, actor_id=self.user.pk)
        self.assertEqual(caught.exception.get_codes(), {"end_date": ["campaign_ended"]})
        with tenant_context(self.tenant.id):
            campaign.refresh_from_db()
        self.assertEqual(campaign.status, CampaignStatus.DRAFT)

    def test_a_closed_campaign_cannot_be_published(self) -> None:
        self.allow("admissions.campaign.view", "admissions.campaign.publish")
        campaign = self.make_campaign(status=CampaignStatus.CLOSED)

        response = self.client.post(f"{URL}/{campaign.pk}:publish", {}, format="json")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_close_takes_the_update_key_and_unpublishes(self) -> None:
        self.allow("admissions.campaign.view", "admissions.campaign.publish")
        campaign = self.make_campaign(is_published_on_website=True)
        self.assertEqual(
            self.client.post(f"{URL}/{campaign.pk}:close", {}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        self.allow("admissions.campaign.update")
        response = self.client.post(f"{URL}/{campaign.pk}:close", {}, format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["status"], CampaignStatus.CLOSED)
        self.assertIs(response.json()["data"]["is_published_on_website"], False)
        self.assertEqual(
            self.client.post(f"{URL}/{campaign.pk}:close", {}, format="json").status_code,
            status.HTTP_422_UNPROCESSABLE_ENTITY,
        )


class CloneTests(CampaignTestCase):
    def test_clone_remaps_classes_by_code(self) -> None:
        """A target class still live is kept; one replaced by a new class with the same
        code maps to that class; one with no live successor is dropped."""
        with tenant_context(self.tenant.id):
            kept = ClassFactory(tenant=self.tenant, code="G2")
            replaced = ClassFactory(tenant=self.tenant, code="G3")
            gone = ClassFactory(tenant=self.tenant, code="G4")
            replaced.deleted_at = gone.deleted_at = datetime.datetime.now(tz=datetime.UTC)
            replaced.save(update_fields=["deleted_at"])
            gone.save(update_fields=["deleted_at"])
            successor = ClassFactory(tenant=self.tenant, code="G3")
            next_session = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=datetime.date(2027, 4, 1),
                end_date=datetime.date(2028, 3, 31),
            )
        source = self.make_campaign(
            status=CampaignStatus.CLOSED,
            start_date=datetime.date(2026, 5, 1),
            end_date=datetime.date(2026, 7, 31),
            target_class_ids=[str(kept.pk), str(replaced.pk), str(gone.pk)],
            form_schema={"fields": [{"key": "a", "label": "A", "type": "text"}]},
            required_documents=["photo"],
            seats_target=30,
            is_published_on_website=True,
        )
        self.allow("admissions.campaign.view", "admissions.campaign.update")
        body = {"academic_session_id": str(next_session.pk)}
        self.assertEqual(
            self.client.post(f"{URL}/{source.pk}:clone", body, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        self.allow("admissions.campaign.create")
        response = self.client.post(f"{URL}/{source.pk}:clone", body, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertNotEqual(data["id"], str(source.pk))
        self.assertEqual(data["academic_session_id"], str(next_session.pk))
        self.assertEqual(data["target_class_ids"], [str(kept.pk), str(successor.pk)])
        self.assertEqual(data["status"], CampaignStatus.DRAFT)
        self.assertIs(data["is_published_on_website"], False)
        self.assertEqual(data["form_schema"], source.form_schema)
        self.assertEqual(data["required_documents"], ["photo"])
        self.assertEqual(data["seats_target"], 30)
        # Dates move with the session, so they land inside the target window.
        self.assertEqual(data["start_date"], "2027-05-01")
        self.assertEqual(data["end_date"], "2027-07-31")

    def test_clone_into_an_unknown_session_is_rejected(self) -> None:
        self.allow("admissions.campaign.view", "admissions.campaign.create")
        response = self.client.post(
            f"{URL}/{self.campaign.pk}:clone",
            {"academic_session_id": "00000000-0000-0000-0000-000000000000"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)


class CampaignIsOpenTests(CampaignTestCase):
    def test_open_only_while_status_is_open_and_the_date_is_in_window(self) -> None:
        campaign = self.make_campaign(
            status=CampaignStatus.OPEN,
            start_date=datetime.date(2026, 5, 1),
            end_date=datetime.date(2026, 5, 31),
        )
        self.assertTrue(campaign_is_open(campaign, on=datetime.date(2026, 5, 1)))
        self.assertTrue(campaign_is_open(campaign, on=datetime.date(2026, 5, 31)))
        self.assertFalse(campaign_is_open(campaign, on=datetime.date(2026, 4, 30)))
        self.assertFalse(campaign_is_open(campaign, on=datetime.date(2026, 6, 1)))
        campaign.status = CampaignStatus.DRAFT
        self.assertFalse(campaign_is_open(campaign, on=datetime.date(2026, 5, 10)))
