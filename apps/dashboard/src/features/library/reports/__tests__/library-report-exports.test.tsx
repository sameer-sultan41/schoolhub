import type { PermissionKey } from "@schoolhub/types";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  FILE_URL,
  finishedJob,
  watchDownloads,
} from "@/features/library/__tests__/library-operations-support";
import { asUser, stubLibraryReads } from "@/features/library/__tests__/library-test-support";
import { Services } from "@/services";
import { serverError } from "@/services/modules/library/__tests__/library-fixtures";
import { REPORT_RUNS } from "@/services/modules/library/__tests__/report-fixtures";
import { mocked, pick } from "@/test-fixtures/list-screen";
import { renderWithProviders, setUrl } from "@/test-utils";

import { LibraryReportsScreen } from "../library-reports-screen";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => {
  const mocks = jest.requireActual<{ libraryServicesMock: () => unknown }>(
    "@/features/library/__tests__/library-services-mock",
  );
  return mocks.libraryServicesMock();
});

type User = ReturnType<typeof userEvent.setup>;

const reports = Services.libraryReports;
const EXPORT_KEYS: PermissionKey[] = [
  "library.report.view",
  "library.report.export",
  "library.fine-report.view",
  "library.fine-report.export",
];
const CIRCULATION_FILE = {
  href: `${FILE_URL}/job-circulation`,
  name: "library-report-circulation-2026-11-30.csv",
};
const OVERDUE_FILE = { href: `${FILE_URL}/job-overdue`, name: "library-report-overdue.csv" };

const setFrom = (value: string) => {
  fireEvent.change(screen.getByLabelText("From"), { target: { value } });
};
const setTo = (value: string) => {
  fireEvent.change(screen.getByLabelText("To"), { target: { value } });
};

/** Starts the circulation report's CSV export. Its job runs until the returned call. */
async function exportCirculation() {
  let finish: () => void = () => {};
  mocked(Services.jobs.fetchJob).mockImplementation((id) =>
    id === "job-circulation"
      ? new Promise((resolve) => {
          finish = () => {
            resolve(finishedJob({ id }));
          };
        })
      : Promise.resolve(finishedJob({ id })),
  );
  renderWithProviders(<LibraryReportsScreen />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Export CSV" }));
  await waitFor(() => {
    expect(mocked(Services.jobs.fetchJob)).toHaveBeenCalledWith("job-circulation");
  });
  return {
    user,
    finish: () => {
      finish();
    },
  };
}

describe("library report exports that are still running", () => {
  let watch: ReturnType<typeof watchDownloads>;

  beforeEach(() => {
    setUrl("/library/reports?from=2026-11-01&to=2026-11-30");
    asUser(...EXPORT_KEYS);
    stubLibraryReads();
    mocked(reports.fetchReport)
      .mockReset()
      .mockImplementation((query) => Promise.resolve(REPORT_RUNS[query.kind]));
    mocked(reports.exportReport)
      .mockReset()
      .mockImplementation((query) => Promise.resolve({ jobId: `job-${query.kind}` }));
    mocked(reports.fetchExportUrl).mockImplementation((id) => Promise.resolve(`${FILE_URL}/${id}`));
    watch = watchDownloads();
  });

  afterEach(() => {
    watch.stop();
  });

  it.each<[string, (user: User) => Promise<void>]>([
    [
      "a change of report",
      async (user) => {
        await user.click(screen.getByRole("tab", { name: "Overdue loans" }));
        expect(await screen.findByText("Ayesha Khan")).toBeInTheDocument();
      },
    ],
    [
      "a cleared date",
      async () => {
        setTo("");
        expect(await screen.findByText("Check the dates")).toBeInTheDocument();
      },
    ],
    [
      "other dates",
      async () => {
        setTo("2026-12-15");
        await waitFor(() => {
          expect(mocked(reports.fetchReport).mock.lastCall?.[0]).toMatchObject({
            endDate: "2026-12-15",
          });
        });
      },
    ],
    [
      "a report that fails to load",
      async (user) => {
        mocked(reports.fetchReport).mockRejectedValue(serverError());
        await pick(user, "Borrower type", "Staff");
        expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
      },
    ],
    [
      "a report that is slow to load",
      async (user) => {
        mocked(reports.fetchReport).mockImplementation(() => new Promise(() => {}));
        await user.click(screen.getByRole("tab", { name: "Stock audits" }));
        expect(await screen.findByText("Loading the report")).toBeInTheDocument();
      },
    ],
  ])("%s keeps the export and its file's name", async (_change, change) => {
    const { user, finish } = await exportCirculation();

    await change(user);
    finish();

    await waitFor(() => {
      expect(watch.downloads()).toEqual([CIRCULATION_FILE]);
    });
  });

  it("another report exports beside it, and the same one can't start twice", async () => {
    const { user, finish } = await exportCirculation();
    expect(screen.getByRole("button", { name: "Exporting CSV…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Export XLSX" })).toBeEnabled();

    await user.click(screen.getByRole("tab", { name: "Overdue loans" }));
    await user.click(await screen.findByRole("button", { name: "Export CSV" }));
    await waitFor(() => {
      expect(watch.downloads()).toEqual([OVERDUE_FILE]);
    });
    await user.click(screen.getByRole("tab", { name: "Circulation" }));
    // The tab change cleared the dates, so this is another report and it can be exported too.
    expect(await screen.findByLabelText("From")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();

    setFrom("2026-11-01");
    expect(await screen.findByText("Check the dates")).toBeInTheDocument();
    setTo("2026-11-30");
    expect(await screen.findByRole("button", { name: "Exporting CSV…" })).toBeDisabled();

    finish();
    await waitFor(() => {
      expect(watch.downloads()).toEqual([OVERDUE_FILE, CIRCULATION_FILE]);
    });
    expect(mocked(reports.exportReport).mock.calls.map(([query]) => query.kind)).toEqual([
      "circulation",
      "overdue",
    ]);
  });

  it("a report the viewer can't export shows no buttons while another's export runs", async () => {
    asUser("library.report.view", "library.report.export", "library.fine-report.view");
    const { user, finish } = await exportCirculation();

    await user.click(screen.getByRole("tab", { name: "Overdue loans" }));
    expect(await screen.findByText("Ayesha Khan")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Export/ })).not.toBeInTheDocument();

    finish();
    await waitFor(() => {
      expect(watch.downloads()).toEqual([CIRCULATION_FILE]);
    });
  });

  it("nothing can be exported while the dates can't be sent", async () => {
    renderWithProviders(<LibraryReportsScreen />);
    expect(await screen.findByRole("button", { name: "Export CSV" })).toBeEnabled();

    setTo("");

    expect(await screen.findByText("Check the dates")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeDisabled();
  });
});
