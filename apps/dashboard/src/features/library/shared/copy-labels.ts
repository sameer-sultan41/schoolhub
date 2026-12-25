import type { BookCopyCondition, BookCopyStatus } from "@/services";

/** Each copy enum's message key in the `library` namespace, and a status's badge variant.
 * Exhaustive records: a value the generated enum gains fails to compile here until labelled. */
export const COPY_CONDITION_LABEL_KEY: Readonly<Record<BookCopyCondition, string>> = {
  new: "condition.new",
  good: "condition.good",
  fair: "condition.fair",
  damaged: "condition.damaged",
};

export const COPY_STATUS_LABEL_KEY: Readonly<Record<BookCopyStatus, string>> = {
  available: "copyStatus.available",
  issued: "copyStatus.issued",
  reserved: "copyStatus.reserved",
  lost: "copyStatus.lost",
  damaged: "copyStatus.damaged",
  withdrawn: "copyStatus.withdrawn",
};

type CopyStatusVariant = "success" | "info" | "primary" | "destructive" | "warning" | "secondary";

export const COPY_STATUS_VARIANT: Readonly<Record<BookCopyStatus, CopyStatusVariant>> = {
  available: "success",
  issued: "info",
  reserved: "primary",
  lost: "destructive",
  damaged: "warning",
  withdrawn: "secondary",
};
