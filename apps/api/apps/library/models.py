"""Models for the library module (docs/05-database/entities/library-transport-inventory.md).

Text columns use "" for "unset", never NULL, as in website_cms.
"""

from __future__ import annotations

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models.functions import Upper

from core.tenancy.models import TenantOwnedModel

#: Also the longest catalogue search and the longest AI search question.
TITLE_MAX_LENGTH = 255
#: Also the longest code a stock audit scan accepts.
BARCODE_MAX_LENGTH = 100

# Named here because apps/library/duplicates.py maps each one to the request field it is about.
CATEGORY_NAME_UNIQUE = "book_categories_name_unique"
TITLE_ISBN_UNIQUE = "book_titles_isbn_unique"
COPY_ACCESSION_UNIQUE = "book_copies_accession_unique"
COPY_BARCODE_UNIQUE = "book_copies_barcode_unique"
MEMBER_NO_UNIQUE = "library_members_member_no_unique"
MEMBER_STUDENT_UNIQUE = "library_members_student_unique"
MEMBER_USER_UNIQUE = "library_members_user_unique"

# Not about a request field: circulation/services.py reports it as a conflict.
LOAN_OPEN_COPY_UNIQUE = "book_issues_open_copy_unique"

# Not about a request field either: fines/services.py reports it as a conflict.
FINE_LOAN_TYPE_UNIQUE = "library_fines_loan_type_unique"

# stock_audits/services.py reports it as a conflict.
STOCK_AUDIT_OPEN_UNIQUE = "library_stock_audits_open_unique"


class CopyCondition(models.TextChoices):
    NEW = "new", "New"
    GOOD = "good", "Good"
    FAIR = "fair", "Fair"
    DAMAGED = "damaged", "Damaged"


class CopyStatus(models.TextChoices):
    AVAILABLE = "available", "Available"
    ISSUED = "issued", "Issued"
    RESERVED = "reserved", "Reserved"
    LOST = "lost", "Lost"
    DAMAGED = "damaged", "Damaged"
    WITHDRAWN = "withdrawn", "Withdrawn"


#: Statuses of a copy the library no longer holds; `total_copies` leaves them out.
NOT_HELD_STATUSES = (CopyStatus.LOST, CopyStatus.WITHDRAWN)


class MemberType(models.TextChoices):
    STUDENT = "student", "Student"
    STAFF = "staff", "Staff"


class MemberStatus(models.TextChoices):
    ACTIVE = "active", "Active"
    SUSPENDED = "suspended", "Suspended"
    CLOSED = "closed", "Closed"


class LoanStatus(models.TextChoices):
    ISSUED = "issued", "Issued"
    OVERDUE = "overdue", "Overdue"
    RETURNED = "returned", "Returned"
    LOST = "lost", "Lost"


#: Loans whose book is still out.
OPEN_LOAN_STATUSES = (LoanStatus.ISSUED, LoanStatus.OVERDUE)


class LibraryFineType(models.TextChoices):
    OVERDUE = "overdue", "Overdue"
    LOST = "lost", "Lost"
    DAMAGE = "damage", "Damage"


#: The fine types staff may charge by hand. An overdue fine is only ever calculated.
CHARGEABLE_FINE_TYPES = [
    (fine_type.value, fine_type.label)
    for fine_type in (LibraryFineType.LOST, LibraryFineType.DAMAGE)
]


class LibraryFineStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    POSTED = "posted", "Posted"
    WAIVED = "waived", "Waived"


class ShownFineStatus(models.TextChoices):
    """A fine's status as the API shows it. `paid` comes from finance and is never stored."""

    PENDING = "pending", "Pending"
    POSTED = "posted", "Posted"
    PAID = "paid", "Paid"
    WAIVED = "waived", "Waived"


class ReturnCondition(models.TextChoices):
    GOOD = "good", "Good"
    FAIR = "fair", "Fair"
    DAMAGED = "damaged", "Damaged"


class StockAuditStatus(models.TextChoices):
    OPEN = "open", "In progress"
    CLOSED = "closed", "Closed"


class StockAuditDifference(models.TextChoices):
    """How the scans of a stock audit disagree with the catalogue."""

    MISSING = "missing", "Missing"
    UNEXPECTED = "unexpected", "Unexpected"
    ON_LOAN = "on_loan", "On loan"


class BookCategory(TenantOwnedModel):
    """A shelf category; `parent` nests one under another."""

    name = models.CharField(max_length=100)
    parent = models.ForeignKey(
        "self", on_delete=models.PROTECT, null=True, blank=True, related_name="children"
    )
    description = models.TextField(blank=True, default="")

    class Meta:
        db_table = "book_categories"
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "parent", "name"],
                name=CATEGORY_NAME_UNIQUE,
                condition=models.Q(deleted_at__isnull=True),
                # Two top-level categories (NULL parent) must not share a name either.
                nulls_distinct=False,
            ),
        ]

    def __str__(self) -> str:
        return self.name


class BookTitle(TenantOwnedModel):
    """One catalogue entry. `total_copies` and `available_copies` are written by
    `titles.services.recount_title` only."""

    title = models.CharField(max_length=TITLE_MAX_LENGTH)
    subtitle = models.CharField(max_length=255, blank=True, default="")
    authors = models.CharField(max_length=255)
    isbn = models.CharField(max_length=20, blank=True, default="")
    publisher = models.CharField(max_length=150, blank=True, default="")
    edition = models.CharField(max_length=50, blank=True, default="")
    publication_year = models.PositiveSmallIntegerField(null=True, blank=True)
    language = models.CharField(max_length=50, blank=True, default="")
    book_category = models.ForeignKey(
        BookCategory, on_delete=models.PROTECT, null=True, blank=True, related_name="titles"
    )
    cover_file = models.ForeignKey(
        "files.File", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    description = models.TextField(blank=True, default="")
    total_copies = models.PositiveIntegerField(default=0)
    available_copies = models.PositiveIntegerField(default=0)
    # Set with `deleted_at` by a merge, never to a title that was itself merged away.
    merged_into = models.ForeignKey(
        "self", on_delete=models.PROTECT, null=True, blank=True, editable=False, related_name="+"
    )

    class Meta:
        db_table = "book_titles"
        ordering = ["title"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "isbn"],
                name=TITLE_ISBN_UNIQUE,
                condition=models.Q(deleted_at__isnull=True) & ~models.Q(isbn=""),
            ),
        ]
        # `book_titles_search_idx`, a GIN index on the expression `titles.services.search_titles`
        # queries, is created by RunSQL in 0001_catalogue. So are the generated column
        # `title_upper` and its index, in 0006_title_upper: a `GeneratedField` would make every
        # management command connect to a database. Changing the type of `title` means dropping
        # that column first.
        indexes = [
            models.Index(fields=["tenant", "book_category"], name="book_titles_category_idx"),
        ]

    def __str__(self) -> str:
        return self.title


class BookCopy(TenantOwnedModel):
    """One physical copy. A NULL `campus` means every campus shares it."""

    book_title = models.ForeignKey(BookTitle, on_delete=models.PROTECT, related_name="copies")
    accession_no = models.CharField(max_length=50)
    barcode = models.CharField(max_length=BARCODE_MAX_LENGTH, blank=True, default="")
    campus = models.ForeignKey(
        "school_organization.Campus",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="book_copies",
    )
    shelf_location = models.CharField(max_length=100, blank=True, default="")
    purchase_date = models.DateField(null=True, blank=True)
    purchase_price = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(0)]
    )
    condition = models.CharField(
        max_length=10, choices=CopyCondition.choices, default=CopyCondition.GOOD
    )
    status = models.CharField(
        max_length=10, choices=CopyStatus.choices, default=CopyStatus.AVAILABLE
    )

    class Meta:
        db_table = "book_copies"
        ordering = ["accession_no"]
        constraints = [
            # Case-insensitive, and with no `deleted_at` condition: a number is never reused.
            models.UniqueConstraint("tenant", Upper("accession_no"), name=COPY_ACCESSION_UNIQUE),
            models.UniqueConstraint(
                "tenant",
                Upper("barcode"),
                name=COPY_BARCODE_UNIQUE,
                condition=models.Q(deleted_at__isnull=True) & ~models.Q(barcode=""),
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "book_title", "status"], name="book_copies_title_status_idx"
            ),
        ]

    def __str__(self) -> str:
        return self.accession_no


class LibraryMember(TenantOwnedModel):
    """One person's membership: a student by `student`, a staff member by `user`."""

    member_type = models.CharField(max_length=10, choices=MemberType.choices)
    student = models.ForeignKey(
        "student_management.Student",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="library_memberships",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    member_no = models.CharField(max_length=50)
    max_books = models.PositiveSmallIntegerField()
    max_loan_days = models.PositiveSmallIntegerField()
    status = models.CharField(
        max_length=10, choices=MemberStatus.choices, default=MemberStatus.ACTIVE
    )
    joined_on = models.DateField()

    class Meta:
        db_table = "library_members"
        ordering = ["member_no"]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(
                    member_type=MemberType.STUDENT, student__isnull=False, user__isnull=True
                )
                | models.Q(member_type=MemberType.STAFF, student__isnull=True, user__isnull=False),
                name="library_members_identity_matches_type",
            ),
            models.UniqueConstraint("tenant", Upper("member_no"), name=MEMBER_NO_UNIQUE),
            models.UniqueConstraint(
                fields=["tenant", "student"],
                name=MEMBER_STUDENT_UNIQUE,
                condition=models.Q(student__isnull=False),
            ),
            models.UniqueConstraint(
                fields=["tenant", "user"],
                name=MEMBER_USER_UNIQUE,
                condition=models.Q(user__isnull=False),
            ),
        ]

    def __str__(self) -> str:
        return self.member_no

    @property
    def person_name(self) -> str:
        """The name of the student or staff member who holds this membership."""
        if self.student is not None:
            return self.student.full_name.strip()
        return self.user.get_full_name() if self.user is not None else ""


class BookIssue(TenantOwnedModel):
    """One loan of one copy to one member."""

    book_copy = models.ForeignKey(BookCopy, on_delete=models.PROTECT, related_name="issues")
    library_member = models.ForeignKey(
        LibraryMember, on_delete=models.PROTECT, related_name="issues"
    )
    issued_on = models.DateField()
    due_on = models.DateField()
    returned_on = models.DateField(null=True, blank=True)
    renewals_count = models.PositiveSmallIntegerField(default=0)
    status = models.CharField(max_length=10, choices=LoanStatus.choices, default=LoanStatus.ISSUED)
    condition_on_return = models.CharField(
        max_length=10, choices=ReturnCondition.choices, blank=True, default=""
    )
    # The last day a notice went out, so the nightly job sends one per day at most.
    last_notified_on = models.DateField(null=True, blank=True)

    class Meta:
        db_table = "book_issues"
        ordering = ["-issued_on"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "book_copy"],
                name=LOAN_OPEN_COPY_UNIQUE,
                condition=models.Q(status__in=OPEN_LOAN_STATUSES),
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "library_member", "status"],
                name="book_issues_member_status_idx",
            ),
            models.Index(
                fields=["tenant", "due_on"],
                name="book_issues_open_due_idx",
                condition=models.Q(returned_on__isnull=True),
            ),
        ]

    def __str__(self) -> str:
        return f"{self.book_copy_id} to {self.library_member_id}"


class LibraryFine(TenantOwnedModel):
    """What a student owes on one loan, until it is waived here or posted to fees.

    Whether a posted fine was paid is read from finance, never stored here.
    """

    book_issue = models.ForeignKey(BookIssue, on_delete=models.PROTECT, related_name="fines")
    library_member = models.ForeignKey(
        LibraryMember, on_delete=models.PROTECT, related_name="fines"
    )
    fine_type = models.CharField(max_length=10, choices=LibraryFineType.choices)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    status = models.CharField(
        max_length=10, choices=LibraryFineStatus.choices, default=LibraryFineStatus.PENDING
    )
    posted_fine = models.ForeignKey(
        "fees_finance.Fine", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    # The last person who set the amount, or null when the system did. Someone else must waive it.
    assessed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    waived_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    waived_reason = models.TextField(blank=True, default="")

    class Meta:
        db_table = "library_fines"
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(amount__gte=0), name="library_fines_amount_not_negative"
            ),
            models.UniqueConstraint(
                fields=["tenant", "book_issue", "fine_type"],
                name=FINE_LOAN_TYPE_UNIQUE,
                condition=models.Q(deleted_at__isnull=True),
            ),
            models.UniqueConstraint(
                fields=["tenant", "posted_fine"],
                name="library_fines_posted_fine_unique",
                condition=models.Q(deleted_at__isnull=True, posted_fine__isnull=False),
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "library_member", "status"],
                name="library_fines_member_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.fine_type} {self.amount} on {self.book_issue_id}"


class StockAudit(TenantOwnedModel):
    """One shelf check of a campus, a category, both, or (neither set) the whole school."""

    campus = models.ForeignKey(
        "school_organization.Campus",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    book_category = models.ForeignKey(
        BookCategory, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    status = models.CharField(
        max_length=10, choices=StockAuditStatus.choices, default=StockAuditStatus.OPEN
    )
    started_at = models.DateTimeField()
    started_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+"
    )
    closed_at = models.DateTimeField(null=True, blank=True)
    closed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    # Counts, written at close.
    summary = models.JSONField(default=dict, blank=True)
    # Copy ids per `StockAuditDifference`, written at close because copies change afterwards.
    findings = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table = "library_stock_audits"
        ordering = ["-started_at"]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status=StockAuditStatus.OPEN, closed_at__isnull=True)
                | models.Q(status=StockAuditStatus.CLOSED, closed_at__isnull=False),
                name="library_stock_audits_closed_at_matches",
            ),
            models.UniqueConstraint(
                fields=["tenant", "campus", "book_category"],
                name=STOCK_AUDIT_OPEN_UNIQUE,
                condition=models.Q(status=StockAuditStatus.OPEN, deleted_at__isnull=True),
                # A NULL campus or category means "all", which is one scope.
                nulls_distinct=False,
            ),
        ]

    def __str__(self) -> str:
        return f"Stock audit {self.started_at:%Y-%m-%d}"


class StockAuditScan(TenantOwnedModel):
    """A copy found on the shelf during a stock audit."""

    stock_audit = models.ForeignKey(StockAudit, on_delete=models.PROTECT, related_name="scans")
    book_copy = models.ForeignKey(BookCopy, on_delete=models.PROTECT, related_name="+")
    scanned_at = models.DateTimeField()

    class Meta:
        db_table = "library_stock_audit_scans"
        ordering = ["-scanned_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "stock_audit", "book_copy"],
                name="library_stock_audit_scans_copy_unique",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.book_copy_id} in {self.stock_audit_id}"
