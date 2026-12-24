"""Interviews (C5): when the day-before reminder went out, so the daily sweep sends it once."""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("admissions", "0005_interviews_reschedule_and_result")]

    operations = [
        migrations.AddField(
            model_name="interview",
            name="reminder_sent_at",
            field=models.DateTimeField(
                blank=True,
                help_text="When the day-before reminder was sent; it is sent once.",
                null=True,
            ),
        ),
    ]
