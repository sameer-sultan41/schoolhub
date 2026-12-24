"""Shared setup for the application and application-document tests."""

from __future__ import annotations

from apps.admissions.models import Application, ApplicationDocument, DocumentType
from apps.admissions.tests.base import AdmissionsAPITestCase
from apps.admissions.tests.factories import ApplicationDocumentFactory, FileFactory
from core.audit.models import AuditLog
from core.files.models import File
from core.tenancy.context import tenant_context

APPLICATIONS_URL = "/api/v1/applications"
DOCUMENTS_URL = "/api/v1/application-documents"
DOCUMENT_PURPOSE = "admissions.application-document"


class ApplicationsTestCase(AdmissionsAPITestCase):
    def payload(self, **overrides) -> dict:
        body = {
            "admission_campaign_id": str(self.campaign.pk),
            "applicant_name": "Ali Khan",
            "applicant_dob": "2020-05-01",
            "guardian_name": "Sara Khan",
            "guardian_phone": "+923001112233",
            "guardian_email": "sara@example.com",
            "class_id": str(self.school_class.pk),
        }
        body.update(overrides)
        return body

    def error_fields(self, response) -> set[str]:
        return {d["field"] for d in response.json()["error"]["details"]}

    def reload(self, row):
        with tenant_context(self.tenant.id):
            row.refresh_from_db()
        return row

    def audit_entry(self, **filters) -> AuditLog | None:
        with tenant_context(self.tenant.id):
            return AuditLog.objects.filter(tenant=self.tenant, **filters).first()

    def make_file(self, **overrides) -> File:
        fields = {"tenant": self.tenant, "purpose": DOCUMENT_PURPOSE}
        fields.update(overrides)
        with tenant_context(self.tenant.id):
            return FileFactory(**fields)

    def make_document(
        self, application: Application | None = None, **overrides
    ) -> ApplicationDocument:
        fields = {
            "tenant": self.tenant,
            "application": application or self.application,
            "document_type": DocumentType.BIRTH_CERTIFICATE,
            "file": self.make_file(),
        }
        fields.update(overrides)
        with tenant_context(self.tenant.id):
            return ApplicationDocumentFactory(**fields)

    def set_campaign(self, **fields) -> None:
        with tenant_context(self.tenant.id):
            for name, value in fields.items():
                setattr(self.campaign, name, value)
            self.campaign.save()
