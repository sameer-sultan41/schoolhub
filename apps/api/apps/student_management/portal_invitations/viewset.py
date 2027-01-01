"""`/guardian-invitations`: review guardians, then invite the checked ones to the portal."""

from __future__ import annotations

from typing import Any

from django.db.models import Count, QuerySet
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.student_management.guardians.services import GUARDIAN_SCOPE
from apps.student_management.models import Guardian
from apps.student_management.portal_accounts.services import PORTAL_FEATURE
from apps.student_management.portal_invitations.children import (
    GUARDIAN_VIEW_KEY,
    INVITE_KEY,
    attach_children,
    reachable_students,
    with_other_children,
)
from apps.student_management.portal_invitations.filters import GuardianInvitationFilterSet
from apps.student_management.portal_invitations.review import (
    MAX_GUARDIANS_PER_SEND,
    SENDABLE,
    InviteProblem,
    InviteState,
    disable_jit,
    opened_child_ids,
    review_version,
    with_invite_state,
)
from apps.student_management.portal_invitations.send import BULK_INVITE_JOB
from apps.student_management.portal_invitations.serializers import (
    BulkInvitationRequestSerializer,
    GuardianInvitationSerializer,
    InvitationSelectionSerializer,
    InvitationSummarySerializer,
)
from apps.student_management.tasks import send_portal_invitations_task
from core.api.exceptions import DomainRuleViolation
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.idempotency.services import (
    IDEMPOTENCY_HEADER,
    replay_or_execute,
    require_idempotency_key,
)
from core.jobs.services import create_job, enqueue_job
from core.rbac.invitations.exceptions import PortalDisabled
from core.tenancy.features import is_feature_enabled


class GuardianInvitationViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """Guardians with the children an invitation opens, its state, and what blocks it."""

    queryset = Guardian.objects
    serializer_class = GuardianInvitationSerializer
    pagination_class = PageNumberPagination
    filterset_class = GuardianInvitationFilterSet
    search_fields = ["first_name", "last_name", "phone", "email"]
    ordering_fields = ["last_name", "created_at"]
    ordering = ["last_name", "first_name"]
    required_feature = "module.students"
    required_permission = INVITE_KEY
    # The list shows contact details, so the guardian must be one the caller may read.
    scope_read_permission = GUARDIAN_VIEW_KEY
    scope_own_field = GUARDIAN_SCOPE["own_field"]
    scope_campus_field = GUARDIAN_SCOPE["campus_field"]
    scope_campus_allows_null = GUARDIAN_SCOPE["campus_allows_null"]
    http_method_names = ["get", "post", "head", "options"]

    def initial(self, request: Request, *args: Any, **kwargs: Any) -> None:
        super().initial(request, *args, **kwargs)
        disable_jit()

    def get_queryset(self) -> QuerySet[Guardian]:
        # The campus scope joins children, so a guardian of two would come back twice.
        scoped = super().get_queryset().order_by().values("pk")
        return with_invite_state(
            Guardian.objects.filter(pk__in=scoped), tenant_id=self.request.tenant.pk
        )

    @extend_schema(
        summary="Guardians to review before inviting them to the portal",
        responses={200: GuardianInvitationSerializer(many=True)},
    )
    def list(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        page = self.paginate_queryset(self.filter_queryset(self.get_queryset()))
        attach_children(page, reachable=reachable_students(request.user))
        return self.get_paginated_response(self.get_serializer(page, many=True).data)

    @extend_schema(
        summary="How many guardians are in each state, and have each problem",
        filters=True,
        responses={200: InvitationSummarySerializer},
    )
    def summary(self, request: Request) -> Response:
        states: dict[str, int] = dict.fromkeys(InviteState.values, 0)
        problems: dict[str, int] = dict.fromkeys(InviteProblem.values, 0)
        rows = (
            self.filter_queryset(self.get_queryset())
            .order_by()
            .values("invite_state", "invite_problem")
            .annotate(guardians=Count("pk"))
        )
        for row in rows:
            states[row["invite_state"]] += row["guardians"]
            if row["invite_problem"]:
                problems[row["invite_problem"]] += row["guardians"]
        return ActionResponse.ok({"states": states, "problems": problems})

    @extend_schema(
        summary="Every guardian matching the filters who can be invited",
        filters=True,
        responses={
            200: InvitationSelectionSerializer,
            422: OpenApiResponse(description="Too many match; narrow the filters."),
        },
    )
    def selection(self, request: Request) -> Response:
        matching = self.filter_queryset(self.get_queryset()).filter(invite_state__in=SENDABLE)
        guardians = list(matching.only("pk", "email")[: MAX_GUARDIANS_PER_SEND + 1])
        if len(guardians) > MAX_GUARDIANS_PER_SEND:
            raise DomainRuleViolation(
                f"More than {MAX_GUARDIANS_PER_SEND:,} guardians match. "
                "Choose a campus, class or section and send them in parts."
            )
        opened = opened_child_ids([guardian.pk for guardian in guardians])
        others = with_other_children(opened, reachable=reachable_students(request.user))
        items = [
            {
                "id": str(guardian.pk),
                "version": review_version(guardian, child_ids=opened.get(guardian.pk, [])),
                "has_other_children": guardian.pk in others,
            }
            for guardian in guardians
        ]
        return ActionResponse.ok({"items": items, "total": len(items)})

    @extend_schema(
        summary="Invite the checked guardians in a background job",
        description="Each guardian is checked again and committed alone (module doc §16).",
        parameters=[
            OpenApiParameter(
                IDEMPOTENCY_HEADER, OpenApiTypes.STR, OpenApiParameter.HEADER, required=True
            )
        ],
        request=BulkInvitationRequestSerializer,
        responses={
            202: OpenApiResponse(description="{'data': {'job_id': str, 'status': 'queued'}}"),
            409: OpenApiResponse(description="portal_disabled"),
        },
    )
    def bulk_send(self, request: Request) -> Response:
        body = BulkInvitationRequestSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        guardians = [
            {"id": str(guardian["id"]), "version": guardian["version"]}
            for guardian in body.validated_data["guardians"]
        ]

        operator_id = getattr(request, "impersonated_by", None)

        def execute() -> Response:
            if not is_feature_enabled(PORTAL_FEATURE, tenant_id=request.tenant.pk):
                raise PortalDisabled()
            job = create_job(
                tenant_id=request.tenant.pk,
                job_type=BULK_INVITE_JOB,
                payload={
                    "guardians": guardians,
                    "impersonated_by": str(operator_id) if operator_id else None,
                },
                actor_id=request.user.pk,
            )
            enqueue_job(job=job, task=send_portal_invitations_task)
            record_audit(request, "bulk_invite", job, after={"guardians": len(guardians)})
            return ActionResponse.accepted(str(job.pk))

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=require_idempotency_key(request),
            endpoint="guardian-invitations:bulk-send",
            request_data={"guardians": guardians},
            execute=execute,
        )
