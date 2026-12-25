from __future__ import annotations

import datetime

from rest_framework import serializers

from apps.library import uploads
from apps.library.isbn import is_valid_isbn, normalise_isbn
from apps.library.models import TITLE_MAX_LENGTH, BookCategory, BookTitle
from apps.library.serializers import READ_ONLY_FIELDS, _fk
from apps.library.titles import services
from core.files.models import File
from core.files.services import assert_file_usable, get_display_url

#: The catalogue exports as a spreadsheet; its columns do not fit a printed page.
EXPORT_FORMATS = [("csv", "csv"), ("xlsx", "xlsx")]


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

    def school_today(self) -> datetime.date:
        return self.context["request"].tenant.local_date()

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
        if value is not None and not 1 <= value <= self.school_today().year + 1:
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


class MergeTitleSerializer(serializers.Serializer):
    source_id = serializers.UUIDField(
        help_text="The duplicate: its copies move to this title and it is deleted."
    )


class BookTitleImportRequestSerializer(serializers.Serializer):
    file = serializers.FileField()


class BookTitleExportSerializer(serializers.Serializer):
    """The title list's own filters, and the file format."""

    search = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=BookTitle._meta.get_field("title").max_length,
    )
    category_id = serializers.UUIDField(required=False)
    language = serializers.CharField(required=False, allow_blank=True)
    available = serializers.BooleanField(required=False)
    format = serializers.ChoiceField(choices=EXPORT_FORMATS, required=False, default="csv")


class BookTitleAskSerializer(serializers.Serializer):
    question = serializers.CharField(
        max_length=TITLE_MAX_LENGTH, help_text="What to look for, in everyday words."
    )


class InterpretedFiltersSerializer(serializers.Serializer):
    """The title list's own filters; null means the filter was not applied."""

    search = serializers.CharField(allow_null=True)
    category_id = serializers.UUIDField(allow_null=True)
    language = serializers.CharField(allow_null=True)
    available = serializers.BooleanField(allow_null=True)


class BookTitleAnswerSerializer(serializers.Serializer):
    interpreted_filters = InterpretedFiltersSerializer(
        help_text="The filters `results` came from; send them to GET /book-titles for more pages."
    )
    results = BookTitleSerializer(many=True, help_text="The first page of matching titles.")
    used_fallback = serializers.BooleanField(
        help_text="True when AI did not interpret the question and its words were searched for."
    )


class BookTitleAnswerMetaSerializer(serializers.Serializer):
    total_count = serializers.IntegerField(help_text="Matching titles on every page.")
    ai_request_id = serializers.UUIDField(
        allow_null=True, help_text="For feedback on the interpretation; null when AI gave none."
    )
    budget_warning = serializers.BooleanField()


class BookTitleAskResponseSerializer(serializers.Serializer):
    data = BookTitleAnswerSerializer()
    meta = BookTitleAnswerMetaSerializer()
