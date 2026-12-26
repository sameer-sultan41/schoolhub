"""Row-Level Security on every table this module owns (ADR-0003)."""

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("transport", "0001_initial")]
    operations = [*rls_operations("vehicles", "drivers")]
