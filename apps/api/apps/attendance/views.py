"""HTTP layer for the attendance module.

Thin by design: every rule that needs more than the request body lives in
``services``, so the API, §9's historical importer and the leave module's
auto-marking all apply the same checks.

**`DenyRestrictedPrincipals` is per-action here, and that is new.** Every module
before this one keeps students and guardians off all of its endpoints. §4 grants
both an `own`-scoped `attendance.student-attendance.view` — a student sees their
own attendance, a guardian their children's — so ``StudentAttendanceViewSet``
drops the guard **for reads only** and lets the record scope do that narrowing,
through ``StudentAttendance.filter_owned_by_user``.

**Its write action keeps the guard** (``get_permissions``). A viewset-wide
exemption covered ``:bulk-mark`` as well, and marking is not a scoped read of
one child's row — it writes a whole section's register. §4 grants
`attendance.student-attendance.mark` to staff roles only, so a restricted
principal holding it is already a misconfiguration; the point is that
it should not also be an escalation. `register.may_mark_register` cannot close
this on its own: it returns early for `RecordScope.ALL`/`CAMPUS`, which is
correct for an admin (many admin users have no `Staff` row at all, so requiring
one would break the legitimate case) and is exactly why the principal check has
to sit in front of it rather than inside it.

The correction viewset keeps the guard on every action: §4 grants
`attendance.correction.*` to staff only.

**Rows are not created through `POST /student-attendance`.** §16 declares the
list and `:bulk-mark`, and nothing else — a register is submitted for a section
and a date, not a row at a time, and a per-row create would bypass the enrolment,
calendar and duplicate checks the bulk path exists to apply. The viewset is
therefore list+retrieve only.

**Not built: `attendance.student-attendance.import`.** §9 names a CSV import of
historical attendance for tenant onboarding and marks its permission key a
*recommendation*; §4's table does not declare the key and §16 declares no
endpoint. Building it would mean inventing both. `AttendanceSource.IMPORT` is
reserved for it (models.py).
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from django.db.models import Q, prefetch_related_objects
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiResponse, PolymorphicProxySerializer, extend_schema
from rest_framework import mixins, viewsets
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.attendance import late_registers, services, uploads
from apps.attendance import register as attendance_register
from apps.attendance.filters import (
    AttendanceCorrectionFilterSet,
    LateRegisterFilterSet,
    LeaveRequestFilterSet,
    StaffAttendanceFilterSet,
    StudentAttendanceFilterSet,
)
from apps.attendance.models import (
    AttendanceCorrection,
    DayPart,
    LateRegister,
    LeaveRequest,
    RequesterType,
    StaffAttendance,
    StudentAttendance,
)
from apps.attendance.register import STUDENT_ATTENDANCE_MARK
from apps.attendance.serializers import (
    REPORT_ROW_SERIALIZERS,
    AttendanceCorrectionSerializer,
    AttendanceImportRequestSerializer,
    AttendanceReportQuerySerializer,
    AttendanceSettingsSerializer,
    AttendanceSettingsUpdateSerializer,
    BulkMarkSerializer,
    CorrectionDecisionSerializer,
    LateRegisterCreateSerializer,
    LateRegisterDetailSerializer,
    LateRegisterSerializer,
    LeaveDecisionSerializer,
    LeaveRequestSerializer,
    MyRegisterSerializer,
    MyRegistersQuerySerializer,
    RegisterEntrySerializer,
    RegisterQuerySerializer,
    StaffAttendanceSerializer,
    StaffCheckOutSerializer,
    StaffRegisterEntrySerializer,
    StaffRegisterQuerySerializer,
    StudentAttendanceSerializer,
)
from apps.attendance.services import STUDENT_ATTENDANCE_VIEW_KEY
from apps.school_organization.models import AcademicSession, Department
from apps.timetable.models import Period
from core.api.exceptions import DomainRuleViolation
from core.api.permissions import RequiresModuleFeature
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit, record_audits
from core.files.serializers import AttachmentDownloadSerializer
from core.idempotency.services import replay_or_execute
from core.jobs.downloads import JobFileDownloadViewSet
from core.rbac.permissions import (
    AnyOf,
    DenyRestrictedPrincipals,
    HasPermissionKey,
    own_or_wider_scope,
    route_permission,
    scope_queryset,
)

if TYPE_CHECKING:
    import datetime

    from rest_framework.request import Request

FEATURE = "module.attendance"
REPORT_EXPORT_JOB = "attendance.report-export"

STAFF_PERMISSIONS = [
    IsAuthenticated,
    RequiresModuleFeature,
    HasPermissionKey,
    DenyRestrictedPrincipals,
]

# Students and guardians reach this one, and only this one — see the module
# docstring. The record scope, not the permission class, is what narrows them.
PORTAL_READABLE_PERMISSIONS = [IsAuthenticated, RequiresModuleFeature, HasPermissionKey]

# The correction queue's two callers, requesters and approvers (ADR-0027).
CORRECTION_CREATE = "attendance.correction.create"
CORRECTION_APPROVE = "attendance.correction.approve"
CORRECTION_READ = AnyOf(CORRECTION_CREATE, CORRECTION_APPROVE)


def _resolve_session(
    session: AcademicSession | None, *, on_date: datetime.date | None = None
) -> AcademicSession:
    """The session the caller named, else the one whose dates contain `on_date`, else the current.

    A school runs one session at a time and the register UI has no reason to
    carry its id around, but "no current session" is a real configuration state
    — so it is a 422 naming the field rather than an AttributeError later. Same
    shape as timetable/views.py's own resolver.

    A register's date picks its session (``services.session_for_date``): a date
    inside last session's lock window belongs to last session's roster, not the
    current one's. The register read, `my-registers`, `:bulk-mark` and the period
    marker check all resolve it there so they agree.
    """
    if session is not None:
        return session
    resolved = (
        services.session_for_date(on_date)
        if on_date is not None
        else AcademicSession.objects.alive().filter(is_current=True).first()
    )
    if resolved is None:
        raise DomainRuleViolation(
            {
                "academic_session_id": (
                    "This school has no current academic session; name one explicitly."
                )
            }
        )
    return resolved


def _period_or_404(period_id) -> Period | None:
    """A named period, resolved like `section_id`: unknown or another tenant's is a 404."""
    return get_object_or_404(Period.objects.alive(), pk=period_id) if period_id else None


class StudentAttendanceViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """`student_attendance` — the register (§5.1), read here and written by `:bulk-mark`.

    Cursor paginated, per §16 — the project default
    (``DEFAULT_PAGINATION_CLASS``), so nothing is declared here. No
    ``CountedCursorPagination``: this is the append-heavy table cursor pagination
    exists to serve (core/api/pagination.py names it), and a `COUNT(*)` over a
    term of registers on every page is exactly the cost it was chosen to avoid.
    """

    permission_classes = PORTAL_READABLE_PERMISSIONS
    queryset = StudentAttendance.objects
    serializer_class = StudentAttendanceSerializer
    filterset_class = StudentAttendanceFilterSet
    search_fields = ["remarks"]
    ordering_fields = ["attendance_date", "created_at"]
    # `own` here means "a student's own rows, or a guardian's children's", which
    # is two joins and not one column — StudentAttendance.filter_owned_by_user
    # owns it and takes precedence over this fallback, which is left None so a
    # mistaken single-column reading cannot silently apply instead.
    scope_own_field = None
    scope_campus_field = services.STUDENT_ATTENDANCE_CAMPUS_FIELD
    required_feature = FEATURE
    required_permission = STUDENT_ATTENDANCE_VIEW_KEY
    # The register and `my-registers` are the marking screen's reads, so they take
    # the marking key: a reader who cannot submit has no use for the roster form.
    required_permission_map = {
        "bulk_mark": STUDENT_ATTENDANCE_MARK,
        "register": STUDENT_ATTENDANCE_MARK,
        "my_registers": STUDENT_ATTENDANCE_MARK,
    }
    http_method_names = ["get", "post", "head", "options"]

    # Reads are open to restricted principals (§4 grants them an `own`-scoped
    # view); writes, and the marking screen's own reads, are not.
    STAFF_ONLY_ACTIONS = frozenset({"bulk_mark", "register", "my_registers"})

    def get_permissions(self):
        """Add `DenyRestrictedPrincipals` to the marking actions only.

        DRF resolves `permission_classes` per view, not per action, so a viewset
        that serves both a portal read and a staff write has to choose here. See
        the module docstring for why marking cannot rely on the service check
        alone.
        """
        if self.action in self.STAFF_ONLY_ACTIONS:
            return [permission() for permission in STAFF_PERMISSIONS]
        return super().get_permissions()

    def get_queryset(self):
        queryset = (
            super()
            .get_queryset()
            .select_related("student", "section", "academic_session", "period")
        )
        # One visibility rule, shared with the parent portal's attendance card.
        return services.visible_attendance(self.request.user, queryset=queryset)

    @extend_schema(
        summary="Mark a section's register for one date",
        request=BulkMarkSerializer,
        responses={
            200: OpenApiResponse(
                response=StudentAttendanceSerializer(many=True),
                description=(
                    "The marked rows, plus `meta.marked`/`meta.updated`/`meta.alerts_queued` "
                    "counts."
                ),
            )
        },
    )
    def bulk_mark(self, request: Request) -> Response:
        """`POST /student-attendance:bulk-mark` (§16).

        Wrapped in ``replay_or_execute`` because §6's "offline-tolerant
        re-submission" is precisely what ``Idempotency-Key`` is for: a teacher's
        phone that times out and retries gets the first response back rather than
        re-running the upsert. The upsert makes the retry safe either way — this
        makes it *identical*, which is what a client comparing counts needs.
        """
        serializer = BulkMarkSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        payload = serializer.validated_data

        on_date = payload["attendance_date"]
        period = _period_or_404(payload.get("period_id"))
        session = _resolve_session(payload.get("academic_session"), on_date=on_date)
        section, lessons = attendance_register.section_for_marking(
            payload["section"].pk,
            session=session,
            on_date=on_date,
            period=period,
            user=request.user,
            refuse_assigned_with_422=True,
        )

        def execute() -> Response:
            result = services.bulk_mark_student_attendance(
                section=section,
                session=session,
                on_date=on_date,
                period=period,
                entries=payload["entries"],
                actor_id=request.user.pk,
                lessons=lessons,
            )
            # One query for every row's student, whose name the response carries.
            prefetch_related_objects(result["rows"], "student")
            rows = StudentAttendanceSerializer(result["rows"], many=True).data
            for row in result["rows"]:
                record_audit(request, "mark", row)
            return Response(
                {
                    "data": rows,
                    "meta": {
                        "marked": result["marked"],
                        "updated": result["updated"],
                        "alerts_queued": len(result["alerts"]),
                    },
                },
                status=200,
            )

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="student-attendance:bulk-mark",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(
        summary="A section's register for one date: its roster, with any marks merged",
        parameters=[RegisterQuerySerializer],
        responses={
            200: OpenApiResponse(
                response=RegisterEntrySerializer(many=True),
                description=(
                    "Rostered students in roll-number order. `meta.attendance_mode` is "
                    "`daily` or `period`; `meta.markable` is false when no row can be marked "
                    "that date, with `meta.unmarkable_reason` one of `future`, `holiday` "
                    "(named in `meta.holiday_name`), `non_working_day` or `session_closed`; "
                    "`meta.is_locked` says the date is past the lock window: a saved row takes a "
                    "correction, and unmarked rows go to `POST /late-registers`; "
                    "`meta.late_register` is the request already waiting for this register "
                    "(`id`, `requested_by`, `requested_by_name`, `created_at`) or null; "
                    "`meta.academic_session_id` is "
                    "the session whose dates contain the date. A date no session contains is "
                    "a 422 on `academic_session_id` in either mode. `period_id` is required "
                    "in period mode, "
                    "where it must name a lesson the section has that date and "
                    "`module.timetable` must be on, and refused in daily mode (422 on "
                    "`period_id`)."
                ),
            )
        },
    )
    def register(self, request: Request) -> Response:
        """`GET /student-attendance/register?section_id=&date=[&period_id=]`.

        Unpaginated by design: one section's roster. A section the caller may not
        mark is a 404 here, where `:bulk-mark` answers 422 on `section_id` — a read
        has no field to blame.
        """
        query = RegisterQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        on_date = query.validated_data["date"]
        period = _period_or_404(query.validated_data.get("period_id"))
        session = _resolve_session(None, on_date=on_date)

        section, lessons = attendance_register.section_for_marking(
            query.validated_data["section_id"],
            session=session,
            on_date=on_date,
            period=period,
            user=request.user,
            refuse_assigned_with_422=False,
        )
        # The same gate `:bulk-mark` applies, so the screen never offers a register
        # the submission would refuse: the mode's shape, a break, a period with no lesson.
        services.assert_register_period(
            session=session, section=section, period=period, on_date=on_date, lessons=lessons
        )

        entries = attendance_register.register_for(
            section=section, session=session, on_date=on_date, period=period
        )
        return Response(
            {
                "data": RegisterEntrySerializer(entries, many=True).data,
                "meta": {
                    **attendance_register.register_meta(
                        section=section, session=session, on_date=on_date, period=period
                    ),
                    "academic_session_id": str(session.pk),
                },
            }
        )

    @extend_schema(
        summary="The registers the caller marks on a date",
        parameters=[MyRegistersQuerySerializer],
        responses={
            200: OpenApiResponse(
                response=MyRegisterSerializer(many=True),
                description=(
                    "Ordered by start time, then section name. `meta.attendance_mode` and "
                    "`meta.date` echo what the list was resolved for."
                ),
            )
        },
    )
    def my_registers(self, request: Request) -> Response:
        """`GET /student-attendance/my-registers?date=` — from the caller's own staff rows."""
        query = MyRegistersQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        on_date = query.validated_data.get("date") or request.tenant.local_date()
        session = _resolve_session(None, on_date=on_date)

        entries = attendance_register.my_registers(
            user=request.user, session=session, on_date=on_date
        )
        return Response(
            {
                "data": MyRegisterSerializer(entries, many=True).data,
                "meta": {
                    "attendance_mode": services.attendance_mode(),
                    "date": on_date.isoformat(),
                },
            }
        )


class AttendanceCorrectionViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    """`attendance_corrections` — request a change to a locked row, and decide it (§5.5).

    Append-only from the API's point of view: §16 declares list, create and the
    two decisions, and nothing else. A correction is not edited after the fact —
    that is the whole reason it exists as a row rather than as a direct update.
    """

    permission_classes = STAFF_PERMISSIONS
    queryset = AttendanceCorrection.objects
    serializer_class = AttendanceCorrectionSerializer
    filterset_class = AttendanceCorrectionFilterSet
    ordering_fields = ["created_at", "status"]
    # No `scope_campus_field`: campus scope covers both targets, so the model's
    # `filter_by_campus` owns it, as `StudentTransfer`'s does.
    required_feature = FEATURE
    required_permission = "attendance.correction.create"
    # The queue's read key, not `required_permission`: an approver holds no create key,
    # and `:approve`/`:reject` must find the rows the queue shows them.
    scope_read_permission = CORRECTION_READ
    # The queue has two callers: requesters tracking their own and approvers deciding
    # (ADR-0027). What each sees is the record scope of the roles granting either key
    # (`scopes_for` over the `AnyOf`), never an unrelated role's: `assigned` is their
    # own requests (`AttendanceCorrection.filter_assigned_to_user`), `campus`/`all`
    # the queue.
    required_permission_map = {
        "list": CORRECTION_READ,
        "retrieve": CORRECTION_READ,
        "create": "attendance.correction.create",
        "approve": "attendance.correction.approve",
        "reject": "attendance.correction.approve",
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        return (
            super()
            .get_queryset()
            .select_related(
                "student_attendance__student",
                "student_attendance__period",
                "staff_attendance__staff",
            )
        )

    def _correctable_rows(self):
        """The `student_attendance` the caller may both read and correct.

        Scoped twice: by the scope `GET /student-attendance` applies (its view key's
        roles, attendance.md §16), then by the roles granting this route's correction
        key, so neither key's roles widen the other. A target outside either (another
        campus, another tenant, a section they neither teach nor marked) is a 404,
        never a 400 or a 403 (AGENTS.md invariant 2). `assigned` includes rows the
        caller marked (`StudentAttendance.filter_assigned_to_user`), so a period or
        substitute teacher can correct their own register.
        """
        rows = StudentAttendance.objects.alive().select_related("student", "period", "section")
        for permission in (
            STUDENT_ATTENDANCE_VIEW_KEY,
            route_permission(self.request, self),
        ):
            rows = scope_queryset(
                rows,
                self.request.user,
                permission=permission,
                **StudentAttendanceViewSet.scope_kwargs(),
            )
        return rows

    def _correctable_staff_rows(self):
        """The `staff_attendance` the caller may both read and correct.

        Scoped as `GET /staff-attendance` scopes it, then by the correction key's
        roles, as for a student row. Outside either (another campus, another tenant,
        someone who does not report to them) is a 404.
        """
        rows = StaffAttendance.objects.alive().select_related("staff")
        for permission in (
            "attendance.staff-attendance.view",
            route_permission(self.request, self),
        ):
            rows = scope_queryset(
                rows,
                self.request.user,
                permission=permission,
                **StaffAttendanceViewSet.scope_kwargs(),
            )
        return rows

    @extend_schema(
        summary="Request a correction to a locked student or staff attendance record",
        responses={201: AttendanceCorrectionSerializer},
    )
    def create(self, request: Request, *args, **kwargs) -> Response:
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        staff_attendance_id = serializer.validated_data.get("staff_attendance_id")
        target = (
            get_object_or_404(self._correctable_staff_rows(), pk=staff_attendance_id)
            if staff_attendance_id is not None
            else get_object_or_404(
                self._correctable_rows(), pk=serializer.validated_data["student_attendance_id"]
            )
        )

        correction = services.request_correction(
            target=target,
            new_values=serializer.validated_data["new_values"],
            reason=serializer.validated_data["reason"],
            actor_id=request.user.pk,
        )
        body = self.get_serializer(correction).data
        record_audit(request, "create", correction, after=body)
        return Response({"data": body}, status=201)

    @extend_schema(
        summary="Approve a correction request",
        request=CorrectionDecisionSerializer,
        responses={200: AttendanceCorrectionSerializer},
    )
    def approve(self, request: Request, pk) -> Response:
        return self._decide(request, pk, approve=True, message="Correction applied.")

    @extend_schema(
        summary="Reject a correction request",
        request=CorrectionDecisionSerializer,
        responses={200: AttendanceCorrectionSerializer},
    )
    def reject(self, request: Request, pk) -> Response:
        return self._decide(request, pk, approve=False, message="Correction rejected.")

    def _decide(self, request: Request, pk, *, approve: bool, message: str) -> Response:
        """Both decisions are one service call — §7 draws no asymmetry between them."""
        correction = get_object_or_404(self.get_queryset(), pk=pk)
        body = CorrectionDecisionSerializer(data=request.data)
        body.is_valid(raise_exception=True)

        before = self.get_serializer(correction).data
        decided = services.decide_correction(
            correction=correction,
            approve=approve,
            reviewer_id=request.user.pk,
            note=body.validated_data.get("review_note"),
        )
        # Re-read with the target's relations; the service returns its locked bare row.
        decided = self.get_queryset().get(pk=decided.pk)
        after = self.get_serializer(decided).data
        record_audit(
            request, "approve" if approve else "reject", decided, before=before, after=after
        )
        return ActionResponse.ok(after, message=message)


class LateRegisterViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """`late_registers`: a locked day's register, sent for approval and decided (ADR-0081)."""

    permission_classes = STAFF_PERMISSIONS
    queryset = LateRegister.objects
    serializer_class = LateRegisterSerializer
    filterset_class = LateRegisterFilterSet
    ordering_fields = ["created_at", "status"]
    scope_campus_field = "section__campus_id"
    required_feature = FEATURE
    required_permission = CORRECTION_CREATE
    # An approver holds no create key. `get_queryset` narrows what each key reads.
    scope_read_permission = CORRECTION_READ
    required_permission_map = {
        "list": CORRECTION_READ,
        "retrieve": CORRECTION_READ,
        "create": CORRECTION_CREATE,
        "cancel": CORRECTION_CREATE,
        "approve": CORRECTION_APPROVE,
        "reject": CORRECTION_APPROVE,
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        """The caller's own, plus those their approve key reaches.

        Not `CORRECTION_READ`'s scope: HR holds the create key for staff corrections, often
        over the whole school, and must not read whole class registers through it.
        """
        user = self.request.user
        rows = LateRegister.objects.alive().select_related("section__school_class", "period")
        own = Q(requested_by=user.pk)
        if self.action == "cancel":
            return rows.filter(own)
        if self.action in ("approve", "reject"):
            return scope_queryset(rows, user, permission=CORRECTION_APPROVE, **self.scope_kwargs())
        return own_or_wider_scope(
            rows, user, own=own, wider=CORRECTION_APPROVE, **self.scope_kwargs()
        )

    def get_serializer_class(self):
        return LateRegisterDetailSerializer if self.action == "retrieve" else LateRegisterSerializer

    @extend_schema(
        summary="Send a locked day's register for approval",
        request=LateRegisterCreateSerializer,
        responses={
            201: LateRegisterSerializer,
            409: OpenApiResponse(
                description="Already waiting for approval, or a named student is already marked."
            ),
            422: OpenApiResponse(
                description="The day is still open, or a row cannot be marked (`meta.rows`)."
            ),
        },
    )
    def create(self, request: Request) -> Response:
        """`POST /late-registers`: saves no marks. `Idempotency-Key` answers a resend."""
        serializer = LateRegisterCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        payload = serializer.validated_data
        on_date = payload["attendance_date"]
        period = _period_or_404(payload.get("period_id"))
        session_id = payload.get("academic_session_id")
        session = _resolve_session(
            get_object_or_404(AcademicSession.objects.alive(), pk=session_id)
            if session_id
            else None,
            on_date=on_date,
        )
        section, lessons = attendance_register.section_for_marking(
            payload["section_id"],
            user=request.user,
            session=session,
            on_date=on_date,
            period=period,
            refuse_assigned_with_422=True,
        )

        def execute() -> Response:
            sent = late_registers.request_late_register(
                section=section,
                session=session,
                on_date=on_date,
                period=period,
                entries=payload["entries"],
                reason=payload["reason"],
                actor_id=request.user.pk,
                lessons=lessons,
            )
            body = self.get_serializer(sent).data
            record_audit(request, "create", sent, after=body)
            return ActionResponse.ok(body, message="Register sent for approval.", status=201)

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="late-registers",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(
        summary="Approve a late register and save its marks",
        request=CorrectionDecisionSerializer,
        responses={200: LateRegisterSerializer},
    )
    def approve(self, request: Request, pk) -> Response:
        return self._decide(request, pk, approve=True, message="Register saved.")

    @extend_schema(
        summary="Reject a late register",
        request=CorrectionDecisionSerializer,
        responses={200: LateRegisterSerializer},
    )
    def reject(self, request: Request, pk) -> Response:
        return self._decide(request, pk, approve=False, message="Register rejected.")

    @extend_schema(
        summary="Withdraw a late register you sent",
        request=None,
        responses={200: LateRegisterSerializer},
    )
    def cancel(self, request: Request, pk) -> Response:
        late_register = get_object_or_404(self.get_queryset(), pk=pk)
        before = self.get_serializer(late_register).data
        cancelled = late_registers.cancel_late_register(
            late_register=late_register, actor_id=request.user.pk
        )
        after = self.get_serializer(cancelled).data
        record_audit(request, "cancel", cancelled, before=before, after=after)
        return ActionResponse.ok(after, message="Request withdrawn.")

    def _decide(self, request: Request, pk, *, approve: bool, message: str) -> Response:
        late_register = get_object_or_404(self.get_queryset(), pk=pk)
        body = CorrectionDecisionSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        before = self.get_serializer(late_register).data
        decided, rows = late_registers.decide_late_register(
            late_register=late_register,
            approve=approve,
            reviewer_id=request.user.pk,
            note=body.validated_data.get("review_note"),
        )
        if rows:
            source = {"late_register": str(decided.pk)}
            changes = [(row, {**source, "status": row.status}) for row in rows]
            record_audits(request, "mark", changes)
        after = self.get_serializer(decided).data
        record_audit(
            request, "approve" if approve else "reject", decided, before=before, after=after
        )
        return ActionResponse.ok(after, message=message)


class LeaveRequestViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    """`leave_requests` — the **student** half (§5.4, §7.2).

    Like `StudentAttendanceViewSet`, this omits `DenyRestrictedPrincipals`: §4
    grants `attendance.leave-request.create` to `student` and `guardian`, and the
    record scope — `LeaveRequest.filter_owned_by_user`, which delegates to
    `Student.filter_owned_by_user` — is what keeps a guardian to their own
    children.

    **Staff leave requests are not served here.** The table holds both kinds
    because `hr-leave` §15 and `attendance` §15 describe one table, but staff
    leave is keyed `hr.leave-request.*` in a namespace this module must not
    register on another's behalf. Every write here sets
    `requester_type = student`, and the queryset is filtered to student requests
    so an `all`-scoped principal cannot read staff leave through an
    attendance-keyed endpoint before hr-leave has decided its visibility rules.

    No PATCH: §16 declares list, create and the three colon-actions. Editing a
    pending request in place would move dates an approver had already seen.
    """

    permission_classes = PORTAL_READABLE_PERMISSIONS
    queryset = LeaveRequest.objects
    serializer_class = LeaveRequestSerializer
    filterset_class = LeaveRequestFilterSet
    search_fields = ["reason"]
    ordering_fields = ["start_date", "created_at", "status"]
    scope_own_field = None  # the guardian union lives in the model hook
    scope_campus_field = "student__campus_id"
    required_feature = FEATURE
    required_permission = "attendance.leave-request.view"
    required_permission_map = {
        "create": "attendance.leave-request.create",
        "approve": "attendance.leave-request.approve",
        "reject": "attendance.leave-request.approve",
        # §6 puts cancellation with the requester, not the approver: "cancellation
        # allowed until start date" is the guardian withdrawing their own ask.
        "cancel": "attendance.leave-request.create",
        # A read: every viewer of the request may open its document (ADR-0021).
        "download_attachment": "attendance.leave-request.view",
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        return self._served(super().get_queryset())

    @staticmethod
    def _served(queryset):
        """The student half, with its relations, chain and `section_name` loaded."""
        return LeaveRequest.with_section_name(
            queryset.filter(requester_type=RequesterType.STUDENT)
            .select_related("student", "leave_type")
            .prefetch_related("approvals")
        )

    def _reread(self, leave_request: LeaveRequest, *, scoped: bool = True) -> LeaveRequest:
        """The row as the list serves it: the section annotation and the chain prefetched.

        A service returns a bare row, which would render `section_name` null.
        `scoped=False` for a row the caller just created: the submission rule
        (`assert_may_request_for_student`) already admitted them, and their record
        scope may not (a campus role on another campus than their own child's).
        """
        queryset = self.get_queryset() if scoped else self._served(LeaveRequest.objects.alive())
        return queryset.get(pk=leave_request.pk)

    @extend_schema(
        summary="Submit a student leave request",
        responses={201: LeaveRequestSerializer},
    )
    def create(self, request: Request, *args, **kwargs) -> Response:
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        leave_request = services.submit_leave_request(
            student=data["student"],
            leave_type=data["leave_type"],
            start_date=data["start_date"],
            end_date=data["end_date"],
            day_part=data.get("day_part", DayPart.FULL),
            reason=data["reason"],
            attachment_file=data.get("attachment_file"),
            submitted_by=request.user.pk,
            requesting_user=request.user,
        )
        body = self.get_serializer(self._reread(leave_request, scoped=False)).data
        record_audit(request, "create", leave_request, after=body)
        return Response({"data": body}, status=201)

    @extend_schema(
        summary="Approve the current step of a leave request",
        request=LeaveDecisionSerializer,
        responses={200: LeaveRequestSerializer},
    )
    def approve(self, request: Request, pk) -> Response:
        return self._decide(request, pk, approve=True)

    @extend_schema(
        summary="Reject a leave request",
        request=LeaveDecisionSerializer,
        responses={200: LeaveRequestSerializer},
    )
    def reject(self, request: Request, pk) -> Response:
        return self._decide(request, pk, approve=False)

    @extend_schema(
        summary="Cancel a leave request before it starts",
        request=None,
        responses={200: LeaveRequestSerializer},
    )
    def cancel(self, request: Request, pk) -> Response:
        leave_request = get_object_or_404(self.get_queryset(), pk=pk)
        before = self.get_serializer(leave_request).data

        cancelled = services.cancel_leave_request(request=leave_request, actor_id=request.user.pk)
        after = self.get_serializer(self._reread(cancelled)).data
        record_audit(request, "update", cancelled, before=before, after=after)
        return ActionResponse.ok(after, message="Leave request cancelled.")

    @extend_schema(
        summary="Get a signed download URL for a leave request's attachment",
        request=None,
        responses={
            200: AttachmentDownloadSerializer,
            404: OpenApiResponse(
                description="Not a request the caller may read, or it has no ready attachment."
            ),
        },
    )
    def download_attachment(self, request: Request, pk) -> Response:
        """`POST /leave-requests/{id}/attachment:download`.

        The only way to fetch a leave attachment: the purpose is module-gated, so
        `/files` never signs one. Found through `get_queryset`, so a guardian reaches only
        their own child's request and staff only their scope's. Not audited, as no
        download is.
        """
        leave_request = get_object_or_404(self.get_queryset(), pk=pk)
        url = services.leave_attachment_download_url(leave_request)
        return ActionResponse.ok({"download_url": url})

    def _decide(self, request: Request, pk, *, approve: bool) -> Response:
        """Both decisions are one service call — §7.2 draws no asymmetry.

        The response reports how many days were auto-marked, because §7.2's
        "dates auto-marked on_leave" can legitimately mark fewer days than the
        request covers: a date the teacher already marked is left alone, and a
        holiday inside the range was never a school day. An approver who is told
        only "approved" has no way to notice the difference. The body's `level` is the
        step the user saw; a stale one is a 409, checked under the row lock right after the
        already-decided check (ADR-0051).
        """
        leave_request = get_object_or_404(self.get_queryset(), pk=pk)
        body = LeaveDecisionSerializer(data=request.data)
        body.is_valid(raise_exception=True)

        before = self.get_serializer(leave_request).data
        decided = services.decide_leave_step(
            request=leave_request,
            approve=approve,
            approver_id=request.user.pk,
            note=body.validated_data.get("note"),
            expected_level=body.validated_data["level"],
        )
        after = self.get_serializer(self._reread(decided)).data
        record_audit(
            request, "approve" if approve else "reject", decided, before=before, after=after
        )
        marked = decided.student_attendance.alive().count() if approve else 0
        return Response(
            {"data": after, "meta": {"auto_marked_days": marked}},
            status=200,
        )


class StaffAttendanceViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    """`staff_attendance` — §5.2, and §16's `POST /staff-attendance` + `:check-out`.

    `DenyRestrictedPrincipals` on every action, unlike the student register: §4
    grants `attendance.staff-attendance.view` to "every staff role (own)" and to
    no restricted principal at all. A student has no business reading a teacher's
    arrival time.

    That "every staff role (own)" is the widest `own` grant on the platform, and
    it is why `POST` is keyed separately: reading your own punctuality and
    recording someone else's are different acts, and §4 keys the second to
    `hr_staff`/`school_admin`.

    **Self check-in is `source="self"`, and only for yourself.** §5.2 allows a
    staff member to record their own arrival, which no student may do; recording
    it as `manual` would make §13's report unable to tell a self-report from an
    HR-verified one.
    """

    permission_classes = STAFF_PERMISSIONS
    queryset = StaffAttendance.objects
    serializer_class = StaffAttendanceSerializer
    filterset_class = StaffAttendanceFilterSet
    search_fields = ["remarks"]
    ordering_fields = ["attendance_date", "created_at"]
    # `own` is a join through `staff.user_id`, not a column here — the model hook
    # owns it and takes precedence over this fallback.
    scope_own_field = None
    scope_campus_field = "staff__campus_id"
    required_feature = FEATURE
    required_permission = "attendance.staff-attendance.view"
    # The register is the marking screen's read, so it takes the marking key.
    required_permission_map = {
        "create": "attendance.staff-attendance.mark",
        "check_out": "attendance.staff-attendance.mark",
        "register": "attendance.staff-attendance.mark",
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("staff")

    @extend_schema(
        summary="The staff register for one date: active staff, with any marks merged",
        parameters=[StaffRegisterQuerySerializer],
        responses={
            200: OpenApiResponse(
                response=StaffRegisterEntrySerializer(many=True),
                description=(
                    "Active staff who had joined by the date, by last then first name, scoped "
                    "as `/staff-attendance` is. `record` is null where the date is unmarked; "
                    "`on_leave` is true where approved leave covers the date or the record "
                    "says `on_leave`. `meta.date` echoes the date. An unknown "
                    "`department_id` is a 404."
                ),
            )
        },
    )
    def register(self, request: Request) -> Response:
        """`GET /staff-attendance/register?date=[&department_id=]`, unpaginated by design."""
        query = StaffRegisterQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        on_date = query.validated_data["date"]
        department_id = query.validated_data.get("department_id")
        department = (
            get_object_or_404(Department.objects.alive(), pk=department_id)
            if department_id
            else None
        )

        entries = attendance_register.staff_register(
            user=request.user,
            permission=route_permission(request, self),
            on_date=on_date,
            department=department,
        )
        return Response(
            {
                "data": StaffRegisterEntrySerializer(entries, many=True).data,
                "meta": {"date": on_date.isoformat()},
            }
        )

    @extend_schema(
        summary="Record a staff member's attendance for a date",
        responses={201: StaffAttendanceSerializer},
    )
    def create(self, request: Request, *args, **kwargs) -> Response:
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        row = services.mark_staff_attendance(
            staff=data["staff"],
            on_date=data["attendance_date"],
            status=data["status"],
            check_in_time=data.get("check_in_time"),
            check_out_time=data.get("check_out_time"),
            remarks=data.get("remarks"),
            source=self._source_for(request, staff=data["staff"]),
            actor_id=request.user.pk,
        )
        body = self.get_serializer(row).data
        record_audit(request, "mark", row, after=body)
        return Response({"data": body}, status=201)

    @extend_schema(
        summary="Record a staff member's departure",
        request=StaffCheckOutSerializer,
        responses={200: StaffAttendanceSerializer},
    )
    def check_out(self, request: Request, pk) -> Response:
        row = get_object_or_404(self.get_queryset(), pk=pk)
        body = StaffCheckOutSerializer(data=request.data)
        body.is_valid(raise_exception=True)

        before = self.get_serializer(row).data
        updated = services.check_out_staff(
            row=row,
            check_out_time=body.validated_data["check_out_time"],
            actor_id=request.user.pk,
        )
        after = self.get_serializer(updated).data
        record_audit(request, "update", updated, before=before, after=after)
        return ActionResponse.ok(after, message="Check-out recorded.")

    @staticmethod
    def _source_for(request: Request, *, staff) -> str:
        """`self` when the caller is the staff member, `manual` otherwise (§5.2).

        Derived rather than accepted from the body: a client that could name its
        own source could record an HR-verified arrival as a self check-in, or the
        reverse, and §13's punctuality report is a payroll input.
        """
        from apps.attendance.models import StaffAttendanceSource

        if staff.user_id and staff.user_id == request.user.pk:
            return StaffAttendanceSource.SELF
        return StaffAttendanceSource.MANUAL


class AttendanceReportView(TenantScopedViewSetMixin, APIView):
    """`GET /api/v1/reports/attendance-summary` — §13's six reports (§16).

    **One endpoint with a `kind`, not six routes.** §16 declares exactly one
    report URL, and the six differ in their rows rather than their shape: every
    one is a flat list under a date range and a record scope.

    **Small results come back inline; large ones return 202 and a job**
    (api-architecture.md §2.7). The threshold is on row count rather than on the
    report kind, because the same kind is both: a daily register is one section's
    day, and the same query over a term is students x days.

    Record scope is applied by `tasks.build_report_rows`, which the export job
    calls too — so an exported CSV can never show more than the requester could
    read inline. §13's closing line makes that a requirement, and a report is
    read as authoritative, which is exactly why it is the worst place to lose a
    scope.
    """

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "attendance.report.view"
    required_permission_map = {"post": "attendance.report.export"}
    serializer_class = AttendanceReportQuerySerializer

    @extend_schema(
        summary="Run an attendance report",
        parameters=[AttendanceReportQuerySerializer],
        responses={
            200: OpenApiResponse(
                response=PolymorphicProxySerializer(
                    component_name="AttendanceReportRow",
                    serializers=REPORT_ROW_SERIALIZERS,
                    resource_type_field_name="kind",
                    many=True,
                ),
                description=(
                    "The report's rows, each carrying the report's `kind`. `meta.kind`, "
                    "`meta.row_count` and `meta.attendance_mode` (how the rows were marked; "
                    "student reports count days in either mode). Over the inline ceiling, a "
                    "202 and a job instead, as `POST` returns."
                ),
            )
        },
    )
    def get(self, request: Request) -> Response:
        query = AttendanceReportQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        params = query.validated_data

        # One row past the ceiling is all it takes to know. Asking for
        # `limit + 1` means the decision costs a bounded query rather than the
        # whole term-scale one the job is going to rebuild anyway.
        permission = route_permission(request, self)
        rows = self._rows(
            request, params, permission=permission, limit=services.SYNCHRONOUS_REPORT_ROW_LIMIT + 1
        )
        if len(rows) > services.SYNCHRONOUS_REPORT_ROW_LIMIT:
            # Queued under this GET's view key, so the file holds what it would have shown.
            return self._queue_export(
                request, params, permission=permission, reason="too many rows to return inline"
            )

        kind = params["kind"]
        # PolymorphicProxySerializer documents the rows; this dict serializes them (ADR-0022).
        typed = REPORT_ROW_SERIALIZERS[kind]([{**row, "kind": kind} for row in rows], many=True)
        return Response(
            {
                "data": typed.data,
                "meta": {
                    "kind": kind,
                    "row_count": len(rows),
                    # Student reports count days in either mode; this says how they were marked.
                    "attendance_mode": services.attendance_mode(),
                },
            }
        )

    @extend_schema(
        summary="Export an attendance report as CSV",
        request=AttendanceReportQuerySerializer,
        responses={202: OpenApiResponse(description="A job resource; poll GET /jobs/{id}.")},
    )
    def post(self, request: Request) -> Response:
        """Always a job, however small, in `format` (§6: CSV, XLSX or PDF).

        §13 lists export as its own capability and §4 keys it separately
        (`attendance.report.export`), so an export is a deliberate act with its
        own permission — not "the same report, but bigger". Returning the bytes
        inline for a small one would make the two paths differ by size, which is
        the distinction the *reader* least expects.
        """
        query = AttendanceReportQuerySerializer(data=request.data)
        query.is_valid(raise_exception=True)
        return self._queue_export(
            request,
            query.validated_data,
            permission=route_permission(request, self),
            reason="export requested",
        )

    @staticmethod
    def _rows(
        request: Request, params: dict, *, permission: str | AnyOf, limit: int | None = None
    ) -> list[dict]:
        from apps.attendance.tasks import build_report_rows

        return build_report_rows(
            kind=params["kind"],
            user=request.user,
            permission=permission,
            start_date=params["start_date"],
            end_date=params["end_date"],
            section_id=str(params["section_id"]) if params.get("section_id") else None,
            period_id=str(params["period_id"]) if params.get("period_id") else None,
            threshold=params.get("threshold"),
            limit=limit,
        )

    @staticmethod
    def _queue_export(
        request: Request, params: dict, *, permission: str | AnyOf, reason: str
    ) -> Response:
        """Queue the export with every parameter the inline report used, so the two agree.

        Root cause of the defaulters mismatch this closes: `threshold` was validated
        and then dropped, inline and here, so every defaulters report used the default.
        `permission` is the enqueuing route's declaration, which the job reads under.
        """
        from apps.attendance.tasks import export_attendance_report_task
        from core.exports.scope import SCOPE_PERMISSION, scope_permission_payload
        from core.jobs.services import create_job, enqueue_job

        threshold = params.get("threshold")
        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=REPORT_EXPORT_JOB,
            payload={
                "kind": params["kind"],
                "start_date": params["start_date"].isoformat(),
                "end_date": params["end_date"].isoformat(),
                "section_id": str(params["section_id"]) if params.get("section_id") else None,
                "period_id": str(params["period_id"]) if params.get("period_id") else None,
                # A string: the payload is JSON, and a float would not round-trip a Decimal.
                "threshold": str(threshold) if threshold is not None else None,
                # The mode at request time, which the job's result reports as the inline meta does.
                "attendance_mode": services.attendance_mode(),
                "format": params.get("format", "csv"),
                # The *requester*, so the job rebuilds the same record scope. Not
                # the actor of the moment the worker runs, which is nobody.
                "requested_by": str(request.user.pk),
                # ...under the key this request was admitted on (core/exports/scope.py).
                SCOPE_PERMISSION: scope_permission_payload(permission),
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=export_attendance_report_task)
        record_audit(request, "export", job)
        return ActionResponse.accepted(str(job.pk), message=f"Report queued: {reason}.")


class AttendanceReportDownloadViewSet(JobFileDownloadViewSet):
    """`POST /attendance-report-exports/{job_id}:download`.

    Under the view key: a read too large to return inline queues the same job as an export.
    """

    permission_classes = STAFF_PERMISSIONS
    job_type = REPORT_EXPORT_JOB
    file_purpose = uploads.REPORT_EXPORT.key
    required_feature = FEATURE
    required_permission = "attendance.report.view"
    required_permission_map = {"download": "attendance.report.view"}


class AttendanceSettingsView(TenantScopedViewSetMixin, APIView):
    """`GET/PATCH /api/v1/attendance-settings` — §19's attendance keys, typed.

    A projection of three keys in ``tenant_settings.academic``, the same shape
    `holiday_calendar/view.py` gives its slice, under the settings keys §4
    already describes as covering academic configuration. Not `/school-settings`,
    which does not write `academic`: this writes only its own keys, under a row
    lock, and merges the nested `student_leave_approval` dict rather than
    replacing it.

    Switching to `period` is refused while `module.timetable` is off: without a
    timetable every period register would be refused (ADR-0028).
    """

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "school.settings.view"
    required_permission_map = {"patch": "school.settings.update"}
    serializer_class = AttendanceSettingsSerializer

    @extend_schema(
        summary="Read the attendance settings", responses={200: AttendanceSettingsSerializer}
    )
    def get(self, request: Request) -> Response:
        return ActionResponse.ok(services.read_attendance_settings(tenant_id=request.tenant.pk))

    @extend_schema(
        summary="Change the attendance settings",
        request=AttendanceSettingsUpdateSerializer,
        responses={200: AttendanceSettingsSerializer},
    )
    def patch(self, request: Request) -> Response:
        body = AttendanceSettingsUpdateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        changes = body.validated_data

        with transaction.atomic():
            row, before, academic = services.update_attendance_settings(
                tenant_id=request.tenant.pk, changes=changes, actor_id=request.user.pk
            )

        after = services.attendance_settings_from(academic)
        record_audit(
            request, "update", row, before=services.attendance_settings_from(before), after=after
        )
        return ActionResponse.ok(after, message="Attendance settings updated.")


class AttendanceImportViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """`POST /student-attendance-imports` -> `202` + job — §9's migration import.

    **The endpoint §16 does not list, for the key §4 did not table.** §9 names
    both in prose — a "CSV import of historical attendance during tenant
    onboarding", with `attendance.student-attendance.import` "granted to
    `it_admin` during migration" — and §4's table omitted the row. The key is
    registered in `permissions.py` and §4 is updated in the same PR, which is the
    direction AGENTS.md's doc rule points; the alternative was leaving a
    documented capability permanently unreachable.

    No list or retrieve: the job is the only handle a caller needs, and
    `GET /jobs/{id}` is where the row-level error report §9's journey asks for
    shows up.

    Keyed to `it_admin` rather than to the marking roles, deliberately. A teacher
    marks today; an IT admin migrates a previous system's history once. Giving
    the import key to `teacher` would make "rewrite any past register, bypassing
    the lock window and the correction workflow" a routine classroom permission.
    """

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "attendance.student-attendance.import"
    parser_classes = [MultiPartParser]
    serializer_class = AttendanceImportRequestSerializer

    @extend_schema(
        summary="Import a historical attendance register (CSV or .xlsx)",
        request=AttendanceImportRequestSerializer,
        responses={
            202: OpenApiResponse(description="{'data': {'job_id': str, 'status': 'queued'}}")
        },
    )
    def create(self, request: Request, *args, **kwargs) -> Response:
        import base64

        from apps.attendance.tasks import import_attendance_task
        from core.jobs.services import create_job, enqueue_job

        payload = AttendanceImportRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        upload = payload.validated_data["file"]
        session = payload.validated_data["academic_session"]

        content = upload.read()
        # The registered purpose's own ceiling, not a second copy of the number.
        # `core/files/purposes.py` exists precisely so a limit is declared once —
        # a duplicate here is the drift that registry was built to end.
        max_bytes = uploads.ATTENDANCE_IMPORT.max_size_bytes
        if len(content) > max_bytes:
            raise DomainRuleViolation({"file": f"Import file exceeds the {max_bytes}-byte limit."})

        job = create_job(
            tenant_id=request.tenant.pk,
            job_type="attendance.import",
            payload={
                "filename": upload.name,
                "content_base64": base64.b64encode(content).decode(),
                "academic_session_id": str(session.pk),
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=import_attendance_task)
        record_audit(request, "import", job, after={"job_id": str(job.pk), "filename": upload.name})
        return ActionResponse.accepted(str(job.pk), message="Historical import queued.")
