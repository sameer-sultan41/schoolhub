/**
 * Turns docs/09-user-guides into one web page and a PDF per guide and language (ADR-0078).
 *
 *   guides:check                               the text is complete, and its button names exist
 *   guides:build --shots <dir> --out <dir>     writes index.html, its files and the PDFs
 */
/* global document -- inside page.evaluate */
import { access, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { Marked } from "marked";
import { pageHtml } from "./user-guides-page.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const GUIDES = path.join(ROOT, "docs/09-user-guides");
const MESSAGES = path.join(ROOT, "apps/dashboard/messages");
const FONTS = path.join(ROOT, "e2e/node_modules/@fontsource-variable");
const FONT_FILES = [
  "inter/files/inter-latin-wght-normal.woff2",
  "noto-nastaliq-urdu/files/noto-nastaliq-urdu-arabic-wght-normal.woff2",
];

const ROLES = ["owner", "teacher", "exam-office", "accountant", "parent"];
const LOCALES = ["en", "ur"];

/** What you can do, before you start, steps, common problems, who to contact. */
const SECTIONS = 5;
const STEPS_SECTION = 2;
const SHOT = /^\{\{shot:([a-z0-9-]+)\}\}$/gm;
/** The language buttons: each guide names the ones its reader needs, so these may differ. */
const LOCALE_KEYS = "nav.locale.";
const PLACEHOLDER = /\{\{([\w.]+)((?:\s+\w+="[^"]*")*)\}\}/g;

/** The message under `key`, with its `{name}` placeholders filled from `args`. */
function wording(messages, key, args) {
  const message = key.split(".").reduce((node, part) => node?.[part], messages);
  if (typeof message !== "string") throw new Error(`no message "${key}"`);
  const filled = [...args.matchAll(/(\w+)="([^"]*)"/g)].reduce(
    (text, [, name, value]) => text.replaceAll(`{${name}}`, value),
    message,
  );
  if (filled.includes("{")) throw new Error(`"${key}" still has a placeholder: ${filled}`);
  return filled;
}

/** The guide with its button names filled in, and the pictures it uses in order. */
async function loadGuide(role, locale, messages) {
  const file = `${locale}/${role}.md`;
  const problems = [];
  const source = await readFile(path.join(GUIDES, file), "utf8");
  const markdown = source.replace(PLACEHOLDER, (whole, key, args) => {
    try {
      return wording(messages, key, args);
    } catch (error) {
      problems.push(`${file}: ${error.message}`);
      return whole;
    }
  });

  for (const [broken] of markdown.replace(SHOT, "").matchAll(/^.*(?:\{\{|\}\}).*$/gm)) {
    problems.push(`${file}: malformed or unknown placeholder in "${broken.trim()}"`);
  }

  const sections = source.split(/^## /m).slice(1);
  if (sections.length !== SECTIONS) {
    problems.push(`${file}: has ${sections.length} "##" sections, not ${SECTIONS}`);
  }
  const steps = (sections[STEPS_SECTION] ?? "").split(/^### /m).slice(1);
  const shots = steps.map((step, index) => {
    if (!step.startsWith(`${index + 1}. `)) {
      problems.push(`${file}: step ${index + 1} is not numbered ${index + 1}`);
    }
    const found = [...step.matchAll(SHOT)].map(([, name]) => name);
    if (found.length !== 1) problems.push(`${file}: step ${index + 1} needs exactly one picture`);
    return found[0];
  });
  if (steps.length === 0) problems.push(`${file}: has no steps`);
  if ([...source.matchAll(/\{\{shot:/g)].length !== steps.length) {
    problems.push(`${file}: has a picture outside a step, or one with a malformed name`);
  }
  const keys = steps.map((step) =>
    [...step.matchAll(PLACEHOLDER)]
      .map(([, key]) => key)
      .filter((key) => !key.startsWith(LOCALE_KEYS))
      .sort()
      .join(" "),
  );
  return { role, locale, markdown, shots, keys, problems };
}

async function loadGuides() {
  const guides = [];
  for (const locale of LOCALES) {
    const messages = JSON.parse(await readFile(path.join(MESSAGES, `${locale}.json`), "utf8"));
    for (const role of ROLES) guides.push(await loadGuide(role, locale, messages));
  }
  const problems = guides.flatMap((guide) => guide.problems);
  for (const role of ROLES) {
    const [first, ...others] = guides.filter((guide) => guide.role === role);
    for (const other of others) {
      if (other.shots.join() !== first.shots.join()) {
        problems.push(`${role}: the ${first.locale} and ${other.locale} steps differ`);
      }
      other.keys.forEach((keys, index) => {
        if (keys !== first.keys[index]) {
          problems.push(`${role}: step ${index + 1} names different buttons in each language`);
        }
      });
    }
  }
  if (problems.length > 0)
    throw new Error(`The user guides have problems:\n${problems.join("\n")}`);
  return guides;
}

/** Markdown to HTML. Names in bold keep their own direction inside a right-to-left sentence. */
function toHtml({ locale, markdown }) {
  const marked = new Marked({
    renderer: {
      strong({ tokens }) {
        return `<strong><bdi>${this.parser.parseInline(tokens)}</bdi></strong>`;
      },
      paragraph({ tokens }) {
        const [lead] = tokens;
        const outcome = lead?.type === "strong" && lead.text.endsWith(":");
        return `<p${outcome ? ' class="outcome"' : ""}>${this.parser.parseInline(tokens)}</p>\n`;
      },
    },
  });
  const picture = (_, name) =>
    `<figure><button type="button" class="shot"><img src="shots/${locale}/${name}.png" alt="" loading="lazy"></button></figure>`;
  return marked.parse(markdown.replace(SHOT, picture));
}

async function build(shotsDir, outDir) {
  const guides = await loadGuides();
  for (const { locale, shots } of guides) {
    for (const name of shots) await access(path.join(shotsDir, locale, `${name}.png`));
  }

  await mkdir(path.join(outDir, "pdf"), { recursive: true });
  for (const { locale, shots } of guides) {
    for (const name of shots) {
      const file = path.join(locale, `${name}.png`);
      await cp(path.join(shotsDir, file), path.join(outDir, "shots", file));
    }
  }
  for (const font of FONT_FILES) {
    await cp(path.join(FONTS, font), path.join(outDir, "fonts", path.basename(font)));
  }
  const index = path.join(outDir, "index.html");
  const texts = {};
  for (const locale of LOCALES) {
    texts[locale] = JSON.parse(await readFile(path.join(GUIDES, locale, "page.json"), "utf8"));
  }
  const views = guides.map((guide) => ({
    ...guide,
    id: `${guide.role}-${guide.locale}`,
    html: toHtml(guide),
  }));
  await writeFile(index, pageHtml(views, texts));

  const browser = await chromium.launch();
  try {
    for (const { role, locale } of guides) {
      const page = await browser.newPage();
      await page.goto(`${pathToFileURL(index).href}#${role}-${locale}`);
      // Pictures load lazily on screen, and a PDF needs every one of them.
      await page.evaluate(async () => {
        const images = [...document.querySelectorAll("article:not([hidden]) img")];
        for (const image of images) image.loading = "eager";
        await Promise.all([document.fonts.ready, ...images.map((image) => image.decode())]);
      });
      await page.pdf({
        path: path.join(outDir, "pdf", `schoolhub-${role}-guide-${locale}.pdf`),
        format: "A4",
        printBackground: true,
        margin: { top: "14mm", bottom: "16mm", left: "14mm", right: "14mm" },
        displayHeaderFooter: true,
        headerTemplate: "<span></span>",
        footerTemplate:
          '<div style="width:100%;text-align:center;font-size:8px;color:#555"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      });
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { shots: { type: "string" }, out: { type: "string" } },
});
const [command] = positionals;
if (command === "check") {
  const guides = await loadGuides();
  process.stdout.write(`${guides.length} guides are complete.\n`);
} else if (command === "build" && values.shots && values.out) {
  // pnpm runs this in e2e/, so a relative folder means the one the command was typed in.
  const from = process.env.INIT_CWD ?? process.cwd();
  await build(path.resolve(from, values.shots), path.resolve(from, values.out));
  process.stdout.write(`Wrote the pages and PDFs to ${path.resolve(from, values.out)}\n`);
} else {
  console.error("Usage: guides:check | guides:build --shots <dir> --out <dir>");
  process.exitCode = 1;
}
