import { changedFields } from "@/lib/helpers";
import type { SavedReportFormValues } from "./saved-reports.schema";
import type { SavedReportRecord, SavedReportUpdateInput } from "./saved-reports-type";

/** The saved reports' pure helpers: plain data in, plain data out. */

export function defaultSavedReportFormValues(name: string): SavedReportFormValues {
  return { name, visibility: "private", shared_role_id: "" };
}

export function recordToSavedReportFormValues(record: SavedReportRecord): SavedReportFormValues {
  return {
    name: record.name,
    visibility: record.visibility,
    shared_role_id: record.shared_role_id ?? "",
  };
}

/** The API refuses a role sent with any other sharing, so a role picked before is left out. */
export function buildSavedReportFields({
  name,
  visibility,
  shared_role_id,
}: SavedReportFormValues) {
  return {
    name: name.trim(),
    visibility,
    shared_role_id: visibility === "role" ? shared_role_id : null,
  };
}

/** An edit's body: only what differs from the report the form opened with. */
export function buildSavedReportUpdate(
  values: SavedReportFormValues,
  record: SavedReportRecord,
): SavedReportUpdateInput {
  return changedFields(
    buildSavedReportFields(values),
    buildSavedReportFields(recordToSavedReportFormValues(record)),
  );
}
