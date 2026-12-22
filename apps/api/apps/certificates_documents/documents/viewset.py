"""`/generated-documents`: preparing a document, checking how it prints, and cancelling it."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.parsers import JSONParser

from apps.certificates_documents.documents import services
from apps.certificates_documents.documents.audit import (
    cancelled_state,
    document_state,
    edited_state,
)
from apps.certificates_documents.documents.filters import GeneratedDocumentFilterSet
from apps.certificates_documents.documents.serializers import (
    GeneratedDocumentCancelSerializer,
    GeneratedDocumentCreateSerializer,
    GeneratedDocumentListSerializer,
    GeneratedDocumentSerializer,
    GeneratedDocumentUpdateSerializer,
)
from apps.certificates_documents.models import DocumentTemplate, GeneratedDocument
from apps.certificates_documents.rendering.layout import document_html
from apps.certificates_documents.templates.viewset import UPDATE_KEY as TEMPLATE_UPDATE_KEY
from apps.certificates_documents.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.documents.pdf import render_pdf
from core.rbac.permissions import effective_permission_keys

if TYPE_CHECKING:
    from django.db.models import QuerySet
    from rest_framework.request import Request
    from rest_framework.response import Response


class GeneratedDocumentViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Record scope comes from the document's student or staff member (`SubjectScopedModel`)."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    queryset = GeneratedDocument.objects
    serializer_class = GeneratedDocumentSerializer
    parser_classes = [JSONParser]
    filterset_class = GeneratedDocumentFilterSet
    search_fields = [
        "student__first_name",
        "student__last_name",
        "student__admission_number",
        "staff__first_name",
        "staff__last_name",
        "staff__employee_number",
    ]
    pagination_class = PageNumberPagination
    ordering = ["-created_at", "id"]
    ordering_fields = ["status", "created_at", "updated_at"]
    required_permission = services.VIEW_KEY
    required_permission_map = {
        "create": services.GENERATE_KEY,
        "partial_update": services.GENERATE_KEY,
        "cancel": services.GENERATE_KEY,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self) -> QuerySet[GeneratedDocument]:
        return (
            super().get_queryset().select_related("document_template__tenant", "student", "staff")
        )

    def get_serializer_class(self):
        return GeneratedDocumentListSerializer if self.action == "list" else self.serializer_class

    def _state(self, document: GeneratedDocument) -> dict:
        return GeneratedDocumentSerializer(document).data

    @extend_schema(
        summary="Prepare a document from the live record",
        request=GeneratedDocumentCreateSerializer,
        responses={201: GeneratedDocumentSerializer},
    )
    def create(self, request: Request, *args, **kwargs) -> Response:
        body = GeneratedDocumentCreateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        values = body.validated_data
        template = get_object_or_404(
            DocumentTemplate.objects.alive().select_related("tenant"),
            pk=values["document_template_id"],
        )
        subject = services.find_subject(
            template,
            student_id=values.get("student_id"),
            staff_id=values.get("staff_id"),
            user=request.user,
        )
        with transaction.atomic():
            document = services.create_draft(
                template=template,
                subject=subject,
                manual=values.get("manual", {}),
                purpose=values.get("purpose", ""),
                actor_id=request.user.pk,
            )
            # A document its preparer could not open again (a class teacher's letter to a colleague)
            # is refused as out of scope, and the transaction undoes it.
            document = get_object_or_404(self.get_queryset(), pk=document.pk)
            record_audit(request, "create", document, after=document_state(document))
        return ActionResponse.ok(self._state(document), status=status.HTTP_201_CREATED)

    @extend_schema(
        summary="Edit a draft and read its record again",
        request=GeneratedDocumentUpdateSerializer,
        responses={200: GeneratedDocumentSerializer},
    )
    def partial_update(self, request: Request, *args, **kwargs) -> Response:
        document = self.get_object()
        body = GeneratedDocumentUpdateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        with transaction.atomic():
            before, updated = services.update_draft(
                document, actor_id=request.user.pk, **body.validated_data
            )
            record_audit(
                request,
                "update",
                updated,
                before=document_state(before),
                after=edited_state(before, updated),
            )
        return ActionResponse.ok(self._state(updated))

    @extend_schema(
        summary="Render a document as a PDF marked as a draft",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY},
    )
    def preview(self, request: Request, pk: str | None = None) -> HttpResponse:
        """Whatever its status, this copy is marked as a draft and carries no serial number."""
        document = self.get_object()
        template = document.document_template
        html = document_html(
            template=template,
            merge_data=document.merge_data,
            mode="draft",
            issue=None,
            # The same rule as a template's preview: an image can be copied out of a PDF.
            show_signatures=TEMPLATE_UPDATE_KEY in effective_permission_keys(request.user),
        )
        response = HttpResponse(render_pdf(html), content_type="application/pdf")
        response["Content-Disposition"] = f'inline; filename="{template.code}-draft.pdf"'
        return response

    @extend_schema(
        summary="Cancel a document that is not issued yet",
        request=GeneratedDocumentCancelSerializer,
        responses={200: GeneratedDocumentSerializer},
    )
    def cancel(self, request: Request, pk: str | None = None) -> Response:
        document = self.get_object()
        body = GeneratedDocumentCancelSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        with transaction.atomic():
            before, cancelled = services.cancel(
                document, actor_id=request.user.pk, reason=body.validated_data["reason"]
            )
            record_audit(
                request,
                "cancel",
                cancelled,
                before=document_state(before),
                after=cancelled_state(cancelled),
            )
        return ActionResponse.ok(self._state(cancelled), message="Document cancelled.")
