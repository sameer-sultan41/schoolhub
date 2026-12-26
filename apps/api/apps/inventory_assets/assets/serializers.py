"""Serializer for `/assets`."""

from __future__ import annotations

import uuid
from decimal import Decimal

from rest_framework import serializers

from apps.inventory_assets.models import Asset, AssetAssignment, DisposalOutcome

MAX_LABELS = 500


def _holding(asset: Asset) -> AssetAssignment | None:
    """The active assignment the viewset prefetched; a row it did not load has no holder."""
    holding: list[AssetAssignment] = getattr(asset, "active_assignments", [])
    return holding[0] if holding else None


class AssetSerializer(serializers.ModelSerializer):
    asset_tag = serializers.CharField(
        max_length=50,
        required=False,
        allow_blank=True,
        help_text="Leave blank on create to take the next tag of the school's pattern.",
    )
    # Plain ids: `services` checks them, so a foreign, deleted and unknown row answer alike.
    asset_category_id = serializers.UUIDField(required=False, allow_null=True)
    campus_id = serializers.UUIDField(help_text="Changes only while the asset is in store.")
    supplier_id = serializers.UUIDField(required=False, allow_null=True)
    photo_file_id = serializers.UUIDField(
        required=False, allow_null=True, help_text="An `inventory.asset-photo` upload."
    )
    purchase_order_id = serializers.UUIDField(read_only=True, allow_null=True)
    purchase_cost = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal(0), required=False, allow_null=True
    )

    holder_staff_id = serializers.SerializerMethodField()
    holder_room_id = serializers.SerializerMethodField()
    holder_name = serializers.SerializerMethodField(
        help_text="The staff member or room holding the asset now."
    )

    class Meta:
        model = Asset
        fields = (
            "id",
            "asset_tag",
            "name",
            "asset_category_id",
            "serial_no",
            "campus_id",
            "supplier_id",
            "purchase_order_id",
            "purchase_date",
            "purchase_cost",
            "warranty_expiry",
            "photo_file_id",
            "condition",
            "status",
            "holder_staff_id",
            "holder_room_id",
            "holder_name",
            "disposed_on",
            "disposed_by",
            "disposal_reason",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "purchase_order_id",
            "status",
            "disposed_on",
            "disposed_by",
            "disposal_reason",
            "created_at",
            "updated_at",
        )

    def validate_asset_tag(self, value: str) -> str:
        if self.instance is not None and not value:
            raise serializers.ValidationError("An asset keeps a tag; enter one.")
        return value

    def get_holder_staff_id(self, asset: Asset) -> uuid.UUID | None:
        holding = _holding(asset)
        return holding.staff_id if holding else None

    def get_holder_room_id(self, asset: Asset) -> uuid.UUID | None:
        holding = _holding(asset)
        return holding.room_id if holding else None

    def get_holder_name(self, asset: Asset) -> str | None:
        holding = _holding(asset)
        return holding.holder_name if holding else None


class AssetImportSerializer(serializers.Serializer):
    """`POST /assets:import` (multipart): the file is read once, by the job, and not stored."""

    file = serializers.FileField(help_text="CSV (UTF-8) or .xlsx, at most 1,000 rows.")


class AssetLabelsSerializer(serializers.Serializer):
    asset_ids = serializers.ListField(
        child=serializers.UUIDField(),
        min_length=1,
        help_text=f"At most {MAX_LABELS} different assets; a repeated id prints one label.",
    )

    def validate_asset_ids(self, value: list[uuid.UUID]) -> list[uuid.UUID]:
        asset_ids = list(dict.fromkeys(value))
        if len(asset_ids) > MAX_LABELS:
            raise serializers.ValidationError(f"Print at most {MAX_LABELS} labels at a time.")
        return asset_ids


class AssetDisposeSerializer(serializers.Serializer):
    outcome = serializers.ChoiceField(choices=DisposalOutcome.choices)
    reason = serializers.CharField(max_length=1000)


class AssetRecoverSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=1000)
