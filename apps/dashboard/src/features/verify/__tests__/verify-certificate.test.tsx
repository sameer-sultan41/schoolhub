import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager } from "@tanstack/react-query";

import { ApiError, type PublicCertificate, Services } from "@/services";
import {
  publicCertificate,
  VERIFICATION_CODE,
} from "@/services/modules/certificate-verification/__tests__/certificate-verification-fixtures";
import { renderWithProviders, setUrl } from "@/test-utils";
import { VerifyCertificate } from "../verify-certificate";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: { certificateVerification: { verifyCertificate: jest.fn() } },
}));

const mockVerify = jest.mocked(Services.certificateVerification.verifyCertificate);

const OTHER_CODE = `${VERIFICATION_CODE.slice(0, -1)}Z`;
const LINK = `/verify?code=${VERIFICATION_CODE}`;
const VERDICT_WORDS = /this certificate is valid/i;

function apiError(status: number, code: string) {
  return new ApiError({ code, message: "Raw server words.", status, url: "/x" });
}

function openPage(url: string) {
  setUrl(url);
  renderWithProviders(<VerifyCertificate />);
  return userEvent.setup();
}

const result = () => screen.getByRole("status");
const codeField = () => screen.getByRole("textbox", { name: /code or link printed/i });
const submit = () => screen.getByRole("button", { name: "Check certificate" });

describe("VerifyCertificate", () => {
  beforeEach(() => {
    mockVerify.mockReset().mockResolvedValue(publicCertificate());
  });

  it("checks the link's code at once and shows the facts the server gave", async () => {
    openPage(LINK);

    expect(
      await screen.findByRole("heading", { name: "This certificate is valid" }),
    ).toBeInTheDocument();
    expect(mockVerify).toHaveBeenCalledTimes(1);
    expect(mockVerify).toHaveBeenCalledWith(VERIFICATION_CODE);
    const facts = within(result())
      .getAllByRole("definition")
      .map((fact) => fact.textContent);
    expect(facts).toEqual([
      "Bonafide certificate",
      "Ayesha Khan",
      "City School",
      "December 11th, 2026",
    ]);
  });

  it.each([
    ["expired", "Not valid: this certificate has expired"],
    ["revoked", "Not valid: this certificate has been revoked"],
  ] as const)("says in words that an %s certificate is not valid", async (status, heading) => {
    mockVerify.mockResolvedValue(publicCertificate({ status }));
    openPage(LINK);

    expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
    expect(result()).toHaveTextContent("Ayesha Khan");
    expect(result()).not.toHaveTextContent(VERDICT_WORDS);
  });

  it("says a certificate about nobody is made out to nobody", async () => {
    mockVerify.mockResolvedValue(publicCertificate({ holder_name: "" }));
    openPage(LINK);

    expect(await screen.findByText("Not made out to a person")).toBeInTheDocument();
  });

  it("gives no verdict and no facts for a status it does not know", async () => {
    const status = "suspended" as PublicCertificate["status"];
    mockVerify.mockResolvedValue(publicCertificate({ status }));
    openPage(LINK);

    expect(await screen.findByRole("heading", { name: /^Not checked:/ })).toBeInTheDocument();
    expect(result()).not.toHaveTextContent("Ayesha Khan");
  });

  it("an unknown code is not found, with nothing to retry", async () => {
    mockVerify.mockRejectedValue(apiError(404, "not_found"));
    openPage(LINK);

    expect(
      await screen.findByRole("heading", { name: "Not found: no certificate has this code" }),
    ).toBeInTheDocument();
    expect(result()).not.toHaveTextContent(VERDICT_WORDS);
    expect(result()).not.toHaveTextContent("Raw server words.");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it.each([
    ["a network failure", 0, "network_error", /^Not checked: the check is not available/],
    ["a server error", 503, "server_error", /^Not checked: the check is not available/],
    ["too many checks", 429, "rate_limited", /^Not checked: too many checks/],
  ])(
    "%s is never shown as not found, and can be tried again",
    async (_name, status, code, heading) => {
      mockVerify.mockRejectedValueOnce(apiError(status, code));
      const user = openPage(LINK);

      expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
      expect(result()).toHaveTextContent("This says nothing about the certificate.");
      expect(result()).not.toHaveTextContent(/not found/i);
      expect(mockVerify).toHaveBeenCalledTimes(1);

      await user.click(screen.getByRole("button", { name: "Try again" }));

      expect(result()).toHaveFocus();
      expect(await screen.findByRole("heading", { name: VERDICT_WORDS })).toBeInTheDocument();
      expect(mockVerify).toHaveBeenCalledTimes(2);
      expect(mockVerify).toHaveBeenLastCalledWith(VERIFICATION_CODE);
    },
  );

  it("an offline reader gets an answer, not a check that never ends", async () => {
    mockVerify.mockRejectedValue(apiError(0, "network_error"));
    onlineManager.setOnline(false);
    try {
      openPage(LINK);
      expect(await screen.findByRole("heading", { name: /^Not checked:/ })).toBeInTheDocument();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("without a code it only asks for one", () => {
    openPage("/verify?code=");

    expect(result()).toBeEmptyDOMElement();
    expect(codeField()).toBeInTheDocument();
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("refuses an empty field on the field itself", async () => {
    const user = openPage("/verify");
    await user.click(submit());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter the code printed on the certificate.",
    );
    expect(codeField()).toHaveAttribute("aria-invalid", "true");
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("checks a pasted link and never puts its code in the address", async () => {
    const user = openPage("/verify");
    await user.type(codeField(), `https://app.schoolhub.test${LINK}`);
    await user.click(submit());

    expect(await screen.findByRole("heading", { name: VERDICT_WORDS })).toBeInTheDocument();
    expect(mockVerify).toHaveBeenCalledWith(VERIFICATION_CODE);
    expect(window.location.href).not.toContain(VERIFICATION_CODE);
  });

  it("typing clears the last answer and its code from the address", async () => {
    const user = openPage(LINK);
    expect(await screen.findByRole("heading", { name: VERDICT_WORDS })).toBeInTheDocument();

    await user.type(codeField(), "k");

    expect(result()).toBeEmptyDOMElement();
    expect(window.location.search).toBe("");
    expect(mockVerify).toHaveBeenCalledTimes(1);
  });

  it("a refused blank submit clears the last answer too", async () => {
    const user = openPage(LINK);
    expect(await screen.findByRole("heading", { name: VERDICT_WORDS })).toBeInTheDocument();

    await user.click(submit());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter the code printed on the certificate.",
    );
    expect(result()).toBeEmptyDOMElement();
    expect(window.location.search).toBe("");
    expect(mockVerify).toHaveBeenCalledTimes(1);
  });

  it("an answer that arrives while a new code is being typed is not shown", async () => {
    let answer: (certificate: PublicCertificate) => void = () => undefined;
    mockVerify.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const user = openPage(LINK);
    await waitFor(() => {
      expect(result()).toHaveTextContent("Checking the certificate…");
    });

    await user.type(codeField(), "k");
    await act(async () => {
      answer(publicCertificate());
      await Promise.resolve();
    });

    expect(result()).toBeEmptyDOMElement();
  });

  it("a typed code replaces the link's answer, which is gone while the new check runs", async () => {
    const user = openPage(LINK);
    expect(await screen.findByRole("heading", { name: VERDICT_WORDS })).toBeInTheDocument();

    let refuse: (error: ApiError) => void = () => undefined;
    mockVerify.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        refuse = reject;
      }),
    );
    await user.type(codeField(), OTHER_CODE);
    await user.click(submit());

    await waitFor(() => {
      expect(result()).toHaveTextContent("Checking the certificate…");
    });
    expect(result()).not.toHaveTextContent(VERDICT_WORDS);
    expect(window.location.search).toBe("");
    expect(mockVerify).toHaveBeenLastCalledWith(OTHER_CODE);

    refuse(apiError(404, "not_found"));
    expect(await screen.findByRole("heading", { name: /^Not found:/ })).toBeInTheDocument();
  });

  it("asks the server again when the same code is checked twice", async () => {
    const user = openPage("/verify");
    await user.type(codeField(), VERIFICATION_CODE);
    await user.click(submit());
    expect(await screen.findByRole("heading", { name: VERDICT_WORDS })).toBeInTheDocument();

    mockVerify.mockResolvedValue(publicCertificate({ status: "revoked" }));
    await user.click(submit());

    expect(await screen.findByRole("heading", { name: /revoked/ })).toBeInTheDocument();
    expect(mockVerify).toHaveBeenCalledTimes(2);
  });
});
