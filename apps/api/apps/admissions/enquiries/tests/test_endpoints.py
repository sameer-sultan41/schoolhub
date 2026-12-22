"""Enquiries — HTTP round trips and the received notification (module doc §6, §11, §12, §16).

URLs are literal strings: the URL is the contract.
"""

from __future__ import annotations

from rest_framework import status

from apps.admissions.models import Enquiry, EnquirySource, EnquiryStatus, Lead, LeadStage
from apps.admissions.tests.base import AdmissionsAPITestCase
from apps.admissions.tests.factories import AdmissionCampaignFactory
from apps.school_organization.tests.factories import CampusFactory, grant
from core.audit.models import AuditLog
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

URL = "/api/v1/enquiries"


class EnquiryTestCase(AdmissionsAPITestCase):
    def payload(self, **overrides) -> dict:
        body = {
            "enquirer_name": "Sara Khan",
            "phone": "+923001112233",
            "child_name": "Ali",
            "class_id": str(self.school_class.pk),
            "admission_campaign_id": str(self.campaign.pk),
        }
        body.update(overrides)
        return body

    def error_fields(self, response) -> set[str]:
        return {d["field"] for d in response.json()["error"]["details"]}

    def reload(self, row):
        with tenant_context(self.tenant.id):
            row.refresh_from_db()
        return row


class EnquiryCrudTests(EnquiryTestCase):
    def test_capturing_an_enquiry_needs_the_create_key(self) -> None:
        self.allow("admissions.enquiry.view")
        self.assertEqual(
            self.client.post(URL, self.payload(), format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        self.allow("admissions.enquiry.create")
        response = self.client.post(URL, self.payload(status="converted"), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual(data["status"], EnquiryStatus.NEW)
        self.assertEqual(data["source"], EnquirySource.WALK_IN)
        self.assertEqual(data["email"], "")
        with tenant_context(self.tenant.id):
            enquiry = Enquiry.objects.get(pk=data["id"])
        self.assertEqual(enquiry.created_by, self.user.pk)

    def test_the_list_filters_by_source_and_status(self) -> None:
        self.allow("admissions.enquiry.view")
        phone = self.make_enquiry(source=EnquirySource.PHONE)
        self.make_enquiry(source=EnquirySource.WALK_IN)
        closed = self.make_enquiry(
            source=EnquirySource.PHONE, status=EnquiryStatus.CLOSED, closed_reason="No seats"
        )

        response = self.client.get(f"{URL}?source=phone&status=new")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("pagination", response.json()["meta"])
        ids = [row["id"] for row in response.json()["data"]]
        self.assertEqual(ids, [str(phone.pk)])
        self.assertNotIn(str(closed.pk), ids)

    def test_closed_enquiry_requires_reason(self) -> None:
        self.allow("admissions.enquiry.view", "admissions.enquiry.update")
        enquiry = self.make_enquiry()

        response = self.client.patch(f"{URL}/{enquiry.pk}", {"status": "closed"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(self.error_fields(response), {"closed_reason"})
        self.assertEqual(self.reload(enquiry).status, EnquiryStatus.NEW)

        response = self.client.patch(
            f"{URL}/{enquiry.pk}",
            {"status": "closed", "closed_reason": "Chose another school"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["status"], EnquiryStatus.CLOSED)
        self.assertEqual(self.reload(enquiry).closed_reason, "Chose another school")

    def test_status_converted_is_reached_only_through_the_action(self) -> None:
        self.allow("admissions.enquiry.view", "admissions.enquiry.update")
        enquiry = self.make_enquiry()

        response = self.client.patch(f"{URL}/{enquiry.pk}", {"status": "converted"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(self.error_fields(response), {"status"})

    def test_a_handler_from_another_school_is_rejected(self) -> None:
        from apps.admissions.tests.factories import TenantFactory, UserFactory

        self.allow("admissions.enquiry.create")
        stranger = UserFactory(tenant=TenantFactory())

        response = self.client.post(URL, self.payload(handled_by=str(stranger.pk)), format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(self.error_fields(response), {"handled_by"})

    def test_put_and_delete_are_not_routed(self) -> None:
        self.allow_everything()
        enquiry = self.make_enquiry()

        for method in (self.client.put, self.client.delete):
            with self.subTest(method=method.__name__):
                response = method(f"{URL}/{enquiry.pk}", {}, format="json")
                self.assertEqual(response.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)


class EnquiryDuplicateTests(EnquiryTestCase):
    def test_duplicate_phone_flagged_in_meta_not_blocked(self) -> None:
        self.allow("admissions.enquiry.view", "admissions.enquiry.create")
        existing = self.make_enquiry(phone="+923001112233")

        response = self.client.post(URL, self.payload(phone="+923001112233"), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["meta"]["duplicate_of"], str(existing.pk))
        with tenant_context(self.tenant.id):
            self.assertEqual(Enquiry.objects.filter(phone="+923001112233").count(), 2)

    def test_national_and_international_forms_of_a_phone_are_one_number(self) -> None:
        self.allow("admissions.enquiry.view", "admissions.enquiry.create")
        existing = self.make_enquiry(phone="+923001112233")

        for phone in ("0300 1112233", "923001112233"):
            with self.subTest(phone=phone):
                response = self.client.post(URL, self.payload(phone=phone), format="json")

                self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
                self.assertEqual(response.json()["data"]["phone"], "+923001112233")
                self.assertEqual(response.json()["meta"]["duplicate_of"], str(existing.pk))

    def test_a_colleagues_duplicate_is_not_named_to_an_own_scope_user(self) -> None:
        grant(
            self.user, "admissions.enquiry.view", "admissions.enquiry.create", scope=RecordScope.OWN
        )
        colleague = self.make_staff("admission_staff")
        self.make_enquiry(phone="+923001112233", handled_by=colleague.pk)
        mine = self.make_enquiry(phone="+923001112233", handled_by=self.user.pk)

        # No campaign: an `own` role reaches none without `campaign.view` (campaigns.reach).
        body = self.payload(handled_by=str(self.user.pk), admission_campaign_id=None)
        response = self.client.post(URL, body, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["meta"]["duplicate_of"], str(mine.pk))

    def test_a_phone_with_no_digits_is_refused(self) -> None:
        self.allow("admissions.enquiry.create")

        response = self.client.post(URL, self.payload(phone="( - )"), format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"phone"})

    def test_a_matching_email_is_flagged_too(self) -> None:
        self.allow("admissions.enquiry.view", "admissions.enquiry.create")
        existing = self.make_enquiry(email="sara@example.com")

        response = self.client.post(
            URL, self.payload(phone="+923009999999", email="SARA@example.com"), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["meta"]["duplicate_of"], str(existing.pk))

    def test_a_closed_or_converted_enquiry_is_not_a_duplicate(self) -> None:
        self.allow("admissions.enquiry.view", "admissions.enquiry.create")
        self.make_enquiry(
            phone="+923001112233", status=EnquiryStatus.CLOSED, closed_reason="Moved city"
        )
        self.make_enquiry(phone="+923001112233", status=EnquiryStatus.CONVERTED)

        response = self.client.post(URL, self.payload(), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertNotIn("duplicate_of", response.json().get("meta", {}))


class EnquiryCampaignScopeTests(EnquiryTestCase):
    """Reception holds no `campaign.view` (§4); its enquiry role's scope decides reach."""

    def setUp(self) -> None:
        super().setUp()
        grant(
            self.user,
            "admissions.enquiry.view",
            "admissions.enquiry.create",
            "admissions.enquiry.update",
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
            self.own_campaign, self.other_campaign = (
                AdmissionCampaignFactory(
                    tenant=self.tenant, academic_session=self.session, campus=campus
                )
                for campus in (self.campus, other_campus)
            )

    def test_reception_attaches_an_own_campus_campaign_but_not_another(self) -> None:
        own = self.client.post(
            URL, self.payload(admission_campaign_id=str(self.own_campaign.pk)), format="json"
        )
        self.assertEqual(own.status_code, status.HTTP_201_CREATED, own.json())
        self.assertEqual(own.json()["data"]["admission_campaign_id"], str(self.own_campaign.pk))

        other = self.client.post(
            URL, self.payload(admission_campaign_id=str(self.other_campaign.pk)), format="json"
        )
        self.assertEqual(other.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(other), {"admission_campaign_id"})

    def test_an_enquiry_cannot_be_moved_onto_another_campus_campaign(self) -> None:
        enquiry = self.make_enquiry(admission_campaign=self.own_campaign)

        response = self.client.patch(
            f"{URL}/{enquiry.pk}",
            {"admission_campaign_id": str(self.other_campaign.pk)},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"admission_campaign_id"})
        self.assertEqual(self.reload(enquiry).admission_campaign_id, self.own_campaign.pk)


class EnquiryMergeTests(EnquiryTestCase):
    def test_merge_closes_the_duplicate_and_fills_blanks_on_the_kept_one(self) -> None:
        self.allow("admissions.enquiry.view")
        keep = self.make_enquiry(phone="+923001112233", email="")
        drop = self.make_enquiry(phone="+923001112233", email="sara@example.com", child_name="Ali")
        body = {"drop_id": str(drop.pk)}
        self.assertEqual(
            self.client.post(f"{URL}/{keep.pk}:merge", body, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        self.allow("admissions.enquiry.update")
        response = self.client.post(f"{URL}/{keep.pk}:merge", body, format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["email"], "sara@example.com")
        drop = self.reload(drop)
        self.assertEqual(drop.status, EnquiryStatus.CLOSED)
        self.assertEqual(drop.closed_reason, "merged")
        self.assertEqual(self.reload(keep).child_name, "Ali")

    def test_an_own_scope_user_cannot_merge_an_enquiry_outside_their_scope(self) -> None:
        grant(
            self.user, "admissions.enquiry.view", "admissions.enquiry.update", scope=RecordScope.OWN
        )
        colleague = self.make_staff("admission_staff")
        keep = self.make_enquiry(handled_by=self.user.pk, email="")
        drop = self.make_enquiry(handled_by=colleague.pk, email="sara@example.com")

        response = self.client.post(
            f"{URL}/{keep.pk}:merge", {"drop_id": str(drop.pk)}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND, response.json())
        self.assertNotIn("sara@example.com", response.content.decode())
        self.assertEqual(self.reload(drop).status, EnquiryStatus.NEW)
        self.assertEqual(self.reload(keep).email, "")

    def test_an_enquiry_cannot_be_merged_into_itself(self) -> None:
        self.allow("admissions.enquiry.view", "admissions.enquiry.update")
        keep = self.make_enquiry()

        response = self.client.post(
            f"{URL}/{keep.pk}:merge", {"drop_id": str(keep.pk)}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(self.error_fields(response), {"drop_id"})

    def test_a_closed_enquiry_cannot_be_merged(self) -> None:
        self.allow("admissions.enquiry.view", "admissions.enquiry.update")
        keep = self.make_enquiry()
        drop = self.make_enquiry(status=EnquiryStatus.CLOSED, closed_reason="Moved city")

        response = self.client.post(
            f"{URL}/{keep.pk}:merge", {"drop_id": str(drop.pk)}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.reload(drop).closed_reason, "Moved city")


class EnquiryConversionTests(EnquiryTestCase):
    def test_convert_to_lead_carries_the_contact_and_marks_the_enquiry_converted(self) -> None:
        self.allow("admissions.enquiry.view")
        enquiry = self.make_enquiry(
            enquirer_name="Sara Khan",
            phone="+923001112233",
            child_name="Ali",
            school_class=self.school_class,
            admission_campaign=self.campaign,
            handled_by=self.user.pk,
        )
        url = f"{URL}/{enquiry.pk}:convert-to-lead"
        self.assertEqual(
            self.client.post(url, {}, format="json").status_code, status.HTTP_403_FORBIDDEN
        )

        self.allow("admissions.lead.create")
        response = self.client.post(url, {}, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual(data["stage"], LeadStage.NEW)
        self.assertEqual(data["enquiry_id"], str(enquiry.pk))
        self.assertEqual(data["assigned_to"], str(self.user.pk))
        with tenant_context(self.tenant.id):
            lead = Lead.objects.get(pk=data["id"])
        self.assertEqual(
            (lead.guardian_name, lead.phone, lead.student_name, lead.school_class_id),
            ("Sara Khan", "+923001112233", "Ali", self.school_class.pk),
        )
        self.assertEqual(lead.admission_campaign_id, self.campaign.pk)
        self.assertEqual(self.reload(enquiry).status, EnquiryStatus.CONVERTED)
        # Clock-derived: the append-only audit must not hold it.
        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(action="create", resource_id=lead.pk)
        self.assertNotIn("is_follow_up_due", entry.after)

    def test_converting_twice_is_409(self) -> None:
        self.allow("admissions.enquiry.view", "admissions.lead.create")
        enquiry = self.make_enquiry(child_name="Ali")
        url = f"{URL}/{enquiry.pk}:convert-to-lead"

        self.assertEqual(self.client.post(url, {}, format="json").status_code, 201)
        response = self.client.post(url, {}, format="json")

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        with tenant_context(self.tenant.id):
            self.assertEqual(Lead.objects.filter(enquiry=enquiry).count(), 1)

    def test_an_enquiry_without_a_child_name_needs_one_in_the_body(self) -> None:
        self.allow("admissions.enquiry.view", "admissions.lead.create")
        enquiry = self.make_enquiry(child_name="")
        url = f"{URL}/{enquiry.pk}:convert-to-lead"

        response = self.client.post(url, {}, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(self.error_fields(response), {"student_name"})

        response = self.client.post(url, {"student_name": "Zara"}, format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["data"]["student_name"], "Zara")


class EnquiryReceivedNotificationTests(EnquiryTestCase):
    """`admissions.enquiry-received` (§12): to the handler, else the front-desk roles."""

    def _create(self, *, actor_id=None, source=EnquirySource.WEBSITE, **data) -> Enquiry:
        from apps.admissions.enquiries.services import create_enquiry

        fields = {"enquirer_name": "Sara Khan", "phone": "+923001112233", **data}
        with self.captureOnCommitCallbacks(execute=True), tenant_context(self.tenant.id):
            return create_enquiry(
                data=fields, source=source, actor_id=actor_id, tenant_id=self.tenant.id
            )

    def _notified(self, enquiry: Enquiry) -> set:
        with tenant_context(self.tenant.id):
            rows = Notification.objects.filter(
                event_key="admissions.enquiry-received", source_id=enquiry.pk
            )
            return set(rows.values_list("user_id", flat=True))

    def test_enquiry_received_notifies_handler_or_role(self) -> None:
        admission = self.make_staff("admission_staff")
        reception = self.make_staff("reception")
        self.make_staff("school_admin")

        unowned = self._create()
        self.assertEqual(self._notified(unowned), {admission.pk, reception.pk})

        owned = self._create(handled_by=admission.pk)
        self.assertEqual(self._notified(owned), {admission.pk})

    def test_staff_capturing_an_unassigned_enquiry_notifies_nobody(self) -> None:
        self.make_staff("reception")

        enquiry = self._create(actor_id=self.user.pk, source=EnquirySource.WALK_IN)

        self.assertEqual(self._notified(enquiry), set())

    def test_staff_assigning_an_enquiry_to_a_colleague_notifies_the_colleague(self) -> None:
        colleague = self.make_staff("admission_staff")

        enquiry = self._create(
            actor_id=self.user.pk, source=EnquirySource.PHONE, handled_by=colleague.pk
        )

        self.assertEqual(self._notified(enquiry), {colleague.pk})
