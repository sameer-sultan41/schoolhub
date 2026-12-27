import { pairReportRows } from "@/features/reporting/run/pair-report-rows";

const row = (class_name: string | null, present_days: number) => ({ class_name, present_days });

describe("pairReportRows", () => {
  it("keeps the current order, then what only the earlier period has", () => {
    const [a, b, earlierB, earlierC] = [row("A", 1), row("B", 2), row("B", 3), row("C", 4)];
    expect(pairReportRows([a, b], [earlierC, earlierB], "class_name")).toEqual([
      { current: a, earlier: null },
      { current: b, earlier: earlierB },
      { current: null, earlier: earlierC },
    ]);
  });

  it("pairs rows of the same name in the order they come, blank names included", () => {
    const pairs = pairReportRows(
      [row("A", 1), row("A", 2), row(null, 3)],
      [row("A", 10), row("A", 20), row(null, 30)],
      "class_name",
    );
    expect(pairs.map(({ earlier }) => earlier?.["present_days"])).toEqual([10, 20, 30]);
  });
});
