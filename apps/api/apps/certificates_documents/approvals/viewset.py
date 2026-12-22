"""`/certificate-approvals`: the documents waiting for the caller's decision.

An approver often holds no `certificates.document.view`, so this queue is where they read what they
are asked to approve. It shows only documents whose current step they can decide.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets

from apps.certificates_documents.approvals.eligibility import (
    APPROVE_KEY,
    alive_approvals,
    decidable_documents,
)
from apps.certificates_documents.approvals.serializers import CertificateApprovalQueueSerializer
from apps.certificates_documents.documents.filters import GeneratedDocumentFilterSet
from apps.certificates_documents.documents.serializers import GeneratedDocumentSerializer
from apps.certificates_documents.documents.viewset import (
    GeneratedDocumentViewSet,
    draft_pdf_response,
)
from apps.certificates_documents.models import GeneratedDocument
from apps.certificates_documents.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantScopedViewSetMixin

if TYPE_CHECKING:
    from django.db.models import QuerySet
    from django.http import HttpResponse
    from rest_framework.request import Request


class CertificateApprovalViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Rows come from the step rule and not the record scope: a manager's staff may be anywhere."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = APPROVE_KEY
    queryset = GeneratedDocument.objects
    serializer_class = GeneratedDocumentSerializer
    filterset_class = GeneratedDocumentFilterSet
    search_fields = GeneratedDocumentViewSet.search_fields
    pagination_class = PageNumberPagination
    # Oldest first: the one that has waited longest.
    ordering = ["created_at", "id"]
    ordering_fields = ["created_at", "updated_at"]
    http_method_names = ["get", "head", "options"]

    def get_queryset(self) -> QuerySet[GeneratedDocument]:
        documents = GeneratedDocument.objects.alive()
        return (
            decidable_documents(documents, self.request.user.pk)
            .select_related("document_template__tenant", "student", "staff")
            .prefetch_related(alive_approvals())
        )

    def get_serializer_class(self):
        if self.action == "list":
            return CertificateApprovalQueueSerializer
        return self.serializer_class

    @extend_schema(
        summary="Render a document waiting for the caller as a PDF marked as a draft",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY},
    )
    def preview(self, request: Request, pk: str | None = None) -> HttpResponse:
        return draft_pdf_response(self.get_object(), request.user)
