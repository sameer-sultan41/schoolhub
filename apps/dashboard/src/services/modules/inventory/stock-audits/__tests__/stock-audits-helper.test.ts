import {
  buildStartAuditInput,
  isCountInvalid,
  refusedLines,
  savedCount,
  toAuditFilterQuery,
  toCountLines,
  withoutSavedEdits,
  withSavedLines,
} from "../stock-audits-helper";
import {
  AUDIT_CAMPUS_ID,
  auditItem,
  COUNTED_ITEM_ID,
  countedItem,
  UNCOUNTED_ITEM_ID,
} from "./stock-audits-fixtures";

const SHEET = [countedItem(), auditItem()];

describe("stock count helpers", () => {
  it("shows an uncounted line as blank, not as zero", () => {
    expect(savedCount(auditItem())).toBe("");
    expect(savedCount(auditItem({ counted_quantity: "0.00" }))).toBe("0");
  });

  it("sends zero as a count and a cleared line as not counted", () => {
    expect(toCountLines(SHEET, { [COUNTED_ITEM_ID]: " ", [UNCOUNTED_ITEM_ID]: "0" })).toEqual([
      { stock_item_id: COUNTED_ITEM_ID, counted_quantity: null },
      { stock_item_id: UNCOUNTED_ITEM_ID, counted_quantity: "0" },
    ]);
  });

  it("does not send a line typed back to its saved count", () => {
    expect(toCountLines(SHEET, { [COUNTED_ITEM_ID]: "18", [UNCOUNTED_ITEM_ID]: "" })).toEqual([]);
  });

  it("takes a blank, and refuses text and three decimals", () => {
    expect(isCountInvalid(" ")).toBe(false);
    expect(isCountInvalid("12.5")).toBe(false);
    expect(isCountInvalid("12.555")).toBe(true);
    expect(isCountInvalid("-1")).toBe(true);
  });

  it("forgets the old difference of a line just counted again", () => {
    const [chalk, marker] = withSavedLines(SHEET, [
      { stock_item_id: COUNTED_ITEM_ID, counted_quantity: "19" },
    ]);
    expect(chalk).toEqual(
      countedItem({ counted_quantity: "19", expected_quantity: null, variance: null }),
    );
    expect(marker).toEqual(auditItem());
  });

  it("keeps an edit typed again while its count was being saved", () => {
    const lines = [
      { stock_item_id: COUNTED_ITEM_ID, counted_quantity: "19" },
      { stock_item_id: UNCOUNTED_ITEM_ID, counted_quantity: null },
    ];
    expect(withoutSavedEdits({ [COUNTED_ITEM_ID]: "191", [UNCOUNTED_ITEM_ID]: "" }, lines)).toEqual(
      { [COUNTED_ITEM_ID]: "191" },
    );
  });

  it("finds the items a refused batch names", () => {
    const batch = [
      { stock_item_id: COUNTED_ITEM_ID, counted_quantity: "1" },
      { stock_item_id: UNCOUNTED_ITEM_ID, counted_quantity: "2" },
    ];
    expect(
      refusedLines({ "items.1.counted_quantity": "Pending.", status: "Closed." }, batch),
    ).toEqual({ [UNCOUNTED_ITEM_ID]: "Pending." });
  });

  it("starts a count of every category from a blank one", () => {
    expect(buildStartAuditInput({ campus_id: AUDIT_CAMPUS_ID, asset_category_id: "" })).toEqual({
      campus_id: AUDIT_CAMPUS_ID,
      asset_category_id: null,
    });
  });

  it("reads the URL filters", () => {
    expect(toAuditFilterQuery({ status: "closed", campus: AUDIT_CAMPUS_ID })).toEqual({
      status: "closed",
      campusId: AUDIT_CAMPUS_ID,
    });
    expect(toAuditFilterQuery({ status: "all", campus: "" })).toEqual({});
  });
});
