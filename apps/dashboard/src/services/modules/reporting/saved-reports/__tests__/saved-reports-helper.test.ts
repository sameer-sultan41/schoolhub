import {
  buildSavedReportFields,
  buildSavedReportUpdate,
  recordToSavedReportFormValues,
} from "../saved-reports-helper";
import { PRINCIPAL_ROLE_ID, savedReport } from "./saved-reports-fixtures";

const shared = savedReport({
  visibility: "role",
  shared_role_id: PRINCIPAL_ROLE_ID,
  shared_role_name: "Principal",
});

describe("saved-reports-helper", () => {
  it("leaves out a role picked before the sharing changed", () => {
    expect(
      buildSavedReportFields({
        name: " Fees ",
        visibility: "tenant",
        shared_role_id: PRINCIPAL_ROLE_ID,
      }),
    ).toEqual({ name: "Fees", visibility: "tenant", shared_role_id: null });
  });

  it("sends only what an edit changed", () => {
    const values = recordToSavedReportFormValues(shared);

    expect(buildSavedReportUpdate(values, shared)).toEqual({});
    expect(buildSavedReportUpdate({ ...values, name: "Fees" }, shared)).toEqual({ name: "Fees" });
    expect(buildSavedReportUpdate({ ...values, visibility: "private" }, shared)).toEqual({
      visibility: "private",
      shared_role_id: null,
    });
  });
});
