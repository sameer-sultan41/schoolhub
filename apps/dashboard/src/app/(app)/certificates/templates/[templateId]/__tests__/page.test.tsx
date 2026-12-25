import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

import { TEMPLATE_ID } from "@/services/modules/certificates/__tests__/certificates-fixtures";

import CertificateTemplatePage from "../page";

// Next's `notFound()` throws to stop the render; here it throws something a test can name.
jest.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

// Only the route's own job is under test: the page it renders has tests of its own.
jest.mock("@/app/(app)/shell/partials/common/container", () => ({
  Container: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
jest.mock("@/features/certificates/templates/editor/template-page", () => ({
  TemplatePage: ({ templateId }: { templateId: string }) => <p>{`template ${templateId}`}</p>,
}));

const INVALID_IDS = ["not-a-uuid", "new-2", `${TEMPLATE_ID}0`, TEMPLATE_ID.slice(1)];

function paramsOf(templateId: string) {
  return { params: Promise.resolve({ templateId }) };
}

describe("the certificate template route", () => {
  it("shows the template its URL names", async () => {
    render(await CertificateTemplatePage(paramsOf(TEMPLATE_ID)));

    expect(screen.getByText(`template ${TEMPLATE_ID}`)).toBeInTheDocument();
  });

  it.each(INVALID_IDS)("is a 404 for %s", async (templateId) => {
    await expect(CertificateTemplatePage(paramsOf(templateId))).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
