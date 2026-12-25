"""Enable Row-Level Security on the purchase invoice table."""

from __future__ import annotations

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("inventory_assets", "0023_purchase_invoices")]

    operations = [*rls_operations("purchase_invoices")]
