"""A QR code as a `data:` image, the only kind of URL the PDF renderer loads."""

from __future__ import annotations

import io
from base64 import b64encode


def qr_data_uri(content: str) -> str:
    # Loaded here because only the worker that renders needs it.
    import qrcode

    # Medium error correction: a stamped or creased certificate should still scan.
    code = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M)
    code.add_data(content)
    code.make(fit=True)
    buffer = io.BytesIO()
    code.make_image(fill_color="black", back_color="white").save(buffer, format="PNG")
    return f"data:image/png;base64,{b64encode(buffer.getvalue()).decode('ascii')}"
