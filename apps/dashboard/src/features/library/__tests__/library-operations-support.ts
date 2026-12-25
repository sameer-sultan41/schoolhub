import type { PermissionKey } from "@schoolhub/types";

import { Services } from "@/services";
import {
  auditCopy,
  differencesPage,
  secondCopy,
  stockAuditRecord,
} from "@/services/modules/library/__tests__/stock-audit-fixtures";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";
import { asUser, LIBRARIAN_KEYS, stubLibraryReads } from "./library-test-support";

/** What the import, export, merge, label, AI search and stock audit tests share. */

/** Everything the librarian role holds in the catalogue and the stock audits. */
export const CATALOGUE_OPERATION_KEYS: PermissionKey[] = [
  ...LIBRARIAN_KEYS,
  "library.book.import",
  "library.book.export",
  "library.catalogue.query",
];
export const STOCK_AUDITOR_KEYS: PermissionKey[] = [
  "library.book.view",
  "library.stock-audit.view",
  "library.stock-audit.create",
  "library.stock-audit.update",
  "school.campus.view",
];

export const JOB_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
export const FILE_URL = "https://files.test/library";

export function finishedJob(overrides: Partial<BackgroundJobRecord> = {}): BackgroundJobRecord {
  return {
    id: JOB_ID,
    job_type: "library.job",
    status: "succeeded",
    progress: 100,
    result: { result_file_id: "file-1" },
    error: null,
    created_at: "2026-12-01T08:00:00Z",
    started_at: "2026-12-01T08:00:01Z",
    ...overrides,
  };
}

/** jsdom can't download: this holds the link and the name each download was given. */
export function watchDownloads() {
  const spy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  return {
    downloads: () =>
      spy.mock.contexts.map((anchor) => ({
        href: (anchor as HTMLAnchorElement).href,
        name: (anchor as HTMLAnchorElement).download,
      })),
    stop: () => {
      spy.mockRestore();
    },
  };
}

/** An open audit with two missing copies, for a viewer who may scan and close it. */
export function stubOpenAudit() {
  asUser(...STOCK_AUDITOR_KEYS);
  stubLibraryReads();
  const audits = Services.stockAudits;
  mocked(audits.fetchAuditPage).mockResolvedValue(numberedPage([stockAuditRecord()]));
  mocked(audits.fetchAudit).mockResolvedValue(stockAuditRecord());
  mocked(audits.fetchDifferences).mockImplementation((_id, { kind }) =>
    Promise.resolve(
      kind === "missing"
        ? differencesPage("missing", [auditCopy(), secondCopy()])
        : differencesPage(kind, [], { missing: 2 }),
    ),
  );
}
