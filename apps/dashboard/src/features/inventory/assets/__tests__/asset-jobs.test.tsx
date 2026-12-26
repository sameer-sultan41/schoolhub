import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { downloadFile } from "@/lib/helpers";
import { Services } from "@/services";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";
import { ASSET_ID } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders } from "@/test-utils";

import { AssetImportButton } from "../asset-import-button";
import { PrintLabelsButton } from "../print-labels-button";
import { MANAGER, stubAssetReads, VIEWER } from "./assets-support";

jest.mock("@/lib/helpers", () => ({
  ...jest.requireActual<object>("@/lib/helpers"),
  downloadFile: jest.fn(),
}));

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ inventoryServicesMock: () => unknown }>(
      "@/features/inventory/__tests__/inventory-services-mock",
    )
    .inventoryServicesMock(),
);

const assets = jest.mocked(Services.assets);
const fetchJob = jest.mocked(Services.jobs.fetchJob);

function job(overrides: Partial<BackgroundJobRecord>): BackgroundJobRecord {
  return {
    id: "job-1",
    job_type: "import.assets",
    status: "succeeded",
    progress: 100,
    result: null,
    error: null,
    created_at: "2026-12-26T09:00:00Z",
    started_at: "2026-12-26T09:00:01Z",
    ...overrides,
  };
}

async function importFile(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Import" }));
  const file = new File(["name,category,campus_code"], "assets.csv", { type: "text/csv" });
  await user.upload(await screen.findByLabelText("File"), file);
  await user.click(screen.getByRole("button", { name: "Upload" }));
  return file;
}

beforeEach(() => {
  jest.clearAllMocks();
  window.sessionStorage.clear();
  stubAssetReads(MANAGER);
});

describe("asset import", () => {
  it("import shows rejected rows with their line numbers", async () => {
    assets.triggerAssetImport.mockResolvedValue({ jobId: "job-1" });
    fetchJob.mockResolvedValue(
      job({
        result: {
          total: 3,
          succeeded: 2,
          failed: 1,
          errors: [{ row: "4", field: "category", issue: "No asset category is called 'Sofas'." }],
        },
      }),
    );
    renderWithProviders(<AssetImportButton />);
    const file = await importFile(userEvent.setup());

    const rows = within(await screen.findByRole("table"));
    const cells = rows.getAllByRole("cell").map((cell) => cell.textContent);
    expect(cells).toEqual(["4", "category", "No asset category is called 'Sofas'."]);
    expect(screen.getByText("2 imported")).toBeInTheDocument();
    expect(screen.getByText(/The imported rows are saved/)).toBeInTheDocument();
    expect(assets.triggerAssetImport).toHaveBeenCalledWith(file);
  });

  it("shows a failed job's own message", async () => {
    assets.triggerAssetImport.mockResolvedValue({ jobId: "job-1" });
    fetchJob.mockResolvedValue(
      job({ status: "failed", error: "The first 200 rows were created." }),
    );
    renderWithProviders(<AssetImportButton />);
    await importFile(userEvent.setup());

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("The first 200 rows were created.");
    });
  });

  it("explains the columns, and is hidden without its key", async () => {
    const { unmount } = renderWithProviders(<AssetImportButton />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Import" }));
    expect(await screen.findByText("Blank allocates the next tag.")).toBeInTheDocument();
    unmount();

    stubAssetReads(VIEWER);
    renderWithProviders(
      <>
        <AssetImportButton />
        <UserLoaded />
      </>,
    );
    await screen.findByText(USER_LOADED);
    expect(screen.queryByRole("button", { name: "Import" })).not.toBeInTheDocument();
  });
});

describe("label sheet", () => {
  it("polls the job and downloads the sheet from the label route", async () => {
    assets.triggerLabelPrint.mockResolvedValue({ jobId: "job-1" });
    fetchJob.mockResolvedValue(job({ result: { result_file_id: "file-1", count: 2, skipped: 1 } }));
    assets.fetchLabelSheetUrl.mockResolvedValue("https://files.example/labels.pdf");
    renderWithProviders(<PrintLabelsButton assetIds={[ASSET_ID]} label="Print label" />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Print label" }));

    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalledWith(
        "https://files.example/labels.pdf",
        "asset-labels.pdf",
      );
    });
    expect(assets.fetchLabelSheetUrl).toHaveBeenCalledWith("job-1");
    expect(Services.jobs.fetchFileDownloadUrl).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith(
      "2 labels downloaded. Left out because they no longer exist: 1.",
    );
  });

  it("is held back above the most labels one sheet takes", () => {
    const ids = Array.from({ length: 501 }, (_, index) => `asset-${String(index)}`);
    renderWithProviders(<PrintLabelsButton assetIds={ids} label="Print labels" />);

    expect(screen.getByRole("button", { name: "Print labels" })).toBeDisabled();
  });
});
