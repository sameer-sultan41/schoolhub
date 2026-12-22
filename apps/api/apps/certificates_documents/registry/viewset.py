"""`/issued-certificates`: the permanent register. A row is made by issuing a document.

Its PDF is rendered by a task (`registry.pdfs`): `:render` tries again, `:download` links to it.
`:issue-duplicate` makes another copy, and `:revoke` ends a certificate and its copies.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, viewsets
from rest_framework.exceptions import NotFound
from rest_framework.parsers import JSONParser

from apps.certificates_documents.documents.audit import duplicated_state, revoked_state
from apps.certificates_documents.documents.services import VIEW_KEY
from apps.certificates_documents.models import CertificateStatus, IssuedCertificate
from apps.certificates_documents.registry import pdfs, services
from apps.certificates_documents.registry.filters import IssuedCertificateFilterSet
from apps.certificates_documents.registry.serializers import (
    CertificateDownloadSerializer,
    CertificateRenderAcceptedSerializer,
    CertificateRevokeSerializer,
    IssuedCertificateSerializer,
)
from apps.certificates_documents.registry.services import ISSUE_KEY, REVOKE_KEY
from apps.certificates_documents.views import FEATURE, IDEMPOTENCY_KEY, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.files.services import get_download_url, servable_file
from core.idempotency.services import replay_or_execute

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
    required_permission_map = {
        "render": ISSUE_KEY,
        "issue_duplicate": ISSUE_KEY,
        "revoke": REVOKE_KEY,
    }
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

    @extend_schema(
        summary="Issue a duplicate of a certificate",
        request=None,
        parameters=[IDEMPOTENCY_KEY],
        responses={202: CertificateRenderAcceptedSerializer},
    )
    def issue_duplicate(self, request: Request, pk: str | None = None) -> Response:
        original = self.get_object()

        def execute() -> Response:
            duplicate = services.issue_duplicate(original, actor_id=request.user.pk)
            record_audit(
                request,
                "issue_duplicate",
                duplicate.generated_document,
                after=duplicated_state(duplicate),
            )
            job = pdfs.queue_render(duplicate, actor_id=request.user.pk)
            return ActionResponse.accepted(
                str(job.pk),
                message="Duplicate issued. Its PDF is being made.",
                data={"certificate": IssuedCertificateSerializer(duplicate).data},
            )

        # Locked before the key is looked up, so a second request with it finds the first's answer.
        with transaction.atomic():
            pdfs.lock_certificate(original.pk)
            return replay_or_execute(
                tenant_id=original.tenant_id,
                key=request.headers.get("Idempotency-Key"),
                endpoint="issued-certificates.issue-duplicate",
                request_data={"certificate_id": original.pk},
                execute=execute,
            )

    @extend_schema(
        summary="Revoke a certificate and its duplicates",
        request=CertificateRevokeSerializer,
        parameters=[IDEMPOTENCY_KEY],
        responses={200: IssuedCertificateSerializer},
    )
    def revoke(self, request: Request, pk: str | None = None) -> Response:
        certificate = self.get_object()
        body = CertificateRevokeSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        reason = body.validated_data["reason"]

        def execute() -> Response:
            revoked = services.revoke(certificate, actor_id=request.user.pk, reason=reason)
            record_audit(
                request,
                "revoke",
                revoked.certificate,
                before={"status": CertificateStatus.ISSUED},
                after=revoked_state(revoked.certificate, revoked.duplicate_ids),
            )
            return ActionResponse.ok(
                IssuedCertificateSerializer(revoked.certificate).data,
                message="Certificate revoked.",
            )

        # Locked before the key is looked up, so a second request with it finds the first's answer.
        with transaction.atomic():
            pdfs.lock_certificate(certificate.pk)
            return replay_or_execute(
                tenant_id=certificate.tenant_id,
                key=request.headers.get("Idempotency-Key"),
                endpoint="issued-certificates.revoke",
                request_data={"certificate_id": certificate.pk, "reason": reason},
                execute=execute,
            )
