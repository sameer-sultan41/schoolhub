import { STOCK_AUDIT_MARKS_MAX } from "../stock-audits-constant";
import {
  buildStockAuditClose,
  buildStockAuditInput,
  countMarks,
  marksOverLimit,
  parseDifferenceCounts,
  parseDifferenceKind,
} from "../stock-audits-helper";
import type { MissingCopyMark, MissingCopyMarks } from "../stock-audits-type";

function marksOf(...groups: [mark: MissingCopyMark, count: number][]): MissingCopyMarks {
  return new Map(
    groups.flatMap(([mark, count]) =>
      Array.from(
        { length: count },
        (_, index) => [`${mark}-${index}`, { mark, accessionNo: `ACC-${index}` }] as const,
      ),
    ),
  );
}

describe("stock audit helpers", () => {
  it("a blank campus and category are sent as null", () => {
    expect(buildStockAuditInput({ campus_id: "", book_category_id: "c1" })).toEqual({
      campus_id: null,
      book_category_id: "c1",
    });
  });

  it("each mark is sent in its own list", () => {
    const marks = marksOf(["lost", 2], ["withdrawn", 1]);

    expect(countMarks(marks)).toEqual({ lost: 2, withdrawn: 1 });
    expect(buildStockAuditClose(marks)).toEqual({
      mark_lost_ids: ["lost-0", "lost-1"],
      mark_withdrawn_ids: ["withdrawn-0"],
    });
  });

  it("the limit is on each list, not on both together", () => {
    const max = STOCK_AUDIT_MARKS_MAX;

    expect(marksOverLimit(marksOf(["lost", max], ["withdrawn", max]))).toEqual([]);
    expect(marksOverLimit(marksOf(["lost", max], ["withdrawn", max + 1]))).toEqual(["withdrawn"]);
  });

  it("an unknown list in the URL reads as the missing copies", () => {
    expect(parseDifferenceKind("on_loan")).toBe("on_loan");
    expect(parseDifferenceKind("lost")).toBe("missing");
  });

  it("a size the answer leaves out is 0", () => {
    expect(parseDifferenceCounts({ missing: 3 })).toEqual({
      missing: 3,
      unexpected: 0,
      on_loan: 0,
    });
    expect(parseDifferenceCounts(undefined)).toEqual({ missing: 0, unexpected: 0, on_loan: 0 });
  });
});
