import { readFile } from "node:fs/promises";
import type { Download } from "@playwright/test";
import { expect } from "@/fixtures";

/** How the screens write what the journey reads back. */

export function money(amount: number): string {
  return amount.toLocaleString("en-US", { minimumFractionDigits: 2 });
}

/** "2026-12" now, on the school's clock. */
export function schoolMonth(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date()).slice(0, 7);
}

/** "December 2026", as the portal heads the month. */
export function monthName(date: string): string {
  return new Date(date).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export async function expectPdf(download: Download): Promise<void> {
  const content = await readFile(await download.path());
  expect(content.subarray(0, 5).toString()).toBe("%PDF-");
}
