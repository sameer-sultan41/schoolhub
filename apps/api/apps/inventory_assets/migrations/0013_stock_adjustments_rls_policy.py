"""Enable Row-Level Security on `stock_adjustments`."""

from __future__ import annotations

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("inventory_assets", "0012_stock_adjustments")]

    operations = [*rls_operations("stock_adjustments")]
