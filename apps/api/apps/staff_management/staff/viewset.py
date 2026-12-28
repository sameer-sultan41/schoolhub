"""`StaffViewSet` — request handling for `/staff`, plus `StaffImportViewSet`/

`StaffExportViewSet` for the bulk `/staff-imports` and `/staff-exports`
endpoints (module doc §16).

Thin by design: every rule that needs to look at more than the request body
lives in `services/<action>.py` (`services/create.py`, `services/invite.py`,
`services/exit.py`, `services/access.py`, `services/reset_mfa.py`,
`services/import_staff.py`, `services/export_staff.py`).
See `apps.staff_management.views`' module docstring for why every staff
endpoint layers `DenyRestrictedPrincipals` on top of the base tenant-scoped
permission stack (`_StaffModuleViewSetMixin`, defined there and reused here)
— this module was its first real consumer.
"""

from __future__ import annotations

import base64
from typing import Any

from django.db import transaction
from django.db.models import F, OuterRef, Q, Subquery
from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_view
from rest_framework import viewsets
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response

from apps.staff_management import exit_hooks
from apps.staff_management.models import Staff
from apps.staff_management.services import STAFF_SCOPE, lock_staff_row, login_state
from apps.staff_management.staff.filters import StaffFilterSet
from apps.staff_management.staff.privacy import SENSITIVE_FIELDS, with_sensitive_visibility
from apps.staff_management.staff.serializers import (
    ExitRequestSerializer,
    InviteRequestSerializer,
    StaffDetailSerializer,
    StaffImportRequestSerializer,
    StaffSerializer,
)
from apps.staff_management.staff.services.access import end_staff_access
from apps.staff_management.staff.services.create import create_staff
from apps.staff_management.staff.services.exit import (
    exit_staff,
    lock_staff,
    lock_staff_for_delete,
)
from apps.staff_management.staff.services.invite import invite_staff
from apps.staff_management.staff.services.reset_mfa import RESET_MFA_KEY, reset_staff_mfa
from apps.staff_management.staff_roles.services import held_role_states
from apps.staff_management.tasks import export_staff_task, import_staff_task
from apps.staff_management.views import _StaffModuleViewSetMixin
from apps.staff_management.visibility import sync_staff_photos
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse
from core.audit.services import record_audit, record_security_event
from core.idempotency.services import replay_or_execute
from core.imports.tabular import count_rows, read_import_file
from core.jobs.services import create_job, enqueue_job
from core.rbac.impersonation import RefuseImpersonation
from core.rbac.models import User
from core.rbac.permissions import own_or_wider_scope
from core.tenancy.quotas import QUOTA_EXCEEDED_RESPONSE, assert_room


@extend_schema_view(
    create=extend_schema(responses={201: StaffSerializer, 409: QUOTA_EXCEEDED_RESPONSE}),
    destroy=extend_schema(
        responses={
            204: None,
            409: OpenApiResponse(
                description="conflict: they still have duties, loans or assets that must be "
                "settled first. last_school_owner: they are the school's only active owner."
            ),
        }
    ),
)
class StaffViewSet(_StaffModuleViewSetMixin, viewsets.ModelViewSet):
    """Staff master records (module doc §5.1)."""

    # Page numbers for the same reason as students: a bounded roll navigated by
    # position rather than by scrolling. api-architecture.md §2.4.
    pagination_class = PageNumberPagination
    queryset = Staff.objects
    serializer_class = StaffSerializer
    filterset_class = StaffFilterSet
    search_fields = ["first_name", "last_name", "employee_number", "email", "phone"]
    # Everything the dashboard's staff roll renders.
    # `campus_name`/`department_name`/`designation_name` are the annotations from
    # `get_queryset`, never `campus__name` and friends: `scope_queryset` hands an
    # OWN/ASSIGNED principal a `.distinct()` queryset, and Postgres rejects
    # `SELECT DISTINCT` ordered by a joined column that is not in the select
    # list. An annotation is in the select list, so it sorts for every principal
    # rather than 500-ing for the ones this module actually has — a staff member
    # on `own` and a department head on `assigned`.
    # Index-backed: `last_name` (staff_tenant_name_idx), `staff_type`
    # (staff_tenant_type_idx), `employment_status` (staff_tenant_status_idx),
    # `joining_date` (staff_tenant_joined_idx), `employee_number`
    # (staff_unique_employee_number_per_tenant, whose `deleted_at IS NULL` condition
    # is exactly what this list already filters on) and `created_at` (its own index).
    # Table scans: `first_name` — staff_tenant_name_idx leads with `last_name`, so it
    # cannot serve a sort on its second column alone — plus `email`, which nothing
    # indexes (it is nullable, so staff with no address sort last ascending and first
    # descending), plus the three annotated names, each a sort over a left join.
    # Allowed because this list is bounded by one school's payroll; on a big table
    # each would want an index.
    ordering_fields = [
        "last_name",
        "first_name",
        "employee_number",
        "staff_type",
        "employment_status",
        "joining_date",
        "email",
        "campus_name",
        "department_name",
        "designation_name",
        "created_at",
    ]
    #: Entries in ordering_fields that are annotations from get_queryset, not model
    #: fields — tests/test_endpoint_contracts.py cannot resolve these against the model.
    ordering_annotations = ("campus_name", "department_name", "designation_name")
    # From `STAFF_SCOPE`, which every other read of a staff row also passes.
    scope_own_field = STAFF_SCOPE["own_field"]
    scope_campus_field = STAFF_SCOPE["campus_field"]
    scope_campus_allows_null = STAFF_SCOPE["campus_allows_null"]
    required_feature = "module.staff"
    required_permission = "staff.staff.view"
    required_permission_map = {
        "create": "staff.staff.create",
        "update": "staff.staff.update",
        "partial_update": "staff.staff.update",
        "destroy": "staff.staff.delete",
        "invite": "staff.staff.update",
        "exit": "staff.staff.delete",
        "reset_mfa": RESET_MFA_KEY,
    }
    # §16 declares no PUT — additive edits are PATCH.
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_permissions(self):
        permissions = super().get_permissions()
        if self.action == "reset_mfa":  # a second-factor change (ADR-0037)
            permissions.append(RefuseImpersonation())
        return permissions

    def get_serializer_class(self):
        return StaffDetailSerializer if self.action == "retrieve" else StaffSerializer

    def get_queryset(self):
        if self.action == "retrieve":
            # Everyone reads their own record (§4), also at a scope that doesn't reach it.
            user = self.request.user
            queryset = own_or_wider_scope(
                Staff.objects.alive(),
                user,
                own=Q(user_id=user.pk),
                wider="staff.staff.view",
                **STAFF_SCOPE,
            )
        else:
            queryset = super().get_queryset()
        queryset = with_sensitive_visibility(queryset, self.request.user)
        # select_related keeps the list off a campus/department/designation/photo fetch
        # per row; the annotations are what `?ordering=<...>_name` sorts on, and
        # they reuse those same joins rather than adding their own.
        return queryset.select_related(
            "campus", "department", "designation", "photo_file"
        ).annotate(
            campus_name=F("campus__name"),
            department_name=F("department__name"),
            designation_name=F("designation__name"),
            # `users` has no RLS, so the account must be this school's.
            login_email=Subquery(
                User.objects.filter(
                    pk=OuterRef("user_id"),
                    tenant_id=OuterRef("tenant_id"),
                    deleted_at__isnull=True,
                ).values("email")[:1]
            ),
        )

    def _created_state(self, staff: Staff) -> dict[str, Any]:
        """The new record for its audit row: which personal fields were given, never them (L166)."""
        data = self.get_serializer(staff).data
        for field in ("sensitive_fields_visible", "login_email", *SENSITIVE_FIELDS):
            data.pop(field)
        data["custom_fields"] = sorted(staff.custom_fields or {})  # names only: free-form values
        return {
            **data,
            "sensitive_fields_given": [f for f in SENSITIVE_FIELDS if getattr(staff, f)],
        }

    def perform_create(self, serializer) -> None:
        """Delegate to the service so the API and the bulk importer agree.

        Bypasses ``ModelSerializer.save()`` entirely — employee-number
        allocation needs its own transaction boundary, mirroring
        ``StudentViewSet.perform_create`` exactly.
        """
        data = serializer.validated_data
        serializer.instance = create_staff(
            campus=data["campus"],
            department=data.get("department"),
            designation=data.get("designation"),
            reports_to=data.get("reports_to"),
            joining_date=data["joining_date"],
            first_name=data["first_name"],
            last_name=data["last_name"],
            staff_type=data["staff_type"],
            phone=data["phone"],
            photo_file=data.get("photo_file"),
            gender=data.get("gender"),
            date_of_birth=data.get("date_of_birth"),
            employment_type=data.get("employment_type"),
            email=data.get("email"),
            national_id=data.get("national_id"),
            public_bio=data.get("public_bio"),
            show_on_website=data.get("show_on_website", False),
            address=data.get("address"),
            custom_fields=data.get("custom_fields"),
            actor_id=self.request.user.pk,
            tenant_id=self.request.tenant.pk,
        )
        record_audit(
            self.request,
            "create",
            serializer.instance,
            after=self._created_state(serializer.instance),
        )

    @transaction.atomic
    def perform_destroy(self, instance: Staff) -> None:
        """Soft-delete, then end the login as `:exit` does, so a deleted record signs nobody in."""
        lock_staff(instance)
        # Read again under the lock: the caller's reach to the row may have changed.
        instance = self.get_object()
        lock_staff_for_delete(instance)
        super().perform_destroy(instance)
        # Before `end_staff_access`, which can unlink the account the handlers go by.
        exit_hooks.run_exit_handlers(user_id=instance.user_id, actor_id=self.request.user.pk)
        end_staff_access(instance, actor_id=self.request.user.pk, reason="delete")
        sync_staff_photos({instance.photo_file_id})

    @transaction.atomic
    def perform_update(self, serializer) -> None:
        """The mixin's save + audit, then re-derive the visibility of a changed photo or flag."""
        before = serializer.instance
        old_photo_id, old_flag = before.photo_file_id, before.show_on_website
        super().perform_update(serializer)
        staff = serializer.instance
        if staff.photo_file_id != old_photo_id or staff.show_on_website != old_flag:
            sync_staff_photos({old_photo_id, staff.photo_file_id})

    @extend_schema(
        summary="Invite this staff member by email, creating their account if needed",
        request=InviteRequestSerializer,
        responses={
            200: StaffSerializer,
            403: OpenApiResponse(
                description="A role the caller may not give, or a student's or guardian's"
            ),
            409: OpenApiResponse(
                description="email_in_use, already_active, or the staff member has exited"
            ),
            422: OpenApiResponse(description="No email address, or an unknown role"),
        },
    )
    def invite(self, request, pk=None) -> Response:
        staff = self.get_object()
        payload = InviteRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        data = payload.validated_data

        def execute() -> Response:
            lock_staff_row(staff.pk)
            # Read again under the lock: the row, or the caller's reach to it, may have changed.
            current = self.get_object()
            roles_before = held_role_states(current)
            before = {**login_state(current), "roles": roles_before}
            updated = invite_staff(staff=current, roles=data["roles"], actor=request.user)
            roles_after = held_role_states(updated)
            after = {**login_state(updated), "roles": roles_after}
            record_audit(request, "invite", updated, before=before, after=after)
            if roles_after != roles_before:
                record_security_event(
                    request, "auth.role.assigned", before=roles_before, after=roles_after
                )
            return ActionResponse.ok(self.get_serializer(updated).data, message="Invitation sent.")

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="staff:invite",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(
        summary="Exit a staff member (clearance-checked)",
        request=ExitRequestSerializer,
        responses={
            200: StaffSerializer,
            409: OpenApiResponse(
                description="conflict: already exited. last_school_owner: they are the school's "
                "only active owner."
            ),
            422: OpenApiResponse(description="Clearance blockers or invalid dates"),
        },
    )
    def exit(self, request, pk=None) -> Response:
        staff = self.get_object()
        payload = ExitRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        data = payload.validated_data

        def execute() -> Response:
            lock_staff(staff)
            # Read again under the lock: the row, or the caller's reach to it, may have changed.
            current = self.get_object()
            before = self.get_serializer(current).data
            updated = exit_staff(
                staff=current,
                exit_date=data["exit_date"],
                exit_reason=data["exit_reason"],
                exit_type=data["exit_type"],
                actor_id=request.user.pk,
            )
            after = self.get_serializer(updated).data
            record_audit(request, "exit", updated, before=before, after=after)
            return ActionResponse.ok(after, message="Staff member exited.")

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=request.headers.get("Idempotency-Key"),
            endpoint="staff:exit",
            request_data=request.data,
            execute=execute,
        )

    @extend_schema(
        summary="Turn off this staff member's two-factor sign-in and end their sessions",
        request=None,
        responses={
            204: None,
            403: OpenApiResponse(
                description="The account holds a role the caller may not give, or the caller is "
                "impersonating (impersonation_forbidden)"
            ),
            409: OpenApiResponse(
                description="own_mfa_reset, mfa_not_enabled, email_in_use (a guardian's or "
                "student's login too), or the staff member has exited"
            ),
            422: OpenApiResponse(description="A staff member with no account yet"),
        },
    )
    def reset_mfa(self, request, pk=None) -> Response:
        lock_staff_row(self.get_object().pk)
        # Read again under the lock: the row, or the caller's reach to it, may have changed.
        staff = self.get_object()
        user = reset_staff_mfa(staff, actor=request.user)
        record_audit(request, "reset_mfa", staff, after={"user_id": user.pk})
        record_security_event(request, "auth.mfa.reset", user_id=str(user.pk))
        return Response(status=204)


class StaffImportViewSet(_StaffModuleViewSetMixin, viewsets.GenericViewSet):
    """`POST /staff-imports` -> `202` + job (module doc §16)."""

    required_feature = "module.staff"
    required_permission = "staff.staff.import"
    parser_classes = [MultiPartParser]

    @extend_schema(
        summary="Bulk-import staff from a CSV or .xlsx file",
        request=StaffImportRequestSerializer,
        responses={
            202: OpenApiResponse(description="{'data': {'job_id': str, 'status': 'queued'}}"),
            409: QUOTA_EXCEEDED_RESPONSE,
        },
    )
    def create(self, request, *args, **kwargs) -> Response:
        payload = StaffImportRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        upload = payload.validated_data["file"]

        content = read_import_file(upload)

        rows = count_rows(filename=upload.name, data=content)
        if rows:
            # Refuse-only, before a job exists: no warning or notice for rows that may never
            # be created. Each row's create checks again in the job, and advises there.
            assert_room(request.tenant.pk, "staff", adding=rows)

        job = create_job(
            tenant_id=request.tenant.pk,
            job_type="import.staff",
            payload={
                "filename": upload.name,
                "content_base64": base64.b64encode(content).decode(),
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=import_staff_task)
        record_audit(request, "import", job, after={"job_id": str(job.pk), "filename": upload.name})
        return ActionResponse.accepted(str(job.pk), message="Import queued.")


class StaffExportViewSet(_StaffModuleViewSetMixin, viewsets.GenericViewSet):
    """`POST /staff-exports` -> `202` + job."""

    required_feature = "module.staff"
    required_permission = "staff.staff.export"

    @extend_schema(
        summary="Export all staff as CSV",
        request=None,
        responses={
            202: OpenApiResponse(description="{'data': {'job_id': str, 'status': 'queued'}}")
        },
    )
    def create(self, request, *args, **kwargs) -> Response:
        job = create_job(
            tenant_id=request.tenant.pk,
            job_type="export.staff",
            payload={},
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=export_staff_task)
        record_audit(request, "export", job, after={"job_id": str(job.pk)})
        return ActionResponse.accepted(str(job.pk), message="Export queued.")
