"""Enable Row-Level Security on the purchase receipt tables, and make them append-only."""

from __future__ import annotations

from django.db import migrations

from core.tenancy.grants import append_only_operations
from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("inventory_assets", "0021_purchase_receipts")]

    operations = [
        *rls_operations("purchase_receipts", "purchase_receipt_items"),
        *append_only_operations("purchase_receipts", "purchase_receipt_items"),
    ]
