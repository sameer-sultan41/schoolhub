import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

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
      downloadBlob: jest.fn(),
    })),
  };
});

const PAGE = {
  data: [{ id: "a1" }],
  meta: { pagination: { next_cursor: null, previous_cursor: null, page_size: 25 } },
};

describe("announcements-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
    mockPatch.mockReset();
    mockDelete.mockReset();
  });

  it("listAnnouncements GETs the list with the filters mapped to their query names", async () => {
    const { listAnnouncements } = await import("../announcements-service");
    mockGet.mockResolvedValue(PAGE);

    await listAnnouncements({
      status: "draft",
      audienceType: "class",
      campusId: "c1",
      search: "sports",
      ordering: "-created_at",
      pageSize: 25,
    });

    expect(mockGet).toHaveBeenCalledWith(
      "/announcements",
      expect.objectContaining({
        query: {
          status: "draft",
          audience_type: "class",
          campus_id: "c1",
          search: "sports",
          ordering: "-created_at",
          page_size: 25,
        },
      }),
    );
  });

  it("listAnnouncements sends no empty filter", async () => {
    const { listAnnouncements } = await import("../announcements-service");
    mockGet.mockResolvedValue(PAGE);

    await listAnnouncements({ search: "", campusId: undefined, pageSize: 25 });

    expect(mockGet).toHaveBeenCalledWith(
      "/announcements",
      expect.objectContaining({ query: { page_size: 25 } }),
    );
  });

  it("fetchAnnouncement GETs the detail path", async () => {
    const { fetchAnnouncement } = await import("../announcements-service");
    mockGet.mockResolvedValue({ data: { id: "a1" } });

    await fetchAnnouncement("a1");

    expect(mockGet).toHaveBeenCalledWith("/announcements/a1");
  });

  it("createAnnouncement POSTs the body as given", async () => {
    const { createAnnouncement } = await import("../announcements-service");
    mockPost.mockResolvedValue({ data: { id: "a1" } });
    const body = {
      title: "Sports day",
      body: "Friday",
      audience_type: "class" as const,
      audience_filter: { class_ids: ["k1"] },
    };

    await createAnnouncement(body);

    expect(mockPost).toHaveBeenCalledWith("/announcements", body);
  });

  it("updateAnnouncement PATCHes the detail path, keeping null and dropping undefined", async () => {
    const { updateAnnouncement } = await import("../announcements-service");
    mockPatch.mockResolvedValue({ data: { id: "a1" } });

    await updateAnnouncement("a1", { title: "New", campus_id: null, expires_at: undefined });

    expect(mockPatch).toHaveBeenCalledWith("/announcements/a1", { title: "New", campus_id: null });
  });

  it("deleteAnnouncement DELETEs the detail path", async () => {
    const { deleteAnnouncement } = await import("../announcements-service");
    mockDelete.mockResolvedValue({ data: null });

    await deleteAnnouncement("a1");

    expect(mockDelete).toHaveBeenCalledWith("/announcements/a1");
  });

  it("publishAnnouncement POSTs the publish colon-action", async () => {
    const { publishAnnouncement } = await import("../announcements-service");
    mockPost.mockResolvedValue({ data: { id: "a1" } });

    await publishAnnouncement("a1");

    expect(mockPost).toHaveBeenCalledWith("/announcements/a1:publish");
  });
});
