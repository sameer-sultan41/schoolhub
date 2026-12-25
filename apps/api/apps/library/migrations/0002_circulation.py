# Written by hand: library members and loans, with their RLS policies.

import uuid

import django.db.models.deletion
import django.db.models.functions.text
from django.conf import settings
from django.db import migrations, models

from core.tenancy.rls import rls_operations


def base_fields():
    return [
        (
            "id",
            models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False),
        ),
        ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
        ("updated_at", models.DateTimeField(auto_now=True)),
        ("created_by", models.UUIDField(blank=True, editable=False, null=True)),
        ("updated_by", models.UUIDField(blank=True, editable=False, null=True)),
        ("deleted_at", models.DateTimeField(blank=True, db_index=True, null=True)),
        (
            "tenant",
            models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name="+",
                to="tenancy.tenant",
            ),
        ),
    ]


class Migration(migrations.Migration):
    dependencies = [
        ("library", "0001_catalogue"),
        ("student_management", "0008_user_id_read_only_help_text"),
        ("tenancy", "0012_tenantsettings_library"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="LibraryMember",
            fields=[
                *base_fields(),
                (
                    "member_type",
                    models.CharField(
                        choices=[("student", "Student"), ("staff", "Staff")], max_length=10
                    ),
                ),
                ("member_no", models.CharField(max_length=50)),
                ("max_books", models.PositiveSmallIntegerField()),
                ("max_loan_days", models.PositiveSmallIntegerField()),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("active", "Active"),
                            ("suspended", "Suspended"),
                            ("closed", "Closed"),
                        ],
                        default="active",
                        max_length=10,
                    ),
                ),
                ("joined_on", models.DateField()),
                (
                    "student",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="library_memberships",
                        to="student_management.student",
                    ),
                ),
                (
                    "user",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="+",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "db_table": "library_members",
                "ordering": ["member_no"],
                "constraints": [
                    models.CheckConstraint(
                        condition=models.Q(
                            models.Q(
                                ("member_type", "student"),
                                ("student__isnull", False),
                                ("user__isnull", True),
                            ),
                            models.Q(
                                ("member_type", "staff"),
                                ("student__isnull", True),
                                ("user__isnull", False),
                            ),
                            _connector="OR",
                        ),
                        name="library_members_identity_matches_type",
                    ),
                    models.UniqueConstraint(
                        models.F("tenant"),
                        django.db.models.functions.text.Upper("member_no"),
                        name="library_members_member_no_unique",
                    ),
                    models.UniqueConstraint(
                        condition=models.Q(("student__isnull", False)),
                        fields=("tenant", "student"),
                        name="library_members_student_unique",
                    ),
                    models.UniqueConstraint(
                        condition=models.Q(("user__isnull", False)),
                        fields=("tenant", "user"),
                        name="library_members_user_unique",
                    ),
                ],
            },
        ),
        migrations.CreateModel(
            name="BookIssue",
            fields=[
                *base_fields(),
                ("issued_on", models.DateField()),
                ("due_on", models.DateField()),
                ("returned_on", models.DateField(blank=True, null=True)),
                ("renewals_count", models.PositiveSmallIntegerField(default=0)),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("issued", "Issued"),
                            ("overdue", "Overdue"),
                            ("returned", "Returned"),
                            ("lost", "Lost"),
                        ],
                        default="issued",
                        max_length=10,
                    ),
                ),
                (
                    "condition_on_return",
                    models.CharField(
                        blank=True,
                        choices=[("good", "Good"), ("fair", "Fair"), ("damaged", "Damaged")],
                        default="",
                        max_length=10,
                    ),
                ),
                ("last_notified_on", models.DateField(blank=True, null=True)),
                (
                    "book_copy",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="issues",
                        to="library.bookcopy",
                    ),
                ),
                (
                    "library_member",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="issues",
                        to="library.librarymember",
                    ),
                ),
            ],
            options={
                "db_table": "book_issues",
                "ordering": ["-issued_on"],
                "indexes": [
                    models.Index(
                        fields=["tenant", "library_member", "status"],
                        name="book_issues_member_status_idx",
                    ),
                    models.Index(
                        condition=models.Q(("returned_on__isnull", True)),
                        fields=["tenant", "due_on"],
                        name="book_issues_open_due_idx",
                    ),
                ],
                "constraints": [
                    models.UniqueConstraint(
                        condition=models.Q(("status__in", ("issued", "overdue"))),
                        fields=("tenant", "book_copy"),
                        name="book_issues_open_copy_unique",
                    ),
                ],
            },
        ),
        *rls_operations("library_members", "book_issues"),
    ]
