/** Text a spreadsheet would run as a formula if a cell began with it. */
const FORMULA_START = /^[=+\-@\t\r]/;

/** Excel reads a CSV as UTF-8 only when it starts with this mark. */
const UTF8_MARK = "\uFEFF";

function toCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** Rows of text as a CSV file that Excel opens with Urdu intact. */
export function toCsvBlob(rows: readonly (readonly string[])[]): Blob {
  const text = rows.map((row) => row.map(toCell).join(",")).join("\r\n");
  return new Blob([UTF8_MARK, text], { type: "text/csv;charset=utf-8" });
}
