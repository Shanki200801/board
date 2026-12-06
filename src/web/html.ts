/** Minimal HTML layout and escaping for the owner's pages. */

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

// Mobile: one column at a time, picked by CSS-only radio "segments" (no client JS). Rules for up to 6 columns.
const SEG = [0, 1, 2, 3, 4, 5];
const SEG_CSS =
  SEG.map((i) => `#seg${i}:checked~.cols .c${i}`).join(",") + "{display:block}" +
  SEG.map((i) => `#seg${i}:checked~.seg label[for=seg${i}]`).join(",") + "{background:var(--surface);color:var(--fg);box-shadow:0 1px 2px rgba(0,0,0,.1)}" +
  SEG.map((i) => `#seg${i}:focus-visible~.seg label[for=seg${i}]`).join(",") + "{outline:2px solid var(--accent);outline-offset:-2px}";

const STYLE = `:root{color-scheme:light dark;--bg:#fbfbfa;--surface:#fff;--fg:#1f2023;--muted:#686c73;--faint:#9a9da4;--line:#e8e8e5;--strong:#d6d6d2;--hover:#f1f1ef;--accent:#5e6ad2;--danger:#c93b30;--shadow:0 1px 2px rgba(20,20,20,.04)}
@media (prefers-color-scheme:dark){:root{--bg:#111214;--surface:#1a1b1e;--fg:#e8e9eb;--muted:#a0a3aa;--faint:#6e7178;--line:#26272b;--strong:#36373c;--hover:#222327;--accent:#8a92ff;--danger:#ff7a6e;--shadow:none}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased;max-width:720px;margin:2rem auto;padding:0 1rem;color:var(--fg);background:var(--bg)}
body.app{max-width:none;margin:0;padding:0}
h1{font-size:1.4rem;font-weight:650;letter-spacing:-.015em;line-height:1.25;margin:0 0 .5rem;overflow-wrap:anywhere}
h2{font-size:.9rem;font-weight:600;margin:0 0 .5rem}
a{color:var(--accent)}
.muted,small{color:var(--muted)}.ok{color:#1a7f37}.err{color:var(--danger)}
code{background:var(--hover);padding:.05rem .3rem;border-radius:4px;font-size:.88em}
a.btn,button{display:inline-flex;align-items:center;justify-content:center;gap:.35rem;height:2.5rem;padding:0 1rem;border-radius:8px;border:1px solid var(--strong);background:var(--surface);color:var(--fg);text-decoration:none;cursor:pointer;font:inherit;font-weight:500;white-space:nowrap}
a.btn:hover,button:hover{border-color:var(--faint)}
button.primary{background:var(--fg);border-color:var(--fg);color:var(--bg)}
button.ghost{background:transparent;border-color:transparent;color:var(--muted);padding:0 .7rem}
button.ghost:hover{background:var(--hover)}
button.danger{color:var(--danger);background:transparent}
button:disabled{opacity:.35;cursor:default}
label{display:block;margin:.85rem 0 0}
.lbl{display:block;font-size:.8rem;font-weight:500;color:var(--muted);margin-bottom:.3rem}
.lbl small{font-weight:400;color:var(--faint)}
input[type=text],input[type=search],textarea,select{width:100%;padding:.55rem .7rem;border:1px solid var(--strong);border-radius:8px;background:var(--bg);color:var(--fg);font:inherit;font-size:16px}
textarea{resize:vertical;line-height:1.5}
input:focus,textarea:focus,select:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 22%,transparent)}
fieldset{border:0;padding:0;margin:.85rem 0 0}legend{padding:0}
.top{position:sticky;top:0;z-index:5;background:color-mix(in srgb,var(--bg) 86%,transparent);-webkit-backdrop-filter:saturate(1.6) blur(14px);backdrop-filter:saturate(1.6) blur(14px);border-bottom:1px solid var(--line)}
.bar,.tabs,.main{max-width:1180px;margin:0 auto}
.bar{display:flex;align-items:center;gap:.75rem;padding:.6rem 1rem .2rem}
.brand{font-weight:700;letter-spacing:-.02em;color:var(--fg);text-decoration:none}
.search{flex:1;max-width:340px;margin-left:auto}
.search input{height:2.25rem;padding:.3rem .75rem;background:var(--hover);border-color:transparent;border-radius:8px}
.link{color:var(--muted);text-decoration:none;font-size:.875rem}.link:hover{color:var(--fg)}
.tabs{display:flex;gap:.15rem;overflow-x:auto;scrollbar-width:none;padding:0 .6rem;-webkit-overflow-scrolling:touch}
.tabs::-webkit-scrollbar{display:none}
.tab{flex:none;padding:.6rem .5rem .5rem;color:var(--muted);text-decoration:none;font-size:.875rem;font-weight:500;border-bottom:3px solid transparent;white-space:nowrap}
.tab:hover{color:var(--fg)}
.tab[aria-current]{color:var(--fg);border-bottom-color:var(--b,var(--accent))}
.main{padding:1.5rem 1rem 4rem}
.main.narrow{max-width:680px}
.desc{color:var(--muted);font-size:.875rem;margin:0}
.quick{display:flex;gap:.5rem;margin:1.1rem 0 1.25rem}
.quick input{flex:1;height:2.5rem;background:var(--surface)}
.segr{position:absolute;opacity:0;pointer-events:none}
.seg{display:flex;gap:2px;background:var(--hover);border-radius:9px;padding:3px;margin-bottom:1rem}
.seg label{flex:1;margin:0;text-align:center;padding:.4rem .25rem;border-radius:7px;font-size:.875rem;font-weight:500;color:var(--muted);cursor:pointer;user-select:none}
.n{color:var(--faint);font-weight:500;font-variant-numeric:tabular-nums}
.cols .col{display:none}
${SEG_CSS}
.col h2{display:none;gap:.45rem;font-size:.8rem;color:var(--muted);margin:0 0 .65rem;padding:0 .2rem}
.cards{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:.5rem;min-height:3rem}
.cards:empty::after{content:"Nothing here";display:block;padding:1.4rem 1rem;text-align:center;color:var(--faint);font-size:.8rem;border:1px dashed var(--line);border-radius:10px}
.kc a{display:block;padding:.75rem .85rem;background:var(--surface);border:1px solid var(--line);border-radius:10px;color:inherit;text-decoration:none;box-shadow:var(--shadow);transition:border-color .12s}
.kc a:hover{border-color:var(--strong)}
.kt{display:block;font-weight:500;line-height:1.35;overflow-wrap:anywhere}
.kb{display:block;color:var(--muted);font-size:.8125rem;margin-top:.2rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.col.done .kt{color:var(--muted)}
.tags{display:flex;flex-wrap:wrap;gap:.3rem;margin-top:.5rem}
.tag{font-size:.75rem;line-height:1.5;color:var(--muted);background:var(--hover);padding:0 .45rem;border-radius:99px}
.pip{flex:none;display:inline-block;width:3px;height:.95em;border-radius:2px;background:var(--b,var(--accent))}
.where{display:flex;align-items:center;gap:.4rem;font-size:.75rem;color:var(--muted);margin-top:.5rem}
@media (min-width:760px){.seg{display:none}.col h2{display:flex}.cols{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:1.25rem;align-items:start}.cols .col{display:block}.main{padding:2rem 1.5rem 4rem}.bar{padding:.7rem 1.5rem .2rem}.tabs{padding:0 1.1rem}}
.back{display:inline-block;color:var(--muted);text-decoration:none;font-size:.875rem;margin-bottom:1.1rem}.back:hover{color:var(--fg)}
.crumb{display:flex;align-items:center;gap:.45rem;color:var(--muted);font-size:.8rem;margin:0 0 .4rem}
.detail h1{font-size:1.5rem}
.prose{margin-top:1rem;line-height:1.65;overflow-wrap:anywhere}.prose p{margin:0 0 .8rem}.prose ul{margin:0 0 .8rem;padding-left:1.25rem}
.meta{color:var(--faint);font-size:.8rem;margin:1.25rem 0 0}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:1.1rem 1.1rem 1.2rem;margin-top:1.75rem;box-shadow:var(--shadow)}
.row{display:flex;gap:.5rem}.row>*{flex:1;min-width:0}
.actions{display:flex;align-items:center;gap:.5rem;margin-top:1.1rem}.grow{flex:1}
.hint{font-size:.8rem;color:var(--faint);margin:.35rem 0 0}
.results,.blist{list-style:none;padding:0;margin:1rem 0;display:flex;flex-direction:column;gap:.6rem}
.brow{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:1rem 1.1rem 1.1rem;box-shadow:var(--shadow)}
.bhead{display:flex;align-items:center;gap:.5rem;font-weight:600}.bhead a{color:var(--fg);text-decoration:none}.bhead .id{margin-left:auto;font-weight:400;font-size:.75rem;color:var(--faint)}
details.arch{margin-top:.75rem;font-size:.85rem;color:var(--muted)}details.arch summary{cursor:pointer;width:max-content}details.arch p{margin:.4rem 0}
.empty{text-align:center;color:var(--muted);padding:3rem 1rem}.empty h1{color:var(--fg)}
.foot{margin-top:2rem;text-align:center}
.dnd .kc a{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;touch-action:manipulation}
.kc.lift{position:fixed;z-index:20;pointer-events:none;margin:0;list-style:none}
.kc.lift a{box-shadow:0 10px 28px rgba(0,0,0,.18);border-color:var(--strong);transform:rotate(1.2deg)}
.kc-ph{list-style:none;border:1.5px dashed var(--strong);border-radius:10px;background:var(--hover)}
.kc-ph.away{opacity:.35}
.dragging,.dragging *{cursor:grabbing!important}
.tab.drop{color:var(--fg);border-bottom-color:var(--b,var(--accent));background:var(--hover);border-radius:6px 6px 0 0}
.toast{position:fixed;left:50%;bottom:calc(1.25rem + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:30;background:var(--fg);color:var(--bg);padding:.6rem 1rem;border-radius:8px;font-size:.875rem;box-shadow:0 6px 20px rgba(0,0,0,.2)}`;

/** `body` and `head` must already be escaped HTML. `cls` is a fixed class name for <body>. */
export function page(title: string, body: string, status = 200, headers: HeadersInit = {}, cls = "", head = ""): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${esc(title)}</title><style>${STYLE}</style>${head}</head><body${cls ? ` class="${esc(cls)}"` : ""}>${body}</body></html>`;
  const h = new Headers(headers);
  h.set("content-type", "text/html; charset=utf-8");
  h.set("x-frame-options", "DENY");
  h.set("referrer-policy", "no-referrer");
  return new Response(html, { status, headers: h });
}

export function redirect(location: string, cookies: string[] = [], status: 302 | 303 = 302): Response {
  const h = new Headers({ location });
  for (const c of cookies) h.append("set-cookie", c);
  return new Response(null, { status, headers: h });
}
