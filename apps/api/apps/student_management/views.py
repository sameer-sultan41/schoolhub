"""HTTP layer for the student-management module.

Thin by design: every rule that needs to look at more than the request body
lives in ``services``. See core.api.viewsets.TenantScopedViewSetMixin for what
`queryset = Student.objects` (the manager, never `.all()`) buys, and for why
`required_feature` is checked before `required_permission`.
"""

from __future__ import annotations

import base64
from typing import TYPE_CHECKING

from django.db import transaction
from django.db.models import F, QuerySet
from django.http import Http404
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import (
    OpenApiResponse,
    PolymorphicProxySerializer,
    extend_schema,
    extend_schema_view,
)
from rest_framework import mixins, serializers, viewsets
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response

if TYPE_CHECKING:
    from rest_framework.request import Request

    from apps.school_organization.models import Section

from apps.school_organization.services import SECTION_SCOPE
from apps.student_management import exit_hooks, uploads
from apps.student_management.filters import StudentFilterSet, StudentTransferFilterSet
from apps.student_management.guardians import services as guardian_services
from apps.student_management.models import (
    EmergencyContact,
    Guardian,
    Student,
    StudentDocument,
    StudentGuardian,
    StudentTransfer,
)
from apps.student_management.portal_accounts.serializers import (
    PortalInviteResponseSerializer,
    StudentInviteRequestSerializer,
)
from apps.student_management.portal_accounts.services import (
    invite_to_portal,
    portal_status_of,
    with_portal_status,
)
from apps.student_management.serializers import (
    STUDENT_UPDATE,
    STUDENT_VIEW,
    ChangeSectionRequestSerializer,
    DocumentVerifyRequestSerializer,
    EmergencyContactSerializer,
    EnrollmentHistoryEventSerializer,
    EnrollRequestSerializer,
    GuardianSerializer,
    IdCardGenerateRequestSerializer,
    StudentDocumentSerializer,
    StudentEnrollmentSerializer,
    StudentGuardianSerializer,
    StudentImportRequestSerializer,
    StudentSerializer,
    StudentTransferSerializer,
    TransferCompleteRequestSerializer,
    TransferHistoryEventSerializer,
    WithdrawRequestSerializer,
)
from apps.student_management.services import (
    STUDENT_SCOPE,
    active_enrollment,
    add_emergency_contact,
    add_student_document,
    approve_transfer,
    build_history,
    complete_transfer,
    create_student,
    enroll_student,
    link_guardian,
    lock_loaded_student,
    lock_student_for_delete,
    reject_transfer,
    request_transfer,
    sync_student_portal_accounts,
    update_guardian_link,
    verify_document,
    withdraw_student,
)
from apps.student_management.services import (
    change_section as change_section_service,
)
from apps.student_management.tasks import (
    export_students_task,
    generate_id_cards_task,
    import_students_task,
)
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantModelViewSet, TenantScopedViewSetMixin
from core.files.serializers import AttachmentDownloadSerializer
from core.idempotency.services import replay_or_execute
from core.imports.tabular import count_rows, read_import_file
from core.jobs.downloads import JobFileDownloadViewSet
from core.jobs.services import create_job, enqueue_job
from core.rbac.permissions import holds_key_for, route_permission, scope_queryset
from core.tenancy.quotas import QUOTA_EXCEEDED_RESPONSE, assert_room

STUDENT_EXPORT_JOB = "export.students"
ID_CARDS_JOB = "id-cards.generate"

# The key that lets a withdrawal waive outstanding clearance (`withdraw`).
WITHDRAWAL_APPROVE = "students.withdrawal.approve"
# `:invite` on a guardian or a student (ADR-0033).
PORTAL_INVITE = "students.portal-account.invite"
_INVITE_CONFLICTS = OpenApiResponse(
    description="portal_disabled, email_in_use, not_eligible or already_active"
)

# PolymorphicProxySerializer is annotation-only (no real to_representation) —
# the actual runtime dispatch for `history` below is this plain dict lookup. Explicitly
# typed: an untyped dict literal of two different serializer classes widens the value type
# enough that mypy loses `.data` on the instance built from it.
_HISTORY_EVENT_SERIALIZERS: dict[str, type[serializers.Serializer]] = {
    "enrollment": EnrollmentHistoryEventSerializer,
    "transfer": TransferHistoryEventSerializer,
}


@extend_schema_view(
    create=extend_schema(responses={201: StudentSerializer, 409: QUOTA_EXCEEDED_RESPONSE}),
    destroy=extend_schema(
        responses={
            204: None,
            409: OpenApiResponse(
                description="conflict: another module still has a claim on this student, "
                "such as an unreturned library book."
            ),
        }
    ),
)
class StudentViewSet(TenantModelViewSet):
    """Student master records (module doc §5.1-2)."""

    # Page numbers: a roll is navigated by position — jump to the last page, back to
    # page 3 — which a cursor cannot report. A school's roll is bounded, so the COUNT
    # each page pays for is over one tenant's indexed rows. api-architecture.md §2.4.
    pagination_class = PageNumberPagination
    queryset = Student.objects
    serializer_class = StudentSerializer
    filterset_class = StudentFilterSet
    search_fields = ["first_name", "last_name", "preferred_name", "admission_number"]
    # Every column the roll renders. Five are index-backed for a tenant: `last_name`
    # leads `students_tenant_name_idx`, `status` has `students_tenant_status_idx`,
    # `admission_date` has `students_tenant_admitted_idx`, `admission_number` has the
    # partial unique index (and the list is already filtered to `deleted_at IS NULL`,
    # which is that index's own condition), and `created_at` is indexed on its own.
    #
    # The rest table-scan the tenant's roll and sort it in memory: `first_name` is the
    # second column of the name index, never a prefix; `date_of_birth` has no index;
    # `campus_name` and `house_name` are joined. Bounded by one school's roll, which is
    # why they are offered at all — revisit if a tenant's roll outgrows an in-memory
    # sort. `house_name` is nullable (a student need not be in a house), so those rows
    # land last ascending, first descending.
    ordering_fields = [
        "last_name",
        "first_name",
        "admission_number",
        "admission_date",
        "status",
        "date_of_birth",
        "campus_name",
        "house_name",
        "created_at",
    ]
    #: Entries in ordering_fields that are annotations from get_queryset, not model
    #: fields — tests/test_endpoint_contracts.py cannot resolve these against the model.
    ordering_annotations = ("campus_name", "house_name")
    # Student.Meta.ordering. Declared here too because DRF's ordering filter reads the
    # *view's* default, not the model's, and a list with no view default lets the
    # paginator page an unordered result.
    ordering = ["last_name", "first_name"]
    # From `STUDENT_SCOPE`, which every other read of a student row also passes.
    scope_own_field = STUDENT_SCOPE["own_field"]
    scope_campus_field = STUDENT_SCOPE["campus_field"]
    scope_campus_allows_null = STUDENT_SCOPE["campus_allows_null"]
    required_feature = "module.students"
    required_permission = STUDENT_VIEW
    required_permission_map = {
        "create": "students.student.create",
        "update": STUDENT_UPDATE,
        "partial_update": STUDENT_UPDATE,
        "destroy": "students.student.delete",
        "enroll": "students.enrollment.enroll",
        "change_section": "students.enrollment.update",
        "withdraw": "students.student.withdraw",
        "invite": PORTAL_INVITE,
    }
    # §16 declares no PUT — additive edits are PATCH; a full replace is not part
    # of the documented contract.
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        """Campus and house are annotated so they can be sorted without a `__`.

        This is the viewset where the `SELECT DISTINCT` hazard is least theoretical:
        both ``Student.filter_owned_by_user`` (a guardian's children) and
        ``filter_assigned_to_user`` (a class teacher's section) end in ``.distinct()``,
        and Postgres refuses ``SELECT DISTINCT`` with an ``ORDER BY`` on a joined
        column that is not in the select list. `campus__name` in `ordering_fields`
        would therefore work for an admin and 500 for a class teacher. An annotation
        is in the select list; the alias is safe for both.

        ``select_related`` is what keeps this to the three joins the serializer already
        needed (campus, house, photo_file) rather than one query per row.
        """
        return self._with_display_fields(super().get_queryset())

    @staticmethod
    def _with_display_fields(queryset: QuerySet[Student]) -> QuerySet[Student]:
        """The joins and annotations the serializer reads."""
        return with_portal_status(
            queryset.select_related("campus", "house", "photo_file").annotate(
                campus_name=F("campus__name"), house_name=F("house__name")
            )
        )

    def _may_override_capacity(self, user, student: Student, section: Section) -> bool:
        """§11's capacity override: `students.student.update`, held for both rows it touches.

        The student is the row being written, and the section is the one whose capacity
        is exceeded, so the key's own scope must reach both. Neither the route's action
        key nor the key held for another campus lends it (auth-and-rbac.md §2.3). The
        section is read under `SectionViewSet`'s scope settings (`SECTION_SCOPE`).
        """
        return self.holds_key_for_row(user, STUDENT_UPDATE, student) and holds_key_for(
            user, STUDENT_UPDATE, section, **SECTION_SCOPE
        )

    def perform_create(self, serializer) -> None:
        """Delegate to the service so the API, the importer and Celery jobs agree.

        Bypasses ``ModelSerializer.save()`` entirely: admission-number
        allocation needs its own transaction boundary and a duplicate check that
        a plain ``serializer.save()`` cannot express, so this mirrors
        ``ClassSubjectViewSet.perform_create`` in school_organization.
        """
        from core.audit.services import record_audit

        data = serializer.validated_data
        serializer.instance = create_student(
            campus=data["campus"],
            house=data.get("house"),
            admission_date=data["admission_date"],
            date_of_birth=data["date_of_birth"],
            first_name=data["first_name"],
            last_name=data["last_name"],
            preferred_name=data.get("preferred_name"),
            gender=data["gender"],
            photo_file=data.get("photo_file"),
            blood_group=data.get("blood_group"),
            nationality=data.get("nationality"),
            religion=data.get("religion"),
            previous_school=data.get("previous_school"),
            medical_notes=data.get("medical_notes"),
            address=data.get("address"),
            custom_fields=data.get("custom_fields"),
            actor_id=self.request.user.pk,
            tenant_id=self.request.tenant.pk,
        )
        record_audit(self.request, "create", serializer.instance, after=serializer.data)

    @extend_schema(
        summary="Enroll a student into a session/class/section",
        request=EnrollRequestSerializer,
        responses={200: StudentEnrollmentSerializer},
    )
    def enroll(self, request, pk=None) -> Response:
        student = self.get_object()
        payload = EnrollRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        data = payload.validated_data

        def execute() -> Response:
            from core.audit.services import record_audit

            enrollment = enroll_student(
                student=student,
                academic_session=data["academic_session"],
                school_class=data["school_class"],
                section=data["section"],
                enrollment_date=data["enrollment_date"],
                roll_number=data.get("roll_number"),
                capacity_override_reason=data.get("capacity_override_reason"),
                # Read only when an override is asked for, as the service reads it.
                actor_has_capacity_override=bool(data.get("capacity_override_reason"))
                and self._may_override_capacity(request.user, student, data["section"]),
                actor_id=request.user.pk,
                tenant_id=request.tenant.pk,
            )
            after = StudentEnrollmentSerializer(enrollment).data
            audit_extra = (
                {"capacity_override_reason": data["capacity_override_reason"]}
                if data.get("capacity_override_reason")
                else {}
            )
            record_audit(request, "enroll", enrollment, after={**after, **audit_extra})
            return ActionResponse.ok(after, message="Student enrolled.", status=201)

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="students:enroll",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(
        summary="Change a student's section allocation",
        request=ChangeSectionRequestSerializer,
        responses={200: StudentEnrollmentSerializer},
    )
    def change_section(self, request, pk=None) -> Response:
        student = self.get_object()
        payload = ChangeSectionRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        data = payload.validated_data

        enrollment = active_enrollment(student)
        if enrollment is None:
            raise Http404

        def execute() -> Response:
            from core.audit.services import record_audit

            before = StudentEnrollmentSerializer(enrollment).data
            updated = change_section_service(
                enrollment=enrollment,
                section=data["section"],
                roll_number=data.get("roll_number"),
                capacity_override_reason=data.get("capacity_override_reason"),
                actor_has_capacity_override=bool(data.get("capacity_override_reason"))
                and self._may_override_capacity(request.user, student, data["section"]),
                actor_id=request.user.pk,
            )
            after = StudentEnrollmentSerializer(updated).data
            audit_extra = (
                {"capacity_override_reason": data["capacity_override_reason"]}
                if data.get("capacity_override_reason")
                else {}
            )
            record_audit(
                request, "change-section", updated, before=before, after={**after, **audit_extra}
            )
            return ActionResponse.ok(after, message="Section changed.")

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="students:change-section",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(
        summary="Withdraw a student",
        request=WithdrawRequestSerializer,
        responses={200: StudentSerializer},
    )
    def withdraw(self, request, pk=None) -> Response:
        student = self.get_object()
        payload = WithdrawRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        data = payload.validated_data

        def execute() -> Response:
            from core.audit.services import record_audit

            lock_loaded_student(student)
            # Read again under the lock: the row, or the caller's reach to it, may have changed.
            current = self.get_object()
            before = self.get_serializer(current).data
            withdrawn = withdraw_student(
                student=current,
                reason=data["reason"],
                effective_date=data["effective_date"],
                waive_clearance=data.get("waive_clearance", False),
                # Held for this student, and read only when a waiver is asked for.
                actor_has_withdrawal_approval=data.get("waive_clearance", False)
                and self.holds_key_for_row(request.user, WITHDRAWAL_APPROVE, current),
                actor_id=request.user.pk,
            )
            # Re-read: the row's `portal_status` annotation predates the deactivation. Not through
            # the caller's scope, since the withdrawal ends what `assigned` reaches a student by.
            withdrawn = self._with_display_fields(Student.objects.alive()).get(pk=withdrawn.pk)
            after = self.get_serializer(withdrawn).data
            record_audit(
                request,
                "withdraw",
                withdrawn,
                before=before,
                after={**after, "reason": data["reason"]},
            )
            return ActionResponse.ok(after, message="Student withdrawn.")

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="students:withdraw",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(
        summary="Invite this student to the portal by email, or resend their invitation",
        request=StudentInviteRequestSerializer,
        responses={200: PortalInviteResponseSerializer, 409: _INVITE_CONFLICTS},
    )
    def invite(self, request, pk=None) -> Response:
        student = self.get_object()
        payload = StudentInviteRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)

        def execute() -> Response:
            invite_to_portal(
                person=student, actor_id=request.user.pk, email=payload.validated_data["email"]
            )
            return _invite_response(request, student)

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="students:invite",
            request_data=request.data,
            execute=execute,
        )

    @transaction.atomic
    def perform_destroy(self, instance: Student) -> None:
        """Soft-delete, then end the memberships and portal accounts that hung on this student."""
        lock_loaded_student(instance)
        # Read again under the lock: the caller's reach to the row may have changed.
        instance = self.get_object()
        lock_student_for_delete(instance)
        super().perform_destroy(instance)
        exit_hooks.run_exit_handlers(student_id=instance.pk, actor_id=self.request.user.pk)
        sync_student_portal_accounts(student_id=instance.pk, actor_id=self.request.user.pk)

    @extend_schema(
        summary="Assemble a student's chronological history",
        responses=PolymorphicProxySerializer(
            component_name="StudentHistoryEvent",
            serializers=_HISTORY_EVENT_SERIALIZERS,
            resource_type_field_name="type",
            many=True,
        ),
    )
    def history(self, request, pk=None) -> Response:
        student = self.get_object()
        events = build_history(student)
        serialized = [_HISTORY_EVENT_SERIALIZERS[event["type"]](event).data for event in events]
        return ActionResponse.ok(serialized)


class GuardianViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    """Guardian persons (module doc §16). No destroy — a guardian with no

    remaining student links simply stops appearing in any student's roster;
    hard removal is a retention operation, not documented as an API action.
    """

    queryset = Guardian.objects
    serializer_class = GuardianSerializer
    search_fields = ["first_name", "last_name", "phone", "email"]
    ordering_fields = ["last_name", "created_at"]
    required_feature = "module.students"
    required_permission = "students.guardian.view"
    required_permission_map = {
        "create": "students.guardian.create",
        "update": "students.guardian.update",
        "partial_update": "students.guardian.update",
        "invite": PORTAL_INVITE,
    }
    # `:invite` finds the guardian under its own key's scope alone, so a role holding the
    # invite key without `students.guardian.view` can still invite.
    scope_read_exempt_actions = frozenset({"invite"})
    # A guardian has no campus of its own; scope through the students they are
    # linked to (`GUARDIAN_SCOPE`). distinct() because that traversal is one-to-many.
    scope_own_field = guardian_services.GUARDIAN_SCOPE["own_field"]
    scope_campus_field = guardian_services.GUARDIAN_SCOPE["campus_field"]
    scope_campus_allows_null = guardian_services.GUARDIAN_SCOPE["campus_allows_null"]

    def get_queryset(self):
        return with_portal_status(super().get_queryset().select_related("photo_file").distinct())

    def perform_create(self, serializer) -> None:
        """The serializer validates; `create_guardian` writes (one path, with D11's handoff)."""
        from core.audit.services import record_audit

        data = serializer.validated_data
        serializer.instance = guardian_services.create_guardian(
            first_name=data["first_name"],
            last_name=data["last_name"],
            phone=data["phone"],
            email=data.get("email"),
            alt_phone=data.get("alt_phone"),
            occupation=data.get("occupation"),
            employer=data.get("employer"),
            national_id=data.get("national_id"),
            photo_file=data.get("photo_file"),
            address=data.get("address"),
            custom_fields=data.get("custom_fields"),
            actor_id=self.request.user.pk,
            tenant_id=self.request.tenant.pk,
        )
        record_audit(self.request, "create", serializer.instance, after=serializer.data)

    @extend_schema(
        summary="Invite this guardian to the portal at their email on file, or resend",
        request=None,
        responses={200: PortalInviteResponseSerializer, 409: _INVITE_CONFLICTS},
    )
    def invite(self, request, pk=None) -> Response:
        guardian = self.get_object()

        def execute() -> Response:
            invite_to_portal(person=guardian, actor_id=request.user.pk)
            return _invite_response(request, guardian)

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="guardians:invite",
            request_data=request.data,
            execute=execute,
        )


def _invite_response(request: Request, person: Guardian | Student) -> Response:
    """`{data: {portal_status}}`, read after the invite, and the audit row."""
    from core.audit.services import record_audit

    portal_status = portal_status_of(person)
    record_audit(request, "invite", person, after={"portal_status": portal_status})
    return ActionResponse.ok({"portal_status": portal_status}, message="Invitation sent.")


class StudentGuardianViewSet(
    TenantScopedViewSetMixin,
    mixins.RetrieveModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    """Top-level access to a single link, for `PATCH /student-guardians/{id}`

    (module doc §16: "link flags updatable via PATCH /api/v1/student-guardians/{id}").
    Creation happens only through the nested `StudentGuardianLinkViewSet` below,
    where the student is unambiguous from the URL.
    """

    queryset = StudentGuardian.objects
    serializer_class = StudentGuardianSerializer
    required_feature = "module.students"
    required_permission = "students.guardian.view"
    required_permission_map = {
        "update": "students.guardian.update",
        "partial_update": "students.guardian.update",
    }
    scope_campus_field = "student__campus_id"

    def perform_update(self, serializer) -> None:
        """Route every link change through `update_guardian_link`, never a bare save.

        Promoting to primary must demote the incumbent first (the partial unique index
        allows one), and revoking `has_portal_access` may end the guardian's portal
        account (ADR-0033); the service does both.
        """
        from core.audit.services import record_audit

        before = self.get_serializer(serializer.instance).data
        serializer.instance = update_guardian_link(
            link=serializer.instance,
            changes=serializer.validated_data,
            actor_id=self.request.user.pk,
        )
        record_audit(
            self.request, "update", serializer.instance, before=before, after=serializer.data
        )


class _NestedUnderStudentMixin:
    """Resolves the parent student from the URL, 404ing exactly the way a

    direct `/students/{id}` lookup would for a foreign or unknown id — the
    tenant-scoped, scope-narrowed manager is the same one `StudentViewSet`
    itself reads from, so a caller cannot see a nested resource under a
    student they could not otherwise see directly.

    **The parent lookup is the authorization**, and `scoped_child_queryset`
    below is what makes that true rather than merely stated. The child models
    (`StudentGuardian`, `EmergencyContact`, `StudentDocument`) have no record
    scope of their own — no `scope_own_field`, no `filter_owned_by_user` — so
    running them through `scope_queryset` a second time drops an `own`-scoped
    caller straight to `.none()`. A guardian could reach their child's record
    and then find every tab under it empty: documents, emergency contacts,
    guardian links, all silently blank rather than denied.

    Re-scoping the child was never meaningful anyway. Every row under a student
    belongs to that student by definition, so once `get_student()` has proved
    the caller may see the parent, the children follow; campus scoping is
    already applied at the parent, so a student outside the caller's campus
    404s and the nested list is unreachable regardless.
    """

    # This mixin is only ever combined with a GenericAPIView subclass, which
    # is what actually supplies these at runtime — declared here purely so
    # mypy knows about them on this class in isolation.
    if TYPE_CHECKING:
        request: Request
        kwargs: dict[str, str]

    def get_student(self) -> Student:
        # Scoped twice: by `/students`' own view key, so the parent is one the caller
        # may read, then by this route's key, so it is one they may act under. Each
        # reads only the roles granting its key, so neither key's roles widen the
        # other. `STUDENT_SCOPE`'s `own_field` is the fallback only:
        # `Student.filter_owned_by_user` takes precedence and is what resolves a
        # guardian to their linked children.
        queryset = Student.objects.alive()
        for permission in (STUDENT_VIEW, route_permission(self.request, self)):
            queryset = scope_queryset(
                queryset, self.request.user, permission=permission, **STUDENT_SCOPE
            )
        try:
            return get_object_or_404(queryset, pk=self.kwargs["student_pk"])
        except (ValueError, TypeError) as exc:
            # A malformed UUID in the path is a 404, not a 500 — same
            # not-found story as a well-formed but nonexistent id.
            raise Http404 from exc

    def scoped_child_queryset(self):
        """Rows under the resolved parent, tenant-scoped and alive.

        Deliberately skips `TenantScopedViewSetMixin.get_queryset`'s record-scope
        pass — see this class's docstring for why applying it to a child is both
        meaningless and actively wrong. Tenant scoping and soft-delete filtering
        still apply, because they come from the manager rather than from record
        scope.
        """
        model = self.serializer_class.Meta.model
        return model.objects.alive().filter(student=self.get_student())


class StudentGuardianLinkViewSet(
    _NestedUnderStudentMixin,
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    """`GET/POST /students/{student_pk}/guardians` — links an existing guardian

    (found via `GET /guardians?search=`, or created via `POST /guardians`) to
    this student. The guardian is not created here.
    """

    queryset = StudentGuardian.objects
    serializer_class = StudentGuardianSerializer
    required_feature = "module.students"
    required_permission = "students.guardian.view"
    required_permission_map = {"create": "students.guardian.create"}
    scope_campus_field = "student__campus_id"
    # Nested under one student, so the list is a handful of rows and only ever read in
    # its own order — `created_at` alone is the allowlist rather than a shortcoming.
    # Declared explicitly because OrderingFilter is a project-wide default: a list view
    # with no allowlist does not get "no sorting", it gets every serializer field.
    ordering_fields = ["created_at"]
    ordering = ["-created_at"]

    def get_queryset(self):
        return self.scoped_child_queryset()

    def perform_create(self, serializer) -> None:
        from core.audit.services import record_audit

        data = serializer.validated_data
        serializer.instance = link_guardian(
            student=self.get_student(),
            guardian=data["guardian"],
            relationship=data["relationship"],
            is_primary=data.get("is_primary", False),
            is_fee_responsible=data.get("is_fee_responsible", False),
            can_pick_up=data.get("can_pick_up", True),
            receives_communications=data.get("receives_communications", True),
            has_portal_access=data.get("has_portal_access", True),
            actor_id=self.request.user.pk,
            tenant_id=self.request.tenant.pk,
        )
        record_audit(self.request, "create", serializer.instance, after=serializer.data)


class EmergencyContactLinkViewSet(
    _NestedUnderStudentMixin,
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    """`GET/POST /students/{student_pk}/emergency-contacts`.

    Reuses ``students.student.view``/``.update`` — §4 declares no dedicated
    ``students.emergency-contact.*`` key even though §16 exposes this endpoint,
    matching the ``ClassSubjectViewSet`` precedent in school_organization for
    an endpoint whose parent resource already owns the permission story.
    """

    queryset = EmergencyContact.objects
    serializer_class = EmergencyContactSerializer
    required_feature = "module.students"
    required_permission = STUDENT_VIEW
    required_permission_map = {"create": STUDENT_UPDATE}
    scope_campus_field = "student__campus_id"
    ordering_fields = ["priority"]

    def get_queryset(self):
        return self.scoped_child_queryset()

    def perform_create(self, serializer) -> None:
        from core.audit.services import record_audit

        data = serializer.validated_data
        serializer.instance = add_emergency_contact(
            student=self.get_student(),
            name=data["name"],
            relationship=data["relationship"],
            phone=data["phone"],
            alt_phone=data.get("alt_phone"),
            priority=data.get("priority", 1),
            notes=data.get("notes"),
            actor_id=self.request.user.pk,
            tenant_id=self.request.tenant.pk,
        )
        record_audit(self.request, "create", serializer.instance, after=serializer.data)


class StudentDocumentLinkViewSet(
    _NestedUnderStudentMixin,
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    """`GET/POST /students/{student_pk}/documents`."""

    queryset = StudentDocument.objects
    serializer_class = StudentDocumentSerializer
    required_feature = "module.students"
    required_permission = "students.document.view"
    required_permission_map = {"create": "students.document.create"}
    scope_campus_field = "student__campus_id"

    # Same shape as the guardians link above: nested under one student, read in its own
    # order. Declared so the allowlist is explicit rather than DRF's serializer fallback.
    ordering_fields = ["created_at"]
    ordering = ["-created_at"]

    def get_queryset(self):
        return self.scoped_child_queryset()

    def perform_create(self, serializer) -> None:
        from core.audit.services import record_audit

        data = serializer.validated_data
        serializer.instance = add_student_document(
            student=self.get_student(),
            file=data["file"],
            document_type=data["document_type"],
            title=data["title"],
            notes=data.get("notes"),
            expires_at=data.get("expires_at"),
            actor_id=self.request.user.pk,
            tenant_id=self.request.tenant.pk,
        )
        record_audit(self.request, "create", serializer.instance, after=serializer.data)


class StudentDocumentViewSet(
    TenantScopedViewSetMixin,
    mixins.RetrieveModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    """Top-level access for `DELETE /student-documents/{id}`, and the

    `:verify`/`:download` colon-actions. §4 declares ``students.document.delete`` but §16
    names no endpoint for it — added here so the key is reachable; the module doc gets the
    corresponding update in this PR. `:download` is its own action rather than reusing
    `core/files`' generic `/files/{id}:download`, because that one is gated only by
    `platform.file.view` (every staff role) — too broad for one specific student's
    documents, which need `students.document.view`. See ADR-0021 (the general pattern
    this follows for any sensitive, resource-scoped file).
    """

    queryset = StudentDocument.objects
    serializer_class = StudentDocumentSerializer
    required_feature = "module.students"
    required_permission = "students.document.view"
    required_permission_map = {
        "destroy": "students.document.delete",
        "verify": "students.document.verify",
        # Explicit rather than left to the required_permission fallback — same reasoning
        # as FileViewSet.required_permission_map's own "download" entry.
        "download": "students.document.view",
    }
    scope_campus_field = "student__campus_id"

    @extend_schema(
        summary="Verify or reject a student document",
        request=DocumentVerifyRequestSerializer,
        responses={
            200: StudentDocumentSerializer,
            409: OpenApiResponse(description="Already decided"),
        },
    )
    def verify(self, request, pk=None) -> Response:
        from core.audit.services import record_audit

        payload = DocumentVerifyRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)

        document = self.get_object()
        before = self.get_serializer(document).data
        document = verify_document(
            document=document,
            decision=payload.validated_data["decision"],
            actor_id=request.user.pk,
        )
        after = self.get_serializer(document).data
        record_audit(request, "verify", document, before=before, after=after)
        return ActionResponse.ok(after, message=f"Document {document.verification_status}.")

    @extend_schema(
        summary="Get a signed download URL for a student document",
        request=None,
        responses={200: AttachmentDownloadSerializer},
    )
    def download(self, request, pk=None) -> Response:
        from core.files.services import get_download_url

        document = self.get_object()
        return ActionResponse.ok({"download_url": get_download_url(document.file)})


class StudentTransferViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """`GET/POST /student-transfers` plus the `:approve`/`:reject`/`:complete`

    colon-actions (module doc §16). No update/destroy — a transfer's state
    only ever moves through those three actions. §4 declares no
    ``students.transfer.view`` key, so list/retrieve reuse
    ``students.student.view`` — the same ``ClassSubjectViewSet`` precedent
    used elsewhere in this module — since a `principal` deciding on a
    transfer needs to see it, not just the `school_admin` who created it.
    """

    queryset = StudentTransfer.objects
    serializer_class = StudentTransferSerializer
    filterset_class = StudentTransferFilterSet
    required_feature = "module.students"
    # A transfer is read by its state and its date, which is what a person deciding on
    # one sorts by. No related-field sorts: nothing renders the student's name here yet.
    ordering_fields = ["status", "created_at"]
    ordering = ["-created_at"]
    required_permission = STUDENT_VIEW
    required_permission_map = {
        "create": "students.transfer.create",
        "approve": "students.transfer.approve",
        "reject": "students.transfer.approve",
        # complete executes an already-approved transfer — an operational
        # step for the same role that requested it, not a second decision, so
        # it reuses the create key rather than the approve one.
        "complete": "students.transfer.create",
    }

    def perform_create(self, serializer) -> None:
        from core.audit.services import record_audit

        data = serializer.validated_data
        serializer.instance = request_transfer(
            student=data["student"],
            transfer_type=data["transfer_type"],
            reason=data["reason"],
            effective_date=data["effective_date"],
            from_campus=data.get("from_campus"),
            to_campus=data.get("to_campus"),
            external_school_name=data.get("external_school_name"),
            actor_id=self.request.user.pk,
            tenant_id=self.request.tenant.pk,
        )
        record_audit(self.request, "create", serializer.instance, after=serializer.data)

    @extend_schema(
        summary="Approve a student transfer",
        request=None,
        responses={
            200: StudentTransferSerializer,
            409: OpenApiResponse(description="Already decided"),
        },
    )
    def approve(self, request, pk=None) -> Response:
        transfer = self.get_object()

        def execute() -> Response:
            from core.audit.services import record_audit

            before = self.get_serializer(transfer).data
            approved = approve_transfer(transfer=transfer, actor_id=request.user.pk)
            after = self.get_serializer(approved).data
            record_audit(request, "approve", approved, before=before, after=after)
            return ActionResponse.ok(after, message="Transfer approved.")

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="student-transfers:approve",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(
        summary="Reject a student transfer",
        request=None,
        responses={
            200: StudentTransferSerializer,
            409: OpenApiResponse(description="Already decided"),
        },
    )
    def reject(self, request, pk=None) -> Response:
        transfer = self.get_object()

        def execute() -> Response:
            from core.audit.services import record_audit

            before = self.get_serializer(transfer).data
            rejected = reject_transfer(transfer=transfer, actor_id=request.user.pk)
            after = self.get_serializer(rejected).data
            record_audit(request, "reject", rejected, before=before, after=after)
            return ActionResponse.ok(after, message="Transfer rejected.")

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="student-transfers:reject",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(
        summary="Execute an approved student transfer",
        request=TransferCompleteRequestSerializer,
        responses={
            200: StudentTransferSerializer,
            409: OpenApiResponse(description="Not yet approved"),
        },
    )
    def complete(self, request, pk=None) -> Response:
        transfer = self.get_object()
        payload = TransferCompleteRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)

        def execute() -> Response:
            from core.audit.services import record_audit

            before = self.get_serializer(transfer).data
            completed = complete_transfer(
                transfer=transfer,
                section=payload.validated_data.get("section"),
                actor_id=request.user.pk,
            )
            after = self.get_serializer(completed).data
            record_audit(request, "complete", completed, before=before, after=after)
            return ActionResponse.ok(after, message="Transfer completed.")

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="student-transfers:complete",
            request_data=request.data,
            execute=execute,
        )


class StudentImportViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """`POST /student-imports` -> `202` + job (module doc §16, §8's migration

    journey). No list/retrieve — the job returned is the only handle a caller
    needs; `GET /jobs/{id}` (core.jobs) is where progress and the row-level
    error report show up.
    """

    required_feature = "module.students"
    required_permission = "students.student.import"
    parser_classes = [MultiPartParser]

    @extend_schema(
        summary="Bulk-import students from a CSV or .xlsx file",
        request=StudentImportRequestSerializer,
        responses={
            202: OpenApiResponse(description="{'data': {'job_id': str, 'status': 'queued'}}"),
            409: QUOTA_EXCEEDED_RESPONSE,
        },
    )
    def create(self, request, *args, **kwargs) -> Response:
        from core.audit.services import record_audit

        payload = StudentImportRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        upload = payload.validated_data["file"]

        content = read_import_file(upload)

        rows = count_rows(filename=upload.name, data=content)
        if rows:
            # Refuse-only, before a job exists: no warning or notice for rows that may never
            # be created. Each row's create checks again in the job, and advises there.
            assert_room(request.tenant.pk, "students", adding=rows)

        job = create_job(
            tenant_id=request.tenant.pk,
            job_type="import.students",
            payload={
                "filename": upload.name,
                "content_base64": base64.b64encode(content).decode(),
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=import_students_task)
        record_audit(request, "import", job, after={"job_id": str(job.pk), "filename": upload.name})
        return ActionResponse.accepted(str(job.pk), message="Import queued.")


class StudentExportViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """`POST /student-exports` -> `202` + job (plan deviation B: §16 declares

    `students.student.export` with no endpoint for it).
    """

    required_feature = "module.students"
    required_permission = "students.student.export"

    @extend_schema(
        summary="Export all students as CSV",
        request=None,
        responses={
            202: OpenApiResponse(description="{'data': {'job_id': str, 'status': 'queued'}}")
        },
    )
    def create(self, request, *args, **kwargs) -> Response:
        from core.audit.services import record_audit

        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=STUDENT_EXPORT_JOB,
            payload={},
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=export_students_task)
        record_audit(request, "export", job, after={"job_id": str(job.pk)})
        return ActionResponse.accepted(str(job.pk), message="Export queued.")


class StudentExportDownloadViewSet(JobFileDownloadViewSet):
    """`POST /student-exports/{job_id}:download`."""

    job_type = STUDENT_EXPORT_JOB
    file_purpose = uploads.STUDENT_EXPORT.key
    required_feature = "module.students"
    required_permission = "students.student.export"


class IdCardGenerateViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """`POST /id-cards:generate` -> `202` + job (module doc §6, §17)."""

    required_feature = "module.students"
    required_permission = "students.id-card.generate"

    @extend_schema(
        summary="Batch-generate student ID cards as one merged PDF",
        request=IdCardGenerateRequestSerializer,
        responses={
            202: OpenApiResponse(description="{'data': {'job_id': str, 'status': 'queued'}}")
        },
    )
    def create(self, request, *args, **kwargs) -> Response:
        payload = IdCardGenerateRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        # Only students the generate key's roles reach. One outside them is dropped,
        # as an unknown id is, so a card's absence says nothing about the row.
        student_ids = scope_queryset(
            Student.objects.alive().filter(pk__in=payload.validated_data["student_ids"]),
            request.user,
            permission=route_permission(request, self),
            **STUDENT_SCOPE,
        ).values_list("pk", flat=True)

        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=ID_CARDS_JOB,
            payload={"student_ids": [str(student_id) for student_id in student_ids]},
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=generate_id_cards_task)
        return ActionResponse.accepted(str(job.pk), message="ID cards queued.")


class IdCardBatchDownloadViewSet(JobFileDownloadViewSet):
    """`POST /id-card-batches/{job_id}:download`."""

    job_type = ID_CARDS_JOB
    file_purpose = uploads.ID_CARD_BATCH.key
    required_feature = "module.students"
    required_permission = "students.id-card.generate"
