import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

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

describe("leave-balances-service", () => {
  it("reads one balance from its detail path", async () => {
    const { fetchLeaveBalance } = await import("../leave-balances-service");
    const balance = { id: "22222222-aaaa-4bbb-8ccc-000000000001", available_days: 9 };
    mockGet.mockResolvedValue({ data: balance });

    await expect(fetchLeaveBalance(balance.id)).resolves.toEqual(balance);
    expect(mockGet.mock.calls[0]?.[0]).toBe(`/leave-balances/${balance.id}`);
  });
});
