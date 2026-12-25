"""Enable Row-Level Security on `purchase_orders` and `purchase_order_items`."""

from __future__ import annotations

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("inventory_assets", "0018_purchase_orders")]

    operations = [*rls_operations("purchase_orders", "purchase_order_items")]
