import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: mockPatch,
      delete: jest.fn(),
      refresh: jest.fn(),
    })),
  };
});

const PAGE_META = { pagination: { page: 1, page_size: 100, total_count: 1, total_pages: 1 } };
const ID = "4b0c8f8e-1f2a-4c3d-9e8f-0a1b2c3d4e5f";

beforeEach(() => {
  jest.resetModules();
  for (const mock of [mockGet, mockPost, mockPatch]) mock.mockReset();
  mockGet.mockResolvedValue({ data: [{ id: ID }], meta: PAGE_META });
  mockPost.mockResolvedValue({ data: { id: ID } });
  mockPatch.mockResolvedValue({ data: { id: ID } });
});

describe("assets-service", () => {
  it("lists /assets with the API's own filter names", async () => {
    const { fetchAssetPage } = await import("../assets-service");

    await fetchAssetPage({
      page: 1,
      pageSize: 10,
      ordering: "asset_tag",
      status: "assigned",
      categoryId: "category",
      campusId: "campus",
      supplierId: "supplier",
      holderStaffId: "staff",
      roomId: "room",
      needsDetails: true,
    });

    expect(mockGet).toHaveBeenCalledWith("/assets", {
      query: {
        page: 1,
        page_size: 10,
        ordering: "asset_tag",
        status: "assigned",
        asset_category_id: "category",
        campus_id: "campus",
        supplier_id: "supplier",
        holder_staff_id: "staff",
        room_id: "room",
        needs_details: true,
      },
    });
  });

  it("reads one asset, and its photo and label sheet from the module's own routes", async () => {
    const service = await import("../assets-service");
    mockGet.mockResolvedValue({ data: { download_url: "https://files.example/x" } });

    await service.fetchAsset(ID);
    await expect(service.fetchAssetPhotoUrl(ID)).resolves.toBe("https://files.example/x");
    await expect(service.fetchLabelSheetUrl("job-1")).resolves.toBe("https://files.example/x");

    expect(mockGet.mock.calls).toEqual([
      [`/assets/${ID}`],
      [`/assets/${ID}/photo`],
      ["/assets/label-jobs/job-1/file"],
    ]);
  });

  it("creates and edits, and sends each action to its own path", async () => {
    const service = await import("../assets-service");
    const handover = { staff_id: "staff", assigned_on: "2026-12-01", due_back_on: null };

    await service.createAsset({ name: "Laptop", campus_id: "campus" });
    await service.updateAsset(ID, { serial_no: "SN-1" });
    await service.assignAsset(ID, handover);
    await service.bulkAssignAssets([ID], handover);
    await service.disposeAsset(ID, "lost", "Stolen");
    await service.recoverAsset(ID, "Found");

    expect(mockPatch).toHaveBeenCalledWith(`/assets/${ID}`, { serial_no: "SN-1" });
    expect(mockPost.mock.calls).toEqual([
      ["/assets", { name: "Laptop", campus_id: "campus" }],
      [`/assets/${ID}:assign`, handover],
      ["/assets:bulk-assign", { ...handover, asset_ids: [ID] }],
      [`/assets/${ID}:dispose`, { outcome: "lost", reason: "Stolen" }],
      [`/assets/${ID}:recover`, { reason: "Found" }],
    ]);
  });

  it("starts the import and the label sheet as jobs", async () => {
    const service = await import("../assets-service");
    mockPost.mockResolvedValue({ data: { job_id: "job-1", status: "queued" } });
    const file = new File(["name"], "assets.csv", { type: "text/csv" });

    await expect(service.triggerAssetImport(file)).resolves.toEqual({ jobId: "job-1" });
    await expect(service.triggerLabelPrint([ID])).resolves.toEqual({ jobId: "job-1" });

    const [path, body] = mockPost.mock.calls[0] as [string, FormData];
    expect(path).toBe("/assets:import");
    expect(body.get("file")).toBeInstanceOf(File);
    expect(mockPost).toHaveBeenLastCalledWith("/assets:print-labels", { asset_ids: [ID] });
  });
});
