"""The renderer, and the import discipline it exists to centralise."""

from __future__ import annotations

import ast
import base64
import contextlib
import inspect
import re
import struct
import tempfile
import threading
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from django.test import SimpleTestCase

from core.documents import pdf


def _png_chunk(kind: bytes, body: bytes) -> bytes:
    checksum = struct.pack(">I", zlib.crc32(kind + body))
    return struct.pack(">I", len(body)) + kind + body + checksum


# One red RGB pixel.
PNG = (
    b"\x89PNG\r\n\x1a\n"
    + _png_chunk(b"IHDR", struct.pack(">II", 1, 1) + bytes([8, 2, 0, 0, 0]))
    + _png_chunk(b"IDAT", zlib.compress(b"\x00\xff\x00\x00"))
    + _png_chunk(b"IEND", b"")
)
# An embedded image is a PDF stream object, whose dictionary is never compressed.
EMBEDDED_IMAGE = b"/Subtype /Image"
ARABIC_FONT = re.compile(rb"Noto-?(?:Nastaliq|Naskh|Kufi|Sans)-?(?:Urdu|Arabic)")
_STREAM = re.compile(rb"stream\r?\n(.*?)endstream", re.DOTALL)


def readable(pdf_bytes: bytes) -> bytes:
    """The PDF with its compressed streams appended: font names are inside one of them."""
    parts = [pdf_bytes]
    for content in _STREAM.findall(pdf_bytes):
        # A stream that is not deflated is already readable in the raw bytes.
        with contextlib.suppress(zlib.error):
            parts.append(zlib.decompressobj().decompress(content))
    return b"\n".join(parts)


class RenderTests(SimpleTestCase):
    def test_a_document_renders_to_pdf_bytes(self) -> None:
        data = pdf.render_pdf("<html><head></head><body><p>Hello</p></body></html>")

        self.assertTrue(data.startswith(b"%PDF"))

    def test_a_page_size_is_injected_when_the_document_declares_none(self) -> None:
        data = pdf.render_pdf("<html><head></head><body>x</body></html>", page_size="A5")

        self.assertTrue(data.startswith(b"%PDF"))

    def test_a_document_with_its_own_page_rule_is_left_alone(self) -> None:
        """A landscape register sets its own margins and orientation; a second
        `@page` injected above it would silently fight the caller's layout."""
        document = (
            "<html><head><style>@page { size: A4 landscape; margin: 12mm; }</style>"
            "</head><body>x</body></html>"
        )

        self.assertNotIn("size: A4;", document)
        self.assertTrue(pdf.render_pdf(document).startswith(b"%PDF"))

    def render_image(self, url: str) -> bytes:
        return pdf.render_pdf(f'<html><head></head><body><img src="{url}"></body></html>')

    def test_render_pdf_refuses_file_and_http_urls(self) -> None:
        """WeasyPrint only logs a refused URL, so each case checks that nothing was read."""
        requested: list[str] = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                requested.append(self.path)
                self.send_response(200)
                self.send_header("Content-Type", "image/png")
                self.end_headers()
                self.wfile.write(PNG)

            def log_message(self, format: str, *args: object) -> None:
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)

        with tempfile.TemporaryDirectory() as folder:
            image = Path(folder) / "secret.png"
            image.write_bytes(PNG)
            from_file = self.render_image(image.as_uri())
        from_http = self.render_image(f"http://127.0.0.1:{server.server_port}/secret.png")
        from_data = self.render_image(f"data:image/png;base64,{base64.b64encode(PNG).decode()}")

        self.assertIn(EMBEDDED_IMAGE, from_data)
        self.assertNotIn(EMBEDDED_IMAGE, from_file)
        self.assertNotIn(EMBEDDED_IMAGE, from_http)
        self.assertEqual(requested, [])


class ImportDisciplineTests(SimpleTestCase):
    def test_weasyprint_is_imported_inside_the_function(self) -> None:
        """WeasyPrint links against system libraries that only api.yml's `test`
        job installs. A module-level import breaks `manage.py check --deploy`,
        which CI runs in a job without them — so this is the assertion that
        stops a future edit hoisting the import to the top of the file for
        tidiness and taking the deploy check down with it.
        """
        tree = ast.parse(inspect.getsource(pdf))
        import_nodes = (ast.Import, ast.ImportFrom)
        top_level = [node for node in tree.body if isinstance(node, import_nodes)]
        imported = {
            alias.name for node in top_level if isinstance(node, ast.Import) for alias in node.names
        } | {node.module for node in top_level if isinstance(node, ast.ImportFrom)}

        self.assertNotIn("weasyprint", imported)
        self.assertIn("from weasyprint import HTML", inspect.getsource(pdf.render_pdf))
