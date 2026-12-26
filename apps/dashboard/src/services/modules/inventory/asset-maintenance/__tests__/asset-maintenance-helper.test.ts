import { maintenanceRecord } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { MAINTENANCE_STATUSES, MAINTENANCE_URL_FILTERS } from "../asset-maintenance-constant";
import {
  buildCompleteInput,
  buildMaintenanceInput,
  buildMaintenanceUpdateInput,
  defaultMaintenanceFormValues,
  hasCost,
  isMaintenanceActionAllowed,
  isWithFinance,
  recordToCompleteFormValues,
  recordToMaintenanceFormValues,
  type MaintenanceAction,
} from "../asset-maintenance-helper";
import {
  COMPLETE_FORM_MESSAGE_KEYS,
  createCompleteFormSchema,
  createMaintenanceFormSchema,
  MAINTENANCE_FORM_MESSAGE_KEYS,
} from "../asset-maintenance.schema";

const TODAY = "2026-12-20";

/** Each issue as its field and message. */
function issuesOf(result: { error?: { issues: { path: PropertyKey[]; message: string }[] } }) {
  return result.error?.issues.map((issue) => [issue.path.join("."), issue.message]) ?? [];
}

describe("what a record allows", () => {
  it.each<[MaintenanceAction, string[]]>([
    ["edit", ["scheduled", "in_progress", "completed"]],
    ["start", ["scheduled"]],
    ["complete", ["in_progress"]],
    ["cancel", ["scheduled", "in_progress"]],
    ["postExpense", ["completed"]],
  ])("offers %s from %j only", (action, expected) => {
    const allowed = MAINTENANCE_STATUSES.filter((status) =>
      isMaintenanceActionAllowed(action, maintenanceRecord({ status })),
    );
    expect(allowed).toEqual(expected);
  });

  it.each(["draft", "submitted", "approved", "paid"] as const)(
    "keeps a cost whose expense is %s with finance",
    (expense_status) => {
      const record = maintenanceRecord({ expense_id: "expense", expense_status });
      expect(isWithFinance(record)).toBe(true);
      expect(isMaintenanceActionAllowed("postExpense", record)).toBe(false);
    },
  );

  it.each(["rejected", "reversed"] as const)("sends a cost again once it is %s", (status) => {
    const record = maintenanceRecord({ expense_id: "expense", expense_status: status });
    expect(isWithFinance(record)).toBe(false);
    expect(isMaintenanceActionAllowed("postExpense", record)).toBe(true);
  });

  it("has nothing to send without a cost above zero", () => {
    expect([null, undefined, "", "0", "0.00"].map(hasCost)).not.toContain(true);
    expect(hasCost("0.01")).toBe(true);
    expect(isMaintenanceActionAllowed("postExpense", maintenanceRecord({ cost: "0.00" }))).toBe(
      false,
    );
  });
});

describe("the maintenance form", () => {
  const values = defaultMaintenanceFormValues("asset-1");

  it("sends none for a blank date, reference and amount, and no performed date", () => {
    expect(buildMaintenanceInput(values)).toEqual({
      asset_id: "asset-1",
      maintenance_type: "service",
      description: "",
      scheduled_on: null,
      next_due_on: null,
      supplier_id: null,
      cost: null,
      tax_amount: null,
      expense_category_id: null,
      payment_method: null,
    });
  });

  it("patches only what differs from the values the form started from", () => {
    const initial = recordToMaintenanceFormValues(maintenanceRecord({ payment_method: "cash" }));
    expect(initial.payment_method).toBe("cash");
    expect(
      buildMaintenanceUpdateInput(
        { ...initial, performed_on: "2026-12-04", cost: "", asset_id: "other" },
        initial,
      ),
    ).toEqual({ performed_on: "2026-12-04", cost: null });
    expect(buildMaintenanceUpdateInput(initial, initial)).toEqual({});
  });

  it("asks for an asset and refuses a bad date and amount", () => {
    const schema = createMaintenanceFormSchema(MAINTENANCE_FORM_MESSAGE_KEYS, {
      isCompleted: false,
      today: TODAY,
    });
    expect(schema.safeParse(values).success).toBe(true);
    expect(
      issuesOf(
        schema.safeParse({
          ...values,
          asset_id: "",
          scheduled_on: "2026-02-31",
          next_due_on: "soon",
          cost: "-1",
          tax_amount: "1.234",
        }),
      ).sort(),
    ).toEqual([
      ["asset_id", "assetRequired"],
      ["cost", "amountInvalid"],
      ["next_due_on", "dateInvalid"],
      ["scheduled_on", "dateInvalid"],
      ["tax_amount", "amountInvalid"],
    ]);
  });

  it("keeps completed work's date, not in the future", () => {
    const schema = createMaintenanceFormSchema(MAINTENANCE_FORM_MESSAGE_KEYS, {
      isCompleted: true,
      today: TODAY,
    });
    const parse = (performed_on: string) => issuesOf(schema.safeParse({ ...values, performed_on }));
    expect(parse(TODAY)).toEqual([]);
    expect(parse("2026-12-21")).toEqual([["performed_on", "future"]]);
    expect(parse("")).toContainEqual(["performed_on", "dateInvalid"]);
  });
});

describe("the complete form", () => {
  const record = maintenanceRecord({ status: "in_progress", performed_on: null, cost: null });
  const start = recordToCompleteFormValues(record, TODAY);
  const schema = (needsCategory: boolean, today: string | undefined = TODAY) =>
    createCompleteFormSchema(COMPLETE_FORM_MESSAGE_KEYS, { today, needsCategory });

  it("needs a category only for a cost above zero that nothing else names one for", () => {
    const parse = (needs: boolean, cost: string, category = "") =>
      issuesOf(schema(needs).safeParse({ ...start, cost, expense_category_id: category }));
    expect(parse(true, "10")).toEqual([["expense_category_id", "categoryRequired"]]);
    expect(parse(true, "10", "category")).toEqual([]);
    expect(parse(true, "")).toEqual([]);
    expect(parse(true, "0.00")).toEqual([]);
    expect(parse(false, "10")).toEqual([]);
  });

  it("takes a next due date after the day the work was done, and no future day", () => {
    const parse = (dates: object, today?: string) =>
      issuesOf(schema(false, today).safeParse({ ...start, ...dates }));
    expect(parse({ next_due_on: TODAY })).toEqual([["next_due_on", "nextDueTooEarly"]]);
    expect(parse({ next_due_on: "2026-12-21" })).toEqual([]);
    expect(parse({ performed_on: "2026-12-21" })).toEqual([["performed_on", "future"]]);
  });

  it("leaves a future day to the server until the school's date is known", () => {
    const unknown = createCompleteFormSchema(COMPLETE_FORM_MESSAGE_KEYS, {
      today: undefined,
      needsCategory: false,
    });
    expect(unknown.safeParse({ ...start, performed_on: "2030-01-01" }).success).toBe(true);
  });

  it("sends the date and only what was changed, so the record keeps the rest", () => {
    expect(buildCompleteInput(start, start)).toEqual({ performed_on: TODAY });
    expect(
      buildCompleteInput(
        { ...start, cost: " 4500 ", payment_method: "cash", expense_category_id: "category" },
        start,
      ),
    ).toEqual({
      performed_on: TODAY,
      cost: "4500",
      payment_method: "cash",
      expense_category_id: "category",
    });
  });
});

it("the URL takes only the filters' own values", () => {
  const { status, type, asset, due_before } = MAINTENANCE_URL_FILTERS;
  expect(status.isValid("in_progress")).toBe(true);
  expect(status.isValid("broken")).toBe(false);
  expect(type.isValid("all")).toBe(true);
  expect(asset.isValid("1")).toBe(false);
  expect(due_before.isValid("2026-12-31")).toBe(true);
  expect(due_before.isValid("tomorrow")).toBe(false);
});
