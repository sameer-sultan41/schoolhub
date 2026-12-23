"""Rows of the insights. Each one states the figures behind it."""

from __future__ import annotations

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.inventory_assets.insights.maintenance import (
    MIN_REPAIRS,
    REPAIR_WINDOW_MONTHS,
    MaintenanceRule,
    matched_rules,
)
from apps.inventory_assets.insights.reorder import (
    MIN_HISTORY_DAYS,
    SUPPLY_DAYS,
    USE_WINDOW_DAYS,
)


def _amount(*, decimal_places: int = 2, **kwargs) -> serializers.DecimalField:
    # Wider than one stored amount: a row may add up many of them.
    return serializers.DecimalField(max_digits=18, decimal_places=decimal_places, **kwargs)


class ReorderInsightSerializer(serializers.Serializer):
    stock_item_id = serializers.UUIDField(source="id")
    sku = serializers.CharField()
    name = serializers.CharField()
    unit = serializers.CharField()
    campus_id = serializers.UUIDField()
    campus = serializers.CharField(source="campus.name")
    current_quantity = _amount()
    reorder_level = _amount()
    on_order = _amount(help_text="Still to come on open orders. Drafts are not counted.")
    net_use = _amount(
        help_text=f"Issued less returned in the last {USE_WINDOW_DAYS} days, never below 0."
    )
    history_days = serializers.IntegerField(
        help_text=f"Days since the item's first movement, at most {USE_WINDOW_DAYS}."
    )
    insufficient_history = serializers.BooleanField(
        help_text=(
            f"Under {MIN_HISTORY_DAYS} days of history: the three figures after this one are null."
        )
    )
    average_daily_use = _amount(decimal_places=4, allow_null=True)
    days_until_empty = _amount(
        decimal_places=1,
        allow_null=True,
        help_text="0 with nothing in stock. Null as well for an item in stock without use.",
    )
    suggested_quantity = serializers.IntegerField(
        allow_null=True,
        help_text=(
            f"{SUPPLY_DAYS} days of use and the reorder level, less the stock and what is on order."
        ),
    )


class MaintenanceInsightSerializer(serializers.Serializer):
    asset_id = serializers.UUIDField(source="id")
    asset_tag = serializers.CharField()
    name = serializers.CharField()
    campus_id = serializers.UUIDField()
    campus = serializers.CharField(source="campus.name")
    matched_rules = serializers.SerializerMethodField(
        help_text=f"{MIN_REPAIRS} or more repairs, or repairs above half of the purchase cost."
    )
    repair_count = serializers.IntegerField(
        help_text=f"Repairs completed in the last {REPAIR_WINDOW_MONTHS} months."
    )
    repair_cost = _amount(help_text="The cost of those repairs, without tax.")
    purchase_cost = _amount(allow_null=True)
    repair_cost_ratio = _amount(
        decimal_places=4,
        allow_null=True,
        help_text="Repair cost over purchase cost. Null without a purchase cost above 0.",
    )

    @extend_schema_field(
        serializers.ListField(child=serializers.ChoiceField(choices=MaintenanceRule.choices))
    )
    def get_matched_rules(self, asset) -> list[str]:
        return matched_rules(asset)
