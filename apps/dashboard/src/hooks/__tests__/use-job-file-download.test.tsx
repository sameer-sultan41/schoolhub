import { ApiError } from "@schoolhub/api-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { Services } from "@/services";
import type { BackgroundJobRecord, JobStatus } from "@/services/modules/jobs/jobs-service";

import enMessages from "../../../messages/en.json";
import {
  useJobFileDownload,
  useJobFileWatch,
  type JobFileDownloadMessages,
} from "../use-job-file-download";

jest.mock("@/services", () => ({
  Services: { jobs: { fetchJob: jest.fn(), fetchFileDownloadUrl: jest.fn() } },
  ApiError: jest.requireActual("@schoolhub/api-client").ApiError,
}));

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));

const mockFetchJob = Services.jobs.fetchJob as jest.MockedFunction<typeof Services.jobs.fetchJob>;
const mockFetchFileDownloadUrl = Services.jobs.fetchFileDownloadUrl as jest.MockedFunction<
  typeof Services.jobs.fetchFileDownloadUrl
>;
const mockToastError = toast.error as jest.MockedFunction<typeof toast.error>;
const mockToastSuccess = toast.success as jest.MockedFunction<typeof toast.success>;

const MESSAGES: JobFileDownloadMessages = {
  startFailed: "Could not start.",
  downloadFailed: "Could not download.",
  timedOut: "Taking too long.",
  failed: "The job failed.",
  success: (result) => `Done: ${Number(result?.count)}`,
};

/** What a locale switch hands the hook: a new `messages` object whose strings and `success`
 * identity both differ from `MESSAGES`. */
const CHANGED_MESSAGES: JobFileDownloadMessages = {
  ...MESSAGES,
  failed: "The job failed (changed).",
  success: () => "Done (changed).",
};

function jobRecord(
  id: string,
  status: JobStatus,
  extra: Partial<BackgroundJobRecord> = {},
): BackgroundJobRecord {
  return {
    id,
    job_type: "export.students",
    created_at: "2026-12-20T09:00:00Z",
    started_at: "2026-12-20T09:00:01Z",
    status,
    progress: status === "succeeded" ? 100 : 0,
    result: null,
    error: null,
    ...extra,
  };
}

function succeededJob(id: string, fileId: string, extra: Record<string, unknown> = {}) {
  return jobRecord(id, "succeeded", { result: { result_file_id: fileId, ...extra } });
}

function startReturning(jobId: string) {
  return jest.fn<Promise<{ jobId: string }>, []>().mockResolvedValue({ jobId });
}

/** One client per test, created outside the wrapper — a client built inside it would be
 * replaced on every `rerender` and hide exactly the cache reuse these tests rely on. */
function makeWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </NextIntlClientProvider>
    );
  };
}

function renderDownload<TArgs = void>(start: (args: TArgs) => Promise<{ jobId: string }>) {
  return renderHook(
    ({ hookMessages }: { hookMessages: JobFileDownloadMessages }) =>
      useJobFileDownload<TArgs>({
        module: "students",
        start,
        filename: "export.csv",
        messages: hookMessages,
      }),
    { wrapper: makeWrapper(), initialProps: { hookMessages: MESSAGES } },
  );
}

function spyOnAnchorClick() {
  return jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
}

describe("useJobFileDownload", () => {
  let clickSpy: ReturnType<typeof spyOnAnchorClick>;

  beforeEach(() => {
    jest.useFakeTimers({ advanceTimers: true });
    mockFetchJob.mockReset();
    mockFetchFileDownloadUrl.mockReset();
    mockToastError.mockReset();
    mockToastSuccess.mockReset();
    clickSpy = spyOnAnchorClick();
  });

  afterEach(() => {
    clickSpy.mockRestore();
    jest.useRealTimers();
  });

  it("downloads the result file once and toasts success(result)", async () => {
    mockFetchJob
      .mockResolvedValueOnce(jobRecord("job-1", "running", { progress: 10 }))
      .mockResolvedValue(succeededJob("job-1", "f1", { count: 3 }));
    mockFetchFileDownloadUrl.mockResolvedValue("https://storage.test/f1");
    const { result, rerender } = renderDownload(startReturning("job-1"));

    act(() => {
      result.current.run();
    });
    // The first poll has landed — the next one is the 2s interval away.
    await waitFor(() => {
      expect(result.current.progress).toBe(10);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });

    await waitFor(() => {
      expect(mockToastSuccess).toHaveBeenCalledWith("Done: 3");
    });
    const anchor = clickSpy.mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.href).toBe("https://storage.test/f1");
    expect(anchor.download).toBe("export.csv");

    // New messages after the job succeeded re-run the effect; the job is already handled.
    rerender({ hookMessages: CHANGED_MESSAGES });
    rerender({ hookMessages: MESSAGES });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    expect(mockFetchFileDownloadUrl).toHaveBeenCalledTimes(1);
    expect(mockFetchFileDownloadUrl).toHaveBeenCalledWith("f1");
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(mockToastSuccess).toHaveBeenCalledTimes(1);
  });

  it("never downloads the same job twice, even when a re-render changes the messages", async () => {
    mockFetchJob.mockResolvedValue(succeededJob("job-2", "f2"));
    mockFetchFileDownloadUrl.mockResolvedValue("https://storage.test/f2");
    const { result, rerender } = renderDownload(startReturning("job-2"));

    act(() => {
      result.current.run();
    });
    await waitFor(() => {
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    // A locale switch hands the hook new strings: the effect re-runs, but the job is handled.
    rerender({ hookMessages: CHANGED_MESSAGES });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(mockFetchFileDownloadUrl).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("names the file as it was when the job started", async () => {
    let finish: (job: BackgroundJobRecord) => void = () => {};
    mockFetchJob.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    mockFetchFileDownloadUrl.mockResolvedValue("https://storage.test/f15");
    const start = startReturning("job-15");
    const { result, rerender } = renderHook(
      ({ filename }: { filename: string }) =>
        useJobFileDownload({ module: "library", start, filename, messages: MESSAGES }),
      { wrapper: makeWrapper(), initialProps: { filename: "november.csv" } },
    );
    act(() => {
      result.current.run();
    });
    await waitFor(() => {
      expect(mockFetchJob).toHaveBeenCalled();
    });

    rerender({ filename: "december.csv" });
    finish(succeededJob("job-15", "f15"));

    await waitFor(() => {
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });
    expect((clickSpy.mock.contexts[0] as HTMLAnchorElement).download).toBe("november.csv");
  });

  it("names each file from what its own run was given", async () => {
    mockFetchJob.mockImplementation((id) => Promise.resolve(succeededJob(id, `file-${id}`)));
    mockFetchFileDownloadUrl.mockResolvedValue("https://storage.test/paper");
    const { result } = renderHook(
      () =>
        useJobFileDownload<{ jobId: string; title: string }>({
          module: "exams",
          start: ({ jobId }) => Promise.resolve({ jobId }),
          filename: ({ title }) => `${title}.pdf`,
          messages: MESSAGES,
        }),
      { wrapper: makeWrapper() },
    );
    const names = () =>
      clickSpy.mock.contexts.map((anchor) => (anchor as HTMLAnchorElement).download);

    act(() => {
      result.current.run({ jobId: "job-16", title: "Term test" });
    });
    await waitFor(() => {
      expect(names()).toEqual(["Term test.pdf"]);
    });
    await waitFor(() => {
      expect(result.current.isBusy).toBe(false);
    });

    act(() => {
      result.current.run({ jobId: "job-17", title: "Final exam" });
    });
    await waitFor(() => {
      expect(names()).toEqual(["Term test.pdf", "Final exam.pdf"]);
    });
  });

  it("run() resumes a stalled job instead of starting another", async () => {
    mockFetchJob.mockResolvedValue(jobRecord("job-3", "running"));
    mockFetchFileDownloadUrl.mockResolvedValue("https://storage.test/f3");
    const start = startReturning("job-3");
    const { result } = renderDownload(start);

    act(() => {
      result.current.run();
    });
    await waitFor(() => {
      expect(mockFetchJob).toHaveBeenCalled();
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(120_000);
    });
    await waitFor(() => {
      expect(result.current.isStalled).toBe(true);
    });
    expect(result.current.isBusy).toBe(false);
    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(MESSAGES.timedOut);
    });
    const callsAtStall = mockFetchJob.mock.calls.length;

    // The job finishes server-side while nobody is watching it.
    mockFetchJob.mockResolvedValue(succeededJob("job-3", "f3"));
    act(() => {
      result.current.run();
    });

    await waitFor(() => {
      expect(mockFetchFileDownloadUrl).toHaveBeenCalledWith("f3");
    });
    expect(mockFetchJob.mock.calls.length).toBeGreaterThan(callsAtStall);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("treats a transient poll failure as stalled too: toasts failed, then run() re-checks the same job", async () => {
    mockFetchJob
      .mockRejectedValueOnce(
        new ApiError({ code: "network_error", message: "offline", status: 0, url: "/jobs/job-4" }),
      )
      .mockResolvedValue(jobRecord("job-4", "running"));
    const start = startReturning("job-4");
    const { result } = renderDownload(start);

    act(() => {
      result.current.run();
    });
    await waitFor(() => {
      expect(result.current.isStalled).toBe(true);
    });
    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(MESSAGES.failed);
    });

    act(() => {
      result.current.run();
    });
    await waitFor(() => {
      expect(result.current.isBusy).toBe(true);
    });
    expect(result.current.isStalled).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);
    expect(mockFetchJob.mock.calls.length).toBeGreaterThan(1);
  });

  it("drops a job whose poll the server refused: not stalled, and run() starts a new job", async () => {
    mockFetchJob.mockRejectedValue(
      new ApiError({ code: "not_found", message: "Not found.", status: 404, url: "/jobs/job-r1" }),
    );
    const start = jest
      .fn<Promise<{ jobId: string }>, []>()
      .mockResolvedValueOnce({ jobId: "job-r1" })
      .mockResolvedValueOnce({ jobId: "job-r2" });
    const { result } = renderDownload(start);

    act(() => {
      result.current.run();
    });
    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(MESSAGES.failed);
    });
    expect(result.current.isStalled).toBe(false);
    expect(result.current.isBusy).toBe(false);

    act(() => {
      result.current.run();
    });

    await waitFor(() => {
      expect(start).toHaveBeenCalledTimes(2);
    });
    expect(mockFetchJob).toHaveBeenCalledWith("job-r2");
  });

  it("toasts messages.failed, never the job's raw error, once when the job fails, even if a re-render changes the messages", async () => {
    mockFetchJob.mockResolvedValue(jobRecord("job-5", "failed", { error: "boom" }));
    const { result, rerender } = renderDownload(startReturning("job-5"));

    act(() => {
      result.current.run();
    });
    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(MESSAGES.failed);
    });
    expect(mockToastError).not.toHaveBeenCalledWith("boom");

    rerender({ hookMessages: CHANGED_MESSAGES });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(mockToastError).toHaveBeenCalledTimes(1);
    expect(mockFetchFileDownloadUrl).not.toHaveBeenCalled();
    expect(result.current.isBusy).toBe(false);
  });

  it("toasts messages.failed when a job succeeds without a file", async () => {
    mockFetchJob.mockResolvedValue(jobRecord("job-7", "succeeded"));
    const { result } = renderDownload(startReturning("job-7"));

    act(() => {
      result.current.run();
    });

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(MESSAGES.failed);
    });
    expect(mockFetchFileDownloadUrl).not.toHaveBeenCalled();
    expect(result.current.isBusy).toBe(false);
  });

  it("falls back to messages.failed when a failed job carries no error", async () => {
    mockFetchJob.mockResolvedValue(jobRecord("job-6", "failed"));
    const { result } = renderDownload(startReturning("job-6"));

    act(() => {
      result.current.run();
    });

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(MESSAGES.failed);
    });
  });

  it("toasts messages.startFailed when start rejects with a non-API error", async () => {
    const start = jest.fn<Promise<{ jobId: string }>, []>().mockRejectedValue(new Error("boom"));
    const { result } = renderDownload(start);

    act(() => {
      result.current.run();
    });

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(MESSAGES.startFailed);
    });
    expect(mockFetchJob).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(result.current.isBusy).toBe(false);
    });
  });

  it("toasts the translated API error when start rejects with an ApiError", async () => {
    const apiError = new ApiError({
      code: "permission_denied",
      message: "You don't have permission to do that.",
      status: 403,
      url: "/students-exports",
    });
    const start = jest.fn<Promise<{ jobId: string }>, []>().mockRejectedValue(apiError);
    const { result } = renderDownload(start);

    act(() => {
      result.current.run();
    });

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(enMessages.errors.permission_denied);
    });
  });

  it("toasts the server's reason for the field errorField names", async () => {
    const start = jest.fn<Promise<{ jobId: string }>, []>().mockRejectedValue(
      new ApiError({
        code: "validation_error",
        message: "Invalid input.",
        status: 400,
        url: "/labels",
        details: [{ field: "copy_ids", issue: "Some of these copies do not exist." }],
      }),
    );
    const { result } = renderHook(
      () =>
        useJobFileDownload({
          module: "library",
          start,
          filename: "labels.pdf",
          messages: MESSAGES,
          errorField: "copy_ids",
        }),
      { wrapper: makeWrapper() },
    );

    act(() => {
      result.current.run();
    });

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith("Some of these copies do not exist.");
    });
  });

  it("toasts messages.downloadFailed and frees the caller when the download URL cannot be fetched", async () => {
    mockFetchJob.mockResolvedValue(succeededJob("job-8", "f8"));
    mockFetchFileDownloadUrl.mockRejectedValue(new Error("storage unavailable"));
    const { result } = renderDownload(startReturning("job-8"));

    act(() => {
      result.current.run();
    });

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(MESSAGES.downloadFailed);
    });
    expect(clickSpy).not.toHaveBeenCalled();
    expect(mockToastSuccess).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(result.current.isBusy).toBe(false);
    });
  });

  it("stays busy between the job succeeding and the download URL resolving", async () => {
    mockFetchJob.mockResolvedValue(succeededJob("job-11", "f11"));
    let resolveUrl: (url: string) => void = () => {};
    mockFetchFileDownloadUrl.mockReturnValue(
      new Promise<string>((resolve) => {
        resolveUrl = resolve;
      }),
    );
    const { result } = renderDownload(startReturning("job-11"));

    act(() => {
      result.current.run();
    });
    // Progress 100 means the succeeded record has landed, so the job itself no longer
    // counts as active — only the pending download can keep the caller busy now.
    await waitFor(() => {
      expect(result.current.progress).toBe(100);
    });
    await waitFor(() => {
      expect(mockFetchFileDownloadUrl).toHaveBeenCalledWith("f11");
    });
    await waitFor(() => {
      expect(result.current.isBusy).toBe(true);
    });

    // Not wrapped in `act`: the resulting updates land while `waitFor` polls, which
    // is already outside React's act environment.
    resolveUrl("https://storage.test/f11");

    await waitFor(() => {
      expect(result.current.isBusy).toBe(false);
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("reports the polled job's progress while it runs", async () => {
    mockFetchJob.mockResolvedValue(jobRecord("job-12", "running", { progress: 40 }));
    const { result } = renderDownload(startReturning("job-12"));
    expect(result.current.progress).toBe(0);

    act(() => {
      result.current.run();
    });

    await waitFor(() => {
      expect(result.current.progress).toBe(40);
    });
    expect(result.current.isBusy).toBe(true);
    expect(result.current.isStalled).toBe(false);
  });

  it("passes run's argument through to start, and nothing else", async () => {
    mockFetchJob.mockResolvedValue(jobRecord("job-13", "running"));
    const start = jest
      .fn<Promise<{ jobId: string }>, [{ studentIds: string[] }]>()
      .mockResolvedValue({ jobId: "job-13" });
    const { result } = renderDownload(start);

    act(() => {
      result.current.run({ studentIds: ["s1", "s2"] });
    });

    await waitFor(() => {
      expect(start).toHaveBeenCalledTimes(1);
    });
    // Exactly one argument: TanStack's own mutation context must not leak into `start`.
    expect(start.mock.calls[0]).toEqual([{ studentIds: ["s1", "s2"] }]);
  });

  it("downloads through a custom fetchDownloadUrl with the job id, not the generic file link", async () => {
    mockFetchJob.mockResolvedValue(succeededJob("job-14", "f14"));
    const fetchDownloadUrl = jest
      .fn<Promise<string>, [{ jobId: string; result: Record<string, unknown> | null }]>()
      .mockResolvedValue("https://storage.test/own-export");
    const { result } = renderHook(
      () =>
        useJobFileDownload({
          module: "admissions",
          start: startReturning("job-14"),
          filename: "export.csv",
          messages: MESSAGES,
          fetchDownloadUrl,
        }),
      { wrapper: makeWrapper() },
    );

    act(() => {
      result.current.run();
    });

    await waitFor(() => {
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });
    expect(fetchDownloadUrl).toHaveBeenCalledWith({
      jobId: "job-14",
      result: { result_file_id: "f14" },
    });
    expect(mockFetchFileDownloadUrl).not.toHaveBeenCalled();
    const anchor = clickSpy.mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.href).toBe("https://storage.test/own-export");
  });

  it("downloads through the route the started job names, unless the caller names one", async () => {
    mockFetchJob.mockImplementation((id) => Promise.resolve(succeededJob(id, "f16")));
    const startedRoute = jest.fn().mockResolvedValue("https://storage.test/started-route");
    const callerRoute = jest.fn().mockResolvedValue("https://storage.test/caller-route");
    const renderWith = (fetchDownloadUrl?: jest.Mock) =>
      renderHook(
        () =>
          useJobFileDownload({
            module: "staff",
            start: () => Promise.resolve({ jobId: "job-16", fetchDownloadUrl: startedRoute }),
            filename: "export.csv",
            messages: MESSAGES,
            fetchDownloadUrl,
          }),
        { wrapper: makeWrapper() },
      );

    const { result: own } = renderWith();
    act(() => {
      own.current.run();
    });
    await waitFor(() => {
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });
    expect(startedRoute).toHaveBeenCalledWith({
      jobId: "job-16",
      result: { result_file_id: "f16" },
    });
    expect(mockFetchFileDownloadUrl).not.toHaveBeenCalled();

    const { result: named } = renderWith(callerRoute);
    act(() => {
      named.current.run();
    });
    await waitFor(() => {
      expect(clickSpy).toHaveBeenCalledTimes(2);
    });
    expect(callerRoute).toHaveBeenCalledTimes(1);
    expect(startedRoute).toHaveBeenCalledTimes(1);
  });
});

describe("useJobFileWatch", () => {
  beforeEach(() => {
    jest.useFakeTimers({ advanceTimers: true });
    mockFetchJob.mockReset();
    mockToastError.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function renderWatch(options: { maxDurationMs?: number } = {}) {
    const calls = { onNoFile: jest.fn(), onFinished: jest.fn(), onStalled: jest.fn() };
    const { result } = renderHook(
      () =>
        useJobFileWatch({
          module: "voucher-runs",
          jobId: "job-20",
          filename: "vouchers.pdf",
          messages: MESSAGES,
          ...calls,
          ...options,
        }),
      { wrapper: makeWrapper() },
    );
    return { result, ...calls };
  }

  it("ends without a failure message when the caller expects a success with no file", async () => {
    mockFetchJob.mockResolvedValue(jobRecord("job-20", "succeeded", { result: { skipped: 4 } }));
    const { result, onNoFile, onFinished } = renderWatch();

    await waitFor(() => {
      expect(onNoFile).toHaveBeenCalledTimes(1);
    });
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(mockToastError).not.toHaveBeenCalled();
    expect(result.current.finishedJob?.result).toEqual({ skipped: 4 });
  });

  it("keeps watching past the usual two minutes when given longer", async () => {
    mockFetchJob.mockResolvedValue(jobRecord("job-20", "running"));
    const { result, onStalled } = renderWatch({ maxDurationMs: 300_000 });

    await act(async () => {
      await jest.advanceTimersByTimeAsync(200_000);
    });
    expect(onStalled).not.toHaveBeenCalled();
    expect(result.current.isBusy).toBe(true);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(150_000);
    });
    expect(onStalled).toHaveBeenCalledWith("timedOut");
  });
});
