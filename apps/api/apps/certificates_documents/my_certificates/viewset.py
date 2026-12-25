"""`/my-certificates`: a student or guardian asks for a certificate and follows it."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.exceptions import NotFound
from rest_framework.parsers import JSONParser

from apps.certificates_documents.documents.audit import cancelled_state, document_state
from apps.certificates_documents.documents.services import REQUEST_KEY
from apps.certificates_documents.models import (
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
)
from apps.certificates_documents.my_certificates import services
from apps.certificates_documents.my_certificates.filters import MyCertificateFilterSet
from apps.certificates_documents.my_certificates.serializers import (
    MyCertificateCreateSerializer,
    MyCertificateOptionSerializer,
    MyCertificateOptionsQuerySerializer,
    MyCertificateSerializer,
)
from apps.certificates_documents.registry.serializers import CertificateDownloadSerializer
from apps.certificates_documents.views import FEATURE, PORTAL_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.throttling import CertificateRequestThrottle
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.files.services import get_download_url

if TYPE_CHECKING:
    from django.db.models import QuerySet
    from rest_framework.request import Request
    from rest_framework.response import Response
    from rest_framework.throttling import BaseThrottle


class MyCertificateViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Always the caller's own students, however wide the scope their key was granted at."""

    permission_classes = PORTAL_PERMISSIONS
    required_feature = FEATURE
    queryset = GeneratedDocument.objects
    serializer_class = MyCertificateSerializer
    parser_classes = [JSONParser]
    filterset_class = MyCertificateFilterSet
    pagination_class = PageNumberPagination
    ordering = ["-created_at", "id"]
    ordering_fields = ["created_at", "updated_at"]
    required_permission = REQUEST_KEY
    required_permission_map = {
        "create": REQUEST_KEY,
        "cancel": REQUEST_KEY,
        "template_options": REQUEST_KEY,
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_throttles(self) -> list[BaseThrottle]:
        """Each request can notify the whole office, so asking has its own limit."""
        throttles = super().get_throttles()
        return [*throttles, CertificateRequestThrottle()] if self.action == "create" else throttles

    def get_queryset(self) -> QuerySet[GeneratedDocument]:
        """The caller's own requests, and what the school issued for their students."""
        user = self.request.user
        own = GeneratedDocument.filter_owned_by_user(super().get_queryset(), user)
        return own.filter(
            Q(requested_in_portal=True, created_by=user.pk) | Q(status=DocumentStatus.ISSUED)
        ).select_related("document_template__tenant", "student", "file", "issued_certificate")

    @extend_schema(
        summary="Ask the school for a certificate",
        request=MyCertificateCreateSerializer,
        responses={201: MyCertificateSerializer},
    )
    def create(self, request: Request, *args, **kwargs) -> Response:
        body = MyCertificateCreateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        values = body.validated_data
        student = services.find_own_student(values["student_id"], user=request.user)
        template = get_object_or_404(
            DocumentTemplate.objects.alive().select_related("tenant"), pk=values["template_id"]
        )
        with transaction.atomic():
            document = services.request_certificate(
                template=template,
                student=student,
                manual=values.get("manual", {}),
                purpose=values["purpose"],
                actor_id=request.user.pk,
            )
            record_audit(request, "create", document, after=document_state(document))
            services.queue_office_notice(document)
        return ActionResponse.ok(
            MyCertificateSerializer(document).data, status=status.HTTP_201_CREATED
        )

    @extend_schema(
        summary="Cancel an own request the office has not sent for approval",
        request=None,
        responses={200: MyCertificateSerializer},
    )
    def cancel(self, request: Request, pk: str | None = None) -> Response:
        document = self.get_object()
        with transaction.atomic():
            before, cancelled = services.cancel_request(document, actor_id=request.user.pk)
            record_audit(
                request,
                "cancel",
                cancelled,
                before=document_state(before),
                after=cancelled_state(cancelled),
            )
        return ActionResponse.ok(
            MyCertificateSerializer(cancelled).data, message="Request cancelled."
        )

    @extend_schema(
        summary="A signed link to an issued certificate's PDF",
        request=None,
        responses={
            200: CertificateDownloadSerializer,
            404: OpenApiResponse(description="No PDF yet, or the certificate was revoked."),
        },
    )
    def download(self, request: Request, pk: str | None = None) -> Response:
        file = services.downloadable_file(self.get_object())
        if file is None:
            raise NotFound("This certificate cannot be downloaded.")
        return ActionResponse.ok({"download_url": get_download_url(file)})

    @extend_schema(
        summary="The certificates that can be asked for",
        parameters=[MyCertificateOptionsQuerySerializer],
        responses={200: MyCertificateOptionSerializer(many=True)},
        filters=False,
    )
    def template_options(self, request: Request) -> Response:
        """Only for a student the caller may ask for, paged like every list."""
        query = MyCertificateOptionsQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        services.find_own_student(query.validated_data["student"], user=request.user)
        page = self.paginate_queryset(services.requestable_templates().order_by("name", "id"))
        return self.get_paginated_response(MyCertificateOptionSerializer(page, many=True).data)
