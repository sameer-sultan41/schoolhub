import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { DELIVERY_ID, reportDelivery } from "./deliveries-fixtures";

const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      refresh: jest.fn(),
    })),
  };
});

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
});

describe("deliveries-service", () => {
  it("reads a delivery, and its file's link", async () => {
    const { fetchDelivery, fetchDeliveryDownloadUrl } = await import("../deliveries-service");
    mockGet.mockResolvedValue({ data: reportDelivery() });
    mockPost.mockResolvedValue({ data: { download_url: "https://files.test/report.pdf" } });

    expect(await fetchDelivery(DELIVERY_ID)).toEqual(reportDelivery());
    expect(await fetchDeliveryDownloadUrl(DELIVERY_ID)).toBe("https://files.test/report.pdf");
    expect(mockGet).toHaveBeenCalledWith(`/report-deliveries/${DELIVERY_ID}`);
    expect(mockPost).toHaveBeenCalledWith(`/report-deliveries/${DELIVERY_ID}:download`);
  });
});
