import { ApiError } from "@schoolhub/api-client";

import {
  buildIssueInput,
  buildStockRequestInput,
  isRequestActionAllowed,
  issueFormValues,
  mapRequestLineErrors,
  requestStatusFilter,
} from "../stock-requests-helper";
import { createIssueFormSchema, createStockRequestFormSchema } from "../stock-requests.schema";
import {
  CHALK_ID,
  MARKER_ID,
  partlyIssuedRequest,
  REQUEST_VERSION,
  REQUEST_CAMPUS_ID,
  requestRecord,
} from "./stock-requests-fixtures";

const LINE = { item_id: CHALK_ID, name: "Chalk", unit: "box", quantity: "2" };

describe("stock request rules", () => {
  it.each([
    ["submitted", { decide: true, issue: false, cancel: true }],
    ["approved", { decide: false, issue: true, cancel: true }],
    ["partially_issued", { decide: false, issue: true, cancel: false }],
    ["issued", { decide: false, issue: false, cancel: false }],
    ["rejected", { decide: false, issue: false, cancel: false }],
    ["canceled", { decide: false, issue: false, cancel: false }],
  ] as const)("a %s request takes only its own actions", (status, allowed) => {
    expect({
      decide: isRequestActionAllowed({ status }, "decide"),
      issue: isRequestActionAllowed({ status }, "issue"),
      cancel: isRequestActionAllowed({ status }, "cancel"),
    }).toEqual(allowed);
  });

  it("a school without approval issues a submitted request, and no closed one", () => {
    const options = { needsApproval: false };
    expect(isRequestActionAllowed({ status: "submitted" }, "issue", options)).toBe(true);
    expect(isRequestActionAllowed({ status: "rejected" }, "issue", options)).toBe(false);
  });

  it("reads the status filter", () => {
    expect(requestStatusFilter("all")).toBeUndefined();
    expect(requestStatusFilter("issued")).toBe("issued");
  });
});

describe("the request form", () => {
  it("sends each line's id and quantity, never its name", () => {
    expect(
      buildStockRequestInput({
        campus_id: REQUEST_CAMPUS_ID,
        needed_by: "",
        purpose: " Term start ",
        items: [{ ...LINE, quantity: " 2.5 " }],
      }),
    ).toEqual({
      campus_id: REQUEST_CAMPUS_ID,
      needed_by: null,
      purpose: "Term start",
      items: [{ item_id: CHALK_ID, quantity: "2.5" }],
    });
  });

  it("refuses no lines, more than 100, and a zero quantity", () => {
    const schema = createStockRequestFormSchema({
      required: "required",
      dateInvalid: "dateInvalid",
      tooLong: "tooLong",
      quantityInvalid: "quantityInvalid",
      itemsRequired: "itemsRequired",
      tooManyItems: "tooManyItems",
    });
    const messages = (items: (typeof LINE)[]) =>
      schema
        .safeParse({ campus_id: REQUEST_CAMPUS_ID, needed_by: "", purpose: "", items })
        .error?.issues.map((issue) => issue.message);

    expect(messages([])).toEqual(["itemsRequired"]);
    expect(messages(Array.from({ length: 101 }, () => LINE))).toEqual(["tooManyItems"]);
    expect(messages([{ ...LINE, quantity: "0" }])).toEqual(["quantityInvalid"]);
    expect(messages(Array.from({ length: 100 }, () => LINE))).toBeUndefined();
  });
});

describe("the issue form", () => {
  it("starts from what is still owed and leaves out a finished line", () => {
    expect(issueFormValues(partlyIssuedRequest()).items).toEqual([
      { item_id: MARKER_ID, name: "Marker", unit: "piece", owed: "3.25", quantity: "3.25" },
    ]);
  });

  it("sends only the lines handed over now", () => {
    const values = issueFormValues(requestRecord());
    const [chalk, marker] = values.items;
    if (!chalk || !marker) throw new Error("the fixture has two lines");

    expect(buildIssueInput({ ...values, items: [{ ...chalk, quantity: "" }, marker] })).toEqual({
      updated_at: REQUEST_VERSION,
      items: [{ item_id: MARKER_ID, quantity: "4.5" }],
    });
  });

  it("refuses more than is owed, and nothing at all", () => {
    const schema = createIssueFormSchema({
      quantityInvalid: "quantityInvalid",
      overOwed: ({ owed, unit }) => `only ${owed} ${unit}`,
      nothingToIssue: "nothingToIssue",
    });
    const issues = (quantity: string) =>
      schema
        .safeParse({ updated_at: REQUEST_VERSION, items: [{ ...LINE, owed: "3.25", quantity }] })
        .error?.issues.map((issue) => issue.message);

    expect(issues("3.26")).toEqual([`only 3.25 ${LINE.unit}`]);
    expect(issues("3.25")).toBeUndefined();
    expect(issues("0")).toEqual(["nothingToIssue"]);
    expect(issues("-1")).toContain("quantityInvalid");
  });

  it("puts a refused line's message on the form line of the same item", () => {
    const error = new ApiError({
      code: "domain_rule_violation",
      message: "refused",
      status: 422,
      url: "/stock-requests",
      details: [
        { field: "items.0.quantity", issue: "Only 1 left." },
        { field: "status", issue: "Closed." },
      ],
    });

    const mapped = mapRequestLineErrors(
      error,
      [{ item_id: MARKER_ID }],
      [{ item_id: CHALK_ID }, { item_id: MARKER_ID }],
    );

    expect((mapped as ApiError).fieldErrors()).toEqual({
      "items.1.quantity": "Only 1 left.",
      status: "Closed.",
    });
  });
});
