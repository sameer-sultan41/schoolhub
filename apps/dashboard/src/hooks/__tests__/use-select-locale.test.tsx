import { act } from "@testing-library/react";

import { renderHookWithClient } from "@/test-utils";
import { useSelectLocale } from "../use-select-locale";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

describe("useSelectLocale", () => {
  beforeEach(() => {
    document.cookie = "sh_locale=; path=/; max-age=0";
  });

  it("stores the language and renders the page again on the server", () => {
    const { result } = renderHookWithClient(() => useSelectLocale());
    expect(result.current.locale).toBe("en");

    act(() => {
      result.current.selectLocale("ur");
    });

    expect(document.cookie).toContain("sh_locale=ur");
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("does nothing for the language already in use", () => {
    const { result } = renderHookWithClient(() => useSelectLocale());

    act(() => {
      result.current.selectLocale("en");
    });

    expect(document.cookie).not.toContain("sh_locale");
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});
