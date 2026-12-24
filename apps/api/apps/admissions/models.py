"""Admissions tables — docs/05-database/entities/admissions.md.

Amended by the admissions plan's decisions:

- D5: `applications.public_token` holds sha256(token) hex, never the raw token, and
  `tracking_link_hash` / `tracking_link_expires_at` hold the single-use
  "email me my link" token the same way.
- D7: a decision has a lifecycle (`status`). The spec's single "one active decision"
  unique becomes two partial uniques, so an approved waitlist row can stand while a
  new draft waits for approval. `decided_by`/`decided_at` are set on approval; the
  drafter is `created_by`, and a CHECK keeps the two apart.
- D8: `offer_lapsed` joins the application statuses.
- D10: `leads.follow_up_reminded_at` deduplicates the follow-up reminder.

User references are plain UUIDs (`users(id)`), as in every other module. String columns
use "" for "unset", never NULL (website_cms's convention), so DJ001 holds without a
suppression; a column the entity spec marks nullable reads as "may be empty".
"""

from __future__ import annotations

from django.db import models

from core.tenancy.models import TenantOwnedModel


class CampaignStatus(models.TextChoices):
    DRAFT = "draft", "Draft"
    OPEN = "open", "Open"
    CLOSED = "closed", "Closed"
    ARCHIVED = "archived", "Archived"


class EnquirySource(models.TextChoices):
    WEBSITE = "website", "Website"
    WALK_IN = "walk_in", "Walk-in"
    PHONE = "phone", "Phone"
    REFERRAL = "referral", "Referral"
    EVENT = "event", "Event"
    OTHER = "other", "Other"


class EnquiryStatus(models.TextChoices):
    NEW = "new", "New"
    CONTACTED = "contacted", "Contacted"
    CONVERTED = "converted", "Converted"
    CLOSED = "closed", "Closed"


class LeadStage(models.TextChoices):
    NEW = "new", "New"
    CONTACTED = "contacted", "Contacted"
    ENGAGED = "engaged", "Engaged"
    APPLICATION_STARTED = "application_started", "Application started"
    CONVERTED = "converted", "Converted"
    LOST = "lost", "Lost"


class ApplicationStatus(models.TextChoices):
    DRAFT = "draft", "Draft"
    SUBMITTED = "submitted", "Submitted"
    UNDER_REVIEW = "under_review", "Under review"
    DOCUMENTS_PENDING = "documents_pending", "Documents pending"
    INTERVIEW_SCHEDULED = "interview_scheduled", "Interview scheduled"
    DECISION_PENDING = "decision_pending", "Decision pending"
    ACCEPTED = "accepted", "Accepted"
    REJECTED = "rejected", "Rejected"
    WAITLISTED = "waitlisted", "Waitlisted"
    WITHDRAWN = "withdrawn", "Withdrawn"
    ENROLLED = "enrolled", "Enrolled"
    OFFER_LAPSED = "offer_lapsed", "Offer lapsed"


class SubmittedVia(models.TextChoices):
    PUBLIC_WEBSITE = "public_website", "Public website"
    DASHBOARD = "dashboard", "Dashboard"


class DocumentType(models.TextChoices):
    BIRTH_CERTIFICATE = "birth_certificate", "Birth certificate"
    PHOTO = "photo", "Photo"
    TRANSFER_CERTIFICATE = "transfer_certificate", "Transfer certificate"
    REPORT_CARD = "report_card", "Report card"
    ID_DOCUMENT = "id_document", "ID document"
    GUARDIAN_ID = "guardian_id", "Guardian ID"
    OTHER = "other", "Other"


class VerificationStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    VERIFIED = "verified", "Verified"
    REJECTED = "rejected", "Rejected"


class InterviewMode(models.TextChoices):
    IN_PERSON = "in_person", "In person"
    ONLINE = "online", "Online"


class InterviewStatus(models.TextChoices):
    SCHEDULED = "scheduled", "Scheduled"
    COMPLETED = "completed", "Completed"
    NO_SHOW = "no_show", "No-show"
    CANCELED = "canceled", "Canceled"
    RESCHEDULED = "rescheduled", "Rescheduled"


class Recommendation(models.TextChoices):
    RECOMMEND = "recommend", "Recommend"
    HOLD = "hold", "Hold"
    REJECT = "reject", "Reject"


class DecisionOutcome(models.TextChoices):
    ACCEPTED = "accepted", "Accepted"
    REJECTED = "rejected", "Rejected"
    WAITLISTED = "waitlisted", "Waitlisted"


class DecisionStatus(models.TextChoices):
    PENDING_APPROVAL = "pending_approval", "Pending approval"
    APPROVED = "approved", "Approved"
    RETURNED = "returned", "Returned"
    SUPERSEDED = "superseded", "Superseded"


class OfferReminderStage(models.TextChoices):
    T3 = "t3", "Three days before expiry"
    T1 = "t1", "One day before expiry"


def _reason_given(field: str) -> models.Q:
    return ~models.Q(**{field: ""})


class AdmissionCampaign(TenantOwnedModel):
    """An admission drive for one session, optionally one campus."""

    name = models.CharField(max_length=160)
    academic_session = models.ForeignKey(
        "school_organization.AcademicSession",
        on_delete=models.PROTECT,
        related_name="admission_campaigns",
    )
    campus = models.ForeignKey(
        "school_organization.Campus",
        on_delete=models.PROTECT,
        related_name="admission_campaigns",
        null=True,
        blank=True,
        help_text="Null = all campuses.",
    )
    target_class_ids = models.JSONField(
        default=list, blank=True, help_text="classes(id) the campaign admits into."
    )
    start_date = models.DateField()
    end_date = models.DateField()
    seats_target = models.PositiveIntegerField(null=True, blank=True)
    application_fee = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        null=True,
        blank=True,
        help_text="Shown on the public page only; invoicing is deferred (D1).",
    )
    form_schema = models.JSONField(default=dict, blank=True)
    required_documents = models.JSONField(
        default=list, blank=True, help_text="DocumentType values every application must supply."
    )
    status = models.CharField(
        max_length=15, choices=CampaignStatus.choices, default=CampaignStatus.DRAFT
    )
    is_published_on_website = models.BooleanField(default=False)
    description = models.TextField(blank=True, default="")

    class Meta:
        db_table = "admission_campaigns"
        ordering = ["-start_date", "name"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "academic_session", "campus", "name"],
                condition=models.Q(deleted_at__isnull=True),
                nulls_distinct=False,
                name="admission_campaigns_unique_name",
            ),
            models.CheckConstraint(
                condition=models.Q(end_date__gte=models.F("start_date")),
                name="admission_campaigns_end_after_start",
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "status", "is_published_on_website"],
                name="adm_campaigns_status_idx",
            ),
        ]

    def __str__(self) -> str:
        return self.name


class Enquiry(TenantOwnedModel):
    """A raw first contact from any source; promoted to a lead when qualified."""

    admission_campaign = models.ForeignKey(
        AdmissionCampaign,
        on_delete=models.PROTECT,
        related_name="enquiries",
        null=True,
        blank=True,
        help_text="Null for a general enquiry.",
    )
    source = models.CharField(
        max_length=20, choices=EnquirySource.choices, default=EnquirySource.WALK_IN
    )
    enquirer_name = models.CharField(max_length=160)
    phone = models.CharField(max_length=30)
    email = models.EmailField(max_length=160, blank=True, default="")
    child_name = models.CharField(max_length=160, blank=True, default="")
    child_dob = models.DateField(null=True, blank=True)
    school_class = models.ForeignKey(
        "school_organization.Class",
        on_delete=models.PROTECT,
        related_name="enquiries",
        null=True,
        blank=True,
        db_column="class_id",
    )
    message = models.TextField(blank=True, default="")
    status = models.CharField(
        max_length=15, choices=EnquiryStatus.choices, default=EnquiryStatus.NEW
    )
    closed_reason = models.CharField(max_length=160, blank=True, default="")
    handled_by = models.UUIDField(null=True, blank=True, help_text="users(id); the owner.")

    class Meta:
        db_table = "enquiries"
        ordering = ["-created_at"]
        verbose_name_plural = "enquiries"
        constraints = [
            models.CheckConstraint(
                condition=~models.Q(status=EnquiryStatus.CLOSED) | _reason_given("closed_reason"),
                name="enquiries_closed_reason_required",
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "status", "handled_by"], name="enquiries_status_owner_idx"
            ),
            models.Index(fields=["tenant", "phone"], name="enquiries_phone_idx"),
            models.Index(
                fields=["tenant", "admission_campaign", "source"], name="enquiries_campaign_src_idx"
            ),
        ]

    def __str__(self) -> str:
        return self.enquirer_name


class Lead(TenantOwnedModel):
    """A qualified prospect tracked through the pipeline."""

    enquiry = models.ForeignKey(
        Enquiry,
        on_delete=models.PROTECT,
        related_name="leads",
        null=True,
        blank=True,
        help_text="Null for an imported or direct lead.",
    )
    admission_campaign = models.ForeignKey(
        AdmissionCampaign,
        on_delete=models.PROTECT,
        related_name="leads",
        null=True,
        blank=True,
    )
    guardian_name = models.CharField(max_length=160)
    phone = models.CharField(max_length=30)
    email = models.EmailField(max_length=160, blank=True, default="")
    student_name = models.CharField(max_length=160)
    student_dob = models.DateField(null=True, blank=True)
    school_class = models.ForeignKey(
        "school_organization.Class",
        on_delete=models.PROTECT,
        related_name="leads",
        null=True,
        blank=True,
        db_column="class_id",
    )
    stage = models.CharField(max_length=25, choices=LeadStage.choices, default=LeadStage.NEW)
    lost_reason = models.CharField(max_length=160, blank=True, default="")
    assigned_to = models.UUIDField(null=True, blank=True, help_text="users(id); the owner.")
    lead_score = models.SmallIntegerField(
        null=True, blank=True, help_text="0-100 from AI-ADM-01; null until scored (deferred, D4)."
    )
    score_factors = models.JSONField(null=True, blank=True)
    last_contact_at = models.DateTimeField(null=True, blank=True)
    next_follow_up_at = models.DateTimeField(null=True, blank=True)
    follow_up_reminded_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="When the reminder for the current next_follow_up_at went out (D10).",
    )
    notes = models.TextField(blank=True, default="")

    class Meta:
        db_table = "leads"
        ordering = ["next_follow_up_at", "-created_at"]
        constraints = [
            models.CheckConstraint(
                condition=~models.Q(stage=LeadStage.LOST) | _reason_given("lost_reason"),
                name="leads_lost_reason_required",
            ),
            models.CheckConstraint(
                condition=models.Q(lead_score__isnull=True)
                | models.Q(lead_score__gte=0, lead_score__lte=100),
                name="leads_score_0_to_100",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "stage", "assigned_to"], name="leads_stage_owner_idx"),
            models.Index(fields=["tenant", "next_follow_up_at"], name="leads_follow_up_idx"),
            models.Index(fields=["tenant", "phone"], name="leads_phone_idx"),
            models.Index(fields=["tenant", "lead_score"], name="leads_score_idx"),
        ]

    def __str__(self) -> str:
        return self.student_name


class Application(TenantOwnedModel):
    """A formal application to a campaign."""

    application_no = models.CharField(max_length=30, help_text="From the tenant sequence.")
    admission_campaign = models.ForeignKey(
        AdmissionCampaign, on_delete=models.PROTECT, related_name="applications"
    )
    lead = models.ForeignKey(
        Lead,
        on_delete=models.PROTECT,
        related_name="applications",
        null=True,
        blank=True,
        help_text="Null for a direct application.",
    )
    applicant_name = models.CharField(max_length=160)
    applicant_dob = models.DateField()
    applicant_gender = models.CharField(max_length=20, blank=True, default="")
    guardian_name = models.CharField(max_length=160)
    guardian_phone = models.CharField(max_length=30)
    guardian_email = models.EmailField(max_length=160, blank=True, default="")
    school_class = models.ForeignKey(
        "school_organization.Class",
        on_delete=models.PROTECT,
        related_name="applications",
        db_column="class_id",
    )
    campus = models.ForeignKey(
        "school_organization.Campus",
        on_delete=models.PROTECT,
        related_name="applications",
        null=True,
        blank=True,
    )
    form_data = models.JSONField(default=dict, blank=True)
    submitted_via = models.CharField(
        max_length=20, choices=SubmittedVia.choices, default=SubmittedVia.DASHBOARD
    )
    public_token = models.CharField(
        max_length=64,
        blank=True,
        default="",
        help_text="sha256 hex of the applicant token, empty when none; never the raw token (D5).",
    )
    public_token_issued_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="When the session token was issued; it expires after a fixed lifetime (D5).",
    )
    tracking_link_hash = models.CharField(
        max_length=64,
        blank=True,
        default="",
        help_text="sha256 hex of the single-use emailed link token (D5).",
    )
    tracking_link_expires_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(
        max_length=25, choices=ApplicationStatus.choices, default=ApplicationStatus.DRAFT
    )
    submitted_at = models.DateTimeField(null=True, blank=True)
    application_fee_invoice = models.ForeignKey(
        "fees_finance.FeeInvoice",
        on_delete=models.PROTECT,
        related_name="+",
        null=True,
        blank=True,
        help_text="Always null until the application fee ships (D1).",
    )
    reviewed_by = models.UUIDField(null=True, blank=True, help_text="users(id).")
    review_notes = models.TextField(blank=True, default="")
    withdrawal_reason = models.CharField(
        max_length=500,
        blank=True,
        default="",
        help_text="Why the application was withdrawn; kept here, not in the append-only audit.",
    )

    class Meta:
        db_table = "applications"
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "application_no"], name="applications_unique_number"
            ),
            models.UniqueConstraint(
                fields=["tenant", "public_token"],
                condition=~models.Q(public_token=""),
                name="applications_unique_public_token",
            ),
            models.UniqueConstraint(
                fields=["tenant", "tracking_link_hash"],
                condition=~models.Q(tracking_link_hash=""),
                name="applications_unique_tracking_link",
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "admission_campaign", "status"],
                name="applications_campaign_idx",
            ),
            models.Index(fields=["tenant", "guardian_phone"], name="applications_guardian_idx"),
            models.Index(
                fields=["tenant", "applicant_name", "applicant_dob"],
                name="applications_duplicate_idx",
            ),
        ]

    def __str__(self) -> str:
        return self.application_no


class ApplicationDocument(TenantOwnedModel):
    """An uploaded applicant document and its verification state."""

    application = models.ForeignKey(Application, on_delete=models.PROTECT, related_name="documents")
    document_type = models.CharField(max_length=30, choices=DocumentType.choices)
    title = models.CharField(
        max_length=160,
        blank=True,
        default="",
        help_text="Names an `other` document; enrollment keeps it on the student's copy (D11).",
    )
    file = models.ForeignKey(
        "files.File", on_delete=models.PROTECT, related_name="+", db_column="file_id"
    )
    verification_status = models.CharField(
        max_length=15, choices=VerificationStatus.choices, default=VerificationStatus.PENDING
    )
    verified_by = models.UUIDField(null=True, blank=True, help_text="users(id).")
    verified_at = models.DateTimeField(null=True, blank=True)
    rejection_reason = models.CharField(max_length=255, blank=True, default="")
    extracted_data = models.JSONField(
        null=True, blank=True, help_text="OCR output from AI-ADM-03; null until it ships (D4)."
    )

    class Meta:
        db_table = "application_documents"
        ordering = ["application_id", "document_type", "created_at"]
        constraints = [
            models.CheckConstraint(
                condition=~models.Q(verification_status=VerificationStatus.REJECTED)
                | _reason_given("rejection_reason"),
                name="application_documents_rejection_reason_required",
            ),
            # One live document per file: a file is attached once (`attach_document` checks
            # first; this holds against a concurrent attach).
            models.UniqueConstraint(
                fields=["file"],
                condition=models.Q(deleted_at__isnull=True),
                name="application_documents_file_live_uniq",
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "application", "document_type"], name="app_documents_type_idx"
            ),
            models.Index(fields=["tenant", "verification_status"], name="app_documents_status_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.document_type} for {self.application_id}"


class ApplicationDocumentUpload(TenantOwnedModel):
    """A slot the public presign handed out (D6, ADR-0043): which application, type and title
    a `pending` File is for. `:confirm` makes it an `ApplicationDocument`; until then no
    document row exists, so staff never see bytes that may not have arrived. The row stays
    afterwards as the record that the slot was issued."""

    application = models.ForeignKey(Application, on_delete=models.PROTECT, related_name="uploads")
    file = models.ForeignKey(
        "files.File", on_delete=models.PROTECT, related_name="+", db_column="file_id"
    )
    document_type = models.CharField(max_length=30, choices=DocumentType.choices)
    title = models.CharField(max_length=160, blank=True, default="")

    class Meta:
        db_table = "application_document_uploads"
        ordering = ["created_at"]
        constraints = [
            models.UniqueConstraint(fields=["file"], name="application_document_uploads_file_uniq"),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "application", "document_type"], name="app_doc_uploads_type_idx"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.document_type} upload for {self.application_id}"


class Interview(TenantOwnedModel):
    """A scheduled interview and, once held, its outcome."""

    application = models.ForeignKey(
        Application, on_delete=models.PROTECT, related_name="interviews"
    )
    scheduled_at = models.DateTimeField()
    duration_minutes = models.PositiveSmallIntegerField(default=30)
    mode = models.CharField(
        max_length=15, choices=InterviewMode.choices, default=InterviewMode.IN_PERSON
    )
    location = models.CharField(
        max_length=160, blank=True, default="", help_text="Room name or meeting URL."
    )
    interviewer = models.ForeignKey(
        "staff_management.Staff",
        on_delete=models.PROTECT,
        related_name="admission_interviews",
        db_column="interviewer_id",
    )
    status = models.CharField(
        max_length=15, choices=InterviewStatus.choices, default=InterviewStatus.SCHEDULED
    )
    score = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    remarks = models.TextField(blank=True, default="")
    recommendation = models.CharField(
        max_length=15, choices=Recommendation.choices, blank=True, default=""
    )
    rescheduled_from = models.ForeignKey(
        "self",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
        help_text="The `rescheduled` row this one replaced; null for a first booking.",
    )
    reminder_sent_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="When the day-before reminder was sent; it is sent once.",
    )

    class Meta:
        db_table = "interviews"
        ordering = ["scheduled_at"]
        constraints = [
            # One live booking per application: a new time goes through `:reschedule`.
            models.UniqueConstraint(
                fields=["application"],
                condition=models.Q(status=InterviewStatus.SCHEDULED, deleted_at__isnull=True),
                name="interviews_one_scheduled_per_application",
            ),
            models.CheckConstraint(
                condition=~models.Q(status=InterviewStatus.COMPLETED)
                | (models.Q(score__isnull=False) & _reason_given("recommendation")),
                name="interviews_completed_has_score_and_recommendation",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "application"], name="interviews_application_idx"),
            models.Index(
                fields=["tenant", "interviewer", "scheduled_at"],
                name="interviews_interviewer_idx",
            ),
            models.Index(fields=["tenant", "status", "scheduled_at"], name="interviews_status_idx"),
        ]

    def __str__(self) -> str:
        return f"Interview for {self.application_id} at {self.scheduled_at}"


class AdmissionDecision(TenantOwnedModel):
    """A drafted decision, its approval, the offer window and the enrollment link (D7)."""

    application = models.ForeignKey(Application, on_delete=models.PROTECT, related_name="decisions")
    decision = models.CharField(max_length=15, choices=DecisionOutcome.choices)
    status = models.CharField(
        max_length=20, choices=DecisionStatus.choices, default=DecisionStatus.PENDING_APPROVAL
    )
    decided_by = models.UUIDField(
        null=True, blank=True, help_text="users(id); the approver, never created_by."
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    reason = models.TextField(blank=True, default="")
    offer_expires_at = models.DateTimeField(null=True, blank=True)
    offer_confirmed_at = models.DateTimeField(null=True, blank=True)
    offer_reminder_stage = models.CharField(
        max_length=5,
        choices=OfferReminderStage.choices,
        blank=True,
        default="",
        help_text="The last offer reminder sent, so the sweep sends each once (D9).",
    )
    seat_override_reason = models.TextField(
        blank=True, default="", help_text="Why an accept beyond seats_target was approved."
    )
    waitlist_position = models.PositiveSmallIntegerField(
        null=True, blank=True, help_text="Ordered within (campaign, class) when waitlisted."
    )
    enrolled_student = models.ForeignKey(
        "student_management.Student",
        on_delete=models.PROTECT,
        related_name="+",
        null=True,
        blank=True,
        db_column="enrolled_student_id",
    )
    enrolled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "admission_decisions"
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "application"],
                condition=models.Q(status=DecisionStatus.PENDING_APPROVAL, deleted_at__isnull=True),
                name="admission_decisions_one_pending",
            ),
            models.UniqueConstraint(
                fields=["tenant", "application"],
                condition=models.Q(status=DecisionStatus.APPROVED, deleted_at__isnull=True),
                name="admission_decisions_one_approved",
            ),
            # Segregation of duties as far as a CHECK carries it, behind approve_decision.
            models.CheckConstraint(
                condition=models.Q(decided_by__isnull=True)
                | ~models.Q(decided_by=models.F("created_by")),
                name="admission_decisions_approver_not_drafter",
            ),
            models.CheckConstraint(
                condition=~models.Q(
                    decision__in=[DecisionOutcome.REJECTED, DecisionOutcome.WAITLISTED]
                )
                | _reason_given("reason"),
                name="admission_decisions_reason_required",
            ),
            models.CheckConstraint(
                condition=~models.Q(
                    decision=DecisionOutcome.ACCEPTED, status=DecisionStatus.APPROVED
                )
                | models.Q(offer_expires_at__isnull=False),
                name="admission_decisions_offer_expiry_required",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "decision"], name="adm_decisions_outcome_idx"),
            models.Index(fields=["tenant", "waitlist_position"], name="adm_decisions_waitlist_idx"),
            models.Index(fields=["tenant", "offer_expires_at"], name="adm_decisions_expiry_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.decision} ({self.status}) for {self.application_id}"
