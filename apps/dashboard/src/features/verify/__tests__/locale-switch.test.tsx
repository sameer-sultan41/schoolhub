import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test-utils";
import { LocaleSwitch } from "../locale-switch";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

describe("LocaleSwitch", () => {
  it("names each language in its own words, marks the one in use, and switches", async () => {
    document.cookie = "sh_locale=; path=/; max-age=0";
    renderWithProviders(<LocaleSwitch />);

    const urdu = screen.getByRole("button", { name: "اردو" });
    expect(screen.getByRole("group", { name: "Language" })).toContainElement(urdu);
    expect(screen.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true");
    expect(urdu).toHaveAttribute("aria-pressed", "false");
    expect(urdu).toHaveAttribute("lang", "ur");

    await userEvent.setup().click(urdu);

    expect(document.cookie).toContain("sh_locale=ur");
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });
});
