import { toCsvBlob } from "../csv";

/** jsdom's `Blob` has no `text()`. */
function read(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(
        [...new Uint8Array(reader.result as ArrayBuffer)].map((b) => b.toString(16)).join(" "),
      );
    };
    reader.onerror = () => {
      reject(new Error("unreadable"));
    };
    reader.readAsArrayBuffer(blob);
  });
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

  it("keeps a spreadsheet from running a cell as a formula", async () => {
    await expect(read(toCsvBlob([["=1+1", "@a", "-2"]]))).resolves.toBe(
      bytes(`\uFEFF"'=1+1","'@a","'-2"`),
    );
  });
});
