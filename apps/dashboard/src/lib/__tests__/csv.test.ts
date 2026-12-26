import { toCsvBlob } from "../csv";

async function read(blob: Blob): Promise<string> {
  return [...new Uint8Array(await blob.arrayBuffer())].map((b) => b.toString(16)).join(" ");
}

function bytes(text: string): string {
  return [...Buffer.from(text)].map((b) => b.toString(16)).join(" ");
}

describe("toCsvBlob", () => {
  it("starts with the mark that makes Excel read it as UTF-8", async () => {
    await expect(read(toCsvBlob([["\u0632\u0627\u0631\u0627"]]))).resolves.toBe(
      bytes('\uFEFF"\u0632\u0627\u0631\u0627"'),
    );
  });

  it("quotes commas, quotes and line breaks", async () => {
    await expect(read(toCsvBlob([['a,"b"', "c\nd"], ["e"]]))).resolves.toBe(
      bytes('\uFEFF"a,""b""","c\nd"\r\n"e"'),
    );
  });

  it.each(["=1+1", "+1", "-2", "@a", "\ta", "\ra"])(
    "keeps a spreadsheet from running %j as a formula",
    async (cell) => {
      await expect(read(toCsvBlob([[cell]]))).resolves.toBe(bytes(`\uFEFF"'${cell}"`));
    },
  );
});
