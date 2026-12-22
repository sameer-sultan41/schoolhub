"""Client-uploadable file purposes owned by the inventory module (core/files/purposes.py).

Module-gated: a photo opens only through `GET /assets/{id}/photo`, never the generic `/files`.
"""

from core.files.purposes import MEGABYTE, registry

ASSET_PHOTO = registry.register(
    "inventory.asset-photo",
    "A photo of an asset.",
    mime_types={"image/jpeg", "image/png", "image/webp"},
    max_size_bytes=10 * MEGABYTE,
    module_gated=True,
)
