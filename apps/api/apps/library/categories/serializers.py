from __future__ import annotations

from rest_framework import serializers

from apps.library.categories import services
from apps.library.models import BookCategory
from apps.library.serializers import READ_ONLY_FIELDS, _fk, collapse_whitespace


class BookCategorySerializer(serializers.ModelSerializer):
    parent_id = _fk(BookCategory, source="parent", required=False, allow_null=True)

    class Meta:
        model = BookCategory
        fields = ("id", "name", "parent_id", "description", "created_at", "updated_at")
        read_only_fields = READ_ONLY_FIELDS

    def validate_name(self, value: str) -> str:
        return collapse_whitespace(value)

    def create(self, validated_data: dict) -> BookCategory:
        return services.create_category(**validated_data)

    def update(self, instance: BookCategory, validated_data: dict) -> BookCategory:
        return services.update_category(instance, **validated_data)
