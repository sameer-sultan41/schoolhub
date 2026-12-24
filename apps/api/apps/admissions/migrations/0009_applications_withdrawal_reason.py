"""Withdrawal reason on the row, so the append-only audit keeps only its length."""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("admissions", "0008_applications_public_token_issued_at")]

    operations = [
        migrations.AddField(
            model_name="application",
            name="withdrawal_reason",
            field=models.CharField(
                blank=True,
                default="",
                help_text="Why the application was withdrawn; kept here, not in the append-only audit.",
                max_length=500,
            ),
        ),
    ]
