import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import {
  CATALOGUE_OPERATION_KEYS,
  FILE_URL,
  finishedJob,
  JOB_ID,
  watchDownloads,
} from "@/features/library/__tests__/library-operations-support";
import { asUser, stubLibraryReads } from "@/features/library/__tests__/library-test-support";
import { Services } from "@/services";
import {
  FICTION_ID,
  serverError,
  titleRecord,
} from "@/services/modules/library/__tests__/library-fixtures";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { CatalogueSection } from "../catalogue-section";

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

const titles = Services.bookTitles;
const PRIDE = "Pride and Prejudice";

async function renderCatalogue() {
  renderWithProviders(
    <>
      <UserLoaded />
      <CatalogueSection />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return userEvent.setup();
}

describe("catalogue import and export", () => {
  beforeEach(() => {
    setUrl("/library/catalogue");
    asUser(...CATALOGUE_OPERATION_KEYS);
    stubLibraryReads();
    mocked(Services.jobs.fetchJob).mockReset();
    window.sessionStorage.clear();
  });

  describe("import", () => {
    async function importFile() {
      mocked(titles.triggerTitleImport).mockResolvedValue({ jobId: JOB_ID });
      const user = await renderCatalogue();
      await user.click(screen.getByRole("button", { name: "Import" }));
      const dialog = await screen.findByRole("dialog", { name: "Import titles" });
      await user.upload(
        within(dialog).getByLabelText("File"),
        new File(["title,authors"], "titles.csv", { type: "text/csv" }),
      );
      await user.click(within(dialog).getByRole("button", { name: "Upload" }));
      return dialog;
    }

    it("import lists row errors, skipped rows, and both counts", async () => {
      mocked(Services.jobs.fetchJob).mockResolvedValue(
        finishedJob({
          result: {
            total: 4,
            succeeded: 2,
            skipped: 1,
            failed: 1,
            errors: [{ row: "3", field: "isbn", issue: "Enter a valid ISBN." }],
            skipped_rows: [
              { row: "4", field: "title", issue: "This title is already in the catalogue." },
            ],
          },
        }),
      );
      const dialog = await importFile();

      expect(await within(dialog).findByText("2 imported")).toBeInTheDocument();
      expect(within(dialog).getByText("1 failed")).toBeInTheDocument();
      expect(within(dialog).getByText("1 skipped")).toBeInTheDocument();
      const failed = within(dialog).getByText("Enter a valid ISBN.").closest("tr");
      expect(failed).toHaveTextContent("3");
      expect(failed).toHaveTextContent("isbn");
      expect(
        within(dialog).getByText("This title is already in the catalogue."),
      ).toBeInTheDocument();
    });

    it("the list shows the imported titles once the job finishes", async () => {
      mocked(Services.jobs.fetchJob).mockImplementation(() => {
        mocked(titles.fetchTitlePage).mockResolvedValue(
          numberedPage([titleRecord(), titleRecord({ id: "t2", title: "Emma" })]),
        );
        return Promise.resolve(
          finishedJob({ result: { total: 1, succeeded: 1, skipped: 0, failed: 0, errors: [] } }),
        );
      });
      await importFile();

      expect(await screen.findByText("Emma")).toBeInTheDocument();
    });

    it("says why an import job failed", async () => {
      mocked(Services.jobs.fetchJob).mockResolvedValue(
        finishedJob({ status: "failed", result: null, error: "The file has no header row." }),
      );
      const dialog = await importFile();

      expect(await within(dialog).findByText("The file has no header row.")).toBeInTheDocument();
    });
  });

  describe("export", () => {
    it("exports what the search and filters show, and downloads it from the library", async () => {
      setUrl(`/library/catalogue?search=pride&category=${FICTION_ID}&availability=none`);
      mocked(titles.triggerTitleExport).mockResolvedValue({ jobId: JOB_ID });
      mocked(titles.fetchExportUrl).mockResolvedValue(FILE_URL);
      mocked(Services.jobs.fetchJob).mockResolvedValue(finishedJob());
      const { downloads, stop } = watchDownloads();
      const user = await renderCatalogue();

      await user.click(screen.getByRole("button", { name: "Export CSV" }));

      await waitFor(() => {
        expect(downloads()).toEqual([{ href: FILE_URL, name: "library-catalogue.csv" }]);
      });
      stop();
      expect(mocked(titles.triggerTitleExport)).toHaveBeenCalledWith({
        search: "pride",
        categoryId: FICTION_ID,
        available: false,
        format: "csv",
      });
      expect(mocked(titles.fetchExportUrl)).toHaveBeenCalledWith(JOB_ID);
      expect(mocked(Services.jobs.fetchFileDownloadUrl)).not.toHaveBeenCalled();
    });

    it("an export still downloads after switching to a question", async () => {
      let accept: (job: { jobId: string }) => void = () => {};
      mocked(titles.triggerTitleExport).mockImplementation(
        () =>
          new Promise((resolve) => {
            accept = resolve;
          }),
      );
      mocked(titles.fetchExportUrl).mockResolvedValue(FILE_URL);
      mocked(Services.jobs.fetchJob).mockResolvedValue(finishedJob());
      const { downloads, stop } = watchDownloads();
      const user = await renderCatalogue();
      await user.click(screen.getByRole("button", { name: "Export CSV" }));

      await user.click(screen.getByRole("tab", { name: "Ask a question" }));
      expect(screen.queryByRole("button", { name: "Export XLSX" })).not.toBeInTheDocument();
      act(() => {
        accept({ jobId: JOB_ID });
      });

      await waitFor(() => {
        expect(downloads()).toEqual([{ href: FILE_URL, name: "library-catalogue.csv" }]);
      });
      stop();
    });

    it("a failed export says so and can be started again", async () => {
      mocked(titles.triggerTitleExport).mockRejectedValue(serverError());
      const user = await renderCatalogue();

      await user.click(screen.getByRole("button", { name: "Export XLSX" }));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalled();
      });
      expect(screen.getByRole("button", { name: "Export XLSX" })).toBeEnabled();
    });
  });

  it.each([
    ["import", ["library.book.view", "library.book.import"], ["Import"], ["Export CSV"]],
    ["export", ["library.book.view", "library.book.export"], ["Export CSV"], ["Import"]],
    ["the read key alone", ["library.book.view"], [], ["Import", "Export CSV"]],
  ] as const)("with %s, only its own buttons show", async (_name, keys, shown, hidden) => {
    asUser(...keys);
    await renderCatalogue();
    await screen.findByText(PRIDE);

    for (const name of shown) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    for (const name of hidden) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });
});
