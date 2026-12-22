"""An approved document and a caller who may issue it."""

from __future__ import annotations

import uuid

from apps.certificates_documents.documents.tests.base import (
    DOCUMENTS,
    PREPARER_KEYS,
    DocumentAPITestCase,
)
from apps.certificates_documents.models import (
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
    IssuedCertificate,
)
from apps.certificates_documents.registry.services import ISSUE_KEY
from core.tenancy.context import tenant_context

CERTIFICATES = "/api/v1/issued-certificates"


class IssueAPITestCase(DocumentAPITestCase):
    """`self.user` sees and issues documents for the whole school."""

    def setUp(self) -> None:
        super().setUp()
        self.allow(*PREPARER_KEYS, ISSUE_KEY)

    def approved(self, template: DocumentTemplate | None = None, **values) -> GeneratedDocument:
        values.setdefault("merge_data", {"student.full_name": "Ayesha Khan"})
        return self.document(
            template,
            **{"status": DocumentStatus.APPROVED, "approved_by": uuid.uuid4(), **values},
        )

    def issue(self, document: GeneratedDocument, *, client=None, key: str | None = None, **body):
        headers = {"HTTP_IDEMPOTENCY_KEY": key} if key else {}
        return (client or self.client).post(
            f"{DOCUMENTS}/{document.pk}:issue", body, format="json", **headers
        )

    def issued(self, document: GeneratedDocument) -> IssuedCertificate:
        """Issue ``document`` and return its registry row."""
        response = self.issue(document)
        self.assertEqual(response.status_code, 200, response.json())
        return self.certificate_of(document)

    def certificate_of(self, document: GeneratedDocument) -> IssuedCertificate:
        with tenant_context(self.tenant.id):
            return IssuedCertificate.objects.select_related("generated_document").get(
                generated_document=document
            )

    def certificate_count(self) -> int:
        with tenant_context(self.tenant.id):
            return IssuedCertificate.objects.count()
