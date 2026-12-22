"""Interviews (C2): the reschedule link, one live booking per application, and a
completed interview's score and recommendation."""

import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("admissions", "0004_application_documents_file_live_uniq")]

    operations = [
        migrations.AddField(
            model_name="interview",
            name="rescheduled_from",
            field=models.ForeignKey(
                blank=True,
                help_text="The `rescheduled` row this one replaced; null for a first booking.",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="admissions.interview",
            ),
        ),
        migrations.AddConstraint(
            model_name="interview",
            constraint=models.UniqueConstraint(
                condition=models.Q(status="scheduled", deleted_at__isnull=True),
                fields=("application",),
                name="interviews_one_scheduled_per_application",
            ),
        ),
        migrations.AddConstraint(
            model_name="interview",
            constraint=models.CheckConstraint(
                condition=~models.Q(status="completed")
                | (models.Q(score__isnull=False) & ~models.Q(recommendation="")),
                name="interviews_completed_has_score_and_recommendation",
            ),
        ),
    ]
