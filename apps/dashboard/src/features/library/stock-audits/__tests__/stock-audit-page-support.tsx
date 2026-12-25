import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services, type StockAuditScanRecord, type StockAuditScanResult } from "@/services";
import {
  AUDIT_ID,
  scanRecord,
  SECOND_COPY_ID,
} from "@/services/modules/library/__tests__/stock-audit-fixtures";
import { mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders } from "@/test-utils";

import { StockAuditPage } from "../stock-audit-page";

/** What the tests of one audit's page share: its scans, its close, and the page itself. */

export const audits = Services.stockAudits;
export const AUDIT_URL = `/library/stock-audits/${AUDIT_ID}`;

/** `client` keeps its cache from one render to the next, as the app's own does. */
export async function renderAudit({ client }: { client?: QueryClient } = {}) {
  const page = (
    <>
      <UserLoaded />
      <StockAuditPage auditId={AUDIT_ID} />
    </>
  );
  const view = renderWithProviders(
    client ? <QueryClientProvider client={client}>{page}</QueryClientProvider> : page,
  );
  await screen.findByText(USER_LOADED);
  await screen.findByRole("heading", { name: /Main Campus, Fiction/ });
  return { user: userEvent.setup(), view };
}

export const codeField = () => screen.getByLabelText("Barcode or accession number");
export const closeButton = () => screen.getByRole("button", { name: "Close audit" });
export const missingList = () => screen.findByRole("list", { name: "Missing" });
export const markSelect = (accessionNo: string) => `When the audit closes, copy ${accessionNo}`;

export function scanned(
  isRepeat = false,
  overrides: Partial<StockAuditScanRecord> = {},
): StockAuditScanResult {
  return { scan: scanRecord(overrides), isRepeat };
}

/** The second copy, found on the shelf. */
export const secondScanned = () =>
  scanned(false, {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc",
    book_copy_id: SECOND_COPY_ID,
    accession_no: "ACC-000002",
    book_title: "Emma",
  });

interface HeldScan {
  resolve: (result: StockAuditScanResult) => void;
  reject: (error: Error) => void;
}

/** Scans that wait for the test to answer them, in the order they were sent. */
export function holdScans(): HeldScan[] {
  const held: HeldScan[] = [];
  mocked(audits.scanCopy).mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        held.push({ resolve, reject });
      }),
  );
  return held;
}
