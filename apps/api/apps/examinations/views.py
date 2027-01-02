"""HTTP layer for the examinations module.

Thin by design: every rule that needs more than the request body lives in
`services`, so the API, the result-processing job and the marks importer all
apply the same checks.

**Two viewsets are portal-readable, and both use `get_permissions`.** §3 gives
a `student`/`guardian` a view of exam schedules and admit cards, so
`ExamScheduleViewSet` and `AdmitCardViewSet` drop `DenyRestrictedPrincipals`
**for reads only** and let the record scope narrow them, through each model's
`filter_owned_by_user`. A draft exam's sittings are hidden from them too
(`services.visible_sittings`).

Their write actions keep the guard, and it has to be `get_permissions` rather
than a class attribute because **DRF resolves `permission_classes` per view, not
per action**. That is PR #42's privilege-escalation finding — a viewset-wide
portal exemption on `student_attendance` covered `:bulk-mark` too — and it
generalises exactly here: scheduling a sitting or issuing a hall's worth of
cards is not a scoped read of one child's row.

Nor can the service check close it alone. `assert_exam_is_issuable` objects to
the *exam's state*, not to who is asking, so a restricted principal holding
`exams.admit-card.issue` would pass it. The principal check has to sit in front.

**`scope_campus_field = None` on all three.** An exam, a grading scale and a
subject configuration are school-wide: an exam is set for Grade 8, not for Grade
8 at the north campus, and `exam_schedules` is where a sitting acquires a room
and therefore a campus. Left at the mixin's `campus_id` default, every
campus-scoped caller would get a `FieldError` on a column that does not exist —
the bug `apps/hr_leave/leave_types/viewset.py` documents.

**Grade bands are a nested collection, not a top-level one.** §16 declares
`/grading-scales/{id}/grade-bands`, and the nesting is load-bearing: a band is
meaningless apart from its scale, and `assert_scale_is_complete` reasons about a
scale's whole set, so the scale has to be in the URL rather than in the body.
"""

from __future__ import annotations

from functools import partial
from typing import TYPE_CHECKING

from django.db import transaction
from django.db.models import Count, F, Prefetch, Q
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, viewsets
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.examinations import conflicts, processing, services, tasks, uploads
from apps.examinations.features import FEATURE
from apps.examinations.filters import (
    AdmitCardFilterSet,
    ExamFilterSet,
    ExamScheduleFilterSet,
    ExamSubjectFilterSet,
    GradingScaleFilterSet,
    MarksFilterSet,
    QuestionBankFilterSet,
    QuestionFilterSet,
    ReportCardFilterSet,
    ResultFilterSet,
)
from apps.examinations.models import (
    AdmitCard,
    AdmitCardStatus,
    Exam,
    ExamSchedule,
    ExamSubject,
    GradeBand,
    GradingScale,
    Marks,
    Question,
    QuestionBank,
    ReportCard,
    ReportCardStatus,
    Result,
)
from apps.examinations.report_serializers import EXAM_REPORT_ROWS, REPORT_ROW_SERIALIZERS
from apps.examinations.serializers import (
    ADMIT_CARD_ENROLLMENTS,
    AdmitCardIssueAcceptedSerializer,
    AdmitCardRevokeSerializer,
    AdmitCardSerializer,
    AssemblePaperSerializer,
    BulkMarksEntryResultSerializer,
    BulkMarksEntrySerializer,
    CardDownloadSerializer,
    ExamConflictSerializer,
    ExamReportQuerySerializer,
    ExamSchedulePublishSerializer,
    ExamScheduleSerializer,
    ExamSerializer,
    ExamSubjectSerializer,
    GradeBandSerializer,
    GradingScaleSerializer,
    MarksGridEntrySerializer,
    MarksGridQuerySerializer,
    MarksImportRequestSerializer,
    MarksLockResultSerializer,
    MarksProgressRowSerializer,
    MarksSerializer,
    MarksUnlockResultSerializer,
    PaperAssemblyAcceptedSerializer,
    QuestionBankSerializer,
    QuestionSerializer,
    ReportCardSerializer,
    ReportCardsPublishedSerializer,
    ResultsApprovedSerializer,
    ResultSerializer,
    ResultsPublishedSerializer,
    ResultsSentBackSerializer,
    ResultWithholdSerializer,
    SendResultsBackSerializer,
)
from apps.school_organization.models import Section
from apps.student_management.models import StudentEnrollment
from core.api.exceptions import Conflict, DomainRuleViolation
from core.api.pagination import PageNumberPagination
from core.api.permissions import RequiresModuleFeature
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.exports.scope import SCOPE_PERMISSION, scope_permission_payload
from core.idempotency.services import replay_or_execute
from core.jobs.downloads import JobFileDownloadViewSet
from core.jobs.services import create_job, enqueue_job
from core.rbac.permissions import (
    AnyOf,
    DenyRestrictedPrincipals,
    HasPermissionKey,
    declared_keys,
    is_restricted_principal,
    route_permission,
    scope_queryset,
)

if TYPE_CHECKING:
    from django.db.models import Model, QuerySet
    from rest_framework.request import Request

    from core.jobs.models import BackgroundJob
    from core.rbac.permissions import ScopeKwargs

PAPER_JOB = "exams.assemble-paper"
REPORT_EXPORT_JOB = "exams.report-export"

# The report-card remark fields' keys: §4 gives class-teacher remarks to `.create`
# and principal remarks to `.publish`.
REPORT_CARD_CREATE = "exams.report-card.create"
REPORT_CARD_PUBLISH = "exams.report-card.publish"


def _reachable[M: Model](
    queryset: QuerySet[M], request: Request, view: TenantScopedViewSetMixin, scope: ScopeKwargs
) -> QuerySet[M]:
    """Rows a colon action may address: under the hosting view's read key, then the route's.

    The mixin's own two-key rule (ADR-0031 decision 3) applied to a row of another
    viewset's model, under that model's scope settings, so a wide action role cannot
    reach a row the caller's view role hides.
    """
    read = view.scope_read_declaration()
    declared = route_permission(request, view)
    if read is not None and set(declared_keys(read)) != set(declared_keys(declared)):
        queryset = scope_queryset(queryset, request.user, permission=read, **scope)
    return scope_queryset(queryset, request.user, permission=declared, **scope)


def scoped_exam(request: Request, view: TenantScopedViewSetMixin, pk: str | None) -> Exam:
    """The exam an action addresses by id, through `ExamViewSet`'s record scope.

    Reached under the hosting route's read key and its own (`_reachable`). An exam
    outside the caller's scope is a 404, exactly as a foreign id is.
    """
    exams = _reachable(Exam.objects.alive(), request, view, ExamViewSet.scope_kwargs())
    return get_object_or_404(exams, pk=pk)


def scoped_exam_subject(
    request: Request, view: TenantScopedViewSetMixin, pk: str | None
) -> ExamSubject:
    """The exam-subject an action addresses by id, through `ExamSubjectViewSet`'s record scope.

    Reached under the hosting route's read key and its own (`_reachable`), so
    `:lock-marks` cannot reach an exam-subject the caller's marks view role hides.
    """
    exam_subjects = _reachable(
        ExamSubject.objects.alive().select_related("exam"),
        request,
        view,
        ExamSubjectViewSet.scope_kwargs(),
    )
    return get_object_or_404(exam_subjects, pk=pk)


def scoped_question_bank(
    request: Request, view: TenantScopedViewSetMixin, pk: str | None
) -> QuestionBank:
    """The bank a nested question route addresses, through `QuestionBankViewSet`'s record scope.

    Reached under the hosting route's read key and its own (`_reachable`), so an `all`
    approve or create role cannot reach a bank the caller's bank view role hides.
    """
    banks = _reachable(
        QuestionBank.objects.alive(), request, view, QuestionBankViewSet.scope_kwargs()
    )
    return get_object_or_404(banks, pk=pk)


STAFF_PERMISSIONS = [
    IsAuthenticated,
    RequiresModuleFeature,
    HasPermissionKey,
    DenyRestrictedPrincipals,
]

# Students and guardians reach the two viewsets that use this, and only for
# reads. The record scope, not the permission class, is what narrows them.
PORTAL_READABLE_PERMISSIONS = [IsAuthenticated, RequiresModuleFeature, HasPermissionKey]


class GradingScaleViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    """`/grading-scales` — §5.5's tenant grading models."""

    permission_classes = STAFF_PERMISSIONS
    queryset = GradingScale.objects
    serializer_class = GradingScaleSerializer
    filterset_class = GradingScaleFilterSet
    search_fields = ["name", "description"]
    # Page numbers, not a cursor: a school has a handful of scales and a reader
    # navigates them by position. api-architecture.md §2.4.
    pagination_class = PageNumberPagination
    ordering_fields = ["name", "created_at"]
    # GradingScale.Meta.ordering. DRF's ordering filter reads the view's default,
    # not the model's, and a page-number list needs a stable order to page.
    ordering = ["name"]
    scope_campus_field = None
    required_feature = FEATURE
    required_permission = "exams.grading-scale.view"
    required_permission_map = {
        "create": "exams.grading-scale.create",
        "update": "exams.grading-scale.update",
        "partial_update": "exams.grading-scale.update",
        "destroy": "exams.grading-scale.update",
        "set_default": "exams.grading-scale.update",
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        # `bands` is nested on the serializer, so without this every scale in a
        # list costs a query for its bands — an N+1 over the one resource a
        # client fetches on every results screen.
        return super().get_queryset().prefetch_related("bands")

    @extend_schema(request=None, responses={200: GradingScaleSerializer})
    def set_default(self, request: Request, pk: str | None = None):
        """`POST /grading-scales/{id}:set-default`.

        A colon-action rather than `PATCH {"is_default": true}` because it is
        two writes: `grading_scales_one_default` refuses two live defaults, so
        the outgoing scale has to be cleared in the same transaction. A PATCH
        would 409 against whichever scale currently holds it, which describes
        the constraint rather than the caller's intent.
        """
        scale = get_object_or_404(self.get_queryset(), pk=pk)
        before = {"is_default": scale.is_default}

        services.set_default_scale(scale=scale, actor_id=request.user.pk)

        record_audit(request, "update", scale, before=before, after={"is_default": True})
        return ActionResponse.ok(
            GradingScaleSerializer(scale).data,
            message=f"{scale.name} is now this school's default grading scale.",
        )


class GradeBandViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    """`/grading-scales/{scale_id}/grade-bands` — §5.5's bands.

    The scale comes from the URL. Writes deliberately do **not** run
    `assert_scale_is_complete`: a scale is built one band at a time, and every
    intermediate state fails that rule — the first band inserted covers 0-49
    and nothing else. Completeness is checked where it matters, when an exam
    attaches the scale (`services.assert_scale_usable`).
    """

    permission_classes = STAFF_PERMISSIONS
    queryset = GradeBand.objects
    serializer_class = GradeBandSerializer
    scope_campus_field = None
    required_feature = FEATURE
    required_permission = "exams.grading-scale.view"
    required_permission_map = {
        "create": "exams.grading-scale.create",
        "update": "exams.grading-scale.update",
        "partial_update": "exams.grading-scale.update",
        "destroy": "exams.grading-scale.update",
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]
    ordering_fields = ["sort_order", "min_percent"]
    # In display order. Unpaginated: a scale has a handful of bands and a client
    # rendering it needs all of them, not a page of them.
    ordering = ["sort_order", "-min_percent"]
    pagination_class = None

    def get_scale(self) -> GradingScale:
        """The scale named in the URL, 404 if it is not this tenant's.

        Resolved through the tenant-scoped manager, so a foreign scale id is a
        404 and never a 403 — a 403 would confirm the scale exists (AGENTS.md
        invariant 2).
        """
        return get_object_or_404(GradingScale.objects.alive(), pk=self.kwargs["scale_pk"])

    def get_queryset(self):
        return super().get_queryset().filter(grading_scale=self.get_scale())

    def perform_create(self, serializer) -> None:
        """Stamp the scale from the URL, then let the mixin stamp and audit.

        The scale is passed here rather than validated out of the body because
        the URL is the only place it appears: a band posted to one scale's
        collection while naming another in its payload is a request with two
        answers, and this shape means there is only ever one.
        """
        instance = serializer.save(
            tenant=self.request.tenant,
            grading_scale=self.get_scale(),
            created_by=self.request.user.pk,
            updated_by=self.request.user.pk,
        )
        record_audit(self.request, "create", instance, after=serializer.data)


class ExamViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    """`/exams` — §5.1's examination events.

    `status` is read-only on the serializer: §7.1's transitions are separate,
    permission-gated, audited actions, and a client that could PATCH the column
    could publish results without passing the approval gate.
    """

    permission_classes = STAFF_PERMISSIONS
    queryset = Exam.objects
    serializer_class = ExamSerializer
    filterset_class = ExamFilterSet
    search_fields = ["name", "description"]
    # Page numbers, not a cursor: one school's exams across its sessions, which
    # a reader navigates by position. api-architecture.md §2.4.
    pagination_class = PageNumberPagination
    ordering_fields = ["starts_on", "name", "created_at"]
    # Exam.Meta.ordering, declared on the view because the ordering filter reads
    # the view's default and the `subject_count` GROUP BY drops the model's. Ends
    # in `id` so a page-number list is total: names repeat across sessions and an
    # undated draft has no `starts_on`.
    ordering = ["-starts_on", "name", "id"]
    scope_campus_field = None
    required_feature = FEATURE
    required_permission = "exams.exam.view"
    required_permission_map = {
        "create": "exams.exam.create",
        "update": "exams.exam.update",
        "partial_update": "exams.exam.update",
        "destroy": "exams.exam.delete",
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        # The three names ride on these joins; `subject_count` counts live
        # exam-subjects in the same query rather than one COUNT per row.
        return (
            super()
            .get_queryset()
            .select_related("academic_session", "term", "grading_scale")
            .annotate(
                subject_count=Count(
                    "exam_subjects", filter=Q(exam_subjects__deleted_at__isnull=True)
                )
            )
        )

    def perform_update(self, serializer) -> None:
        services.assert_exam_is_configurable(serializer.instance)
        super().perform_update(serializer)

    def perform_destroy(self, instance) -> None:
        services.assert_exam_is_deletable(instance)
        super().perform_destroy(instance)


class ExamSubjectViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    """`/exam-subjects` — §5.1's per-class marks structure."""

    permission_classes = STAFF_PERMISSIONS
    queryset = ExamSubject.objects
    serializer_class = ExamSubjectSerializer
    filterset_class = ExamSubjectFilterSet
    # `class_name`/`subject_name` are annotations from `get_queryset`, never
    # `school_class__name`: tests/test_endpoint_contracts.py refuses a `__` here,
    # because a scope hook ending in `.distinct()` makes Postgres reject an ORDER
    # BY on a joined column that is not selected. An annotation is selected.
    ordering_fields = ["class_name", "subject_name", "created_at"]
    #: Entries in ordering_fields that are annotations from get_queryset, not model
    #: fields — tests/test_endpoint_contracts.py cannot resolve these against the model.
    ordering_annotations = ("class_name", "subject_name")
    # A configuration grid reads class by class, then subject by subject.
    ordering = ["class_name", "subject_name"]
    scope_campus_field = None
    required_feature = FEATURE
    required_permission = "exams.exam.view"
    required_permission_map = {
        "create": "exams.exam.update",
        "update": "exams.exam.update",
        "partial_update": "exams.exam.update",
        "destroy": "exams.exam.update",
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        # The annotations reuse the select_related joins rather than adding their own.
        return (
            super()
            .get_queryset()
            .select_related("exam", "school_class", "subject")
            .annotate(class_name=F("school_class__name"), subject_name=F("subject__name"))
        )

    def perform_update(self, serializer) -> None:
        services.assert_exam_is_configurable(serializer.instance.exam)
        super().perform_update(serializer)

    def perform_destroy(self, instance) -> None:
        services.assert_exam_is_configurable(instance.exam)
        super().perform_destroy(instance)


class ExamScheduleViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    """`/exam-schedules` — §5.2's sittings.

    **`meta.conflicts` on every write.** A schedule mid-build is allowed to be
    imperfect: §8's exam-staff journey is "resolves the two room clashes the
    checker flags", which requires the clashing state to be storable and the
    whole list to come back at once. `:publish-schedule` is where hard clashes
    become blocking — the same division `timetable`'s draft grid and its
    `:publish` already draw.

    Portal-readable for reads only; see the module docstring.
    """

    permission_classes = PORTAL_READABLE_PERMISSIONS
    queryset = ExamSchedule.objects
    serializer_class = ExamScheduleSerializer
    filterset_class = ExamScheduleFilterSet
    ordering_fields = ["exam_date", "start_time"]
    # `own` is a join through enrollments and the guardian link, not a column
    # here — the model hook owns it and takes precedence over this fallback,
    # which is left None so a mistaken single-column reading cannot apply.
    scope_own_field = None
    scope_campus_field = "section__campus_id"
    required_feature = FEATURE
    required_permission = "exams.schedule.view"
    required_permission_map = {
        "create": "exams.schedule.create",
        "update": "exams.schedule.update",
        "partial_update": "exams.schedule.update",
        "destroy": "exams.schedule.update",
        # Publishing releases a timetable to every student in the tenant and
        # fires §12's announcement. It was missing from this map in review, so
        # it fell back to `required_permission` — the bare *view* key.
        "publish": "exams.schedule.update",
        # Explicit rather than left to the fallback, so the key the clash list
        # needs is visible beside the others.
        "schedule_conflicts": "exams.schedule.view",
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    # **Everything that is not a read.** Written as "read actions are the
    # exception" rather than as a list of writes, because review found `publish`
    # missing from the list-of-writes version — the same privilege-escalation
    # class as PR #42's `:bulk-mark`, in the module whose own docstring warns
    # about it. A new action now defaults to staff-only and has to be named
    # here to become portal-readable, which is the direction that fails safe.
    PORTAL_READABLE_ACTIONS = frozenset({"list", "retrieve"})

    def get_permissions(self):
        """Add `DenyRestrictedPrincipals` to everything except the portal reads.

        DRF resolves `permission_classes` per view, not per action, so a viewset
        serving both a portal read and a staff write has to choose here. See the
        module docstring for why the service check cannot close this alone.

        Defaulting to *staff* and listing the readable actions is deliberate: a
        list of write actions has to be updated every time one is added, and
        forgetting is silent. Forgetting to add a read here is a 403 someone
        reports immediately.
        """
        if self.action in self.PORTAL_READABLE_ACTIONS:
            return super().get_permissions()
        return [permission() for permission in STAFF_PERMISSIONS]

    def get_queryset(self):
        queryset = super().get_queryset().select_related(*services.SCHEDULE_DISPLAY_RELATIONS)
        return services.visible_sittings(self.request.user, queryset=queryset)

    @extend_schema(
        responses={
            201: OpenApiResponse(
                response=ExamScheduleSerializer,
                description=(
                    "The sitting, plus `meta.conflicts`: the exam's whole clash list, each "
                    "an `ExamConflict`, hard findings first."
                ),
            )
        }
    )
    def create(self, request: Request, *args, **kwargs):
        """201 with `meta.conflicts` — a clash list, not a refusal."""
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        services.assert_may_schedule_section(
            user=request.user,
            exam_subject=serializer.validated_data["exam_subject"],
            section=serializer.validated_data["section"],
            permission=route_permission(request, self),
        )
        findings = services.save_schedule_with_conflicts(
            exam_subject=serializer.validated_data["exam_subject"],
            save=partial(self.perform_create, serializer),
        )

        # A bare Response, not ActionResponse.ok: that helper wraps its argument
        # in {"data": ...}, so an already-enveloped payload nests twice.
        # EnvelopeJSONRenderer passes a pre-shaped {"data", "meta"} through and
        # injects request_id — the same shape timetable's slot grid returns.
        return Response({"data": serializer.data, "meta": {"conflicts": findings}}, status=201)

    @extend_schema(
        responses={
            200: OpenApiResponse(
                response=ExamScheduleSerializer,
                description=(
                    "The sitting, plus `meta.conflicts`: the exam's whole clash list, each "
                    "an `ExamConflict`, hard findings first."
                ),
            )
        }
    )
    def update(self, request: Request, *args, **kwargs):
        """200 with `meta.conflicts`, on the same reasoning as `create`."""
        is_partial = kwargs.pop("partial", False)
        instance = self.get_object()
        bound: list[ExamScheduleSerializer] = []

        def validate(current: ExamSchedule) -> ExamSubject:
            # Bound to the row re-read under the lock, never the one read above.
            serializer = ExamScheduleSerializer(
                current,
                data=request.data,
                partial=is_partial,
                context=self.get_serializer_context(),
            )
            serializer.is_valid(raise_exception=True)
            bound.append(serializer)
            exam_subject = serializer.validated_data.get("exam_subject", current.exam_subject)
            section = serializer.validated_data.get("section", current.section)
            # Only a move: an invigilator may edit a sitting whose section they do not teach.
            if (exam_subject.pk, section.pk) != (current.exam_subject_id, current.section_id):
                services.assert_may_schedule_section(
                    user=request.user,
                    exam_subject=exam_subject,
                    section=section,
                    permission=route_permission(request, self),
                )
            return exam_subject

        findings = services.update_schedule(
            schedule=instance, validate=validate, save=lambda: self.perform_update(bound[0])
        )

        return Response({"data": bound[0].data, "meta": {"conflicts": findings}})

    @extend_schema(
        responses={
            200: OpenApiResponse(
                response=ExamScheduleSerializer,
                description=(
                    "The sitting, plus `meta.conflicts`: the exam's whole clash list, each "
                    "an `ExamConflict`, hard findings first."
                ),
            )
        }
    )
    def partial_update(self, request: Request, *args, **kwargs):
        kwargs["partial"] = True
        return self.update(request, *args, **kwargs)

    def perform_destroy(self, instance) -> None:
        """A completed sitting cannot be deleted either.

        `update` already refused one; review found `destroy` falling through to
        the mixin's soft delete with no check, which made DELETE the way around
        a rule PATCH enforced. A completed sitting is a paper students have sat
        — `cancelled` is the state for calling one off, and it keeps the row
        visible to whoever saw it.
        """
        services.delete_schedule(schedule=instance, delete=super().perform_destroy)

    @extend_schema(
        request=None,
        responses={
            200: ExamSchedulePublishSerializer,
            409: OpenApiResponse(description="The exam is past `scheduled`."),
            422: OpenApiResponse(
                description=(
                    "A hard clash (the whole list in `error.meta.conflicts`, each an "
                    "`ExamConflict`), or no sittings to publish."
                )
            ),
        },
    )
    def publish(self, request: Request, pk: str | None = None):
        """`POST /exams/{id}:publish-schedule` — release the timetable (§5.2).

        Routed under `/exams` rather than `/exam-schedules` because it is the
        *exam* that moves state: a schedule is published as a whole, not sitting
        by sitting, and §6 calls it "schedule publish to portals".
        """
        exam = scoped_exam(request, self, pk)
        services.assert_may_publish_schedule(
            user=request.user, permission=route_permission(request, self)
        )
        outcome = services.publish_exam_schedule(exam=exam, actor_id=request.user.pk)
        record_audit(request, "publish", exam, after={"status": outcome["status"]})

        transaction.on_commit(
            lambda: tasks.notify_schedule_published.delay(
                tenant_id=str(request.tenant.pk), exam_id=str(exam.pk)
            )
        )
        return ActionResponse.ok(
            {"status": outcome["status"], "conflicts": outcome["conflicts"]},
            message="Schedule published. Students and guardians have been notified.",
        )

    @extend_schema(
        operation_id="exams_schedule_conflicts_retrieve",
        request=None,
        responses={200: ExamConflictSerializer(many=True)},
    )
    def schedule_conflicts(self, request: Request, pk: str | None = None):
        """The exam's schedule clashes, hard findings first."""
        # The same engine every sitting write and `:publish-schedule` run, so a
        # client opening the schedule sees exactly what publishing would refuse
        # without saving a sitting to learn it. Staff-only: a clash list names
        # rooms, invigilators and other sections, which no portal reader needs.
        exam = scoped_exam(request, self, pk)
        return ActionResponse.ok(conflicts.detect_conflicts(exam=exam))


class AdmitCardViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """`/admit-cards` — §5.3's issued cards.

    **No create or update.** §16 declares a `GET` plus two colon-actions and
    nothing else: a card's number is generated so two students can never share
    one, its file is written by a job, and its status moves through
    `:issue-admit-cards` and `:revoke`. A per-row create would bypass all three.

    Portal-readable for reads only; see the module docstring.
    """

    permission_classes = PORTAL_READABLE_PERMISSIONS
    queryset = AdmitCard.objects
    serializer_class = AdmitCardSerializer
    filterset_class = AdmitCardFilterSet
    search_fields = ["admit_card_no"]
    ordering_fields = ["admit_card_no", "created_at"]
    scope_own_field = None
    scope_campus_field = "student__campus_id"
    required_feature = FEATURE
    required_permission = "exams.admit-card.view"
    required_permission_map = {
        "issue": "exams.admit-card.issue",
        "revoke": "exams.admit-card.issue",
        # A download is a read of one card, so it takes the view key (ADR-0021).
        "download": "exams.admit-card.view",
    }
    http_method_names = ["get", "post", "head", "options"]

    # Read actions named, everything else staff-only — see
    # `ExamScheduleViewSet.get_permissions` for why the set is inverted.
    # `download` is a read: §3 gives a student or guardian their own card, and
    # the record scope on `get_object()` is what keeps it their own.
    PORTAL_READABLE_ACTIONS = frozenset({"list", "retrieve", "download"})

    def get_permissions(self):
        """Add `DenyRestrictedPrincipals` to everything except the portal reads."""
        if self.action in self.PORTAL_READABLE_ACTIONS:
            return super().get_permissions()
        return [permission() for permission in STAFF_PERMISSIONS]

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action == "download":
            # One card and its file; the download names no section.
            return queryset.select_related("file")
        # The student's names ride on the join; their section comes from one
        # `Prefetch` of live enrollments in any status (a closed session's are
        # promoted/graduated), of which the serializer picks the exam's
        # session. Filtered by session per card in Python rather than in the
        # prefetch, because each card's exam names its own.
        return queryset.select_related("student", "exam").prefetch_related(
            Prefetch(
                "student__enrollments",
                queryset=StudentEnrollment.objects.alive().select_related("section"),
                to_attr=ADMIT_CARD_ENROLLMENTS,
            )
        )

    @extend_schema(request=None, responses={202: AdmitCardIssueAcceptedSerializer})
    def issue(self, request: Request, pk: str | None = None):
        """`POST /exams/{id}:issue-admit-cards` — 202 + a job (§16).

        The **rows** are created synchronously so the caller learns immediately
        how many cards this run added, and only the PDFs are deferred: a hall's
        worth of WeasyPrint renders is not work an exam clerk holds a request
        open for (api-architecture.md §2.7).

        Accepts `Idempotency-Key`, because a clerk's double-click on a batch
        action should replay the first answer rather than start a second render
        of three hundred documents.
        """
        exam = scoped_exam(request, self, pk)

        def execute():
            outcome = services.issue_admit_cards(exam=exam, actor_id=request.user.pk)
            job = create_job(
                tenant_id=request.tenant.pk,
                job_type="exams.admit-cards",
                payload={"exam_id": str(exam.pk), "requested_by": str(request.user.pk)},
                actor_id=request.user.pk,
            )
            enqueue_job(job=job, task=tasks.render_admit_cards_task)
            record_audit(request, "issue", exam, after=outcome)
            # The counts are typed `data`, so a client renders its own
            # localised summary rather than this English message.
            return ActionResponse.accepted(
                str(job.pk),
                message="Admit cards queued for rendering.",
                data={"added": outcome["issued"], "existing": outcome["already_issued"]},
            )

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="exams:issue-admit-cards",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(request=AdmitCardRevokeSerializer, responses={200: AdmitCardSerializer})
    def revoke(self, request: Request, pk: str | None = None):
        """`POST /admit-cards/{id}:revoke` — withdraw a card, with a reason (§5.3)."""
        card = get_object_or_404(self.get_queryset(), pk=pk)
        serializer = AdmitCardRevokeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        before = {"status": card.status}

        services.revoke_admit_card(
            card=card, reason=serializer.validated_data["reason"], actor_id=request.user.pk
        )

        record_audit(
            request,
            "update",
            card,
            before=before,
            after={"status": card.status, "revoked_reason": card.revoked_reason},
        )
        return ActionResponse.ok(AdmitCardSerializer(card).data, message="Admit card revoked.")

    @extend_schema(
        request=None,
        responses={
            200: CardDownloadSerializer,
            404: OpenApiResponse(
                description="Not this caller's card, not rendered yet, or revoked."
            ),
        },
    )
    def download(self, request: Request, pk: str | None = None):
        """A short-lived signed link to the admit card's PDF."""
        # Its own action rather than `core/files`' generic `/files/{id}:download`,
        # which any staff role reaches for any file (ADR-0021). `get_object()`
        # runs first, so the record scope decides whose card this caller may
        # fetch (a student their own, a guardian their children's), and a
        # foreign or out-of-scope id is a 404 before any file is touched.
        #
        # 404, not 409, for a card with no usable document: not rendered yet,
        # revoked, or its file retired. All say "nothing for you here", and the
        # file check is `core/files`' `servable_file`, shared with `get_display_url`.
        from core.files.services import get_download_url, servable_file

        card = self.get_object()
        file = servable_file(card.file)
        if file is None or card.status == AdmitCardStatus.REVOKED:
            raise NotFound("This admit card has no document to download.")
        return ActionResponse.ok({"download_url": get_download_url(file)})


class MarksViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """`/marks` — §5.4's entry, read here and written through `:bulk-entry`.

    **Staff-only, every action.** §4 grants no portal role a marks key: a
    student sees *results*, and §5.6 gates those behind publishing. So this
    viewset keeps `STAFF_PERMISSIONS` as a class attribute rather than
    inverting a readable set — there is nothing portal-readable to carve out,
    and pretending otherwise would suggest a portal path that does not exist.

    **No create or update.** §16 declares `GET /marks` plus `:bulk-entry`, and a
    per-row create would bypass the four checks the grid path applies together:
    the entry window, the subject lock, the teacher's allocation, and the
    eligible roll.
    """

    permission_classes = STAFF_PERMISSIONS
    queryset = Marks.objects
    serializer_class = MarksSerializer
    filterset_class = MarksFilterSet
    ordering_fields = ["created_at"]
    # `own` and `assigned` are both joins, not columns here — the model hooks
    # own them and take precedence over these fallbacks, which are left None so
    # a mistaken single-column reading cannot silently apply instead.
    scope_own_field = None
    # `Marks.filter_by_campus` takes precedence: it scopes by the section's campus,
    # as `may_enter_marks` does. This column is only the contract-test fallback.
    scope_campus_field = "student__campus_id"
    required_feature = FEATURE
    required_permission = services.MARKS_VIEW
    required_permission_map = {
        "list": services.MARKS_VIEW,
        "retrieve": services.MARKS_VIEW,
        "grid": services.MARKS_VIEW,
        "progress": services.MARKS_VIEW,
        "bulk_entry": services.MARKS_CREATE,
        "lock": "exams.marks.lock",
        "unlock": "exams.marks.lock",
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("student", "exam_subject__subject")

    @extend_schema(
        parameters=[MarksGridQuerySerializer],
        responses={
            200: OpenApiResponse(
                response=MarksGridEntrySerializer(many=True),
                description=(
                    "The section's active roll in the exam's session, in roll order, each "
                    "student with their `marks` row or null. `meta.exam_subject` carries "
                    "`max_marks`, `pass_marks`, `has_practical` and `practical_max_marks`. "
                    "`meta.writable` says whether `:bulk-entry` would accept this grid now; "
                    "when false, `meta.unwritable_reason` is one of `no_permission`, "
                    "`exam_status`, `locked`, `window_not_open` or `window_closed`, and "
                    "`meta.unwritable_message` is the refusing gate's sentence. An exam-subject "
                    "or section the caller may not read (`services.may_enter_marks`) is a 404."
                ),
            )
        },
    )
    def grid(self, request: Request) -> Response:
        """`GET /marks/grid` — one section's entry grid for one exam-subject."""
        query = MarksGridQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        exam_subject = scoped_exam_subject(request, self, query.validated_data["exam_subject_id"])
        section = get_object_or_404(Section.objects.alive(), pk=query.validated_data["section_id"])
        read = route_permission(request, self)
        # The submit's own key and section gate, so the flag can't drift from `:bulk-entry`.
        write = self.required_permission_map["bulk_entry"]
        teaching = services.marker_teaching(request.user, read, write)
        # Out of the caller's sections reads as absent, like any out-of-scope row.
        if not services.may_enter_marks(
            user=request.user,
            exam_subject=exam_subject,
            section=section,
            permission=read,
            teaching=teaching,
        ):
            raise NotFound
        entries = services.marks_grid(exam_subject=exam_subject, section=section)
        blocked = services.marks_grid_writability(
            user=request.user,
            exam_subject=exam_subject,
            section=section,
            write_permission=write,
            teaching=teaching,
        )
        return Response(
            {
                "data": MarksGridEntrySerializer(entries, many=True).data,
                "meta": {
                    "exam_subject": {
                        "max_marks": str(exam_subject.max_marks),
                        "pass_marks": str(exam_subject.pass_marks),
                        "has_practical": exam_subject.has_practical,
                        "practical_max_marks": (
                            None
                            if exam_subject.practical_max_marks is None
                            else str(exam_subject.practical_max_marks)
                        ),
                    },
                    "writable": blocked is None,
                    "unwritable_reason": blocked[0] if blocked else None,
                    "unwritable_message": blocked[1] if blocked else None,
                },
            }
        )

    @extend_schema(
        request=BulkMarksEntrySerializer, responses={200: BulkMarksEntryResultSerializer}
    )
    def bulk_entry(self, request: Request):
        """`POST /marks:bulk-entry` — one section's grid for one exam-subject (§16).

        Accepts `Idempotency-Key`: §16 calls this an idempotent grid submit, and
        a teacher on a school Wi-Fi genuinely does re-send. The service is an
        upsert either way, so the header buys a replayed *response* rather than
        correctness — which matters because the response carries the counts the
        UI shows.
        """
        serializer = BulkMarksEntrySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        # Under the marks read key and this route's: out of scope is a 404, not a 422 that
        # would say whether the posted section is in the exam-subject's class.
        exam_subject = scoped_exam_subject(
            request, self, str(serializer.validated_data["exam_subject"].pk)
        )

        def execute():
            outcome = services.bulk_enter_marks(
                exam_subject=exam_subject,
                section=serializer.validated_data["section"],
                entries=serializer.validated_data["entries"],
                user=request.user,
                actor_id=request.user.pk,
            )
            record_audit(request, "create", exam_subject, after=outcome)
            return ActionResponse.ok(
                BulkMarksEntryResultSerializer(outcome).data,
                message=(f"{outcome['entered']} entered, {outcome['updated']} updated."),
            )

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="marks:bulk-entry",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(request=None, responses={200: MarksLockResultSerializer})
    def lock(self, request: Request, pk: str | None = None):
        """`POST /exam-subjects/{id}:lock-marks` (§16)."""
        exam_subject = scoped_exam_subject(request, self, pk)
        outcome = services.lock_marks(exam_subject=exam_subject, actor_id=request.user.pk)
        record_audit(request, "lock", exam_subject, after=outcome)
        return ActionResponse.ok(
            outcome,
            message=(
                "Marks were already locked."
                if outcome["already_locked"]
                else f"{outcome['locked_rows']} row(s) locked."
            ),
        )

    @extend_schema(request=None, responses={200: MarksUnlockResultSerializer})
    def unlock(self, request: Request, pk: str | None = None):
        """`POST /exam-subjects/{id}:unlock-marks` (§16).

        Behind `exams.marks.lock`, and audited — §6 asks for both, because
        reopening a window is how a settled mark changes.
        """
        exam_subject = scoped_exam_subject(request, self, pk)
        outcome = services.unlock_marks(exam_subject=exam_subject, actor_id=request.user.pk)
        record_audit(request, "update", exam_subject, after=outcome)
        return ActionResponse.ok(
            outcome,
            message=(
                "Marks were not locked."
                if outcome["already_unlocked"]
                else f"{outcome['unlocked_rows']} row(s) reopened."
            ),
        )

    @extend_schema(responses={200: MarksProgressRowSerializer(many=True)})
    def progress(self, request: Request, pk: str | None = None):
        """`GET /exams/{id}/marks-progress` — §6's missing-entries dashboard.

        One row per exam-subject and section, limited to the sections the
        caller may enter marks for unless their scope is `all`.
        """
        # A plain GET rather than a report `kind`: it is operational, read beside the exam.
        exam = scoped_exam(request, self, pk)
        rows = services.marks_entry_progress(
            exam=exam, user=request.user, permission=route_permission(request, self)
        )
        return ActionResponse.ok(MarksProgressRowSerializer(rows, many=True).data)


class MarksImportViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """`POST /marks-imports` — §9's marks sheet, as 202 + a job.

    A pure job-launcher with no queryset. Record scope applies in the job, which
    narrows the class roll to the students this request's key reaches. The uploaded file is
    handed to the task base64-encoded in the job payload, matching
    `attendance`'s importer — a file small enough to be a marks sheet is small
    enough to carry, and staging it in object storage first would add a failure
    mode between the upload and the parse.
    """

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "exams.marks.import"
    parser_classes = [MultiPartParser]
    serializer_class = MarksImportRequestSerializer

    @extend_schema(request=MarksImportRequestSerializer, responses={202: None})
    def create(self, request: Request):
        import base64

        serializer = MarksImportRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        # Out of the import key's record scope is a 404, as for any exam-subject by id.
        exam_subject = scoped_exam_subject(
            request, self, str(serializer.validated_data["exam_subject"].pk)
        )
        upload = serializer.validated_data["file"]

        # This route's key, checked here and carried to the job, which checks each row's.
        permission = route_permission(request, self)
        services.assert_marker_may_enter_some_section(
            user=request.user, exam_subject=exam_subject, permission=permission
        )
        # A fail-fast only: a clerk importing into a locked subject is told now
        # rather than by polling a job. The job re-checks every row under the
        # exam's and subject's locks (`lock_subject_for_entry`), because this
        # answer is stale by the time the job runs.
        services.assert_exam_accepts_marks(exam_subject.exam)
        services.assert_marks_window_open(exam_subject)

        job = create_job(
            tenant_id=request.tenant.pk,
            job_type="exams.marks-import",
            payload={
                "exam_subject_id": str(exam_subject.pk),
                "filename": upload.name,
                "content_base64": base64.b64encode(upload.read()).decode(),
                "requested_by": str(request.user.pk),
                # The job narrows the class roll to this key's record scope, as an
                # export job reads its rows (core/exports/scope.py).
                SCOPE_PERMISSION: scope_permission_payload(permission),
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=tasks.import_marks_task)
        record_audit(request, "import", exam_subject, after={"job_id": str(job.pk)})
        return ActionResponse.accepted(
            str(job.pk), message="Marks sheet queued. Poll the job for the row-level report."
        )


class ResultViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """`/results` — §5.5's processed outcomes and §5.6's chain.

    **Two narrowings, and they answer different questions.** Record scope
    answers *whose* result a caller may see — `filter_owned_by_user` for a
    student or guardian, `filter_assigned_to_user` for a class teacher. This
    viewset adds *when*: a restricted principal sees `published` rows only,
    because §5.6 makes releasing a separate, permissioned act from computing.
    Conflating the two inside the model hook would put a publishing rule
    somewhere nobody looks for one.

    Portal-readable for reads only. The **readable** actions are named and
    everything else is staff-only, which is PR B's review lesson: a list of
    writes has to be updated whenever one is added, and forgetting is silent.
    """

    permission_classes = PORTAL_READABLE_PERMISSIONS
    queryset = Result.objects
    serializer_class = ResultSerializer
    filterset_class = ResultFilterSet
    ordering_fields = ["percentage", "rank_in_section", "created_at"]
    scope_own_field = None
    scope_campus_field = services.RESULT_CAMPUS_FIELD
    required_feature = FEATURE
    required_permission = services.RESULT_VIEW_KEY
    required_permission_map = {
        "process": "exams.result.create",
        "approve": "exams.result.approve",
        "send_back": "exams.result.approve",
        "publish": "exams.result.publish",
        "withhold": "exams.result.publish",
    }
    http_method_names = ["get", "post", "head", "options"]

    PORTAL_READABLE_ACTIONS = frozenset({"list", "retrieve"})

    def get_permissions(self):
        if self.action in self.PORTAL_READABLE_ACTIONS:
            return super().get_permissions()
        return [permission() for permission in STAFF_PERMISSIONS]

    def get_queryset(self):
        queryset = (
            super()
            .get_queryset()
            .select_related("student", "grade_band", "section", "exam", "exam__term")
        )
        # §5.6's published-only rule for a student or guardian lives in services,
        # so the parent portal reads the same set.
        return services.visible_results(self.request.user, queryset=queryset)

    def get_serializer_context(self) -> dict:
        for_family = is_restricted_principal(self.request.user)
        return {**super().get_serializer_context(), "for_family": for_family}

    @extend_schema(request=None, responses={202: None})
    def process(self, request: Request, pk: str | None = None):
        """`POST /exams/{id}:process-results` — 202 + a job (§16).

        The readiness check runs here *and* in the job. Here it is for the
        clerk — an immediate, readable refusal naming which subjects are
        outstanding. In the job it is what actually holds, because marks can
        change between the request and the worker picking it up.
        """
        exam = scoped_exam(request, self, pk)
        services.assert_exam_is_recomputable(exam)
        processing.assert_ready_to_process(processing.collect(exam=exam))

        def execute():
            job = create_job(
                tenant_id=request.tenant.pk,
                job_type="exams.process-results",
                payload={"exam_id": str(exam.pk), "requested_by": str(request.user.pk)},
                actor_id=request.user.pk,
            )
            enqueue_job(job=job, task=tasks.process_results_task)
            record_audit(request, "create", exam, after={"job_id": str(job.pk)})
            return ActionResponse.accepted(str(job.pk), message="Result processing queued.")

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="exams:process-results",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(request=None, responses={200: ResultsApprovedSerializer})
    def approve(self, request: Request, pk: str | None = None):
        """`POST /exams/{id}:approve-results` — §5.6's gate.

        `assert_approver_is_not_the_processor` lives in `services`, not here:
        the rule is the module's and has to hold for any caller, and §4's
        closing line makes it a property of the results rather than of the
        request.
        """
        exam = scoped_exam(request, self, pk)
        before = {"status": exam.status}
        outcome = services.approve_exam_results(exam=exam, approver_id=request.user.pk)
        record_audit(request, "approve", exam, before=before, after=outcome)
        return ActionResponse.ok(
            ResultsApprovedSerializer(outcome).data,
            message=f"{outcome['approved']} result(s) approved.",
        )

    @extend_schema(request=SendResultsBackSerializer, responses={200: ResultsSentBackSerializer})
    def send_back(self, request: Request, pk: str | None = None):
        """`POST /exams/{id}:send-results-back` — §7.1's "changes requested" edge.

        Not in §16's list; see the module doc's §20 for why it is built anyway.
        Behind the *approve* key, because sending back is the other half of the
        same decision.
        """
        exam = scoped_exam(request, self, pk)
        serializer = SendResultsBackSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        before = {"status": exam.status}

        outcome = services.send_results_back(
            exam=exam,
            actor_id=request.user.pk,
            reason=serializer.validated_data["reason"],
        )

        record_audit(request, "update", exam, before=before, after=outcome)
        return ActionResponse.ok(
            ResultsSentBackSerializer(outcome).data,
            message=f"{outcome['reopened']} result(s) reopened; marks entry is open again.",
        )

    @extend_schema(request=None, responses={200: ResultsPublishedSerializer})
    def publish(self, request: Request, pk: str | None = None):
        """`POST /exams/{id}:publish-results` — §5.6's release.

        §12's notification fires on the rows that actually **transitioned**,
        whose ids are collected before the write and handed to the task. That is
        `attendance`'s review finding applied: publishing is idempotent, so
        notifying on current status would re-send every guardian the same
        message on a re-publish.
        """
        exam = scoped_exam(request, self, pk)
        before = {"status": exam.status}

        # The moved ids come back **from the service**, which collected them
        # under `SELECT ... FOR UPDATE`. Collecting them here first — the
        # original shape — left a window in which two concurrent publishes both
        # read the same approved rows and each scheduled §12's notification for
        # them.
        outcome = services.publish_exam_results(exam=exam, actor_id=request.user.pk)
        record_audit(request, "publish", exam, before=before, after=outcome)

        moved = outcome["published_ids"]
        transaction.on_commit(
            lambda: tasks.notify_results_published.delay(
                tenant_id=str(request.tenant.pk),
                exam_id=str(exam.pk),
                result_ids=moved,
            )
        )
        return ActionResponse.ok(
            ResultsPublishedSerializer(outcome).data,
            message=(
                f"{outcome['published']} result(s) published"
                + (f"; {outcome['withheld']} withheld." if outcome["withheld"] else ".")
            ),
        )

    @extend_schema(request=ResultWithholdSerializer, responses={200: ResultSerializer})
    def withhold(self, request: Request, pk: str | None = None):
        """`POST /results/{id}:withhold` — §5.6's per-student hold."""
        # Through the record scope (L51): a result outside it is a 404.
        result = get_object_or_404(self.get_queryset(), pk=pk)
        serializer = ResultWithholdSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        before = {"outcome": result.outcome}

        # The service re-reads the row under its lock; answer with that one.
        result = services.withhold_result(
            result=result,
            reason=serializer.validated_data["reason"],
            actor_id=request.user.pk,
        )

        record_audit(
            request,
            "update",
            result,
            before=before,
            after={"outcome": result.outcome, "reason": serializer.validated_data["reason"]},
        )
        return ActionResponse.ok(
            ResultSerializer(result, context=self.get_serializer_context()).data,
            message="Result withheld from publication.",
        )


class ReportCardViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    """`/report-cards` — §5.7.

    `PATCH` exists for the two remark fields and nothing else; everything
    structural is set by the generation job. Remarks are writable only while the
    card is a draft, because editing them on a published card would change a
    document a parent already holds without the version changing.

    Portal-readable for reads only, and a restricted principal sees `published`
    cards — the same two-narrowings split `ResultViewSet` documents.
    """

    permission_classes = PORTAL_READABLE_PERMISSIONS
    queryset = ReportCard.objects
    serializer_class = ReportCardSerializer
    filterset_class = ReportCardFilterSet
    ordering_fields = ["created_at", "version"]
    scope_own_field = None
    scope_campus_field = services.RESULT_CAMPUS_FIELD
    required_feature = FEATURE
    required_permission = services.REPORT_CARD_VIEW_KEY
    required_permission_map = {
        # A class teacher writes their remark, a principal theirs; each field's
        # own key is checked in `check_object_permissions` (ADR-0027 amendment).
        "update": AnyOf(REPORT_CARD_CREATE, REPORT_CARD_PUBLISH),
        "partial_update": AnyOf(REPORT_CARD_CREATE, REPORT_CARD_PUBLISH),
        "generate": REPORT_CARD_CREATE,
        "publish": REPORT_CARD_PUBLISH,
        # A download is a read of one card, so it takes the view key (ADR-0021).
        "download": "exams.report-card.view",
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    # `download` is a read: a student or guardian fetches their own published
    # card, and `get_queryset` keeps a restricted principal to published ones.
    PORTAL_READABLE_ACTIONS = frozenset({"list", "retrieve", "download"})

    def get_permissions(self):
        if self.action in self.PORTAL_READABLE_ACTIONS:
            return super().get_permissions()
        return [permission() for permission in STAFF_PERMISSIONS]

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action == "download":
            queryset = queryset.select_related("file")
        else:
            queryset = queryset.select_related("student", "result__section", "result__grade_band")
        # §5.6's published-only rule for a student or guardian lives in services,
        # so the parent portal reads the same set.
        return services.visible_report_cards(self.request.user, queryset=queryset)

    def check_object_permissions(self, request: Request, obj) -> None:
        # After the scoped lookup, so a foreign or out-of-scope card is still a
        # 404; before the serializer, so a refused field writes nothing.
        super().check_object_permissions(request, obj)
        if self.action not in ("update", "partial_update"):
            return
        # Each field's key held for this card, not anywhere (ADR-0031): one spelled
        # check per field so the endpoint contract tests can read the key.
        refused = []
        if "class_teacher_remarks" in request.data and not self.holds_key_for_row(
            request.user, REPORT_CARD_CREATE, obj
        ):
            refused.append("class_teacher_remarks")
        if "principal_remarks" in request.data and not self.holds_key_for_row(
            request.user, REPORT_CARD_PUBLISH, obj
        ):
            refused.append("principal_remarks")
        if refused:
            raise PermissionDenied(
                {field: f"You do not have permission to write {field}." for field in refused}
            )

    def perform_update(self, serializer) -> None:
        # Re-read under its lock, through the caller's scope (L203): a publish that commits
        # after the first read must refuse this write, not be overwritten by it.
        serializer.instance = get_object_or_404(
            self.get_queryset().select_for_update(of=("self",)), pk=serializer.instance.pk
        )
        if serializer.instance.status == ReportCardStatus.PUBLISHED:
            raise Conflict(
                "This report card is published. Regenerate it to issue a new version with "
                "different remarks."
            )
        super().perform_update(serializer)

    @extend_schema(request=None, responses={202: None})
    def generate(self, request: Request, pk: str | None = None):
        """`POST /exams/{id}:generate-report-cards` — 202 + a job (§16)."""
        exam = scoped_exam(request, self, pk)
        services.assert_report_cards_are_generatable(exam)

        def execute():
            job = create_job(
                tenant_id=request.tenant.pk,
                job_type="exams.report-cards",
                payload={"exam_id": str(exam.pk), "requested_by": str(request.user.pk)},
                actor_id=request.user.pk,
            )
            enqueue_job(job=job, task=tasks.generate_report_cards_task)
            record_audit(request, "create", exam, after={"job_id": str(job.pk)})
            return ActionResponse.accepted(str(job.pk), message="Report card generation queued.")

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="exams:generate-report-cards",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(request=None, responses={200: ReportCardsPublishedSerializer})
    def publish(self, request: Request, pk: str | None = None):
        """`POST /exams/{id}:publish-report-cards` — release them to the portals.

        §12's notification fires on the cards that actually moved, whose ids are
        collected before the write — the same transition-not-state rule
        `:publish-results` follows.
        """
        exam = scoped_exam(request, self, pk)

        outcome = services.publish_report_cards(exam=exam, actor_id=request.user.pk)
        record_audit(request, "publish", exam, after=outcome)

        # From the service, under its lock — see `:publish-results`.
        moved = outcome["published_ids"]
        transaction.on_commit(
            lambda: tasks.notify_report_cards_ready.delay(
                tenant_id=str(request.tenant.pk), exam_id=str(exam.pk), card_ids=moved
            )
        )
        return ActionResponse.ok(
            ReportCardsPublishedSerializer(outcome).data,
            message=f"{outcome['published']} report card(s) published.",
        )

    @extend_schema(
        request=None,
        responses={
            200: CardDownloadSerializer,
            404: OpenApiResponse(
                description="Not this caller's card, not published to them, or not rendered."
            ),
        },
    )
    def download(self, request: Request, pk: str | None = None):
        """A short-lived signed link to the report card's PDF."""
        # The admit card's `:download` shape (ADR-0021): `get_object()` applies
        # the record scope and, for a student or guardian, the published-only
        # narrowing, so anything else is a 404 before a file is touched. A card
        # with no usable document (not rendered, or its file not ready or
        # retired) is a 404 too, through the same `servable_file` check.
        from core.files.services import get_download_url, servable_file

        card = self.get_object()
        file = servable_file(card.file)
        if file is None:
            raise NotFound("This report card has no document to download.")
        return ActionResponse.ok({"download_url": get_download_url(file)})


class QuestionBankViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    """`/question-banks` — §5.8.

    Staff-only, every action: §4 grants no portal role a question-bank key, and
    a bank holds answer keys. So this keeps `STAFF_PERMISSIONS` as a class
    attribute rather than inverting a readable set — there is nothing
    portal-readable to carve out, and pretending otherwise would suggest a
    portal path that does not exist.
    """

    permission_classes = STAFF_PERMISSIONS
    queryset = QuestionBank.objects
    serializer_class = QuestionBankSerializer
    filterset_class = QuestionBankFilterSet
    search_fields = ["name", "description"]
    # Page numbers, not a cursor: one school's banks, which a reader navigates
    # by position. api-architecture.md §2.4.
    pagination_class = PageNumberPagination
    ordering_fields = ["name", "created_at"]
    # QuestionBank.Meta.ordering, declared on the view because the
    # `question_count` GROUP BY drops the model's; the ordering filter appends
    # `pk`, since names repeat across subjects.
    ordering = ["name"]
    scope_campus_field = None
    required_feature = FEATURE
    required_permission = "exams.question-bank.view"
    required_permission_map = {
        "create": "exams.question-bank.create",
        "update": "exams.question-bank.update",
        "partial_update": "exams.question-bank.update",
        "destroy": "exams.question-bank.delete",
        "assemble_paper": "exams.question-bank.update",
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        return (
            super()
            .get_queryset()
            .select_related("subject", "school_class")
            .annotate(question_count=Count("questions", filter=Q(questions__deleted_at=None)))
        )

    def perform_create(self, serializer) -> None:
        services.assert_creator_teaches_bank_subject(
            user=self.request.user,
            subject=serializer.validated_data["subject"],
            permission=route_permission(self.request, self),
        )
        super().perform_create(serializer)

    def perform_update(self, serializer) -> None:
        # A PATCH that leaves the subject alone (omitted or re-sent) keeps a bank the caller
        # can already see.
        subject = serializer.validated_data.get("subject")
        if subject is not None and subject.pk != serializer.instance.subject_id:
            services.assert_creator_teaches_bank_subject(
                user=self.request.user,
                subject=subject,
                permission=route_permission(self.request, self),
            )
        super().perform_update(serializer)

    @extend_schema(
        request=AssemblePaperSerializer,
        responses={
            202: OpenApiResponse(
                response=PaperAssemblyAcceptedSerializer,
                description=(
                    "A job resource; poll GET /jobs/{id}. Its `result` is "
                    "`{result_file_id, questions, total_marks}`."
                ),
            ),
            422: OpenApiResponse(
                description=(
                    "A shortfall: `error.meta.sections` lists each section it cannot fill as "
                    "`{index, difficulty, topic, requested, available}`."
                )
            ),
        },
    )
    def assemble_paper(self, request: Request, pk: str | None = None):
        """`POST /question-banks/{id}:assemble-paper` — 202 + a job rendering a paper PDF (§16).

        The job's `result` is `{result_file_id, questions, total_marks}`: the
        paper's file id, the number of questions used, and the total marks as a
        decimal string. The blueprint is checked before a job is created, and a
        blueprint the bank's approved questions cannot fill is a 422 listing
        every short section in `error.meta.sections`.
        """
        # Every shortfall is reported at once: a teacher whose blueprint asks
        # for eight hard questions from a bank holding three needs to know that
        # about each section of the paper, not to fix one and resubmit.
        bank = get_object_or_404(self.get_queryset(), pk=pk)
        serializer = AssemblePaperSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        sections = serializer.validated_data["sections"]

        shortfalls = services.assert_blueprint_is_satisfiable(bank=bank, sections=sections)
        if shortfalls:
            raise DomainRuleViolation(
                f"{len(shortfalls)} section(s) of this blueprint cannot be filled from the "
                "bank's approved questions.",
                meta={"sections": shortfalls},
            )

        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=PAPER_JOB,
            payload={
                "question_bank_id": str(bank.pk),
                "title": serializer.validated_data["title"],
                # Decimals are not JSON, and a job payload is JSONB.
                "sections": [
                    {
                        **section,
                        "marks_each": (
                            str(section["marks_each"])
                            if section.get("marks_each") is not None
                            else None
                        ),
                    }
                    for section in sections
                ],
                "requested_by": str(request.user.pk),
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=tasks.assemble_paper_task)
        record_audit(request, "generate", bank, after={"job_id": str(job.pk)})
        return ActionResponse.accepted(str(job.pk), message="Paper assembly queued.")


class QuestionPaperDownloadViewSet(JobFileDownloadViewSet):
    """`POST /question-papers/{job_id}:download`."""

    permission_classes = STAFF_PERMISSIONS
    job_type = PAPER_JOB
    file_purpose = uploads.EXAM_PAPER.key
    required_feature = FEATURE
    required_permission = "exams.question-bank.view"
    required_permission_map = {"download": "exams.question-bank.update"}

    def assert_still_allowed(self, job: BackgroundJob) -> None:
        """A teacher moved off the subject loses its papers with its bank."""
        super().assert_still_allowed(job)
        scoped_question_bank(self.request, self, job.payload.get("question_bank_id"))


class QuestionViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    """`/question-banks/{bank_id}/questions` — §5.8's questions.

    Nested under their bank for the reason grade bands are: a question is
    meaningless apart from its bank, and the blueprint reasons about a bank's
    whole pool — so the bank belongs in the URL rather than the body.
    """

    permission_classes = STAFF_PERMISSIONS
    queryset = Question.objects
    serializer_class = QuestionSerializer
    filterset_class = QuestionFilterSet
    search_fields = ["question_text", "topic"]
    ordering_fields = ["created_at", "usage_count", "difficulty"]
    scope_campus_field = None
    required_feature = FEATURE
    required_permission = "exams.question-bank.view"
    required_permission_map = {
        "create": "exams.question-bank.create",
        "update": "exams.question-bank.update",
        "partial_update": "exams.question-bank.update",
        "destroy": "exams.question-bank.delete",
        "approve": "exams.question.approve",
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_bank(self) -> QuestionBank:
        # Through the bank's record scope (L51): a foreign bank, or one outside
        # an `assigned` teacher's subjects, is a 404, never a 403 (invariant 2).
        return scoped_question_bank(self.request, self, self.kwargs["bank_pk"])

    def get_queryset(self):
        return super().get_queryset().filter(question_bank=self.get_bank())

    def perform_create(self, serializer) -> None:
        instance = serializer.save(
            tenant=self.request.tenant,
            question_bank=self.get_bank(),
            created_by=self.request.user.pk,
            updated_by=self.request.user.pk,
        )
        record_audit(self.request, "create", instance, after=serializer.data)

    @extend_schema(request=None, responses={200: QuestionSerializer})
    def approve(self, request: Request, bank_pk: str | None = None, pk: str | None = None):
        """`POST /questions/{id}:approve` — §7.2's gate.

        AGENTS.md invariant 5 in one endpoint: no AI output reaches a student
        without a permission-gated human approval, and `approved_by` is what
        makes that auditable rather than merely asserted.
        """
        question = get_object_or_404(self.get_queryset(), pk=pk)
        before = {"is_approved": question.is_approved}

        services.approve_question(question=question, actor_id=request.user.pk)

        record_audit(request, "approve", question, before=before, after={"is_approved": True})
        return ActionResponse.ok(
            QuestionSerializer(question).data, message="Question approved for use."
        )


class ExamReportView(TenantScopedViewSetMixin, APIView):
    """`GET/POST /reports/exam-summary` — §13's six reports.

    One `kind`-parameterised endpoint rather than six routes, matching
    `attendance`'s report view: the shape of the response differs per kind but
    the *contract* — scoped rows, inline under a ceiling, a job above it —
    does not, and six routes would be six places to keep that consistent.

    `GET` serves inline; `POST` queues an export in any of the three formats
    `core.exports.tabular` renders. The `POST` needs the export key, not the
    view key: §4 lists `exams.result.export` separately.
    """

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "exams.result.view"
    required_permission_map = {"post": "exams.result.export"}
    serializer_class = ExamReportQuerySerializer

    @extend_schema(
        parameters=[ExamReportQuerySerializer],
        responses={
            200: OpenApiResponse(
                response=EXAM_REPORT_ROWS,
                description="The report's rows, each carrying the report's `kind`.",
            ),
            202: OpenApiResponse(description="Too many rows to serve inline; a job resource."),
        },
    )
    def get(self, request: Request) -> Response:
        """Inline under the ceiling, 202 + a job above it (api-architecture §2.7).

        `build_report_rows` is asked for one row *more* than the ceiling, so the
        decision costs one extra row rather than the whole report. Checking
        after building it is precisely the cost the 202 pattern exists to avoid
        — the mistake `attendance`'s review caught in the same place.
        """
        serializer = ExamReportQuerySerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        exam = serializer.validated_data.get("exam")
        permission = route_permission(request, self)

        kind = serializer.validated_data["kind"]
        rows = services.build_report_rows(
            kind=kind,
            exam_id=exam.pk if exam is not None else None,
            user=request.user,
            permission=permission,
            limit=services.SYNCHRONOUS_REPORT_ROW_LIMIT + 1,
        )
        if len(rows) > services.SYNCHRONOUS_REPORT_ROW_LIMIT:
            # Queued under this GET's view key, so the file holds what it would have shown.
            return self._queue_export(
                request,
                permission=permission,
                kind=kind,
                exam=exam,
                fmt=serializer.validated_data["format"],
                message=(
                    "This report is too large to return inline; it is being exported instead."
                ),
            )
        # PolymorphicProxySerializer documents the rows; this dict serializes them (ADR-0022).
        typed = REPORT_ROW_SERIALIZERS[kind]([{**row, "kind": kind} for row in rows], many=True)
        return ActionResponse.ok(typed.data)

    @extend_schema(request=ExamReportQuerySerializer, responses={202: None})
    def post(self, request: Request) -> Response:
        """Queue an export, whatever the size (§16, §13)."""
        serializer = ExamReportQuerySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return self._queue_export(
            request,
            permission=route_permission(request, self),
            kind=serializer.validated_data["kind"],
            exam=serializer.validated_data.get("exam"),
            fmt=serializer.validated_data["format"],
            message="Report queued; poll the job for the file.",
        )

    def _queue_export(
        self,
        request: Request,
        *,
        permission: str | AnyOf,
        kind: str,
        exam,
        fmt: str,
        message: str,
    ):
        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=REPORT_EXPORT_JOB,
            payload={
                "kind": kind,
                "exam_id": str(exam.pk) if exam is not None else None,
                "format": fmt,
                # The requester, so the job can rebuild the *same* record scope.
                # A report is read as authoritative, and an export must not
                # widen what its requester could see inline.
                "requested_by": str(request.user.pk),
                # Under the key this request was admitted on (core/exports/scope.py).
                SCOPE_PERMISSION: scope_permission_payload(permission),
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=tasks.export_exam_report_task)
        record_audit(request, "export", job)
        return ActionResponse.accepted(str(job.pk), message=message)


class ExamReportDownloadViewSet(JobFileDownloadViewSet):
    """`POST /exam-report-exports/{job_id}:download`.

    Under the view key: a read too large to return inline queues the same job as an export.
    """

    permission_classes = STAFF_PERMISSIONS
    job_type = REPORT_EXPORT_JOB
    file_purpose = uploads.RESULT_EXPORT.key
    required_feature = FEATURE
    required_permission = "exams.result.view"
    required_permission_map = {"download": "exams.result.view"}
