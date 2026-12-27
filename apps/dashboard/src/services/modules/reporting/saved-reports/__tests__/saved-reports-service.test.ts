import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { savedReport, SAVED_REPORT_ID } from "./saved-reports-fixtures";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockDelete = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: mockPatch,
      delete: mockDelete,
      refresh: jest.fn(),
    })),
  };
});

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
});

const DETAIL = `/saved-reports/${SAVED_REPORT_ID}`;

describe("saved-reports-service", () => {
  it("lists a page with its search, order and owner", async () => {
    const { fetchSavedReportPage } = await import("../saved-reports-service");
    mockGet.mockResolvedValue({ data: [savedReport()] });

    const page = await fetchSavedReportPage({
      page: 2,
      pageSize: 25,
      search: "fee",
      ordering: "-created_at",
      mine: false,
    });

    expect(page.items).toEqual([savedReport()]);
    expect(mockGet).toHaveBeenCalledWith("/saved-reports", {
      query: { page: 2, page_size: 25, search: "fee", ordering: "-created_at", mine: false },
    });
  });

  it("saves, changes, copies and deletes a report", async () => {
    const service = await import("../saved-reports-service");
    const input = {
      name: "Fees",
      report_key: "fees.collection-by-method",
      config: {},
      visibility: "private",
      shared_role_id: null,
    } as const;
    mockPost.mockResolvedValue({ data: savedReport() });
    mockPatch.mockResolvedValue({ data: savedReport({ name: "Fees" }) });

    expect(await service.createSavedReport(input)).toEqual(savedReport());
    expect(await service.updateSavedReport(SAVED_REPORT_ID, { name: "Fees" })).toEqual(
      savedReport({ name: "Fees" }),
    );
    expect(await service.copySavedReport(SAVED_REPORT_ID)).toEqual(savedReport());
    await service.deleteSavedReport(SAVED_REPORT_ID);

    expect(mockPost).toHaveBeenNthCalledWith(1, "/saved-reports", input);
    expect(mockPatch).toHaveBeenCalledWith(DETAIL, { name: "Fees" });
    expect(mockPost).toHaveBeenNthCalledWith(2, `${DETAIL}:copy`, {});
    expect(mockDelete).toHaveBeenCalledWith(DETAIL);
  });

  it("reads the roles a report can be shared with", async () => {
    const { fetchSharingRoles } = await import("../saved-reports-service");
    mockGet.mockResolvedValue({ data: [{ id: "r1", label: "Principal" }] });

    expect(await fetchSharingRoles()).toEqual([{ id: "r1", label: "Principal" }]);
    expect(mockGet).toHaveBeenCalledWith("/saved-reports/role-options");
  });
});
