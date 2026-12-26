"""Serializers for `/inventory/settings`."""

from __future__ import annotations

import uuid

from rest_framework import serializers

from apps.inventory_assets.settings import services
from apps.inventory_assets.settings.services import ApprovalTier
from core.rbac.models import Role


class ApprovalTierSerializer(serializers.Serializer):
    up_to = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        min_value=0,
        allow_null=True,
        help_text="The highest order total this tier approves. Null on the last tier: any total.",
    )
    role_ids = serializers.ListField(
        child=serializers.UUIDField(), allow_empty=False, max_length=services.MAX_TIER_ROLES
    )

    def validate_role_ids(self, value: list[uuid.UUID]) -> list[uuid.UUID]:
        if len(set(value)) != len(value):
            raise serializers.ValidationError("Each role may appear only once in a tier.")
        return value


class InventorySettingsSerializer(serializers.Serializer):
    """`GET /inventory/settings`: the effective values, defaults applied."""

    asset_tag_pattern = serializers.CharField(read_only=True)
    po_no_pattern = serializers.CharField(read_only=True)
    po_auto_approve_limit = serializers.DecimalField(
        max_digits=12, decimal_places=2, read_only=True
    )
    po_approval_tiers = ApprovalTierSerializer(many=True, read_only=True)
    po_approval_tiers_malformed = serializers.BooleanField(
        read_only=True,
        help_text=(
            "The stored approval tiers cannot be used. Orders above the auto-approve limit are "
            "refused until valid tiers are saved."
        ),
    )
    stock_requests_need_approval = serializers.BooleanField(read_only=True)
    default_expense_category_id = serializers.UUIDField(read_only=True, allow_null=True)


class InventorySettingsUpdateSerializer(serializers.Serializer):
    """`PATCH /inventory/settings`: any subset of the keys.

    Shapes only; the rules between keys are checked on the locked row
    (`services.update_inventory_settings`).
    """

    asset_tag_pattern = serializers.CharField(required=False, max_length=100)
    po_no_pattern = serializers.CharField(required=False, max_length=100)
    po_auto_approve_limit = serializers.DecimalField(
        required=False, max_digits=12, decimal_places=2, min_value=0
    )
    po_approval_tiers = ApprovalTierSerializer(
        many=True, required=False, max_length=services.MAX_APPROVAL_TIERS
    )
    stock_requests_need_approval = serializers.BooleanField(required=False)
    default_expense_category_id = serializers.UUIDField(required=False, allow_null=True)

    def validate_po_approval_tiers(self, value: list[dict]) -> tuple[ApprovalTier, ...]:
        return tuple(
            ApprovalTier(up_to=tier["up_to"], role_ids=tuple(tier["role_ids"])) for tier in value
        )


class PurchaseApproverRoleSerializer(serializers.ModelSerializer):
    """A role that an approval tier may name."""

    class Meta:
        model = Role
        fields = ("id", "name")
        read_only_fields = fields
