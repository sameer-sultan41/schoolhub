"""Shared requests and rows for the `/document-templates` tests."""

from __future__ import annotations

from apps.certificates_documents.models import DocumentTemplate, TemplateStatus
from apps.certificates_documents.tests.base import CertificatesAPITestCase
from apps.certificates_documents.tests.factories import DocumentTemplateFactory
from core.tenancy.context import tenant_context

TEMPLATES = "/api/v1/document-templates"
APPROVER_ROLES = f"{TEMPLATES}/approver-roles"
MERGE_FIELDS = "/api/v1/certificate-merge-fields"
STARTERS = "/api/v1/document-template-starters"

VIEW = "certificates.template.view"
CREATE = "certificates.template.create"
UPDATE = "certificates.template.update"
DELETE = "certificates.template.delete"


class TemplateAPITestCase(CertificatesAPITestCase):
    def payload(self, **changes) -> dict:
        """A valid student template; a staff one changes the category, subject and fields."""
        return {
            "name": "Bonafide",
            "code": "bonafide",
            "category": "bonafide",
            "subject_type": "student",
            "body_html": "<p>{{student.full_name}}</p>",
            "merge_fields": [{"key": "student.full_name"}],
            **changes,
        }

    def staff_payload(self, **changes) -> dict:
        return self.payload(
            **{
                "code": "noc",
                "category": "staff_noc",
                "subject_type": "staff",
                "body_html": "<p>{{staff.full_name}}</p>",
                "merge_fields": [{"key": "staff.full_name"}],
                **changes,
            }
        )

    def create(self, **changes):
        return self.client.post(TEMPLATES, self.payload(**changes), format="json")

    def create_staff(self, **changes):
        return self.client.post(TEMPLATES, self.staff_payload(**changes), format="json")

    def patch(self, template: DocumentTemplate, body: dict):
        return self.client.patch(f"{TEMPLATES}/{template.pk}", body, format="json")

    def action(self, template: DocumentTemplate, name: str):
        return self.client.post(f"{TEMPLATES}/{template.pk}:{name}")

    def template(self, **fields) -> DocumentTemplate:
        """A stored template, a draft unless a status is given."""
        with tenant_context(self.tenant.id):
            return DocumentTemplateFactory(
                tenant=self.tenant, **{"status": TemplateStatus.DRAFT, **fields}
            )

    def stored(self, template_id) -> DocumentTemplate:
        with tenant_context(self.tenant.id):
            return DocumentTemplate.objects.get(pk=template_id)

    def assert_refused(self, response, *fields: str) -> None:
        """A 422 whose errors are on exactly ``fields``."""
        self.assertEqual(response.status_code, 422, response.json())
        self.assertEqual(self.field_errors(response), set(fields))
