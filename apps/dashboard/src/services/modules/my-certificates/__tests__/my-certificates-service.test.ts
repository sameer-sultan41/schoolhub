import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { numberedPage } from "@/test-fixtures/list-screen";
import { AYESHA_ID } from "@/test-fixtures/portal";
import {
  BONAFIDE_ID,
  certificateOption,
  ISSUED_ID,
  issuedToMe,
  myCertificate,
  REQUEST_ID,
} from "./my-certificates-fixtures";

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
      downloadBlob: jest.fn(),
    })),
  };
});

/** One answer of a page-numbered list, as `ApiClient.get` returns it. */
function answer<T>(items: T[], page = 1, totalPages = 1) {
  return {
    data: items,
    meta: { pagination: numberedPage(items, { page, totalPages }).pagination },
  };
}

describe("my-certificates-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
  });

  it("reads every page of one student's certificates", async () => {
    const { fetchMyCertificates } = await import("../my-certificates-service");
    mockGet
      .mockResolvedValueOnce(answer([myCertificate()], 1, 2))
      .mockResolvedValueOnce(answer([issuedToMe()], 2, 2));

    await expect(fetchMyCertificates(AYESHA_ID)).resolves.toEqual([myCertificate(), issuedToMe()]);
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(mockGet).toHaveBeenLastCalledWith("/my-certificates", {
      query: { student: AYESHA_ID, page_size: 100, page: 2 },
    });
  });

  it("reads what can be asked for, for that student", async () => {
    const { fetchMyCertificateOptions } = await import("../my-certificates-service");
    mockGet.mockResolvedValue(answer([certificateOption()]));

    await expect(fetchMyCertificateOptions(AYESHA_ID)).resolves.toEqual([certificateOption()]);
    expect(mockGet).toHaveBeenCalledWith("/my-certificates:options", {
      query: { student: AYESHA_ID, page_size: 100, page: 1 },
    });
  });

  it("asks for a certificate", async () => {
    const { requestMyCertificate } = await import("../my-certificates-service");
    mockPost.mockResolvedValue({ data: myCertificate() });
    const body = { student_id: AYESHA_ID, template_id: BONAFIDE_ID, purpose: "", manual: {} };

    await expect(requestMyCertificate(body)).resolves.toEqual(myCertificate());
    expect(mockPost).toHaveBeenCalledWith("/my-certificates", body);
  });

  it("cancels a request", async () => {
    const { cancelMyCertificate } = await import("../my-certificates-service");
    const cancelled = myCertificate({ status: "cancelled" });
    mockPost.mockResolvedValue({ data: cancelled });

    await expect(cancelMyCertificate(REQUEST_ID)).resolves.toEqual(cancelled);
    expect(mockPost).toHaveBeenCalledWith(`/my-certificates/${REQUEST_ID}:cancel`);
  });

  it("reads the PDF's signed link", async () => {
    const { fetchMyCertificateDownloadUrl } = await import("../my-certificates-service");
    mockGet.mockResolvedValue({ data: { download_url: "https://signed.test/c.pdf" } });

    await expect(fetchMyCertificateDownloadUrl(ISSUED_ID)).resolves.toBe(
      "https://signed.test/c.pdf",
    );
    expect(mockGet).toHaveBeenCalledWith(`/my-certificates/${ISSUED_ID}:download`);
  });
});
