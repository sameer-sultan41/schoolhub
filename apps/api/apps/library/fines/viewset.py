"""`/library-fines`."""

from __future__ import annotations

from collections.abc import Callable
from uuid import UUID

from django.db.models import Q
from django.utils.functional import cached_property
from drf_spectacular.utils import PolymorphicProxySerializer, extend_schema, extend_schema_view
from rest_framework import mixins, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.library.fines import services
from apps.library.fines.filters import LibraryFineFilterSet
from apps.library.fines.serializers import (
    AssessFineSerializer,
    LibraryFineSerializer,
    PortalLibraryFineSerializer,
    UpdateFineSerializer,
    WaiveFineSerializer,
)
from apps.library.models import LibraryFine, LibraryFineStatus, LibraryFineType
from apps.library.views import (
    FEATURE,
    FINE_CREATE,
    FINE_UPDATE,
    FINE_VIEW,
    FINE_WAIVE,
    PORTAL_PERMISSIONS,
    STAFF_PERMISSIONS,
)
from apps.student_management.models import Student
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.idempotency.services import replay_or_execute
from core.rbac.permissions import is_restricted_principal

# A damaged or lost book's fine that no librarian has confirmed yet.
UNCONFIRMED_DRAFT = Q(
    status=LibraryFineStatus.PENDING,
    fine_type__in=(LibraryFineType.DAMAGE, LibraryFineType.LOST),
)

# The caller's role picks the shape, so no field in the row can be a discriminator.
FINE_READ_SCHEMA = PolymorphicProxySerializer(
    component_name="LibraryFineRead",
    serializers=[LibraryFineSerializer, PortalLibraryFineSerializer],
    resource_type_field_name=None,
)


@extend_schema_view(
    list=extend_schema(responses=FINE_READ_SCHEMA),
    retrieve=extend_schema(responses=FINE_READ_SCHEMA),
)
class LibraryFineViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """`/library-fines`: what students owe the library for late, damaged and lost books."""

    permission_classes = PORTAL_PERMISSIONS
    queryset = LibraryFine.objects
    filterset_class = LibraryFineFilterSet
    pagination_class = PageNumberPagination
    ordering_fields = ["created_at", "amount"]
    ordering = ["-created_at", "id"]
    scope_own_field = "library_member__user_id"
    scope_campus_field = "book_issue__book_copy__campus_id"
    scope_campus_allows_null = True  # a NULL campus is a copy every campus shares
    required_feature = FEATURE
    required_permission = FINE_VIEW
    required_permission_map = {
        "create": FINE_CREATE,
        "partial_update": FINE_UPDATE,
        "waive": FINE_WAIVE,
        "post_to_finance": FINE_CREATE,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_permissions(self):
        """Students and guardians read fines here; every action is staff only."""
        if self.action in self.required_permission_map:
            return [permission() for permission in STAFF_PERMISSIONS]
        return super().get_permissions()

    @cached_property
    def restricted(self) -> bool:
        return is_restricted_principal(self.request.user)

    def get_serializer_class(self):
        return PortalLibraryFineSerializer if self.restricted else LibraryFineSerializer

    def get_queryset(self):
        """Staff read fines by the copy's campus. A student or guardian reads those of the
        students they may see, whatever the campus, without unconfirmed drafts."""
        fines = super().get_queryset()
        if self.restricted:
            students = Student.filter_owned_by_user(Student.objects.alive(), self.request.user)
            fines = (
                LibraryFine.objects.alive()
                .filter(library_member__student__in=students)
                .exclude(UNCONFIRMED_DRAFT)
            )
        return self._shown(fines)

    @staticmethod
    def _shown(fines):
        return services.with_shown_status(fines).select_related(
            "book_issue__book_copy__book_title",
            "library_member__student",
            "library_member__user",
        )

    @extend_schema(request=AssessFineSerializer, responses={201: LibraryFineSerializer})
    def create(self, request: Request) -> Response:
        """Charge a student for a damaged or lost book."""
        serializer = AssessFineSerializer(data=request.data, context=self.get_serializer_context())
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        fine = services.assess_fine(
            issue_id=data["book_issue_id"].pk,
            fine_type=data["fine_type"],
            amount=data["amount"],
            actor_id=request.user.pk,
        )
        body = self._body(fine)
        record_audit(request, "create", fine, after=body)
        return ActionResponse.ok(body, message="Fine added.", status=201)

    @extend_schema(request=UpdateFineSerializer, responses={200: LibraryFineSerializer})
    def partial_update(self, request: Request, pk: UUID | None = None) -> Response:
        """Change a pending fine's amount."""
        fine = self.get_object()
        # Not `partial`: the amount is the only field, so a body without it changes nothing.
        serializer = UpdateFineSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        amount = serializer.validated_data["amount"]
        return self._audited(
            "update",
            fine,
            lambda: services.update_fine_amount(
                fine_id=fine.pk, amount=amount, actor_id=request.user.pk
            ),
            message="Fine updated.",
        )

    @extend_schema(request=WaiveFineSerializer, responses={200: LibraryFineSerializer})
    def waive(self, request: Request, pk: UUID | None = None) -> Response:
        """Waive a pending fine. Whoever set its amount may not. An overdue fine only once its
        book is returned or marked lost."""
        fine = self.get_object()
        serializer = WaiveFineSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        reason = serializer.validated_data["reason"]
        return self._audited(
            "waive",
            fine,
            lambda: services.waive_fine(fine_id=fine.pk, reason=reason, actor_id=request.user.pk),
            message="Fine waived.",
        )

    @extend_schema(request=None, responses={200: LibraryFineSerializer})
    def post_to_finance(self, request: Request, pk: UUID | None = None) -> Response:
        """Post a pending fine to the student's fees. Accepts `Idempotency-Key`."""
        fine = self.get_object()
        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint=f"library-fines:post:{fine.pk}",
            request_data=request.data,
            execute=lambda: self._audited(
                "post",
                fine,
                lambda: services.post_fine(fine_id=fine.pk, actor_id=request.user.pk),
                message="Fine posted to fees.",
            ),
        )

    def _body(self, fine: LibraryFine) -> dict:
        """The saved fine, read back for its shown status."""
        return self.get_serializer(self._shown(LibraryFine.objects.filter(pk=fine.pk)).get()).data

    def _audited(
        self, name: str, fine: LibraryFine, change: Callable[[], LibraryFine], *, message: str
    ) -> Response:
        before = self.get_serializer(fine).data
        changed = change()
        body = self._body(changed)
        record_audit(self.request, name, changed, before=before, after=body)
        return ActionResponse.ok(body, message=message)
