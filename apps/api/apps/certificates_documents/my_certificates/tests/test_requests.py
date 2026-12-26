"""Asking for a certificate, and dropping the request."""

from __future__ import annotations

import uuid

from apps.certificates_documents.documents import rules
from apps.certificates_documents.documents.services import MAX_PURPOSE_LENGTH
from apps.certificates_documents.documents.tests.base import PREPARER_KEYS, field
from apps.certificates_documents.models import DocumentStatus, SubjectType, TemplateStatus
from apps.certificates_documents.my_certificates.services import (
    ALREADY_ISSUED,
    ALREADY_REQUESTED,
    NOT_CANCELLABLE,
    NOT_YOURS_TO_FILL,
)
from apps.certificates_documents.my_certificates.tests.base import (
    MY_CERTIFICATES,
    OPTIONS,
    PortalAPITestCase,
    fillable,
)
from apps.certificates_documents.tests.factories import IssuedCertificateFactory
from apps.school_organization.tests.factories import grant_default_role
from apps.student_management.tests.portal_helpers import portal_account
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class RequestTests(PortalAPITestCase):
    def test_works_with_bearer_token_only(self) -> None:
        response = self.ask(self.requestable(), purpose="Bank account")

        self.assertEqual(response.status_code, 201, response.json())
        body = response.json()["data"]
        self.assertEqual(body["status"], DocumentStatus.DRAFT)
        self.assertEqual(body["purpose"], "Bank account")
        self.assertEqual(self.listed(), {body["id"]})
        document = self.stored(body["id"])
        self.assertTrue(document.requested_in_portal)
        self.assertEqual(document.created_by, self.guardian_user.pk)
        self.assertEqual(document.preparer_ids, [self.guardian_user.pk])
        self.assertEqual(document.student_id, self.student.pk)
        self.assertEqual(document.purpose, "Bank account")
        self.assertEqual(document.merge_data, {"student.full_name": "Ayesha Khan"})

    def test_a_student_asks_for_their_own_certificate(self) -> None:
        with tenant_context(self.tenant.id):
            user = portal_account(self.student)
        grant_default_role(user, "student", scope=RecordScope.OWN)
        client = self.bearer_client(user)

        response = self.ask(self.requestable(), client=client)

        self.assertEqual(response.status_code, 201, response.json())
        self.assertEqual(self.listed(client=client), {response.json()["data"]["id"]})
        self.assertEqual(self.listed(), set())

    def test_the_requester_reads_the_purpose_as_the_office_last_saved_it(self) -> None:
        self.allow(*PREPARER_KEYS)
        document_id = self.ask(self.requestable(), purpose="Bank").json()["data"]["id"]

        edited = self.edit(self.stored(document_id), {"purpose": "Bank account opening"})

        self.assertEqual(edited.status_code, 200, edited.json())
        shown = self.portal.get(f"{MY_CERTIFICATES}/{document_id}").json()["data"]
        self.assertEqual(shown["purpose"], "Bank account opening")

    def test_no_audit_row_holds_a_value_someone_typed(self) -> None:
        self.allow(*PREPARER_KEYS)
        number, edited_number = "42101-7654321-9", "42101-1234567-8"
        typed = {"manual": {"manual.national_id": number}, "purpose": f"For {number}"}
        edited = {"manual": {"manual.national_id": edited_number}, "purpose": edited_number}

        asked = self.ask(self.requestable(fillable("manual.national_id")), **typed)
        self.assertEqual(asked.status_code, 201, asked.json())
        self.assertEqual(self.drop(asked.json()["data"]["id"]).status_code, 200)
        prepared = self.create(self.template(field("manual.national_id")), **typed)
        self.assertEqual(prepared.status_code, 201, prepared.json())
        draft = self.stored(prepared.json()["data"]["id"])
        self.assertEqual(self.edit(draft, edited).status_code, 200)
        self.assertEqual(self.cancel(draft, reason=f"Not {number}").status_code, 200)

        ids = [asked.json()["data"]["id"], draft.pk]
        with tenant_context(self.tenant.id):
            rows = list(AuditLog.objects.filter(resource_id__in=ids).values())
        self.assertEqual(
            sorted(row["action"] for row in rows),
            ["cancel", "cancel", "create", "create", "update"],
        )
        self.assertNotIn(number, str(rows))
        self.assertNotIn(edited_number, str(rows))

    def test_a_request_is_audited(self) -> None:
        document_id = self.ask(self.requestable()).json()["data"]["id"]
        self.drop(document_id)

        with tenant_context(self.tenant.id):
            rows = AuditLog.objects.filter(resource_id=document_id).order_by("created_at")
            self.assertEqual(
                [(row.action, row.actor_id) for row in rows],
                [("create", self.guardian_user.pk), ("cancel", self.guardian_user.pk)],
            )

    def test_guardian_requesting_for_another_child_gets_404(self) -> None:
        template = self.requestable()

        for student_id in (self.another_student().pk, uuid.uuid4()):
            response = self.portal.post(
                "/api/v1/my-certificates",
                {"student_id": str(student_id), "template_id": str(template.pk)},
                format="json",
            )
            self.assertEqual(response.status_code, 404, response.json())
        self.assertEqual(self.document_count(), 0)

    def test_guardian_without_portal_access_gets_404(self) -> None:
        user = self.guardian_of(self.student, has_portal_access=False)
        client = self.bearer_client(user)
        template = self.requestable()
        mine = self.document(template, requested_in_portal=True, created_by=user.pk)

        for response in (
            self.ask(template, client=client),
            client.get(OPTIONS, {"student": self.student.pk}),
            client.get(f"/api/v1/my-certificates/{mine.pk}"),
            self.drop(mine.pk, client=client),
        ):
            self.assertEqual(response.status_code, 404, response.json())
        self.assertEqual(self.stored(mine.pk).status, DocumentStatus.DRAFT)

    def test_non_requestable_template_is_refused(self) -> None:
        for name, template in (
            ("not offered", self.template()),
            ("deactivated", self.requestable(status=TemplateStatus.DEACTIVATED)),
            ("no subject", self.requestable(field("tenant.name"), subject_type=SubjectType.OTHER)),
        ):
            with self.subTest(name):
                self.assert_refused(self.ask(template), "template_id")
        self.assertEqual(self.document_count(), 0)

    def test_requester_cannot_fill_office_only_field(self) -> None:
        template = self.requestable(
            field("manual.conduct", required=False), fillable("manual.address")
        )

        for key in ("manual.conduct", "manual.unknown", "student.full_name"):
            with self.subTest(key):
                response = self.ask(template, manual={"manual.address": "Lahore", key: "Good"})

                self.assert_refused(response, "manual")
                self.assertIn(NOT_YOURS_TO_FILL, str(response.json()))
        self.assertEqual(self.document_count(), 0)

    def test_a_blank_the_requester_can_fill_is_refused(self) -> None:
        template = self.requestable(
            fillable("manual.address"), field("document.purpose"), field("manual.conduct")
        )

        self.assert_refused(self.ask(template), "manual.address", "purpose")

    def test_a_purpose_that_is_too_long_is_named_like_a_missing_one(self) -> None:
        response = self.ask(self.requestable(), purpose="x" * (MAX_PURPOSE_LENGTH + 1))

        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.field_errors(response), {"purpose"})

    def test_a_blank_only_the_office_can_fill_reaches_the_office(self) -> None:
        template = self.requestable(fillable("manual.address"), field("manual.conduct"))

        response = self.ask(template, manual={"manual.address": "Lahore"})

        self.assertEqual(response.status_code, 201, response.json())
        self.assertNotIn("conduct", str(response.json()))
        document = self.stored(response.json()["data"]["id"])
        self.assertEqual(document.merge_data, {"manual.address": "Lahore", "manual.conduct": ""})
        self.allow(*PREPARER_KEYS)
        seen = self.client.get(f"/api/v1/generated-documents/{document.pk}").json()["data"]
        self.assertEqual(seen["missing_fields"], ["manual.conduct"])
        # Any office save still demands the value.
        self.assert_refused(self.edit(document, {"purpose": "Bank"}), "manual.conduct")
        filled = self.edit(document, {"manual": {"manual.conduct": "Good"}})
        self.assertEqual(filled.status_code, 200, filled.json())
        self.assertEqual(filled.json()["data"]["missing_fields"], [])

    def test_a_staff_draft_still_needs_every_required_field(self) -> None:
        self.allow(*PREPARER_KEYS)

        response = self.create(self.requestable(field("manual.conduct")))

        self.assert_refused(response, "manual.conduct")

    def test_an_overlong_purpose_is_refused(self) -> None:
        response = self.ask(self.requestable(), purpose="x" * 301)

        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.field_errors(response), {"purpose"})


class OneOpenRequestTests(PortalAPITestCase):
    def test_second_open_request_is_refused(self) -> None:
        for status in (
            DocumentStatus.DRAFT,
            DocumentStatus.PENDING_APPROVAL,
            DocumentStatus.APPROVED,
        ):
            with self.subTest(status):
                template = self.requestable()
                self.document(template, requested_in_portal=True, status=status)

                response = self.ask(template)

                self.assert_refused(response, "template_id")
                self.assertIn(ALREADY_REQUESTED, str(response.json()))

    def test_a_closed_request_or_a_staff_draft_leaves_room_for_a_new_one(self) -> None:
        for values in (
            {"requested_in_portal": True, "status": DocumentStatus.CANCELLED},
            {"requested_in_portal": True, "status": DocumentStatus.REJECTED},
            {"requested_in_portal": True, "status": DocumentStatus.ISSUED},
            {"requested_in_portal": False},
        ):
            with self.subTest(values):
                template = self.requestable()
                self.document(template, **values)

                self.assertEqual(self.ask(template).status_code, 201)

    def test_another_child_or_another_certificate_has_its_own_request(self) -> None:
        template = self.requestable()
        sibling = self.another_student()
        client = self.bearer_client(self.guardian_of(self.student, sibling))

        self.assertEqual(self.ask(template, client=client).status_code, 201)
        self.assertEqual(self.ask(template, client=client, student=sibling).status_code, 201)
        self.assertEqual(self.ask(self.requestable(), client=client).status_code, 201)

    def test_a_new_version_of_a_requested_certificate_is_refused_too(self) -> None:
        first = self.requestable(code="bonafide", version=1, status=TemplateStatus.SUPERSEDED)
        self.document(first, requested_in_portal=True)
        second = self.requestable(code="bonafide", version=2)

        response = self.ask(second)

        self.assert_refused(response, "template_id")
        self.assertIn(ALREADY_REQUESTED, str(response.json()))
        self.assertEqual(self.document_count(), 1)


class OnePerSessionTests(PortalAPITestCase):
    def test_the_family_is_sent_to_the_office_instead_of_told_to_issue_a_duplicate(self) -> None:
        template = self.requestable(one_per_session=True)
        document = self.document(template, status=DocumentStatus.ISSUED)
        with tenant_context(self.tenant.id):
            IssuedCertificateFactory(
                tenant=self.tenant,
                generated_document=document,
                student=self.student,
                academic_session=self.session,
                certificate_type=template.category,
                template_code=template.code,
                one_per_session=True,
            )

        response = self.ask(template)

        self.assert_refused(response, "student_id")
        self.assertIn(ALREADY_ISSUED, str(response.json()))
        self.assertNotIn(rules.ALREADY_ISSUED, str(response.json()))


class CancelTests(PortalAPITestCase):
    def test_a_requester_cancels_their_own_draft(self) -> None:
        template = self.requestable()
        document_id = self.ask(template, purpose="Visa").json()["data"]["id"]

        response = self.drop(document_id)

        self.assertEqual(response.status_code, 200, response.json())
        self.assertEqual(response.json()["data"]["purpose"], "Visa")
        self.assertEqual(response.json()["data"]["status"], DocumentStatus.CANCELLED)
        self.assertEqual(self.stored(document_id).status, DocumentStatus.CANCELLED)

    def test_only_a_draft_can_be_cancelled(self) -> None:
        for status in set(DocumentStatus) - {DocumentStatus.DRAFT}:
            with self.subTest(status):
                document = self.document(
                    requested_in_portal=True, created_by=self.guardian_user.pk, status=status
                )

                response = self.drop(document.pk)

                self.assert_refused(response, "status")
                self.assertIn(NOT_CANCELLABLE, str(response.json()))
                self.assertEqual(self.stored(document.pk).status, status)

    def test_a_document_that_is_not_ones_own_request_is_a_404(self) -> None:
        other_parent = self.guardian_of(self.student)

        for document in (
            self.document(),
            self.document(requested_in_portal=True, created_by=other_parent.pk),
        ):
            self.assertEqual(self.drop(document.pk).status_code, 404)
            self.assertEqual(self.stored(document.pk).status, DocumentStatus.DRAFT)
