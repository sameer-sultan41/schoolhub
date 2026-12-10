"""`ApplicationDocumentViewSet` — `/application-documents` (module doc §7.2, §16).

Read under `admissions.application.view`: a document is part of its application, and
`:download` signs a short-lived link to it under the same key. Attaching, verifying and
rejecting take `admissions.application-document.verify`.
Thin: every rule lives in `services.py`.
"""

from __future__ import annotations

import uuid

from drf_spectacular.utils import extend_schema
from rest_framework import status, viewsets
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response

from apps.admissions.application_documents import services
from apps.admissions.application_documents.filters import ApplicationDocumentFilterSet
from apps.admissions.application_documents.serializers import (
    ApplicationDocumentSerializer,
    AttachDocumentSerializer,
    RejectDocumentSerializer,
)
from apps.admissions.applications.viewset import ApplicationViewSet
from apps.admissions.models import Application, ApplicationDocument
from apps.admissions.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.files.models import File
from core.files.serializers import AttachmentDownloadSerializer
from core.files.services import get_download_url, servable_file
from core.rbac.permissions import scope_queryset

READ_KEY = "admissions.application.view"
VERIFY_KEY = "admissions.application-document.verify"


class ApplicationDocumentViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    # The manager, not a queryset: the tenant filter is applied per request (see get_queryset).
    queryset = ApplicationDocument.objects
    serializer_class = ApplicationDocumentSerializer
    filterset_class = ApplicationDocumentFilterSet
    pagination_class = PageNumberPagination
    ordering_fields = ["created_at", "document_type", "verification_status"]
    ordering = ["application_id", "document_type", "created_at"]
    # A document has no campus of its own; it is on its application's campus.
    scope_campus_field = "application__campus_id"
    scope_campus_allows_null = True
    required_feature = FEATURE
    required_permission = READ_KEY
    required_permission_map = {
        "create": VERIFY_KEY,
        "verify": VERIFY_KEY,
        "reject": VERIFY_KEY,
        "download": READ_KEY,
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("file")

    def _application(self, pk: uuid.UUID) -> Application:
        """The application, only if the caller may both read it and act on its documents; else 404.

        Resolved under `ApplicationViewSet`'s own scope settings, never `Model.objects`
        alone, so a campus-scoped verifier cannot attach to another campus's applicant
        (ADR-0031 decision 3).
        """
        rows = Application.objects.alive().filter(pk=pk)
        for key in (READ_KEY, VERIFY_KEY):
            rows = scope_queryset(
                rows, self.request.user, permission=key, **ApplicationViewSet.scope_kwargs()
            )
        application = rows.first()
        if application is None:
            raise NotFound("Application not found.")
        return application

    def _file(self, pk: uuid.UUID) -> File:
        """A live file of this school that is not already on a document the caller cannot see.

        Files carry no record scope of their own; once attached they take their document's.
        So a file on another campus's applicant is a 404 here, not a 400 "already attached"
        that would confirm it exists (ADR-0031).
        """
        visible = self.get_queryset().values("pk")
        hidden = ApplicationDocument.objects.alive().exclude(pk__in=visible).values("file_id")
        file = File.objects.alive().filter(pk=pk).exclude(pk__in=hidden).first()
        if file is None:
            raise NotFound("File not found.")
        return file

    @extend_schema(request=AttachDocumentSerializer, responses={201: ApplicationDocumentSerializer})
    def create(self, request: Request, *args, **kwargs) -> Response:
        body = AttachDocumentSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        values = body.validated_data
        document = services.attach_document(
            application=self._application(values["application_id"]),
            document_type=values["document_type"],
            file=self._file(values["file_id"]),
            actor_id=request.user.pk,
            title=values.get("title", ""),
        )
        data = self.get_serializer(document).data
        record_audit(request, "create", document, after=data)
        return Response({"data": data}, status=status.HTTP_201_CREATED)

    def _decide(self, request: Request, verb: str, message: str, **kwargs) -> Response:
        document = self.get_object()
        before = self.get_serializer(document).data
        change = services.verify_document if verb == "verify" else services.reject_document
        document = change(document=document, actor_id=request.user.pk, **kwargs)
        after = self.get_serializer(document).data
        record_audit(request, verb, document, before=before, after=after)
        return ActionResponse.ok(after, message=message)

    @extend_schema(request=None, responses={200: ApplicationDocumentSerializer})
    def verify(self, request: Request, pk: str | None = None) -> Response:
        """`POST /application-documents/{id}:verify`."""
        return self._decide(request, "verify", "Document verified.")

    @extend_schema(request=RejectDocumentSerializer, responses={200: ApplicationDocumentSerializer})
    def reject(self, request: Request, pk: str | None = None) -> Response:
        """`POST /application-documents/{id}:reject` — with a reason the applicant is sent."""
        body = RejectDocumentSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        return self._decide(
            request, "reject", "Document rejected.", reason=body.validated_data["reason"]
        )

    @extend_schema(request=None, responses={200: AttachmentDownloadSerializer})
    def download(self, request: Request, pk: str | None = None) -> Response:
        """`POST /application-documents/{id}:download` — a short-lived signed link.

        `admissions.application-document` is module-gated, so `/files/{id}:download` refuses
        it; this is the record-scoped way in. Not cached: the link is a bearer credential.
        """
        document = self.get_object()
        file = servable_file(File.objects.alive().filter(pk=document.file_id).first())
        if file is None:
            raise NotFound("The document's file is not available.")
        response = ActionResponse.ok({"download_url": get_download_url(file)})
        response["Cache-Control"] = "no-store"
        return response
