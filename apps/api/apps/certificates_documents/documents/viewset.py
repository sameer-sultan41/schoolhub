"""`/generated-documents`: preparing a document, its approvals, cancelling and issuing it.

`:issue` enters an approved document in the registry (`registry.services`) and queues its PDF.

`:approve`, `:reject` and `:bulk-approve` need only the approve key: they find what the caller may
view or may decide, and `approvals.eligibility.step_refusal` is the rule on each step.
"""

from __future__ import annotations

import uuid
from functools import cached_property
from typing import TYPE_CHECKING

from django.db import transaction
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import mixins, status, viewsets
from rest_framework.parsers import JSONParser

from apps.certificates_documents.approvals import services as approval_services
from apps.certificates_documents.approvals import steps
from apps.certificates_documents.approvals.directory import ApproverDirectory
from apps.certificates_documents.approvals.eligibility import (
    APPROVE_KEY,
    alive_approvals,
    current_step,
)
from apps.certificates_documents.approvals.serializers import (
    DocumentApproveSerializer,
    DocumentBulkApproveSerializer,
    DocumentBulkOutcomeSerializer,
    DocumentReassignSerializer,
    DocumentRejectSerializer,
    EligibleApproverSerializer,
)
from apps.certificates_documents.documents import services
from apps.certificates_documents.documents.audit import (
    cancelled_state,
    decided_state,
    document_state,
    edited_state,
    issued_state,
    reassigned_state,
    submitted_state,
)
from apps.certificates_documents.documents.filters import GeneratedDocumentFilterSet
from apps.certificates_documents.documents.serializers import (
    GeneratedDocumentCancelSerializer,
    GeneratedDocumentCreateSerializer,
    GeneratedDocumentListSerializer,
    GeneratedDocumentSerializer,
    GeneratedDocumentUpdateSerializer,
)
from apps.certificates_documents.models import DocumentTemplate, GeneratedDocument
from apps.certificates_documents.registry import pdfs
from apps.certificates_documents.registry import services as registry_services
from apps.certificates_documents.registry.serializers import (
    CertificateIssueSerializer,
    CertificateRenderAcceptedSerializer,
    IssuedCertificateSerializer,
)
from apps.certificates_documents.rendering.layout import document_html
from apps.certificates_documents.templates.viewset import UPDATE_KEY as TEMPLATE_UPDATE_KEY
from apps.certificates_documents.views import FEATURE, IDEMPOTENCY_KEY, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.documents.pdf import render_pdf
from core.idempotency.services import replay_or_execute
from core.rbac.permissions import effective_permission_keys
from core.tenancy.context import get_current_tenant_id

if TYPE_CHECKING:
    from django.db.models import QuerySet
    from rest_framework.request import Request
    from rest_framework.response import Response

    from core.rbac.models import User

REASSIGN_KEY = "certificates.document.reassign"
RELATED = ("document_template__tenant", "student", "staff")
DECIDING_ACTIONS = frozenset({"approve", "reject"})


def draft_pdf_response(document: GeneratedDocument, user: User) -> HttpResponse:
    """The document as a PDF marked as a draft, with no serial number, whatever its status."""
    template = document.document_template
    html = document_html(
        template=template,
        merge_data=document.merge_data,
        mode="draft",
        issue=None,
        # The same rule as a template's preview: an image can be copied out of a PDF.
        show_signatures=TEMPLATE_UPDATE_KEY in effective_permission_keys(user),
    )
    response = HttpResponse(render_pdf(html), content_type="application/pdf")
    response["Content-Disposition"] = f'inline; filename="{template.code}-draft.pdf"'
    return response


class GeneratedDocumentViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Record scope comes from the document's student or staff member (`SubjectScopedModel`)."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    queryset = GeneratedDocument.objects
    serializer_class = GeneratedDocumentSerializer
    parser_classes = [JSONParser]
    filterset_class = GeneratedDocumentFilterSet
    search_fields = [
        "student__first_name",
        "student__last_name",
        "student__admission_number",
        "staff__first_name",
        "staff__last_name",
        "staff__employee_number",
    ]
    pagination_class = PageNumberPagination
    ordering = ["-created_at", "id"]
    ordering_fields = ["status", "created_at", "updated_at"]
    required_permission = services.VIEW_KEY
    required_permission_map = {
        "create": services.GENERATE_KEY,
        "partial_update": services.GENERATE_KEY,
        "cancel": services.GENERATE_KEY,
        "submit_for_approval": services.GENERATE_KEY,
        "reassign": REASSIGN_KEY,
        "eligible_approvers": REASSIGN_KEY,
        "approve": APPROVE_KEY,
        "reject": APPROVE_KEY,
        "bulk_approve": APPROVE_KEY,
        "issue": registry_services.ISSUE_KEY,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self) -> QuerySet[GeneratedDocument]:
        if self.action in DECIDING_ACTIONS:
            return self._to_decide([self.kwargs.get("pk")])
        queryset = super().get_queryset().select_related(*RELATED)
        return queryset if self.action == "list" else queryset.prefetch_related(alive_approvals())

    @cached_property
    def _directory(self) -> ApproverDirectory:
        """One per request: DRF makes a viewset for each."""
        return ApproverDirectory(get_current_tenant_id())

    def _to_decide(self, ids: list[uuid.UUID]) -> QuerySet[GeneratedDocument]:
        documents = approval_services.visible_documents(
            self.request.user, ids, directory=self._directory
        )
        return documents.select_related(*RELATED).prefetch_related(alive_approvals())

    def get_serializer_class(self):
        return GeneratedDocumentListSerializer if self.action == "list" else self.serializer_class

    def _state(self, document: GeneratedDocument) -> dict:
        return GeneratedDocumentSerializer(document).data

    @extend_schema(
        summary="Prepare a document from the live record",
        request=GeneratedDocumentCreateSerializer,
        responses={201: GeneratedDocumentSerializer},
    )
    def create(self, request: Request, *args, **kwargs) -> Response:
        body = GeneratedDocumentCreateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        values = body.validated_data
        template = get_object_or_404(
            DocumentTemplate.objects.alive().select_related("tenant"),
            pk=values["document_template_id"],
        )
        subject = services.find_subject(
            template,
            student_id=values.get("student_id"),
            staff_id=values.get("staff_id"),
            user=request.user,
        )
        with transaction.atomic():
            document = services.create_draft(
                template=template,
                subject=subject,
                manual=values.get("manual", {}),
                purpose=values.get("purpose", ""),
                actor_id=request.user.pk,
            )
            # A document its preparer could not open again (a class teacher's letter to a colleague)
            # is refused as out of scope, and the transaction undoes it.
            document = get_object_or_404(self.get_queryset(), pk=document.pk)
            record_audit(request, "create", document, after=document_state(document))
        return ActionResponse.ok(self._state(document), status=status.HTTP_201_CREATED)

    @extend_schema(
        summary="Edit a draft and read its record again",
        request=GeneratedDocumentUpdateSerializer,
        responses={200: GeneratedDocumentSerializer},
    )
    def partial_update(self, request: Request, *args, **kwargs) -> Response:
        document = self.get_object()
        body = GeneratedDocumentUpdateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        with transaction.atomic():
            before, updated = services.update_draft(
                document, actor_id=request.user.pk, **body.validated_data
            )
            record_audit(
                request,
                "update",
                updated,
                before=document_state(before),
                after=edited_state(before, updated),
            )
        return ActionResponse.ok(self._state(updated))

    @extend_schema(
        summary="Render a document as a PDF marked as a draft",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY},
    )
    def preview(self, request: Request, pk: str | None = None) -> HttpResponse:
        return draft_pdf_response(self.get_object(), request.user)

    @extend_schema(
        summary="Cancel a document that is not issued yet",
        request=GeneratedDocumentCancelSerializer,
        responses={200: GeneratedDocumentSerializer},
    )
    def cancel(self, request: Request, pk: str | None = None) -> Response:
        document = self.get_object()
        body = GeneratedDocumentCancelSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        with transaction.atomic():
            before, cancelled = services.cancel(
                document, actor_id=request.user.pk, reason=body.validated_data["reason"]
            )
            record_audit(
                request,
                "cancel",
                cancelled,
                before=document_state(before),
                after=cancelled_state(cancelled),
            )
        return ActionResponse.ok(self._state(cancelled), message="Document cancelled.")

    @extend_schema(
        summary="Send a draft for approval",
        request=None,
        responses={200: GeneratedDocumentSerializer},
    )
    def submit_for_approval(self, request: Request, pk: str | None = None) -> Response:
        """Reads the record a last time and freezes the values. A bonafide certificate whose
        template needs no approval is approved at once."""
        document = self.get_object()
        with transaction.atomic():
            before, submitted = approval_services.submit(document, actor_id=request.user.pk)
            record_audit(
                request,
                "submit",
                submitted,
                before=document_state(before),
                after=submitted_state(before, submitted),
            )
        return ActionResponse.ok(self._state(submitted), message="Document submitted.")

    @extend_schema(
        summary="Approve a document's current step",
        request=DocumentApproveSerializer,
        responses={200: GeneratedDocumentSerializer},
    )
    def approve(self, request: Request, pk: str | None = None) -> Response:
        document = self.get_object()
        body = DocumentApproveSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        with transaction.atomic():
            change = approval_services.decide(
                document,
                actor_id=request.user.pk,
                level=body.validated_data["level"],
                approve=True,
                note=body.validated_data["note"],
                directory=self._directory,
            )
            self._record_decision("approve", change)
        return ActionResponse.ok(self._state(change.after), message="Step approved.")

    @extend_schema(
        summary="Reject a document for good",
        request=DocumentRejectSerializer,
        responses={200: GeneratedDocumentSerializer},
    )
    def reject(self, request: Request, pk: str | None = None) -> Response:
        document = self.get_object()
        body = DocumentRejectSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        with transaction.atomic():
            change = approval_services.decide(
                document,
                actor_id=request.user.pk,
                level=body.validated_data["level"],
                approve=False,
                note=body.validated_data["reason"],
                directory=self._directory,
            )
            self._record_decision("reject", change)
        return ActionResponse.ok(self._state(change.after), message="Document rejected.")

    @extend_schema(
        summary="Approve the current step of up to 100 documents",
        request=DocumentBulkApproveSerializer,
        responses={
            200: inline_serializer(
                "CertificateBulkApproveResult",
                {"results": DocumentBulkOutcomeSerializer(many=True)},
            )
        },
    )
    def bulk_approve(self, request: Request) -> Response:
        """Each item is decided on its own and reports its own outcome, in the order sent. An id the
        caller cannot see is `not_found`, as an unknown one is; a stale level is `refused` with the
        code `conflict`. A repeated id keeps its first level."""
        body = DocumentBulkApproveSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        levels: dict[uuid.UUID, int] = {}
        for item in body.validated_data["items"]:
            levels.setdefault(item["id"], item["level"])
        ids = list(levels)
        outcomes = approval_services.bulk_approve(
            self._to_decide(ids),
            actor_id=request.user.pk,
            levels=levels,
            note=body.validated_data["note"],
            on_approved=lambda change: self._record_decision("approve", change),
            directory=self._directory,
        )
        results = [
            outcomes.get(pk) or approval_services.bulk_outcome(pk, approval_services.NOT_FOUND)
            for pk in ids
        ]
        return ActionResponse.ok(
            {"results": DocumentBulkOutcomeSerializer(results, many=True).data}
        )

    @extend_schema(
        summary="Issue an approved document as a numbered certificate",
        parameters=[IDEMPOTENCY_KEY],
        request=CertificateIssueSerializer,
        responses={202: CertificateRenderAcceptedSerializer},
    )
    def issue(self, request: Request, pk: str | None = None) -> Response:
        document = self.get_object()
        body = CertificateIssueSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        expires_at = body.validated_data["expires_at"]

        def execute() -> Response:
            issued = registry_services.issue(
                document, actor_id=request.user.pk, expires_at=expires_at
            )
            record_audit(
                request,
                "issue",
                issued.after,
                before=document_state(issued.before),
                after=issued_state(
                    issued.after,
                    issued.certificate,
                    transfer_linked=issued.transfer_linked,
                ),
            )
            job = pdfs.queue_render(issued.certificate, actor_id=request.user.pk)
            return ActionResponse.accepted(
                str(job.pk),
                message="Certificate issued. Its PDF is being made.",
                data={"certificate": IssuedCertificateSerializer(issued.certificate).data},
            )

        # Locked before the key is looked up, so a second request with it finds the first's answer.
        with transaction.atomic():
            services.lock_document(document)
            return replay_or_execute(
                tenant_id=document.tenant_id,
                key=request.headers.get("Idempotency-Key"),
                endpoint="generated-documents.issue",
                request_data={"document_id": document.pk, "expires_at": expires_at},
                execute=execute,
            )

    @extend_schema(
        summary="Give a document's current step to one person",
        request=DocumentReassignSerializer,
        responses={200: GeneratedDocumentSerializer},
    )
    def reassign(self, request: Request, pk: str | None = None) -> Response:
        document = self.get_object()
        body = DocumentReassignSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        with transaction.atomic():
            change = approval_services.reassign(
                document, actor_id=request.user.pk, **body.validated_data
            )
            record_audit(
                request,
                "reassign",
                change.after,
                before=document_state(change.before),
                after=reassigned_state(change.after, change.step),
            )
        return ActionResponse.ok(self._state(change.after), message="Step reassigned.")

    @extend_schema(
        summary="Who a document's current step may be given to",
        responses={200: EligibleApproverSerializer(many=True)},
    )
    def eligible_approvers(self, request: Request, pk: str | None = None) -> Response:
        """Empty when the document is not waiting for approval, or when nobody is left who could
        decide it; such a document can still be cancelled."""
        document = self.get_object()
        step = current_step(document)
        people = steps.eligible_approvers(step, document) if step is not None else []
        rows = [
            {"id": user.pk, "name": f"{user.first_name} {user.last_name}".strip() or None}
            for user in people
        ]
        return ActionResponse.ok(EligibleApproverSerializer(rows, many=True).data)

    def _record_decision(self, action: str, change: approval_services.StepChange) -> None:
        record_audit(
            self.request,
            action,
            change.after,
            before=document_state(change.before),
            after=decided_state(change.after, change.step),
        )
