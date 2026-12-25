import {
  buildStartAuditInput,
  changedEdits,
  isCountConflict,
  isCountInvalid,
  parseCountDraft,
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
/** A count typed over the fixtures' own: 18 chalk, and markers nobody counted. */
const chalk = (value: string) => ({ [COUNTED_ITEM_ID]: { value, from: "18.00" } });
const marker = (value: string) => ({ [UNCOUNTED_ITEM_ID]: { value, from: null } });

describe("stock count helpers", () => {
  it("shows an uncounted line as blank, not as zero", () => {
    expect(savedCount(auditItem())).toBe("");
    expect(savedCount(auditItem({ counted_quantity: "0.00" }))).toBe("0");
  });

  it("sends zero as a count and a cleared line as not counted", () => {
    expect(toCountLines(SHEET, { ...chalk(" "), ...marker("0") })).toEqual([
      { stock_item_id: COUNTED_ITEM_ID, counted_quantity: null },
      { stock_item_id: UNCOUNTED_ITEM_ID, counted_quantity: "0" },
    ]);
  });

  it("does not send a line typed back to its saved count", () => {
    expect(toCountLines(SHEET, { ...chalk("18"), ...marker("") })).toEqual([]);
  });

  it("takes a blank, and refuses text and three decimals", () => {
    expect(isCountInvalid(" ")).toBe(false);
    expect(isCountInvalid("12.5")).toBe(false);
    expect(isCountInvalid("12.555")).toBe(true);
    expect(isCountInvalid("-1")).toBe(true);
  });

  it("forgets the old difference of a line just counted again", () => {
    const [recounted, untouched] = withSavedLines(SHEET, [
      { stock_item_id: COUNTED_ITEM_ID, counted_quantity: "19" },
    ]);
    expect(recounted).toEqual(
      countedItem({ counted_quantity: "19", expected_quantity: null, variance: null }),
    );
    expect(untouched).toEqual(auditItem());
  });

  it("keeps an edit typed again while its count was being saved", () => {
    const lines = [
      { stock_item_id: COUNTED_ITEM_ID, counted_quantity: "19" },
      { stock_item_id: UNCOUNTED_ITEM_ID, counted_quantity: null },
    ];
    expect(withoutSavedEdits({ ...chalk("191"), ...marker("") }, lines)).toEqual({
      [COUNTED_ITEM_ID]: { value: "191", from: "19" },
    });
  });

  it.each([
    ["the stored count is the one typed over", "18.00", "5", false],
    ["it is the same count written another way", "18", "5", false],
    ["someone stored another count", "20.00", "5", true],
    ["someone cleared the count", null, "5", true],
    ["someone stored what was typed", "5.00", "5", false],
  ])("a count is in conflict when %s: %s", (_case, stored, value, expected) => {
    const item = countedItem({ counted_quantity: stored });
    expect(isCountConflict(item, chalk(value)[COUNTED_ITEM_ID])).toBe(expected);
  });

  it("drops the edits a new read shows as stored, and those of no item", () => {
    const edits = { ...chalk("18"), ...marker("7"), gone: { value: "1", from: null } };
    expect(changedEdits(SHEET, edits)).toEqual(marker("7"));
  });

  it("drops an edit typed back to what it was typed over, whatever is stored since", () => {
    const recounted = [countedItem({ counted_quantity: "20.00" }), auditItem()];
    expect(changedEdits(recounted, chalk("18"))).toEqual({});
    expect(changedEdits(recounted, chalk("19"))).toEqual(chalk("19"));
  });

  it("reads a draft back, and takes a broken one as none", () => {
    expect(parseCountDraft(JSON.stringify(marker("7")))).toEqual(marker("7"));
    for (const broken of [null, "{", "[1]", '{"a":"7"}'])
      expect(parseCountDraft(broken)).toEqual({});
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
