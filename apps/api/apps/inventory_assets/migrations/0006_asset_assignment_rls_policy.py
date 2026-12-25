"""Enable Row-Level Security on `asset_assignments`."""

from __future__ import annotations

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("inventory_assets", "0005_assetassignment")]

    operations = [*rls_operations("asset_assignments")]
