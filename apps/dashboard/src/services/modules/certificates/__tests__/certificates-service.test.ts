import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  certificateDraft,
  certificateSettings,
  certificateTemplate,
  certificateTemplateRow,
  OTHER_TEMPLATE_ID,
  TEMPLATE_ID,
} from "./certificates-fixtures";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockDelete = jest.fn();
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
      delete: mockDelete,
      refresh: jest.fn(),
      downloadBlob: mockDownloadBlob,
    })),
  };
});

function page(data: unknown[], number = 1, totalPages = 1) {
  return {
    data,
    meta: {
      pagination: {
        page: number,
        page_size: 100,
        total_count: data.length,
        total_pages: totalPages,
      },
    },
  };
}

const DETAIL = `/document-templates/${TEMPLATE_ID}`;

describe("certificates-service", () => {
  beforeEach(() => {
    jest.resetModules();
    for (const mock of [mockGet, mockPost, mockPatch, mockDelete, mockDownloadBlob]) {
      mock.mockReset();
    }
  });

  it("reads a page of templates with every filter under the API's name", async () => {
    const { fetchTemplatePage } = await import("../certificates-service");
    mockGet.mockResolvedValue(page([certificateTemplateRow()]));

    await fetchTemplatePage({
      page: 2,
      pageSize: 25,
      ordering: "-updated_at",
      search: "leaving",
      status: "active",
      category: "custom",
      subjectType: "staff",
    });

    expect(mockGet).toHaveBeenCalledWith(
      "/document-templates",
      expect.objectContaining({
        query: {
          page: 2,
          page_size: 25,
          ordering: "-updated_at",
          search: "leaving",
          status: "active",
          category: "custom",
          subject_type: "staff",
        },
      }),
    );
  });

  it("reads one template", async () => {
    const { fetchTemplate } = await import("../certificates-service");
    mockGet.mockResolvedValue({ data: certificateTemplate() });

    await expect(fetchTemplate(TEMPLATE_ID)).resolves.toEqual(certificateTemplate());
    expect(mockGet.mock.calls[0]?.[0]).toBe(DETAIL);
  });

  it("finds the version in use in the same language, on whichever page it is", async () => {
    const { fetchActiveVersion } = await import("../certificates-service");
    const urdu = certificateTemplateRow({ status: "active", locale: "ur" });
    const english = certificateTemplateRow({
      id: OTHER_TEMPLATE_ID,
      status: "active",
      locale: "en",
    });
    mockGet.mockResolvedValueOnce(page([urdu], 1, 2)).mockResolvedValueOnce(page([english], 2, 2));

    await expect(fetchActiveVersion({ code: "character", locale: "en" })).resolves.toEqual(english);
    expect(mockGet).toHaveBeenNthCalledWith(
      1,
      "/document-templates",
      expect.objectContaining({
        query: expect.objectContaining({ code: "character", status: "active" }) as unknown,
      }),
    );
  });

  it("finds no version in use when only another language has one", async () => {
    const { fetchActiveVersion } = await import("../certificates-service");
    mockGet.mockResolvedValue(page([certificateTemplateRow({ status: "active", locale: "ur" })]));

    await expect(fetchActiveVersion({ code: "character", locale: "" })).resolves.toBeNull();
  });

  it("creates a template with a POST and saves a draft with a PATCH", async () => {
    const { createTemplate, updateTemplate } = await import("../certificates-service");
    const { buildTemplateContent, buildTemplateInput, templateToFormValues } =
      await import("../certificates-helper");
    const values = templateToFormValues(certificateTemplate());
    mockPost.mockResolvedValue({ data: certificateTemplate() });
    mockPatch.mockResolvedValue({ data: certificateTemplate() });

    await createTemplate(buildTemplateInput(values, []));
    await updateTemplate(TEMPLATE_ID, buildTemplateContent(values, []));

    const [created] = mockPost.mock.calls as unknown[][];
    const [updated] = mockPatch.mock.calls as unknown[][];
    expect(created?.slice(0, 2)).toEqual(["/document-templates", buildTemplateInput(values, [])]);
    expect(updated?.slice(0, 2)).toEqual([DETAIL, buildTemplateContent(values, [])]);
  });

  it("posts to the activate and new-version actions, and deletes to deactivate", async () => {
    const { activateTemplate, deactivateTemplate, startNewVersion } =
      await import("../certificates-service");
    mockPost.mockResolvedValue({ data: certificateTemplate() });
    mockDelete.mockResolvedValue(undefined);

    await activateTemplate(TEMPLATE_ID);
    await startNewVersion(TEMPLATE_ID);
    await deactivateTemplate(TEMPLATE_ID);

    expect(mockPost.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      `${DETAIL}:activate`,
      `${DETAIL}:new-version`,
    ]);
    expect(mockDelete.mock.calls[0]?.[0]).toBe(DETAIL);
  });

  it("asks for the preview PDF with a POST", async () => {
    const { previewTemplate } = await import("../certificates-service");
    const pdf = new Blob(["%PDF"]);
    mockDownloadBlob.mockResolvedValue(pdf);

    await expect(previewTemplate(TEMPLATE_ID)).resolves.toBe(pdf);
    expect(mockDownloadBlob).toHaveBeenCalledWith(`${DETAIL}:preview`, { method: "POST" });
  });

  it("reads the starters and the merge fields from their own endpoints", async () => {
    const { fetchMergeFields, fetchStarters } = await import("../certificates-service");
    mockGet.mockResolvedValue({ data: [] });

    await fetchStarters();
    await fetchMergeFields();

    expect(mockGet.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      "/document-template-starters",
      "/certificate-merge-fields",
    ]);
  });

  it("reads every page of the approver roles from the certificates endpoint", async () => {
    const { fetchApproverRoles } = await import("../certificates-service");
    const first = { id: "r1", name: "Principal" };
    const second = { id: "r2", name: "Registrar" };
    mockGet.mockResolvedValueOnce(page([first], 1, 2)).mockResolvedValueOnce(page([second], 2, 2));

    await expect(fetchApproverRoles()).resolves.toEqual([first, second]);
    expect(mockGet.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      "/document-templates/approver-roles",
      "/document-templates/approver-roles",
    ]);
  });

  it("collects every active template, by name", async () => {
    const { fetchActiveTemplates } = await import("../certificates-service");
    const first = certificateTemplateRow({ status: "active" });
    const second = certificateTemplateRow({ id: OTHER_TEMPLATE_ID, status: "active" });
    mockGet.mockResolvedValueOnce(page([first], 1, 2)).mockResolvedValueOnce(page([second], 2, 2));

    await expect(fetchActiveTemplates()).resolves.toEqual([first, second]);
    expect(mockGet).toHaveBeenCalledWith(
      "/document-templates",
      expect.objectContaining({
        query: expect.objectContaining({ status: "active", ordering: "name" }) as unknown,
      }),
    );
  });

  it("asks for an AI draft and says when the school is near its limit", async () => {
    const { draftTemplateWithAi } = await import("../certificates-service");
    const draft = certificateDraft();
    const input = {
      category: "custom",
      subject_type: "student",
      locale: "ur",
      instructions: "A leaving certificate",
    } as const;
    mockPost.mockResolvedValueOnce({ data: draft, meta: { budget_warning: true } });
    mockPost.mockResolvedValueOnce({ data: draft, meta: {} });

    await expect(draftTemplateWithAi(input)).resolves.toEqual({ draft, budgetWarning: true });
    await expect(draftTemplateWithAi(input)).resolves.toEqual({ draft, budgetWarning: false });
    expect(mockPost).toHaveBeenCalledWith("/document-templates:draft-with-ai", input);
  });

  it("reads and saves the school's certificate settings", async () => {
    const { fetchCertificateSettings, updateCertificateSettings } =
      await import("../certificates-service");
    const saved = certificateSettings({ tc_requires_clear_dues: false });
    mockGet.mockResolvedValue({ data: certificateSettings() });
    mockPatch.mockResolvedValue({ data: saved });

    await expect(fetchCertificateSettings()).resolves.toEqual(certificateSettings());
    await expect(updateCertificateSettings({ tc_requires_clear_dues: false })).resolves.toEqual(
      saved,
    );
    expect(mockGet).toHaveBeenCalledWith("/certificate-settings");
    expect(mockPatch).toHaveBeenCalledWith("/certificate-settings", {
      tc_requires_clear_dues: false,
    });
  });
});
