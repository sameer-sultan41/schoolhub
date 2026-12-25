"""Serializer for `/suppliers`."""

from __future__ import annotations

from rest_framework import serializers

from apps.inventory_assets.models import Supplier, SupplierTag


class SupplierSerializer(serializers.ModelSerializer):
    categories = serializers.ListField(
        child=serializers.ChoiceField(choices=SupplierTag.choices),
        required=False,
        allow_null=True,
        help_text="What the supplier sells, each value at most once.",
    )

    class Meta:
        model = Supplier
        fields = (
            "id",
            "name",
            "contact_person",
            "phone",
            "email",
            "address",
            "tax_no",
            "categories",
            "status",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")

    def validate_categories(self, value: list[str] | None) -> list[str] | None:
        if value is not None and len(set(value)) != len(value):
            raise serializers.ValidationError("Each category may appear only once.")
        return value
