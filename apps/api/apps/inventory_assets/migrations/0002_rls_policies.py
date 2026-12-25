"""Enable Row-Level Security on every table this module owns."""

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [
        ("inventory_assets", "0001_initial"),
    ]

    operations = [
        *rls_operations("suppliers", "asset_categories"),
    ]
