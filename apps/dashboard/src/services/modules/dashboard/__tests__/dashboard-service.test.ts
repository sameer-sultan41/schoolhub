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

function rows(count: number) {
  return Array.from({ length: count }, (_, index) => ({ id: `id-${String(index)}` }));
}

describe("DashboardService", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
    mockPatch.mockReset();
  });

  describe("fetchDashboardOverview", () => {
    it("reads all six counts from the server's own total_count — never drains a list to count it", async () => {
      const { fetchDashboardOverview } = await import("../dashboard-service");
      const totalCountByPath: Record<string, number> = {
        "/students": 1280,
        "/staff": 97,
        "/classes": 12,
        "/sections": 34,
        "/subjects": 8,
        "/campuses": 3,
      };
      mockGet.mockImplementation((path: string) => {
        const total_count = totalCountByPath[path];
        return Promise.resolve({
          data: rows(1),
          meta: { pagination: { page: 1, page_size: 1, total_count, total_pages: total_count } },
        });
      });

      const overview = await fetchDashboardOverview({ includeStudents: true });

      expect(overview).toEqual({
        students: 1280,
        staff: 97,
        classes: 12,
        sections: 34,
        subjects: 8,
        campuses: 3,
      });
      for (const path of Object.keys(totalCountByPath)) {
        expect(mockGet).toHaveBeenCalledWith(path, { query: { page_size: 1 } });
      }
    });

    it("reports a head count as null rather than a fabricated zero when the endpoint omits a total", async () => {
      const { fetchDashboardOverview } = await import("../dashboard-service");
      mockGet.mockImplementation((path: string) => {
        if (path === "/students") {
          // A cursor envelope with no total_count at all — counting is opt-in per
          // cursor endpoint.
          return Promise.resolve({
            data: rows(1),
            meta: { pagination: { next_cursor: null, previous_cursor: null, page_size: 1 } },
          });
        }
        return Promise.resolve({ data: rows(0), meta: {} });
      });

      const overview = await fetchDashboardOverview({ includeStudents: true });

      expect(overview.students).toBeNull();
    });

    it("reports a head count as null when the server reports total_count as null itself", async () => {
      const { fetchDashboardOverview } = await import("../dashboard-service");
      mockGet.mockImplementation((path: string) => {
        if (path === "/staff") {
          // The total_count key is present (so this isn't the no-key cursor case
          // above) but its value is explicitly null — still never a fabricated zero.
          return Promise.resolve({
            data: rows(1),
            meta: { pagination: { page: 1, page_size: 1, total_count: null } },
          });
        }
        return Promise.resolve({
          data: rows(1),
          meta: { pagination: { page: 1, page_size: 1, total_count: 1 } },
        });
      });

      const overview = await fetchDashboardOverview({ includeStudents: true });

      expect(overview.staff).toBeNull();
    });
  });

  describe("fetchDashboardOverview without student access", () => {
    it("never asks for /students, which would refuse and lose the other counts", async () => {
      const { fetchDashboardOverview } = await import("../dashboard-service");
      mockGet.mockImplementation((path: string) =>
        path === "/students"
          ? Promise.reject(new Error("forbidden"))
          : Promise.resolve({ data: rows(1), meta: { pagination: { total_count: 7 } } }),
      );

      const overview = await fetchDashboardOverview({ includeStudents: false });

      expect(overview).toEqual({
        students: null,
        staff: 7,
        classes: 7,
        sections: 7,
        subjects: 7,
        campuses: 7,
      });
      expect(mockGet).not.toHaveBeenCalledWith("/students", expect.anything());
    });
  });

  describe("fetchCampuses", () => {
    it("returns every campus as selectable options, capped at 100", async () => {
      const { fetchCampuses } = await import("../dashboard-service");
      const campuses = [
        { id: "c1", name: "Main Campus" },
        { id: "c2", name: "North Campus" },
      ];
      mockGet.mockResolvedValue({ data: campuses, meta: {} });

      const result = await fetchCampuses();

      expect(mockGet).toHaveBeenCalledWith("/campuses", { query: { page_size: 100 } });
      expect(result).toEqual(campuses);
    });

    it("narrows to the active campuses when asked", async () => {
      const { fetchCampuses } = await import("../dashboard-service");
      mockGet.mockResolvedValue({ data: [], meta: {} });

      await fetchCampuses({ isActive: true });

      expect(mockGet).toHaveBeenCalledWith("/campuses", {
        query: { page_size: 100, is_active: true },
      });
    });
  });

  describe("fetchDepartments", () => {
    it("returns every department as selectable options, capped at 100", async () => {
      const { fetchDepartments } = await import("../dashboard-service");
      const departments = [
        { id: "d1", name: "Academics" },
        { id: "d2", name: "Administration" },
      ];
      mockGet.mockResolvedValue({ data: departments, meta: {} });

      const result = await fetchDepartments();

      expect(mockGet).toHaveBeenCalledWith("/departments", { query: { page_size: 100 } });
      expect(result).toEqual(departments);
    });
  });

  describe("fetchDesignations", () => {
    it("returns every designation as selectable options, capped at 100", async () => {
      const { fetchDesignations } = await import("../dashboard-service");
      const designations = [
        { id: "des1", name: "Head Teacher" },
        { id: "des2", name: "Assistant Teacher" },
      ];
      mockGet.mockResolvedValue({ data: designations, meta: {} });

      const result = await fetchDesignations();

      expect(mockGet).toHaveBeenCalledWith("/designations", { query: { page_size: 100 } });
      expect(result).toEqual(designations);
    });

    it("asks for the active ones only with isActive", async () => {
      const { fetchDesignations } = await import("../dashboard-service");
      mockGet.mockResolvedValue({ data: [], meta: {} });

      await fetchDesignations({ isActive: true });

      expect(mockGet).toHaveBeenCalledWith("/designations", {
        query: { page_size: 100, is_active: true },
      });
    });
  });
});
