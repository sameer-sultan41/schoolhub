import type { ApiSchemas } from "@schoolhub/api-client";

/** The types of a family's own certificates (`/my-certificates`). */

/** A certificate the viewer asked for, or one the school issued to their student. */
export type MyCertificate = ApiSchemas["MyCertificate"];
/** A certificate the school lets a family ask for, with the fields they fill in. */
export type MyCertificateOption = ApiSchemas["MyCertificateOption"];
export type MyCertificateRequestInput = ApiSchemas["MyCertificateCreate"];

/** What a family is told about a certificate: its status, or that it was revoked since. */
export type MyCertificateState = MyCertificate["status"] | "revoked";
