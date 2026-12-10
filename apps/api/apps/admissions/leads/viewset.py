"""`LeadViewSet` and `LeadImportViewSet` — `/leads` (module doc §5.3, §6, §16).

Thin: every rule lives in `services.py` and `importing.py`. The queue sorts by
follow-up date (D4: no score until AI-ADM-01).
"""

from __future__ import annotations

import base64

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import status, viewsets
from rest_framework.parsers import MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response

from apps.admissions.leads import services
from apps.admissions.leads.filters import LeadFilterSet
from apps.admissions.leads.serializers import (
    ConvertedApplicationSerializer,
    ConvertLeadSerializer,
    LeadImportRequestSerializer,
    LeadSerializer,
)
from apps.admissions.models import Lead
from apps.admissions.tasks import import_leads_task
from apps.admissions.views import FEATURE, STAFF_PERMISSIONS
from core.api.exceptions import DomainRuleViolation
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.jobs.services import create_job, enqueue_job

# The same ceiling as the student import: a multi-thousand-row spreadsheet fits.
MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024


class LeadViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    queryset = Lead.objects
    serializer_class = LeadSerializer
    filterset_class = LeadFilterSet
    search_fields = ["guardian_name", "student_name", "phone", "email"]
    pagination_class = PageNumberPagination
    ordering_fields = ["next_follow_up_at", "created_at", "stage", "student_name"]
    ordering = ["next_follow_up_at", "-created_at"]
    scope_campus_field = None
    scope_own_field = "assigned_to"
    required_feature = FEATURE
    required_permission = "admissions.lead.view"
    required_permission_map = {
        "create": "admissions.lead.create",
        "partial_update": "admissions.lead.update",
        "convert": "admissions.lead.convert",
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def create(self, request: Request, *args, **kwargs) -> Response:
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        lead = services.create_lead(
            data=serializer.validated_data, actor_id=request.user.pk, tenant_id=request.tenant.pk
        )
        data = self.get_serializer(lead).data
        record_audit(request, "create", lead, after=data)
        meta: dict[str, str] = {}
        duplicate = services.find_open_duplicate(lead)
        if duplicate is not None:
            meta["duplicate_of"] = str(duplicate.pk)
        return Response({"data": data, "meta": meta}, status=status.HTTP_201_CREATED)

    def perform_update(self, serializer) -> None:
        before = self.get_serializer(serializer.instance).data
        lead = services.update_lead(
            lead=serializer.instance, data=serializer.validated_data, actor_id=self.request.user.pk
        )
        serializer.instance = lead
        record_audit(self.request, "update", lead, before=before, after=serializer.data)

    @extend_schema(request=ConvertLeadSerializer, responses={201: ConvertedApplicationSerializer})
    def convert(self, request: Request, pk: str | None = None) -> Response:
        """`POST /leads/{id}:convert` — a draft dashboard application for the lead."""
        lead = self.get_object()
        body = ConvertLeadSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        application = services.convert_lead(
            lead=lead,
            campaign=body.validated_data["admission_campaign"],
            actor_id=request.user.pk,
            applicant_dob=body.validated_data.get("applicant_dob"),
            school_class=body.validated_data.get("school_class"),
        )
        data = ConvertedApplicationSerializer(application).data
        record_audit(request, "create", application, after=data)
        return ActionResponse.ok(
            data, message="Application started.", status=status.HTTP_201_CREATED
        )


class LeadImportViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """`POST /leads:import` -> `202` + job, as `StudentImportViewSet`.

    `GET /jobs/{id}` (core.jobs) carries the progress and the row-level error report.
    """

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "admissions.lead.create"
    parser_classes = [MultiPartParser]

    @extend_schema(
        summary="Bulk-import leads from a CSV or .xlsx file",
        request=LeadImportRequestSerializer,
        responses={
            202: OpenApiResponse(description="{'data': {'job_id': str, 'status': 'queued'}}")
        },
    )
    def create(self, request: Request, *args, **kwargs) -> Response:
        payload = LeadImportRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        upload = payload.validated_data["file"]
        content = upload.read()
        if len(content) > MAX_IMPORT_FILE_BYTES:
            raise DomainRuleViolation(
                {"file": f"Import file exceeds the {MAX_IMPORT_FILE_BYTES}-byte limit."}
            )

        job = create_job(
            tenant_id=request.tenant.pk,
            job_type="import.leads",
            payload={
                "filename": upload.name,
                "content_base64": base64.b64encode(content).decode(),
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=import_leads_task)
        record_audit(request, "import", job, after={"job_id": str(job.pk), "filename": upload.name})
        return ActionResponse.accepted(str(job.pk), message="Import queued.")
