"""Cross-tenant isolation on every certificates_documents route (ADR-0004).

`/certificate-settings` has no path id: it is one row per school, resolved from the caller's
tenant, so the leak to rule out is reading or writing the *other* school's row, or naming the
other school's role in one's own chain.

`/certificate-merge-fields` and `/document-template-starters` have no entry: both return constants
from the code, with no row of any school in them. Every route added later gets its entry here.
"""

from __future__ import annotations

import datetime
import uuid

from django.utils import timezone
from rest_framework import status

from apps.certificates_documents import ai
from apps.certificates_documents.bulk.services import BULK_GENERATE_JOB
from apps.certificates_documents.models import (
    CertificateApproval,
    CertificateStatus,
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
    IssuedCertificate,
    SubjectType,
    TemplateCategory,
    TemplateStatus,
)
from apps.certificates_documents.reports.services import REPORT_EXPORT_JOB
from apps.certificates_documents.tests.base import CertificatesAPITestCase
from apps.certificates_documents.tests.factories import (
    CampusFactory,
    ClassFactory,
    DocumentTemplateFactory,
    GeneratedDocumentFactory,
    GuardianFactory,
    IssuedCertificateFactory,
    SectionFactory,
    StaffFactory,
    StudentFactory,
    StudentGuardianFactory,
    TenantFactory,
    UserFactory,
    configure_certificates,
    enable_feature,
)
from apps.certificates_documents.uploads import CERTIFICATE_PDF, REPORT_EXPORT
from apps.school_organization.tests.factories import DepartmentFactory
from core.ai.models import AIRequest
from core.ai.providers.fake import fake_provider, ok_result
from core.api.tests.rollback import rollback_as_in_production
from core.audit.models import AuditLog
from core.files.tests.factories import FileFactory
from core.jobs.models import BackgroundJob
from core.rbac.models import Role
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

SETTINGS = "/api/v1/certificate-settings"
TEMPLATES = "/api/v1/document-templates"
DOCUMENTS = "/api/v1/generated-documents"
APPROVALS = "/api/v1/certificate-approvals"
MY_CERTIFICATES = "/api/v1/my-certificates"
CERTIFICATES = "/api/v1/issued-certificates"
REPORTS = "/api/v1/certificate-reports"


class CertificateSettingsCrossTenantTests(CertificatesAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.certificates")
        self.other_role = Role.objects.create(tenant=self.other, slug="other-role", name="Other")
        configure_certificates(
            self.other,
            default_approval_chain=[{"kind": "role", "role_id": str(self.other_role.pk)}],
            tc_requires_clear_dues=False,
        )

    def other_certificates(self) -> dict:
        with tenant_context(self.other.id):
            return dict(TenantSettings.objects.get(tenant=self.other).certificates)

    def test_read_returns_the_callers_own_settings(self) -> None:
        data = self.client.get(SETTINGS).json()["data"]

        self.assertEqual(
            data, {"default_approval_chain": [{"kind": "any"}], "tc_requires_clear_dues": True}
        )

    def test_write_leaves_the_other_schools_row_alone(self) -> None:
        before = self.other_certificates()

        response = self.client.patch(
            SETTINGS, {"default_approval_chain": [{"kind": "any"}]}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.other_certificates(), before)

    def test_another_schools_role_is_refused_as_if_it_did_not_exist(self) -> None:
        response = self.client.patch(
            SETTINGS,
            {"default_approval_chain": [{"kind": "role", "role_id": str(self.other_role.pk)}]},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(response.json()["error"]["code"], "validation_error")
        self.assertIn("this role does not exist", str(response.json()["error"]["details"]))


class DocumentTemplateCrossTenantTests(CertificatesAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.certificates")
        self.other_role = Role.objects.create(tenant=self.other, slug="other-role", name="Other")
        with tenant_context(self.other.id):
            # A draft, so that only the tenant can be the reason a write is refused.
            self.other_template = DocumentTemplateFactory(
                tenant=self.other, code="bonafide", status=TemplateStatus.DRAFT
            )

    def payload(self, **changes) -> dict:
        return {
            "name": "Mine",
            "code": "bonafide",
            "category": "bonafide",
            "subject_type": "student",
            "body_html": "<p>Hello</p>",
            **changes,
        }

    def other_rows(self) -> list[dict]:
        with tenant_context(self.other.id):
            return list(DocumentTemplate.objects.values())

    def test_every_detail_route_answers_404(self) -> None:
        before = self.other_rows()
        detail = f"{TEMPLATES}/{self.other_template.pk}"

        for method, path, body in (
            ("get", detail, {}),
            ("patch", detail, {"data": {"name": "Taken"}, "format": "json"}),
            ("delete", detail, {}),
            ("post", f"{detail}:activate", {}),
            ("post", f"{detail}:new-version", {}),
            ("post", f"{detail}:preview", {}),
        ):
            with self.subTest(method=method, path=path):
                response = getattr(self.client, method)(path, **body)

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.other_rows(), before)

    def test_the_list_and_its_search_leave_out_the_other_school(self) -> None:
        for query in ({}, {"search": self.other_template.name}, {"code": "bonafide"}):
            with self.subTest(query=query):
                self.assertEqual(self.client.get(TEMPLATES, query).json()["data"], [])

    def test_create_and_activate_ignore_the_other_schools_versions(self) -> None:
        before = self.other_rows()

        created = self.client.post(TEMPLATES, self.payload(), format="json")
        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())
        self.assertEqual(created.json()["data"]["version"], 1)
        activated = self.client.post(f"{TEMPLATES}/{created.json()['data']['id']}:activate")

        self.assertEqual(activated.status_code, status.HTTP_200_OK, activated.json())
        self.assertEqual(self.other_rows(), before)

    def test_an_ai_draft_uses_only_the_callers_school(self) -> None:
        rollback_as_in_production(self)
        fake_provider.reset()
        self.addCleanup(fake_provider.reset)
        enable_feature(self.other, ai.FEATURE_KEY)
        before = self.other_rows()
        body = {
            "category": "bonafide",
            "subject_type": "student",
            "instructions": "Formal and short.",
        }

        # The other school's flag does not switch the feature on here.
        refused = self.client.post(f"{TEMPLATES}:draft-with-ai", body, format="json")
        self.assertEqual(refused.status_code, status.HTTP_403_FORBIDDEN, refused.json())
        self.assertEqual(fake_provider.calls, [])

        enable_feature(self.tenant, ai.FEATURE_KEY)
        fake_provider.script(ok_result("<p>{{student.full_name}}</p>"))
        drafted = self.client.post(f"{TEMPLATES}:draft-with-ai", body, format="json")

        self.assertEqual(drafted.status_code, status.HTTP_200_OK, drafted.json())
        (call,) = fake_provider.calls
        for value in (self.other.name, self.other_template.name):
            self.assertNotIn(value, call.system + call.user)
        self.assertEqual(self.other_rows(), before)
        with tenant_context(self.other.id):
            self.assertFalse(AIRequest.objects.exists())
        # `audit_logs` has no tenant scope of its own, so this reads every school's rows.
        audits = AuditLog.objects.filter(action="draft-with-ai")
        self.assertEqual([entry.tenant_id for entry in audits], [self.tenant.id])

    def test_another_schools_signature_is_refused_as_if_it_did_not_exist(self) -> None:
        with tenant_context(self.other.id):
            # Uploaded by this caller's id, so the uploader check cannot be what refuses it.
            signature = FileFactory(
                tenant=self.other, purpose="certificates.signature", created_by=self.user.pk
            )

        def refusal(file_id) -> tuple[int, list]:
            signatory = {
                "title": "Principal",
                "name_source": "fixed",
                "name": "Omar Shah",
                "signature_file_id": str(file_id),
            }
            response = self.client.post(
                TEMPLATES, self.payload(signatory_config=[signatory]), format="json"
            )
            return response.status_code, response.json()["error"].get("details")

        theirs = refusal(signature.pk)

        self.assertEqual(theirs[0], status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(theirs, refusal(uuid.uuid4()))

    def test_another_schools_role_is_neither_offered_nor_accepted(self) -> None:
        offered = self.client.get(f"{TEMPLATES}/approver-roles", {"page_size": 100})
        chain = [{"kind": "role", "role_id": str(self.other_role.pk)}]
        response = self.client.post(TEMPLATES, self.payload(approval_chain=chain), format="json")

        self.assertEqual(offered.status_code, status.HTTP_200_OK, offered.json())
        self.assertNotIn(str(self.other_role.pk), [role["id"] for role in offered.json()["data"]])
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertIn("this role does not exist", str(response.json()["error"]["details"]))


class GeneratedDocumentCrossTenantTests(CertificatesAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.allow("students.student.view", "staff.staff.view")
        self.other = TenantFactory()
        enable_feature(self.other, "module.certificates")
        with tenant_context(self.other.id):
            campus = CampusFactory(tenant=self.other)
            self.other_student = StudentFactory(tenant=self.other, campus=campus)
            self.other_staff = StaffFactory(tenant=self.other, campus=campus)
            self.other_template = DocumentTemplateFactory(tenant=self.other)
            # A draft, so that only the tenant can be the reason a write is refused.
            self.other_document = GeneratedDocumentFactory(
                tenant=self.other,
                document_template=self.other_template,
                student=self.other_student,
            )
        with tenant_context(self.tenant.id):
            self.student = StudentFactory(tenant=self.tenant, campus=self.campus)
            self.template = DocumentTemplateFactory(tenant=self.tenant)
            self.staff_template = DocumentTemplateFactory(
                tenant=self.tenant,
                category=TemplateCategory.STAFF_NOC,
                subject_type=SubjectType.STAFF,
                body_html="<p>Hello</p>",
                merge_fields=[],
            )

    def other_rows(self) -> list[dict]:
        with tenant_context(self.other.id):
            return list(GeneratedDocument.objects.values())

    def test_every_detail_route_answers_404(self) -> None:
        before = self.other_rows()
        detail = f"{DOCUMENTS}/{self.other_document.pk}"

        for method, path, body in (
            ("get", detail, {}),
            ("patch", detail, {"data": {"purpose": "Taken"}, "format": "json"}),
            ("get", f"{detail}:preview", {}),
            ("post", f"{detail}:cancel", {}),
            ("post", f"{detail}:submit-for-approval", {}),
            ("get", f"{detail}/eligible-approvers", {}),
            ("post", f"{detail}:issue", {}),
        ):
            with self.subTest(method=method, path=path):
                response = getattr(self.client, method)(path, **body)

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.other_rows(), before)

    def test_the_list_its_search_and_its_filters_leave_out_the_other_school(self) -> None:
        for query in (
            {},
            {"search": self.other_student.first_name},
            {"student_id": self.other_student.pk},
            {"document_template_id": self.other_template.pk},
        ):
            with self.subTest(query=query):
                self.assertEqual(self.client.get(DOCUMENTS, query).json()["data"], [])

    def test_a_draft_cannot_name_another_schools_template_or_person(self) -> None:
        for name, template, person in (
            ("template", self.other_template, {"student_id": self.student.pk}),
            ("student", self.template, {"student_id": self.other_student.pk}),
            ("staff", self.staff_template, {"staff_id": self.other_staff.pk}),
        ):
            with self.subTest(name):
                response = self.client.post(
                    DOCUMENTS, {"document_template_id": template.pk, **person}, format="json"
                )

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND, response.json())
        with tenant_context(self.tenant.id):
            self.assertEqual(GeneratedDocument.objects.count(), 0)

    def test_bulk_submit_and_issue_answer_not_found_for_the_other_schools_id(self) -> None:
        before = self.other_rows()

        for action in ("bulk-submit", "bulk-issue"):
            with self.subTest(action):
                response = self.client.post(
                    f"{DOCUMENTS}:{action}", {"ids": [str(self.other_document.pk)]}, format="json"
                )

                self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
                (row,) = response.json()["data"]["results"]
                self.assertEqual(row["outcome"], "not_found")
        self.assertEqual(self.other_rows(), before)

    def test_bulk_generate_cannot_name_another_schools_template_or_group(self) -> None:
        self.allow("school.section.view", "school.class.view", "school.department.view")
        with tenant_context(self.other.id):
            school_class = ClassFactory(tenant=self.other)
            section = SectionFactory(
                tenant=self.other, school_class=school_class, campus=self.other_student.campus
            )
            department = DepartmentFactory(tenant=self.other)

        for template, selector in (
            (self.other_template, {"student_ids": [str(self.student.pk)]}),
            (self.template, {"section_id": str(section.pk)}),
            (self.template, {"class_id": str(school_class.pk)}),
            (self.staff_template, {"department_id": str(department.pk)}),
        ):
            with self.subTest(selector=selector):
                response = self.client.post(
                    f"{DOCUMENTS}:bulk-generate",
                    {"document_template_id": str(template.pk), **selector},
                    format="json",
                )

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND, response.json())
        with tenant_context(self.tenant.id):
            self.assertFalse(BackgroundJob.objects.filter(job_type=BULK_GENERATE_JOB).exists())

    def test_bulk_generate_reports_the_other_schools_people_as_not_found(self) -> None:
        before = self.other_rows()
        for template, name, person in (
            (self.template, "student_ids", self.other_student),
            (self.staff_template, "staff_ids", self.other_staff),
        ):
            with self.subTest(name), self.captureOnCommitCallbacks(execute=True):
                response = self.client.post(
                    f"{DOCUMENTS}:bulk-generate",
                    {"document_template_id": str(template.pk), name: [str(person.pk)]},
                    format="json",
                )
                self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())

            with tenant_context(self.tenant.id):
                job = BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])
                self.assertEqual(GeneratedDocument.objects.count(), 0)
            (failure,) = job.result["failures"]
            self.assertEqual(
                (failure["subject_id"], failure["code"]), (str(person.pk), "not_found")
            )
        self.assertEqual(self.other_rows(), before)


class CertificateApprovalCrossTenantTests(CertificatesAPITestCase):
    """The other school's document waits on a step this caller could decide in their own."""

    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.colleague = UserFactory(tenant=self.tenant)
        self.allow("certificates.certificate.approve", user=self.colleague)
        self.other_document = self.waiting_document(TenantFactory())

    def waiting_document(self, tenant) -> GeneratedDocument:
        enable_feature(tenant, "module.certificates")
        with tenant_context(tenant.id):
            document = GeneratedDocumentFactory(
                tenant=tenant,
                document_template=DocumentTemplateFactory(tenant=tenant),
                student=StudentFactory(tenant=tenant, campus=CampusFactory(tenant=tenant)),
                status=DocumentStatus.PENDING_APPROVAL,
            )
            CertificateApproval.objects.create(
                tenant=tenant, generated_document=document, level=1, step_kind="any"
            )
        return document

    def other_rows(self) -> list[list[dict]]:
        with tenant_context(self.other_document.tenant_id):
            return [
                list(GeneratedDocument.objects.values()),
                list(CertificateApproval.objects.values()),
            ]

    def bulk_approve(self, *ids) -> list[dict]:
        items = [{"id": str(pk), "level": 1} for pk in ids]
        response = self.client.post(f"{DOCUMENTS}:bulk-approve", {"items": items}, format="json")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return response.json()["data"]["results"]

    def test_every_detail_route_answers_404(self) -> None:
        before = self.other_rows()
        detail = f"{DOCUMENTS}/{self.other_document.pk}"
        waiting = f"{APPROVALS}/{self.other_document.pk}"

        for method, path, body in (
            ("get", waiting, {}),
            ("get", f"{waiting}:preview", {}),
            ("get", f"{detail}/eligible-approvers", {}),
            ("post", f"{detail}:approve", {"level": 1}),
            ("post", f"{detail}:reject", {"level": 1, "reason": "Taken"}),
            (
                "post",
                f"{detail}:reassign",
                {"level": 1, "assignee_user_id": str(self.colleague.pk)},
            ),
        ):
            with self.subTest(method=method, path=path):
                response = getattr(self.client, method)(path, body, format="json")

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.other_rows(), before)

    def test_the_queue_and_a_bulk_approval_leave_out_the_other_school(self) -> None:
        before = self.other_rows()
        own = self.waiting_document(self.tenant)

        listed = self.client.get(APPROVALS).json()["data"]
        results = self.bulk_approve(self.other_document.pk, own.pk)

        self.assertEqual([row["id"] for row in listed], [str(own.pk)])
        self.assertEqual([row["outcome"] for row in results], ["not_found", "approved"])
        self.assertEqual(self.other_rows(), before)


class MyCertificateCrossTenantTests(CertificatesAPITestCase):
    """The caller is a guardian here, and the other school linked a guardian to the same login."""

    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.certificates")
        with tenant_context(self.other.id):
            self.other_student = StudentFactory(
                tenant=self.other, campus=CampusFactory(tenant=self.other)
            )
            self.link(self.other, self.other_student)
            self.other_template = DocumentTemplateFactory(
                tenant=self.other, requestable_in_portal=True
            )
            # The caller's own draft request, so that only the tenant can hide it.
            self.other_document = GeneratedDocumentFactory(
                tenant=self.other,
                document_template=self.other_template,
                student=self.other_student,
                requested_in_portal=True,
                created_by=self.user.pk,
            )
            # Issued with a stored PDF, so that only the tenant can hide its download.
            self.other_issued = GeneratedDocumentFactory(
                tenant=self.other,
                document_template=self.other_template,
                student=self.other_student,
                status=DocumentStatus.ISSUED,
                file=FileFactory(tenant=self.other, purpose=CERTIFICATE_PDF.key),
            )
            IssuedCertificateFactory(
                tenant=self.other,
                generated_document=self.other_issued,
                student=self.other_student,
            )
        with tenant_context(self.tenant.id):
            self.student = StudentFactory(tenant=self.tenant, campus=self.campus)
            self.link(self.tenant, self.student)
            self.template = DocumentTemplateFactory(tenant=self.tenant, requestable_in_portal=True)

    def link(self, tenant, student) -> None:
        guardian = GuardianFactory(tenant=tenant, user_id=self.user.pk)
        StudentGuardianFactory(
            tenant=tenant, student=student, guardian=guardian, has_portal_access=True
        )

    def other_rows(self) -> list[dict]:
        with tenant_context(self.other.id):
            return list(GeneratedDocument.objects.values())

    def test_every_route_naming_the_other_school_answers_404(self) -> None:
        before = self.other_rows()
        detail = f"{MY_CERTIFICATES}/{self.other_document.pk}"

        for name, response in (
            ("read", self.client.get(detail)),
            ("cancel", self.client.post(f"{detail}:cancel")),
            ("download", self.client.get(f"{MY_CERTIFICATES}/{self.other_issued.pk}:download")),
            (
                "options",
                self.client.get(f"{MY_CERTIFICATES}:options", {"student": self.other_student.pk}),
            ),
            ("student", self.ask(self.other_student, self.template)),
            ("template", self.ask(self.student, self.other_template)),
        ):
            with self.subTest(name):
                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.other_rows(), before)

    def test_the_lists_leave_out_the_other_school(self) -> None:
        listed = self.client.get(MY_CERTIFICATES)
        filtered = self.client.get(MY_CERTIFICATES, {"student": self.other_student.pk})
        offered = self.client.get(f"{MY_CERTIFICATES}:options", {"student": self.student.pk})

        self.assertEqual(listed.json()["data"], [])
        self.assertEqual(filtered.json()["data"], [])
        self.assertEqual([row["id"] for row in offered.json()["data"]], [str(self.template.pk)])

    def ask(self, student, template):
        return self.client.post(
            MY_CERTIFICATES,
            {"student_id": str(student.pk), "template_id": str(template.pk)},
            format="json",
        )


class IssuedCertificateCrossTenantTests(CertificatesAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.allow("students.student.view", "staff.staff.view")
        self.other = TenantFactory()
        enable_feature(self.other, "module.certificates")
        with tenant_context(self.other.id):
            student = StudentFactory(tenant=self.other, campus=CampusFactory(tenant=self.other))
            self.other_certificate = IssuedCertificateFactory(
                tenant=self.other,
                generated_document=GeneratedDocumentFactory(
                    tenant=self.other,
                    document_template=DocumentTemplateFactory(tenant=self.other),
                    student=student,
                    status=DocumentStatus.ISSUED,
                ),
                student=student,
            )

    def other_rows(self) -> list[dict]:
        with tenant_context(self.other.id):
            return list(IssuedCertificate.objects.values())

    def test_every_detail_route_answers_404(self) -> None:
        before = self.other_rows()
        detail = f"{CERTIFICATES}/{self.other_certificate.pk}"

        for method, path in (
            ("get", detail),
            ("post", f"{detail}:render"),
            ("post", f"{detail}:revoke"),
            ("post", f"{detail}:issue-duplicate"),
            ("get", f"{detail}:download"),
        ):
            with self.subTest(method=method, path=path):
                response = getattr(self.client, method)(path)

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
                # Not the 404 of a certificate without a PDF.
                self.assertNotIn("PDF", response.json()["error"]["message"])
        self.assertEqual(self.other_rows(), before)

    def test_the_list_its_search_and_its_filters_leave_out_the_other_school(self) -> None:
        for query in (
            {},
            {"search": self.other_certificate.serial_number},
            {"student_id": self.other_certificate.student_id},
        ):
            with self.subTest(query=query):
                self.assertEqual(self.client.get(CERTIFICATES, query).json()["data"], [])


class CertificateReportCrossTenantTests(CertificatesAPITestCase):
    """Each school has one certificate issued today; the other's is revoked too."""

    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.certificates")
        self.certificate_in(self.tenant)
        self.other_serial = self.certificate_in(
            self.other,
            status=CertificateStatus.REVOKED,
            revoked_at=timezone.now(),
            revoked_by=uuid.uuid4(),
            revoke_reason="Another school's reason.",
        ).serial_number
        with tenant_context(self.other.id):
            campus = CampusFactory(tenant=self.other)
            self.other_section = SectionFactory(
                tenant=self.other, school_class=ClassFactory(tenant=self.other), campus=campus
            )
            waiting = GeneratedDocumentFactory(
                tenant=self.other,
                document_template=DocumentTemplateFactory(tenant=self.other),
                student=StudentFactory(tenant=self.other, campus=campus),
                status=DocumentStatus.PENDING_APPROVAL,
            )
            CertificateApproval.objects.create(
                tenant=self.other, generated_document=waiting, level=1, step_kind="any"
            )
        # A week each side, so the two schools' time zones cannot matter.
        today, week = self.tenant.local_date(), datetime.timedelta(days=7)
        dates = {"start_date": str(today - week), "end_date": str(today + week)}
        self.reports = (
            ("issuance", dates, 1),
            ("pending-ageing", {}, 0),
            ("revocations", dates, 0),
            ("template-usage", dates, 1),
        )

    def certificate_in(self, tenant, **values) -> IssuedCertificate:
        with tenant_context(tenant.id):
            student = StudentFactory(tenant=tenant, campus=CampusFactory(tenant=tenant))
            document = GeneratedDocumentFactory(
                tenant=tenant,
                document_template=DocumentTemplateFactory(tenant=tenant),
                student=student,
                status=DocumentStatus.ISSUED,
            )
            return IssuedCertificateFactory(
                tenant=tenant, generated_document=document, student=student, **values
            )

    def test_every_report_leaves_out_the_other_school(self) -> None:
        for report, query, own_rows in self.reports:
            with self.subTest(report=report):
                response = self.client.get(f"{REPORTS}/{report}", query)

                self.assertEqual(response.status_code, status.HTTP_200_OK)
                self.assertEqual(len(response.json()["data"]), own_rows)
                self.assertNotIn(self.other_serial, response.content.decode())

    def test_the_other_schools_section_finds_nothing(self) -> None:
        _, dates, _ = self.reports[0]

        response = self.client.get(
            f"{REPORTS}/issuance", {**dates, "section_id": self.other_section.pk}
        )

        self.assertEqual(response.json()["data"], [])

    def test_every_export_leaves_out_the_other_school(self) -> None:
        for report, body, own_rows in self.reports:
            with self.subTest(report=report):
                with self.captureOnCommitCallbacks(execute=True):
                    response = self.client.post(f"{REPORTS}/{report}:export", body, format="json")

                self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
                with tenant_context(self.tenant.id):
                    job = BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])
                self.assertEqual((job.status, job.result["rows"]), ("succeeded", own_rows))

    def test_the_other_schools_export_answers_404(self) -> None:
        """Even one that names the caller as its requester."""
        for report, _, _ in self.reports:
            with tenant_context(self.other.id):
                file = FileFactory(tenant=self.other, purpose=REPORT_EXPORT.key)
                job = BackgroundJob.objects.create(
                    tenant=self.other,
                    job_type=REPORT_EXPORT_JOB,
                    status="succeeded",
                    payload={"kind": report},
                    result={"result_file_id": str(file.pk)},
                    created_by=self.user.pk,
                )
            with self.subTest(report=report):
                response = self.client.get(f"{REPORTS}/{report}/exports/{job.pk}:download")

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
