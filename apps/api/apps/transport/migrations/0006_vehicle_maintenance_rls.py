"""Row-Level Security on `vehicle_maintenance` (ADR-0003)."""

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("transport", "0005_vehicle_maintenance")]
    operations = [*rls_operations("vehicle_maintenance")]
