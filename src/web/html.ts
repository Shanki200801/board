import { PWA_HEAD } from "./pwa";
/** Minimal HTML layout and escaping for the owner's pages. */

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** The wordmark glyph: three lanes of falling height, the board's Todo → Doing → Done. Static markup. */
export const MARK = `<svg class="mark" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><rect x="2" y="2" width="4.5" height="16" rx="2.25"/><rect x="7.75" y="2" width="4.5" height="11" rx="2.25" opacity=".7"/><rect x="13.5" y="2" width="4.5" height="6" rx="2.25" opacity=".45"/></svg>`;

// Mobile: one column at a time, picked by CSS-only radio "segments" (no client JS). Rules for up to 10 columns.
const SEG = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const SEG_CSS =
  SEG.map((i) => `#seg${i}:checked~.cols .c${i}`).join(",") + "{display:block}" +
  SEG.map((i) => `#seg${i}:checked~.seg label[for=seg${i}]`).join(",") + "{background:var(--surface);color:var(--fg);box-shadow:var(--sh1),inset 0 0 0 1px var(--line)}" +
  SEG.map((i) => `#seg${i}:focus-visible~.seg label[for=seg${i}]`).join(",") + "{outline:2px solid var(--accent);outline-offset:-2px}";

// Spacing is a 4/8 px scale; radii step up with the size of the thing (chip 6, control 8, card 10, panel 12).
const STYLE = `:root{color-scheme:light dark;--bg:#f7f7f5;--surface:#fff;--lane:#efefec;--fg:#1b1c1f;--muted:#5f626a;--faint:#8d9098;--line:#e5e5e1;--strong:#cfcfca;--hover:#ebebe7;--accent:#3b5bdb;--on-accent:#fff;--danger:#c4352b;--ok:#1a7f37;--sh1:0 1px 2px rgba(16,17,20,.06);--sh2:0 6px 16px -4px rgba(16,17,20,.12),0 1px 3px rgba(16,17,20,.06)}
@media (prefers-color-scheme:dark){:root{--bg:#121316;--surface:#1f2024;--lane:#18191c;--fg:#ececef;--muted:#a1a4ab;--faint:#72757d;--line:#2a2b30;--strong:#3b3c42;--hover:#28292e;--accent:#8a9cff;--on-accent:#111426;--danger:#ff7b70;--ok:#5ccf7d;--sh1:0 1px 2px rgba(0,0,0,.3);--sh2:0 8px 20px -6px rgba(0,0,0,.6),0 1px 3px rgba(0,0,0,.4)}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;-webkit-tap-highlight-color:transparent}
body{font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased;max-width:720px;margin:0 auto;padding:max(32px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(32px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));color:var(--fg);background:var(--bg)}
body.app{max-width:none;padding:0}
h1{font-size:22px;font-weight:650;letter-spacing:-.018em;line-height:1.25;margin:0 0 8px;overflow-wrap:anywhere}
h2{font-size:15px;font-weight:600;letter-spacing:-.006em;margin:0 0 4px}
a{color:var(--accent);text-underline-offset:2px}
.muted,small{color:var(--muted)}.ok{color:var(--ok)}.err{color:var(--danger)}
code{background:var(--hover);padding:1px 5px;border-radius:4px;font-size:.88em}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
svg{flex:none}
.btn,button{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:40px;padding:0 16px;border-radius:8px;border:1px solid var(--strong);background:var(--surface);color:var(--fg);text-decoration:none;cursor:pointer;font:inherit;font-size:14px;font-weight:500;white-space:nowrap;box-shadow:var(--sh1);transition:background-color .12s,border-color .12s,box-shadow .12s}
.btn:hover,button:hover{border-color:var(--faint)}
.btn.primary,button.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.btn.primary:hover,button.primary:hover{background:color-mix(in srgb,var(--accent) 88%,var(--fg))}
button.ghost{background:transparent;border-color:transparent;box-shadow:none;color:var(--muted);width:40px;padding:0;font-size:16px}
button.ghost:hover{background:var(--hover);color:var(--fg)}
button.danger{color:var(--danger);background:transparent;border-color:color-mix(in srgb,var(--danger) 45%,transparent);box-shadow:none}
button.danger:hover{background:color-mix(in srgb,var(--danger) 9%,transparent);border-color:var(--danger)}
button:disabled{opacity:.3;cursor:default;pointer-events:none}
label{display:block;margin:16px 0 0}
.lbl{display:block;font-size:13px;font-weight:500;color:var(--fg);margin-bottom:6px}
.lbl small{font-weight:400;color:var(--faint);margin-left:4px}
input[type=text],input[type=search],textarea,select{width:100%;min-height:40px;padding:8px 12px;border:1px solid var(--strong);border-radius:8px;background:var(--surface);color:var(--fg);font:inherit;font-size:16px;transition:border-color .12s,box-shadow .12s}
input::placeholder,textarea::placeholder{color:var(--faint)}
textarea{resize:vertical;line-height:1.5}
select{appearance:none;padding-right:32px;background:var(--surface) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' fill='none' stroke='%23888' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3 4.5 6 7.5 9 4.5'/%3E%3C/svg%3E") no-repeat right 12px center}
input:focus,textarea:focus,select:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 22%,transparent)}
fieldset{border:0;padding:0;margin:16px 0 0;min-width:0}legend{padding:0}
.top{position:sticky;top:0;z-index:5;background:color-mix(in srgb,var(--bg) 85%,transparent);-webkit-backdrop-filter:saturate(1.6) blur(14px);backdrop-filter:saturate(1.6) blur(14px);border-bottom:1px solid var(--line);padding-top:env(safe-area-inset-top)}
.bar,.tabs,.main{max-width:1200px;margin:0 auto}
.bar{display:flex;align-items:center;gap:8px;height:52px;padding:0 max(12px,env(safe-area-inset-right)) 0 max(16px,env(safe-area-inset-left))}
.brand{display:flex;align-items:center;gap:8px;font-size:16px;font-weight:650;letter-spacing:-.02em;color:var(--fg);text-decoration:none;margin-right:auto}
.mark{fill:var(--accent)}
.search{display:none;position:relative;flex:1;max-width:320px}
.search svg{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--faint);pointer-events:none}
.search input{height:36px;min-height:0;padding:0 12px 0 32px;background:var(--lane);border-color:transparent;font-size:14px}
.nav{display:flex;align-items:center}
.link{display:inline-flex;align-items:center;height:36px;padding:0 10px;border-radius:8px;color:var(--muted);text-decoration:none;font-size:14px;font-weight:500}
.link:hover{color:var(--fg);background:var(--hover)}
.link[aria-current]{color:var(--fg);background:var(--hover)}
.tabs{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;padding:0 max(16px,env(safe-area-inset-right)) 10px max(16px,env(safe-area-inset-left));-webkit-overflow-scrolling:touch}
.tabs::-webkit-scrollbar{display:none}
.tab{flex:none;display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 12px;border:1px solid transparent;border-radius:8px;color:var(--muted);text-decoration:none;font-size:14px;font-weight:500;white-space:nowrap}
.tab::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--b,var(--accent))}
.tab:hover{color:var(--fg);background:var(--hover)}
.tab[aria-current]{color:var(--fg);background:var(--surface);border-color:var(--line);box-shadow:var(--sh1)}
.main{padding:24px max(16px,env(safe-area-inset-right)) max(64px,calc(32px + env(safe-area-inset-bottom))) max(16px,env(safe-area-inset-left))}
.main.narrow{max-width:680px}
.desc{color:var(--muted);font-size:14px;margin:0;max-width:60ch}
.quick{display:flex;align-items:center;gap:8px;margin:20px 0 24px;padding:4px 4px 4px 12px;background:var(--surface);border:1px solid var(--strong);border-radius:10px;box-shadow:var(--sh1);transition:border-color .12s,box-shadow .12s}
.quick:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 22%,transparent)}
.quick>svg{color:var(--faint)}
.quick input[type=text]{flex:1;min-width:0;border:0;background:transparent;padding:0 4px;box-shadow:none}
.quick button{height:36px}
.segr{position:absolute;opacity:0;pointer-events:none}
.seg{display:flex;gap:4px;background:var(--lane);border-radius:10px;padding:4px;margin-bottom:16px}
.seg label{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;margin:0;height:36px;border-radius:7px;font-size:14px;font-weight:500;color:var(--muted);cursor:pointer;user-select:none;-webkit-user-select:none}
.n{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:var(--hover);color:var(--muted);font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}
.cols .col{display:none}
${SEG_CSS}
.col h2{display:none;align-items:center;gap:8px;font-size:13px;color:var(--fg);margin:0;padding:6px 6px 12px}
.col h2::before{content:"";width:12px;height:12px;border-radius:50%;border:1.5px solid var(--faint)}
.col.c1 h2::before{border-color:var(--accent);background:conic-gradient(var(--accent) 0 50%,transparent 0) content-box;padding:1.5px}
.col.done h2::before{border-color:var(--accent);background:var(--accent) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none' stroke='white' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m3.5 6.2 1.7 1.7 3.3-3.6'/%3E%3C/svg%3E") center/100%}
.col h2 .n{background:var(--surface);box-shadow:inset 0 0 0 1px var(--line)}
.cards{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;min-height:48px}
.cards:empty::after{content:"No cards yet. Add one above.";display:block;padding:24px 16px;text-align:center;color:var(--faint);font-size:13px;border:1px dashed var(--strong);border-radius:10px}
.c1 .cards:empty::after{content:"Drag a card here when you start on it."}
.done .cards:empty::after{content:"Finished cards land here."}
.kc a{display:block;padding:12px 14px;background:var(--surface);border:1px solid var(--line);border-radius:10px;color:inherit;text-decoration:none;box-shadow:var(--sh1);transition:border-color .15s,box-shadow .15s,transform .15s}
.kt{display:block;font-weight:500;line-height:1.35;overflow-wrap:anywhere}
.kb{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;color:var(--muted);font-size:13px;line-height:1.45;margin-top:4px;overflow-wrap:anywhere}
.col.done .kt{color:var(--muted)}
.tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:10px}
.tag{font-size:12px;line-height:20px;color:var(--muted);background:var(--hover);padding:0 8px;border-radius:6px}
.pip{flex:none;display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--b,var(--accent))}
.where{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);margin-top:10px}
.where .sep{color:var(--faint)}
.tab.all::before{background:conic-gradient(#5e6ad2 0 25%,#1f9e8f 0 50%,#e0883e 0 75%,#d3a521 0)}
.kc.tint a{background:color-mix(in srgb,var(--b) 13%,var(--surface));border-color:color-mix(in srgb,var(--b) 28%,var(--line));border-left:4px solid var(--b)}
.kc.tint .where{margin-top:8px;font-weight:500}
@media (prefers-color-scheme:dark){.kc.tint a{background:color-mix(in srgb,var(--b) 20%,var(--surface));border-color:color-mix(in srgb,var(--b) 35%,var(--line))}}
@media (hover:hover){.kc a:hover{border-color:var(--strong);box-shadow:var(--sh2);transform:translateY(-1px)}}
@media (min-width:760px){.search{display:block}.only-m{display:none}.seg{display:none}.col h2{display:flex}.cols{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:16px;align-items:start}.cols .col{display:block;background:var(--lane);border-radius:12px;padding:8px;min-height:200px}.main{padding-top:32px}h1{font-size:24px}.bar,.tabs,.main{padding-left:24px;padding-right:24px}.bar{gap:16px;height:56px}}
.back{display:inline-flex;align-items:center;gap:4px;height:32px;margin:-4px 0 12px -6px;padding:0 8px 0 4px;border-radius:8px;color:var(--muted);text-decoration:none;font-size:14px}.back:hover{color:var(--fg);background:var(--hover)}
.crumb{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:12px;background:var(--surface);box-shadow:inset 0 0 0 1px var(--line);color:var(--muted);font-size:12px;font-weight:500;margin:0 0 12px}
.detail h1{font-size:26px}
.prose{margin-top:16px;line-height:1.65;overflow-wrap:anywhere}.prose p{margin:0 0 12px}.prose ul{margin:0 0 12px;padding-left:20px}.prose li{margin:2px 0}
.meta{color:var(--faint);font-size:13px;margin:20px 0 0}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:20px;margin-top:32px;box-shadow:var(--sh1)}
.panel>h2{margin-bottom:4px}
.row{display:flex;gap:8px}.row>*{flex:1;min-width:0;margin:0}.row>:first-child{flex:1.5}
.sub{font-weight:400;color:var(--muted);font-size:12px;margin-bottom:4px}
.actions{display:flex;align-items:center;gap:8px;margin-top:20px}.grow{flex:1}
.zone{display:flex;align-items:center;flex-wrap:wrap;gap:12px 16px;margin:24px -20px -20px;padding:16px 20px;border-top:1px solid var(--line);background:color-mix(in srgb,var(--danger) 4%,var(--surface));border-radius:0 0 12px 12px}
.zone div{flex:1;min-width:180px}.zone strong{display:block;font-size:14px;font-weight:600}.zone p{margin:2px 0 0;font-size:13px;color:var(--muted)}
.hint{font-size:13px;color:var(--muted);margin:6px 0 0}
.results,.blist{list-style:none;padding:0;margin:16px 0;display:flex;flex-direction:column;gap:8px}
.blist{gap:16px}
.brow{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px 20px 20px;box-shadow:var(--sh1)}
.bhead{display:flex;align-items:center;gap:10px;font-weight:600;font-size:16px}.bhead .pip{width:10px;height:10px}.bhead a{color:var(--fg);text-decoration:none}.bhead a:hover{text-decoration:underline}
.bhead .id{margin-left:auto;font-weight:500;font-size:12px;color:var(--muted);background:var(--hover);padding:0 8px;border-radius:6px;line-height:20px}
details.arch{margin-top:16px;padding-top:12px;border-top:1px solid var(--line);font-size:14px;color:var(--muted)}details.arch summary{cursor:pointer;width:max-content;color:var(--danger);font-weight:500;padding:4px 0}details.arch p{margin:8px 0 12px}
.sbig{position:relative;margin:16px 0 8px}.sbig svg{position:absolute;left:14px;top:50%;transform:translateY(-50%);color:var(--faint);pointer-events:none}.sbig input{height:48px;padding-left:40px;border-radius:10px;box-shadow:var(--sh1)}
.count{font-size:13px;color:var(--muted);margin:16px 0 0}
.empty{text-align:center;color:var(--muted);padding:48px 16px}.empty h1{color:var(--fg)}.empty p{margin:8px auto 0;max-width:40ch}.empty .btn{margin-top:16px}
.glyph{display:inline-flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:12px;background:var(--surface);box-shadow:inset 0 0 0 1px var(--line);color:var(--faint);margin-bottom:16px}
body.login{display:grid;place-items:center;min-height:100vh;min-height:100dvh;max-width:none;padding-top:max(24px,env(safe-area-inset-top))}
.sign{width:100%;max-width:360px;text-align:center}
.sign .mark{width:40px;height:40px;margin-bottom:12px}
.sign h1{font-size:26px;margin-bottom:6px}
.sign p{color:var(--muted);margin:0 0 28px}
.sign .btn{width:100%;height:48px;font-size:15px}
.sign small{display:block;margin-top:20px;font-size:13px;color:var(--faint)}
@media (pointer:coarse){.btn,button,.link,.tab,.back{min-height:44px}.seg label{height:40px}button.ghost{width:44px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
.dnd .kc a{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;touch-action:manipulation}
.kc.lift{position:fixed;z-index:20;pointer-events:none;margin:0;list-style:none}
.kc.lift a{box-shadow:0 14px 32px -6px rgba(0,0,0,.28);border-color:var(--strong);transform:rotate(1.5deg)}
.kc-ph{list-style:none;border:1.5px dashed color-mix(in srgb,var(--accent) 55%,transparent);border-radius:10px;background:color-mix(in srgb,var(--accent) 7%,transparent)}
.kc-ph.away{opacity:.35}
.dragging,.dragging *{cursor:grabbing!important}
.tab.drop{color:var(--fg);background:color-mix(in srgb,var(--b,var(--accent)) 14%,var(--surface));border-color:var(--b,var(--accent))}
.toast{position:fixed;left:50%;bottom:calc(20px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:30;background:var(--fg);color:var(--bg);padding:10px 16px;border-radius:10px;font-size:14px;font-weight:500;box-shadow:0 8px 24px rgba(0,0,0,.25)}`;

/** `body` and `head` must already be escaped HTML. `cls` is a fixed class name for <body>. */
export function page(title: string, body: string, status = 200, headers: HeadersInit = {}, cls = "", head = ""): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">${PWA_HEAD}<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#f7f7f5" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#121316" media="(prefers-color-scheme: dark)"><title>${esc(title)}</title><style>${STYLE}</style>${head}<script defer src="https://tally.shashank200801.workers.dev/t.js" data-site="board"></script></head><body${cls ? ` class="${esc(cls)}"` : ""}>${body}</body></html>`;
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
