/** The web page the guides are built into: one document, showing the guide its #hash names. */

/** The picture on the first page: one that shows a whole screen, not a dialog. */
const COVERS = new Set([
  "owner-07-classes",
  "teacher-03-mark-absent",
  "exam-office-08-published",
  "accountant-03-invoices",
  "parent-02-home",
]);

const CSS = `
@font-face{font-family:Inter;src:url(fonts/inter-latin-wght-normal.woff2) format("woff2");font-weight:100 900}
@font-face{font-family:"Noto Nastaliq Urdu";src:url(fonts/noto-nastaliq-urdu-arabic-wght-normal.woff2) format("woff2");font-weight:400 700;unicode-range:U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFF}
:root{color-scheme:light dark;--bg:light-dark(#fff,#0e1626);--ink:light-dark(#14213d,#e8edf7);--soft:light-dark(#4a5672,#a9b5cc);--band:light-dark(#1d4fd8,#16307c);--tint:light-dark(#e8effe,#1a2744);--line:light-dark(#c6d0e4,#33415f)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.6 Inter,"Noto Nastaliq Urdu",system-ui,sans-serif;overflow-x:clip}
[dir=rtl]{line-height:2.3}
header,main{padding-inline:max(5vw,16px)}
header{background:var(--band);color:#fff;padding-block:14px}
nav{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 20px;max-width:960px;margin:auto}
nav a{color:#fff;display:inline-flex;align-items:center;min-height:44px;text-underline-offset:4px}
nav a[aria-current]{font-weight:700;text-decoration:none}
nav span{display:flex;gap:20px}
main{max-width:calc(960px + 10vw);margin:auto;padding-block:28px 64px}
h1{font-size:clamp(32px,6vw,46px);line-height:1.1;margin:.2em 0 .4em;text-wrap:balance}
h2{font-size:27px;line-height:1.25;margin:2em 0 .5em}
h3{font-size:20px;line-height:1.35;margin:0 0 .7em}
[dir=rtl] :is(h1,h2,h3){line-height:2}
p,li{max-width:68ch}figure{margin:0}ul,ol{padding-inline-start:1.5em}li{margin-block:.35em}
a{color:inherit}
.draft{margin-bottom:28px;background:light-dark(#fff1c9,#4a3a0c);padding:8px 14px;border-radius:8px;max-width:none}
.draft span{display:block}
.step{padding-block:28px;border-top:1px solid var(--line)}
.outcome{background:var(--tint);padding:10px 14px;border-radius:8px}
.shot{display:block;width:100%;padding:0;margin:0 0 18px;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:none;cursor:zoom-in}
.shot img{display:block;width:100%;height:auto}
.phone .shot{width:min(100%,340px)}
:focus-visible{outline:3px solid light-dark(#1d4fd8,#8fb0ff);outline-offset:3px}
.table{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:15px}
th,td{text-align:start;padding:8px 12px;border-bottom:1px solid var(--line);vertical-align:top}
.roles{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr));gap:26px 22px}
.roles li{margin:0}.roles a{display:block;text-decoration:none}
.roles b{display:block;font-size:20px;margin-top:10px;text-decoration:underline;text-underline-offset:4px}
.roles .pic{display:block;height:170px;border:1px solid var(--line);border-radius:10px;background-size:cover;background-position:top}
.roles .pic.narrow{background-size:min(100%,240px);background-repeat:no-repeat;background-color:var(--tint)}
dialog{width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;border:0;padding:0;background:var(--bg);overflow:auto}
dialog button{position:fixed;inset-block-start:12px;inset-inline-end:12px;min-height:44px;padding:0 18px;border:0;border-radius:8px;background:#14213d;color:#fff;font:inherit;line-height:1}
dialog img{display:block;margin:auto}
@media print{:root{color-scheme:light}body{font-size:11pt}header,.zoom,dialog{display:none}main{padding:0;max-width:none}h2{margin-top:1.4em}h2,h3{break-after:avoid}.step{padding-block:14px;break-inside:avoid}.shot{width:auto;max-width:100%}.shot img{max-height:125mm;width:auto;max-width:100%;margin:auto}.phone .shot{width:auto}[dir=rtl] :is(p,li,h2,h3){padding-top:.7em;margin-block-start:0;break-inside:avoid}}
`;

const SCRIPT = `{
const views=[...document.querySelectorAll('main>[id]')];
const show=()=>{
  const view=views.find(v=>v.id===location.hash.slice(1))||views[0];
  for(const v of views)v.hidden=v!==view;
  for(const n of document.querySelectorAll('nav'))n.hidden=n.dataset.view!==view.id;
  document.documentElement.lang=view.lang;document.documentElement.dir=view.dir;
  scrollTo(0,0);
};
addEventListener('hashchange',show);show();
const zoom=document.querySelector('dialog'),big=zoom.querySelector('img'),close=zoom.querySelector('button');
document.addEventListener('click',e=>{
  const shot=e.target.closest('.shot');
  if(!shot)return;
  const picture=shot.querySelector('img');
  big.src=picture.src;big.alt=picture.alt;big.width=picture.naturalWidth/(shot.closest('.phone')?2:1);
  close.textContent=shot.closest('[data-close]').dataset.close;
  zoom.showModal();
});
close.addEventListener('click',()=>zoom.close());
}`;

/** Each step in its own block, so a picture stays with its text when printed. */
function withSteps(html) {
  return html
    .replace(/<h3>[\s\S]*?(?=<h3>|<h2>|$)/g, (step) => {
      const title = /<h3>(.*?)<\/h3>/.exec(step)?.[1] ?? "";
      return `<section class="step">${step.replace('alt=""', `alt="${title.replace(/<[^>]+>/g, "")}"`)}</section>`;
    })
    .replaceAll("<table>", '<div class="table"><table>')
    .replaceAll("</table>", "</table></div>");
}

const attributes = (texts, locale) =>
  `lang="${locale}" dir="${texts[locale].dir}" data-close="${texts[locale].close}"`;

const draft = (texts, locale) =>
  texts[locale].draft
    ? `<p class="draft">${texts[locale].draft[0]}<span lang="en" dir="ltr">${texts[locale].draft[1]}</span></p>`
    : "";

function nav(texts, view, locale) {
  const home = `home-${locale}`;
  const languages = Object.keys(texts).map(
    (code) =>
      `<a href="#${view}-${code}" lang="${code}"${code === locale ? ' aria-current="true"' : ""}>${texts[code].name}</a>`,
  );
  const back =
    view === "home"
      ? `<b>${texts[locale].title}</b>`
      : `<a href="#${home}">${texts[locale].home}</a>`;
  return `<nav data-view="${view}-${locale}" lang="${locale}" dir="${texts[locale].dir}">${back}<span>${languages.join("")}</span></nav>`;
}

function home(texts, locale, guides) {
  const text = texts[locale];
  const roles = guides
    .filter((guide) => guide.locale === locale)
    .map(({ role, id, shots }) => {
      const [name, about] = text.roles[role];
      const narrow = role === "parent" ? " narrow" : "";
      const cover = shots.find((name) => COVERS.has(name)) ?? shots[0];
      return `<li><a href="#${id}"><span class="pic${narrow}" style="background-image:url(shots/${locale}/${cover}.png)"></span><b>${name}</b>${about}</a></li>`;
    });
  return `<div id="home-${locale}" ${attributes(texts, locale)}><h1>${text.title}</h1>${draft(texts, locale)}<p>${text.intro}</p><ul class="roles">${roles.join("")}</ul></div>`;
}

/** `texts` holds each language's `page.json`: the words around the guides themselves. */
export function pageHtml(guides, texts) {
  const locales = Object.keys(texts);
  const views = ["home", ...new Set(guides.map((guide) => guide.role))];
  const articles = guides.map(
    ({ role, locale, id, html }) =>
      `<article id="${id}" ${attributes(texts, locale)}${role === "parent" ? ' class="phone"' : ""}>${draft(texts, locale)}${withSteps(html).replace("</h1>", `</h1><p class="zoom">${texts[locale].zoom}</p>`)}</article>`,
  );
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>SchoolHub guides</title>
<meta name="claude:search" content="Step-by-step user guides for SchoolHub, a school management system, with a screenshot for every step. One guide each for the owner, teacher, exam office, accountant and parent, in English and Urdu. A help manual or handbook, readable on a phone and printable.">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>${CSS}</style>
</head>
<body>
<header>${views.flatMap((view) => locales.map((locale) => nav(texts, view, locale))).join("")}</header>
<main>
${locales.map((locale) => home(texts, locale, guides)).join("\n")}
${articles.join("\n")}
</main>
<dialog><button type="button"></button><img alt=""></dialog>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
