"""What an ID card prints: the school, the photo, and what happens when an image is missing."""

from __future__ import annotations

import io
import re
from collections.abc import Iterator
from contextlib import contextmanager
from unittest import mock

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext

from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    SectionFactory,
    TenantFactory,
)
from apps.student_management.id_cards import rendering
from apps.student_management.models import EnrollmentStatus, Student
from apps.student_management.tests.factories import StudentEnrollmentFactory, StudentFactory
from core.documents.tests.test_images import LOGGER, PRESIGNER, image_bytes
from core.documents.tests.test_pdf import ARABIC_FONT, EMBEDDED_IMAGE, readable
from core.files.models import File
from core.files.tests.factories import FileFactory
from core.tenancy.context import tenant_atomic, tenant_context
from core.tenancy.models import TenantSettings

PAGE = re.compile(rb"/Type /Page\b")
PHOTO = '<img class="photo" src="data:image/jpeg;base64,'
PLACEHOLDER = '<div class="photo no-photo">'
LOGO = '<div class="logo">'


class IdCardRenderingTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory(name="Beacon Light School")
        with tenant_context(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant, name="Canal Campus")
            self.session = AcademicSessionFactory(tenant=self.tenant)
            self.school_class = ClassFactory(tenant=self.tenant, name="Grade 5")
            self.section = SectionFactory(
                tenant=self.tenant,
                school_class=self.school_class,
                campus=self.campus,
                name="Rose",
            )
        self.stored: dict[str, bytes] = {}
        patcher = mock.patch(PRESIGNER)
        self.open_object = patcher.start().return_value.open
        self.open_object.side_effect = self._open
        self.addCleanup(patcher.stop)

    def _open(self, *, storage_key: str) -> io.BytesIO:
        if storage_key not in self.stored:
            raise FileNotFoundError(storage_key)
        return io.BytesIO(self.stored[storage_key])

    def file(self, content: bytes, *, tenant=None, purpose: str = "student.photo") -> File:
        tenant = tenant or self.tenant
        with tenant_context(tenant.id):
            file = FileFactory(tenant=tenant, purpose=purpose)
        self.stored[file.storage_key] = content
        return file

    def set_logo(self, file: File) -> None:
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant, defaults={"logo_file": file}
            )

    def student(self, *, enrolled: bool = True, **fields) -> Student:
        with tenant_context(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=self.campus, **fields)
            if enrolled:
                StudentEnrollmentFactory(
                    tenant=self.tenant,
                    student=student,
                    academic_session=self.session,
                    school_class=self.school_class,
                    section=self.section,
                )
        return student

    def batch(self, *students: Student) -> rendering.IdCardBatch:
        batch = rendering.render_id_cards_pdf(
            student_ids=[student.pk for student in students], tenant_id=self.tenant.pk
        )
        self.assertEqual(batch.count, len(students))
        return batch

    def pdf(self, *students: Student) -> bytes:
        return self.batch(*students).pdf

    def html(self, *students: Student) -> str:
        with mock.patch.object(rendering, "render_pdf", return_value=b"%PDF-stub") as render:
            self.pdf(*students)
        return render.call_args.args[0]

    def test_a_card_with_a_logo_and_a_photo(self) -> None:
        # Another colour than the photo: a PDF holds two equal images once.
        self.set_logo(self.file(image_bytes(colour=(200, 40, 40)), purpose="school.logo"))
        student = self.student(
            first_name="Ayesha",
            last_name="Khan",
            admission_number="2026-0042",
            photo_file=self.file(image_bytes()),
        )

        html = self.html(student)

        for shown in (
            LOGO,
            PHOTO,
            "Beacon Light School",
            "Ayesha Khan",
            "2026-0042",
            "Grade 5 - Rose",
            "Canal Campus",
            '<img class="qr" src="data:image/png;base64,',
        ):
            with self.subTest(shown=shown):
                self.assertIn(shown, html)
        self.assertNotIn(PLACEHOLDER, html)
        # The logo, the photo and the QR code.
        self.assertEqual(self.pdf(student).count(EMBEDDED_IMAGE), 3)

    def test_a_card_with_neither_prints_the_name_and_a_placeholder(self) -> None:
        student = self.student()

        html = self.html(student)

        self.assertIn("Beacon Light School", html)
        self.assertIn(PLACEHOLDER, html)
        self.assertNotIn(LOGO, html)
        self.assertNotIn(PHOTO, html)
        self.assertEqual(self.pdf(student).count(EMBEDDED_IMAGE), 1)

    def test_one_unreadable_photo_leaves_the_other_cards_alone(self) -> None:
        broken = self.student(photo_file=self.file(b"not an image"))
        good = self.student(photo_file=self.file(image_bytes()))

        with self.assertLogs(LOGGER, "ERROR"):
            html = self.html(broken, good)

        self.assertEqual(html.count(PLACEHOLDER), 1)
        self.assertEqual(html.count(PHOTO), 1)

    def test_only_photos_on_record_that_cannot_be_read_are_counted(self) -> None:
        students = [
            self.student(photo_file=self.file(b"not an image")),
            self.student(photo_file=self.file(image_bytes())),
            self.student(),
        ]
        missing = self.file(image_bytes())
        del self.stored[missing.storage_key]
        students.append(self.student(photo_file=missing))

        with self.assertLogs(LOGGER, "ERROR"):
            batch = self.batch(*students)

        self.assertEqual(batch.unreadable_photos, 2)

    def test_an_unreadable_logo_leaves_the_schools_name(self) -> None:
        self.set_logo(self.file(b"not an image", purpose="school.logo"))

        with self.assertLogs(LOGGER, "ERROR"):
            html = self.html(self.student())

        self.assertNotIn(LOGO, html)
        self.assertIn("Beacon Light School", html)

    def test_another_schools_files_are_never_opened(self) -> None:
        other = TenantFactory()
        self.set_logo(self.file(image_bytes(), tenant=other, purpose="school.logo"))
        student = self.student(photo_file=self.file(image_bytes(), tenant=other))

        html = self.html(student)

        self.assertIn(PLACEHOLDER, html)
        self.assertNotIn(LOGO, html)
        self.open_object.assert_not_called()

    def test_the_class_is_the_active_enrolment_only(self) -> None:
        student = self.student(enrolled=False)
        with tenant_context(self.tenant.id):
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=student,
                academic_session=self.session,
                school_class=self.school_class,
                section=self.section,
                status=EnrollmentStatus.WITHDRAWN,
            )

        self.assertNotIn("Grade 5", self.html(student))

    def test_the_longest_names_stay_on_one_page(self) -> None:
        self.tenant.name = "W" * 200
        self.tenant.save(update_fields=["name"])
        self.set_logo(self.file(image_bytes(), purpose="school.logo"))
        student = self.student(first_name="W" * 100, last_name="M" * 100)

        from weasyprint import HTML
        from weasyprint.formatting_structure.boxes import TextBox

        pages = HTML(string=self.html(student)).render().pages

        self.assertEqual(len(pages), 1)
        page = pages[0]._page_box
        printed = [box for box in page.descendants() if isinstance(box, TextBox)]
        letters = "".join(box.text for box in printed)
        self.assertEqual((letters.count("W"), letters.count("M")), (300, 100))
        right = page.content_box_x() + page.width
        bottom = page.content_box_y() + page.height
        for box in printed:
            with self.subTest(text=box.text):
                self.assertLessEqual(box.position_x + box.width, right)
                self.assertLessEqual(box.position_y + box.height, bottom)

    def test_each_student_gets_a_page(self) -> None:
        pdf = self.pdf(self.student(), self.student())

        self.assertEqual(len(PAGE.findall(readable(pdf))), 2)

    def test_an_urdu_name_embeds_an_arabic_font(self) -> None:
        urdu = self.pdf(self.student(first_name="عائشہ", last_name="قریشی"))
        english = self.pdf(self.student(first_name="Ayesha", last_name="Qureshi"))

        self.assertRegex(readable(urdu), ARABIC_FONT)
        self.assertNotRegex(readable(english), ARABIC_FONT)

    def test_no_query_runs_after_the_transaction_closes(self) -> None:
        """Later, the school is not bound (lesson L68): a lazy read would find no row."""
        self.set_logo(self.file(image_bytes(), purpose="school.logo"))
        student = self.student(photo_file=self.file(image_bytes()))
        run_by_close: list[int] = []

        with CaptureQueriesContext(connection) as queries:

            @contextmanager
            def recorded(tenant_id) -> Iterator[None]:
                with tenant_atomic(tenant_id):
                    yield
                run_by_close.append(len(queries))

            with mock.patch.object(rendering, "tenant_atomic", recorded):
                html = self.html(student)

        for shown in (LOGO, PHOTO, "Grade 5 - Rose"):
            self.assertIn(shown, html)
        self.assertEqual(run_by_close, [len(queries)])

    def test_query_count_does_not_grow_with_the_batch(self) -> None:
        self.set_logo(self.file(image_bytes(), purpose="school.logo"))
        students = [self.student(photo_file=self.file(image_bytes())) for _ in range(4)]

        with CaptureQueriesContext(connection) as one:
            self.html(students[0])
        with CaptureQueriesContext(connection) as four:
            html = self.html(*students)

        self.assertEqual(html.count(PHOTO), 4)
        self.assertEqual(len(one.captured_queries), len(four.captured_queries))
