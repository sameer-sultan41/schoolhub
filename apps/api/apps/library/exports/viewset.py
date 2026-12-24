"""`/library-exports/{job_id}:download`: the file of a finished export or label job."""

from __future__ import annotations

from uuid import UUID

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import viewsets
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response

from apps.library.exports.jobs import DOWNLOAD_KEYS
from apps.library.views import (
    CATALOGUE_EXPORT,
    FEATURE,
    FINE_REPORT_EXPORT,
    REPORT_EXPORT,
    STAFF_PERMISSIONS,
)
from core.api.exceptions import Conflict
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.files.models import File
from core.files.serializers import AttachmentDownloadSerializer
from core.files.services import get_download_url, servable_file
from core.jobs.models import BackgroundJob, JobStatus
from core.rbac.permissions import AnyOf, effective_permission_keys


class LibraryExportViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """Only the requester's own jobs: a file holds what their campuses let them read."""

    permission_classes = STAFF_PERMISSIONS
    queryset = BackgroundJob.objects
    serializer_class = AttachmentDownloadSerializer
    scope_campus_field = None  # a job belongs to a person, not a campus
    scope_own_field = "created_by"
    required_feature = FEATURE
    # `get_queryset` leaves only the jobs of the keys the caller holds.
    required_permission = AnyOf(CATALOGUE_EXPORT, REPORT_EXPORT, FINE_REPORT_EXPORT)
    http_method_names = ["post", "options"]

    def get_queryset(self):
        held = effective_permission_keys(self.request.user)
        job_types = [job_type for job_type, key in DOWNLOAD_KEYS.items() if key in held]
        own = super().get_queryset().filter(created_by=self.request.user.pk)
        return own.filter(job_type__in=job_types)

    @extend_schema(
        summary="A signed link to your finished catalogue export, report export or label sheet",
        request=None,
        responses={
            200: AttachmentDownloadSerializer,
            409: OpenApiResponse(description="conflict: the job has not succeeded."),
        },
    )
    def download(self, request: Request, pk: UUID | None = None) -> Response:
        job = self.get_object()
        if job.status != JobStatus.SUCCEEDED:
            raise Conflict("This file is not ready, so there is nothing to download.")
        file = servable_file(File.objects.alive().filter(pk=job.result["result_file_id"]).first())
        if file is None:
            raise NotFound("This file is no longer available.")
        record_audit(request, "export_download", job, after={"file_id": str(file.pk)})
        response = ActionResponse.ok({"download_url": get_download_url(file)})
        # The link works for whoever holds it.
        response["Cache-Control"] = "no-store"
        return response
