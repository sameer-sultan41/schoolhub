"""Creating assets from the rows of an uploaded spreadsheet (inventory-assets.md §20)."""

from __future__ import annotations

import uuid

from rest_framework import serializers

from apps.inventory_assets.assets.serializers import AssetSerializer
from apps.inventory_assets.assets.services import prepare_new_asset, refuse_duplicate_tag
from apps.inventory_assets.spreadsheet_imports import Row, RowImporter, cell
from core.audit.services import record_system_audit

IMPORT_KEY = "inventory.asset.import"
IMPORT_JOB = "import.assets"


class AssetImporter(RowImporter):
    permission = IMPORT_KEY
    serializer_class = AssetSerializer
    required_columns = ("name", "category", "campus_code")
    plain_columns = (
        "asset_tag",
        "name",
        "serial_no",
        "condition",
        "purchase_date",
        "purchase_cost",
        "warranty_expiry",
    )
    unique_column = "asset_tag"
    repeated_message = "An earlier row of this file has the same tag."

    def __init__(
        self, rows: list[dict[str, str]], *, tenant_id: uuid.UUID, actor_id: uuid.UUID
    ) -> None:
        super().__init__(rows, tenant_id=tenant_id, actor_id=actor_id)
        # Every tag the file gives, whether or not its row is saved.
        self.typed_tags = frozenset(tag for row in rows if (tag := self.repeat_key(row)))

    def repeat_key(self, row: Row) -> str:
        return cell(row, "asset_tag").upper()

    def save(self, serializer: serializers.ModelSerializer) -> None:
        message = prepare_new_asset(
            serializer.validated_data,
            tenant_id=self.tenant_id,
            user=self.user,
            permission=self.permission,
            reserved_tags=self.typed_tags,
        )
        with refuse_duplicate_tag(message):
            asset = serializer.save(
                tenant_id=self.tenant_id, created_by=self.user.pk, updated_by=self.user.pk
            )
        record_system_audit(
            self.tenant_id, "create", asset, context=serializer.data, actor_id=self.user.pk
        )
