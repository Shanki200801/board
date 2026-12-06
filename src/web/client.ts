/**
 * The only client script: pointer-based drag and drop on the board page, served as /app.js.
 * Static text, no data interpolated. Without it, the card page's "Move to…" select still works.
 *
 * - Touch: a 150 ms long-press lifts the card; moving > 8 px first cancels it, so the page still scrolls.
 * - Mouse/pen: the drag starts as soon as the pointer moves 4 px with the button down (a plain click still opens the card).
 * - Drop in a column list → POST /ui/move { card, column, before, after }.
 * - On the All view, lists carry data-colname instead: the drop sends { card, columnName } (no before/after) and the
 *   server picks the same-named column of the card's own board, at the top.
 * - Drop on another board's tab → POST /ui/move { card, board } (server picks the same-named column, at the top).
 * - Phone (one column visible): hovering a segment tab (Todo / Doing / Done) switches to that column and the
 *   placeholder jumps to its top; keep dragging to position, then let go.
 * - On failure the card goes back where it was and a toast says "Couldn't move".
 */
export const CLIENT_JS = `(function () {
  "use strict";
  var meta = document.querySelector('meta[name="csrf"]');
  if (!meta || !window.PointerEvent) return;
  var token = meta.getAttribute("content") || "";
  var root = document.documentElement;
  root.classList.add("dnd");

  var HOLD_MS = 150, SLOP = 8, MOUSE_SLOP = 4, EDGE = 56;
  var pend = null;   // { li, id, x, y, touch, timer }
  var drag = null;   // { li, id, ph, home, next, dx, dy, tab }
  var swallowUntil = 0; // swallow the click a drag's release may produce (it can land in a later task on touch)

  function cardOf(t) { return t && t.closest ? t.closest("li.kc[data-card]") : null; }
  function listOf(t) { return t && t.closest ? t.closest("ol.cards[data-column],ol.cards[data-colname]") : null; }

  document.addEventListener("pointerdown", function (e) {
    if (drag || pend || !e.isPrimary) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    var li = cardOf(e.target);
    if (!li || !listOf(li)) return;
    pend = { li: li, id: li.getAttribute("data-card"), x: e.clientX, y: e.clientY, pid: e.pointerId, touch: e.pointerType === "touch", timer: 0 };
    if (pend.touch) pend.timer = setTimeout(function () { var p = pend; pend = null; if (p) start(p, p.x, p.y); }, HOLD_MS);
  });

  document.addEventListener("pointermove", function (e) {
    if (pend && e.pointerId === pend.pid) {
      var d = Math.hypot(e.clientX - pend.x, e.clientY - pend.y);
      if (pend.touch) { if (d > SLOP) cancelPending(); }
      else if (d > MOUSE_SLOP) { var p = pend; pend = null; start(p, e.clientX, e.clientY); }
      return;
    }
    if (drag && e.pointerId === drag.pid) { e.preventDefault(); moveTo(e.clientX, e.clientY); }
  });

  document.addEventListener("pointerup", function (e) {
    if (pend && e.pointerId === pend.pid) cancelPending();
    else if (drag && e.pointerId === drag.pid) drop();
  });
  document.addEventListener("pointercancel", function (e) {
    if (pend && e.pointerId === pend.pid) cancelPending();
    else if (drag && e.pointerId === drag.pid) abort();
  });
  // While lifted, keep the page from scrolling under the finger (needs a non-passive listener).
  document.addEventListener("touchmove", function (e) { if (drag) e.preventDefault(); }, { passive: false });
  document.addEventListener("contextmenu", function (e) { if (pend || drag) e.preventDefault(); });
  document.addEventListener("dragstart", function (e) { if (cardOf(e.target)) e.preventDefault(); });
  document.addEventListener("keydown", function (e) { if (drag && e.key === "Escape") abort(); });
  // Never leave a drag stuck if the pointerup is lost.
  document.addEventListener("lostpointercapture", function (e) {
    if (drag && e.target === drag.li && e.pointerId === drag.pid) abort();
  });
  window.addEventListener("blur", function () { cancelPending(); if (drag) abort(); });
  document.addEventListener("click", function (e) {
    if (swallowUntil && Date.now() < swallowUntil) { e.preventDefault(); e.stopPropagation(); }
    swallowUntil = 0;
  }, true);

  function cancelPending() { if (pend) { clearTimeout(pend.timer); pend = null; } }

  function start(p, x, y) {
    var li = p.li, r = li.getBoundingClientRect();
    var ph = document.createElement("li");
    ph.className = "kc-ph";
    ph.style.height = r.height + "px";
    drag = { li: li, id: p.id, pid: p.pid, ph: ph, home: li.parentNode, next: li.nextSibling, dx: x - r.left, dy: y - r.top, tab: null };
    li.parentNode.insertBefore(ph, li);
    // Lift the card out of its column: on a phone the home column gets hidden when another segment is picked.
    li.classList.add("lift");
    document.body.appendChild(li);
    try { li.setPointerCapture(p.pid); } catch (_) {}
    li.style.width = r.width + "px";
    li.style.left = "0px";
    li.style.top = "0px";
    place(x, y);
    root.classList.add("dragging");
    if (navigator.vibrate) { try { navigator.vibrate(8); } catch (_) {} }
  }

  function place(x, y) { drag.li.style.transform = "translate(" + (x - drag.dx) + "px," + (y - drag.dy) + "px)"; }

  function setTab(tab) {
    if (drag.tab === tab) return;
    if (drag.tab) drag.tab.classList.remove("drop");
    drag.tab = tab;
    if (tab) tab.classList.add("drop");
    drag.ph.classList.toggle("away", !!tab);
  }

  function moveTo(x, y) {
    place(x, y);
    if (y < EDGE) window.scrollBy(0, -12); else if (y > window.innerHeight - EDGE) window.scrollBy(0, 12);
    var el = document.elementFromPoint(x, y);
    if (!el) return;
    var tab = el.closest(".tabs a.tab[data-tab]");
    if (tab) { setTab(tab.getAttribute("aria-current") ? null : tab); return; }
    setTab(null);
    var seg = el.closest(".seg label[for]");
    if (seg) {
      var radio = document.getElementById(seg.htmlFor);
      var m = /^seg(\\d+)$/.exec(seg.htmlFor);
      var list = m && document.querySelector(".cols .c" + m[1] + " ol.cards");
      if (radio && list && !radio.checked) { radio.checked = true; list.insertBefore(drag.ph, list.firstChild); }
      return;
    }
    var ol = listOf(el);
    if (!ol) return;
    var kids = ol.querySelectorAll(":scope > li.kc[data-card]");
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k === drag.li) continue;
      var r = k.getBoundingClientRect();
      if (y < r.top + r.height / 2) { if (drag.ph.nextSibling !== k) ol.insertBefore(drag.ph, k); return; }
    }
    if (ol.lastChild !== drag.ph) ol.appendChild(drag.ph);
  }

  function settle(d) {
    d.li.classList.remove("lift");
    d.li.style.width = d.li.style.left = d.li.style.top = d.li.style.transform = "";
    if (d.ph.parentNode) d.ph.parentNode.removeChild(d.ph);
    if (d.tab) d.tab.classList.remove("drop");
    try { d.li.releasePointerCapture(d.pid); } catch (_) {}
    root.classList.remove("dragging");
    swallowUntil = Date.now() + 500;
  }

  function goHome(d) {
    d.home.insertBefore(d.li, d.next && d.next.parentNode === d.home ? d.next : null);
    recount();
    // On a phone, show the column the card went back to.
    var col = d.home.closest(".col");
    var m = col && /\\bc(\\d+)\\b/.exec(col.className);
    var radio = m && document.getElementById("seg" + m[1]);
    if (radio) radio.checked = true;
  }

  function abort() { var d = drag; drag = null; settle(d); goHome(d); }

  function neighbour(n, dir, skip) {
    while (n && (n === skip || !(n.nodeType === 1 && n.matches("li.kc[data-card]")))) n = n[dir];
    return n ? n.getAttribute("data-card") : null;
  }

  function drop() {
    var d = drag; drag = null;
    if (d.tab) {
      var board = d.tab.getAttribute("data-tab");
      settle(d);
      d.li.parentNode.removeChild(d.li);
      recount();
      send({ card: d.id, board: board }, d);
      return;
    }
    var ol = d.ph.parentNode;
    var before = neighbour(d.ph.nextSibling, "nextSibling", d.li);
    var after = neighbour(d.ph.previousSibling, "previousSibling", d.li);
    var byName = ol.getAttribute("data-colname");
    ol.insertBefore(d.li, d.ph);
    settle(d);
    // All view: order inside a column isn't meaningful, so a drop in the card's own column changes nothing.
    if (byName !== null && ol === d.home) { goHome(d); return; }
    if (ol === d.home && d.li.nextSibling === (d.next && d.next.parentNode === ol ? d.next : null)) return;
    recount();
    send(byName !== null ? { card: d.id, columnName: byName } : { card: d.id, column: ol.getAttribute("data-column"), before: before, after: after }, d);
  }

  function send(body, d) {
    fetch("/ui/move", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", "x-csrf": token },
      body: JSON.stringify(body)
    }).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); })
      .catch(function () { goHome(d); toast("Couldn't move"); });
  }

  function recount() {
    var cols = document.querySelectorAll(".cols .col");
    for (var i = 0; i < cols.length; i++) {
      var ol = cols[i].querySelector("ol.cards");
      if (!ol) continue;
      var n = String(ol.querySelectorAll(":scope > li.kc[data-card]").length);
      var h = cols[i].querySelector("h2 .n");
      if (h) h.textContent = n;
      var m = /\\bc(\\d+)\\b/.exec(cols[i].className);
      var s = m && document.querySelector('.seg label[for="seg' + m[1] + '"] .n');
      if (s) s.textContent = n;
    }
  }

  function toast(msg) {
    var t = document.createElement("div");
    t.className = "toast";
    t.setAttribute("role", "status");
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 3000);
  }
})();
`;

export function appJs(): Response {
  return new Response(CLIENT_JS, {
    headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" },
  });
}
