"""`LeadViewSet` and `LeadImportViewSet` — `/leads` (module doc §5.3, §6, §16).

Thin: every rule lives in `services.py` and `importing.py`. The queue sorts by
follow-up date (D4: no score until AI-ADM-01).
"""

from __future__ import annotations

import base64

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import status, viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response

from apps.admissions.campaigns.reach import resolve_campaign
from apps.admissions.leads import services
from apps.admissions.leads.filters import LeadFilterSet
from apps.admissions.leads.serializers import (
    ConvertedApplicationSerializer,
    ConvertLeadSerializer,
    LeadAuditSerializer,
    LeadImportRequestSerializer,
    LeadSerializer,
)
from apps.admissions.models import AdmissionCampaign, Lead
from apps.admissions.tasks import import_leads_task
from apps.admissions.views import FEATURE, STAFF_PERMISSIONS
from apps.school_organization.models import Campus
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.imports.tabular import read_import_file
from core.jobs.services import create_job, enqueue_job
from core.rbac.permissions import assert_campus_in_reach

#: `:convert` creates an application, so its campus must be one this key reaches.
APPLICATION_CREATE = "admissions.application.create"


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
        record_audit(request, "create", lead, after=LeadAuditSerializer(lead).data)
        data = self.get_serializer(lead).data
        meta: dict[str, str] = {}
        duplicate = services.find_open_duplicate(lead, among=self.get_queryset())
        if duplicate is not None:
            meta["duplicate_of"] = str(duplicate.pk)
        return Response({"data": data, "meta": meta}, status=status.HTTP_201_CREATED)

    def perform_update(self, serializer) -> None:
        before = LeadAuditSerializer(serializer.instance).data
        lead = services.update_lead(
            lead=serializer.instance, data=serializer.validated_data, actor_id=self.request.user.pk
        )
        serializer.instance = lead
        after = LeadAuditSerializer(lead).data
        record_audit(self.request, "update", lead, before=before, after=after)

    def _convert_campus(self, campaign: AdmissionCampaign, campus: Campus | None) -> Campus | None:
        """The campus the new application lands on, in reach of `application.create`; else 400.

        The body's `campus_id`, else the campaign's own. A null campus makes the application
        readable on every campus, so only a role holding the key at `all` may leave it
        empty (`assert_campus_in_reach`, as `/applications` writes do).
        """
        if campus is not None:
            if campus.deleted_at is not None:
                raise ValidationError({"campus_id": "This campus no longer exists."})
            assert_campus_in_reach(
                self.request.user, APPLICATION_CREATE, campus.pk, field="campus_id"
            )
            return campus
        assert_campus_in_reach(
            self.request.user,
            APPLICATION_CREATE,
            campaign.campus_id,
            field="admission_campaign_id",
        )
        return None

    @extend_schema(request=ConvertLeadSerializer, responses={201: ConvertedApplicationSerializer})
    def convert(self, request: Request, pk: str | None = None) -> Response:
        """`POST /leads/{id}:convert` — a draft dashboard application for the lead."""
        lead = self.get_object()
        body = ConvertLeadSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        values = body.validated_data
        campaign = resolve_campaign(request, self, values["admission_campaign_id"])
        campus = self._convert_campus(campaign, values.get("campus"))
        application = services.convert_lead(
            lead=lead,
            campaign=campaign,
            actor_id=request.user.pk,
            applicant_dob=values.get("applicant_dob"),
            school_class=values.get("school_class"),
            campus=campus,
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
        content = read_import_file(upload)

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
