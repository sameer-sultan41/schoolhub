"""Reading a row of the import file into checked values, with every problem it has.

The forms' own serializers check the values, so a file and a form accept the same thing. An issue
names the column and never repeats the cell: a shifted column would print a child's details.
"""

from __future__ import annotations

import datetime
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, NamedTuple

from django.db import models
from rest_framework.exceptions import ValidationError
from rest_framework.serializers import ModelSerializer

from apps.student_management.models import (
    EmergencyContact,
    Guardian,
    Relationship,
    Student,
    StudentEnrollment,
)
from apps.student_management.serializers import (
    EmergencyContactSerializer,
    GuardianSerializer,
    StudentSerializer,
)
from apps.student_management.student_imports.columns import (
    COLUMNS,
    EMERGENCY_COLUMNS,
    EMERGENCY_PREFIX,
    FIRST_GUARDIAN_COLUMNS,
    GUARDIAN_PREFIX,
    MAX_IMPORT_ROWS,
    REQUIRED_COLUMNS,
    SECOND_GUARDIAN_COLUMNS,
    SECOND_GUARDIAN_PREFIX,
    SHEET_NAME,
    Column,
)
from apps.student_management.student_imports.text import (
    has_number,
    id_key,
    lost_digits,
    tidy,
    whole_number,
)
from core.exports.tabular import undo_spreadsheet_safe
from core.imports.tabular import ROW_NUMBER_KEY, parse_rows

type Row = Mapping[str, str]

NUL = "\x00"
ENTER_VALUE = "Enter a value."
DAMAGED_TEXT = (
    "The letters in this cell were lost when the file was saved. Type it again and save the file "
    'as .xlsx or "CSV UTF-8".'
)
LOST_DIGITS = "Excel shortened this number. Format the column as text and type it again."
BAD_PHONE = "Enter a phone number with at least 7 digits and no letters."
TWO_PHONES = "Enter one phone number, with at most 15 digits."
BAD_ADMISSION_NUMBER = "Enter the full number, or leave this cell blank to get one."
BAD_ID = "Enter the full national ID, or leave this cell blank."
UNKNOWN_HEADING = (
    "The import does not know this heading, so its column was ignored. Headings must match the "
    "template exactly."
)
BAD_DATE = {
    "iso": "Enter the date as YYYY-MM-DD, or choose DD/MM/YYYY when you upload the file.",
    "dmy": "Enter the date as DD/MM/YYYY.",
}
BEFORE_BIRTH = "The admission date is before the date of birth."
INCOMPLETE_GUARDIAN = "Enter a value, or clear every guardian2 column."
INCOMPLETE_CONTACT = "Enter a value, or clear every emergency contact column."
REASON_NEEDS_NUMBER = "A row with same_name_reason also needs an admission number."

MAX_REASON_LENGTH = 200
MIN_PHONE_DIGITS = 7
MAX_PHONE_DIGITS = 15
HEADING_ROW = "1"

_GENDER_ALIASES = {"m": "male", "f": "female"}
_ISO_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
_DAY_FIRST_DATE = re.compile(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})")
_PHONE = re.compile(r"[\d\s+()./-]+")
_DAMAGED = re.compile(r"\ufffd|\?\?")

_BY_NAME = {column.name: column for column in COLUMNS}


class DateFormat(models.TextChoices):
    ISO = "iso", "YYYY-MM-DD"
    DAY_FIRST = "dmy", "DD/MM/YYYY"


class Issue(NamedTuple):
    row: str
    field: str
    issue: str


@dataclass(frozen=True)
class GuardianValues:
    #: The file's prefix for this guardian's columns, for naming a column in an issue.
    prefix: str
    relationship: str
    first_name: str
    last_name: str
    phone: str
    national_id: str | None = None
    email: str | None = None
    occupation: str | None = None


@dataclass(frozen=True)
class RowValues:
    """The row's good cells. A bad or blank one is absent, and its issue says why."""

    row: str
    student: Mapping[str, Any] = field(default_factory=dict)
    #: As typed: `campus_code`, `class`, `section`.
    placement: Mapping[str, str] = field(default_factory=dict)
    roll_number: str | None = None
    guardians: tuple[GuardianValues, ...] = ()
    #: `name`, `relationship`, `phone`; None uses the first guardian.
    emergency_contact: Mapping[str, str] | None = None
    same_name_reason: str | None = None


class _StudentColumns(StudentSerializer):
    class Meta:
        model = Student
        fields = (
            "admission_number",
            "first_name",
            "last_name",
            "gender",
            "preferred_name",
            "blood_group",
            "nationality",
            "religion",
            "previous_school",
        )


class _GuardianColumns(GuardianSerializer):
    class Meta:
        model = Guardian
        fields = ("first_name", "last_name", "phone", "national_id", "email", "occupation")


class _ContactColumns(EmergencyContactSerializer):
    class Meta:
        model = EmergencyContact
        fields = ("name", "relationship", "phone")


class _RollNumberColumn(ModelSerializer):
    class Meta:
        model = StudentEnrollment
        fields = ("roll_number",)


def read_file(*, filename: str, data: bytes) -> list[dict[str, str]]:
    rows = parse_rows(
        filename=filename,
        data=data,
        required_columns=REQUIRED_COLUMNS,
        sheet_name=SHEET_NAME,
        max_rows=MAX_IMPORT_ROWS,
    )
    # A row with text only under a heading the import does not know is not a student.
    return [row for row in rows if any((row.get(name) or "").strip() for name in _BY_NAME)]


def unknown_headings(rows: Sequence[Row]) -> list[Issue]:
    """A misspelled optional heading would otherwise drop its column without a word."""
    if not rows:
        return []
    known = {*_BY_NAME, ROW_NUMBER_KEY, ""}
    return [
        Issue(HEADING_ROW, heading, UNKNOWN_HEADING) for heading in rows[0] if heading not in known
    ]


class RowReader:
    """Reads rows of one file; it builds the serializers once."""

    def __init__(self, *, date_format: str) -> None:
        self._date_format = DateFormat(date_format)
        self._student = _StudentColumns()
        self._guardian = _GuardianColumns()
        self._contact = _ContactColumns()
        self._enrollment = _RollNumberColumn()

    def read(self, row: Row) -> tuple[RowValues, list[Issue]]:
        cells = _Cells(row)
        student = self._read_student(cells)
        reason = cells.take("same_name_reason")
        if reason and len(reason) > MAX_REASON_LENGTH:
            cells.refuse("same_name_reason", f"Use at most {MAX_REASON_LENGTH} characters.")
        if reason and "admission_number" not in student:
            cells.refuse("same_name_reason", REASON_NEEDS_NUMBER)
        values = RowValues(
            row=row[ROW_NUMBER_KEY],
            student=student,
            placement={
                name: value
                for name in ("campus_code", "class", "section")
                if (value := cells.take(name)) is not None
            },
            roll_number=cells.check(self._enrollment, "roll_number"),
            guardians=self._read_guardians(cells),
            emergency_contact=self._read_contact(cells),
            same_name_reason=reason,
        )
        return values, cells.issues()

    def _read_student(self, cells: _Cells) -> dict[str, Any]:
        cells.check_admission_number("admission_number")
        if gender := cells.text["gender"].lower():
            cells.text["gender"] = _GENDER_ALIASES.get(gender, gender)
        values = {name: cells.check(self._student, name) for name in _StudentColumns.Meta.fields}
        for name in ("date_of_birth", "admission_date"):
            values[name] = self._read_date(cells, name)
        born, admitted = values["date_of_birth"], values["admission_date"]
        if born and admitted and admitted < born:
            cells.refuse("admission_date", BEFORE_BIRTH)
            values["admission_date"] = None
        return {name: value for name, value in values.items() if value is not None}

    def _read_date(self, cells: _Cells, name: str) -> datetime.date | None:
        text = cells.take(name)
        if text is None:
            return None
        # A real Excel date cell always arrives as YYYY-MM-DD, whichever format is chosen.
        parts = tuple(text.split("-")) if _ISO_DATE.fullmatch(text) else None
        if parts is None and self._date_format is DateFormat.DAY_FIRST:
            day_first = _DAY_FIRST_DATE.fullmatch(text)
            parts = day_first.groups()[::-1] if day_first else None
        try:
            year, month, day = (int(part) for part in parts or ())
            return datetime.date(year, month, day)
        except ValueError:
            cells.refuse(name, BAD_DATE[self._date_format])
            return None

    def _read_guardians(self, cells: _Cells) -> tuple[GuardianValues, ...]:
        guardians = [self._read_guardian(cells, GUARDIAN_PREFIX, FIRST_GUARDIAN_COLUMNS)]
        if cells.any_filled(SECOND_GUARDIAN_COLUMNS):
            for column in FIRST_GUARDIAN_COLUMNS:
                second = SECOND_GUARDIAN_PREFIX + column.name.removeprefix(GUARDIAN_PREFIX)
                if column.required and not cells.text[second]:
                    cells.refuse(second, INCOMPLETE_GUARDIAN)
            guardians.append(
                self._read_guardian(cells, SECOND_GUARDIAN_PREFIX, SECOND_GUARDIAN_COLUMNS)
            )
        return tuple(guardian for guardian in guardians if guardian is not None)

    def _read_guardian(
        self, cells: _Cells, prefix: str, columns: Iterable[Column]
    ) -> GuardianValues | None:
        """None when a cell is bad: half a person cannot be compared with anybody."""
        relationship_column = f"{prefix}relationship"
        relationship = cells.take(relationship_column)
        if relationship is not None:
            relationship = relationship.lower().replace(" ", "_")
            if relationship not in Relationship.values:
                cells.refuse(relationship_column, _one_of(Relationship.values))
        cells.check_phone(f"{prefix}phone")
        cells.check_id(f"{prefix}national_id")
        values = {
            name: cells.check(self._guardian, name, column=f"{prefix}{name}")
            for name in _GuardianColumns.Meta.fields
        }
        if any(cells.is_refused(column.name) for column in columns):
            return None
        return GuardianValues(prefix=prefix, relationship=relationship or "", **values)

    def _read_contact(self, cells: _Cells) -> dict[str, str] | None:
        if not cells.any_filled(EMERGENCY_COLUMNS):
            return None
        for column in EMERGENCY_COLUMNS:
            if not cells.text[column.name]:
                cells.refuse(column.name, INCOMPLETE_CONTACT)
        cells.check_phone(f"{EMERGENCY_PREFIX}phone")
        return {
            name: value
            for name in _ContactColumns.Meta.fields
            if (value := cells.check(self._contact, name, column=EMERGENCY_PREFIX + name))
        }


class _Cells:
    """One row's text, and the first problem found in each column."""

    def __init__(self, row: Row) -> None:
        self._row = row[ROW_NUMBER_KEY]
        self.refused: dict[str, str] = {}
        self.text = {column.name: self._read(row, column) for column in COLUMNS}

    def _read(self, row: Row, column: Column) -> str:
        text = tidy(undo_spreadsheet_safe((row.get(column.name) or "").strip()))
        if column.as_text:
            text = whole_number(text)
        if NUL in text or _DAMAGED.search(text):
            self.refuse(column.name, DAMAGED_TEXT)
        elif column.as_text and lost_digits(text):
            self.refuse(column.name, LOST_DIGITS)
        elif column.required and not text:
            self.refuse(column.name, ENTER_VALUE)
        return text

    def any_filled(self, columns: Iterable[Column]) -> bool:
        return any(self.text[column.name] for column in columns)

    def refuse(self, column: str, issue: str) -> None:
        self.refused.setdefault(column, issue)

    def is_refused(self, column: str) -> bool:
        return column in self.refused

    def take(self, column: str) -> str | None:
        return None if self.is_refused(column) else self.text[column] or None

    def check(self, serializer: ModelSerializer, name: str, *, column: str | None = None) -> Any:
        """The cell as the form's field ``name`` accepts it; None when blank or refused."""
        column = column or name
        text = self.take(column)
        if text is None:
            return None
        form_field = serializer.fields[name]
        try:
            return form_field.run_validation(text)
        except ValidationError as refusal:
            choices = getattr(form_field, "choices", None)
            # A refused choice's own message quotes the cell.
            self.refuse(column, _one_of(choices) if choices else str(next(iter(refusal.detail))))
            return None

    def check_phone(self, column: str) -> None:
        phone = self.take(column)
        if phone is None:
            return
        digits = sum(character.isdigit() for character in phone)
        if digits < MIN_PHONE_DIGITS or not _PHONE.fullmatch(phone):
            self.refuse(column, BAD_PHONE)
        elif digits > MAX_PHONE_DIGITS:
            self.refuse(column, TWO_PHONES)

    def check_admission_number(self, column: str) -> None:
        number = self.take(column)
        if number is not None and not has_number(number):
            self.refuse(column, BAD_ADMISSION_NUMBER)

    def check_id(self, column: str) -> None:
        number = self.take(column)
        if number is not None and not id_key(number):
            self.refuse(column, BAD_ID)

    def issues(self) -> list[Issue]:
        """In the file's column order, which is the order a clerk reads the row in."""
        return [
            Issue(self._row, column, self.refused[column])
            for column in _BY_NAME
            if column in self.refused
        ]


def _one_of(choices: Iterable[str]) -> str:
    return f"Use one of: {', '.join(choices)}."
