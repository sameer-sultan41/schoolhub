"""What a guardian or student sees, and who may use the portal routes."""

from __future__ import annotations

import datetime
import uuid

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.certificates_documents.documents.tests.base import (
    DOCUMENTS,
    PREPARER_KEYS,
    field,
)
from apps.certificates_documents.models import DocumentStatus, TemplateStatus
from apps.certificates_documents.my_certificates.tests.base import (
    MY_CERTIFICATES,
    OPTIONS,
    PortalAPITestCase,
    fillable,
)
from apps.certificates_documents.tests.factories import (
    IssuedCertificateFactory,
    disable_feature,
    grant,
)
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

REQUEST = "certificates.certificate.request"


class VisibilityTests(PortalAPITestCase):
    def test_guardian_cannot_see_staff_draft(self) -> None:
        draft = self.document(created_by=self.user.pk)

        self.assertEqual(self.listed(), set())
        self.assertEqual(self.portal.get(f"{MY_CERTIFICATES}/{draft.pk}").status_code, 404)

    def test_another_guardians_request_is_hidden_until_it_is_issued(self) -> None:
        other_parent = self.guardian_of(self.student)
        for status in DocumentStatus:
            with self.subTest(status):
                document = self.document(
                    requested_in_portal=True, created_by=other_parent.pk, status=status
                )
                issued = status == DocumentStatus.ISSUED

                self.assertEqual(str(document.pk) in self.listed(), issued)
                self.assertEqual(
                    self.portal.get(f"{MY_CERTIFICATES}/{document.pk}").status_code,
                    200 if issued else 404,
                )

    def test_an_issued_certificate_of_another_child_is_hidden(self) -> None:
        theirs = self.document(student=self.another_student(), status=DocumentStatus.ISSUED)

        self.assertEqual(self.listed(), set())
        self.assertEqual(self.portal.get(f"{MY_CERTIFICATES}/{theirs.pk}").status_code, 404)

    def test_a_wider_scope_does_not_show_other_children(self) -> None:
        grant(self.guardian_user, REQUEST, scope=RecordScope.ALL)
        self.document(student=self.another_student(), status=DocumentStatus.ISSUED)

        self.assertEqual(self.listed(), set())

    def test_the_response_leaves_out_what_the_office_knows(self) -> None:
        document = self.document(
            requested_in_portal=True,
            created_by=self.guardian_user.pk,
            status=DocumentStatus.REJECTED,
            rejection_reason="The photo is unclear.",
            merge_data={"student.full_name": "Ayesha Khan"},
            preparer_ids=[self.guardian_user.pk, self.user.pk],
            approved_by=self.user.pk,
        )

        body = self.portal.get(f"{MY_CERTIFICATES}/{document.pk}").json()["data"]

        self.assertEqual(
            set(body),
            {
                "id",
                "template_id",
                "template_name",
                "category",
                "student_id",
                "student_name",
                "purpose",
                "status",
                "rejection_reason",
                "cancel_reason",
                "can_download",
                "is_revoked",
                "issued_on",
                "created_at",
                "updated_at",
            },
        )
        self.assertEqual(body["rejection_reason"], "The photo is unclear.")

    def test_the_family_reads_why_the_office_cancelled_their_request(self) -> None:
        document = self.document(requested_in_portal=True, created_by=self.guardian_user.pk)
        self.allow(*PREPARER_KEYS)
        self.assertEqual(self.cancel(document, reason="Ask in person.").status_code, 200)

        body = self.portal.get(f"{MY_CERTIFICATES}/{document.pk}").json()["data"]

        self.assertEqual(body["cancel_reason"], "Ask in person.")

    def shown(self, document, *, client=None) -> dict:
        """The row as the list gives it, which the detail must match."""
        client = client or self.portal
        rows = client.get(MY_CERTIFICATES).json()["data"]
        row = next(row for row in rows if row["id"] == str(document.pk))
        detail = client.get(f"{MY_CERTIFICATES}/{document.pk}").json()["data"]
        self.assertEqual(detail, row)
        return row

    def test_only_the_requester_reads_the_purpose(self) -> None:
        other_parent = self.guardian_of(self.student)
        asked = self.document(
            requested_in_portal=True,
            created_by=other_parent.pk,
            status=DocumentStatus.ISSUED,
            purpose="Custody hearing",
        )

        self.assertEqual(self.shown(asked)["purpose"], "")
        requester = self.bearer_client(other_parent)
        self.assertEqual(self.shown(asked, client=requester)["purpose"], "Custody hearing")

    def test_the_family_never_reads_the_purpose_of_a_staff_made_certificate(self) -> None:
        for author in (self.user.pk, self.guardian_user.pk):
            with self.subTest(author):
                prepared = self.document(
                    created_by=author, status=DocumentStatus.ISSUED, purpose="Fees unpaid"
                )

                self.assertEqual(self.shown(prepared)["purpose"], "")

    def test_the_issue_date_is_the_schools_day(self) -> None:
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])
        document = self.document(status=DocumentStatus.ISSUED)
        with tenant_context(self.tenant.id):
            IssuedCertificateFactory(
                tenant=self.tenant,
                generated_document=document,
                student=self.student,
                # 2 March in Karachi, still 1 March in UTC.
                issued_at=datetime.datetime(2026, 3, 1, 20, 0, tzinfo=datetime.UTC),
            )
        waiting = self.document(requested_in_portal=True, created_by=self.guardian_user.pk)

        self.assertEqual(self.shown(document)["issued_on"], "2026-03-02")
        self.assertIsNone(self.shown(waiting)["issued_on"])

    def test_list_query_count_is_constant(self) -> None:
        self.document(status=DocumentStatus.ISSUED)
        self.listed()  # fills the permission and feature caches

        with CaptureQueriesContext(connection) as one:
            self.assertEqual(len(self.listed()), 1)
        for _ in range(3):
            self.document(status=DocumentStatus.ISSUED)
        with CaptureQueriesContext(connection) as several:
            self.assertEqual(len(self.listed()), 4)

        self.assertEqual(len(several), len(one))

    def test_the_student_filter_keeps_one_child(self) -> None:
        sibling = self.another_student()
        client = self.bearer_client(self.guardian_of(self.student, sibling))
        first = self.document(status=DocumentStatus.ISSUED)
        self.document(student=sibling, status=DocumentStatus.ISSUED)

        self.assertEqual(self.listed(client=client, student=str(self.student.pk)), {str(first.pk)})


class OptionsTests(PortalAPITestCase):
    def test_only_active_requestable_student_templates_are_offered(self) -> None:
        offered = self.requestable(
            field("student.full_name"),
            field("document.purpose"),
            field("manual.conduct"),
            fillable("manual.address", required=False),
            name="Bonafide",
        )
        self.template()
        self.requestable(status=TemplateStatus.DEACTIVATED)

        response = self.portal.get(OPTIONS, {"student": self.student.pk})

        self.assertEqual(response.status_code, 200, response.json())
        self.assertEqual(
            response.json()["data"],
            [
                {
                    "id": str(offered.pk),
                    "name": "Bonafide",
                    "category": "bonafide",
                    "locale": offered.locale,
                    "fields_to_fill": [
                        {"key": "manual.address", "label": "manual.address", "required": False}
                    ],
                    "purpose_required": True,
                }
            ],
        )

    def test_options_query_count_is_constant(self) -> None:
        def offered() -> int:
            return len(self.portal.get(OPTIONS, {"student": self.student.pk}).json()["data"])

        self.requestable()
        offered()  # fills the permission and feature caches

        with CaptureQueriesContext(connection) as one:
            self.assertEqual(offered(), 1)
        for _ in range(3):
            self.requestable()
        with CaptureQueriesContext(connection) as several:
            self.assertEqual(offered(), 4)

        self.assertEqual(len(several), len(one))

    def test_the_student_must_be_named_and_be_the_callers(self) -> None:
        self.assertEqual(self.portal.get(OPTIONS).status_code, 400)
        self.assertEqual(self.portal.get(OPTIONS, {"student": "x"}).status_code, 400)
        for student_id in (self.another_student().pk, uuid.uuid4()):
            response = self.portal.get(OPTIONS, {"student": student_id})
            self.assertEqual(response.status_code, 404)


class PermissionTests(PortalAPITestCase):
    def every_route(self, client) -> list:
        template = self.requestable()
        document = self.document(
            template, requested_in_portal=True, created_by=self.guardian_user.pk
        )
        return [
            client.get(MY_CERTIFICATES),
            client.get(f"{MY_CERTIFICATES}/{document.pk}"),
            client.get(OPTIONS, {"student": self.student.pk}),
            self.ask(template, client=client),
            self.drop(document.pk, client=client),
            client.get(f"{MY_CERTIFICATES}/{document.pk}:download"),
        ]

    def test_staff_user_without_key_gets_403(self) -> None:
        self.allow(*PREPARER_KEYS)

        for response in self.every_route(self.client):
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.json()["error"]["code"], "permission_denied")

    def test_a_disabled_module_answers_403(self) -> None:
        disable_feature(self.tenant, "module.certificates")

        for response in self.every_route(self.portal):
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_a_guardian_is_refused_by_the_staff_routes(self) -> None:
        grant(
            self.guardian_user,
            *PREPARER_KEYS,
            scope=RecordScope.OWN,
            is_restricted_principal=True,
        )

        self.assertEqual(self.portal.get(DOCUMENTS).status_code, 403)


class StaffFilterTests(PortalAPITestCase):
    def test_staff_filter_portal_requests(self) -> None:
        self.allow(*PREPARER_KEYS)
        asked = self.document(requested_in_portal=True)
        drafted = self.document()

        for value, expected in (("true", asked), ("false", drafted)):
            with self.subTest(value):
                rows = self.client.get(DOCUMENTS, {"requested_in_portal": value}).json()["data"]

                self.assertEqual([row["id"] for row in rows], [str(expected.pk)])
                self.assertEqual(rows[0]["requested_in_portal"], value == "true")
