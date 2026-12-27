"""When two guardians are one person: one test per rule."""

# cspell:ignore کاشف كاشف

from __future__ import annotations

import uuid

from django.test import SimpleTestCase

from apps.student_management.student_imports.guardian_matching import (
    ID_HAS_OTHER_NAME,
    ID_NOT_SAVED,
    OTHER_PHONE_KEPT,
    PERSON_HAS_OTHER_ID,
    SAME_NAME_AND_PHONE,
    SEVERAL_MATCHES,
    SEVERAL_WITHOUT_ID,
    SHARED_PHONE,
    GuardianDirectory,
    Match,
    PlannedGuardian,
    UnclearGuardian,
)
from apps.student_management.student_imports.rows import GuardianValues
from apps.student_management.student_imports.text import id_key, name_key, phone_key

ID = "35202-1234567-1"
OTHER_ID = "35202-7654321-9"


def typed(
    name: str = "Omar", *, phone: str = "0300 1234567", national_id: str | None = None
) -> GuardianValues:
    return GuardianValues(
        prefix="guardian_",
        relationship="father",
        first_name=name,
        last_name="Khan",
        phone=phone,
        national_id=national_id,
    )


def known(name: str = "Omar", *, phone: str = "0300 1234567", national_id: str = ""):
    """A saved guardian."""
    return PlannedGuardian(
        name=name_key(name, "Khan"),
        phone=phone_key(phone),
        national_id=id_key(national_id),
        guardian_id=uuid.uuid4(),
    )


class GuardianMatchingTests(SimpleTestCase):
    def assert_same(self, saved: PlannedGuardian, values: GuardianValues, note: str = "") -> None:
        match = GuardianDirectory([saved]).resolve(values)
        self.assertIs(match.guardian, saved)
        self.assertEqual((match.is_known, match.note), (True, note))

    def assert_new(self, saved: PlannedGuardian, values: GuardianValues, note: str = "") -> Match:
        match = GuardianDirectory([saved]).resolve(values)
        self.assertIsNot(match.guardian, saved)
        self.assertEqual((match.is_known, match.note), (False, note))
        return match

    def assert_unclear(self, saved: list[PlannedGuardian], values: GuardianValues, issue: str):
        with self.assertRaises(UnclearGuardian) as refused:
            GuardianDirectory(saved).resolve(values)
        self.assertEqual(
            (refused.exception.column, refused.exception.issue), ("national_id", issue)
        )

    def test_same_id_same_name_is_one_person(self) -> None:
        self.assert_same(known(national_id=ID), typed(national_id=ID))

    def test_same_id_with_another_phone_keeps_the_saved_phone(self) -> None:
        self.assert_same(
            known(national_id=ID), typed(national_id=ID, phone="0311 0000000"), OTHER_PHONE_KEPT
        )

    def test_one_id_two_names_is_refused(self) -> None:
        self.assert_unclear(
            [known(national_id=ID)], typed("Bilal", national_id=ID), ID_HAS_OTHER_NAME
        )

    def test_same_name_and_phone_two_ids_is_refused(self) -> None:
        self.assert_unclear(
            [known(national_id=ID)], typed(national_id=OTHER_ID), PERSON_HAS_OTHER_ID
        )

    def test_same_name_and_phone_links_with_a_note(self) -> None:
        self.assert_same(known(), typed(), SAME_NAME_AND_PHONE)
        self.assert_same(known(national_id=ID), typed(), SAME_NAME_AND_PHONE)
        self.assert_same(known(), typed(national_id=ID), ID_NOT_SAVED)

    def test_two_saved_matches_need_the_id(self) -> None:
        self.assert_unclear([known(), known()], typed(), SEVERAL_MATCHES)
        self.assert_unclear([known(), known()], typed(national_id=ID), SEVERAL_WITHOUT_ID)

    def test_a_shared_phone_does_not_merge_parents(self) -> None:
        self.assert_new(known(), typed("Hina"), SHARED_PHONE)

    def test_the_same_name_with_another_phone_is_somebody_else(self) -> None:
        self.assert_new(known(), typed(phone="0311 0000000"))

    def test_dashed_and_plain_ids_are_equal(self) -> None:
        self.assert_same(known(national_id=ID), typed(national_id="3520212345671"))

    def test_phone_formats_compare_equal(self) -> None:
        for phone in ("+92 300 1234567", "0092-300-1234567", "(0300) 1234567", "۰۳۰۰۱۲۳۴۵۶۷"):
            with self.subTest(phone=phone):
                self.assert_same(known(), typed(phone=phone), SAME_NAME_AND_PHONE)

    def test_arabic_and_urdu_letters_compare_equal(self) -> None:
        self.assert_same(known("علی"), typed("علي"), SAME_NAME_AND_PHONE)
        self.assert_same(known("کاشف"), typed("كاشف"), SAME_NAME_AND_PHONE)

    def test_a_guardian_of_an_earlier_row_is_matched_too(self) -> None:
        directory = GuardianDirectory()
        first = directory.resolve(typed()).guardian
        directory.add(first)

        self.assertIs(directory.resolve(typed()).guardian, first)

    def test_two_ids_are_never_merged_whatever_the_row_order(self) -> None:
        for case, saved in (("new", []), ("saved without an ID", [known()])):
            with self.subTest(case):
                directory = GuardianDirectory(saved)
                for row in (typed(), typed(national_id=ID)):
                    directory.take(directory.resolve(row).guardian, row)

                for other in (typed(national_id=OTHER_ID), typed("Bilal", national_id=ID)):
                    with self.assertRaises(UnclearGuardian):
                        directory.resolve(other)

    def test_a_new_guardian_keeps_the_id_a_later_row_gives(self) -> None:
        directory = GuardianDirectory()
        for row in (typed(), typed(national_id=ID)):
            guardian = directory.resolve(row).guardian
            directory.take(guardian, row)

        self.assertEqual(guardian.national_id, id_key(ID))
        self.assertEqual(guardian.values.national_id, ID)
        moved = typed(national_id=ID, phone="0311 0000000")
        self.assertIs(directory.resolve(moved).guardian, guardian)

    def test_a_saved_filler_id_matches_nobody(self) -> None:
        self.assert_new(known(national_id="N/A"), typed(phone="0311 0000000", national_id=ID))
