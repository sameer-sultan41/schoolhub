from __future__ import annotations

from rest_framework import serializers

from apps.library.copies import services
from apps.library.labels import MAX_LABEL_COPIES
from apps.library.models import BookCopy, BookTitle
from apps.library.serializers import READ_ONLY_FIELDS, _fk, collapse_whitespace
from apps.school_organization.models import Campus


class BookCopySerializer(serializers.ModelSerializer):
    book_title_id = _fk(BookTitle, source="book_title")
    title = serializers.CharField(source="book_title.title", read_only=True)
    campus_id = _fk(Campus, source="campus", required=False, allow_null=True)
    campus_name = serializers.CharField(source="campus.name", read_only=True, allow_null=True)

    class Meta:
        model = BookCopy
        fields = (
            "id",
            "book_title_id",
            "title",
            "accession_no",
            "barcode",
            "campus_id",
            "campus_name",
            "shelf_location",
            "purchase_date",
            "purchase_price",
            "condition",
            "status",
            "created_at",
            "updated_at",
        )
        read_only_fields = READ_ONLY_FIELDS
        extra_kwargs = {
            "accession_no": {
                "required": False,
                "help_text": "Left out, the next number is allocated.",
            },
        }

    def validate_book_title_id(self, value: BookTitle) -> BookTitle:
        if self.instance is not None and value.pk != self.instance.book_title_id:
            raise serializers.ValidationError("A copy cannot move to another title.")
        return value

    def validate_accession_no(self, value: str) -> str:
        return collapse_whitespace(value)

    def validate_barcode(self, value: str) -> str:
        return collapse_whitespace(value)

    def validate_campus_id(self, value: Campus | None) -> Campus | None:
        if value is None or value.deleted_at is None:
            return value
        # A form sends the stored campus back with an unrelated edit, so only a move is refused.
        if self.instance is None or value.pk != self.instance.campus_id:
            raise serializers.ValidationError("This campus no longer exists.")
        return value

    def create(self, validated_data: dict) -> BookCopy:
        return services.create_copy(**validated_data)

    def update(self, instance: BookCopy, validated_data: dict) -> BookCopy:
        return services.update_copy(instance, **validated_data)


class CopyLabelsSerializer(serializers.Serializer):
    copy_ids = serializers.ListField(
        child=serializers.UUIDField(), min_length=1, max_length=MAX_LABEL_COPIES
    )
