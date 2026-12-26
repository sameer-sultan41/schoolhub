import type { PermissionKey } from "@schoolhub/types";

/** The template screens' keys, as `templates/viewset.py` declares them. */
export const TEMPLATE_CREATE: PermissionKey = "certificates.template.create";
/** Editing a draft, activating it, and starting a new version. */
export const TEMPLATE_UPDATE: PermissionKey = "certificates.template.update";
/** Deactivating a version: a school admin's only, so not every editor holds it. */
export const TEMPLATE_DELETE: PermissionKey = "certificates.template.delete";
