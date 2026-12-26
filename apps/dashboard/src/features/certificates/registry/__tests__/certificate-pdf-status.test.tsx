import { screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";

import {
  asUser,
  openScreen,
  refusal,
  renderScreen,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import { downloadFile } from "@/lib/helpers";
import type * as Helpers from "@/lib/helpers";
import { ApiError, type IssuedCertificate } from "@/services";
import {
  DOCUMENT_ID,
  JOB_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import {
  CERTIFICATE_ID,
  issuedCertificate,
  newCertificate,
  renderJob,
  renderJobWithout,
  SERIAL,
} from "@/services/modules/certificate-registry/__tests__/certificate-registry-fixtures";
import {
  CERTIFICATE_RENDER_JOBS_KEY,
  CERTIFICATE_RENDER_LIMIT_MS,
} from "@/services/modules/certificate-registry/certificate-registry-constant";

import { CertificatePdfStatus } from "../certificate-pdf-status";
import {
  fetchCertificateDownloadUrl,
  fetchJob,
  REGISTRY_VIEWER,
  renderCertificate,
  stubRegistry,
} from "./registry-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>(
      "../../templates/__tests__/certificates-services-mock",
    )
    .certificatesServicesMock(),
);
jest.mock("@/lib/helpers", () => ({
  ...jest.requireActual<typeof Helpers>("@/lib/helpers"),
  downloadFile: jest.fn(),
}));

const DOWNLOAD = `Download ${SERIAL}`;
const RETRY = `Retry the PDF of ${SERIAL}`;
const CHECK_AGAIN = `Check the PDF of ${SERIAL} again`;

const LONG_AGO = new Date(Date.now() - CERTIFICATE_RENDER_LIMIT_MS - 60_000).toISOString();

const pollError = (status: number) =>
  new ApiError({ code: "refused", message: "Refused.", status, url: "/jobs" });

/** As if this tab had started `JOB_ID` for `id`. */
function rememberJob(id: string) {
  window.sessionStorage.setItem(CERTIFICATE_RENDER_JOBS_KEY, JSON.stringify({ [id]: JOB_ID }));
}

const show = (certificate: IssuedCertificate) =>
  renderScreen(<CertificatePdfStatus certificate={certificate} />);

beforeEach(() => {
  stubRegistry();
});

describe("a stored PDF", () => {
  it("downloads through its signed link, asking about no job", async () => {
    rememberJob(CERTIFICATE_ID);
    const user = await show(issuedCertificate());

    await user.click(screen.getByRole("button", { name: DOWNLOAD }));

    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalledWith("https://files.test/a.pdf");
    });
    expect(fetchCertificateDownloadUrl).toHaveBeenCalledWith(CERTIFICATE_ID);
    expect(fetchJob).not.toHaveBeenCalled();
  });

  it("says when the link can't be had", async () => {
    fetchCertificateDownloadUrl.mockRejectedValue(new Error("offline"));
    const user = await show(issuedCertificate());

    await user.click(screen.getByRole("button", { name: DOWNLOAD }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("The PDF couldn't be downloaded.");
    });
  });
});

describe("a PDF this tab asked for", () => {
  it("is being prepared while the job runs, with nothing to download", async () => {
    rememberJob(CERTIFICATE_ID);
    fetchJob.mockResolvedValue(renderJob({ status: "running", result: null }));
    await show(newCertificate());

    expect(await screen.findByText("Preparing PDF")).toBeInTheDocument();
    expect(fetchJob).toHaveBeenCalledWith(JOB_ID);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    ["the certificate", CERTIFICATE_ID],
    ["the document of a bulk issue", DOCUMENT_ID],
  ])("can be downloaded once the job tracked for %s has made it", async (_label, id) => {
    rememberJob(id);
    await show(newCertificate());

    expect(await screen.findByRole("button", { name: DOWNLOAD })).toBeInTheDocument();
  });

  it("offers Retry when the job left it out, and follows the new job", async () => {
    rememberJob(CERTIFICATE_ID);
    fetchJob.mockImplementation((id) =>
      Promise.resolve(id === JOB_ID ? renderJobWithout(CERTIFICATE_ID) : renderJob({ id })),
    );
    renderCertificate.mockResolvedValue({ certificate: newCertificate(), jobId: "job-2" });
    const user = await show(newCertificate());

    await user.click(await screen.findByRole("button", { name: RETRY }));

    expect(await screen.findByRole("button", { name: DOWNLOAD })).toBeInTheDocument();
    expect(renderCertificate).toHaveBeenCalledWith(CERTIFICATE_ID);
  });

  it("shows a fixed message for a job that broke, never its own error", async () => {
    rememberJob(CERTIFICATE_ID);
    fetchJob.mockResolvedValue(
      renderJob({ status: "failed", result: null, error: "Traceback: boto3" }),
    );
    await show(newCertificate());

    expect(await screen.findByText("PDF not made")).toBeInTheDocument();
    expect(screen.queryByText(/Traceback/)).not.toBeInTheDocument();
  });

  it.each([
    ["killed while it ran", "running", LONG_AGO],
    ["never taken by a worker", "queued", null],
  ] as const)(
    "offers Retry for a job %s, however new the certificate",
    async (_label, status, startedAt) => {
      rememberJob(CERTIFICATE_ID);
      fetchJob.mockResolvedValue(
        renderJob({ status, result: null, created_at: LONG_AGO, started_at: startedAt }),
      );
      await show(newCertificate());

      expect(await screen.findByRole("button", { name: RETRY })).toBeInTheDocument();
    },
  );

  it("is being prepared while a new job runs for an old certificate", async () => {
    rememberJob(CERTIFICATE_ID);
    fetchJob.mockResolvedValue(renderJob({ status: "running", result: null }));
    const { refetchAll } = await openScreen(
      <CertificatePdfStatus certificate={issuedCertificate({ has_pdf: false })} />,
    );
    await refetchAll();

    expect(fetchJob).toHaveBeenCalled();
    expect(screen.getByText("Preparing PDF")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: RETRY })).not.toBeInTheDocument();
  });

  it("says when an image of the template can't be read, in words of its own", async () => {
    rememberJob(CERTIFICATE_ID);
    fetchJob.mockResolvedValue(renderJobWithout(CERTIFICATE_ID, "image_unavailable"));
    await show(newCertificate());

    expect(await screen.findByText(/An image in its template.*can't be read/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: RETRY })).toBeInTheDocument();
    expect(screen.queryByText(/image_unavailable/)).not.toBeInTheDocument();
  });

  it("prints no reason for any other failure", async () => {
    rememberJob(CERTIFICATE_ID);
    fetchJob.mockResolvedValue(renderJobWithout(CERTIFICATE_ID));
    await show(newCertificate());

    expect(await screen.findByText("PDF not made")).toBeInTheDocument();
    expect(screen.queryByText(/An image in its template|render_failed/)).not.toBeInTheDocument();
  });

  it("offers no Retry to someone who can't issue", async () => {
    asUser(REGISTRY_VIEWER);
    rememberJob(CERTIFICATE_ID);
    fetchJob.mockResolvedValue(renderJobWithout(CERTIFICATE_ID));
    await show(newCertificate());

    expect(await screen.findByText("PDF not made")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: RETRY })).not.toBeInTheDocument();
  });

  it("shows why a retry was refused", async () => {
    rememberJob(CERTIFICATE_ID);
    fetchJob.mockResolvedValue(renderJobWithout(CERTIFICATE_ID));
    renderCertificate.mockRejectedValue(refusal("file_id", "Its PDF is already stored."));
    const user = await show(newCertificate());

    await user.click(await screen.findByRole("button", { name: RETRY }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Its PDF is already stored.");
    });
  });

  it("can be checked again when the watch was interrupted", async () => {
    rememberJob(CERTIFICATE_ID);
    fetchJob.mockRejectedValueOnce(new Error("offline"));
    const user = await show(newCertificate());

    await user.click(await screen.findByRole("button", { name: CHECK_AGAIN }));

    expect(await screen.findByRole("button", { name: DOWNLOAD })).toBeInTheDocument();
  });
});

describe("a PDF somebody else asked for", () => {
  it("is being prepared while a job can still be running", async () => {
    await show(newCertificate());

    expect(screen.getByText("Preparing PDF")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: CHECK_AGAIN })).toBeInTheDocument();
    expect(fetchJob).not.toHaveBeenCalled();
  });

  it("offers Retry once no job can be", async () => {
    await show(issuedCertificate({ has_pdf: false }));

    expect(screen.getByRole("button", { name: RETRY })).toBeInTheDocument();
  });

  it.each([403, 404])("offers Retry when reading the job is refused with a %d", async (status) => {
    rememberJob(CERTIFICATE_ID);
    fetchJob.mockRejectedValue(pollError(status));
    await show(issuedCertificate({ has_pdf: false }));

    expect(await screen.findByRole("button", { name: RETRY })).toBeInTheDocument();
  });

  it("offers only another check when the job couldn't be read for now", async () => {
    rememberJob(CERTIFICATE_ID);
    fetchJob.mockRejectedValue(pollError(503));
    await show(issuedCertificate({ has_pdf: false }));

    expect(await screen.findByRole("button", { name: CHECK_AGAIN })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: RETRY })).not.toBeInTheDocument();
  });
});
