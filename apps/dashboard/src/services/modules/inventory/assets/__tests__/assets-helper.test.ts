import {
  isAssetGone,
  buildAssetInput,
  buildAssetUpdateInput,
  buildHandoverInput,
  defaultAssetFormValues,
  defaultAssignFormValues,
  isActionAllowed,
  needsDetails,
} from "../assets-helper";
import { ASSET_STATUSES } from "../assets-constant";
import {
  ASSET_FORM_MESSAGE_KEYS,
  ASSIGN_FORM_MESSAGE_KEYS,
  createAssetFormSchema,
  createAssignFormSchema,
} from "../assets.schema";

const VALUES = { ...defaultAssetFormValues(), name: "Laptop", campus_id: "campus" };
const HANDOVER = { ...defaultAssignFormValues("2026-12-10"), staff_id: "staff", room_id: "room" };

describe("the asset form", () => {
  it("sends none for a blank reference, date and cost", () => {
    expect(buildAssetInput(VALUES)).toEqual({
      asset_tag: "",
      name: "Laptop",
      asset_category_id: null,
      serial_no: "",
      campus_id: "campus",
      supplier_id: null,
      purchase_date: null,
      purchase_cost: null,
      warranty_expiry: null,
      condition: "good",
      photo_file_id: null,
    });
  });

  it("patches only what differs from the values the form started from", () => {
    const next = { ...VALUES, serial_no: "SN-1", purchase_cost: "1200.50" };
    expect(buildAssetUpdateInput(next, VALUES)).toEqual({
      serial_no: "SN-1",
      purchase_cost: "1200.50",
    });
    expect(buildAssetUpdateInput(VALUES, VALUES)).toEqual({});
  });

  it("takes a blank tag for a new asset only", () => {
    const parse = (isNew: boolean) =>
      createAssetFormSchema(ASSET_FORM_MESSAGE_KEYS, { isNew }).safeParse(VALUES);
    expect(parse(true).success).toBe(true);
    expect(parse(false).error?.issues.map((issue) => issue.path)).toEqual([["asset_tag"]]);
  });

  it("refuses a cost that is no amount and a date that is no date", () => {
    const result = createAssetFormSchema(ASSET_FORM_MESSAGE_KEYS, { isNew: true }).safeParse({
      ...VALUES,
      purchase_cost: "12.345",
      purchase_date: "2026-02-31",
    });
    expect(result.error?.issues.map((issue) => issue.message).sort()).toEqual([
      "amountInvalid",
      "dateInvalid",
    ]);
  });
});

describe("the assignment form", () => {
  it("sends the one assignee the switch is on, even with both picked", () => {
    expect(buildHandoverInput(HANDOVER)).toEqual({
      staff_id: "staff",
      assigned_on: "2026-12-10",
      due_back_on: null,
    });
    expect(
      buildHandoverInput({ ...HANDOVER, assignee_type: "room", due_back_on: "2026-12-20" }),
    ).toEqual({ room_id: "room", assigned_on: "2026-12-10", due_back_on: "2026-12-20" });
  });

  it("names each refused field", () => {
    const schema = createAssignFormSchema(ASSIGN_FORM_MESSAGE_KEYS, "2026-12-10");
    const messages = (change: Partial<typeof HANDOVER>) =>
      schema.safeParse({ ...HANDOVER, ...change }).error?.issues.map((issue) => issue.message);
    expect(messages({ staff_id: "" })).toEqual(["staffRequired"]);
    expect(messages({ assignee_type: "room", room_id: "" })).toEqual(["roomRequired"]);
    expect(messages({ assigned_on: "2026-12-11" })).toEqual(["future"]);
    expect(messages({ due_back_on: "2026-12-09" })).toEqual(["dueBeforeAssigned"]);
    expect(messages({})).toBeUndefined();
  });
});

describe("the statuses each action starts from", () => {
  it.each([
    ["assign", ["in_store"]],
    ["dispose", ["in_store", "lost"]],
    ["markLost", ["in_store"]],
    ["recover", ["lost"]],
    ["changeCampus", ["in_store"]],
  ] as const)("%s", (action, allowed) => {
    expect(ASSET_STATUSES.filter((status) => isActionAllowed(action, status))).toEqual(allowed);
  });

  it("asks for a serial number only while the school still has the asset", () => {
    expect(needsDetails({ serial_no: "", status: "assigned" })).toBe(true);
    expect(needsDetails({ serial_no: "SN-1", status: "assigned" })).toBe(false);
    expect(needsDetails({ serial_no: "", status: "lost" })).toBe(false);
  });
});

describe("isAssetGone", () => {
  it.each([
    ["lost", true],
    ["disposed", true],
    ["in_store", false],
    ["assigned", false],
    ["under_maintenance", false],
  ] as const)("a %s asset: %s", (status, expected) => {
    expect(isAssetGone(status)).toBe(expected);
  });
});
