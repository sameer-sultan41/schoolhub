import type * as ApiClientModule from "@schoolhub/api-client";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockDelete = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn(() => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: mockPatch,
      delete: mockDelete,
      refresh: jest.fn(),
    })),
  };
});

describe("staff-roles-service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("reads past the first page of a person's roles", async () => {
    const { fetchStaffRoles } = await import("../staff-roles-service");
    const page = (number: number, id: string) => ({
      data: [{ id }],
      meta: { pagination: { page: number, page_size: 1, total_count: 2, total_pages: 2 } },
    });
    mockGet.mockResolvedValueOnce(page(1, "a")).mockResolvedValueOnce(page(2, "b"));

    await expect(fetchStaffRoles("st-1")).resolves.toEqual([{ id: "a" }, { id: "b" }]);
    expect(mockGet).toHaveBeenCalledWith("/staff/st-1/roles", expect.anything());
  });

  it("writes to the person's own role routes", async () => {
    const { changeStaffRoleScope, giveStaffRole, removeStaffRole } =
      await import("../staff-roles-service");
    mockPost.mockResolvedValue({ data: { id: "held-1" } });
    mockPatch.mockResolvedValue({ data: { id: "held-1" } });
    mockDelete.mockResolvedValue({ data: undefined });

    await giveStaffRole("st-1", { role_id: "r-1", scope: "all" });
    await changeStaffRoleScope("st-1", "held-1", { scope: "assigned" });
    await removeStaffRole("st-1", "held-1");

    expect(mockPost).toHaveBeenCalledWith("/staff/st-1/roles", { role_id: "r-1", scope: "all" });
    expect(mockPatch).toHaveBeenCalledWith("/staff/st-1/roles/held-1", { scope: "assigned" });
    expect(mockDelete).toHaveBeenCalledWith("/staff/st-1/roles/held-1");
  });
});
