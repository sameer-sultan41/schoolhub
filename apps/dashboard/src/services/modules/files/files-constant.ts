/** The upload purposes a guardian or student may use (`portal_uploadable` on the server). */
export const LEAVE_ATTACHMENT_PURPOSE = "attendance.leave-attachment";
export const THREAD_ATTACHMENT_PURPOSE = "communication.thread-attachment";

/** What both portal purposes accept (the server's registry is the authority). */
export const PORTAL_ATTACHMENT_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export const PORTAL_ATTACHMENT_MAX_MB = 10;
/** Files one message may carry from the portal: a UI cap, the server sets none. */
export const THREAD_ATTACHMENT_MAX_FILES = 5;

/** Website media (`apps/website_cms/uploads.py`): images on pages, news, events, the gallery and
 * SEO. Module-gated, so `GET /files` never lists them. */
export const WEBSITE_MEDIA_PURPOSE = "website.media";
export const WEBSITE_MEDIA_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;

/** A signatory's scanned signature on a certificate template. */
export const CERTIFICATE_SIGNATURE_PURPOSE = "certificates.signature";

/** A vehicle's registration or insurance document (`apps/transport/uploads.py`); module-gated. */
export const VEHICLE_DOCUMENT_PURPOSE = "transport.vehicle-document";

/** Staff upload of an applicant's document (`core/files/purposes.py`); module-gated. */
export const ADMISSIONS_DOCUMENT_PURPOSE = "admissions.application-document";

/** A catalogue title's cover (`apps/library/uploads.py`); module-gated. */
export const BOOK_COVER_PURPOSE = "library.book-cover";
export const BOOK_COVER_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** An asset's one photo (`apps/inventory_assets/uploads.py`); module-gated, so it is shown through
 * `GET /assets/{id}/photo`. */
export const ASSET_PHOTO_PURPOSE = "inventory.asset-photo";
export const ASSET_PHOTO_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** A supplier's bill (`apps/inventory_assets/uploads.py`); module-gated, so it is opened through
 * `GET /purchase-invoices/{id}/file`. */
export const PURCHASE_INVOICE_PURPOSE = "inventory.invoice";
