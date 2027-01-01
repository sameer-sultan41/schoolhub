"""Enable Row-Level Security on `late_registers`: it names students and their marks."""

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("attendance", "0009_late_registers")]
    operations = [*rls_operations("late_registers")]
