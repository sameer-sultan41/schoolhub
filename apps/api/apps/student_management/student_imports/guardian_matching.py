"""Whether a guardian in the file is somebody already known.

Two people are never merged silently: a shared phone alone matches nobody, and every match that
rests on less than a national ID is reported.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass

from apps.student_management.student_imports.rows import GuardianValues
from apps.student_management.student_imports.text import id_key, name_key, phone_key

ID_HAS_OTHER_NAME = (
    "Another guardian with this national ID has a different name. Correct the ID or the name."
)
PERSON_HAS_OTHER_ID = (
    "Another guardian with this name and phone has a different national ID. Correct the ID, or "
    "give each person their own phone number."
)
SEVERAL_MATCHES = (
    "More than one guardian has this name and phone. Add the national ID to say which one it is."
)
SAME_NAME_AND_PHONE = (
    "Linked to a guardian who has the same name and phone. Add national IDs to be certain."
)
OTHER_PHONE_KEPT = "This guardian is already known with another phone number, which was kept."
ID_NOT_SAVED = "This guardian is already known without a national ID. The ID was not added."
SHARED_PHONE = (
    "Another guardian with a different name has this phone. A new guardian will be added: check "
    "that the name is not misspelled."
)


@dataclass(eq=False)
class PlannedGuardian:
    """One person, shared by every row that names them. ``guardian_id`` is None until saved."""

    name: str
    phone: str
    national_id: str
    guardian_id: uuid.UUID | None = None
    values: GuardianValues | None = None
    is_listed: bool = False


@dataclass(frozen=True)
class Match:
    """``column`` (without its prefix) and ``note`` say what a clerk should look at."""

    guardian: PlannedGuardian
    is_known: bool
    column: str = ""
    note: str = ""


class UnclearGuardian(Exception):
    def __init__(self, column: str, issue: str) -> None:
        super().__init__(issue)
        self.column = column
        self.issue = issue


class GuardianDirectory:
    """The guardians the importer can reach, and those earlier rows of the file will add."""

    def __init__(self, saved: Iterable[PlannedGuardian] = ()) -> None:
        self._by_id: dict[str, list[PlannedGuardian]] = defaultdict(list)
        self._by_phone: dict[str, list[PlannedGuardian]] = defaultdict(list)
        for guardian in saved:
            self.add(guardian)

    def add(self, guardian: PlannedGuardian) -> None:
        guardian.is_listed = True
        if guardian.national_id:
            self._by_id[guardian.national_id].append(guardian)
        self._by_phone[guardian.phone].append(guardian)

    def resolve(self, values: GuardianValues) -> Match:
        """The person these values name; `UnclearGuardian` when that cannot be told."""
        person = PlannedGuardian(
            name=name_key(values.first_name, values.last_name),
            phone=phone_key(values.phone),
            national_id=id_key(values.national_id or ""),
            values=values,
        )
        same_id = self._by_id.get(person.national_id, []) if person.national_id else []
        if any(other.name != person.name for other in same_id):
            raise UnclearGuardian("national_id", ID_HAS_OTHER_NAME)
        if same_id:
            known = same_id[0]
            if known.phone != person.phone:
                return Match(known, is_known=True, column="phone", note=OTHER_PHONE_KEPT)
            return Match(known, is_known=True)

        same_phone = self._by_phone.get(person.phone, [])
        same_person = [other for other in same_phone if other.name == person.name]
        if person.national_id and any(other.national_id for other in same_person):
            raise UnclearGuardian("national_id", PERSON_HAS_OTHER_ID)
        if len(same_person) > 1:
            raise UnclearGuardian("national_id", SEVERAL_MATCHES)
        if same_person:
            if person.national_id:
                return Match(same_person[0], is_known=True, column="national_id", note=ID_NOT_SAVED)
            return Match(same_person[0], is_known=True, column="phone", note=SAME_NAME_AND_PHONE)
        if same_phone:
            return Match(person, is_known=False, column="phone", note=SHARED_PHONE)
        return Match(person, is_known=False)
