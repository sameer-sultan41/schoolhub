"""The base of every `POST /<exports>/{job_id}:download` route (ADR-0021, ADR-0060).

A job's file is module-gated, so the generic `/files` never signs it: the module whose job
wrote it serves it, behind its own flag and key, to the person who asked for it.
"""

from __future__ import annotations

from typing import ClassVar
from uuid import UUID

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import viewsets
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response

from core.api.exceptions import Conflict
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.exports.scope import job_scope_permission
from core.files.models import File
from core.files.serializers import AttachmentDownloadSerializer
from core.files.services import get_download_url, servable_file
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.services import own_jobs
from core.rbac.permissions import declared_keys, effective_permission_keys


class JobFileDownloadViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """The requester's own finished file. Subclasses set the feature, the key and the two below."""

    job_type: ClassVar[str]
    file_purpose: ClassVar[str]

    queryset = BackgroundJob.objects
    serializer_class = AttachmentDownloadSerializer
    scope_campus_field = None  # a job belongs to a person, not a campus
    http_method_names = ["post", "options"]

    def get_queryset(self):
        """The mixin's scope replaced: a job is its requester's, whatever their role's scope."""
        return own_jobs(self.request.user).filter(job_type=self.job_type)

    def assert_still_allowed(self, job: BackgroundJob) -> None:
        """404 once the caller no longer holds the key the job was queued under.

        A job that recorded none has no such condition. A report's always did: its task fails
        the job otherwise (``MISSING_SCOPE_PERMISSION``).
        """
        queued_under = job_scope_permission(job.payload)
        if queued_under is None:
            return
        held = effective_permission_keys(self.request.user)
        if held.isdisjoint(declared_keys(queued_under)):
            raise NotFound

    @extend_schema(
        summary="Get a signed link to the file of your own finished job",
        request=None,
        responses={
            200: AttachmentDownloadSerializer,
            409: OpenApiResponse(description="conflict: the job has not succeeded."),
        },
    )
    def download(self, request: Request, pk: UUID | None = None) -> Response:
        job = self.get_object()
        self.assert_still_allowed(job)
        if job.status != JobStatus.SUCCEEDED:
            raise Conflict("This file is not ready, so there is nothing to download.")
        files = File.objects.alive().filter(purpose=self.file_purpose)
        file = servable_file(files.filter(pk=(job.result or {}).get("result_file_id")).first())
        if file is None:
            raise NotFound("This file is no longer available.")
        record_audit(request, "export_download", job, after={"file_id": str(file.pk)})
        response = ActionResponse.ok({"download_url": get_download_url(file)})
        # The link works for whoever holds it.
        response["Cache-Control"] = "no-store"
        return response
