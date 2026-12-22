"""`/document-templates`, its lifecycle actions, and the two built-in catalogues.

Configuration, so there is no record scope: every caller with a key sees the school's templates.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.parsers import JSONParser
from rest_framework.views import APIView

from apps.certificates_documents.merge.catalog import MERGE_FIELDS, sample_merge_data
from apps.certificates_documents.models import DocumentTemplate
from apps.certificates_documents.rendering.layout import document_html
from apps.certificates_documents.templates import services
from apps.certificates_documents.templates.filters import DocumentTemplateFilterSet
from apps.certificates_documents.templates.serializers import (
    CertificateApproverRoleSerializer,
    CertificateMergeFieldSerializer,
    DocumentTemplateListSerializer,
    DocumentTemplateSerializer,
    DocumentTemplateUpdateSerializer,
    TemplateStarterSerializer,
)
from apps.certificates_documents.templates.starters import STARTERS
from apps.certificates_documents.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantModelViewSet, TenantScopedViewSetMixin
from core.approvals.chain import assignable_roles
from core.audit.services import record_audit
from core.documents.pdf import render_pdf
from core.rbac.permissions import AnyOf

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.response import Response

VIEW_KEY = "certificates.template.view"
CREATE_KEY = "certificates.template.create"
UPDATE_KEY = "certificates.template.update"
# Every key that writes a chain: a template's, or the school default in `/certificate-settings`.
CHAIN_EDITORS = AnyOf(CREATE_KEY, UPDATE_KEY, "school.settings.update")


class DocumentTemplateViewSet(TenantModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    queryset = DocumentTemplate.objects
    serializer_class = DocumentTemplateSerializer
    parser_classes = [JSONParser]
    filterset_class = DocumentTemplateFilterSet
    search_fields = ["name", "code"]
    pagination_class = PageNumberPagination
    ordering = ["name", "locale", "-version", "id"]
    ordering_fields = ["name", "category", "status", "created_at", "updated_at"]
    scope_campus_field = None
    required_permission = VIEW_KEY
    required_permission_map = {
        "approver_roles": CHAIN_EDITORS,
        "create": CREATE_KEY,
        "partial_update": UPDATE_KEY,
        "destroy": "certificates.template.delete",
        "activate": UPDATE_KEY,
        "new_version": UPDATE_KEY,
        # A POST that writes nothing: it returns what a reader of the template may see anyway.
        "preview": VIEW_KEY,
    }
    # `approver_roles` reads roles, not a template row, so no template read key applies to it.
    scope_read_exempt_actions = frozenset({"approver_roles"})
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        """Configuration has no owner, so record scope does not apply."""
        return self.queryset.alive().select_related("tenant")

    def get_serializer_class(self):
        return DocumentTemplateListSerializer if self.action == "list" else self.serializer_class

    def _state(self, template: DocumentTemplate) -> dict:
        return DocumentTemplateSerializer(template).data

    def perform_create(self, serializer) -> None:
        with transaction.atomic():
            serializer.instance = services.create_template(
                tenant_id=self.request.tenant.pk,
                values=serializer.validated_data,
                actor_id=self.request.user.pk,
            )
            record_audit(self.request, "create", serializer.instance, after=serializer.data)

    @extend_schema(
        summary="Edit a draft template",
        request=DocumentTemplateUpdateSerializer,
        responses={200: DocumentTemplateSerializer},
    )
    def partial_update(self, request: Request, *args, **kwargs) -> Response:
        template = self.get_object()
        before = self._state(template)
        body = DocumentTemplateUpdateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        with transaction.atomic():
            updated = services.update_template(
                template=template, changes=body.validated_data, actor_id=request.user.pk
            )
            state = self._state(updated)
            record_audit(request, "update", updated, before=before, after=state)
        return ActionResponse.ok(state)

    @extend_schema(summary="Deactivate a template", responses={204: None})
    def destroy(self, request: Request, *args, **kwargs) -> Response:
        return super().destroy(request, *args, **kwargs)

    def perform_destroy(self, instance: DocumentTemplate) -> None:
        before = {"status": instance.status}
        with transaction.atomic():
            row = services.deactivate_template(template=instance, actor_id=self.request.user.pk)
            after = {"status": row.status}
            record_audit(self.request, "deactivate", row, before=before, after=after)

    @extend_schema(
        summary="Put a draft template into use",
        request=None,
        responses={200: DocumentTemplateSerializer},
    )
    def activate(self, request: Request, pk: str | None = None) -> Response:
        template = self.get_object()
        with transaction.atomic():
            active, superseded = services.activate_template(
                template=template, actor_id=request.user.pk
            )
            record_audit(
                request,
                "activate",
                active,
                before={"status": template.status},
                after={"status": active.status},
            )
            if superseded is not None:
                record_audit(request, "supersede", superseded, after={"status": superseded.status})
        return ActionResponse.ok(self._state(active), message="Template activated.")

    @extend_schema(
        summary="Copy a template into a new draft version",
        request=None,
        responses={201: DocumentTemplateSerializer},
    )
    def new_version(self, request: Request, pk: str | None = None) -> Response:
        template = self.get_object()
        with transaction.atomic():
            draft = services.new_version(template=template, actor_id=request.user.pk)
            state = self._state(draft)
            record_audit(request, "create", draft, after=state)
        return ActionResponse.ok(state, status=status.HTTP_201_CREATED)

    @extend_schema(
        summary="Render a template as a PDF with sample data",
        request=None,
        responses={(200, "application/pdf"): OpenApiTypes.BINARY},
    )
    def preview(self, request: Request, pk: str | None = None) -> HttpResponse:
        template = self.get_object()
        html = document_html(
            template=template,
            merge_data=sample_merge_data(template.merge_fields, school_name=template.tenant.name),
            mode="sample",
            issue=None,
        )
        response = HttpResponse(render_pdf(html), content_type="application/pdf")
        response["Content-Disposition"] = f'inline; filename="{template.code}-sample.pdf"'
        return response

    @extend_schema(
        summary="The roles a certificate approval chain may name",
        responses={200: CertificateApproverRoleSerializer(many=True)},
        filters=False,
    )
    def approver_roles(self, request: Request) -> Response:
        """Every role the chain validator accepts, by name, paged like every list."""
        page = self.paginate_queryset(assignable_roles().order_by("name", "id"))
        return self.get_paginated_response(CertificateApproverRoleSerializer(page, many=True).data)


class CertificateMergeFieldsView(TenantScopedViewSetMixin, APIView):
    """The record fields a template may print; a manual field is declared by the template."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = VIEW_KEY
    serializer_class = CertificateMergeFieldSerializer

    @extend_schema(
        summary="List the merge fields",
        responses={200: CertificateMergeFieldSerializer(many=True)},
    )
    def get(self, request: Request) -> Response:
        fields = MERGE_FIELDS.values()
        return ActionResponse.ok(CertificateMergeFieldSerializer(fields, many=True).data)


class TemplateStartersView(TenantScopedViewSetMixin, APIView):
    """The built-in templates a school can copy into a draft."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = VIEW_KEY
    serializer_class = TemplateStarterSerializer

    @extend_schema(
        summary="List the starter templates",
        responses={200: TemplateStarterSerializer(many=True)},
    )
    def get(self, request: Request) -> Response:
        return ActionResponse.ok(TemplateStarterSerializer(STARTERS, many=True).data)
