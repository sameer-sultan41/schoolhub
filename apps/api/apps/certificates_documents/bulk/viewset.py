"""`:bulk-generate`, `:bulk-submit` and `:bulk-issue` on `/generated-documents`."""

from __future__ import annotations

import uuid
from functools import partial
from typing import TYPE_CHECKING

from django.db import transaction
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import viewsets
from rest_framework.parsers import JSONParser

from apps.certificates_documents.approvals.directory import ApproverDirectory
from apps.certificates_documents.approvals.eligibility import alive_approvals
from apps.certificates_documents.approvals.serializers import (
    DocumentBulkIdsSerializer,
    DocumentBulkOutcomeSerializer,
)
from apps.certificates_documents.bulk import services
from apps.certificates_documents.bulk.outcomes import in_order_sent
from apps.certificates_documents.bulk.serializers import (
    DocumentBulkGenerateAcceptedSerializer,
    DocumentBulkGenerateSerializer,
    DocumentBulkIssueResultSerializer,
)
from apps.certificates_documents.documents.audit import record_issued, record_submitted
from apps.certificates_documents.documents.services import (
    GENERATE_KEY,
    VIEW_KEY,
    lock_documents,
)
from apps.certificates_documents.documents.viewset import RELATED
from apps.certificates_documents.models import DocumentTemplate, GeneratedDocument
from apps.certificates_documents.registry import pdfs
from apps.certificates_documents.registry.services import ISSUE_KEY
from apps.certificates_documents.views import FEATURE, IDEMPOTENCY_KEY, STAFF_PERMISSIONS
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.idempotency.services import replay_or_execute

if TYPE_CHECKING:
    from django.db.models import QuerySet
    from rest_framework.request import Request
    from rest_framework.response import Response


class DocumentBulkViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """Record scope is the single actions' own: what the caller may see and act on."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    queryset = GeneratedDocument.objects
    parser_classes = [JSONParser]
    pagination_class = None
    filter_backends: list = []
    required_permission = VIEW_KEY
    required_permission_map = {
        "bulk_generate": GENERATE_KEY,
        "bulk_submit": GENERATE_KEY,
        "bulk_issue": ISSUE_KEY,
    }

    def _chosen(self, ids: list[uuid.UUID]) -> QuerySet[GeneratedDocument]:
        documents = self.get_queryset().filter(pk__in=ids)
        return documents.select_related(*RELATED).prefetch_related(alive_approvals())

    @extend_schema(
        summary="Prepare one draft for each person of a section, class, department or list",
        parameters=[IDEMPOTENCY_KEY],
        request=DocumentBulkGenerateSerializer,
        responses={202: DocumentBulkGenerateAcceptedSerializer},
    )
    def bulk_generate(self, request: Request) -> Response:
        """Runs in the background with the caller's access at that time. A person who cannot have
        the document is listed in the job's result and does not stop the others."""
        body = DocumentBulkGenerateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        values = body.validated_data
        templates = DocumentTemplate.objects.alive().select_related("tenant")

        def execute(template: DocumentTemplate) -> Response:
            job = services.queue_generation(
                template,
                body.selection,
                manual=values.get("manual", {}),
                purpose=values.get("purpose", ""),
                user=request.user,
            )
            return ActionResponse.accepted(str(job.pk), message="The documents are being prepared.")

        with transaction.atomic():
            # Locked before the key is looked up, so a second request with it finds the first's
            # answer. Preparing a document reads the template and does not wait for this lock.
            template = get_object_or_404(
                templates.select_for_update(of=("self",), no_key=True),
                pk=values["document_template_id"],
            )
            return replay_or_execute(
                tenant_id=template.tenant_id,
                key=request.headers.get("Idempotency-Key"),
                endpoint="generated-documents.bulk-generate",
                request_data=values,
                execute=partial(execute, template),
            )

    @extend_schema(
        summary="Send up to 100 drafts for approval",
        request=DocumentBulkIdsSerializer,
        responses={
            200: inline_serializer(
                "CertificateBulkSubmitResult",
                {"results": DocumentBulkOutcomeSerializer(many=True)},
            )
        },
    )
    def bulk_submit(self, request: Request) -> Response:
        """Each id is submitted on its own and reports its own outcome, in the order sent. An id
        the caller cannot see is `not_found`, as an unknown one is."""
        ids = self._ids(request)
        outcomes = services.bulk_submit(
            self._chosen(ids),
            actor_id=request.user.pk,
            directory=ApproverDirectory(request.tenant.pk),
            on_submitted=partial(record_submitted, request),
        )
        results = in_order_sent(ids, outcomes)
        return ActionResponse.ok(
            {"results": DocumentBulkOutcomeSerializer(results, many=True).data}
        )

    @extend_schema(
        summary="Issue up to 100 approved documents as numbered certificates",
        parameters=[IDEMPOTENCY_KEY],
        request=DocumentBulkIdsSerializer,
        responses={200: DocumentBulkIssueResultSerializer},
    )
    def bulk_issue(self, request: Request) -> Response:
        """Each id reports its own outcome, in the order sent. A refused document uses no serial
        number. One job makes the PDFs of everything issued."""
        ids = self._ids(request)

        def execute() -> Response:
            # Read under the locks, so a document another batch just issued is seen as issued.
            outcomes, certificates = services.bulk_issue(
                self._chosen(ids),
                actor_id=request.user.pk,
                on_issued=partial(record_issued, request),
            )
            job = (
                pdfs.queue_renders(certificates, actor_id=request.user.pk) if certificates else None
            )
            result = DocumentBulkIssueResultSerializer(
                {
                    "results": in_order_sent(ids, outcomes),
                    "render_job_id": job.pk if job is not None else None,
                }
            )
            return ActionResponse.ok(result.data)

        # Locked before the key is looked up, so a second request with it finds the first's answer.
        with transaction.atomic():
            lock_documents(self.get_queryset().filter(pk__in=ids))
            return replay_or_execute(
                tenant_id=request.tenant.pk,
                key=request.headers.get("Idempotency-Key"),
                endpoint="generated-documents.bulk-issue",
                request_data={"ids": ids},
                execute=execute,
            )

    def _ids(self, request: Request) -> list[uuid.UUID]:
        body = DocumentBulkIdsSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        return body.validated_data["ids"]
