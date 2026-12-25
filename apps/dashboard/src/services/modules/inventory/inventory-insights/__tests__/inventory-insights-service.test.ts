import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { insightsCampus } from "../inventory-insights-helper";
import { maintenanceInsight, reorderInsight } from "./inventory-insights-fixtures";

const mockGet = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: jest.fn(),
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      refresh: jest.fn(),
    })),
  };
});

const CAMPUS_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const PAGE_META = { pagination: { page: 2, page_size: 10, total_count: 11, total_pages: 2 } };

beforeEach(() => {
  jest.resetModules();
  mockGet.mockReset();
});

describe("inventory-insights-service", () => {
  it("reads a page of reorder insights for one campus", async () => {
    const { fetchReorderInsights } = await import("../inventory-insights-service");
    mockGet.mockResolvedValue({ data: [reorderInsight()], meta: PAGE_META });

    const page = await fetchReorderInsights({ page: 2, pageSize: 10, campusId: CAMPUS_ID });

    expect(mockGet).toHaveBeenCalledWith("/inventory/insights/reorder", {
      query: { page: 2, page_size: 10, campus_id: CAMPUS_ID },
    });
    expect(page.items).toEqual([reorderInsight()]);
  });

  it("reads maintenance insights for every campus without a campus filter", async () => {
    const { fetchMaintenanceInsights } = await import("../inventory-insights-service");
    mockGet.mockResolvedValue({ data: [maintenanceInsight()], meta: PAGE_META });

    await fetchMaintenanceInsights({ page: 1, pageSize: 10, campusId: "" });

    expect(mockGet).toHaveBeenCalledWith("/inventory/insights/maintenance", {
      query: { page: 1, page_size: 10 },
    });
  });
});

describe("insightsCampus", () => {
  it("takes a campus id from a link and drops anything else", () => {
    expect(insightsCampus(CAMPUS_ID)).toBe(CAMPUS_ID);
    expect(insightsCampus("main")).toBe("");
    expect(insightsCampus(null)).toBe("");
  });
});
