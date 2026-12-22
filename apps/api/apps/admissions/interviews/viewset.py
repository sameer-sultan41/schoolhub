"""`InterviewViewSet` — `/interviews` (module doc §7.1, §12, §16; D8).

Read under `admissions.interview.view`. Scheduling takes `admissions.interview.create`;
`:reschedule`, `:record-result` and `:cancel` take `admissions.interview.update`. There
is no PATCH: a new time, interviewer or place is a `:reschedule`, so the old booking
stays in the history. Thin: every rule lives in `services.py`.
"""

from __future__ import annotations

import uuid

from drf_spectacular.utils import extend_schema
from rest_framework import status, viewsets
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from apps.admissions.applications.viewset import ApplicationViewSet
from apps.admissions.interviews import services
from apps.admissions.interviews.filters import InterviewFilterSet
from apps.admissions.interviews.serializers import (
    InterviewSerializer,
    InterviewWithActionsSerializer,
    RecordResultSerializer,
    RescheduleInterviewSerializer,
    ScheduleInterviewSerializer,
)
from apps.admissions.models import Application, Interview
from apps.admissions.views import FEATURE, STAFF_PERMISSIONS
from apps.staff_management.models import Staff
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import scope_queryset

READ_KEY = "admissions.interview.view"
CREATE_KEY = "admissions.interview.create"
UPDATE_KEY = "admissions.interview.update"


class InterviewViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = STAFF_PERMISSIONS
    # The manager, not a queryset: the tenant filter is applied per request (see get_queryset).
    queryset = Interview.objects
    serializer_class = InterviewSerializer
    filterset_class = InterviewFilterSet
    pagination_class = PageNumberPagination
    ordering_fields = ["scheduled_at", "created_at", "status"]
    ordering = ["scheduled_at"]
    # An interview has no campus of its own; it is on its application's campus.
    scope_campus_field = "application__campus_id"
    scope_campus_allows_null = True
    required_feature = FEATURE
    required_permission = READ_KEY
    required_permission_map = {
        "create": CREATE_KEY,
        "record_result": UPDATE_KEY,
        "reschedule": UPDATE_KEY,
        "cancel": UPDATE_KEY,
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_serializer_class(self):
        # Reads carry the writes still open; every write answers, and is audited, with the base.
        if self.action in ("list", "retrieve"):
            return InterviewWithActionsSerializer
        return super().get_serializer_class()

    def get_queryset(self):
        # An interview goes with its application: a deleted application's are not served.
        return (
            super()
            .get_queryset()
            .filter(application__deleted_at__isnull=True)
            .select_related("application", "interviewer")
        )

    def _application(self, pk: uuid.UUID) -> Application:
        """The application, only if the caller may both read interviews on it and book one.

        Resolved under `ApplicationViewSet`'s own scope settings, never `Model.objects`
        alone, so a campus-scoped scheduler cannot book another campus's applicant
        (ADR-0031 decision 3): an id outside the scope is a 404.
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

    @staticmethod
    def _interviewer(pk: uuid.UUID) -> Staff:
        """A staff row of this school (tenant-scoped manager); the service checks the rest."""
        staff = Staff.objects.filter(pk=pk, deleted_at__isnull=True).first()
        if staff is None:
            raise ValidationError({"interviewer_id": services.NOT_AN_INTERVIEWER})
        return staff

    @extend_schema(request=ScheduleInterviewSerializer, responses={201: InterviewSerializer})
    def create(self, request: Request, *args, **kwargs) -> Response:
        body = ScheduleInterviewSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        values = body.validated_data
        interview = services.schedule_interview(
            application=self._application(values["application_id"]),
            scheduled_at=values["scheduled_at"],
            interviewer=self._interviewer(values["interviewer_id"]),
            duration_minutes=values["duration_minutes"],
            mode=values["mode"],
            location=values["location"],
            actor_id=request.user.pk,
        )
        data = self.get_serializer(interview).data
        record_audit(request, "create", interview, after=data)
        return Response({"data": data}, status=status.HTTP_201_CREATED)

    @extend_schema(request=RescheduleInterviewSerializer, responses={200: InterviewSerializer})
    def reschedule(self, request: Request, pk: str | None = None) -> Response:
        """`POST /interviews/{id}:reschedule` — the old booking is kept as `rescheduled`."""
        interview = self.get_object()
        body = RescheduleInterviewSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        values = body.validated_data
        interviewer_id = values.get("interviewer_id")
        before = self.get_serializer(interview).data
        replacement = services.reschedule_interview(
            interview=interview,
            scheduled_at=values["scheduled_at"],
            interviewer=self._interviewer(interviewer_id) if interviewer_id else None,
            duration_minutes=values.get("duration_minutes"),
            mode=values.get("mode"),
            location=values.get("location"),
            actor_id=request.user.pk,
        )
        after = self.get_serializer(replacement).data
        record_audit(request, "reschedule", interview, before=before, after=after)
        return ActionResponse.ok(after, message="Interview rescheduled.")

    @extend_schema(request=RecordResultSerializer, responses={200: InterviewSerializer})
    def record_result(self, request: Request, pk: str | None = None) -> Response:
        """`POST /interviews/{id}:record-result` — `completed` or `no_show`."""
        interview = self.get_object()
        body = RecordResultSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        values = body.validated_data
        before = self.get_serializer(interview).data
        interview = services.record_result(
            interview=interview,
            status=values["status"],
            score=values.get("score"),
            recommendation=values.get("recommendation", ""),
            remarks=values.get("remarks"),
            actor_id=request.user.pk,
        )
        after = self.get_serializer(interview).data
        record_audit(request, "record_result", interview, before=before, after=after)
        return ActionResponse.ok(after, message="Interview result recorded.")

    @extend_schema(request=None, responses={200: InterviewSerializer})
    def cancel(self, request: Request, pk: str | None = None) -> Response:
        """`POST /interviews/{id}:cancel`."""
        interview = self.get_object()
        before = self.get_serializer(interview).data
        interview = services.cancel_interview(interview=interview, actor_id=request.user.pk)
        after = self.get_serializer(interview).data
        record_audit(request, "cancel", interview, before=before, after=after)
        return ActionResponse.ok(after, message="Interview cancelled.")
