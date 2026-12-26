"""Enable Row-Level Security on the stock tables, and make `stock_movements` append-only."""

from __future__ import annotations

from django.db import migrations

from core.tenancy.grants import append_only_operations
from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("inventory_assets", "0010_stock_items")]

    operations = [
        *rls_operations("stock_items", "stock_movements"),
        *append_only_operations("stock_movements"),
    ]
