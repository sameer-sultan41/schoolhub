"""`AdmissionDecisionViewSet` — `/admission-decisions` (module doc §7.1, §11, §16; D7).

Read under `admissions.decision.view`; `?status=pending_approval` is the approver
queue. Drafting takes `admissions.decision.create`; `:approve` and `:return` take
`admissions.decision.approve`. There is no PATCH or DELETE: a wrong draft is returned
and drafted again. Thin: every rule lives in `services/`.
"""

from __future__ import annotations

import uuid

from drf_spectacular.utils import extend_schema
from rest_framework import status, viewsets
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response

from apps.admissions.admission_decisions import services
from apps.admissions.admission_decisions.filters import AdmissionDecisionFilterSet
from apps.admissions.admission_decisions.serializers import (
    AdmissionDecisionSerializer,
    ApproveDecisionSerializer,
    DraftDecisionSerializer,
    ReturnDecisionSerializer,
)
from apps.admissions.applications.viewset import ApplicationViewSet
from apps.admissions.models import AdmissionDecision, Application
from apps.admissions.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import scope_queryset

READ_KEY = "admissions.decision.view"
CREATE_KEY = "admissions.decision.create"
APPROVE_KEY = "admissions.decision.approve"


class AdmissionDecisionViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    # The manager, not a queryset: the tenant filter is applied per request (see get_queryset).
    queryset = AdmissionDecision.objects
    serializer_class = AdmissionDecisionSerializer
    filterset_class = AdmissionDecisionFilterSet
    pagination_class = PageNumberPagination
    ordering_fields = ["created_at", "decided_at", "waitlist_position", "status"]
    ordering = ["-created_at"]
    # A decision has no campus of its own; it is on its application's campus.
    scope_campus_field = "application__campus_id"
    scope_campus_allows_null = True
    required_feature = FEATURE
    required_permission = READ_KEY
    required_permission_map = {
        "create": CREATE_KEY,
        "approve": APPROVE_KEY,
        "return_decision": APPROVE_KEY,
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        # A decision goes with its application: a deleted application's are not served.
        return (
            super()
            .get_queryset()
            .filter(application__deleted_at__isnull=True)
            .select_related("application")
        )

    def _application(self, pk: uuid.UUID) -> Application:
        """The application, only if the caller may both read decisions on it and draft one.

        Resolved under `ApplicationViewSet`'s own scope settings, never `Model.objects`
        alone, so a campus-scoped drafter cannot decide another campus's applicant
        (ADR-0031 decision 3, L130): an id outside the scope is a 404.
        """
        rows = Application.objects.alive().filter(pk=pk)
        for key in (READ_KEY, CREATE_KEY):
            rows = scope_queryset(
                rows, self.request.user, permission=key, **ApplicationViewSet.scope_kwargs()
            )
        application = rows.first()
        if application is None:
            raise NotFound("Application not found.")
        return application

    @extend_schema(request=DraftDecisionSerializer, responses={201: AdmissionDecisionSerializer})
    def create(self, request: Request, *args, **kwargs) -> Response:
        body = DraftDecisionSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        values = body.validated_data
        decision = services.draft_decision(
            application=self._application(values["application_id"]),
            decision=values["decision"],
            reason=values["reason"],
            offer_expires_at=values["offer_expires_at"],
            actor_id=request.user.pk,
        )
        data = self.get_serializer(decision).data
        record_audit(request, "create", decision, after=data)
        return Response({"data": data}, status=status.HTTP_201_CREATED)

    @extend_schema(request=ApproveDecisionSerializer, responses={200: AdmissionDecisionSerializer})
    def approve(self, request: Request, pk: str | None = None) -> Response:
        """`POST /admission-decisions/{id}:approve` — never by the decision's drafter."""
        decision = self.get_object()
        body = ApproveDecisionSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        before = self.get_serializer(decision).data
        approved = services.approve_decision(
            decision=decision,
            actor_id=request.user.pk,
            seat_override_reason=body.validated_data["seat_override_reason"],
        )
        after = self.get_serializer(approved.decision).data
        superseded = approved.superseded
        record_audit(
            request,
            "approve",
            approved.decision,
            before=before,
            after={**after, "superseded_id": str(superseded.pk) if superseded else None},
        )
        if superseded is not None:
            # The replaced row's own history records why it stopped standing (D7).
            record_audit(
                request,
                "supersede",
                superseded,
                after={"status": superseded.status, "superseded_by": str(approved.decision.pk)},
            )
        return ActionResponse.ok(after, message="Decision approved.")

    @extend_schema(request=ReturnDecisionSerializer, responses={200: AdmissionDecisionSerializer})
    def return_decision(self, request: Request, pk: str | None = None) -> Response:
        """`POST /admission-decisions/{id}:return` — back to the drafter, with a comment."""
        decision = self.get_object()
        body = ReturnDecisionSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        comment = body.validated_data["comment"]
        before = self.get_serializer(decision).data
        decision = services.return_decision(
            decision=decision, comment=comment, actor_id=request.user.pk
        )
        after = {**self.get_serializer(decision).data, "comment": comment.strip()}
        record_audit(request, "return", decision, before=before, after=after)
        return ActionResponse.ok(
            self.get_serializer(decision).data, message="Decision returned to its drafter."
        )
