"""Row-Level Security on `routes` and `route_stops` (ADR-0003)."""

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("transport", "0003_routes")]
    operations = [*rls_operations("routes", "route_stops")]
