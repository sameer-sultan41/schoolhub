"""`/guardian-invitations`: review guardians before inviting them to the portal."""

from __future__ import annotations

from typing import Any

from django.db.models import Count, QuerySet
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.student_management.guardians.services import GUARDIAN_SCOPE
from apps.student_management.models import Guardian
from apps.student_management.portal_invitations.children import (
    GUARDIAN_VIEW_KEY,
    INVITE_KEY,
    attach_children,
    reachable_students,
)
from apps.student_management.portal_invitations.filters import GuardianInvitationFilterSet
from apps.student_management.portal_invitations.review import (
    SENDABLE,
    InviteProblem,
    InviteState,
    disable_jit,
    opened_child_ids,
    review_version,
    with_invite_state,
)
from apps.student_management.portal_invitations.serializers import (
    GuardianInvitationSerializer,
    InvitationSelectionSerializer,
    InvitationSummarySerializer,
)
from core.api.exceptions import DomainRuleViolation
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin

MAX_GUARDIANS_PER_SEND = 5_000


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
    http_method_names = ["get", "head", "options"]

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
        items = [
            {
                "id": str(guardian.pk),
                "version": review_version(guardian, child_ids=opened.get(guardian.pk, [])),
            }
            for guardian in guardians
        ]
        return ActionResponse.ok({"items": items, "total": len(items)})
