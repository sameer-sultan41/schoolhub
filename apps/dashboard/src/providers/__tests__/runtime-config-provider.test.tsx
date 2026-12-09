import { render, screen } from "@testing-library/react";
import { getRuntimeConfig, type RuntimeConfig } from "@/lib/runtime-config";
import { RuntimeConfigProvider, useRuntimeConfig } from "../runtime-config-provider";

const RUNTIME: RuntimeConfig = {
  apiBaseUrl: "https://api.runtime.example/api/v1",
  platformDomain: "runtime.example",
};

function Probe() {
  const config = useRuntimeConfig();
  return <output>{`${config.apiBaseUrl} ${config.platformDomain}`}</output>;
}

describe("RuntimeConfigProvider", () => {
  it("exposes the server-provided config to client components", () => {
    render(
      <RuntimeConfigProvider config={RUNTIME}>
        <Probe />
      </RuntimeConfigProvider>,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "https://api.runtime.example/api/v1 runtime.example",
    );
  });

  it("makes getRuntimeConfig() return the rendered config", () => {
    render(
      <RuntimeConfigProvider config={RUNTIME}>
        <span />
      </RuntimeConfigProvider>,
    );

    expect(getRuntimeConfig()).toEqual(RUNTIME);
  });

  it("useRuntimeConfig throws outside the provider", () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);

    expect(() => render(<Probe />)).toThrow("useRuntimeConfig must be used inside");
  });
});

describe("getRuntimeConfig", () => {
  it("throws before the provider renders", async () => {
    jest.resetModules();
    const fresh = await import("@/lib/runtime-config");

    expect(() => fresh.getRuntimeConfig()).toThrow(
      "Runtime config read before RuntimeConfigProvider rendered",
    );
  });
});
