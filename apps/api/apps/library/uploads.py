"""Client-uploadable file purposes owned by this module (core/files/purposes.py)."""

from core.files.purposes import MEGABYTE, registry

BOOK_COVER = registry.register(
    "library.book-cover",
    "Book cover image, shown in the library catalogue.",
    mime_types={"image/jpeg", "image/png", "image/webp"},
    max_size_bytes=5 * MEGABYTE,
    # `/files/{id}` cannot check the library flag or key; `BookTitleSerializer.cover_url` serves it.
    module_gated=True,
)
