from __future__ import annotations

from rest_framework import serializers

from apps.library import uploads
from apps.library.isbn import is_valid_isbn, normalise_isbn
from apps.library.models import BookCategory, BookTitle
from apps.library.serializers import READ_ONLY_FIELDS, _fk
from apps.library.titles import services
from core.files.models import File
from core.files.services import assert_file_usable, get_display_url


class BookTitleSerializer(serializers.ModelSerializer):
    book_category_id = _fk(BookCategory, source="book_category", required=False, allow_null=True)
    cover_file_id = _fk(File, source="cover_file", required=False, allow_null=True)
    cover_url = serializers.SerializerMethodField()

    class Meta:
        model = BookTitle
        fields = (
            "id",
            "title",
            "subtitle",
            "authors",
            "isbn",
            "publisher",
            "edition",
            "publication_year",
            "language",
            "book_category_id",
            "cover_file_id",
            "cover_url",
            "description",
            "total_copies",
            "available_copies",
            "created_at",
            "updated_at",
        )
        read_only_fields = (*READ_ONLY_FIELDS, "total_copies", "available_copies")

    def get_cover_url(self, title: BookTitle) -> str | None:
        return get_display_url(title.cover_file) if title.cover_file else None

    def validate_isbn(self, value: str) -> str:
        if not value:
            return ""
        isbn = normalise_isbn(value)
        if not is_valid_isbn(isbn):
            raise serializers.ValidationError(
                "Enter a valid ISBN-10 or ISBN-13; the check digit must match."
            )
        return isbn

    def validate_publication_year(self, value: int | None) -> int | None:
        # Publishers date a book to the coming year.
        tenant = self.context["request"].tenant
        if value is not None and not 1 <= value <= tenant.local_date().year + 1:
            raise serializers.ValidationError("Enter a year no later than next year.")
        return value

    def validate_cover_file_id(self, value: File | None) -> File | None:
        if value is not None:
            assert_file_usable(file=value, purpose=uploads.BOOK_COVER.key, field="cover_file_id")
        return value

    def create(self, validated_data: dict) -> BookTitle:
        return services.create_title(**validated_data)

    def update(self, instance: BookTitle, validated_data: dict) -> BookTitle:
        return services.update_title(instance, **validated_data)
