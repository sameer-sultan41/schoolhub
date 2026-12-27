import type { ReportColumnKey, ReportRow } from "@/services";

/** One line of the table: a row of the period asked for and, when two periods are compared, the
 * earlier period's row for the same thing. Either can be missing. */
export interface PairedReportRow {
  current: ReportRow | null;
  earlier: ReportRow | null;
}

/** Pairs two periods' rows on the column the report compares by, in the current period's order;
 * what only the earlier period has follows. That column must name each row once. Rows that share a
 * name pair in the order they come, which is a guess: when one of them is missing from a period,
 * the rest pair with the wrong row. */
export function pairReportRows(
  rows: readonly ReportRow[],
  earlierRows: readonly ReportRow[],
  compareOn: ReportColumnKey,
): PairedReportRow[] {
  const waiting = new Map<unknown, ReportRow[]>();
  for (const row of earlierRows) {
    const same = waiting.get(row[compareOn]);
    if (same) same.push(row);
    else waiting.set(row[compareOn], [row]);
  }
  const paired = rows.map((current): PairedReportRow => {
    return { current, earlier: waiting.get(current[compareOn])?.shift() ?? null };
  });
  const left = [...waiting.values()].flat();
  return [...paired, ...left.map((earlier) => ({ current: null, earlier }))];
}
