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

function page(ids: string[], nextCursor: string | null) {
  return {
    data: ids.map((id) => ({ id })),
    meta: { pagination: { next_cursor: nextCursor, previous_cursor: null, page_size: 100 } },
  };
}

describe("notification-templates-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
    mockPatch.mockReset();
    mockDelete.mockReset();
  });

  it("listTemplateOverrides follows the cursor at page_size 100 and joins the pages", async () => {
    const { listTemplateOverrides } = await import("../notification-templates-service");
    mockGet.mockResolvedValueOnce(page(["t1"], "c2")).mockResolvedValueOnce(page(["t2"], null));

    const rows = await listTemplateOverrides();

    expect(rows.map((row) => row.id)).toEqual(["t1", "t2"]);
    expect(mockGet).toHaveBeenNthCalledWith(
      1,
      "/notification-templates",
      expect.objectContaining({ query: { page_size: 100 } }),
    );
    expect(mockGet).toHaveBeenNthCalledWith(
      2,
      "/notification-templates",
      expect.objectContaining({ query: { page_size: 100, cursor: "c2" } }),
    );
  });

  it("listTemplateOverrides throws past TEMPLATE_OVERRIDES_MAX_PAGES instead of truncating", async () => {
    const { listTemplateOverrides } = await import("../notification-templates-service");
    const { TEMPLATE_OVERRIDES_MAX_PAGES } = await import("../notification-templates-constant");
    mockGet.mockResolvedValue(page(["t"], "more"));

    await expect(listTemplateOverrides()).rejects.toThrow(/partial/);
    expect(mockGet).toHaveBeenCalledTimes(TEMPLATE_OVERRIDES_MAX_PAGES);
  });

  it("listPlatformTemplates GETs the defaults action", async () => {
    const { listPlatformTemplates } = await import("../notification-templates-service");
    mockGet.mockResolvedValue({ data: [] });

    await listPlatformTemplates();

    expect(mockGet).toHaveBeenCalledWith("/notification-templates:defaults");
  });

  it("createTemplateOverride POSTs the body as given", async () => {
    const { createTemplateOverride } = await import("../notification-templates-service");
    mockPost.mockResolvedValue({ data: { id: "t1" } });
    const body = {
      code: "communication.notice-published",
      channel: "sms" as const,
      locale: "en",
      name: "A formal notice has been published.",
      subject: null,
      body: "Notice {{ notice.title }}",
      is_active: true,
    };

    await createTemplateOverride(body);

    expect(mockPost).toHaveBeenCalledWith("/notification-templates", body);
  });

  it("updateTemplateOverride PATCHes the detail path without undefined fields", async () => {
    const { updateTemplateOverride } = await import("../notification-templates-service");
    mockPatch.mockResolvedValue({ data: { id: "t1" } });

    await updateTemplateOverride("t1", { is_active: false, body: undefined });

    expect(mockPatch).toHaveBeenCalledWith("/notification-templates/t1", { is_active: false });
  });

  it("deleteTemplateOverride DELETEs the detail path", async () => {
    const { deleteTemplateOverride } = await import("../notification-templates-service");
    mockDelete.mockResolvedValue({ data: null });

    await deleteTemplateOverride("t1");

    expect(mockDelete).toHaveBeenCalledWith("/notification-templates/t1");
  });

  it("previewTemplateOverride POSTs the preview colon-action", async () => {
    const { previewTemplateOverride } = await import("../notification-templates-service");
    mockPost.mockResolvedValue({ data: { subject: null, body: "x" } });

    await previewTemplateOverride("t1");

    expect(mockPost).toHaveBeenCalledWith("/notification-templates/t1:preview");
  });
});
