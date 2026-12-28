"""Which stored files become an image in a PDF, and at what size."""

from __future__ import annotations

import base64
import datetime
import io
import uuid
from unittest import mock

from django.test import SimpleTestCase
from PIL import Image

from core.documents import images
from core.files.models import File, FileStatus

PRESIGNER = "core.documents.images.get_presigner"
LOGGER = "core.documents.images"
PURPOSE = "student.photo"
EXIF_ORIENTATION = 0x0112


def image_bytes(size=(60, 80), *, fmt="JPEG", mode="RGB", colour=(30, 90, 160), **save) -> bytes:
    buffer = io.BytesIO()
    Image.new(mode, size, colour).save(buffer, format=fmt, **save)
    return buffer.getvalue()


class ThumbnailTests(SimpleTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant_id = uuid.uuid4()
        patcher = mock.patch(PRESIGNER)
        self.open_object = patcher.start().return_value.open
        self.addCleanup(patcher.stop)

    def file(self, **fields) -> File:
        return File(
            **{
                "tenant_id": self.tenant_id,
                "purpose": PURPOSE,
                "status": FileStatus.READY,
                "storage_key": "photo",
                **fields,
            }
        )

    def read(self, content: bytes = b"", *, file: File | None = None, **options) -> str:
        self.open_object.side_effect = lambda *, storage_key: io.BytesIO(content)
        return images.thumbnail_data_uri(
            file or self.file(), purpose=PURPOSE, tenant_id=self.tenant_id, max_px=100, **options
        )

    def decoded(self, uri: str) -> Image.Image:
        return Image.open(io.BytesIO(base64.b64decode(uri.partition(",")[2])))

    def test_a_large_photo_is_scaled_down_and_keeps_its_shape(self) -> None:
        uri = self.read(image_bytes((1500, 2000)))

        self.assertTrue(uri.startswith("data:image/jpeg;base64,"))
        self.assertEqual(self.decoded(uri).size, (75, 100))

    def test_a_small_photo_is_not_enlarged(self) -> None:
        self.assertEqual(self.decoded(self.read(image_bytes((30, 40)))).size, (30, 40))

    def test_a_photo_stored_sideways_is_turned_upright(self) -> None:
        exif = Image.Exif()
        exif[EXIF_ORIENTATION] = 6

        self.assertEqual(self.decoded(self.read(image_bytes((80, 60), exif=exif))).size, (60, 80))

    def test_a_see_through_photo_is_a_jpeg_on_white(self) -> None:
        uri = self.read(image_bytes(fmt="PNG", mode="RGBA", colour=(0, 0, 0, 0)))

        self.assertTrue(uri.startswith("data:image/jpeg;base64,"))
        self.assertEqual(self.decoded(uri).getpixel((0, 0)), (255, 255, 255))

    def test_a_logo_can_keep_its_transparency(self) -> None:
        uri = self.read(
            image_bytes(fmt="PNG", mode="RGBA", colour=(0, 0, 0, 0)), keep_transparency=True
        )

        self.assertTrue(uri.startswith("data:image/png;base64,"))
        self.assertEqual(self.decoded(uri).convert("RGBA").getpixel((0, 0))[3], 0)

    def test_a_file_that_may_not_be_used_is_never_opened(self) -> None:
        files = {
            "another school's": self.file(tenant_id=uuid.uuid4()),
            "another purpose": self.file(purpose="student.document"),
            "not confirmed": self.file(status=FileStatus.PENDING),
            "deleted": self.file(deleted_at=datetime.datetime.now(datetime.UTC)),
        }
        for name, file in files.items():
            with self.subTest(file=name):
                self.assertEqual(self.read(image_bytes(), file=file), "")
        self.open_object.assert_not_called()

    def test_content_that_cannot_be_read_is_blank_and_logged(self) -> None:
        whole = image_bytes((800, 800))
        contents = {
            "empty": b"",
            "not an image": b"%PDF-1.7",
            "cut short": whole[: len(whole) // 2],
            "a type we do not accept": image_bytes(fmt="GIF"),
        }
        for name, content in contents.items():
            with self.subTest(content=name), self.assertLogs(LOGGER, "ERROR"):
                self.assertEqual(self.read(content), "")

    def test_a_png_or_webp_over_its_pixel_limit_is_blank_and_a_jpeg_is_not(self) -> None:
        with mock.patch.object(images, "MAX_FULL_DECODE_PIXELS", 60 * 80 - 1):
            for fmt in ("PNG", "WEBP"):
                with self.subTest(fmt=fmt), self.assertLogs(LOGGER, "ERROR"):
                    self.assertEqual(self.read(image_bytes((60, 80), fmt=fmt)), "")
            self.assertNotEqual(self.read(image_bytes((60, 80))), "")

    def test_a_jpeg_over_its_pixel_limit_is_blank(self) -> None:
        with (
            mock.patch.object(images, "MAX_JPEG_PIXELS", 60 * 80 - 1),
            self.assertLogs(LOGGER, "ERROR"),
        ):
            self.assertEqual(self.read(image_bytes((60, 80))), "")

    def test_an_object_missing_from_storage_is_blank(self) -> None:
        self.open_object.side_effect = FileNotFoundError

        with self.assertLogs(LOGGER, "ERROR"):
            uri = images.thumbnail_data_uri(
                self.file(), purpose=PURPOSE, tenant_id=self.tenant_id, max_px=100
            )
        self.assertEqual(uri, "")
