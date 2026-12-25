import { screen, waitFor, within } from "@testing-library/react";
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
  COPY_ID,
  copyRecord,
  fieldError,
  TITLE_ID,
} from "@/services/modules/library/__tests__/library-fixtures";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";
import { renderWithProviders, setUrl } from "@/test-utils";

import { CatalogueSection } from "../catalogue-section";
import { CopyLabelsBar } from "../copy-labels-bar";
import { useCopyLabels } from "../use-copy-labels";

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

const copies = Services.bookCopies;
const SECOND_ID = "44444444-4444-4444-8444-444444444445";
const PRIDE = "Pride and Prejudice";

async function renderSheet() {
  setUrl(`/library/catalogue?book=${TITLE_ID}`);
  renderWithProviders(<CatalogueSection />);
  const sheet = within(await screen.findByRole("dialog", { name: PRIDE }));
  await sheet.findByText("ACC-000001");
  return { user: userEvent.setup(), sheet };
}

const PICK_ONE = "Pick one";
const PICK_LIMIT = "Pick the limit";

/** The bar with buttons that pick one copy, and as many more as one request takes. */
function LimitHarness() {
  const labels = useCopyLabels();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          labels.setPicked([COPY_ID], true);
        }}
      >
        {PICK_ONE}
      </button>
      <button
        type="button"
        onClick={() => {
          labels.setPicked(
            Array.from({ length: 200 }, (_, index) => `copy-${index}`),
            true,
          );
        }}
      >
        {PICK_LIMIT}
      </button>
      <CopyLabelsBar labels={labels} />
    </>
  );
}

describe("copy labels", () => {
  beforeEach(() => {
    asUser(...CATALOGUE_OPERATION_KEYS);
    stubLibraryReads();
    mocked(copies.triggerCopyLabels).mockReset().mockResolvedValue({ jobId: JOB_ID });
    mocked(copies.fetchCopyPage).mockResolvedValue(
      numberedPage([copyRecord(), copyRecord({ id: SECOND_ID, accession_no: "ACC-000002" })]),
    );
  });

  it("prints the copies picked and downloads the sheet", async () => {
    mocked(Services.jobs.fetchJob).mockResolvedValue(
      finishedJob({ result: { result_file_id: "file-1", count: 1 } }),
    );
    mocked(copies.fetchLabelsUrl).mockResolvedValue(FILE_URL);
    const { downloads, stop } = watchDownloads();
    const { user, sheet } = await renderSheet();

    await user.click(sheet.getByRole("checkbox", { name: "Pick copy ACC-000002 for a label" }));
    expect(sheet.getByRole("status")).toHaveTextContent("1 copy picked for labels");
    await user.click(sheet.getByRole("button", { name: "Print labels" }));

    await waitFor(() => {
      expect(downloads()).toEqual([{ href: FILE_URL, name: "library-labels.pdf" }]);
    });
    stop();
    expect(mocked(copies.triggerCopyLabels)).toHaveBeenCalledWith([SECOND_ID]);
    expect(toast.success).toHaveBeenCalledWith("Label sheet with 1 copy downloaded.");
  });

  it("picks every copy listed, and keeps the picks after the sheet closes", async () => {
    const { user, sheet } = await renderSheet();
    await user.click(
      sheet.getByRole("checkbox", { name: "Pick every copy listed here for labels" }),
    );
    expect(sheet.getByText("2 copies picked for labels")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(screen.getByText("2 copies picked for labels")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear picks" }));
    expect(screen.queryByText("2 copies picked for labels")).not.toBeInTheDocument();
  });

  it("more copies than one request takes is blocked before it is sent", async () => {
    renderWithProviders(<LimitHarness />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: PICK_LIMIT }));
    expect(screen.getByRole("button", { name: "Print labels" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: PICK_ONE }));
    expect(screen.getByRole("button", { name: "Print labels" })).toBeDisabled();
    expect(
      screen.getByText("One label sheet takes up to 200 copies. Clear 1 copy to print."),
    ).toBeInTheDocument();
  });

  it("a refused request shows the server's reason and keeps the picks", async () => {
    mocked(copies.triggerCopyLabels).mockRejectedValue(
      fieldError("copy_ids", "Some of these copies do not exist."),
    );
    const { user, sheet } = await renderSheet();
    await user.click(sheet.getByRole("checkbox", { name: "Pick copy ACC-000001 for a label" }));
    await user.click(sheet.getByRole("button", { name: "Print labels" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Some of these copies do not exist.");
    });
    expect(sheet.getByText("1 copy picked for labels")).toBeInTheDocument();
  });

  it("isn't offered without the export key", async () => {
    asUser("library.book.view", "library.book.update");
    const { sheet } = await renderSheet();

    // The edit button shows the permissions are known.
    expect(await sheet.findByRole("button", { name: "Edit copy ACC-000001" })).toBeInTheDocument();
    expect(sheet.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
