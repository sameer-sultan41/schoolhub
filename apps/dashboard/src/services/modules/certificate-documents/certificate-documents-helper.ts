import type { QueryParams } from "@schoolhub/api-client";

import { copyMappedFields, humanizeSnakeCase } from "@/lib/helpers";
import { CERTIFICATE_MANUAL_PREFIX } from "@/services/modules/certificates/certificates-constant";
import { isManualField } from "@/services/modules/certificates/certificates-helper";
import type {
  CertificateSubjectType,
  CertificateTemplateRow,
} from "@/services/modules/certificates/certificates-type";
import {
  CERTIFICATE_DOCUMENTS_QUERY_FIELDS,
  CERTIFICATE_PURPOSE_FIELD,
} from "./certificate-documents-constant";
import type {
  CertificateApprovalRow,
  CertificateApprovalStep,
  CertificateBulkFailure,
  CertificateBulkGenerateInput,
  CertificateBulkGenerateResult,
  CertificateBulkOutcome,
  CertificateBulkTarget,
  CertificateDocument,
  CertificateDocumentCreateInput,
  CertificateDocumentPageQuery,
  CertificateDocumentUpdateInput,
} from "./certificate-documents-type";
import type {
  CertificateBulkFormValues,
  CertificateDocumentFormValues,
  CertificateTypedValues,
} from "./certificate-documents.schema";

/** The prepared documents' pure helpers: the list query, the typed fields, the request bodies. */

/** The part of a declared merge field that a form of typed values reads. */
export type CertificateTypedMergeField = Pick<
  NonNullable<CertificateTemplateRow["merge_fields"]>[number],
  "key" | "label" | "required"
>;
type MergeFields = readonly CertificateTypedMergeField[] | undefined;

/** The list's query string: only the filters given are sent (`false` is one). */
export function toDocumentQueryParams(query: CertificateDocumentPageQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    CERTIFICATE_DOCUMENTS_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

const manualName = (key: string) => key.slice(CERTIFICATE_MANUAL_PREFIX.length);

/** A field the office types; `name` is its input's path and the name the API gives its error. */
export interface CertificateTypedField {
  name: string;
  label: string;
  required: boolean;
}

/** The template's manual fields, in its own order. */
export function manualFields(mergeFields: MergeFields): CertificateTypedField[] {
  return (mergeFields ?? [])
    .filter((field) => isManualField(field.key))
    .map(({ key, label, required }) => ({ name: key, label, required }));
}

export function isPurposeRequired(mergeFields: MergeFields): boolean {
  return (mergeFields ?? []).some(
    (field) => field.key === CERTIFICATE_PURPOSE_FIELD && field.required,
  );
}

/** The required fields the office types that `values` leaves blank, by the name of their input. */
export function blankRequiredFields(
  mergeFields: MergeFields,
  { purpose, manual }: CertificateTypedValues,
): string[] {
  const blank = manualFields(mergeFields)
    .filter(({ name, required }) => required && !manual[manualName(name)]?.trim())
    .map(({ name }) => name);
  return isPurposeRequired(mergeFields) && !purpose.trim() ? [...blank, "purpose"] : blank;
}

/** What a merge field is called: the template's label, or its key in words. */
export function mergeFieldLabel(key: string, mergeFields: MergeFields): string {
  const label = (mergeFields ?? []).find((field) => field.key === key)?.label;
  return label || humanizeSnakeCase(key.slice(key.lastIndexOf(".") + 1));
}

/** Whether a blank field can be typed here, rather than corrected in the person's own record. */
export function isTypedField(key: string): boolean {
  return isManualField(key) || key === CERTIFICATE_PURPOSE_FIELD;
}

/** Each manual field's value from `values` (a document's `merge_data`), or blank. */
export function toManualValues(
  mergeFields: MergeFields,
  values: Readonly<Record<string, string>> = {},
): CertificateTypedValues["manual"] {
  return Object.fromEntries(
    manualFields(mergeFields).map(({ name }) => [manualName(name), values[name] ?? ""]),
  );
}

/** The typed values as both the create and the edit send them. */
export function toTypedValuesBody({
  purpose,
  manual,
}: CertificateTypedValues): Required<CertificateDocumentUpdateInput> {
  return {
    purpose: purpose.trim(),
    manual: Object.fromEntries(
      Object.entries(manual).map(([name, value]) => [
        `${CERTIFICATE_MANUAL_PREFIX}${name}`,
        value.trim(),
      ]),
    ),
  };
}

/** The marks react-hook-form keeps of what the user changed (`formState.dirtyFields`). */
export interface ChangedTypedValues {
  purpose?: boolean | undefined;
  manual?: Readonly<Record<string, boolean | undefined>> | undefined;
}

/** An edit's body: only what the user changed, so a value somebody else saved meanwhile stays. */
export function toDocumentUpdateBody(
  values: CertificateTypedValues,
  changed: ChangedTypedValues,
): CertificateDocumentUpdateInput {
  const manual = Object.entries(values.manual).filter(([name]) => changed.manual?.[name]);
  const body = toTypedValuesBody({ ...values, manual: Object.fromEntries(manual) });
  return {
    ...(changed.purpose ? { purpose: body.purpose } : {}),
    ...(manual.length > 0 ? { manual: body.manual } : {}),
  };
}

/** A new document's body; the person is named only for the kind of template that has one. */
export function toDocumentCreateBody(
  values: CertificateDocumentFormValues,
  subjectType: CertificateSubjectType | undefined,
): CertificateDocumentCreateInput {
  return {
    document_template_id: values.document_template_id,
    ...(subjectType === "student" ? { student_id: values.student_id || null } : {}),
    ...(subjectType === "staff" ? { staff_id: values.staff_id || null } : {}),
    ...toTypedValuesBody(values),
  };
}

function toBulkSelector(
  values: CertificateBulkFormValues,
): Pick<CertificateBulkGenerateInput, CertificateBulkTarget> {
  switch (values.target) {
    case "section_id":
      return { section_id: values.section_id };
    case "class_id":
      return { class_id: values.class_id };
    case "department_id":
      return { department_id: values.department_id };
    case "student_ids":
      return { student_ids: values.student_ids.map((person) => person.id) };
    case "staff_ids":
      return { staff_ids: values.staff_ids.map((person) => person.id) };
  }
}

/** A bulk preparation's body: the one group or list of people chosen. */
export function toBulkGenerateBody(
  values: CertificateBulkFormValues,
): CertificateBulkGenerateInput {
  return {
    document_template_id: values.document_template_id,
    ...toBulkSelector(values),
    ...toTypedValuesBody(values),
  };
}

/** What a submission did: approved at once, sent on, or sent on past steps nobody could take. */
export type CertificateSubmissionResult = "approved" | "sent" | "sentSkipping";

export function submissionResult({
  status,
  approvals,
}: Pick<CertificateDocument, "status"> & {
  approvals: readonly Pick<CertificateApprovalStep, "decision">[];
}): CertificateSubmissionResult {
  if (status === "approved") return "approved";
  return approvals.some((step) => step.decision === "skipped") ? "sentSkipping" : "sent";
}

/** The step a document showed as waiting, which a decision sends (ADR-0051). 0 when it showed none:
 * the server refuses that. */
export function waitingLevel(document: CertificateApprovalRow | CertificateDocument): number {
  if ("current_level" in document) return document.current_level ?? 0;
  const waiting = document.approvals.filter((step) => step.decision === "pending");
  return waiting.length === 0 ? 0 : Math.min(...waiting.map((step) => step.level));
}

/** What an approval did: the document waits for its next step, is approved, or is issued too. */
export type CertificateApprovalResult = "nextStep" | "approved" | "issued";

export function approvalResult({
  status,
}: Pick<CertificateDocument, "status">): CertificateApprovalResult {
  if (status === "pending_approval") return "nextStep";
  return status === "issued" ? "issued" : "approved";
}

/** Whether a bulk action did what it was asked for this document. */
export function isBulkItemDone({ outcome }: Pick<CertificateBulkOutcome, "outcome">): boolean {
  return outcome === "approved" || outcome === "pending_approval" || outcome === "issued";
}

function toBulkFailure(value: unknown): CertificateBulkFailure[] {
  if (typeof value !== "object" || value === null) return [];
  if (!("subject_id" in value) || typeof value.subject_id !== "string") return [];
  const message = "message" in value && typeof value.message === "string" ? value.message : "";
  return [{ subjectId: value.subject_id, message }];
}

/** A bulk preparation's job result. One that stopped part-way counts its drafts and no failures. */
export function toBulkGenerateResult(
  result: Record<string, unknown> | null,
): CertificateBulkGenerateResult {
  return {
    generated: typeof result?.generated === "number" ? result.generated : 0,
    failures: Array.isArray(result?.failures) ? result.failures.flatMap(toBulkFailure) : [],
  };
}
