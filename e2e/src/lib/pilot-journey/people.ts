import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { ApiClient } from "@schoolhub/api-client";
import { env } from "@/env";
import type { PilotScreens } from "./screens";

const DESKTOP = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;

/** Staff work at a desk; parents read the portal on a phone. */
export const VIEWPORTS = { desktop: DESKTOP, phone: PHONE } as const;

/** Starts every generated password, so a guide picture showing one can be refused. */
export const PASSWORD_MARK = "pilot-password-";

export function newPassword(): string {
  return `${PASSWORD_MARK}${randomUUID()}`;
}

/** Someone who accepted their invitation and is signed in, in a browser context of their own. */
export interface SignedInPerson {
  page: Page;
  screens: PilotScreens;
}

export interface JoinOptions {
  /** The link from their own email (`invitationLink`). */
  link: string;
  viewport?: keyof typeof VIEWPORTS;
  /** Runs on the invitation page, before a password is typed. */
  onInvitation?: (page: Page) => Promise<void>;
}

/**
 * An API client holding `page`'s own access token, so a spec can try what the screens do not
 * offer without spending another sign-in. Tokens last 15 minutes, so this reloads the page (one
 * refresh) and takes the token from the request that follows: ask for it just before using it.
 */
export async function apiAs(page: Page): Promise<ApiClient> {
  const authorized = page.waitForRequest(
    (request) =>
      request.url().startsWith(env.API_BASE_URL) &&
      request.headers().authorization?.startsWith("Bearer ") === true,
  );
  await page.reload();
  const token = (await authorized).headers().authorization?.slice("Bearer ".length) ?? null;
  return new ApiClient({
    baseUrl: env.API_BASE_URL,
    fetchImpl: fetch,
    getAccessToken: () => token,
  });
}
