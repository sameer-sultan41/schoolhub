import { renderHook } from "@testing-library/react";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import enMessages from "../../../../../messages/en.json";
import { describeAudience } from "../audience-summary";

function wrapper({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" messages={enMessages}>
      {children}
    </NextIntlClientProvider>
  );
}

function translator() {
  return renderHook(() => useTranslations("communication.audience"), { wrapper }).result.current;
}

const NAMES = new Map([
  ["k6", "Class 6"],
  ["k7", "Class 7"],
]);

describe("describeAudience", () => {
  it("names the guardians of the chosen classes", () => {
    expect(
      describeAudience(
        { audience_type: "class", audience_filter: { class_ids: ["k6", "k7"] } },
        NAMES,
        translator(),
      ),
    ).toBe("Guardians of Class 6, Class 7");
  });

  it("counts the classes when a name is not known", () => {
    expect(
      describeAudience(
        { audience_type: "class", audience_filter: { class_ids: ["k6", "gone"] } },
        NAMES,
        translator(),
      ),
    ).toBe("Guardians of 2 classes");
  });

  it("says a section audience reaches guardians too", () => {
    expect(
      describeAudience(
        { audience_type: "section", audience_filter: { section_ids: ["s1"] } },
        NAMES,
        translator(),
      ),
    ).toBe("Guardians of 1 section");
  });

  it("names a whole-school audience", () => {
    expect(describeAudience({ audience_type: "staff" }, NAMES, translator())).toBe("All staff");
    expect(describeAudience({}, NAMES, translator())).toBe("Everyone");
  });
});
