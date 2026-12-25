"""`/book-copies`. No DELETE: a copy leaves the library through the `withdrawn` status."""

from __future__ import annotations

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from apps.library.copies.filters import BookCopyFilterSet
from apps.library.copies.serializers import BookCopySerializer, CopyLabelsSerializer
from apps.library.exports.jobs import LABELS_JOB
from apps.library.models import BookCopy
from apps.library.scoping import may_reach_campus
from apps.library.tasks import print_labels_task
from apps.library.views import (
    CATALOGUE_CREATE,
    CATALOGUE_EXPORT,
    CATALOGUE_UPDATE,
    CATALOGUE_VIEW,
    FEATURE,
    STAFF_PERMISSIONS,
)
from apps.school_organization.models import Campus
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.jobs.services import create_job, enqueue_job


class BookCopyViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = STAFF_PERMISSIONS
    queryset = BookCopy.objects
    serializer_class = BookCopySerializer
    filterset_class = BookCopyFilterSet
    search_fields = ["accession_no", "barcode", "book_title__title"]
    pagination_class = PageNumberPagination
    ordering_fields = [
        "accession_no",
        "shelf_location",
        "condition",
        "status",
        "purchase_date",
        "created_at",
    ]
    ordering = ["accession_no"]
    scope_campus_field = "campus_id"
    scope_campus_allows_null = True  # a NULL campus is a copy every campus shares
    required_feature = FEATURE
    required_permission = CATALOGUE_VIEW
    required_permission_map = {
        "create": CATALOGUE_CREATE,
        "update": CATALOGUE_UPDATE,
        "partial_update": CATALOGUE_UPDATE,
        "labels": CATALOGUE_EXPORT,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("book_title", "campus")

    def perform_create(self, serializer) -> None:
        self._assert_may_place(serializer.validated_data.get("campus"), CATALOGUE_CREATE)
        super().perform_create(serializer)

    def perform_update(self, serializer) -> None:
        if "campus" in serializer.validated_data:
            self._assert_may_place(serializer.validated_data["campus"], CATALOGUE_UPDATE)
        super().perform_update(serializer)

    def _assert_may_place(self, campus: Campus | None, permission: str) -> None:
        campus_id = None if campus is None else campus.pk
        if not may_reach_campus(self.request.user, permission, campus_id):
            raise ValidationError({"campus_id": ["You cannot put a copy in this campus."]})

    @extend_schema(
        summary="Print labels for the chosen copies as one PDF",
        request=CopyLabelsSerializer,
        responses={202: OpenApiResponse(description="A job resource; poll GET /jobs/{id}.")},
    )
    def labels(self, request: Request) -> Response:
        """`202` + job; its PDF is read at `/library-exports/{job_id}:download`."""
        serializer = CopyLabelsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        copy_ids = list(dict.fromkeys(serializer.validated_data["copy_ids"]))
        readable = self.get_queryset().filter(pk__in=copy_ids)
        if readable.count() != len(copy_ids):
            # Never says which, so an id outside the caller's campuses reads as an unknown one.
            raise ValidationError({"copy_ids": ["Some of these copies were not found."]})
        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=LABELS_JOB,
            payload={"copy_ids": [str(copy_id) for copy_id in copy_ids]},
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=print_labels_task)
        record_audit(request, "print_labels", job, after={"count": len(copy_ids)})
        return ActionResponse.accepted(str(job.pk), message="Labels queued.")
