"""`/book-issues` and `/book-copies/{id}:issue`."""

from __future__ import annotations

from collections.abc import Callable
from uuid import UUID

from django.db.models import Exists, OuterRef, Q
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.library.circulation import services
from apps.library.circulation.filters import BookIssueFilterSet
from apps.library.circulation.serializers import (
    BookIssueSerializer,
    IssueCopySerializer,
    ReturnCopySerializer,
)
from apps.library.models import BookCopy, BookIssue
from apps.library.views import (
    CATALOGUE_VIEW,
    FEATURE,
    LOAN_ISSUE,
    LOAN_RENEW,
    LOAN_RETURN,
    LOAN_VIEW,
    MEMBER_VIEW,
    PORTAL_PERMISSIONS,
    STAFF_PERMISSIONS,
)
from apps.student_management.models import Student
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.idempotency.services import replay_or_execute
from core.rbac.permissions import (
    effective_permission_keys,
    is_restricted_principal,
    scope_queryset,
)


class CopyIssueViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """`:issue` on a copy, found under the same campus scope as `/book-copies`."""

    permission_classes = STAFF_PERMISSIONS
    queryset = BookCopy.objects
    serializer_class = IssueCopySerializer
    scope_campus_field = "campus_id"
    scope_campus_allows_null = True  # a NULL campus is a copy every campus shares
    required_feature = FEATURE
    required_permission = CATALOGUE_VIEW
    required_permission_map = {"issue": LOAN_ISSUE}
    http_method_names = ["post", "options"]

    @extend_schema(request=IssueCopySerializer, responses={201: BookIssueSerializer})
    def issue(self, request: Request, pk: UUID | None = None) -> Response:
        """Issue a copy to a member. Accepts `Idempotency-Key`."""
        copy = self.get_object()
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        def execute() -> Response:
            loan = services.issue_copy(
                copy_id=copy.pk,
                member_id=data["member"].pk,
                due_on=data.get("due_on"),
                override_reason=data["override_reason"],
                actor_id=request.user.pk,
            )
            body = BookIssueSerializer(loan).data
            record_audit(request, "issue", loan, after=body)
            return ActionResponse.ok(body, message="Book issued.", status=201)

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint=f"book-copies:issue:{copy.pk}",
            request_data=request.data,
            execute=execute,
        )


class BookIssueViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = PORTAL_PERMISSIONS
    queryset = BookIssue.objects
    serializer_class = BookIssueSerializer
    filterset_class = BookIssueFilterSet
    pagination_class = PageNumberPagination
    ordering_fields = ["issued_on", "due_on", "returned_on", "created_at"]
    ordering = ["-issued_on", "id"]
    scope_own_field = "library_member__user_id"
    scope_campus_field = "book_copy__campus_id"
    scope_campus_allows_null = True  # a NULL campus is a copy every campus shares
    required_feature = FEATURE
    required_permission = LOAN_VIEW
    required_permission_map = {
        "return_copy": LOAN_RETURN,
        "mark_lost": LOAN_RETURN,
        "renew": LOAN_RENEW,
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_permissions(self):
        """Students and guardians read loans here; every action is staff only."""
        if self.action in self.required_permission_map:
            return [permission() for permission in STAFF_PERMISSIONS]
        return super().get_permissions()

    def get_queryset(self):
        """The caller's own loans whatever the copy's campus, plus others' for member readers.

        A student's or guardian's own loans are those of the students they may see. Everyone
        holds the view key, so other people's loans also need `library.member.view`.
        """
        user = self.request.user
        scoped = super().get_queryset()
        if is_restricted_principal(user):
            students = Student.filter_owned_by_user(Student.objects.alive(), user)
            visible = Q(library_member__student__in=students)
        else:
            visible = Q(library_member__user_id=user.pk)
            if MEMBER_VIEW in effective_permission_keys(user):
                others = scope_queryset(scoped, user, permission=MEMBER_VIEW, **self.scope_kwargs())
                visible |= Q(Exists(others.filter(pk=OuterRef("pk"))))
        acting = self.action in self.required_permission_map
        loans = scoped if acting else BookIssue.objects.alive()
        return loans.filter(visible).select_related(
            "book_copy__book_title", "library_member__student", "library_member__user"
        )

    @extend_schema(request=ReturnCopySerializer, responses={200: BookIssueSerializer})
    def return_copy(self, request: Request, pk: UUID | None = None) -> Response:
        """Return a copy in the condition given. Accepts `Idempotency-Key`."""
        loan = self.get_object()
        serializer = ReturnCopySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        condition = serializer.validated_data["condition"]
        return self._replayed(
            "return",
            loan,
            lambda: services.return_copy(
                issue_id=loan.pk, condition=condition, actor_id=request.user.pk
            ),
            message="Book returned.",
        )

    @extend_schema(request=None, responses={200: BookIssueSerializer})
    def renew(self, request: Request, pk: UUID | None = None) -> Response:
        """Renew a loan from today. Accepts `Idempotency-Key`."""
        loan = self.get_object()
        return self._replayed(
            "renew",
            loan,
            lambda: services.renew_issue(issue_id=loan.pk, actor_id=request.user.pk),
            message="Loan renewed.",
        )

    @extend_schema(request=None, responses={200: BookIssueSerializer})
    def mark_lost(self, request: Request, pk: UUID | None = None) -> Response:
        """Record that the member lost the book. The copy leaves circulation."""
        loan = self.get_object()
        return self._audited(
            "mark_lost",
            loan,
            lambda: services.mark_lost(issue_id=loan.pk, actor_id=request.user.pk),
            message="Book marked as lost.",
        )

    def _replayed(
        self, name: str, loan: BookIssue, change: Callable[[], BookIssue], *, message: str
    ) -> Response:
        # The loan is in the endpoint: a key covers one loan, and two loans may share a key.
        return replay_or_execute(
            tenant_id=self.request.tenant.pk,
            key=self.request.headers.get("Idempotency-Key"),
            endpoint=f"book-issues:{name}:{loan.pk}",
            request_data=self.request.data,
            execute=lambda: self._audited(name, loan, change, message=message),
        )

    def _audited(
        self, name: str, loan: BookIssue, change: Callable[[], BookIssue], *, message: str
    ) -> Response:
        before = self.get_serializer(loan).data
        changed = change()
        body = self.get_serializer(changed).data
        record_audit(self.request, name, changed, before=before, after=body)
        return ActionResponse.ok(body, message=message)
