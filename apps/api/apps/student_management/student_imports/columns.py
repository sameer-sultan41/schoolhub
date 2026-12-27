"""The import file's columns, in template order. The reader and the template both use these."""

from __future__ import annotations

from dataclasses import dataclass, replace

SHEET_NAME = "Students"
MAX_IMPORT_ROWS = 5000
IMPORT_PERMISSION = "students.student.import"
IMPORT_JOB = "import.students"

#: Tells the complete file from the older student-only one.
GUARDIAN_PHONE = "guardian_phone"


@dataclass(frozen=True)
class Column:
    name: str
    help: str
    required: bool = False
    #: Formatted as text in the template, so Excel keeps leading zeros and long numbers.
    as_text: bool = False


STUDENT_COLUMNS = (
    Column(
        "admission_number",
        "The number the student already has. Leave blank to get one automatically.",
        as_text=True,
    ),
    Column("first_name", "", required=True),
    Column("last_name", "", required=True),
    Column("date_of_birth", "A date, for example 2015-06-01.", required=True),
    Column("gender", "male, female, other or unspecified. M and F also work.", required=True),
    Column("admission_date", "The date the student joined the school.", required=True),
    Column("preferred_name", ""),
    Column("blood_group", ""),
    Column("nationality", ""),
    Column("religion", ""),
    Column("previous_school", ""),
    Column(
        "same_name_reason",
        "Only for a student who has the same name and birth date as another one: say why they are "
        "two people, for example twins. The row also needs an admission number.",
    ),
)

PLACEMENT_COLUMNS = (
    Column("campus_code", "A campus code from the Lists sheet.", required=True, as_text=True),
    Column("class", "A class name or code from the Lists sheet.", required=True, as_text=True),
    Column("section", "A section of that class, at that campus.", required=True, as_text=True),
    Column("roll_number", "", as_text=True),
)

GUARDIAN_PREFIX = "guardian_"
SECOND_GUARDIAN_PREFIX = "guardian2_"

_GUARDIAN = (
    Column(
        "relationship",
        "father, mother, grandparent, sibling, legal_guardian or other.",
        required=True,
    ),
    Column("first_name", "", required=True),
    Column("last_name", "", required=True),
    Column("phone", "", required=True, as_text=True),
    Column(
        "national_id",
        "The surest way to recognise a parent who has other children in the school.",
        as_text=True,
    ),
    Column("email", ""),
    Column("occupation", ""),
)
FIRST_GUARDIAN_COLUMNS = tuple(
    replace(column, name=GUARDIAN_PREFIX + column.name) for column in _GUARDIAN
)
SECOND_GUARDIAN_COLUMNS = tuple(
    replace(
        column,
        name=SECOND_GUARDIAN_PREFIX + column.name,
        required=False,
        help=column.help or ("Fill this if you add a second guardian." if column.required else ""),
    )
    for column in _GUARDIAN
)

EMERGENCY_PREFIX = "emergency_contact_"
EMERGENCY_COLUMNS = (
    Column("emergency_contact_name", "Leave all three blank to use the first guardian."),
    Column("emergency_contact_relationship", ""),
    Column("emergency_contact_phone", "", as_text=True),
)

COLUMNS = (
    *STUDENT_COLUMNS,
    *PLACEMENT_COLUMNS,
    *FIRST_GUARDIAN_COLUMNS,
    *SECOND_GUARDIAN_COLUMNS,
    *EMERGENCY_COLUMNS,
)
REQUIRED_COLUMNS = tuple(column.name for column in COLUMNS if column.required)
