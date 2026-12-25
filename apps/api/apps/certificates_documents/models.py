"""Certificates & Documents tables (docs/05-database/entities/documents.md).

A template is versioned; a generated document pins the version it was made from and carries the
approval workflow; an issued certificate is the permanent registry row. Text columns are blank
when unset, never null. User ids are plain UUID columns, as elsewhere in the tenant tables: a
foreign key to the platform's `users` table could not check that the user is of this school.
"""

from __future__ import annotations

from django.contrib.postgres.fields import ArrayField
from django.db import models
from django.db.models import Q

from core.approvals.chain import StepKind
from core.tenancy.models import Tenant, TenantOwnedModel, TimestampedModel

VERIFICATION_CODE_LENGTH = 43
TEMPLATE_CODE_LENGTH = 60
# `create_template` tells a code race from any other integrity error by this name.
TEMPLATE_VERSION_CONSTRAINT = "document_templates_unique_version"
# `request_certificate` tells a second open request from any other integrity error by this name.
ONE_OPEN_REQUEST_CONSTRAINT = "generated_documents_one_open_request"
# `bulk.services` tells a repeated bulk job from any other integrity error by these names.
ONE_PER_BATCH_STUDENT_CONSTRAINT = "generated_documents_one_per_batch_student"
ONE_PER_BATCH_STAFF_CONSTRAINT = "generated_documents_one_per_batch_staff"


class TemplateCategory(models.TextChoices):
    BONAFIDE = "bonafide", "Bonafide certificate"
    TRANSFER_CERTIFICATE = "transfer_certificate", "Transfer certificate"
    CHARACTER_CERTIFICATE = "character_certificate", "Character certificate"
    STAFF_EXPERIENCE_LETTER = "staff_experience_letter", "Experience letter"
    STAFF_APPOINTMENT_LETTER = "staff_appointment_letter", "Appointment letter"
    STAFF_NOC = "staff_noc", "No objection certificate"
    CUSTOM = "custom", "Custom"


class SubjectType(models.TextChoices):
    STUDENT = "student", "Student"
    STAFF = "staff", "Staff"
    OTHER = "other", "Other"


class PaperSize(models.TextChoices):
    A4 = "A4", "A4"
    LETTER = "Letter", "Letter"


class Orientation(models.TextChoices):
    PORTRAIT = "portrait", "Portrait"
    LANDSCAPE = "landscape", "Landscape"


class TemplateStatus(models.TextChoices):
    DRAFT = "draft", "Draft"
    ACTIVE = "active", "Active"
    SUPERSEDED = "superseded", "Superseded"
    DEACTIVATED = "deactivated", "Deactivated"


class DocumentStatus(models.TextChoices):
    DRAFT = "draft", "Draft"
    PENDING_APPROVAL = "pending_approval", "Pending approval"
    APPROVED = "approved", "Approved"
    REJECTED = "rejected", "Rejected"
    CANCELLED = "cancelled", "Cancelled"
    ISSUED = "issued", "Issued"


# Not decided, dropped or issued yet.
OPEN_DOCUMENT_STATUSES = (
    DocumentStatus.DRAFT,
    DocumentStatus.PENDING_APPROVAL,
    DocumentStatus.APPROVED,
)


class ApprovalStepDecision(models.TextChoices):
    PENDING = "pending", "Pending"
    APPROVED = "approved", "Approved"
    REJECTED = "rejected", "Rejected"
    SKIPPED = "skipped", "Skipped"


class CertificateStatus(models.TextChoices):
    ISSUED = "issued", "Issued"
    REVOKED = "revoked", "Revoked"


class SubjectScopedModel(TenantOwnedModel):
    """Record scopes of a row about a student or a member of staff (auth-and-rbac.md §2.3).

    `own` and `assigned` are the student's own hooks, so a guardian and a class teacher reach
    exactly the students they reach elsewhere, and neither ever matches a staff row. A row with
    no subject has no campus, so a campus-scoped role does not see it.
    """

    class Meta:
        abstract = True

    @classmethod
    def filter_owned_by_user(cls, queryset, user):
        from apps.student_management.models import Student

        return queryset.filter(
            student__in=Student.filter_owned_by_user(Student.objects.alive(), user)
        )

    @classmethod
    def filter_assigned_to_user(cls, queryset, user):
        from apps.student_management.models import Student

        return queryset.filter(
            student__in=Student.filter_assigned_to_user(Student.objects.alive(), user)
        )

    @classmethod
    def filter_by_campus(cls, queryset, campus_ids):
        return queryset.filter(
            Q(student__campus_id__in=campus_ids) | Q(staff__campus_id__in=campus_ids)
        )


class DocumentTemplate(TenantOwnedModel):
    """One version of a certificate or letter template. Editing the content adds a version."""

    name = models.CharField(max_length=150)
    code = models.CharField(
        max_length=TEMPLATE_CODE_LENGTH, help_text="Stable across versions, e.g. bonafide."
    )
    category = models.CharField(max_length=40, choices=TemplateCategory.choices)
    subject_type = models.CharField(max_length=20, choices=SubjectType.choices)
    body_html = models.TextField(help_text="HTML with {{merge.field}} placeholders.")
    merge_fields = models.JSONField(
        default=list, blank=True, help_text="[{key, label, source(record|manual), required}]."
    )
    paper_size = models.CharField(max_length=10, choices=PaperSize.choices, default=PaperSize.A4)
    orientation = models.CharField(
        max_length=10, choices=Orientation.choices, default=Orientation.PORTRAIT
    )
    header_config = models.JSONField(default=dict, blank=True)
    signatory_config = models.JSONField(
        default=list, blank=True, help_text="[{title, name_source, signature_file_id}]."
    )
    locale = models.CharField(
        max_length=10, blank=True, default="", help_text="Blank: the school's default language."
    )
    version = models.PositiveIntegerField(default=1)
    status = models.CharField(
        max_length=20, choices=TemplateStatus.choices, default=TemplateStatus.DRAFT
    )
    requires_approval = models.BooleanField(
        default=True, help_text="False is allowed for bonafide certificates only."
    )
    approval_chain = models.JSONField(
        null=True,
        blank=True,
        help_text="[{kind, role_id?}]; null uses the school's default chain.",
    )
    one_per_session = models.BooleanField(
        default=False,
        help_text="Student templates: one active certificate per student and session.",
    )
    requestable_in_portal = models.BooleanField(
        default=False, help_text="Students and guardians may ask for it."
    )
    serial_format = models.CharField(
        max_length=60, blank=True, default="", help_text="Blank: the default serial format."
    )

    class Meta:
        db_table = "document_templates"
        ordering = ["name", "-version"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "code", "locale", "version"],
                name=TEMPLATE_VERSION_CONSTRAINT,
                condition=Q(deleted_at__isnull=True),
            ),
            models.UniqueConstraint(
                fields=["tenant", "code", "locale"],
                name="document_templates_one_active",
                condition=Q(status=TemplateStatus.ACTIVE, deleted_at__isnull=True),
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "category", "status"], name="doc_templates_category_idx")
        ]

    def __str__(self) -> str:
        return f"{self.name} v{self.version}"


class GeneratedDocument(SubjectScopedModel):
    """One document made from a template version, with its workflow status and merge values."""

    document_template = models.ForeignKey(
        DocumentTemplate, on_delete=models.PROTECT, related_name="documents"
    )
    subject_type = models.CharField(max_length=20, choices=SubjectType.choices)
    student = models.ForeignKey(
        "student_management.Student",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="generated_documents",
    )
    staff = models.ForeignKey(
        "staff_management.Staff",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="generated_documents",
    )
    merge_data = models.JSONField(
        default=dict, blank=True, help_text="The resolved merge values, kept for re-rendering."
    )
    purpose = models.CharField(max_length=300, blank=True, default="")
    status = models.CharField(
        max_length=30, choices=DocumentStatus.choices, default=DocumentStatus.DRAFT
    )
    requested_in_portal = models.BooleanField(
        default=False,
        help_text="A student or guardian (`created_by`) asked for it through the portal.",
    )
    preparer_ids = ArrayField(
        models.UUIDField(),
        default=list,
        blank=True,
        help_text="users(id) of everyone who created or edited it; append-only.",
    )
    approved_by = models.UUIDField(
        null=True, blank=True, help_text="users(id) of the final approver; never a preparer."
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    rejection_reason = models.TextField(blank=True, default="")
    cancel_reason = models.TextField(
        blank=True, default="", help_text="Required once the document was submitted."
    )
    file = models.ForeignKey(
        "files.File",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
        help_text="The PDF; fixed once issued.",
    )
    batch_job = models.ForeignKey(
        "jobs.BackgroundJob",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
        help_text="The bulk job that made it.",
    )

    class Meta:
        db_table = "generated_documents"
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(
                        subject_type=SubjectType.STUDENT,
                        student__isnull=False,
                        staff__isnull=True,
                    )
                    | Q(
                        subject_type=SubjectType.STAFF,
                        student__isnull=True,
                        staff__isnull=False,
                    )
                    | Q(
                        subject_type=SubjectType.OTHER,
                        student__isnull=True,
                        staff__isnull=True,
                    )
                ),
                name="generated_documents_subject_matches",
            ),
            models.UniqueConstraint(
                fields=["tenant", "student", "document_template"],
                name=ONE_OPEN_REQUEST_CONSTRAINT,
                condition=Q(
                    requested_in_portal=True,
                    status__in=OPEN_DOCUMENT_STATUSES,
                    deleted_at__isnull=True,
                ),
            ),
            # `batch_job` is emptied when the old job is pruned, so an empty one never clashes.
            models.UniqueConstraint(
                fields=["tenant", "batch_job", "student"],
                name=ONE_PER_BATCH_STUDENT_CONSTRAINT,
                condition=Q(batch_job__isnull=False, student__isnull=False),
            ),
            models.UniqueConstraint(
                fields=["tenant", "batch_job", "staff"],
                name=ONE_PER_BATCH_STAFF_CONSTRAINT,
                condition=Q(batch_job__isnull=False, staff__isnull=False),
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "status"], name="generated_docs_status_idx"),
            models.Index(fields=["tenant", "student"], name="generated_docs_student_idx"),
            models.Index(fields=["tenant", "staff"], name="generated_docs_staff_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.document_template_id} ({self.status})"


class CertificateApproval(TenantOwnedModel):
    """One step of a document's approval chain; every step is created at submission (ADR-0047)."""

    generated_document = models.ForeignKey(
        GeneratedDocument, on_delete=models.PROTECT, related_name="approvals"
    )
    level = models.PositiveSmallIntegerField(help_text="1-based step order.")
    step_kind = models.CharField(max_length=20, choices=StepKind.choices)
    assignee_role_id = models.UUIDField(
        null=True, blank=True, help_text="roles(id) for a `role` step; copied from the chain."
    )
    assignee_user_id = models.UUIDField(
        null=True, blank=True, help_text="users(id); filled when the step becomes current."
    )
    approver_id = models.UUIDField(
        null=True, blank=True, help_text="users(id); set on decision, never a preparer."
    )
    decision = models.CharField(
        max_length=20, choices=ApprovalStepDecision.choices, default=ApprovalStepDecision.PENDING
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    note = models.CharField(max_length=500, blank=True, default="")

    class Meta:
        db_table = "certificate_approvals"
        ordering = ["level"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "generated_document", "level"],
                name="certificate_approvals_unique_level",
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "approver_id", "decision"], name="cert_approvals_approver_idx"
            ),
            models.Index(
                fields=["tenant", "assignee_user_id", "decision"],
                name="cert_approvals_assignee_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"level {self.level}: {self.decision}"


# The certificates that hold a student's one place per session.
HOLDS_THE_SESSION = Q(
    one_per_session=True,
    student__isnull=False,
    status=CertificateStatus.ISSUED,
    is_duplicate=False,
)


class IssuedCertificate(SubjectScopedModel):
    """The permanent registry row of an issued certificate.

    Never deleted, soft or hard; only the revocation columns change after issue.
    """

    generated_document = models.OneToOneField(
        GeneratedDocument, on_delete=models.PROTECT, related_name="issued_certificate"
    )
    certificate_type = models.CharField(
        max_length=40,
        choices=TemplateCategory.choices,
        help_text="The template's category, copied at issue.",
    )
    template_code = models.CharField(
        max_length=TEMPLATE_CODE_LENGTH, help_text="The template's code, copied at issue."
    )
    student = models.ForeignKey(
        "student_management.Student",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="issued_certificates",
    )
    staff = models.ForeignKey(
        "staff_management.Staff",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="issued_certificates",
    )
    academic_session = models.ForeignKey(
        "school_organization.AcademicSession",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    one_per_session = models.BooleanField(
        default=False, help_text="Copied from the template at issue."
    )
    serial_number = models.CharField(max_length=60)
    verification_code = models.CharField(
        max_length=VERIFICATION_CODE_LENGTH,
        unique=True,
        help_text="Random and unique across schools; opens the public verify page.",
    )
    holder_name = models.CharField(max_length=200, help_text="The name as printed.")
    issued_at = models.DateTimeField()
    approved_by = models.UUIDField(
        null=True, blank=True, help_text="users(id); null when issued without approval."
    )
    auto_approved = models.BooleanField(
        default=False, help_text="Issued from a template that needs no approval."
    )
    expires_at = models.DateTimeField(null=True, blank=True)
    is_duplicate = models.BooleanField(default=False)
    original_certificate = models.ForeignKey(
        "self", on_delete=models.PROTECT, null=True, blank=True, related_name="duplicates"
    )
    status = models.CharField(
        max_length=20, choices=CertificateStatus.choices, default=CertificateStatus.ISSUED
    )
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_by = models.UUIDField(null=True, blank=True, help_text="users(id).")
    revoke_reason = models.TextField(blank=True, default="")

    class Meta:
        db_table = "issued_certificates"
        ordering = ["-issued_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "serial_number"], name="issued_certificates_unique_serial"
            ),
            # The target of the verification route's composite foreign key.
            models.UniqueConstraint(
                fields=["id", "tenant"], name="issued_certificates_id_tenant_uniq"
            ),
            models.CheckConstraint(
                condition=(
                    Q(approved_by__isnull=False, auto_approved=False)
                    | Q(approved_by__isnull=True, auto_approved=True)
                ),
                name="issued_certificates_approver_or_auto",
            ),
            # Nulls are equal in both, so two certificates with no session still collide.
            models.UniqueConstraint(
                fields=["tenant", "student", "certificate_type", "academic_session"],
                name="issued_certificates_one_active",
                condition=HOLDS_THE_SESSION & ~Q(certificate_type=TemplateCategory.CUSTOM),
                nulls_distinct=False,
            ),
            # A school's custom templates share one type, so their code tells them apart.
            models.UniqueConstraint(
                fields=["tenant", "student", "template_code", "academic_session"],
                name="issued_certificates_one_active_custom",
                condition=HOLDS_THE_SESSION & Q(certificate_type=TemplateCategory.CUSTOM),
                nulls_distinct=False,
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "certificate_type", "issued_at"], name="issued_certs_type_idx"
            ),
            models.Index(fields=["tenant", "student"], name="issued_certs_student_idx"),
        ]

    def __str__(self) -> str:
        return self.serial_number


class CertificateVerificationRoute(TimestampedModel):
    """Verification code -> tenant and certificate, read by the public page before any tenant
    is known.

    Platform scope: no RLS and not a `TenantOwnedModel`, because the lookup has no tenant to
    bind. A composite foreign key `(certificate_id, tenant_id) -> issued_certificates
    (id, tenant_id)` makes the database refuse a route whose tenant is not its certificate's.
    """

    code = models.CharField(max_length=VERIFICATION_CODE_LENGTH, unique=True)
    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name="+")
    certificate = models.OneToOneField(
        IssuedCertificate, on_delete=models.CASCADE, related_name="+"
    )

    objects = models.Manager()

    class Meta:
        db_table = "certificate_verification_routes"

    def __str__(self) -> str:
        return f"{self.certificate_id} -> {self.tenant_id}"
