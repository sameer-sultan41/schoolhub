from __future__ import annotations

from rest_framework import serializers

from apps.library.models import BookTitle
from core.files.services import get_display_url


class LibraryCatalogueSerializer(serializers.ModelSerializer):
    """What students and guardians may see of a title: no prices, shelves or accession numbers."""

    category_name = serializers.CharField(
        source="book_category.name", read_only=True, allow_null=True, default=None
    )
    cover_url = serializers.SerializerMethodField()

    class Meta:
        model = BookTitle
        fields = (
            "id",
            "title",
            "subtitle",
            "authors",
            "category_name",
            "language",
            "cover_url",
            "available_copies",
        )
        read_only_fields = fields

    def get_cover_url(self, title: BookTitle) -> str | None:
        return get_display_url(title.cover_file) if title.cover_file else None
