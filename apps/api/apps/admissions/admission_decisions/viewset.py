"""`AdmissionDecisionViewSet` — `/admission-decisions` (module doc §7.1, §11, §16; D7).

Read under `admissions.decision.view`; `?status=pending_approval` is the approver
queue. Drafting takes `admissions.decision.create`; `:approve` and `:return` take
`admissions.decision.approve`. `:confirm-offer` takes `admissions.application.update`
(staff recording the parent's acceptance at the desk). `:enroll` and `/guardian-candidates` take
`admissions.application.enroll`, and `:enroll` also `students.student.create` (D11, §17).
There is no PATCH or DELETE: a wrong draft is returned and drafted again. Thin: every
rule lives in `services/`.
"""

from __future__ import annotations

import uuid

from django.db.models import CharField, Count, F, Func, IntegerField, OuterRef, Subquery, Value
from django.db.models.functions import Coalesce
from drf_spectacular.utils import extend_schema
from rest_framework import status, viewsets
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from apps.admissions.admission_decisions import services
from apps.admissions.admission_decisions.filters import AdmissionDecisionFilterSet
from apps.admissions.admission_decisions.serializers import (
    AdmissionDecisionSerializer,
    AdmissionDecisionWithActionsSerializer,
    ApproveDecisionSerializer,
    DraftDecisionSerializer,
    EnrollApplicantSerializer,
    GuardianCandidateSerializer,
    ReturnDecisionSerializer,
)
from apps.admissions.applications.viewset import ApplicationViewSet
from apps.admissions.models import AdmissionDecision, Application
from apps.admissions.views import FEATURE, STAFF_PERMISSIONS, HoldsAlsoRequiredKeys
from apps.school_organization.models import Campus, Section
from apps.school_organization.services import SECTION_SCOPE
from apps.student_management.guardians.services import GUARDIAN_SCOPE
from apps.student_management.models import Guardian, StudentGuardian
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.contacts.phones import normalize_phone
from core.rbac.permissions import assert_campus_in_reach, holds_key_for, scope_queryset

READ_KEY = "admissions.decision.view"
CREATE_KEY = "admissions.decision.create"
APPROVE_KEY = "admissions.decision.approve"
ENROLL_KEY = "admissions.application.enroll"
APPLICATION_UPDATE_KEY = "admissions.application.update"
# Student-management keys the handoff runs under, the acting user's own (§17).
STUDENT_CREATE_KEY = "students.student.create"
STUDENT_UPDATE_KEY = "students.student.update"
GUARDIAN_VIEW_KEY = "students.guardian.view"
#: The most guardian candidates one lookup returns (the list carries contact details).
CANDIDATE_LIMIT = 20


class _Digits(Func):
    """The column with every non-digit removed, to narrow a phone match in SQL."""

    function = "regexp_replace"
    output_field = CharField()

    def __init__(self, expression: F) -> None:
        super().__init__(expression, Value(r"\D"), Value(""), Value("g"))


class AdmissionDecisionViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    permission_classes = [*STAFF_PERMISSIONS, HoldsAlsoRequiredKeys]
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
        "confirm_offer": APPLICATION_UPDATE_KEY,
        "enroll": ENROLL_KEY,
        "guardian_candidates": ENROLL_KEY,
    }
    # All-of, beside the route key: enrolling creates a student in the caller's name.
    also_required_permissions = {"enroll": (STUDENT_CREATE_KEY,)}
    http_method_names = ["get", "post", "head", "options"]

    def get_serializer_class(self):
        # Reads carry the viewer's next actions; every write answers, and is audited, with the base.
        if self.action in ("list", "retrieve"):
            return AdmissionDecisionWithActionsSerializer
        return super().get_serializer_class()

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

    @extend_schema(request=None, responses={200: AdmissionDecisionSerializer})
    def confirm_offer(self, request: Request, pk: str | None = None) -> Response:
        """`POST /admission-decisions/{id}:confirm-offer` — the parent accepts at the desk."""
        decision = self.get_object()
        before = self.get_serializer(decision).data
        decision = services.confirm_offer(decision=decision, actor_id=request.user.pk)
        after = self.get_serializer(decision).data
        record_audit(request, "confirm_offer", decision, before=before, after=after)
        return ActionResponse.ok(after, message="Offer confirmed.")

    # ---- the enrollment handoff (D11) ------------------------------------------

    def _guardians(self):
        """Guardians the caller may read, under student-management's own guardian scope."""
        return scope_queryset(
            Guardian.objects.alive(),
            self.request.user,
            permission=GUARDIAN_VIEW_KEY,
            **GUARDIAN_SCOPE,
        ).distinct()

    def _campus(self, campus_id: uuid.UUID | None) -> Campus | None:
        if campus_id is None:
            return None
        campus = Campus.objects.alive().filter(pk=campus_id).first()
        if campus is None:
            raise ValidationError({"campus_id": "Campus not found."})
        return campus

    def _section(self, section_id: uuid.UUID) -> Section:
        section = Section.objects.alive().filter(pk=section_id).first()
        if section is None:
            raise ValidationError({"section_id": "Section not found."})
        return section

    def _guardian(self, guardian_id: uuid.UUID | None) -> Guardian | None:
        if guardian_id is None:
            return None
        guardian = self._guardians().filter(pk=guardian_id).first()
        if guardian is None:
            raise ValidationError({"guardian_id": "Guardian not found."})
        return guardian

    @extend_schema(request=EnrollApplicantSerializer, responses={201: AdmissionDecisionSerializer})
    def enroll(self, request: Request, pk: str | None = None) -> Response:
        """`POST /admission-decisions/{id}:enroll` — the accepted applicant becomes a student."""
        decision = self.get_object()
        body = EnrollApplicantSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        values = body.validated_data
        campus = services.enrollment_campus(decision.application, self._campus(values["campus_id"]))
        # The student is created and enrolled on this campus, under both keys' reach.
        for key in (ENROLL_KEY, STUDENT_CREATE_KEY):
            assert_campus_in_reach(request.user, key, campus.pk, field="campus_id")
        section = self._section(values["section_id"])
        new_guardian = values["new_guardian"]
        capacity_override_reason = values["capacity_override_reason"].strip()
        before = self.get_serializer(decision).data
        student = services.enroll_applicant(
            decision=decision,
            first_name=values["first_name"],
            last_name=values["last_name"],
            gender=values["gender"],
            campus=campus,
            section=section,
            admission_date=values["admission_date"],
            relationship=values["relationship"],
            guardian=self._guardian(values["guardian_id"]),
            new_guardian=services.NewGuardian(**new_guardian) if new_guardian else None,
            roll_number=values["roll_number"].strip() or None,
            duplicate_override_reason=values["duplicate_override_reason"].strip() or None,
            capacity_override_reason=capacity_override_reason or None,
            # As student-management's own `:enroll` reads it: only when asked for, and
            # held for the section being overfilled.
            actor_has_capacity_override=bool(capacity_override_reason)
            and holds_key_for(request.user, STUDENT_UPDATE_KEY, section, **SECTION_SCOPE),
            actor_id=request.user.pk,
            tenant_id=request.tenant.pk,
        )
        decision.refresh_from_db()
        after = self.get_serializer(decision).data
        # §10's `admission.enrolled`: this audit entry (no event bus, no §12 notice).
        record_audit(
            request,
            "enroll",
            decision,
            before=before,
            after={
                **after,
                "student_id": str(student.pk),
                "guardian_created": new_guardian is not None,
                "duplicate_override_reason": values["duplicate_override_reason"].strip(),
                "capacity_override_reason": capacity_override_reason,
            },
        )
        return ActionResponse.ok(after, message="Applicant enrolled.", status=201)

    @extend_schema(responses={200: GuardianCandidateSerializer(many=True)})
    def guardian_candidates(self, request: Request, pk: str | None = None) -> Response:
        """`GET /admission-decisions/{id}/guardian-candidates` — same phone, staff choose.

        Guardian phones are stored as typed, so both sides are compared in E.164
        (`normalize_phone`): SQL narrows by the number's last digits, Python confirms.
        """
        decision = self.get_object()
        target = normalize_phone(decision.application.guardian_phone)
        tail = "".join(ch for ch in target if ch.isdigit())[-7:]
        if len(tail) < 7:
            return ActionResponse.ok([])
        children = (
            StudentGuardian.objects.alive()
            .filter(guardian=OuterRef("pk"), student__deleted_at__isnull=True)
            .order_by()
            .values("guardian")
            .annotate(n=Count("pk"))
            .values("n")
        )
        rows = (
            self._guardians()
            .annotate(digits=_Digits(F("phone")))
            .filter(digits__endswith=tail)
            .annotate(children_count=Coalesce(Subquery(children, output_field=IntegerField()), 0))
            .order_by("last_name", "first_name", "pk")[: CANDIDATE_LIMIT * 5]
        )
        matches = [row for row in rows if normalize_phone(row.phone) == target][:CANDIDATE_LIMIT]
        return ActionResponse.ok(GuardianCandidateSerializer(matches, many=True).data)
