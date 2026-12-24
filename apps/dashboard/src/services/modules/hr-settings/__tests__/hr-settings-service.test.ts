import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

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

describe("hr-settings-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
  });

  it("reads the effective settings", async () => {
    const { fetchHrSettings } = await import("../hr-settings-service");
    const settings = {
      leave_year: { basis: "session", start_month: 7 },
      default_leave_approval_chain: [{ kind: "any" }],
      escalation_days: 3,
      coverage_min_ratio: 0.7,
      anomaly_rules: {},
      leave_year_locked: false,
    };
    mockGet.mockResolvedValue({ data: settings });

    await expect(fetchHrSettings()).resolves.toEqual(settings);
    expect(mockGet).toHaveBeenCalledWith("/hr-settings");
  });
});
