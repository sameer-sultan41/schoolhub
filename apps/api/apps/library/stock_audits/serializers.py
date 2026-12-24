from __future__ import annotations

from uuid import UUID

from django.utils.functional import cached_property
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.library.models import (
    BARCODE_MAX_LENGTH,
    BookCategory,
    BookCopy,
    StockAudit,
    StockAuditDifference,
    StockAuditScan,
)
from apps.library.scoping import may_reach_campus, reaches_whole_school
from apps.library.serializers import READ_ONLY_FIELDS, _fk
from apps.library.stock_audits import services
from apps.library.views import STOCK_AUDIT_CREATE, STOCK_AUDIT_VIEW
from apps.school_organization.models import Campus

#: Copies one close may mark, per list; each is locked, saved, recounted and audited.
MAX_MARKED_COPIES = 200


class StockAuditSummarySerializer(serializers.Serializer):
    expected = serializers.IntegerField()
    scanned = serializers.IntegerField()
    missing = serializers.IntegerField()
    unexpected = serializers.IntegerField()
    on_loan = serializers.IntegerField()
    marked_lost = serializers.IntegerField()
    marked_withdrawn = serializers.IntegerField()


class StockAuditSerializer(serializers.ModelSerializer):
    campus_id = _fk(
        Campus,
        source="campus",
        required=False,
        allow_null=True,
        help_text="Left out, the audit covers the whole school.",
    )
    campus_name = serializers.CharField(source="campus.name", read_only=True, allow_null=True)
    book_category_id = _fk(
        BookCategory,
        source="book_category",
        required=False,
        allow_null=True,
        help_text="Includes its subcategories. Left out, the audit covers every category.",
    )
    book_category_name = serializers.CharField(
        source="book_category.name", read_only=True, allow_null=True
    )
    started_by_id = serializers.UUIDField(read_only=True)
    closed_by_id = serializers.UUIDField(read_only=True, allow_null=True)
    summary = serializers.SerializerMethodField(
        help_text=(
            "Null while open. With access to some campuses only, null for a whole-school audit, "
            "and otherwise counted over the copies the caller may read."
        )
    )

    class Meta:
        model = StockAudit
        fields = (
            "id",
            "campus_id",
            "campus_name",
            "book_category_id",
            "book_category_name",
            "status",
            "started_at",
            "started_by_id",
            "closed_at",
            "closed_by_id",
            "summary",
            "created_at",
            "updated_at",
        )
        read_only_fields = (*READ_ONLY_FIELDS, "status", "started_at", "closed_at")

    @extend_schema_field(StockAuditSummarySerializer(allow_null=True))
    def get_summary(self, audit: StockAudit) -> dict[str, int] | None:
        return self._summaries[audit.pk]

    @cached_property
    def _summaries(self) -> dict[UUID, dict[str, int] | None]:
        """Read once per response: a list is one page of audits."""
        listed = isinstance(self.parent, serializers.ListSerializer)
        audits = self.parent.instance if listed else [self.instance]
        return services.summaries_for(audits, self.context["request"].user, STOCK_AUDIT_VIEW)

    def validate_campus_id(self, value: Campus | None) -> Campus | None:
        if value is not None and value.deleted_at is not None:
            raise serializers.ValidationError("This campus no longer exists.")
        return value

    def validate(self, attrs: dict) -> dict:
        user = self.context["request"].user
        campus = attrs.get("campus")
        if campus is None:
            if not reaches_whole_school(user, STOCK_AUDIT_CREATE):
                raise serializers.ValidationError(
                    {"campus_id": ["Choose a campus. You cannot audit the whole school."]}
                )
        elif not may_reach_campus(user, STOCK_AUDIT_CREATE, campus.pk):
            raise serializers.ValidationError({"campus_id": ["You cannot audit this campus."]})
        return attrs

    def create(self, validated_data: dict) -> StockAudit:
        return services.start_audit(**validated_data)


class ScanCopySerializer(serializers.Serializer):
    code = serializers.CharField(
        max_length=BARCODE_MAX_LENGTH,
        help_text="A barcode or an accession number, in any case.",
    )


class StockAuditScanSerializer(serializers.ModelSerializer):
    book_copy_id = serializers.UUIDField(read_only=True)
    accession_no = serializers.CharField(source="book_copy.accession_no", read_only=True)
    book_title = serializers.CharField(source="book_copy.book_title.title", read_only=True)

    class Meta:
        model = StockAuditScan
        fields = ("id", "book_copy_id", "accession_no", "book_title", "scanned_at")
        read_only_fields = ("id", "scanned_at")


class CloseStockAuditSerializer(serializers.Serializer):
    mark_lost_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, default=list, max_length=MAX_MARKED_COPIES
    )
    mark_withdrawn_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, default=list, max_length=MAX_MARKED_COPIES
    )

    def validate(self, attrs: dict) -> dict:
        attrs = {field: list(dict.fromkeys(ids)) for field, ids in attrs.items()}
        if set(attrs["mark_lost_ids"]) & set(attrs["mark_withdrawn_ids"]):
            raise serializers.ValidationError(
                {"mark_withdrawn_ids": ["A copy cannot be marked both lost and withdrawn."]}
            )
        return attrs


class DifferenceQuerySerializer(serializers.Serializer):
    kind = serializers.ChoiceField(
        choices=StockAuditDifference.choices, default=StockAuditDifference.MISSING.value
    )


class StockAuditCopySerializer(serializers.ModelSerializer):
    """A copy in one of an audit's lists of differences, as it is now."""

    book_title_id = serializers.UUIDField(read_only=True)
    book_title = serializers.CharField(source="book_title.title", read_only=True)
    book_category_name = serializers.CharField(
        source="book_title.book_category.name", read_only=True, allow_null=True
    )
    campus_id = serializers.UUIDField(read_only=True, allow_null=True)
    campus_name = serializers.CharField(source="campus.name", read_only=True, allow_null=True)

    class Meta:
        model = BookCopy
        fields = (
            "id",
            "accession_no",
            "barcode",
            "book_title_id",
            "book_title",
            "book_category_name",
            "campus_id",
            "campus_name",
            "shelf_location",
            "status",
        )
        read_only_fields = ("id", "accession_no", "barcode", "shelf_location", "status")
