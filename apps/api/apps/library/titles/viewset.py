"""`/book-titles`, with its import, export and merge."""

from __future__ import annotations

import base64
from uuid import UUID

from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import viewsets
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response

from apps.library.exports.jobs import CATALOGUE_EXPORT_JOB
from apps.library.models import BookTitle
from apps.library.tasks import export_titles_task, import_titles_task
from apps.library.titles import services
from apps.library.titles.filters import BookTitleFilterSet
from apps.library.titles.serializers import (
    BookTitleExportSerializer,
    BookTitleImportRequestSerializer,
    BookTitleSerializer,
    MergeTitleSerializer,
)
from apps.library.views import (
    CATALOGUE_CREATE,
    CATALOGUE_DELETE,
    CATALOGUE_EXPORT,
    CATALOGUE_IMPORT,
    CATALOGUE_UPDATE,
    CATALOGUE_VIEW,
    FEATURE,
    STAFF_PERMISSIONS,
)
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.exports.scope import SCOPE_PERMISSION, scope_permission_payload
from core.imports.tabular import read_import_file
from core.jobs.services import create_job, enqueue_job
from core.rbac.permissions import route_permission

JOB_RESPONSE = OpenApiResponse(description="A job resource; poll GET /jobs/{id}.")


class BookTitleViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    queryset = BookTitle.objects
    serializer_class = BookTitleSerializer
    filterset_class = BookTitleFilterSet  # its `search` replaces `search_fields`
    pagination_class = PageNumberPagination
    ordering_fields = [
        "title",
        "authors",
        "publication_year",
        "total_copies",
        "available_copies",
        "created_at",
    ]
    ordering = ["title", "id"]
    scope_campus_field = None  # one catalogue for the whole school; its copies have a campus
    required_feature = FEATURE
    required_permission = CATALOGUE_VIEW
    required_permission_map = {
        "create": CATALOGUE_CREATE,
        "update": CATALOGUE_UPDATE,
        "partial_update": CATALOGUE_UPDATE,
        "destroy": CATALOGUE_DELETE,
        "merge": CATALOGUE_UPDATE,
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("cover_file")

    def perform_destroy(self, instance: BookTitle) -> None:
        services.assert_title_has_no_copies(instance)
        super().perform_destroy(instance)

    @extend_schema(request=MergeTitleSerializer, responses={200: BookTitleSerializer})
    def merge(self, request: Request, pk: UUID | None = None) -> Response:
        """Move another title's copies here and delete that title. This title's fields stay."""
        target = self.get_object()
        serializer = MergeTitleSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        source = get_object_or_404(self.get_queryset(), pk=serializer.validated_data["source_id"])
        before = {row.pk: self.get_serializer(row).data for row in (target, source)}
        merged = services.merge_titles(
            target_id=target.pk, source_id=source.pk, actor_id=request.user.pk
        )
        body = self.get_serializer(merged).data
        record_audit(
            request,
            "merge",
            merged,
            before=before[target.pk],
            after={**body, "merged_from_id": str(source.pk)},
        )
        record_audit(
            request,
            "delete",
            source,
            before=before[source.pk],
            after={"merged_into_id": str(merged.pk)},
        )
        return ActionResponse.ok(body, message="Titles merged.")


class BookTitleImportViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """`POST /book-titles:import` -> `202` + job."""

    permission_classes = STAFF_PERMISSIONS
    scope_campus_field = None  # reads no row; the job checks each copy's campus
    required_feature = FEATURE
    required_permission = CATALOGUE_IMPORT
    parser_classes = [MultiPartParser]

    @extend_schema(
        summary="Bulk-import titles and copies from a CSV or .xlsx file",
        request=BookTitleImportRequestSerializer,
        responses={202: JOB_RESPONSE},
    )
    def create(self, request: Request) -> Response:
        serializer = BookTitleImportRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        upload = serializer.validated_data["file"]
        content = read_import_file(upload)
        job = create_job(
            tenant_id=request.tenant.pk,
            job_type="import.library",
            payload={
                "filename": upload.name,
                "content_base64": base64.b64encode(content).decode(),
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=import_titles_task)
        record_audit(request, "import", job, after={"filename": upload.name})
        return ActionResponse.accepted(str(job.pk), message="Import queued.")


class BookTitleExportViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """`POST /book-titles:export` -> `202` + job."""

    permission_classes = STAFF_PERMISSIONS
    scope_campus_field = None  # reads no row; the job narrows copies to the caller's campuses
    required_feature = FEATURE
    required_permission = CATALOGUE_EXPORT
    parser_classes = [JSONParser]

    @extend_schema(
        summary="Export titles and copies as CSV or XLSX",
        request=BookTitleExportSerializer,
        responses={202: JOB_RESPONSE},
    )
    def create(self, request: Request) -> Response:
        serializer = BookTitleExportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        filters = dict(serializer.validated_data)
        fmt = filters.pop("format")
        if "category_id" in filters:
            filters["category_id"] = str(filters["category_id"])
        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=CATALOGUE_EXPORT_JOB,
            payload={
                "filters": filters,
                "format": fmt,
                SCOPE_PERMISSION: scope_permission_payload(route_permission(request, self)),
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=export_titles_task)
        record_audit(request, "export", job, after={"filters": filters, "format": fmt})
        return ActionResponse.accepted(str(job.pk), message="Export queued.")
