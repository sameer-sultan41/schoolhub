import { act, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import {
  TURNSTILE_SCRIPT_URL,
  Turnstile,
  type TurnstileHandle,
  type TurnstileRenderOptions as RenderOptions,
} from "../turnstile";

function stubTurnstile() {
  const api = {
    render: jest.fn((_container: HTMLElement, _options: RenderOptions) => "widget-1"),
    reset: jest.fn(),
    remove: jest.fn(),
  };
  window.turnstile = api;
  return api;
}

afterEach(() => {
  delete window.turnstile;
  document.head.querySelectorAll("script").forEach((script) => {
    script.remove();
  });
});

describe("Turnstile, fake mode (no site key)", () => {
  it("emits the fake verifier's scoped token for this host and action", async () => {
    const onToken = jest.fn();
    render(<Turnstile siteKey="" action="admissions-apply" onToken={onToken} />);

    await waitFor(() => {
      expect(onToken).toHaveBeenLastCalledWith("pass:admissions-apply@localhost");
    });
  });

  it("clears the token on reset, then issues a fresh one", async () => {
    const onToken = jest.fn();
    const ref = createRef<TurnstileHandle>();
    render(<Turnstile siteKey="" action="admissions-enquiry" onToken={onToken} ref={ref} />);
    await waitFor(() => {
      expect(onToken).toHaveBeenCalledTimes(1);
    });

    act(() => {
      ref.current?.reset();
    });

    expect(onToken).toHaveBeenNthCalledWith(2, null);
    await waitFor(() => {
      expect(onToken).toHaveBeenLastCalledWith("pass:admissions-enquiry@localhost");
    });
  });
});

describe("Turnstile, a changed action", () => {
  it("drops the token issued for the old action before the new widget answers", async () => {
    const api = stubTurnstile();
    const onToken = jest.fn();
    const { rerender } = render(
      <Turnstile siteKey="0x4AAA" action="admissions-apply" onToken={onToken} />,
    );
    await waitFor(() => {
      expect(api.render).toHaveBeenCalledTimes(1);
    });
    const [, first] = api.render.mock.calls[0] as [HTMLElement, RenderOptions];
    act(() => {
      first.callback("apply-token");
    });
    onToken.mockClear();

    rerender(<Turnstile siteKey="0x4AAA" action="admissions-submit" onToken={onToken} />);

    await waitFor(() => {
      expect(api.render).toHaveBeenCalledTimes(2);
    });
    expect(onToken).toHaveBeenCalledWith(null);
  });
});

describe("Turnstile, real widget", () => {
  it("renders explicitly with the site key and action, and relays the token", async () => {
    const api = stubTurnstile();
    const onToken = jest.fn();
    render(<Turnstile siteKey="0x4AAA" action="admissions-apply" onToken={onToken} />);

    await waitFor(() => {
      expect(api.render).toHaveBeenCalledTimes(1);
    });
    const [, options] = api.render.mock.calls[0] as [HTMLElement, RenderOptions];
    expect(options.sitekey).toBe("0x4AAA");
    expect(options.action).toBe("admissions-apply");

    act(() => {
      options.callback("cf-token");
    });
    expect(onToken).toHaveBeenLastCalledWith("cf-token");

    act(() => {
      options["expired-callback"]();
    });
    expect(onToken).toHaveBeenLastCalledWith(null);

    let handled = false;
    act(() => {
      handled = options["error-callback"]();
    });
    expect(handled).toBe(true);
    expect(onToken).toHaveBeenLastCalledWith(null);
  });

  it("resets the widget and drops the spent token", async () => {
    const api = stubTurnstile();
    const onToken = jest.fn();
    const ref = createRef<TurnstileHandle>();
    render(<Turnstile siteKey="0x4AAA" action="admissions-apply" onToken={onToken} ref={ref} />);
    await waitFor(() => {
      expect(api.render).toHaveBeenCalled();
    });

    act(() => {
      ref.current?.reset();
    });

    expect(api.reset).toHaveBeenCalledWith("widget-1");
    expect(onToken).toHaveBeenLastCalledWith(null);
  });

  it("removes the widget on unmount", async () => {
    const api = stubTurnstile();
    const { unmount } = render(
      <Turnstile siteKey="0x4AAA" action="admissions-apply" onToken={jest.fn()} />,
    );
    await waitFor(() => {
      expect(api.render).toHaveBeenCalled();
    });

    unmount();

    expect(api.remove).toHaveBeenCalledWith("widget-1");
  });

  it("loads Cloudflare's script for explicit rendering when it is not there yet", async () => {
    render(<Turnstile siteKey="0x4AAA" action="admissions-apply" onToken={jest.fn()} />);

    const script = await waitFor(() => {
      const found = document.head.querySelector<HTMLScriptElement>(
        `script[src="${TURNSTILE_SCRIPT_URL}"]`,
      );
      expect(found).not.toBeNull();
      return found as HTMLScriptElement;
    });
    expect(TURNSTILE_SCRIPT_URL).toBe(
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
    );

    const api = stubTurnstile();
    act(() => {
      script.dispatchEvent(new Event("load"));
    });
    await waitFor(() => {
      expect(api.render).toHaveBeenCalled();
    });
  });

  it("says so when the script cannot load", async () => {
    render(<Turnstile siteKey="0x4AAA" action="admissions-apply" onToken={jest.fn()} />);
    const script = await waitFor(() => {
      const found = document.head.querySelector<HTMLScriptElement>("script");
      expect(found).not.toBeNull();
      return found as HTMLScriptElement;
    });

    act(() => {
      script.dispatchEvent(new Event("error"));
    });

    expect(
      await screen.findByText("The security check could not load. Please refresh the page."),
    ).toBeInTheDocument();
  });
});
