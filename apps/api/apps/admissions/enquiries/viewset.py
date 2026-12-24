"""`EnquiryViewSet` — `/enquiries` (module doc §5.2, §6, §11, §16).

Thin: every rule lives in `services.py`. A create whose phone or email matches an open
enquiry still succeeds, and names that enquiry in `meta.duplicate_of`.
"""

from __future__ import annotations

from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema
from rest_framework import status, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.admissions.enquiries import services
from apps.admissions.enquiries.filters import EnquiryFilterSet
from apps.admissions.enquiries.serializers import (
    ConvertEnquirySerializer,
    EnquirySerializer,
    MergeEnquirySerializer,
)
from apps.admissions.leads.serializers import LeadAuditSerializer, LeadSerializer
from apps.admissions.models import Enquiry, EnquirySource
from apps.admissions.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit


class EnquiryViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    queryset = Enquiry.objects
    serializer_class = EnquirySerializer
    filterset_class = EnquiryFilterSet
    search_fields = ["enquirer_name", "child_name", "phone", "email"]
    pagination_class = PageNumberPagination
    ordering_fields = ["created_at", "status", "enquirer_name"]
    ordering = ["-created_at"]
    scope_campus_field = None
    scope_own_field = "handled_by"
    required_feature = FEATURE
    required_permission = "admissions.enquiry.view"
    required_permission_map = {
        "create": "admissions.enquiry.create",
        "partial_update": "admissions.enquiry.update",
        "merge": "admissions.enquiry.update",
        "convert_to_lead": "admissions.lead.create",
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def create(self, request: Request, *args, **kwargs) -> Response:
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        enquiry = services.create_enquiry(
            data=data,
            source=data.pop("source", EnquirySource.WALK_IN),
            actor_id=request.user.pk,
            tenant_id=request.tenant.pk,
        )
        body = self.get_serializer(enquiry).data
        record_audit(request, "create", enquiry, after=body)
        meta: dict[str, str] = {}
        duplicate = services.find_open_duplicate(enquiry, among=self.get_queryset())
        if duplicate is not None:
            meta["duplicate_of"] = str(duplicate.pk)
        return Response({"data": body, "meta": meta}, status=status.HTTP_201_CREATED)

    def perform_update(self, serializer) -> None:
        before = self.get_serializer(serializer.instance).data
        enquiry = services.update_enquiry(
            enquiry=serializer.instance,
            data=serializer.validated_data,
            actor_id=self.request.user.pk,
        )
        serializer.instance = enquiry
        record_audit(self.request, "update", enquiry, before=before, after=serializer.data)

    @extend_schema(request=MergeEnquirySerializer, responses={200: EnquirySerializer})
    def merge(self, request: Request, pk: str | None = None) -> Response:
        """`POST /enquiries/{id}:merge` — fold a duplicate into this enquiry and close it."""
        keep = self.get_object()
        body = MergeEnquirySerializer(data=request.data)
        body.is_valid(raise_exception=True)
        # The same record scope as `keep`: an enquiry the caller cannot see is a 404.
        drop = get_object_or_404(self.get_queryset(), pk=body.validated_data["drop_id"])
        before = self.get_serializer(keep).data
        keep = services.merge_enquiries(keep=keep, drop=drop, actor_id=request.user.pk)
        after = self.get_serializer(keep).data
        record_audit(request, "merge", keep, before=before, after=after)
        merged = {"status": "closed", "merged_into": after["id"]}
        record_audit(request, "update", drop, after=merged)
        return ActionResponse.ok(after, message="Enquiries merged.")

    @extend_schema(request=ConvertEnquirySerializer, responses={201: LeadSerializer})
    def convert_to_lead(self, request: Request, pk: str | None = None) -> Response:
        """`POST /enquiries/{id}:convert-to-lead` — a lead carrying the enquiry's contact."""
        enquiry = self.get_object()
        body = ConvertEnquirySerializer(data=request.data)
        body.is_valid(raise_exception=True)
        lead = services.convert_enquiry_to_lead(
            enquiry=enquiry,
            assigned_to=body.validated_data.get("assigned_to"),
            actor_id=request.user.pk,
            student_name=body.validated_data.get("student_name", ""),
        )
        record_audit(request, "create", lead, after=LeadAuditSerializer(lead).data)
        data = LeadSerializer(lead).data
        return ActionResponse.ok(data, message="Lead created.", status=status.HTTP_201_CREATED)
