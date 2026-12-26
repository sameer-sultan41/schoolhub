import { CERTIFICATE_PURPOSE_FIELD } from "@/services/modules/certificate-documents/certificate-documents-constant";
import {
  toTypedValuesBody,
  type CertificateTypedMergeField,
} from "@/services/modules/certificate-documents/certificate-documents-helper";
import type {
  MyCertificate,
  MyCertificateOption,
  MyCertificateRequestInput,
  MyCertificateState,
} from "./my-certificates-type";
import type { MyCertificateRequestValues } from "./my-certificates.schema";

/** Pure helpers for a family's certificates. */

export function certificateState({
  status,
  is_revoked: isRevoked,
}: Pick<MyCertificate, "status" | "is_revoked">): MyCertificateState {
  return isRevoked ? "revoked" : status;
}

/** Issued, but its PDF is not stored yet. */
export function isBeingPrepared(
  certificate: Pick<MyCertificate, "status" | "is_revoked" | "can_download">,
): boolean {
  return certificateState(certificate) === "issued" && !certificate.can_download;
}

/** The option's fields, and its purpose when required, as the merge fields the typed-value helpers
 * read. */
export function requestedFields(
  option: Pick<MyCertificateOption, "fields_to_fill" | "purpose_required"> | undefined,
): CertificateTypedMergeField[] {
  if (!option) return [];
  return option.purpose_required
    ? [...option.fields_to_fill, { key: CERTIFICATE_PURPOSE_FIELD, label: "", required: true }]
    : option.fields_to_fill;
}

export function toRequestBody(
  studentId: string,
  values: MyCertificateRequestValues,
): MyCertificateRequestInput {
  return {
    student_id: studentId,
    template_id: values.template_id,
    ...toTypedValuesBody(values),
  };
}
