/** Safe markdown subset. Input is hostile: escape everything first, then apply inline rules to escaped text. */
import { esc } from "./html";

const NUL = "\u0000";
const MAX_INPUT = 20000;

function unesc(s: string): string {
  return s.replace(/&(lt|gt|quot|#39|amp);/g, (_, e: string) => ({ lt: "<", gt: ">", quot: '"', "#39": "'", amp: "&" })[e]!);
}

function safeHttp(escapedUrl: string): boolean {
  try {
    const p = new URL(unesc(escapedUrl)).protocol;
    return p === "http:" || p === "https:";
  } catch {
    return false;
  }
}

function emphasis(s: string): string {
  return s.replace(/\*\*([^*\n]{1,500})\*\*/g, "<strong>$1</strong>").replace(/\*([^*\n]{1,500})\*/g, "<em>$1</em>");
}

export function renderMarkdown(src: string): string {
  if (!src) return "";
  const stash: string[] = [];
  const hold = (html: string): string => `${NUL}${stash.push(html) - 1}${NUL}`;
  let t = esc(src.slice(0, MAX_INPUT).replace(/\u0000/g, "").replace(/\r\n?/g, "\n"));

  t = t.replace(/`([^`\n]{1,500})`/g, (_, c: string) => hold(`<code>${c}</code>`));
  t = t.replace(/\[([^\]\n]{1,200})\]\(([^)\s]{1,2000})\)/g, (_, text: string, url: string) =>
    !url.includes(NUL) && safeHttp(url)
      ? hold(`<a href="${url}" rel="noopener noreferrer" target="_blank">${emphasis(text)}</a>`)
      : text,
  );
  t = emphasis(t);

  const out: string[] = [];
  for (const block of t.split(/\n{2,}/)) {
    const lines = block.split("\n").filter((l) => l.trim() !== "");
    let para: string[] = [];
    let list: string[] = [];
    const flush = () => {
      if (para.length) out.push(`<p>${para.join("<br>")}</p>`);
      if (list.length) out.push(`<ul>${list.map((i) => `<li>${i}</li>`).join("")}</ul>`);
      para = [];
      list = [];
    };
    for (const l of lines) {
      const m = /^- (.*)$/.exec(l);
      if (m) {
        if (para.length) flush();
        list.push(m[1]!);
      } else {
        if (list.length) flush();
        para.push(l);
      }
    }
    flush();
  }
  const ph = new RegExp(`${NUL}(\\d+)${NUL}`, "g");
  const resolve = (s: string): string => s.replace(ph, (_, i: string) => resolve(stash[Number(i)]!));
  return resolve(out.join(""));
}
