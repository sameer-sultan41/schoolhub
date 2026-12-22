"""`/issued-certificates`: the permanent register. A row is made by issuing a document.

Its PDF is rendered by a task (`registry.pdfs`): `:render` tries again, `:download` links to it.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, viewsets
from rest_framework.exceptions import NotFound
from rest_framework.parsers import JSONParser

from apps.certificates_documents.documents.services import VIEW_KEY
from apps.certificates_documents.models import IssuedCertificate
from apps.certificates_documents.registry import pdfs
from apps.certificates_documents.registry.filters import IssuedCertificateFilterSet
from apps.certificates_documents.registry.serializers import (
    CertificateDownloadSerializer,
    CertificateRenderAcceptedSerializer,
    IssuedCertificateSerializer,
)
from apps.certificates_documents.registry.services import ISSUE_KEY
from apps.certificates_documents.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.files.services import get_download_url, servable_file

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.response import Response


class IssuedCertificateViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Record scope comes from the holder, a student or staff member (`SubjectScopedModel`)."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    queryset = IssuedCertificate.objects
    serializer_class = IssuedCertificateSerializer
    parser_classes = [JSONParser]
    filterset_class = IssuedCertificateFilterSet
    search_fields = [
        "serial_number",
        "holder_name",
        "student__admission_number",
        "staff__employee_number",
    ]
    pagination_class = PageNumberPagination
    ordering = ["-issued_at", "id"]
    ordering_fields = ["issued_at", "serial_number", "status"]
    required_permission = VIEW_KEY
    required_permission_map = {"render": ISSUE_KEY}
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("generated_document__file", "academic_session")

    @extend_schema(
        summary="Render the PDF of a certificate that has none",
        request=None,
        responses={202: CertificateRenderAcceptedSerializer},
    )
    def render(self, request: Request, pk: str | None = None) -> Response:
        certificate = self.get_object()
        with transaction.atomic():
            job = pdfs.retry_render(certificate, actor_id=request.user.pk)
            record_audit(request, "render", certificate, after={"job_id": str(job.pk)})
        return ActionResponse.accepted(
            str(job.pk),
            message="The PDF is being made.",
            data={"certificate": IssuedCertificateSerializer(certificate).data},
        )

    @extend_schema(
        summary="A signed link to a certificate's PDF",
        request=None,
        responses={
            200: CertificateDownloadSerializer,
            404: OpenApiResponse(description="The PDF is not made yet."),
        },
    )
    def download(self, request: Request, pk: str | None = None) -> Response:
        """A revoked certificate stays downloadable: the office keeps the record."""
        file = servable_file(self.get_object().generated_document.file)
        if file is None:
            raise NotFound("This certificate has no PDF yet.")
        return ActionResponse.ok({"download_url": get_download_url(file)})
