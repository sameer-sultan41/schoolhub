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

describe("leave-policies-service", () => {
  it("reads the approver roles in one full page", async () => {
    const { fetchApproverRoles } = await import("../leave-policies-service");
    const { MAX_PAGE_SIZE } = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
    mockGet.mockResolvedValue({ data: [{ id: "r1", name: "Principal" }], meta: {} });

    await expect(fetchApproverRoles()).resolves.toEqual([{ id: "r1", name: "Principal" }]);
    expect(mockGet).toHaveBeenCalledWith("/leave-policies/approver-roles", {
      query: { page_size: MAX_PAGE_SIZE },
    });
  });

  it("creates on the list path and edits on the detail path", async () => {
    const { createLeavePolicy, updateLeavePolicy, fetchLeavePolicyPage } =
      await import("../leave-policies-service");
    mockPost.mockResolvedValue({ data: { id: "p1" } });
    mockPatch.mockResolvedValue({ data: { id: "p1" } });
    mockGet.mockResolvedValue({ data: [], meta: {} });
    const input = { name: "Casual" } as Parameters<typeof createLeavePolicy>[0];

    await createLeavePolicy(input);
    await updateLeavePolicy("p1", input);
    await fetchLeavePolicyPage({ search: "cas" });

    expect(mockPost).toHaveBeenCalledWith("/leave-policies", input);
    expect(mockPatch).toHaveBeenCalledWith("/leave-policies/p1", input);
    expect(mockGet).toHaveBeenLastCalledWith("/leave-policies", {
      query: expect.objectContaining({ search: "cas" }) as unknown,
    });
  });
});
