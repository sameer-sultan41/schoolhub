"""Enable Row-Level Security on `stock_requests` and `stock_request_items`."""

from __future__ import annotations

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("inventory_assets", "0014_stock_requests")]

    operations = [*rls_operations("stock_requests", "stock_request_items")]
