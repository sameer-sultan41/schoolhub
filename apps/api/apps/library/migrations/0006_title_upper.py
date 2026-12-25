# Written by hand: the upper-cased title the catalogue import looks titles up by, and its index.

from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("library", "0005_title_merged_into"),
    ]

    operations = [
        # A stored column, not an index on `upper(title)`: row-level security keeps PostgreSQL
        # from using an index for a condition on a function that is not leakproof, as `upper` is
        # not. SQL, not a `GeneratedField`: that field's system check needs a database.
        migrations.RunSQL(
            sql="""
                ALTER TABLE book_titles
                    ADD COLUMN title_upper text NOT NULL
                    GENERATED ALWAYS AS (upper(title)) STORED;
                CREATE INDEX book_titles_title_upper_idx ON book_titles (tenant_id, title_upper);
            """,
            # Dropping the column drops its index.
            reverse_sql="ALTER TABLE book_titles DROP COLUMN IF EXISTS title_upper;",
        ),
    ]
