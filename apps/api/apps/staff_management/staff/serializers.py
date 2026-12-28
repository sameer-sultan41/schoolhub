"""Serializers for `/staff` and its bulk import request (module doc §16).

Shape validation lives here; rules that need to look at other rows live in
``services`` and are invoked from the viewset (create) or ``validate_*``
(update), so the same rule applies whether the write arrives from the API or
the bulk importer — mirrors student_management/serializers.py exactly.

Foreign keys are exposed with their ``_id`` suffix to match the column names in
docs/05-database/entities/people.md and the filter names in the module doc §16.
"""

from __future__ import annotations

from typing import Any

from rest_framework import serializers

from apps.school_organization.models import Campus, Department
from apps.staff_management import uploads
from apps.staff_management.models import (
    EXITED_EMPLOYMENT_STATUSES,
    Designation,
    EmploymentStatus,
    Staff,
)
from apps.staff_management.serializers import READ_ONLY_FIELDS, _fk
from apps.staff_management.services import staff_account
from apps.staff_management.staff.privacy import SENSITIVE_FIELDS, sees_sensitive_fields
from apps.staff_management.staff.services.create import (
    assert_department_active,
    assert_designation_active,
    assert_employee_number_immutable,
    assert_national_id_available,
    assert_reports_to_acyclic,
)
from apps.staff_management.staff.services.reset_mfa import may_reset_mfa
from apps.staff_management.staff_roles.serializers import StaffRoleGrantSerializer
from core.files.models import File
from core.files.serializers import SignedFileURLField
from core.files.services import assert_file_usable
from core.rbac.impersonation import is_impersonated

# More roles than any one person holds; keeps an invite's checks bounded.
MAX_INVITE_ROLES = 20


class StaffSerializer(serializers.ModelSerializer):
    campus_id = _fk(Campus, source="campus")
    department_id = _fk(Department, source="department", required=False, allow_null=True)
    designation_id = _fk(Designation, source="designation", required=False, allow_null=True)
    reports_to_staff_id = _fk(Staff, source="reports_to", required=False, allow_null=True)
    photo_file_id = _fk(File, source="photo_file", required=False, allow_null=True)
    # The photo above as a display link. get_queryset's select_related("photo_file") keeps it
    # from costing a query per row.
    photo_url = SignedFileURLField(source="photo_file")
    # Explicitly optional, not read-only: the service always generates it
    # server-side on create (viewset.py's perform_create never reads it out of
    # validated_data) and validate_employee_number rejects a changed value on
    # update with a specific message — mirrors StudentSerializer.admission_number.
    employee_number = serializers.CharField(max_length=32, required=False)
    # The directory renders a campus, a department and a designation, not three
    # UUIDs. Same reasoning as StudentSerializer's campus_name: read through the FK
    # so retrieve and create work too, and lean on the select_related get_queryset
    # already does. Department and designation are both optional on a staff record.
    campus_name = serializers.CharField(source="campus.name", read_only=True)
    department_name = serializers.CharField(
        source="department.name", read_only=True, allow_null=True
    )
    designation_name = serializers.CharField(
        source="designation.name", read_only=True, allow_null=True
    )

    login_email = serializers.SerializerMethodField(
        help_text="The address the linked account signs in with, which does not follow `email`. "
        "Null with no account, or when sensitive_fields_visible is false."
    )
    sensitive_fields_visible = serializers.SerializerMethodField(
        help_text="Whether national_id, date_of_birth, address and exit_reason are shown. When "
        "false they are null whatever is stored."
    )

    class Meta:
        model = Staff
        fields: tuple[str, ...] = (
            "id",
            "employee_number",
            "user_id",
            "first_name",
            "last_name",
            "gender",
            "date_of_birth",
            "photo_file_id",
            "photo_url",
            "staff_type",
            "campus_id",
            "campus_name",
            "department_id",
            "department_name",
            "designation_id",
            "designation_name",
            "reports_to_staff_id",
            "employment_type",
            "employment_status",
            "joining_date",
            "exit_date",
            "exit_reason",
            "email",
            "login_email",
            "phone",
            "national_id",
            "public_bio",
            "show_on_website",
            "address",
            "custom_fields",
            "sensitive_fields_visible",
            "created_at",
            "updated_at",
        )
        # employment_status/exit_date/exit_reason move only through the :exit
        # colon-action (§4/§7 exit workflow), never a plain PATCH.
        # user_id: set only by `:invite` (ADR-0033). A writable link let a caller point a
        # staff row at someone else's login, which `:exit` would then deactivate.
        read_only_fields = (
            *READ_ONLY_FIELDS,
            "employment_status",
            "exit_date",
            "exit_reason",
            "user_id",
        )

    def get_login_email(self, staff: Staff) -> str | None:
        if staff.user_id is None:  # an exit can unlink the account after the row was annotated
            return None
        # Annotated by the viewset's queryset; a row a service has just re-read is looked up.
        if hasattr(staff, "login_email"):
            return staff.login_email
        user = staff_account(staff)
        return user.email if user else None

    def get_sensitive_fields_visible(self, staff: Staff) -> bool:
        request = self.context.get("request")
        return sees_sensitive_fields(request.user if request else None, staff)

    def to_representation(self, instance: Staff) -> dict[str, Any]:
        data = super().to_representation(instance)
        if not data["sensitive_fields_visible"]:
            data.update(dict.fromkeys((*SENSITIVE_FIELDS, "login_email")))
        return data

    def validate_photo_file_id(self, value: File | None) -> File | None:
        # `_fk()` only proves the file exists in this tenant. Without this, a PATCH could
        # point the photo at any ready file (a CNIC scan) and photo_url would sign it for
        # every viewer. The current photo passes unchecked: edits re-send it unchanged.
        if value is not None and value.pk != getattr(self.instance, "photo_file_id", None):
            assert_file_usable(file=value, purpose=uploads.STAFF_PHOTO.key)
        return value

    def validate_employee_number(self, value: str) -> str:
        if self.instance is not None:
            assert_employee_number_immutable(instance=self.instance, new_value=value)
        return value

    def validate_national_id(self, value: str | None) -> str | None:
        if value:
            tenant = self.context["request"].tenant
            assert_national_id_available(
                tenant_id=tenant.pk, national_id=value, instance=self.instance
            )
        return value

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        # Only a new one must be active: someone may hold one that was deactivated later, and an
        # edit re-sends it unchanged (lesson L18).
        department, designation = attrs.get("department"), attrs.get("designation")
        tenant = self.context["request"].tenant
        if department is not None and department.pk != getattr(
            self.instance, "department_id", None
        ):
            assert_department_active(department=department, tenant_id=tenant.pk)
        if designation is not None and designation.pk != getattr(
            self.instance, "designation_id", None
        ):
            assert_designation_active(designation=designation, tenant_id=tenant.pk)
        reports_to = attrs.get("reports_to", getattr(self.instance, "reports_to", None))
        if reports_to is not None:
            assert_reports_to_acyclic(staff=self.instance, reports_to=reports_to)
        return attrs


class StaffDetailSerializer(StaffSerializer):
    """`GET /staff/{id}`: the record, plus what only the detail screen asks."""

    can_reset_mfa = serializers.SerializerMethodField(
        help_text="Two-factor sign-in is on for this person's login and the caller may reset it "
        "with :reset-mfa. False says no more than that."
    )

    class Meta(StaffSerializer.Meta):
        fields = (*StaffSerializer.Meta.fields, "can_reset_mfa")

    def get_can_reset_mfa(self, staff: Staff) -> bool:
        request = self.context["request"]
        return not is_impersonated(request) and may_reset_mfa(staff, actor=request.user)


class InviteRequestSerializer(serializers.Serializer):
    """``roles`` apply when the account is created or re-invited after an exit;

    a resend to a pending invitee ignores them (services/invite.py's ``invite_staff``).
    """

    roles = StaffRoleGrantSerializer(
        many=True, required=False, default=list, max_length=MAX_INVITE_ROLES
    )

    def validate_roles(self, roles: list[dict[str, Any]]) -> list[dict[str, Any]]:
        seen: list[dict[str, Any]] = []
        errors: dict[str, Any] = {}
        for index, role in enumerate(roles):
            if role in seen:
                errors[str(index)] = {"role_id": "This role is listed twice."}
            seen.append(role)
        if errors:
            raise serializers.ValidationError(errors)
        return roles

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        # Ignoring the field this replaced would invite someone with no role at all.
        if "role_ids" in self.initial_data:
            raise serializers.ValidationError(
                {"role_ids": "Send roles, each with a role_id and a scope, instead."}
            )
        return attrs


class ExitRequestSerializer(serializers.Serializer):
    exit_date = serializers.DateField()
    exit_reason = serializers.CharField(max_length=300)
    # Optional, defaulting to the most common case — resignation — so existing callers
    # that only ever sent exit_date/exit_reason keep working unchanged; a caller that
    # knows this was a retirement or termination can now say so explicitly instead of
    # every exit being recorded as a resignation regardless of the real reason.
    exit_type = serializers.ChoiceField(
        choices=list(EXITED_EMPLOYMENT_STATUSES),
        required=False,
        default=EmploymentStatus.RESIGNED,
    )


class StaffImportRequestSerializer(serializers.Serializer):
    """`POST /staff-imports` (multipart) — mirrors StudentImportRequestSerializer:

    the file goes straight into the background job's own payload, not through
    core.files' two-step presigned flow (that's for binary media served back
    out to users later; an import file is read once, synchronously).
    """

    file = serializers.FileField()
