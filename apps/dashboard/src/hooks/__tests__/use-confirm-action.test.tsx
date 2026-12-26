import { ApiError } from "@schoolhub/api-client";
import { Button } from "@schoolhub/ui";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test-utils";

import { useConfirmAction } from "../use-confirm-action";

const FALLBACK = "Fallback message";

const noop = () => undefined;

interface HarnessProps {
  mutationFn: () => Promise<string>;
  onSuccess?: (result: string) => void;
  close?: (result: string) => void;
  onError?: (error: unknown) => void;
}

function Harness({ mutationFn, onSuccess = noop, close, onError }: HarnessProps) {
  const { error, failure, isPending, confirm } = useConfirmAction({
    mutationFn,
    onSuccess,
    close,
    onError,
    fallbackMessage: FALLBACK,
  });

  return (
    <div>
      <Button onClick={confirm}>Confirm</Button>
      {error && <p role="alert">{error}</p>}
      <span>{isPending ? "pending" : "idle"}</span>
      <output>{failure instanceof ApiError ? failure.details.length : "none"}</output>
    </div>
  );
}

function refusal(field: string, issue: string) {
  return new ApiError({
    code: "domain_rule_violation",
    message: issue,
    status: 422,
    url: "/things/1",
    details: [{ field, issue }],
  });
}

/** A promise the test settles by hand, to observe the dialog while a request is in flight. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function confirmNow() {
  return userEvent.setup().click(screen.getByRole("button", { name: "Confirm" }));
}

describe("useConfirmAction", () => {
  it("runs the action once and reports its result", async () => {
    const mutationFn = jest.fn().mockResolvedValue("removed");
    const onSuccess = jest.fn();
    renderWithProviders(<Harness mutationFn={mutationFn} onSuccess={onSuccess} />);

    await confirmNow();

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledWith("removed");
    });
    expect(mutationFn).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("runs the action once for a second click that lands before it shows as pending", async () => {
    const request = deferred<string>();
    const mutationFn = jest.fn(() => request.promise);
    renderWithProviders(<Harness mutationFn={mutationFn} />);
    const button = screen.getByRole("button", { name: "Confirm" });

    fireEvent.click(button);
    fireEvent.click(button);

    expect(await screen.findByText("pending")).toBeInTheDocument();
    expect(mutationFn).toHaveBeenCalledTimes(1);
    await act(async () => {
      request.resolve("removed");
      await request.promise;
    });
    expect(await screen.findByText("idle")).toBeInTheDocument();
  });

  it("reports pending while the action is in flight", async () => {
    const request = deferred<string>();
    renderWithProviders(<Harness mutationFn={() => request.promise} />);

    await confirmNow();

    expect(await screen.findByText("pending")).toBeInTheDocument();
    await act(async () => {
      request.resolve("removed");
      await request.promise;
    });
    expect(await screen.findByText("idle")).toBeInTheDocument();
  });

  it("shows a refusal that names no field as the message, and does not succeed", async () => {
    const issue = "The session is closed.";
    const onSuccess = jest.fn();
    renderWithProviders(
      <Harness
        mutationFn={() => Promise.reject(refusal("non_field", issue))}
        onSuccess={onSuccess}
      />,
    );

    await confirmNow();

    expect(await screen.findByRole("alert")).toHaveTextContent(issue);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("hands a refusal to onError as well as showing it", async () => {
    const failure = refusal("non_field", "The session is closed.");
    const onError = jest.fn();
    renderWithProviders(<Harness mutationFn={() => Promise.reject(failure)} onError={onError} />);

    await confirmNow();

    expect(await screen.findByRole("alert")).toHaveTextContent("The session is closed.");
    expect(onError).toHaveBeenCalledWith(failure);
  });

  it("folds a refusal that names a field into the message, as there are no inputs", async () => {
    const issue = "Removing this leaves the group with no options.";
    renderWithProviders(
      <Harness mutationFn={() => Promise.reject(refusal("elective_group", issue))} />,
    );

    await confirmNow();

    expect(await screen.findByRole("alert")).toHaveTextContent(issue);
    expect(screen.queryByText("That action isn't allowed right now.")).not.toBeInTheDocument();
  });

  it("hands back the refusal as it came, every detail kept, for a dialog that lists them", async () => {
    const gaps = new ApiError({
      code: "domain_rule_violation",
      message: "unprocessable",
      status: 422,
      url: "/academic-sessions/1:activate",
      details: [
        { field: "structure", issue: "At least one active campus is required." },
        { field: "structure", issue: "At least one term is required." },
      ],
    });
    renderWithProviders(<Harness mutationFn={() => Promise.reject(gaps)} />);

    await confirmNow();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("2");
  });

  it("falls back to its own message for a failure that isn't an API error", async () => {
    renderWithProviders(<Harness mutationFn={() => Promise.reject(new TypeError("down"))} />);

    await confirmNow();

    expect(await screen.findByRole("alert")).toHaveTextContent(FALLBACK);
  });

  it("clears the message as soon as it is tried again", async () => {
    const second = deferred<string>();
    const mutationFn = jest
      .fn<Promise<string>, []>()
      .mockRejectedValueOnce(refusal("non_field", "The session is closed."))
      .mockReturnValueOnce(second.promise);
    renderWithProviders(<Harness mutationFn={mutationFn} />);

    await confirmNow();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await confirmNow();

    // The second attempt is still in flight, and the old message is already gone.
    expect(await screen.findByText("pending")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("none");
    await act(async () => {
      second.resolve("removed");
      await second.promise;
    });
    expect(await screen.findByText("idle")).toBeInTheDocument();
  });

  it("closes after a success", async () => {
    const close = jest.fn();
    renderWithProviders(<Harness mutationFn={() => Promise.resolve("saved")} close={close} />);

    await confirmNow();

    await waitFor(() => {
      expect(close).toHaveBeenCalledWith("saved");
    });
  });

  it("does not close after a refusal", async () => {
    const close = jest.fn();
    renderWithProviders(
      <Harness mutationFn={() => Promise.reject(refusal("non_field", "Closed."))} close={close} />,
    );

    await confirmNow();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();
  });

  it("reports a success that comes after the dialog has gone, and closes nothing", async () => {
    const request = deferred<string>();
    const onSuccess = jest.fn();
    const close = jest.fn();
    const { unmount } = renderWithProviders(
      <Harness mutationFn={() => request.promise} onSuccess={onSuccess} close={close} />,
    );
    await confirmNow();
    await screen.findByText("pending");
    unmount();
    request.resolve("saved");

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
    });
    expect(close).not.toHaveBeenCalled();
  });
});
