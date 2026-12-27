"""One published and one unpublished report card per student and exam (ADR-0070).

Every existing row satisfies both constraints: the one they replace was stricter. Reversing fails
while a student has a published card and its unpublished next version; publish those first.
"""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("examinations", "0012_results_processed_by")]

    operations = [
        migrations.AddConstraint(
            model_name="reportcard",
            constraint=models.UniqueConstraint(
                fields=["tenant", "exam", "student"],
                name="report_cards_one_published_per_exam",
                condition=models.Q(
                    exam__isnull=False, deleted_at__isnull=True, status="published"
                ),
            ),
        ),
        migrations.AddConstraint(
            model_name="reportcard",
            constraint=models.UniqueConstraint(
                fields=["tenant", "exam", "student"],
                name="report_cards_one_unpublished_per_exam",
                condition=models.Q(exam__isnull=False, deleted_at__isnull=True)
                & ~models.Q(status="published"),
            ),
        ),
        migrations.RemoveConstraint(model_name="reportcard", name="report_cards_one_per_exam"),
    ]
