import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockDownloadBlob = jest.fn();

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
      downloadBlob: mockDownloadBlob,
    })),
  };
});

const PAGE = {
  data: [{ id: "x1" }],
  meta: { pagination: { next_cursor: null, previous_cursor: null, page_size: 20 } },
};

describe("notices-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
    mockPatch.mockReset();
    mockDownloadBlob.mockReset();
  });

  it("listNotices GETs the list path with the guardian-readable filters", async () => {
    const { listNotices } = await import("../notices-service");
    mockGet.mockResolvedValue(PAGE);

    await listNotices({ noticeType: "urgent", requiresAcknowledgment: true, pageSize: 20 });

    expect(mockGet).toHaveBeenCalledWith(
      "/notices",
      expect.objectContaining({
        query: { notice_type: "urgent", requires_acknowledgment: true, page_size: 20 },
      }),
    );
  });

  it("listMyNotices GETs the caller's own notices with the page size", async () => {
    const { listMyNotices } = await import("../notices-service");
    mockGet.mockResolvedValue(PAGE);

    await listMyNotices({ pageSize: 20 });

    expect(mockGet).toHaveBeenCalledWith(
      "/my-notices",
      expect.objectContaining({ query: { page_size: 20 } }),
    );
  });

  it("fetchMyNotice GETs one of the caller's own notices", async () => {
    const { fetchMyNotice } = await import("../notices-service");
    mockGet.mockResolvedValue({ data: { id: "n1" } });

    await expect(fetchMyNotice("n1")).resolves.toEqual({ id: "n1" });
    expect(mockGet).toHaveBeenCalledWith("/my-notices/n1");
  });

  it("listNotices sends the staff filters, search and ordering", async () => {
    const { listNotices } = await import("../notices-service");
    mockGet.mockResolvedValue(PAGE);

    await listNotices({
      status: "pending_approval",
      requiresAcknowledgment: false,
      search: "exam",
      ordering: "-created_at",
      cursor: "c2",
      pageSize: 25,
    });

    expect(mockGet).toHaveBeenCalledWith(
      "/notices",
      expect.objectContaining({
        query: {
          status: "pending_approval",
          requires_acknowledgment: false,
          search: "exam",
          ordering: "-created_at",
          cursor: "c2",
          page_size: 25,
        },
      }),
    );
  });

  it("fetchNotice GETs the detail path", async () => {
    const { fetchNotice } = await import("../notices-service");
    mockGet.mockResolvedValue({ data: { id: "n1" } });

    await fetchNotice("n1");

    expect(mockGet).toHaveBeenCalledWith("/notices/n1");
  });

  it("acknowledgeNotice POSTs the acknowledge colon-action", async () => {
    const { acknowledgeNotice } = await import("../notices-service");
    mockPost.mockResolvedValue({ data: undefined });

    await acknowledgeNotice("n1");

    expect(mockPost).toHaveBeenCalledWith("/notices/n1:acknowledge");
  });

  it("createNotice POSTs the body as given", async () => {
    const { createNotice } = await import("../notices-service");
    mockPost.mockResolvedValue({ data: { id: "n1" } });
    const body = { title: "Exams", body: "Week 3", notice_type: "circular" as const };

    await createNotice(body);

    expect(mockPost).toHaveBeenCalledWith("/notices", body);
  });

  it("updateNotice PATCHes the detail path, keeping null and dropping undefined", async () => {
    const { updateNotice } = await import("../notices-service");
    mockPatch.mockResolvedValue({ data: { id: "n1" } });

    await updateNotice("n1", { title: "Exams", valid_until: null, body: undefined });

    expect(mockPatch).toHaveBeenCalledWith("/notices/n1", { title: "Exams", valid_until: null });
  });

  it.each([
    ["submitNotice", "/notices/n1:submit"],
    ["publishNotice", "/notices/n1:publish"],
    ["returnNoticeToDraft", "/notices/n1:return-to-draft"],
  ] as const)("%s POSTs %s", async (name, path) => {
    const service = await import("../notices-service");
    mockPost.mockResolvedValue({ data: { id: "n1" } });

    await service[name]("n1");

    expect(mockPost).toHaveBeenCalledWith(path);
  });

  it("downloadNotice streams the nested download path", async () => {
    const { downloadNotice } = await import("../notices-service");
    const blob = new Blob(["%PDF"]);
    mockDownloadBlob.mockResolvedValue(blob);

    await expect(downloadNotice("n1")).resolves.toBe(blob);
    expect(mockDownloadBlob).toHaveBeenCalledWith("/notices/n1/download");
  });
});
