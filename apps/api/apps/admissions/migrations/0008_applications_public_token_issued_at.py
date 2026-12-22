"""Applicant tokens (D5): when the session token was issued, so it expires (ADR-0043)."""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("admissions", "0007_application_document_uploads")]

    operations = [
        migrations.AddField(
            model_name="application",
            name="public_token_issued_at",
            field=models.DateTimeField(
                blank=True,
                help_text="When the session token was issued; it expires after a fixed lifetime (D5).",
                null=True,
            ),
        ),
    ]
