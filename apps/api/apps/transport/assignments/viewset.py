"""`/student-transport-assignments` and `/students/{id}:assign-transport` (transport.md §16)."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from functools import partial
from typing import TYPE_CHECKING

from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets
from rest_framework.response import Response

from apps.student_management.models import Student
from apps.student_management.services import STUDENT_SCOPE
from apps.transport.assignments import services, session_copy
from apps.transport.assignments.filters import TransportAssignmentFilterSet
from apps.transport.assignments.serializers import (
    AssignTransportSerializer,
    BulkAssignResultSerializer,
    BulkAssignTransportSerializer,
    CopyRidersPreviewSerializer,
    CopyRidersQuerySerializer,
    CopyRidersSerializer,
    DecideAssignmentSerializer,
    EndAssignmentSerializer,
    TransportAssignmentSerializer,
)
from apps.transport.models import StudentTransportAssignment
from apps.transport.scope import (
    ASSIGNMENT_APPROVE,
    ASSIGNMENT_ASSIGN,
    ASSIGNMENT_SCOPE,
    ASSIGNMENT_VIEW,
    STUDENT_VIEW,
    assert_row_in_reach,
    assignable_students,
    narrow_assignments,
)
from apps.transport.views import FEATURE, PORTAL_PERMISSIONS, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit

if TYPE_CHECKING:
    from rest_framework.request import Request

RELATED = ("student", "route", "pickup_stop", "drop_stop")


def _staff_body(ride: StudentTransportAssignment) -> dict:
    """The row as those who change it see it, read again with its names."""
    fresh = StudentTransportAssignment.objects.select_related(*RELATED).get(pk=ride.pk)
    return TransportAssignmentSerializer(fresh, context={"shows_decision": True}).data


class StudentTransportViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """`:assign-transport` on a student, found under the same scope as `/students`."""

    permission_classes = STAFF_PERMISSIONS
    queryset = Student.objects
    serializer_class = AssignTransportSerializer
    scope_own_field = STUDENT_SCOPE["own_field"]
    scope_campus_field = STUDENT_SCOPE["campus_field"]
    scope_campus_allows_null = STUDENT_SCOPE["campus_allows_null"]
    required_feature = FEATURE
    required_permission = STUDENT_VIEW
    required_permission_map = {"assign_transport": ASSIGNMENT_ASSIGN}
    http_method_names = ["post", "options"]

    @extend_schema(
        summary="Put a student on a route",
        request=AssignTransportSerializer,
        responses={201: TransportAssignmentSerializer},
    )
    def assign_transport(self, request: Request, pk=None) -> Response:
        """`pending` when the school approves rides, else `active` at once."""
        student = self.get_object()
        body = self.get_serializer(data=request.data)
        body.is_valid(raise_exception=True)
        ride = services.assign_transport(
            student_id=student.pk,
            **body.placement(),
            actor_id=request.user.pk,
            assert_reach=partial(assert_row_in_reach, request.user, ASSIGNMENT_ASSIGN),
        )
        after = _staff_body(ride)
        record_audit(request, "assign", ride, after=after)
        return ActionResponse.ok(after, message="Transport assigned.", status=201)


class TransportAssignmentViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = PORTAL_PERMISSIONS
    queryset = StudentTransportAssignment.objects
    serializer_class = TransportAssignmentSerializer
    filterset_class = TransportAssignmentFilterSet
    search_fields = [
        "student__first_name",
        "student__last_name",
        "student__admission_number",
        "route__name",
    ]
    pagination_class = PageNumberPagination
    ordering_fields = ["start_date", "end_date", "status", "created_at"]
    ordering = ["-start_date", "id"]
    scope_own_field = ASSIGNMENT_SCOPE["own_field"]
    scope_campus_field = ASSIGNMENT_SCOPE["campus_field"]
    scope_campus_allows_null = ASSIGNMENT_SCOPE["campus_allows_null"]
    required_feature = FEATURE
    required_permission = ASSIGNMENT_VIEW
    required_permission_map = {
        "destroy": ASSIGNMENT_ASSIGN,
        "end": ASSIGNMENT_ASSIGN,
        "bulk_assign": ASSIGNMENT_ASSIGN,
        "preview_copy": ASSIGNMENT_ASSIGN,
        "copy_riders": ASSIGNMENT_ASSIGN,
        "approve": ASSIGNMENT_APPROVE,
        "reject": ASSIGNMENT_APPROVE,
    }
    http_method_names = ["get", "post", "delete", "head", "options"]

    def get_permissions(self):
        """Families read their rides here; every action is staff only."""
        if self.action in self.required_permission_map:
            return [permission() for permission in STAFF_PERMISSIONS]
        return super().get_permissions()

    def get_queryset(self):
        rides = narrow_assignments(super().get_queryset(), self.request.user)
        return rides.select_related(*RELATED)

    def _assert_reach(self, campus_id) -> None:
        assert_row_in_reach(self.request.user, self.required_permission_map[self.action], campus_id)

    def _locked(
        self, ride: StudentTransportAssignment, *, starts_ride: bool = False
    ) -> StudentTransportAssignment:
        """The ride once nobody else can change it, so the audit's `before` is what it replaces.

        Read again, because the row or the caller's reach to it may have changed.
        """
        services.lock_rides_of(ride.student_id, starts_ride=starts_ride)
        return self.get_object()

    def _changed(
        self,
        change: Callable[..., StudentTransportAssignment],
        *,
        message: str,
        starts_ride: bool = False,
        **arguments,
    ) -> Response:
        """Run a service on the ride in the URL, audit it, and answer with the new row."""
        ride = self._locked(self.get_object(), starts_ride=starts_ride)
        before = _staff_body(ride)
        ride = change(
            assignment=ride,
            actor_id=self.request.user.pk,
            assert_reach=self._assert_reach,
            **arguments,
        )
        after = _staff_body(ride)
        record_audit(self.request, self.action, ride, before=before, after=after)
        return ActionResponse.ok(after, message=message)

    def perform_destroy(self, instance: StudentTransportAssignment) -> None:
        ride = self._locked(instance)
        before = _staff_body(ride)
        services.delete_assignment(
            assignment=ride, actor_id=self.request.user.pk, assert_reach=self._assert_reach
        )
        record_audit(self.request, "delete", ride, before=before)

    @extend_schema(
        summary="Set a ride's last day",
        request=EndAssignmentSerializer,
        responses={200: TransportAssignmentSerializer},
    )
    def end(self, request: Request, pk=None) -> Response:
        """The seat is held until that day. An ended ride can only be cut shorter."""
        body = EndAssignmentSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        return self._changed(
            services.end_assignment,
            end_date=body.validated_data["end_date"],
            message="Ride ended.",
        )

    def _decide(self, *, approve: bool, message: str) -> Response:
        body = DecideAssignmentSerializer(data=self.request.data)
        body.is_valid(raise_exception=True)
        return self._changed(
            services.decide_assignment,
            starts_ride=approve,
            approve=approve,
            note=body.validated_data["note"],
            message=message,
        )

    @extend_schema(
        summary="Approve a requested ride",
        request=DecideAssignmentSerializer,
        responses={200: TransportAssignmentSerializer},
    )
    def approve(self, request: Request, pk=None) -> Response:
        """Refused (403) for the person who asked."""
        return self._decide(approve=True, message="Ride approved.")

    @extend_schema(
        summary="Reject a requested ride",
        request=DecideAssignmentSerializer,
        responses={200: TransportAssignmentSerializer},
    )
    def reject(self, request: Request, pk=None) -> Response:
        """Frees the seat. Refused (403) for the person who asked."""
        return self._decide(approve=False, message="Ride rejected.")

    @extend_schema(
        summary="Put many students on one route",
        request=BulkAssignTransportSerializer,
        responses={200: BulkAssignResultSerializer},
    )
    def bulk_assign(self, request: Request) -> Response:
        """Each student succeeds or is refused on their own, with a code. A fault shared by
        all, such as an inactive route, refuses the request."""
        body = BulkAssignTransportSerializer(
            data=request.data, context=self.get_serializer_context()
        )
        body.is_valid(raise_exception=True)
        outcomes = services.bulk_assign(
            student_ids=body.validated_data["student_ids"],
            students=assignable_students(request.user),
            **body.placement(),
            actor_id=request.user.pk,
            assert_reach=self._assert_reach,
        )
        return self._bulk_results(outcomes)

    @extend_schema(
        summary="Check a route's riders before copying them to the next session",
        parameters=[CopyRidersQuerySerializer],
        responses={200: CopyRidersPreviewSerializer},
    )
    def preview_copy(self, request: Request) -> Response:
        """Each rider with `ready`, `already_assigned` or `refused` and a code. Each is checked
        alone, so more can be ready than there are seats: the copy decides."""
        query = CopyRidersQuerySerializer(
            data=request.query_params, context=self.get_serializer_context()
        )
        query.is_valid(raise_exception=True)
        # The copy's own refusal for a route shared by every campus.
        self._assert_reach(query.validated_data["route"].campus_id)
        preview = session_copy.preview_copy(
            route=query.validated_data["route"],
            source_session=query.validated_data["source_session"],
            academic_session=query.validated_data["academic_session"],
            start_date=query.validated_data.get("start_date"),
            students=assignable_students(request.user),
            actor_id=request.user.pk,
        )
        return Response({"data": CopyRidersPreviewSerializer(preview).data})

    @extend_schema(
        summary="Copy chosen riders of a route to the next session",
        request=CopyRidersSerializer,
        responses={200: BulkAssignResultSerializer},
    )
    def copy_riders(self, request: Request) -> Response:
        """Same route and stops. Everything is checked again, for each student on their own, and
        one who already has a ride there is `already_assigned`, so sending it twice is safe."""
        body = CopyRidersSerializer(data=request.data, context=self.get_serializer_context())
        body.is_valid(raise_exception=True)
        outcomes = session_copy.copy_riders(
            student_ids=body.validated_data["student_ids"],
            students=assignable_students(request.user),
            route_id=body.validated_data["route"].pk,
            source_session=body.validated_data["source_session"],
            academic_session_id=body.validated_data["academic_session"].pk,
            start_date=body.validated_data["start_date"],
            actor_id=request.user.pk,
            assert_reach=self._assert_reach,
        )
        return self._bulk_results(outcomes)

    def _bulk_results(self, outcomes: Sequence[services.BulkOutcome]) -> Response:
        """Audit each new ride and answer with every student's outcome."""
        for outcome in outcomes:
            if (ride := outcome.assignment) is not None:
                record_audit(
                    self.request,
                    "assign",
                    ride,
                    after={
                        "student_id": ride.student_id,
                        "route_id": ride.route_id,
                        "start_date": ride.start_date,
                        "status": ride.status,
                        "bulk": True,
                    },
                )
        return ActionResponse.ok(BulkAssignResultSerializer({"results": outcomes}).data)
