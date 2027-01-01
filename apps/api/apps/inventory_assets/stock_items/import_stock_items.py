"""Creating stock items from the rows of an uploaded spreadsheet (inventory-assets.md §20)."""

from __future__ import annotations

from typing import Any

from django.db.models import Model
from rest_framework import serializers

from apps.inventory_assets.spreadsheet_imports import Row, RowImporter, cell
from apps.inventory_assets.stock_items.serializers import StockItemSerializer
from apps.inventory_assets.stock_items.services import create_stock_item
from apps.inventory_assets.stock_movements.serializers import StockMovementSerializer
from core.audit.services import record_system_audit

IMPORT_KEY = "inventory.stock-item.import"
IMPORT_JOB = "import.stock-items"


class StockItemImporter(RowImporter):
    permission = IMPORT_KEY
    serializer_class = StockItemSerializer
    required_columns = ("name", "unit", "campus_code")
    plain_columns = (
        "name",
        "sku",
        "unit",
        "storage_location",
        "reorder_level",
        "opening_quantity",
        "opening_unit_cost",
    )
    unique_column = "sku"
    repeated_message = "An earlier row of this file has the same SKU on this campus."

    def repeat_key(self, row: Row) -> tuple[str, ...]:
        sku = cell(row, "sku").upper()
        return (cell(row, "campus_code"), sku) if sku else ()

    def save(self, serializer: serializers.ModelSerializer) -> None:
        item, opening = create_stock_item(
            serializer, tenant_id=self.tenant_id, user=self.user, permission=self.permission
        )
        records: list[tuple[Model, dict[str, Any]]] = [(item, serializer.data)]
        if opening is not None:
            records.append((opening, StockMovementSerializer(opening).data))
        for record, after in records:
            record_system_audit(
                self.tenant_id, "create", record, context=after, actor_id=self.user.pk
            )
