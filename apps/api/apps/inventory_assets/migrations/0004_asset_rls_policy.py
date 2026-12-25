"""Enable Row-Level Security on `assets`."""

from __future__ import annotations

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("inventory_assets", "0003_asset")]

    operations = [*rls_operations("assets")]
