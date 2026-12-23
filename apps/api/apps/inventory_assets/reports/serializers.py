"""Query and row serializers for `/inventory/reports/{kind}`."""

from __future__ import annotations

from rest_framework import serializers

from apps.inventory_assets.models import AssetCondition, AssetStatus, PurchaseOrderStatus
from apps.inventory_assets.reports import services
from apps.inventory_assets.reports.filters import InventoryReportFilters
from core.exports.tabular import FORMATS


class InventoryReportQuerySerializer(serializers.Serializer):
    """The filters of every report; one a report does not take is refused by name."""

    campus_id = serializers.UUIDField(required=False)
    asset_category_id = serializers.UUIDField(
        required=False, help_text="Only for the asset register."
    )
    status = serializers.ChoiceField(
        choices=AssetStatus.choices, required=False, help_text="Only for the asset register."
    )
    holder_staff_id = serializers.UUIDField(
        required=False,
        help_text="Only for the asset register: the staff member who holds the asset now.",
    )
    date_from = serializers.DateField(
        required=False, help_text="First day of the period, in the school's time zone."
    )
    date_to = serializers.DateField(
        required=False, help_text="Last day of the period, included, in the school's time zone."
    )
    as_of = serializers.DateField(
        required=False,
        help_text="Only for the stock valuation: the end of this local day. Blank means now.",
    )

    def validate(self, attrs):
        kind = self.context["kind"]
        allowed = services.REPORTS[kind].filters
        errors = {
            name: f"The {kind} report does not take this filter."
            for name in attrs
            if name != "format" and name not in allowed
        }
        date_from, date_to = attrs.get("date_from"), attrs.get("date_to")
        if "date_to" not in errors and date_from and date_to and date_from > date_to:
            errors["date_to"] = "Must be on or after date_from."
        if errors:
            raise serializers.ValidationError(errors)
        return attrs

    def report_filters(self, *, timezone: str) -> InventoryReportFilters:
        asked = {name: value for name, value in self.validated_data.items() if name != "format"}
        return InventoryReportFilters(**asked, timezone=timezone)


class InventoryReportExportSerializer(InventoryReportQuerySerializer):
    format = serializers.ChoiceField(choices=list(FORMATS), required=False, default="csv")


def _money(**kwargs) -> serializers.DecimalField:
    # Wider than one stored amount: a row may add up many of them.
    return serializers.DecimalField(max_digits=18, decimal_places=2, **kwargs)


class AssetRegisterRowSerializer(serializers.Serializer):
    asset_tag = serializers.CharField()
    name = serializers.CharField()
    category = serializers.CharField(help_text="Blank without a category.")
    campus = serializers.CharField()
    status = serializers.ChoiceField(choices=AssetStatus.choices)
    condition = serializers.ChoiceField(choices=AssetCondition.choices)
    holder = serializers.CharField(help_text="The staff member or room, blank when with nobody.")
    supplier = serializers.CharField(help_text="Blank without a supplier.")
    purchase_date = serializers.DateField(allow_null=True)
    purchase_cost = _money(allow_null=True)
    value = _money(
        allow_null=True,
        help_text="The purchase cost, 0 for a disposed or lost asset. Null without a cost.",
    )


class StockValuationRowSerializer(serializers.Serializer):
    stock_item_id = serializers.UUIDField()
    sku = serializers.CharField()
    item = serializers.CharField()
    campus = serializers.CharField()
    unit = serializers.CharField()
    quantity = _money()
    average_cost = _money(allow_null=True)
    value = _money(allow_null=True, help_text="Null while the item has no cost.")


class StockConsumptionRowSerializer(serializers.Serializer):
    department_id = serializers.UUIDField(
        allow_null=True, help_text="The staff member's department now. Null without one."
    )
    department = serializers.CharField(help_text="Blank for the group without a department.")
    stock_item_id = serializers.UUIDField()
    sku = serializers.CharField()
    item = serializers.CharField()
    campus = serializers.CharField()
    unit = serializers.CharField()
    quantity = _money(help_text="Issued less returned.")
    value = _money(allow_null=True, help_text="At each movement's own cost. Null without any.")


class ProcurementRowSerializer(serializers.Serializer):
    supplier_id = serializers.UUIDField()
    supplier = serializers.CharField()
    status = serializers.ChoiceField(choices=PurchaseOrderStatus.choices)
    order_count = serializers.IntegerField()
    ordered_value = _money()
    received_value = _money()
    outstanding_value = _money(help_text="0 unless the orders are placed and still open.")
    received_not_billed = _money()
    average_lead_days = serializers.DecimalField(
        max_digits=8,
        decimal_places=1,
        allow_null=True,
        help_text="From the order date to the first receipt. Null when none has a receipt.",
    )


class ProcurementSpendRowSerializer(serializers.Serializer):
    expense_category_id = serializers.UUIDField(allow_null=True)
    expense_category = serializers.CharField(help_text="Blank for the group without a category.")
    ordered_value = _money(help_text="By the order's category.")
    received_value = _money(help_text="By the order's category.")
    billed_value = _money(help_text="By the invoice's own category.")


class AuditVarianceRowSerializer(serializers.Serializer):
    stock_audit_id = serializers.UUIDField()
    closed_on = serializers.DateField()
    campus = serializers.CharField()
    stock_item_id = serializers.UUIDField()
    sku = serializers.CharField()
    item = serializers.CharField()
    expected_quantity = _money()
    counted_quantity = _money()
    variance = _money(help_text="Counted less expected.")
    unit_cost = _money(allow_null=True, help_text="The item's average cost when it was counted.")
    variance_value = _money(allow_null=True)


class MaintenanceCostRowSerializer(serializers.Serializer):
    asset_tag = serializers.CharField()
    name = serializers.CharField()
    category = serializers.CharField(help_text="Blank without a category.")
    campus = serializers.CharField()
    completed_repairs = serializers.IntegerField(
        help_text="Maintenance of any type finished in the period."
    )
    cost = _money()
    tax = _money()
    days_out_of_service = serializers.DecimalField(
        max_digits=8,
        decimal_places=1,
        help_text="Elapsed days in the period; repairs that overlap count once.",
    )


ROW_SERIALIZERS: dict[str, type[serializers.Serializer]] = {
    services.ASSET_REGISTER: AssetRegisterRowSerializer,
    services.STOCK_VALUATION: StockValuationRowSerializer,
    services.STOCK_CONSUMPTION: StockConsumptionRowSerializer,
    services.PROCUREMENT: ProcurementRowSerializer,
    services.PROCUREMENT_SPEND: ProcurementSpendRowSerializer,
    services.AUDIT_VARIANCE: AuditVarianceRowSerializer,
    services.MAINTENANCE_COST: MaintenanceCostRowSerializer,
}
