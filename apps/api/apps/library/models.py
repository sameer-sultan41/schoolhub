"""Models for the library module (docs/05-database/entities/library-transport-inventory.md).

Text columns use "" for "unset", never NULL, as in website_cms.
"""

from __future__ import annotations

from django.core.validators import MinValueValidator
from django.db import models
from django.db.models.functions import Upper

from core.tenancy.models import TenantOwnedModel

# Named here because apps/library/duplicates.py maps each one to the request field it is about.
CATEGORY_NAME_UNIQUE = "book_categories_name_unique"
TITLE_ISBN_UNIQUE = "book_titles_isbn_unique"
COPY_ACCESSION_UNIQUE = "book_copies_accession_unique"
COPY_BARCODE_UNIQUE = "book_copies_barcode_unique"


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

    title = models.CharField(max_length=255)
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
        # queries, is created by RunSQL in 0001_catalogue.
        indexes = [
            models.Index(fields=["tenant", "book_category"], name="book_titles_category_idx"),
        ]

    def __str__(self) -> str:
        return self.title


class BookCopy(TenantOwnedModel):
    """One physical copy. A NULL `campus` means every campus shares it."""

    book_title = models.ForeignKey(BookTitle, on_delete=models.PROTECT, related_name="copies")
    accession_no = models.CharField(max_length=50)
    barcode = models.CharField(max_length=100, blank=True, default="")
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
