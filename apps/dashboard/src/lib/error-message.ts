import { ApiError } from "@schoolhub/api-client";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";

/** The two members of a next-intl `useTranslations("errors")` translator this needs. */
export interface ErrorCodeTranslator {
  (key: string): string;
  has: (key: string) => boolean;
}

/**
 * The message to show for a failed request — the API's own error, never an invented one
 * (AGENTS.md Hard Rule 4), in this precedence: the envelope's field detail for `field`,
 * when one is named and present; then the error code's own `errors.*` translation; then
 * the API's raw message. `fallback` is only for an error that isn't an `ApiError` at all.
 */
export function resolveErrorMessage(
  error: unknown,
  tErrors: ErrorCodeTranslator,
  fallback: string,
  field?: string,
): string {
  if (!(error instanceof ApiError)) return fallback;
  const fieldIssue = field === undefined ? undefined : error.fieldErrors()[field];
  return fieldIssue ?? (tErrors.has(error.code) ? tErrors(error.code) : error.message);
}

/** The field key the API gives an error that belongs to no single input. */
export const NON_FIELD = "non_field";

/**
 * Re-keys an `ApiError`'s field details through `rename` (return `undefined` to keep a field), so a
 * server field the form has no input of that name for lands under the input that does. Anything
 * that isn't an `ApiError`, or has nothing renamed, comes back as it was.
 */
export function rekeyFieldErrors(
  error: unknown,
  rename: (field: string) => string | undefined,
): unknown {
  if (!(error instanceof ApiError)) return error;
  const details = error.details.map((detail) => {
    const field = detail.field === undefined ? undefined : rename(detail.field);
    return field === undefined ? detail : { ...detail, field };
  });
  if (details.every((detail, index) => detail === error.details[index])) return error;
  return new ApiError({
    code: error.code,
    message: error.message,
    status: error.status,
    url: error.url,
    details,
    requestId: error.requestId,
    meta: error.meta,
    retryAfter: error.retryAfter,
  });
}

/**
 * Re-keys every field detail outside `knownFields` as `non_field`, so a dialog-level message
 * (`resolveErrorMessage(..., "non_field")`, or `applyServerFieldErrors`' fallback) shows the
 * server's own reason for a field the dialog has no input for, instead of the code's generic
 * text. With no `knownFields`, every field detail folds: for a confirm dialog with no inputs.
 * `ApiError.fieldErrors()` keeps one message per key, so the `non_field` details and the
 * re-keyed ones become one detail, at the first one's place, joining their distinct reasons.
 * Anything that isn't an `ApiError`, or has nothing to fold, comes back as it was.
 */
export function foldUnknownFieldErrors(
  error: unknown,
  knownFields: readonly string[] = [],
): unknown {
  if (!(error instanceof ApiError)) return error;
  const isUnknown = (field: string | undefined) =>
    field !== undefined && field !== NON_FIELD && !knownFields.includes(field);
  const isFolded = (field: string | undefined) => field === NON_FIELD || isUnknown(field);
  const folded = error.details.filter((detail) => isFolded(detail.field));
  if (folded.length < 2 && !folded.some((detail) => isUnknown(detail.field))) return error;

  const issues = [
    ...folded.filter((detail) => detail.field === NON_FIELD),
    ...folded.filter((detail) => isUnknown(detail.field)),
  ].map((detail) => detail.issue);
  const issue = [...new Set(issues)].join(" ");
  return new ApiError({
    code: error.code,
    message: error.message,
    status: error.status,
    url: error.url,
    details: error.details
      .filter((detail) => !isFolded(detail.field) || detail === folded[0])
      .map((detail) => (isFolded(detail.field) ? { ...detail, field: NON_FIELD, issue } : detail)),
    requestId: error.requestId,
    meta: error.meta,
    retryAfter: error.retryAfter,
  });
}

/**
 * Maps a failed mutation's server field errors onto a react-hook-form instance, falling
 * back to a dialog-level message when nothing matches a known field — the one mapping
 * loop every form dialog in this module needs, instead of each redeclaring it.
 */
export function applyServerFieldErrors<TValues extends FieldValues>({
  error,
  form,
  knownFields,
  tErrors,
  fallback,
  setFormError,
}: {
  error: unknown;
  form: Pick<UseFormReturn<TValues>, "setError" | "clearErrors">;
  knownFields: readonly string[];
  tErrors: ErrorCodeTranslator;
  fallback: string;
  setFormError: (message: string | null) => void;
}): void {
  setFormError(null);
  form.clearErrors();
  if (!(error instanceof ApiError)) {
    setFormError(fallback);
    return;
  }
  const fieldErrors = error.fieldErrors();
  let matchedAField = false;
  for (const [field, issue] of Object.entries(fieldErrors)) {
    if (field !== NON_FIELD && knownFields.includes(field)) {
      form.setError(field as Path<TValues>, { type: "server", message: issue });
      matchedAField = true;
    }
  }
  if (matchedAField) {
    // A refusal can name a field and carry a reason that belongs to none: show both.
    if (fieldErrors[NON_FIELD] !== undefined) setFormError(fieldErrors[NON_FIELD]);
  } else {
    setFormError(resolveErrorMessage(error, tErrors, fallback, NON_FIELD));
  }
}

const LINE_FIELD = /^lines\[(\d+)\]\.(\w+)$/;

/**
 * Re-keys the server's per-line errors (`lines[1].amount`) as a field array's own path
 * (`lines.1.amount`), to show under that line's input. An error on a line that names none of
 * `inputs` goes under `anchor`, or stays as it was without one.
 */
export function rekeyLineErrors(
  error: unknown,
  inputs: readonly string[],
  anchor?: string,
): unknown {
  return rekeyFieldErrors(error, (field) => {
    const [, index, name] = LINE_FIELD.exec(field) ?? [];
    const input = inputs.find((known) => known === name) ?? anchor;
    return index === undefined || input === undefined ? undefined : `lines.${index}.${input}`;
  });
}
