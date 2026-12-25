import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/verify`: the public certificate check. Its English names; an Urdu spec reads by role. */
export class VerifyPage extends BasePage {
  readonly path = "/verify";

  /** The address a certificate's QR code opens, on this project's own host. */
  link(code: string): string {
    return `${this.path}?code=${code}`;
  }

  /** The region a screen reader announces: the running check, then how it ended. */
  get result(): Locator {
    return this.page.getByRole("status");
  }

  get verdict(): Locator {
    return this.result.getByRole("heading");
  }

  get codeField(): Locator {
    return this.page.getByRole("textbox");
  }

  get submit(): Locator {
    return this.page.getByRole("button", { name: "Check certificate" });
  }

  get retry(): Locator {
    return this.page.getByRole("button", { name: "Try again" });
  }

  language(name: "English" | "اردو"): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  async check(text: string): Promise<void> {
    await this.codeField.fill(text);
    await this.submit.click();
  }
}
