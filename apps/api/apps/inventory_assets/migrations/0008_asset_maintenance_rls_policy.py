"""Enable Row-Level Security on `asset_maintenance`."""

from __future__ import annotations

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("inventory_assets", "0007_assetmaintenance")]

    operations = [*rls_operations("asset_maintenance")]
