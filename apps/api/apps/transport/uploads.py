"""Client-uploadable file purposes owned by transport (core/files/purposes.py)."""

from core.files.purposes import MEGABYTE, registry

VEHICLE_DOCUMENT = registry.register(
    "transport.vehicle-document",
    "A vehicle's registration or insurance document (transport.md §6).",
    mime_types={"image/jpeg", "image/png", "application/pdf"},
    max_size_bytes=10 * MEGABYTE,
    # Signed only by the vehicle's own download routes, never by `/files`.
    module_gated=True,
)
