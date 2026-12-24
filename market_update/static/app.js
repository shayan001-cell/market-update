/* Market Update client. Renders the report JSON (embedded or fetched) and
   handles refresh, auto-update polling, theme, tabs and stock detail. */
(function () {
  "use strict";

  // Theme colours for canvas and SVG code, which cannot read CSS variables. tokens.json is the source;
  // tok("rise-400") reads --p-rise-400 from tokens.css, tokA() adds an alpha.
  const TOKC = new Map();
  const tok = (name) => {
    if (!TOKC.has(name)) TOKC.set(name, (getComputedStyle(document.documentElement).getPropertyValue("--p-" + name).trim() || "#9C9CA8").toUpperCase());
    return TOKC.get(name);
  };
  const tokA = (name, a) => { const h = tok(name).replace("#", ""); return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`; };

  // Listbox: the replacement for a native <select> (house rule). A button announces the current value and
  // opens a role=listbox; arrows, Home/End, typeahead, Enter/Space pick, Escape/Tab close. Picking calls
  // LBX_PICK[name](value). Markup: lbx(name, label, [[value, text], ...], current).
  // Line icons for marks that used to be dingbats (no emoji or symbol characters in the UI)
  const ICO = {
    check: '<svg class="ico" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.5 5 9l4.5-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    x: '<svg class="ico" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3 3 9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    star: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  };
  let lbxSeq = 0;
  // Company marks: the logo when the image service has one, the ticker's first letters otherwise.
  const logoOk = (t) => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(t || "");
  // Some marks are drawn in white for dark pages and some in black for light ones: read each image once and give it
  // the tile it shows up on (light or dark). An image with nothing in it falls back to the letters.
  const LOGO_TONE = {};
  const tlogo = (t, k) => { const tone = LOGO_TONE[t]; return `<span class="tlogo${k ? " " + k : ""}${tone && tone !== "none" ? " " + tone : ""}" aria-hidden="true"><span class="tl-m">${String(t || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 2)}</span>${logoOk(t) && tone !== "none" ? `<img${tone ? ' class="ok"' : ""} data-t="${t}" src="https://financialmodelingprep.com/image-stock/${encodeURIComponent(t)}.png" alt="" loading="lazy" decoding="async" crossorigin="anonymous" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}</span>`; };
  document.addEventListener("load", (e) => {
    const im = e.target; const box = im && im.tagName === "IMG" && im.parentElement; if (!box || !box.classList || !box.classList.contains("tlogo")) return;
    const t = im.dataset.t; let tone = LOGO_TONE[t];
    if (!tone) {
      tone = "lt";
      try { const c = document.createElement("canvas"); c.width = c.height = 16; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(im, 0, 0, 16, 16);
        const d = g.getImageData(0, 0, 16, 16).data; let n = 0, l = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 40) { n++; l += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }
        tone = n < 6 ? "none" : n < 250 && l / n > 205 ? "dk" : "lt"; } catch (err) {}
      LOGO_TONE[t] = tone;
    }
    if (tone === "none") im.remove(); else { box.classList.add(tone); im.classList.add("ok"); }
  }, true);
  // Small pictograms: one per vital sign, per sector and per overview heading.
  const VITAL_ICO = {
    "^VIX": '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8.5h3l1.6-4.5 2.6 8 1.7-5 1 1.5h3.1"/></g></svg>',
    "^TNX": '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 3.5l-9 9"/><circle cx="4.6" cy="4.6" r="1.9"/><circle cx="11.4" cy="11.4" r="1.9"/></g></svg>',
    "DX-Y.NYB": '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1.8v12.4M11.2 4.9C10.6 3.9 9.4 3.4 8 3.4c-1.8 0-3.1.9-3.1 2.3 0 3.2 6.4 1.4 6.4 4.7 0 1.4-1.4 2.3-3.3 2.3-1.6 0-2.9-.6-3.5-1.7"/></g></svg>',
    "CL=F": '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1.8c2.6 3.2 4.2 5.4 4.2 7.600a4.2 4.2 0 01-8.4 0C3.8 7.2 5.4 5 8 1.800z"/><path d="M6 9.800a2 2 0 001.6 1.9"/></g></svg>',
    "GC=F": '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5.2 6.200h5.600l1.2 3.600H4zM2.6 13.400l1.2-3.600h3.600l1.2 3.600zM8.6 13.400l1.2-3.600h3.6"/><path d="M6.8 2.200l1.2 1.2 1.2-1.2"/></g></svg>',
    "BTC-USD": '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5.4 3.400v9.200M5.4 3.400h3.400a2.25 2.25 0 010 4.500H5.400M5.4 7.900h4a2.35 2.35 0 010 4.700h-4M7 1.800v1.600M9.2 1.800v1.600M7 12.600v1.600M9.2 12.600v1.6"/></g></svg>',
  };
  const vico = (sym) => (VITAL_ICO[sym] ? `<span class="vico v-${sym.replace(/[^A-Za-z]/g, "").toLowerCase()}">${VITAL_ICO[sym]}</span>` : "");
  const SEC_ICO = [
    [/semi|tech|software/i, '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/></g></svg>'],
    [/comm|media/i, '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 0116 0M7.5 13a4.5 4.5 0 019 0"/><circle cx="12" cy="14" r="1.4"/><path d="M12 15.500V20"/></g></svg>'],
    [/financ|bank/i, '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-5 9 5M5 9v8M9 9v8M15 9v8M19 9v8M3 20h18"/></g></svg>'],
    [/energy|oil/i, '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 3L5 13h6l-1 8 8-11h-6z"/></g></svg>'],
    [/industr|aero|transport/i, '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.600l2.1 2.100M16.3 16.300l2.1 2.100M18.4 5.600l-2.1 2.100M7.7 16.300l-2.1 2.1"/></g></svg>'],
    [/staple/i, '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8h12l-1 11H7zM9 8V6.500a3 3 0 016 0V8"/></g></svg>'],
    [/disc|retail|consumer|home/i, '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h2l2 11h11l2-8H7"/><circle cx="9" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/></g></svg>'],
    [/utilit/i, '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3v6M15 3v6M7 9h10v3a5 5 0 01-10 0zM12 17v4"/></g></svg>'],
    [/real estate|reit/i, '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11l8-6 8 6M6 10v10h12V10M10 20v-5h4v5"/></g></svg>'],
    [/material|metal|gold|mining/i, '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.5 8-4.500M12 12v9"/></g></svg>'],
    [/health|bio|pharma/i, '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20s-7-4.4-7-9.500A4 4 0 0112 8a4 4 0 017 2.500C19 15.6 12 20 12 20z"/></g></svg>'],
  ];
  const SEC_DEF = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/></g></svg>';
  const secIco = (label) => `<span class="sico">${(SEC_ICO.find(([re]) => re.test(label || "")) || [0, SEC_DEF])[1]}</span>`;
  const HEAD_ICO = {
    star: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1.800l1.9 3.9 4.3.6-3.1 3 .7 4.300L8 11.600l-3.8 2 .7-4.3-3.1-3 4.3-.6z"/></g></svg>',
    moves: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 13V3.500M2.3 5.700l2.2-2.2 2.2 2.200M11.5 3v9.500M9.3 10.300l2.2 2.2 2.2-2.2"/></g></svg>',
    pulse: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8.5h3l1.6-4.5 2.6 8 1.7-5 1 1.5h3.1"/></g></svg>',
    map: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="6.5" height="7.5" rx="1"/><rect x="10" y="2" width="4" height="4" rx="1"/><rect x="10" y="7.5" width="4" height="6.5" rx="1"/><rect x="2" y="11" width="6.5" height="3" rx="1"/></g></svg>',
    people: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.8" cy="5.4" r="2.2"/><path d="M1.8 13.200c.3-2.3 1.9-3.6 4-3.600s3.7 1.3 4 3.600M10.6 3.400a2.2 2.2 0 010 4M11.8 9.800c1.4.4 2.2 1.6 2.4 3.4"/></g></svg>',
    cal: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3.2" width="12" height="10.8" rx="1.6"/><path d="M2 6.600h12M5.2 1.800v2.600M10.8 1.800v2.6"/></g></svg>',
    flow: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.500h7.500M7.3 2.300l2.2 2.2-2.2 2.200M14 11.500H6.500M8.7 9.300l-2.2 2.2 2.2 2.2"/></g></svg>',
    next: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.2"/><path d="M10.6 5.400L9 9 5.4 10.6 7 7z"/></g></svg>',
    trend: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12l3.6-4 2.6 2.400L13.8 4M10.4 4h3.400v3.4"/></g></svg>',
  };
  const hico = (k) => `<span class="hico h-${k}">${HEAD_ICO[k] || ""}</span>`;

  const LBX_PICK = {};
  const LBX_CHEV = '<svg class="lbx-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function lbx(name, label, opts, cur, placeholder) {
    const id = "lbx" + (++lbxSeq), sel = opts.find((o) => o[0] === cur);
    const shown = sel ? sel[1] : placeholder || (opts[0] && opts[0][1]) || "";
    return `<div class="lbx" data-lbx="${esc(name)}"><span class="lbx-lab" id="${id}-l">${esc(label)}</span>
      <button type="button" class="lbx-btn" id="${id}-b" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="${id}-l ${id}-b"><span class="lbx-v">${esc(shown)}</span>${LBX_CHEV}</button>
      <ul class="lbx-list" role="listbox" id="${id}-o" aria-labelledby="${id}-l" tabindex="-1" hidden>${opts.map(([v, t], k) => `<li role="option" id="${id}-${k}" data-v="${esc(v)}" aria-selected="${v === cur}">${esc(t)}</li>`).join("")}</ul></div>`;
  }
  function lbxOpen(box, open) {
    const btn = box.querySelector(".lbx-btn"), list = box.querySelector(".lbx-list");
    if (open) {
      document.querySelectorAll(".lbx-btn[aria-expanded=true]").forEach((b) => b !== btn && lbxOpen(b.closest(".lbx"), false));
      list.hidden = false; btn.setAttribute("aria-expanded", "true");
      const on = list.querySelector('[aria-selected="true"]') || list.querySelector("[role=option]");
      lbxActive(list, on); list.focus();
    } else { list.hidden = true; btn.setAttribute("aria-expanded", "false"); }
  }
  function lbxActive(list, li) {
    if (!li) return;
    list.querySelectorAll(".act").forEach((x) => x.classList.remove("act"));
    li.classList.add("act"); list.setAttribute("aria-activedescendant", li.id); li.scrollIntoView({ block: "nearest" });
  }
  function lbxChoose(box, li) {
    const v = li.getAttribute("data-v"), btn = box.querySelector(".lbx-btn");
    box.querySelectorAll("[role=option]").forEach((x) => x.setAttribute("aria-selected", String(x === li)));
    box.querySelector(".lbx-v").textContent = li.textContent; lbxOpen(box, false); btn.focus();
    const fn = LBX_PICK[box.getAttribute("data-lbx")]; if (fn) fn(v);
  }
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".lbx-btn"); if (btn) { const box = btn.closest(".lbx"); lbxOpen(box, btn.getAttribute("aria-expanded") !== "true"); return; }
    const li = e.target.closest(".lbx-list [role=option]"); if (li) { lbxChoose(li.closest(".lbx"), li); return; }
    document.querySelectorAll(".lbx-btn[aria-expanded=true]").forEach((b) => lbxOpen(b.closest(".lbx"), false));
  });
  let lbxType = "", lbxTypeT = 0;
  document.addEventListener("keydown", (e) => {
    const btn = e.target.closest && e.target.closest(".lbx-btn");
    if (btn && ["ArrowDown", "ArrowUp"].includes(e.key)) { e.preventDefault(); lbxOpen(btn.closest(".lbx"), true); return; }
    const list = e.target.closest && e.target.closest(".lbx-list"); if (!list) return;
    const box = list.closest(".lbx"), items = [...list.querySelectorAll("[role=option]")], at = items.indexOf(list.querySelector(".act"));
    const go = (k) => { e.preventDefault(); lbxActive(list, items[Math.max(0, Math.min(items.length - 1, k))]); };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (items[at]) lbxChoose(box, items[at]); }
    else if (e.key === "Escape") { e.preventDefault(); lbxOpen(box, false); box.querySelector(".lbx-btn").focus(); }
    else if (e.key === "Tab") lbxOpen(box, false);
    else if (e.key.length === 1 && /\S/.test(e.key)) {
      clearTimeout(lbxTypeT); lbxType += e.key.toLowerCase(); lbxTypeT = setTimeout(() => { lbxType = ""; }, 600);
      const k = items.findIndex((x) => x.textContent.toLowerCase().startsWith(lbxType)); if (k >= 0) go(k);
    }
  });

  // ---------------------------------------------------------------- state
  const EMBEDDED = document.getElementById("report-data");
  let API = ((document.querySelector('meta[name="mu-api-url"]') || {}).content || "").replace(/__API_URL__/, "").replace(/\/$/, "");
  const STATIC_MODE = !!EMBEDDED && !API;          // a static copy with an API behind it behaves like the app
  let authToken = null; try { authToken = localStorage.getItem("mu-token"); } catch (e) {}
  const mst = (location.hash.match(/[#&]st=([A-Za-z0-9_\-.]+)/) || [])[1];
  if (/[?&]signed_in=1/.test(location.search)) { try { localStorage.setItem("mu-last-active", String(Date.now())); } catch (e) {} }   // a fresh sign-in is fresh activity
  if (/[?&]device=1/.test(location.search)) { try { localStorage.setItem("mu-owner-device", "1"); } catch (e) {} }   // signed in through the owner's device link: stays in through quiet spells
  const ownerDevice = () => { try { return localStorage.getItem("mu-owner-device") === "1"; } catch (e) { return false; } };
  if (mst) { authToken = mst; try { localStorage.setItem("mu-token", mst); localStorage.setItem("mu-last-active", String(Date.now())); } catch (e) {} try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {} }
  // When the server stops answering (the tunnel address changed), re-read the address the site was built with.
  let apiRediscoveredAt = 0;
  async function rediscoverApi() {
    if (!EMBEDDED || Date.now() - apiRediscoveredAt < 30000) return false;
    apiRediscoveredAt = Date.now();
    try {
      const r = await fetch("api.json?cb=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return false;
      const j = await r.json(); const next = String(j.api || "").replace(/\/$/, "");
      if (next && next !== API) { API = next; return true; }
    } catch (e) {}
    return false;
  }
  const api = async (path, opts) => {
    const o = Object.assign({}, opts || {}); o.headers = Object.assign({}, o.headers || {}); if (API) o.credentials = "include"; if (authToken) o.headers["Authorization"] = "Bearer " + authToken;
    let res; try { res = await fetch(API + path, o); }
    catch (e) { if (o.signal && o.signal.aborted) throw e; if (await rediscoverApi()) res = await fetch(API + path, o); else throw e; }
    if (res.status === 401 && user && !/^\/api\/(me|auth\/)/.test(path)) sessionEnded();
    return res;
  };
  let report = null;
  let selectedTicker = null;
  let stockTab = "all";
  let sortKey = "swing";
  const tvLink = (t) => `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(t.replace("-", "."))}`;
  let charts = [];
  let firstRender = true;
  const VIEWS = [["home", "Overview", "1"], ["live", "Intraday", ""], ["liveview", "Intraday view", ""], ["charts", "Charts", ""], ["dayzone", "Day Trader Zone", ""], ["gex", "Gamma map", ""], ["crypto", "Crypto", ""], ["watch", "Watchlist", "2"], ["map", "Company map", ""], ["scan", "Scanner", "3"], ["stock", "Stocks", "4"], ["theme", "Themes", "5"], ["smart", "Filings & flow", "6"], ["macro", "Market context", "7"], ["admin", "Admin", "8"], ["record", "Track record", "9"], ["earnings", "Earnings", ""], ["xray", "Tipster X-ray", ""], ["bigbets", "Big money bets", ""], ["check", "Intraday check", ""], ["desk", "Trading desk", ""], ["guide", "Guide", "0"]];
  const PAGE_TITLES = { home: "Your market overview", live: "Live · Intraday", liveview: "Live · Intraday view", charts: "Live · Charts", dayzone: "Day Trader Zone", gex: "Gamma map", crypto: "OneView Crypto", watch: "Your watchlist", map: "Company map", scan: "Scanner", stock: "Stocks", theme: "Themes", smart: "Filings and flow", macro: "Market context", admin: "Admin", record: "Track record", earnings: "Earnings calendar", xray: "Tipster X-ray", bigbets: "Big money bets", check: "Intraday check", desk: "Trading desk", guide: "How to use OneView" };
  // analysis timeframe: changes which read leads on the overview, the watchlist and the stocks table
  let horizon = "swing"; try { horizon = localStorage.getItem("mu-horizon") || "swing"; } catch (e) {}
  const HORIZONS = [["day", "Day", "Day trading: today's price and volume"], ["swing", "Swing", "Swing trading: the next one to ten sessions"], ["long", "Long term", "Long-term investing: the business and the primary trend"]];
  const HZ_NAME = { day: "Day trading", swing: "Swing trading", long: "Long-term investing" };
  function setHorizon(h) { if (!HORIZONS.some((x) => x[0] === h)) return; horizon = h; try { localStorage.setItem("mu-horizon", h); } catch (e) {} sortKey = h === "day" ? "day" : "swing"; if (report) renderAll(); }
  function horizonBar() { const el = $("#horizon"); if (!el) return; const show = ["watch", "stock"].includes(currentView); el.hidden = !show; if (!show) return;   /* the Overview keeps one fixed read; the toggle lives on Watchlist and Stocks */
    el.innerHTML = HORIZONS.map(([k, l, t]) => `<button type="button" class="hz-btn ${horizon === k ? "on" : ""}" aria-pressed="${horizon === k}" data-horizon="${k}" title="${esc(t)}">${l}</button>`).join("");
    el.querySelectorAll("[data-horizon]").forEach((b) => b.addEventListener("click", () => setHorizon(b.getAttribute("data-horizon")))); }
  // the read that matches the chosen timeframe for one name
  function readFor(s) {
    if (!s) return null; const a = s.ai || {};
    if (horizon === "day") { if (!a.intraday) return null; const it = ST.intraday[a.intraday.choice]; return { word: it[0], cls: it[2], plain: it[1], conviction: convOf(a.intraday.confidence), why: [] }; }
    if (horizon === "long") { if (!a.long_term) return null; const lt = LT.stance[a.long_term.choice]; const q = a.long_term_quality ? Math.round(a.long_term_quality.score) : null; return { word: lt[0], cls: lt[2], plain: lt[1] + (q != null ? ` Business quality: ${LT.quality[q]}.` : ""), conviction: convOf(a.long_term.confidence), why: [] }; }
    return verdictFor(s);
  }
  const ICONS = {
    crypto: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 7.5h3.8a2.2 2.2 0 0 1 0 4.5H9.5zM9.5 12h4.4a2.25 2.25 0 0 1 0 4.5H9.5zM9.5 7.5v9M11.2 6v1.5M11.2 16.5V18"/></svg>',
    earnings: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4M8 14l2 2 4-4"/></svg>',
    bigbets: '<svg viewBox="0 0 24 24"><path d="M3 10l9-6 9 6"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20.5h18"/></svg>',
    xray: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5M8 11h1.5l1-2 1.5 4 1-2H14"/></svg>',
    home: '<svg viewBox="0 0 24 24"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10.5V20h13v-9.5"/><path d="M10 20v-5h4v5"/></svg>',
    scan: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><path d="M12 3v9l6.5 4"/></svg>',
    stock: '<svg viewBox="0 0 24 24"><path d="M7 4v16M7 8h-2.5v7H7M12 3v18M12 6h-2.5v9H12M17 5v14M17 9h-2.5v6H17"/><path d="M7 8h2.5v7H7M12 6h2.5v9H12M17 9h2.5v6H17"/></svg>',
    map: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><circle cx="5" cy="6" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="18" r="2"/><path d="M6.6 7.2 9.6 10M17.4 7.2 14.4 10M6.6 16.8 9.6 14M17.4 16.8 14.4 14"/></svg>',
    live: '<svg viewBox="0 0 24 24"><path d="M3 12h4l2.5-6 4 12 2.5-6H21"/></svg>',
    charts: '<svg viewBox="0 0 24 24"><path d="M4 4v16h16"/><path d="M8 15v-4M12 15V7M16 15v-6"/><path d="M7 11h2M11 7h2M15 9h2"/></svg>',
    dayzone: '<svg viewBox="0 0 24 24"><path d="M4 4v16h16"/><path d="M8 15v-4M12 15V7M16 15v-6"/><path d="M7 11h2M11 7h2M15 9h2"/></svg>',
    liveview: '<svg viewBox="0 0 24 24"><path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/></svg>',
    gex: '<svg viewBox="0 0 24 24"><path d="M12 3v18"/><path d="M12 6h6M12 10h8M12 14H5M12 18H8"/></svg>',
    theme: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>',
    smart: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 6.5v11M15 9.2c0-1.4-1.3-2.2-3-2.2s-3 .8-3 2.1c0 2.9 6 1.6 6 4.6 0 1.4-1.4 2.3-3 2.3s-3-.9-3-2.3"/></svg>',
    guide: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7"/><path d="M12 17h.01"/></svg>',
    record: '<svg viewBox="0 0 24 24"><path d="M4 19V5"/><path d="M4 19h16"/><path d="M7 15l4-5 3 3 5-7"/></svg>',
    macro: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/></svg>',
    watch: '<svg viewBox="0 0 24 24"><path d="M12 3.5 14.6 9l6 .6-4.5 4 1.4 5.9L12 16.4 6.5 19.5 7.9 13.6l-4.5-4 6-.6z"/></svg>',
    admin: '<svg viewBox="0 0 24 24"><path d="M12 3 4 6.5v5c0 4.6 3.4 8.4 8 9.5 4.6-1.1 8-4.9 8-9.5v-5z"/><path d="m9 12 2 2 4-4"/></svg>',
    check: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    desk: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4M7 13l3-3 2.5 2L17 8"/></svg>',
  };
  const SUBTABS = { scan: [["scanner", "Volume scanner"], ["lowfloat", "Low float"]], stock: [["all", "All names"], ["day", "Day trade"], ["swing", "Swing trade"], ["large", "Large cap"], ["small", "Small cap"], ["gappers", "Gapping"], ["watchlist", "Watchlist"]], smart: [["money", "Insiders, institutions, Congress"], ["options", "Options flow"]], macro: [["picture", "Big picture"], ["indexes", "Indexes, weekly"], ["rates", "Rates"], ["flows", "Money flows"]] };
  const ADMIN_VIEWS = ["admin", "check", "desk"];   // menu items and views only the admin sees
  const NAV_GROUPS = [["Workspace", ["home", "watch", "map", "desk", "scan", "stock", "theme"]], ["Money", ["smart"]], ["Macro", ["macro", "check", "record"]], ["Help", ["guide"]], ["Admin", ["admin"]]];
  let subTab = { scan: "scanner", stock: "all", smart: "money", macro: "picture" };
  let liveScan = null, liveTimer = null, adminData = null, lastMarketState = null;
  let gateOpen = true;                   // the sign-in card shows first; the dashboard follows a successful login
  let nextRefreshAt = 0;
  let tickerSel = (location.hash.match(/[&#]t=([A-Z0-9.\-^=]+)/i) || [])[1] || null;
  let mailStatus = null;
  const APP_URL = ((document.querySelector('meta[name="mu-app-url"]') || {}).content || "").replace(/__APP_URL__/, "").replace(/\/$/, "");
  const USER_KEY = "mu-user";
  let user = null;                       // { email, profile: { accepted_disclaimer_at, kind, tickers } }
  let newsItems = [], newsSeen = new Set();
  // Watchlists live in this browser (several named lists); the server also keeps the union so scheduled builds analyse them fully.
  const LISTS_KEY = "mu-lists";
  let lists = null;
  const analyzing = new Set(), analyzeError = {};
  let symbolIndex = null, symbolLoading = false, searchSel = 0, searchRows = [];
  let scanTf = "lead", scanOpen = null;
  let currentView = (location.hash.match(/view=([a-z]+)/) || [])[1] || "home";
  if (currentView === "ticker" && tickerSel) tickerSel = tickerSel.toUpperCase();
  if (["market", "flows", "news", "options"].includes(currentView)) currentView = { market: "macro", flows: "macro", news: "home", options: "smart" }[currentView];
  let lastInteraction = Date.now();
  let pendingReport = null;
  ["scroll", "pointerdown", "keydown", "wheel", "touchstart"].forEach((ev) => addEventListener(ev, () => { lastInteraction = Date.now(); }, { passive: true }));

  // ---------------------------------------------------------------- utils
  const $ = (sel, el) => (el || document).querySelector(sel);
  const setLabel = (btn, text) => { if (!btn) return; const l = btn.querySelector(".lbl"); if (l) l.textContent = text; else btn.textContent = text; };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // third-party post text (StockTwits, Reddit, Truth Social): keep the words, drop emoji and pictographs
  const postText = (t) => String(t == null ? "" : t).replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu, "").replace(/[ \t]{2,}/g, " ").trim();
  // headlines from news sources: their dashes read as a colon in our type
  const headText = (t) => postText(t).replace(/\s*[\u2013\u2014]\s*/g, ": ").replace(/:\s*:/g, ":");
  const isNum = (x) => typeof x === "number" && isFinite(x);
  const fnum = (x, nd = 2) => (isNum(x) ? x.toLocaleString("en-US", { minimumFractionDigits: nd, maximumFractionDigits: nd }) : "n/a");
  const fpct = (x, nd = 2, sign = true) => (isNum(x) ? (Number(x.toFixed(nd)) === 0 ? (0).toFixed(nd) + "%" : ((sign && x > 0 ? "+" : "") + x.toFixed(nd) + "%").replace("-", "−")) : "n/a");   // a move that rounds to nothing has no sign
  const fbp = (x) => (isNum(x) ? ((x > 0 ? "+" : "") + x.toFixed(0) + " bp").replace("-", "−") : "n/a");
  const fcap = (x) => { if (!isNum(x)) return "n/a"; for (const [d, s] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]]) if (x >= d) return "$" + (x / d).toFixed(1) + s; return "$" + x.toFixed(0); };
  const fvol = (x) => { if (!isNum(x)) return "n/a"; for (const [d, s] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]]) if (x >= d) return (x / d).toFixed(1) + s; return x.toFixed(0); };
  const cls = (x, inverse) => { if (!isNum(x) || Math.abs(x) < 0.005) return "flat"; let up = x > 0; if (inverse) up = !up; return up ? "up" : "down"; };
  const ICON_UP = '<svg class="ico" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.5 10 8H2z"/></svg>';
  const ICON_DOWN = '<svg class="ico" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 9.5 2 4h8z"/></svg>';
  const ICON_FLAT = '<svg class="ico" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="5.25" width="8" height="1.5" rx=".75"/></svg>';
  const qchg = (x) => (x && isNum(x.chg_pct) ? x.chg_pct : x && isNum(x.change_pct) ? x.change_pct : null);
  const arrow = (x) => (!isNum(x) ? "" : x > 0 ? ICON_UP : x < 0 ? ICON_DOWN : ICON_FLAT);

  // ---------------------------------------------------------------- ONE quote store: every price and change on every view reads from here
  const Q = { map: {}, at: 0, reportAt: 0, liveAt: 0 };
  const qset = (t, last, chg, ts, extra) => { if (!t || !isNum(last)) return; const cur = Q.map[t]; if (cur && cur.ts > ts) { if (extra) Object.keys(extra).forEach((k) => { if (cur[k] == null && extra[k] != null) cur[k] = extra[k]; }); return; }
    Q.map[t] = Object.assign({}, cur || {}, { last, chg: isNum(chg) ? chg : (cur ? cur.chg : null), ts }, extra || {}); };   // newer price wins; flow details (activity, dollars traded) are kept from whichever feed had them
  function seedQuotes(r) {
    const ts = r.generated_at ? Date.parse(r.generated_at) / 1000 : 0; Q.reportAt = ts;
    (r.stocks || []).forEach((x) => qset(x.ticker, x.last_price, x.chg_pct, ts));
    Object.entries(r.lite || {}).forEach(([t, q]) => qset(t, q.last_price, q.chg_pct, ts, q.scan ? { rvol: q.scan.rvol_tod, above_vwap: q.scan.above_vwap, score: q.scan.score, direction: q.scan.direction } : null));
    (r.indices || []).forEach((i) => qset(i.symbol, i.last, i.chg_pct, ts));
    (r.macro || []).forEach((m) => qset(m.symbol, m.last, qchg(m), ts));
    (r.world || []).forEach((w) => qset(w.symbol, w.last, qchg(w), ts));
    ((r.scan || {}).rows || []).forEach((x) => qset(x.ticker, x.price, x.chg_pct, ts));
    ((r.low_float || {}).rows || []).forEach((x) => qset(x.ticker, x.price, x.chg_pct, ts));
    ((r.theme || {}).rows || []).forEach((x) => qset(x.ticker, x.last_price, x.chg_pct, ts));
    ((r.flows || {}).sectors || []).forEach((x) => qset(x.symbol, x.last, x.chg_1d, ts));
    if (!Q.at) Q.at = ts;
  }
  function applyLiveQuotes(j) {
    const ts = j.quotes_at || j.as_of || 0; if (!j.quotes) return;
    let newest = 0;                                  // each quote carries its own time; bar prices are only as fresh as their bar
    Object.entries(j.quotes).forEach(([t, q]) => { const qts = isNum(q.ts) ? q.ts : ts; qset(t, q.last, q.chg_pct, qts, { rvol: q.rvol, above_vwap: q.above_vwap, dollar_vol: q.dollar_vol, vol: q.vol, score: q.score, direction: q.direction, range_pos: q.range_pos, live: true }); if (Q.map[t] && Q.map[t].ts === qts) newest = Math.max(newest, qts); });
    Q.liveAt = Math.max(Q.liveAt || 0, newest || 0, Q.reportAt || 0); Q.at = Math.max(Q.at, Q.liveAt);
  }
  // qp(ticker, fallbackObject) -> {last, chg}: the store first, the object's own numbers only when the store has nothing
  const qp = (t, o) => { const q = Q.map[t]; if (q && isNum(q.last)) return q; const last = o ? [o.last_price, o.last, o.price, o.spot].find(isNum) : null; return { last: isNum(last) ? last : null, chg: o ? qchg(o) : null, ts: 0 }; };
  const priceHtml = (t, o, nd) => { const q = qp(t, o); const d = nd == null ? (isNum(q.last) && q.last < 10 ? 3 : 2) : nd; return `<span class="qx" data-q="${esc(t)}" data-nd="${d}"><span class="px">${fnum(q.last, d)}</span><span class="delta ${cls(q.chg)}">${arrow(q.chg)} ${fpct(q.chg)}</span></span>`; };
  function refreshQuotes() {                        // patch every price on screen in place, no re-render
    document.querySelectorAll(".qx[data-q]").forEach((el) => { const q = Q.map[el.getAttribute("data-q")]; if (!q) return; const d = parseInt(el.getAttribute("data-nd") || "2", 10);
      const px = el.querySelector(".px"), de = el.querySelector(".delta"); if (px) px.textContent = fnum(q.last, d); if (de) { de.className = "delta " + cls(q.chg); de.innerHTML = `${arrow(q.chg)} ${fpct(q.chg)}`; } });
    document.querySelectorAll("[data-qstamp]").forEach((el) => { el.textContent = quoteStamp(); });
  }
  const etTime = (ts) => (ts ? new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false, hour: "2-digit", minute: "2-digit" }).format(new Date(ts * 1000)) : "n/a");
  const quoteStamp = () => (Q.liveAt ? `prices ${etTime(Q.liveAt)} ET · 15-min delayed` : Q.at ? `prices ${etTime(Q.at)} ET · from the last build` : "");
  // conviction: never a percentage. Three words, from the model's own spread of answers.
  const CONV = { high: ["HIGH", "the model's answers pile onto one outcome"], med: ["MED", "one outcome leads, but not by much"], low: ["LOW", "the answers are spread out; treat this as a lean, not a call"] };
  const convOf = (c) => (isNum(c) ? (c >= 0.7 ? "high" : c >= 0.5 ? "med" : "low") : "low");
  const convTag = (lvl) => { const k = CONV[lvl] ? lvl : convOf(lvl); return `<span class="conv conv-${k}" title="Conviction ${CONV[k][0]}: ${CONV[k][1]}">${CONV[k][0]}</span>`; };
  // verdictFor(record) -> {word, cls, plain, why[], conviction, kind, code}; the server decides by asset class, the client only falls back for old data
  const ETF_KINDS = new Set(["ETF", "Index", "Fund"]);
  function verdictFor(s) {
    if (!s) return null;
    if (s.verdict && s.verdict.word) return s.verdict;
    const t = s.technicals || {};
    if (ETF_KINDS.has(s.kind)) { const tr = t.trend; const m = { up: ["TREND UP", "up", "Rising trend: price is above its 20- and 50-day averages, and dips toward the 20-day have held so far."], down: ["TREND DOWN", "down", "Falling trend: price is below its averages, and bounces have faded so far."] }[tr] || ["RANGE", "flat", "Moving sideways between its recent low and high, with no clear trend."];
      return { kind: "etf", code: tr === "up" ? "trend_up" : tr === "down" ? "trend_down" : "range", word: m[0], cls: m[1], plain: m[2], conviction: tr ? "high" : "med", why: whyFallback(s) }; }
    const a = s.ai || {}; if (!a.stance) return null;
    const st = a.stance.choice; return { kind: "stock", code: st, word: ST.stance[st][0], cls: ST.cls[st], plain: ST.stance[st][1], conviction: convOf(a.stance.confidence), why: whyFallback(s) };
  }
  function whyFallback(s) {
    const t = s.technicals || {}, a = s.ai || {}, out = [];
    if (a.main_reason) out.push("Mainly " + ST.reason[a.main_reason.choice] + ".");
    if (t.trend === "up") out.push("Trend up: it trades above its 20- and 50-day averages."); else if (t.trend === "down") out.push("Trend down: it trades below its 20- and 50-day averages.");
    if (isNum(t.dist_sma20_pct) && Math.abs(t.dist_sma20_pct) >= 8) out.push(`${t.dist_sma20_pct > 0 ? "Stretched" : "Oversold"}: ${Math.abs(t.dist_sma20_pct).toFixed(0)}% ${t.dist_sma20_pct > 0 ? "above" : "below"} its 20-day average.`);
    if (isNum(s.rel_volume) && s.rel_volume >= 1.5) out.push(`Trading activity is ${s.rel_volume.toFixed(1)}x normal.`);
    if (isNum(t.ret_5d) && out.length < 2) out.push(`${t.ret_5d >= 0 ? "Up" : "Down"} ${Math.abs(t.ret_5d).toFixed(1)}% over the past week.`);
    return out.slice(0, 4);
  }
  const whyHtml = (v, n) => (v && v.why && v.why.length ? `<ul class="why">${v.why.slice(0, n || 4).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
  const verdictBlock = (s, opts) => {                  // the one verdict renderer: word, plain meaning, conviction, why
    const v = verdictFor(s); const o = opts || {};
    if (!v) return `<div class="verdict none"><div class="verdict-word">${analyzing.has(s.ticker) ? "ANALYSING" : "NO VERDICT"}</div><div class="verdict-why">${analyzing.has(s.ticker) ? "The model is reading this name now." : "No model stance for this build yet."}</div><div class="verdict-meta"></div></div>`;
    const a = s.ai || {}; const it = a.intraday && !o.noIntraday ? ST.intraday[a.intraday.choice] : null;
    return `<div class="verdict ${v.cls}"><div class="verdict-word">${v.word}</div><div class="verdict-why">${esc(v.plain)}</div>${o.noWhy ? "" : whyHtml(v, o.whyN)}<div class="verdict-meta">${convTag(v.conviction)}${v.kind === "etf" ? '<span class="tag acc" title="Index and sector funds get a trend or range bias, never a buy or avoid call">fund · trend read</span>' : v.kind === "large" ? '<span class="tag acc" title="Large companies get a momentum-and-activity read">large cap · momentum read</span>' : ""}${it ? `<span class="pill ${it[2]}">Today · ${it[0]}</span>` : ""}</div></div>`;
  };
  // Plain-English glossary: hover any underlined term.
  const G = {
    atr: "Average True Range: how much the stock typically moves in a day. Higher = wilder.",
    rsi: "RSI (0 to 100): momentum gauge. Above 70 = stretched to the upside, below 30 = beaten down.",
    sma: "Moving average: the average price over the last N days. Price above it = trend is up.",
    relvol: "Relative volume: today's trading volume versus a normal day. Above 1× = more people trading it than usual.",
    vix: "VIX: the market's fear gauge, built from option prices. Falling = calmer, rising = nervous.",
    spread2s10s: "2s10s: 10-year yield minus 2-year yield. Below zero (inverted) has historically preceded recessions.",
    curve: "Yield curve: what the government pays to borrow for 1 month up to 30 years. Its shape says what bond traders expect.",
    breadth: "Breadth: how many stocks are joining the move. A rally with weak breadth is a few big names doing all the work.",
    pivot: "Pivot points: levels computed from yesterday's high, low and close that intraday traders watch for bounces and breaks.",
    beta: "Beta: how much a stock moves relative to the S&P 500. Beta 2 = roughly twice the market's swings.",
    shortfloat: "Short % of float: share of tradable shares sold short. High values can fuel sharp squeezes upward.",
    gap: "Gap: the jump between yesterday's close and the latest price outside regular hours.",
    swing: "Swing trade: holding for a few days to a couple of weeks.",
    day: "Day trade: in and out within one session.",
    structure: "Market structure: the sequence of swing highs and lows. Higher highs and higher lows = uptrend; lower highs and lower lows = downtrend.",
    candle: "A candle shows one day's open, high, low and close. Where it closes inside its range tells you who won the day.",
    closeloc: "Close location: 100% = closed at the day's high (buyers won), 0% = closed at the low (sellers won).",
    swinglvl: "Swing high / low: a local peak or trough on the chart. Traders treat them as resistance and support.",
    rr: "Room ratio: the distance to resistance compared with the distance to support.",
  };
  const term = (key, label) => `<abbr class="term" title="${esc(G[key] || "")}">${label}</abbr>`;
  // What each model answer means, in one sentence.
  const EX = {
    tone: { risk_on: "Buyers are in control: futures up, fear gauge down. Dips are more likely to get bought.", risk_off: "Sellers are in control: futures down or fear rising. Rallies are more likely to get sold.", mixed: "Signals disagree. Expect choppy trade until something breaks the tie." },
    vol: ["Calm day expected. Ranges should stay small.", "A normal day. Two-way trade, nothing extraordinary on the calendar.", "Expect bigger swings. There is a catalyst or a large overnight move in play.", "Extreme conditions. Gaps and very wide ranges are likely."],
    driver: { fed_rates: "The Fed and bond yields are steering everything today.", macro_data: "Economic data is the story.", earnings: "Company results are setting the tone.", ai_tech: "AI and big tech are the story.", geopolitics: "Politics and trade headlines are moving prices.", energy_commodities: "Oil, metals or commodities are leading.", crypto: "Crypto is setting the mood.", deals: "Deal news is the driver.", regulatory_legal: "Regulation or court news is the driver.", no_dominant_driver: "No single story. A technical, flow-driven day." },
    lead: { mega_cap_tech: "The biggest tech names should lead.", semis: "Chip stocks should lead.", small_caps_cyclicals: "Small caps and cyclicals should lead.", financials: "Banks and brokers should lead.", energy_materials: "Energy and materials should lead.", healthcare_biotech: "Healthcare and biotech should lead.", consumer: "Consumer names should lead.", defensives: "Defensive sectors should hold up best.", crypto_linked: "Crypto-linked stocks should lead.", unclear: "No group stands out." },
    rates: { tailwind: "Bond yields are easing, which helps stocks, especially growth names.", headwind: "Yields are rising, which pressures stock valuations.", neutral: "Rates are not a big factor today.", growth_scare: "Yields are dropping because growth looks weak. Good for bonds and defensives, bad for cyclicals." },
    flow: { into_growth_tech: "Money is crowding into big tech and chips.", into_cyclicals_small_caps: "Money is moving into small caps and economy-sensitive stocks.", into_defensives: "Money is hiding in staples, utilities and gold.", into_bonds_cash: "Money is leaving stocks for bonds and cash.", broad_risk_on: "Money is flowing into almost everything.", broad_risk_off: "Money is leaving almost everything.", mixed: "No clear direction in the flows." },
    bias: { long: "Leaning higher over the next few days.", short: "Leaning lower over the next few days.", neutral: "No clear direction over the next few days." },
    setup: { breakout: "Pushing through recent highs. Momentum traders chase these.", pullback_in_uptrend: "Healthy dip inside an uptrend. Classic buy-the-dip zone.", breakdown: "Falling through recent lows. Momentum is to the downside.", bounce_in_downtrend: "Bouncing inside a downtrend. Often short-lived.", extended_reversal_risk: "Ran too far, too fast. Chasing here is risky.", range: "Bouncing between the same levels. Buy low, sell high inside the box.", news_gap: "Jumped on fresh news. The story matters more than the chart.", no_clear_setup: "Nothing actionable right now." },
    day: ["Too quiet to day trade.", "Tradeable, but nothing special today.", "In play today: enough movement and a reason to watch it.", "Prime day-trade candidate: big range, volume and a fresh catalyst."],
    swing: ["No edge for a multi-day hold.", "Marginal swing setup.", "Reasonable swing setup with a clear line in the sand.", "High-quality swing setup: strong trend and a clear stop."],
    catalyst: { earnings: "Just reported earnings.", preannouncement_guidance: "Changed its guidance.", analyst_action: "An analyst upgraded or downgraded it.", deal: "Deal or partnership news.", regulatory_legal: "Regulatory or legal news.", offering_dilution: "Selling new shares (dilution).", sympathy_macro: "Moving with its sector or the macro tape, not its own news.", technical_only: "No news. It is moving on technicals alone." },
  };
  const explain = (t) => `<div class="explain">${t}</div>`;
  const ST = {
    stance: { buy_now: ["STRONG SETUP", "Trend, structure, candle and volume all point the same way, upward."], buy_the_dip: ["STRONG, STRETCHED", "A strong trend that has run well above its 20-day average."], wait_for_breakout: ["UNDER A CEILING", "Constructive, but trading below a price level it has not closed above yet."], hold_dont_add: ["FULLY PRICED", "A sound trend with little left in the signals right now."], avoid: ["CONFLICTED", "The reads disagree, an event is near, or insiders are selling."], short_setup: ["WEAK SETUP", "A falling trend with sellers in control."] },
    reason: { trend_and_entry: "because of the trend and the entry", extended: "because it has run too far from its averages", resistance: "because of overhead resistance", event_risk: "because of a dated event ahead", smart_money: "because of who is buying or selling", options_flow: "because of the options flow", volume: "because of the intraday volume picture", market_tone: "because of the market mood", poor_reward: "because the reward does not justify the risk" },
    cls: { buy_now: "up", buy_the_dip: "up2", wait_for_breakout: "flat", hold_dont_add: "flat", avoid: "down", short_setup: "down" },
    intraday: { long_momentum: ["STRENGTH", "Pushing through yesterday's high on above-normal volume.", "up"], buy_dip_to_support: ["PULLBACK TO SUPPORT", "Pulling back toward the pivot or yesterday's high.", "up2"], short_momentum: ["WEAKNESS", "Breaking below yesterday's low with sellers in control.", "down"], fade_the_gap: ["STRETCHED GAP", "Gapped far from the pivot on light volume.", "down"], range_scalp: ["INSIDE THE RANGE", "Trading between yesterday's high and low, no clear direction.", "flat"], no_trade: ["NO CLEAR PICTURE", "Too quiet, too erratic or an event pending.", "flat"] },
  };
  const words = (v, max, labels) => labels[Math.min(labels.length - 1, Math.floor((v / max) * labels.length))];
  const SCORE_WORDS = ["weak", "modest", "good", "strong"];
  function whoIsBuying(s) {
    const m = s.smart; if (!m) return null;
    const ins = m.insider || {}, inst = m.institutions || {}, sh = m.short || {}, cg = m.congress || [];
    const buys = ins.open_market_buys_90d || [];
    const parts = [];
    if (buys.length) { const b = buys[0]; parts.push({ ok: true, t: `Insiders: YES. ${b.insider} (${(b.position || "").toLowerCase()}) bought ${isNum(b.value) && b.value ? fcap(b.value) : fvol(b.shares) + " sh"} on ${b.date}${buys.length > 1 ? `, ${buys.length} buys in 90 days` : ""}.` }); }
    else if ((ins.sell_value_90d || 0) > 0) parts.push({ ok: false, t: `Insiders: NO, selling. ${fcap(ins.sell_value_90d)} sold on the open market in 90 days.` });
    else parts.push({ ok: null, t: "Insiders: quiet. No open-market buys or sales in 90 days." });
    if (isNum(inst.top10_avg_change)) parts.push({ ok: inst.top10_avg_change > 0.01, t: `Institutions: ${inst.top10_avg_change > 0.01 ? "YES, adding" : inst.top10_avg_change < -0.01 ? "NO, trimming" : "flat"}. Top-10 holders ${fpct(inst.top10_avg_change * 100, 1)} last quarter, ${isNum(inst.pct_held) ? (inst.pct_held * 100).toFixed(0) + "% of shares held" : ""}.` });
    const cbuys = cg.filter((c) => c.type === "buy");
    parts.push(cbuys.length ? { ok: true, t: `Congress: YES. ${cbuys.map((c) => c.name.split(" ").slice(-1)[0]).slice(0, 2).join(", ")} bought (${cbuys[0].size}).` } : { ok: null, t: "Congress: no reported buys in 90 days." });
    if (isNum(sh.change_pct)) parts.push({ ok: sh.change_pct < 0, t: `Shorts: ${sh.change_pct > 5 ? "betting against it, up" : sh.change_pct < -5 ? "backing off, down" : "steady,"} ${fpct(sh.change_pct, 0)} this month${isNum(sh.short_pct_float) ? ` (${(sh.short_pct_float * 100).toFixed(1)}% of float)` : ""}.` });
    return parts;
  }
  const whoHtml = (s) => { const w = whoIsBuying(s); if (!w) return ""; return `<ul class="who">${w.map((p) => `<li class="${p.ok === true ? "yes" : p.ok === false ? "no" : "na"}">${esc(p.t)}</li>`).join("")}</ul>`; };
  const HZ = {
    regime: { strong_uptrend: "Strong uptrend across horizons.", uptrend_pulling_back: "Uptrend, currently pulling back.", range: "Going sideways in a range.", topping: "Momentum rolling over near the highs.", downtrend: "Downtrend across horizons.", bottoming: "Turning up from the lows." },
    alignment: { all_up: "Short and long horizons agree: up.", all_down: "Short and long horizons agree: down.", short_up_long_down: "Bouncing inside a longer decline.", short_down_long_up: "Dipping inside a longer rise.", mixed: "Horizons disagree." },
    strength: ["No trend.", "Mild trend with real pullbacks.", "Strong, consistent trend.", "Extreme: parabolic or capitulating."],
    macro: { growth_boom: "Growth boom: stocks and oil up, yields rising with the economy, gold lagging.", disinflation_rally: "Disinflation rally: stocks up while yields and oil fall; the market is pricing easier money.", inflation_scare: "Inflation scare: yields and oil up while stocks stall; gold holding.", growth_scare: "Growth scare: yields, stocks and oil all falling; gold bid as a haven.", liquidity_melt_up: "Liquidity melt-up: stocks and gold both up strongly; everything except cash is rising.", risk_off: "Risk-off: stocks down, gold up, yields down.", mixed: "No coherent macro story across the five." },
    lean: { higher: "Cross-asset picture leans higher for stocks over three months.", sideways: "Cross-asset picture leans sideways: stretched stocks against rising yields or oil.", lower: "Cross-asset picture leans lower: equity trend weakening with a rates or oil headwind." },
    risk: { rates: "Rising yields are the biggest threat to the equity trend.", oil: "An oil shock is the biggest threat.", extension: "Stocks are stretched after a long run; that is the biggest risk.", growth: "Weakening growth is the biggest risk.", none_obvious: "No single risk stands out." },
  };
  const PA = {
    structure: { uptrend_hh_hl: "Uptrend: higher highs and higher lows.", downtrend_lh_ll: "Downtrend: lower highs and lower lows.", expanding_hh_ll: "Whipsaw: higher highs but lower lows; range is widening.", contracting_lh_hl: "Coiling: lower highs and higher lows; a break is coming.", mixed: "No clean structure.", undefined: "Not enough swings to judge.", breakout_from_downtrend_lh_ll: "Breaking out: price just cleared the last swing high after a run of lower highs; trend may be turning up.", breakout_from_expanding_hh_ll: "Breaking out of a whipsaw range to the upside.", breakdown_from_uptrend_hh_hl: "Breaking down: price just lost the last swing low after a run of higher lows; trend may be turning down.", breakdown_from_expanding_hh_ll: "Breaking down out of a whipsaw range." },
    control: { buyers_in_control: "Buyers are in control.", sellers_in_control: "Sellers are in control.", buyers_exhausting: "Buyers are tiring; the rise is losing conviction.", sellers_exhausting: "Sellers are tiring; the drop is losing conviction.", indecision: "Nobody is pressing; wait for a decisive candle." },
    entry: ["Not near a clear level.", "Early: no confirming close yet.", "Sitting at a level.", "At a clear level, and the reads line up."],
  };

  // Agreement checklist: code rules over data the model and technicals already produced.
  function checklist(s, r) {
    const a = s.ai, t = s.technicals, pa = s.price_action || {}, f = s.fundamentals || {};
    if (!a) return null;
    const lean = a.bias.choice;
    if (lean === "neutral") return { lean, items: [], passed: 0, total: 0, verdict: "wait", text: "No lean, so no checklist yet." };
    const long = lean === "long";
    const pl = plan(s);
    const tone = r.regime ? r.regime.tone.choice : "mixed";
    const items = [
      { ok: t.trend === (long ? "up" : "down"), label: "Trend agrees", why: `price is ${t.trend === "up" ? "above" : t.trend === "down" ? "below" : "mixed against"} its 20/50/200-day averages` },
      { ok: pa.structure === (long ? "uptrend_hh_hl" : "downtrend_lh_ll"), label: "Structure agrees", why: PA.structure[pa.structure] || "structure unclear" },
      { ok: tone === (long ? "risk_on" : "risk_off"), label: "Market mood agrees", why: `market is ${pretty(tone)}` },
      { ok: a.extended.p < 0.6 && isNum(t.dist_sma20_pct) && isNum(t.atr_pct) && Math.abs(t.dist_sma20_pct) <= 2 * t.atr_pct, label: "Not stretched", why: `${fpct(t.dist_sma20_pct, 1)} from the 20-day average; extended ${(a.extended.p * 100).toFixed(0)}%` },
      { ok: pa.direction === (long ? "up" : "down") && (long ? pa.close_location >= 0.6 : pa.close_location <= 0.4), label: "Last candle agrees", why: `${pretty(pa.pattern || "ordinary")} candle, closed ${isNum(pa.close_location) ? (pa.close_location * 100).toFixed(0) + "% up its range" : "n/a"}` },
      { ok: isNum(pa.volume_vs_avg) && pa.volume_vs_avg >= 1.0, label: "Volume backs it", why: `${isNum(pa.volume_vs_avg) ? pa.volume_vs_avg.toFixed(2) + "× average volume" : "volume unknown"}` },
      { ok: !!pl && pl.rr >= 1.5, label: "Room to run", why: pl && isNum(pl.rr) ? `${pl.rr.toFixed(1)}× more room to the far level than the near one` : "no levels" },
      { ok: a.event_risk.p < 0.6 && !(isNum(f.days_to_earnings) && f.days_to_earnings >= 0 && f.days_to_earnings <= 5), label: "No event this week", why: isNum(f.days_to_earnings) && f.days_to_earnings >= 0 ? `earnings in ${f.days_to_earnings} days` : "nothing scheduled" },
      { ok: isNum(t.rsi14) && (long ? t.rsi14 < 70 : t.rsi14 > 30), label: "RSI not at an extreme", why: `RSI ${fnum(t.rsi14, 0)}` },
      { ok: a.entry_quality ? a.entry_quality.score >= 2 : false, label: "At a clear level", why: a.entry_quality ? PA.entry[Math.round(a.entry_quality.score)] : "no read" },
    ];
    const passed = items.filter((i) => i.ok).length;
    const verdict = passed >= 8 ? "ready" : passed >= 6 ? "almost" : "not_yet";
    const text = { ready: "Most of the reads agree.", almost: "The reads are mixed.", not_yet: "Few of the reads agree." }[verdict];
    return { lean, items, passed, total: items.length, verdict, text };
  }
  const checklistHtml = (ck, full) => {
    if (!ck) return "";
    if (!ck.items.length) return `<div class="ck ck-wait">${esc(ck.text)}</div>`;
    const rows = ck.items.map((i) => `<li class="${i.ok ? "ok" : "no"}"><span class="ck-mark" aria-hidden="true">${i.ok ? '<svg viewBox="0 0 12 12"><path d="M2.5 6.5 5 9l4.5-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '<svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'}</span><span class="ck-label">${i.label}</span><span class="ck-why">${esc(i.why)}</span></li>`).join("");
    return `<details class="ck ck-${ck.verdict}" ${full ? "open" : ""}><summary><span class="ck-score">${ck.passed}/${ck.total}</span> <b>${{ ready: "Mostly agree", almost: "Mixed", not_yet: "Few agree" }[ck.verdict]}</b> <span class="muted">${esc(ck.text)} · checklist</span></summary><ul>${rows}</ul></details>`;
  };
  const pretty = (k) => String(k || "").replace(/_/g, " ");
  const conf = () => "";                            // confidence is shown as a LOW / MED / HIGH word (convTag), never a percentage
  const bar = (v, max, extra) => `<span class="bar" title="${esc(extra || "")}"><span class="bar-fill" style="width:${Math.max(0, Math.min(1, v / max)) * 100}%"></span></span>`;
  const timeET = (iso) => (iso && iso.length >= 16 ? iso.slice(5, 10) + " " + iso.slice(11, 16) : "");

  function spark(values, cl) {
    const v = (values || []).filter(isNum);
    if (v.length < 2) return "";
    const w = 120, h = 32, lo = Math.min(...v), hi = Math.max(...v), r = hi - lo || 1;
    const pts = v.map((x, i) => `${(i / (v.length - 1) * (w - 2) + 1).toFixed(1)},${(h - 1 - (x - lo) / r * (h - 2)).toFixed(1)}`).join(" ");
    return `<svg class="spark ${cl || ""}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}"/></svg>`;
  }

  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  // ---------------------------------------------------------------- SVG charts
  function lineChart(series, opts) {
    // series: [{cls:"l1", points:[{x, y}]}], x numeric (index or tenor), opts: {w,h,xlabels:[{x,text}], yfmt, zero}
    const w = opts.w || 600, h = opts.h || 200, pl = 44, pr = 10, pt = 10, pb = 22;
    const all = series.flatMap((s) => s.points);
    if (!all.length) return "";
    const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
    let xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys);
    if (opts.zero) { ymin = Math.min(ymin, 0); ymax = Math.max(ymax, 0); }
    const pad = (ymax - ymin) * 0.08 || 1; ymin -= pad; ymax += pad;
    const X = (x) => pl + (x - xmin) / ((xmax - xmin) || 1) * (w - pl - pr);
    const Y = (y) => pt + (ymax - y) / ((ymax - ymin) || 1) * (h - pt - pb);
    let out = `<svg class="svgchart" viewBox="0 0 ${w} ${h}" role="img">`;
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const y = ymin + (ymax - ymin) * i / ticks;
      out += `<line class="grid" x1="${pl}" x2="${w - pr}" y1="${Y(y).toFixed(1)}" y2="${Y(y).toFixed(1)}"/><text x="${pl - 4}" y="${(Y(y) + 3).toFixed(1)}" text-anchor="end">${(opts.yfmt || ((v) => v.toFixed(1)))(y)}</text>`;
    }
    if (opts.zero && ymin < 0 && ymax > 0) out += `<line class="zero" x1="${pl}" x2="${w - pr}" y1="${Y(0)}" y2="${Y(0)}"/>`;
    (opts.xlabels || []).forEach((l) => { out += `<text x="${X(l.x).toFixed(1)}" y="${h - 6}" text-anchor="middle">${esc(l.text)}</text>`; });
    series.forEach((s) => {
      const d = s.points.map((p) => `${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
      if (s.area) out += `<polygon class="area" points="${X(s.points[0].x).toFixed(1)},${Y(opts.zero ? 0 : ymin).toFixed(1)} ${d} ${X(s.points[s.points.length - 1].x).toFixed(1)},${Y(opts.zero ? 0 : ymin).toFixed(1)}"/>`;
      out += `<polyline class="${s.cls}" points="${d}"/>`;
      if (s.dots) s.points.forEach((p) => { out += `<circle class="dot${s.cls.slice(1)}" cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="3"><title>${esc(p.title || "")}</title></circle>`; });
    });
    out += `<line class="axis" x1="${pl}" x2="${w - pr}" y1="${h - pb}" y2="${h - pb}"/></svg>`;
    return out;
  }

  // ---------------------------------------------------------------- candlestick (lightweight-charts)
  // On a touch screen an up/down swipe that starts on a chart must scroll the page, not the chart. Sideways drags and pinches still work the chart.
  const mkChart = (L, el, o) => { const c = L.createChart(el, o); if (matchMedia("(pointer: coarse)").matches && !(o && o.handleScroll === false)) c.applyOptions({ handleScroll: { vertTouchDrag: false }, handleScale: { axisPressedMouseMove: { time: true, price: false } } }); return c; };
  function candleChart(el, ohlc, levels, tall) {
    if (!window.LightweightCharts || !ohlc || !ohlc.length) { el.innerHTML = '<div class="muted" style="padding:20px">chart unavailable</div>'; return; }
    const dark = document.documentElement.getAttribute("data-theme") === "dark" || (!document.documentElement.getAttribute("data-theme") && matchMedia("(prefers-color-scheme: dark)").matches);
    const chart = mkChart(LightweightCharts, el, {
      height: tall ? 320 : 220, layout: { background: { color: "transparent" }, textColor: cssVar("--muted") || tok("zinc-450"), fontSize: 11 },
      grid: { vertLines: { color: dark ? tok("zinc-800") : tok("zinc-100") }, horzLines: { color: dark ? tok("zinc-800") : tok("zinc-100") } },
      rightPriceScale: { borderColor: cssVar("--border") }, timeScale: { borderColor: cssVar("--border"), timeVisible: false },
      crosshair: { mode: 0 }, handleScroll: false, handleScale: false,
    });
    const up = cssVar("--up"), down = cssVar("--down");
    const s = chart.addCandlestickSeries({ upColor: up, downColor: down, borderUpColor: up, borderDownColor: down, wickUpColor: up, wickDownColor: down });
    s.setData(ohlc.map((b) => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })));
    const vol = chart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", color: cssVar("--flat") });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    vol.setData(ohlc.map((b) => ({ time: b.t, value: b.v, color: b.c >= b.o ? up + "66" : down + "66" })));
    const sma = (n) => { const out = []; for (let i = n - 1; i < ohlc.length; i++) { let a = 0; for (let j = i - n + 1; j <= i; j++) a += ohlc[j].c; out.push({ time: ohlc[i].t, value: a / n }); } return out; };
    if (ohlc.length >= 20) chart.addLineSeries({ color: cssVar("--s1"), lineWidth: 1, priceLineVisible: false, lastValueVisible: false }).setData(sma(20));
    if (ohlc.length >= 50) chart.addLineSeries({ color: cssVar("--s2"), lineWidth: 1, priceLineVisible: false, lastValueVisible: false }).setData(sma(50));
    (levels || []).forEach((l) => { if (isNum(l.price)) s.createPriceLine({ price: l.price, color: l.color || cssVar("--muted"), lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: l.title }); });
    chart.timeScale().fitContent();
    const ro = new ResizeObserver(() => chart.applyOptions({ width: el.clientWidth }));
    ro.observe(el);
    charts.push({ chart, ro });
  }
  function destroyCharts() { charts.forEach((c) => { try { c.ro.disconnect(); c.chart.remove(); } catch (e) {} }); charts = []; }

  // ---------------------------------------------------------------- action board (top of page)
  function plan(s) {
    const t = s.technicals, a = s.ai, px = qp(s.ticker, s).last;      // the same price every other view shows
    if (!a || !isNum(px)) return null;
    const lean = a.bias.choice, atr = t.atr14 || px * 0.02;
    if (lean === "neutral") return { lean, text: `No lean yet. It is boxed between ${fnum(t.lo20)} and ${fnum(t.hi20)}.` };
    // Stop: the nearest structural level on the risk side (yesterday's extreme or the 20-day average),
    // never more than two ATRs away. Target: the 20-day extreme, or two ATRs if price is already there.
    let stop, target;
    if (lean === "long") {
      const below = [t.prev_low, t.sma20].filter((v) => isNum(v) && v < px);
      stop = below.length ? Math.max(...below) : px - 1.5 * atr;
      if (px - stop > 2 * atr) stop = px - 2 * atr;
      target = isNum(t.hi20) && t.hi20 > px * 1.01 ? t.hi20 : px + 2 * atr;
    } else {
      const above = [t.prev_high, t.sma20].filter((v) => isNum(v) && v > px);
      stop = above.length ? Math.min(...above) : px + 1.5 * atr;
      if (stop - px > 2 * atr) stop = px + 2 * atr;
      target = isNum(t.lo20) && t.lo20 < px * 0.99 ? t.lo20 : px - 2 * atr;
    }
    const risk = Math.abs(px - stop), reward = Math.abs(target - px), rr = risk ? reward / risk : 0;
    const verdict = rr >= 2 ? "more room above than below" : rr >= 1.2 ? "room is about even" : "less room than the near level";
    return { lean, stop, target, risk, reward, rr,
      text: `Leans ${lean === "long" ? "higher" : "lower"} from ${fnum(px)} · near level ${fnum(stop)} (${fpct((stop / px - 1) * 100, 1)}) · far level ${fnum(target)} (${fpct((target / px - 1) * 100, 1)}) · ${verdict}` };
  }

  function nowStrip(s, r) {
    const sc = s.scan, t = s.technicals || {}, ms = (r || report || {}).market_state;
    const when = { open: "live", pre: "pre-market", post: "after hours", closed: "last session" }[ms] || ms;
    const bits = [];
    if (sc) { bits.push(`<span>${isNum(sc.rvol_tod) ? `<b>${sc.rvol_tod.toFixed(1)}×</b> volume for this time of day` : "volume n/a"}</span>`);
      if (sc.above_vwap != null) bits.push(`<span class="${sc.above_vwap ? "up" : "down"}">${sc.above_vwap ? "above" : "below"} VWAP</span>`);
      if (isNum(sc.range_pos)) bits.push(`<span>${(sc.range_pos * 100).toFixed(0)}% of day range</span>`);
      bits.push(`<span>volume build <b>${sc.score.toFixed(0)}</b>/100 on ${sc.lead}</span>`); }
    else if (isNum(s.rel_volume)) bits.push(`<span><b>${s.rel_volume.toFixed(1)}×</b> normal volume</span>`);
    else bits.push(`<span class="muted">no intraday volume read for this name</span>`);
    bits.push(`<span>vs yesterday: ${isNum(t.prev_high) && isNum(s.last_price) ? (s.last_price > t.prev_high ? '<b class="up">above the high</b>' : s.last_price < t.prev_low ? '<b class="down">below the low</b>' : "inside the range") : "n/a"}</span>`);
    return `<div class="wc-now"><span class="wc-now-k">${when}</span>${bits.join('<i class="sep"></i>')}</div>`;
  }
  function watchCard(s, compact, r) {
    const a = s.ai || {}, t = s.technicals, c = cls(s.chg_pct), pa = s.price_action || {};
    const lean = a.bias ? a.bias.choice : "neutral";
    const leanCls = { long: "up", short: "down" }[lean] || "flat";
    const pl = plan(s);
    const flags = s.tags.filter((x) => x === "event_risk" || x === "extended").map(tagHtml).join("");
    const earn = s.fundamentals && isNum(s.fundamentals.days_to_earnings) && s.fundamentals.days_to_earnings >= 0 && s.fundamentals.days_to_earnings <= 10 ? `<span class="tag warn">earnings in ${s.fundamentals.days_to_earnings}d</span>` : "";
    const st = a.stance ? a.stance.choice : null;
    const it = a.intraday ? ST.intraday[a.intraday.choice] : null;
    const stCls = st ? ST.cls[st] : "none";
    const verdict = verdictBlock(s, { whyN: 3 });
    const who = whoHtml(s);
    return `<article class="wcard ${leanCls} st-${stCls}" data-ticker="${esc(s.ticker)}">
      <div class="wc-head"><div class="wc-id"><button class="wc-ticker lnk-t" data-ticker-page="${esc(s.ticker)}" title="Open ${esc(s.ticker)}'s page">${tlogo(s.ticker, "sm")}${esc(s.ticker)}</button><span class="wc-name" title="${esc(s.name)}">${esc(s.name)}</span></div><div class="wc-price">${priceHtml(s.ticker, s)}${compact ? "" : `<button class="wc-x" data-remove="${esc(s.ticker)}" title="Remove from this list">×</button>`}</div></div>
      ${verdict}
      ${nowStrip(s, r)}
      <div class="wc-lean"><span class="lean ${leanCls}">${lean.toUpperCase()}</span><span class="wc-leansub">${a.bias ? convTag(a.bias.confidence) : "no model read"} · ${a.setup ? pretty(a.setup.choice) : "n/a"}${(() => { const v = verdictFor(s), sd = v && v.code ? pressingFor(v, null)[1] : null; return (sd === "up" && lean === "short") || (sd === "down" && lean === "long") ? ' · <span class="muted" title="The model\'s lean and the price verdict point different ways: the verdict on top is the one the card follows.">lean is against the verdict</span>' : ""; })()}</span></div>
      <div class="wc-scores"><span title="Swing setup quality, 0 to 100"><i>Swing</i><b>${words(s.scores.swing, 1.0001, SCORE_WORDS)}</b><em class="mono">${(s.scores.swing * 100).toFixed(0)}</em></span><span title="Day-trade fit, 0 to 100"><i>Day trade</i><b>${words(s.scores.day, 1.0001, SCORE_WORDS)}</b><em class="mono">${(s.scores.day * 100).toFixed(0)}</em></span><span title="Average daily move"><i>Moves</i><b class="mono">${fpct(t.atr_pct, 1, false)}</b><em>a day</em></span></div>
      <div class="wc-who"><div class="wc-who-h">Who is buying</div>${who || '<ul class="who"><li class="na">No smart-money data for this name.</li></ul>'}</div>
      <div class="wc-read">${a.price_action ? `<div class="wc-pa">${paControl(s)[1]} ${PA.structure[pa.structure] || ""} Last candle: ${pretty(pa.pattern || "ordinary")}.</div>` : '<div class="wc-pa muted">No price-action read.</div>'}${pl ? `<div class="wc-plan ${pl.lean}">${pl.text}</div>` : '<div class="wc-plan">No plan: the model has no lean here.</div>'}</div>
      ${checklistHtml(checklist(s, r || report))}
      <div class="wc-foot"><div class="wc-flags">${earn}${flags}${smBadge(s)}${opBadge(s)}</div><div class="wc-actions"><button class="btn sm" data-open="${esc(s.ticker)}">Full analysis</button><a class="btn sm ghost" href="${tvLink(s.ticker)}" target="_blank" rel="noopener">Chart</a></div></div>
    </article>`;
  }

  function plainFacts(r) {
    const out = [];
    const m = (r.macro || []).map((x) => ({ ...x, chg_pct: qchg(x) })); const find = (re) => m.find((x) => re.test(x.label || "") || re.test(x.symbol || ""));
    const es = find(/S&P/i), vix = find(/VIX/i), tnx = find(/10Y|10-year/i), dxy = find(/Dollar/i), oil = find(/Oil|WTI|Crude/i), gold = find(/Gold/i);
    if (es && isNum(es.chg_pct)) out.push({ k: "S&P futures", v: fpct(es.chg_pct), c: cls(es.chg_pct), t: es.chg_pct >= 0.5 ? "Buyers are pressing before the open; dips are more likely to get bought." : es.chg_pct <= -0.5 ? "Sellers have the upper hand before the open; bounces are more likely to get sold." : "No lead from overnight; the open will set the tone." });
    if (vix && isNum(vix.last)) { const mv = vix.last / 15.9; out.push({ k: "VIX", v: fnum(vix.last, 1), c: vix.last < 15 ? "up" : vix.last < 20 ? "flat" : "down", t: (vix.last < 15 ? "The market is calm: a normal day moves about " : vix.last < 20 ? "Ordinary nerves: a normal day moves about " : vix.last < 30 ? "The market is nervous: expect swings of about " : "Fear is high: swings of about ") + mv.toFixed(1) + "% on the S&P." }); }
    if (tnx && isNum(tnx.last)) { const bp = isNum(tnx.chg_pct) ? tnx.chg_pct : null; out.push({ k: "10-year yield", v: fnum(tnx.last, 2) + "%", c: bp == null ? "flat" : bp > 0 ? "down" : "up", t: bp != null && Math.abs(bp) >= 1 ? (bp > 0 ? "Borrowing costs rose: a headwind for growth and tech valuations today." : "Yields eased: cheaper money, a tailwind for growth stocks today.") : "Rates are steady: not a factor for stocks today." }); }
    if (dxy && isNum(dxy.chg_pct) && Math.abs(dxy.chg_pct) >= 0.3) out.push({ k: "Dollar", v: fpct(dxy.chg_pct), c: cls(-dxy.chg_pct), t: dxy.chg_pct > 0 ? "A stronger dollar weighs on commodities and companies that sell abroad." : "A weaker dollar helps commodities, gold and exporters." });
    if (oil && isNum(oil.chg_pct) && Math.abs(oil.chg_pct) >= 1.5) out.push({ k: "Oil", v: fpct(oil.chg_pct), c: cls(oil.chg_pct), t: oil.chg_pct > 0 ? "Oil jumped: energy stocks benefit, inflation worries rise." : "Oil fell: relief for airlines and consumers, pressure on energy names." });
    if (gold && isNum(gold.chg_pct) && Math.abs(gold.chg_pct) >= 1) out.push({ k: "Gold", v: fpct(gold.chg_pct), c: cls(gold.chg_pct), t: gold.chg_pct > 0 ? "Money is looking for safety." : "Less demand for safety today." });
    const W = (r.world || []).map((x) => ({ ...x, chg_pct: qp(x.symbol, x).chg })).filter((x) => isNum(x.chg_pct));
    if (W.length) { const asia = W.filter((x) => ["Japan", "Hong Kong", "China", "Korea", "India", "Australia"].includes(x.region)), eu = W.filter((x) => ["UK", "Germany", "Europe"].includes(x.region));
      const tone = (g) => { const u = g.filter((x) => x.chg_pct > 0.2).length, d = g.filter((x) => x.chg_pct < -0.2).length; return u > d ? "up" : d > u ? "down" : "mixed"; };
      const up = W.filter((x) => x.chg_pct > 0.2).length, dn = W.filter((x) => x.chg_pct < -0.2).length;
      out.push({ k: "Overseas", v: `Asia ${tone(asia)} · Europe ${tone(eu)}`, c: up > dn + 2 ? "up" : dn > up + 2 ? "down" : "flat", t: (up > dn + 2 ? "Markets abroad are firm, which gives the US open a tailwind. " : dn > up + 2 ? "Selling abroad; expect a defensive US open. " : "No lead from abroad; the US sets its own tone. ") + W.slice(0, 6).map((x) => `${x.label} ${fpct(x.chg_pct, 1)}`).join(", ") }); }
    const B = (r.flows || {}).breadth; if (B && B.n) { const p = Math.round(B.above20 / B.n * 100); out.push({ k: "How many stocks are rising", v: p + "%", c: p >= 60 ? "up" : p <= 40 ? "down" : "flat", t: p >= 60 ? `${p}% of stocks are above their 20-day average: the move is broad, not a few big names.` : p <= 40 ? `Only ${p}% of stocks are above their 20-day average: strength is narrow and fragile.` : `${p}% of stocks are above their 20-day average: an even, choppy tape.` }); }
    const sp = (((r.rates || {}).spreads || {})["2s10s"] || {}).latest; if (isNum(sp)) out.push({ k: "Bond market signal", v: fbp(sp), c: sp < 0 ? "down" : "flat", t: sp < 0 ? "Short-term rates are above long-term rates (an inverted curve): bond traders are bracing for a slowdown." : "Long-term rates sit above short-term rates, the normal shape: no recession signal from bonds." });
    const S = (!STATIC_MODE && liveScan) || r.scan; if (S && isNum(S.qualified)) out.push({ k: "Volume scanner", v: String(S.qualified), c: S.qualified >= 20 ? "up" : "flat", t: `${S.qualified} names are trading far more than usual ${S.market_state === "open" ? "right now" : "in the last session"}; see SCAN for the list.` });
    const lf = ((r.low_float || {}).rows || []).filter((x) => isNum(x.float_turnover) && x.float_turnover >= 1).length; if (lf) out.push({ k: "Thin stocks running", v: String(lf), c: "down", t: `${lf} small, thinly traded names have changed hands more than once over today: big swings and trading halts are likely there.` });
    return out;
  }
  function secMeaning(r) {
    const f = plainFacts(r); if (!f.length) return "";
    return `<section class="meaning"><h3>What today's numbers mean</h3><div class="mean-grid">${f.map((x) => `<div class="mean-row"><span class="mean-k">${esc(x.k)}</span><span class="mean-v mono ${x.c}">${x.v}</span><span class="mean-t">${esc(x.t)}</span></div>`).join("")}</div></section>`;
  }
  function playbook(r) {
    const g = r.regime; if (!g) return "";
    const tone = g.tone.choice, vol = Math.round(g.volatility.score), lead = g.leadership.choice, rates = g.rates_read.choice;
    const B = (r.flows || {}).breadth; const bp = B && B.n ? Math.round(B.above20 / B.n * 100) : null;
    const S = (!STATIC_MODE && liveScan) || r.scan; const nq = S && isNum(S.qualified) ? S.qualified : null;
    const vix = (r.macro || []).find((x) => /VIX/i.test(x.label || "")); const mv = vix && isNum(vix.last) ? (vix.last / 15.9).toFixed(1) : null;
    const day = [
      tone === "risk_on" ? "Risk-on: strength through yesterday's high on above-normal volume is the pattern so far." : tone === "risk_off" ? "Risk-off: pops into resistance and gaps have been fading." : "No lead: price is between yesterday's high and low, and the first 30 minutes often set the tone.",
      mv ? `The options market prices about a ${mv}% day on the S&P${vol >= 2 ? ": wide ranges" : ": ordinary ranges"}.` : "",
      nq != null ? `${nq} names have unusual volume right now; the Scanner lists them, with which are above VWAP.` : "",
      leadingSector(r) ? `Leadership: ${leaderLabel(r)}, the top group in today's industry table.` : (lead && lead !== "unclear" ? `Leadership: ${pretty(lead)}.` : ""),
    ].filter(Boolean);
    const swing = [
      tone === "risk_on" ? "Add to the strongest names on pullbacks to the 20-day average; let winners run." : tone === "risk_off" ? "Cut losers, hold cash, and only take setups with a tight stop and 2× reward." : "Keep size small until the tone resolves; favour names with a clear level.",
      rates === "headwind" ? "Rates are a headwind: lean away from long-duration growth, toward names with earnings now." : rates === "tailwind" ? "Rates are a tailwind: growth and tech setups get the benefit of the doubt." : rates === "growth_scare" ? "Growth scare: defensives and bonds first; wait on cyclicals." : "Rates are not the story this week.",
      bp != null ? (bp >= 60 ? `Breadth is broad (${bp}% above the 20-day): setups outside the leaders can work too.` : bp <= 40 ? `Breadth is narrow (${bp}% above the 20-day): stay with leaders; laggards keep lagging.` : `Breadth is middling (${bp}%): pick names, not the market.`) : "",
      "Check the verdicts on the right: buy-the-dip means wait for the pullback, not chase.",
    ].filter(Boolean);
    return `<div class="playbook"><div class="pb-col"><h4>Day trader</h4><ul>${day.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div><div class="pb-col"><h4>Swing trader</h4><ul>${swing.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div></div>`;
  }
  function moodPanel(r) {
    const g = r.regime; if (!g) return `<section class="panel mood flat"><h3>Market mood</h3><div class="muted">${r.ai_enabled === false || (r.ai_stats && r.ai_stats.calls === 0 && r.ai_stats.failures > 0) ? "The model reads did not run this build (the read service is unavailable or out of credits). Prices and scans are still live; reads return as soon as the service does." : "Model read unavailable this build."}</div></section>`;
    const volL = ["quiet", "normal", "elevated", "extreme"];
    const tone = g.tone.choice, cl = { risk_on: "up", risk_off: "down", mixed: "flat" }[tone];
    const fact = (label, value, c) => `<div class="fact"><span class="fact-l">${label}</span><span class="fact-v ${c || ""}">${value}</span></div>`;
    return `<section class="panel mood ${cl}">
      <h3>Market mood · ${esc(r.session_label.split(",")[0])}${r.ai_source === "rules" ? ` <span class="src-badge" title="The model read service was unavailable on this build (out of credits or down). These reads come from OneView's backup rules: the same facts, judged by fixed rules instead of the model. Conviction is capped at MED.">backup read · rules</span>` : r.ai_source === "mixed" ? ` <span class="src-badge" title="Some reads on this build came from the backup rules because the model service failed part-way.">part backup</span>` : ""}${r.ai_from ? ` <span class="muted" style="text-transform:none;letter-spacing:0" title="The read service was unavailable on the latest build, so the reads from the last good build are shown next to live prices">reads as of ${esc(String(r.ai_from).slice(11, 16))} ET</span>` : ""}</h3>
      <div class="mood-row"><span class="mood-tone">${pretty(tone).toUpperCase()}</span><span class="mood-conf">${convTag(g.tone.confidence)}</span></div>
      <p class="mood-why">${EX.tone[tone]}</p>
      <div class="facts">
        ${fact("Swings", volL[Math.round(g.volatility.score)], g.volatility.score >= 2 ? "warn" : "")}
        ${fact("Driver", pretty(g.driver.choice))}
        ${fact("Leading", esc(leaderLabel(r, pretty(g.leadership.choice))), leadingSector(r) ? cls(leadingSector(r).chg) : "")}
        ${fact("Rates", pretty(g.rates_read.choice), { tailwind: "up", headwind: "down" }[g.rates_read.choice] || "")}
        ${fact("Money flow", pretty(g.flow_read.choice))}
      </div>
      ${activeList().length > 4 ? playbook(r) : ""}
    </section>`;
  }

  function verdictPanel(r) {
    const watch = r.stocks.filter((s) => isWatched(s.ticker) && verdictFor(s));
    if (!watch.length) return `<section class="panel verdicts"><h3>Assessments · ${esc(lists.active)} <span class="muted" style="text-transform:none;letter-spacing:0">swing read</span></h3><div class="muted">${activeList().length ? (STATIC_MODE ? "No full analysis for the names in this list yet. Names in watchlist.txt get one every build." : "Verdicts appear as each name finishes analysing.") : "Add tickers with the search box in the menu bar."}</div></section>`;
    const rank = { up: 0, up2: 1, flat: 2, down: 3, none: 4 };
    watch.sort((a, b) => rank[verdictFor(a).cls] - rank[verdictFor(b).cls] || b.scores.swing - a.scores.swing);
    const counts = {}; watch.forEach((s) => { const v = verdictFor(s); counts[v.word] = counts[v.word] || { n: 0, cls: v.cls }; counts[v.word].n++; });
    const rows = watch.map((s) => { const v = verdictFor(s), sw = verdictFor(s); return `<li class="vrow" data-open="${esc(s.ticker)}">
        <span class="v-t">${esc(s.ticker)}</span>
        <span class="pill ${v.cls}">${v.word}</span>
        <span class="pill v-intra ${s.ai && s.ai.intraday ? ST.intraday[s.ai.intraday.choice][2] : "flat"}">${s.ai && s.ai.intraday ? "today: " + ST.intraday[s.ai.intraday.choice][0] : "n/a"}</span>
        <span class="v-why">${esc((v.why || [])[0] || v.plain)}</span>
        <span class="v-conf">${convTag(v.conviction)}</span></li>`; }).join("");
    return `<section class="panel verdicts">
      <h3>Assessments · ${watch.length} in ${esc(lists.active)} <span class="muted" style="text-transform:none;letter-spacing:0">swing read · today's read</span></h3>
      <div class="v-summary">${Object.entries(counts).map(([w, x]) => `<span class="pill ${x.cls}">${x.n} ${w.toLowerCase()}</span>`).join("")}</div>
      <ul class="vlist">${rows}</ul>
      <div class="meta2">Funds get a trend read, big companies a momentum read, everything else the model's stance. Conviction is LOW, MED or HIGH. Click a row for the reasons.</div>
    </section>`;
  }

  const LT = {
    stance: { accumulate: ["IMPROVING", "Growing business at a defensible price, with the long-term trend up or basing.", "up"],
              hold: ["FULLY VALUED", "A sound business, but fully priced or extended after its run.", "up2"],
              trim: ["STRETCHED", "The run is stretched and expectations are high.", "flat"],
              avoid: ["WEAKENING", "Growth is fading, the price is stretched, or the long-term trend is down.", "down"],
              no_view: ["NO VIEW", "Too little fundamental information to judge.", "none"] },
    quality: ["weak", "mixed", "solid", "outstanding"],
  };
  function perspectiveCard(s, r) {
    const a = s.ai || {}, t = s.technicals || {}, f = s.fundamentals || {}, c = cls(s.chg_pct);
    const st = a.stance ? a.stance.choice : null, it = a.intraday ? a.intraday.choice : null, lt = a.long_term ? a.long_term.choice : null;
    const pl = plan(s), ck = checklist(s, r);
    const dayCol = `<div class="pcol day"><div class="pcol-h"><span>Day trade</span><em>today</em></div>
      ${it ? `<div class="pverdict ${ST.intraday[it][2]}">${ST.intraday[it][0]}</div><p>${ST.intraday[it][1]}</p>` : `<div class="pverdict none">${analyzing.has(s.ticker) ? "ANALYSING" : "NO READ"}</div><p>${analyzing.has(s.ticker) ? "Reading the tape now." : "No intraday read this build."}</p>`}
      <dl class="pkv"><dt>Day score</dt><dd><b>${words(s.scores.day, 1.0001, SCORE_WORDS)}</b> <span class="mono muted">${(s.scores.day * 100).toFixed(0)}</span></dd><dt>Moves a day</dt><dd class="mono">${fpct(t.atr_pct, 1, false)}</dd><dt>Volume vs normal</dt><dd class="mono">${isNum(s.rel_volume) ? s.rel_volume.toFixed(1) + "×" : "n/a"}</dd><dt>Yesterday</dt><dd class="mono">${fnum(t.prev_low)} to ${fnum(t.prev_high)}</dd>${s.scan ? `<dt>Volume build</dt><dd class="mono ${s.scan.direction === "up" ? "up" : s.scan.direction === "down" ? "down" : ""}">${s.scan.score.toFixed(0)}/100 · ${s.scan.lead}</dd>` : ""}</dl></div>`;
    const swingCol = `<div class="pcol swing"><div class="pcol-h"><span>Swing trade</span><em>1 to 10 sessions</em></div>
      ${(() => { const v = verdictFor(s); return v ? `<div class="pverdict ${v.cls}">${v.word} ${convTag(v.conviction)}</div><p>${esc(v.plain)}</p>${whyHtml(v, 3)}` : `<div class="pverdict none">${analyzing.has(s.ticker) ? "ANALYSING" : "NO VERDICT"}</div><p>No stance this build.</p>`; })()}
      <dl class="pkv"><dt>Swing score</dt><dd><b>${words(s.scores.swing, 1.0001, SCORE_WORDS)}</b> <span class="mono muted">${(s.scores.swing * 100).toFixed(0)}</span></dd><dt>Lean</dt><dd>${a.bias ? `<span class="${{ long: "up", short: "down" }[a.bias.choice] || "flat"}">${a.bias.choice}</span> ${convTag(a.bias.confidence)}` : "n/a"}</dd><dt>Setup</dt><dd>${a.setup ? pretty(a.setup.choice) : "n/a"}</dd><dt>Checklist</dt><dd>${ck ? `<b class="${ck.passed >= 8 ? "up" : ck.passed >= 6 ? "warn" : "down"}">${ck.passed}/${ck.total}</b>` : "n/a"}</dd></dl>
      ${pl && pl.stop ? `<div class="pplan">Now ${fnum(s.last_price)} · support <b>${fnum(Math.min(pl.stop, pl.target))}</b> · resistance <b>${fnum(Math.max(pl.stop, pl.target))}</b></div>` : `<div class="pplan muted">${pl ? pl.text : "No levels without a lean."}</div>`}</div>`;
    const ltv = lt ? LT.stance[lt] : null; const q = a.long_term_quality ? Math.round(a.long_term_quality.score) : null;
    const longCol = `<div class="pcol long"><div class="pcol-h"><span>Long term</span><em>3 to 12 months</em></div>
      ${ltv ? `<div class="pverdict ${ltv[2]}">${ltv[0]}</div><p>${ltv[1]}${q != null ? ` Quality: <b>${LT.quality[q]}</b> (${a.long_term_quality.score.toFixed(1)}/3).` : ""}</p>` : `<div class="pverdict none">${analyzing.has(s.ticker) ? "ANALYSING" : "NO VIEW"}</div><p>${analyzing.has(s.ticker) ? "Reading the fundamentals now." : "The long-term read arrives with the next build of this name."}</p>`}
      ${["forward_pe", "ps", "rev_growth"].every((k) => !isNum(f[k])) ? '<div class="meta2 warn" style="margin:2px 0 4px">Company data feed returned nothing this build; the figures below are price-only.</div>' : f.profile_stale ? `<div class="meta2 muted" style="margin:2px 0 4px">Company data from ${new Date(f.profile_as_of * 1000).toLocaleDateString()}; the live feed was blocked this build.</div>` : ""}
      <dl class="pkv"><dt>3m / 6m / 12m</dt><dd><span class="${cls(t.ret_3m)}">${fpct(t.ret_3m, 0)}</span> / <span class="${cls(t.ret_6m)}">${fpct(t.ret_6m, 0)}</span> / <span class="${cls(t.ret_12m)}">${fpct(t.ret_12m, 0)}</span></dd><dt>From 52w high</dt><dd class="mono ${cls(t.pct_from_hi52)}">${fpct(t.pct_from_hi52, 0)}</dd><dt>P/E fwd · P/S</dt><dd class="mono">${fnum(f.forward_pe, 0)} · ${fnum(f.ps, 1)}</dd><dt>Revenue growth</dt><dd class="mono ${cls(f.rev_growth)}">${isNum(f.rev_growth) ? fpct(f.rev_growth * 100, 0) : "n/a"}</dd><dt>Analysts</dt><dd>${pretty(f.analyst) || "n/a"}${isNum(f.target) ? ` <span class="mono muted">→ ${fnum(f.target, 0)}</span>` : ""}</dd><dt>Above 200-day</dt><dd>${t.above_sma200 == null ? "n/a" : t.above_sma200 ? '<span class="up">yes</span>' : '<span class="down">no</span>'}</dd></dl></div>`;
    return `<article class="pcard st-${st ? ST.cls[st] : "none"}" data-ticker="${esc(s.ticker)}">
      <div class="pcard-h"><div class="wc-id"><button class="wc-ticker lnk-t" data-ticker-page="${esc(s.ticker)}">${tlogo(s.ticker, "sm")}${esc(s.ticker)}</button><span class="wc-name" title="${esc(s.name)}">${esc(s.name)}${s.sector ? " · " + esc(s.sector) : ""}</span></div><div class="wc-price">${priceHtml(s.ticker, s)}<button class="wc-x" data-remove="${esc(s.ticker)}" title="Remove from your watchlist">×</button></div></div>
      <div class="pgrid h-${horizon}">${dayCol}${swingCol}${longCol}</div>
      <div class="pfoot">${whoHtml(s) ? `<div class="pwho">${whoHtml(s)}</div>` : ""}<div class="wc-actions"><button class="btn sm" data-open="${esc(s.ticker)}">Full analysis</button><a class="btn sm ghost" href="${tvLink(s.ticker)}" target="_blank" rel="noopener">Chart</a></div></div>
    </article>`;
  }
  // ======================= CHARTS: the live TradingView chart with the OneView Clean panel =======================
  // The chart is TradingView's own widget (its live data). The panel is OneView Clean: from the TradingView alert when
  // one is set up for this name and timeframe (the same script, on TradingView's data), otherwise from OneView's own
  // data (the same logic on Yahoo bars). The panel says which.
  let chartSym = null, chartTf = "60", tvSig = null, tvSetup = null;
  const cleanCache = {}, cleanBusy = new Set();
  let dayTf = "5";
  const DAY_TFS = [["5", "5m"], ["15", "15m"]];
  const CH_TFS = [["15", "15m"], ["60", "1H"], ["240", "4H"], ["D", "Day"]];
  const CH_TF_NAME = { "15": "15m", "60": "1H", "240": "4H", D: "Day" };
  let chartMode = "tv"; try { chartMode = localStorage.getItem("mu-ch-mode") || "tv"; } catch (e) {}
  const DRAWS = [["levels", "Key levels", "Yesterday's and last week's highs and lows"], ["sr", "Support & resistance", "Prices this timeframe turned at more than once"], ["fvg", "Fair value gaps", "Three-candle gaps price has not filled yet"], ["vi", "Volume imbalances", "Gaps between candle bodies not yet filled"], ["trade", "Signals & trade", "BUY/SELL marks, entry, stop and targets"]];
  let draws = { levels: true, sr: true, fvg: true, vi: false, trade: true }; try { draws = { ...draws, ...JSON.parse(localStorage.getItem("mu-ch-draws") || "{}") }; } catch (e) {}
  const saveDraws = () => { try { localStorage.setItem("mu-ch-draws", JSON.stringify(draws)); localStorage.setItem("mu-ch-mode", chartMode); } catch (e) {} };
  const chartKey = () => `${chartSym}|${chartMode === "day" ? dayTf : chartTf}|${chartMode}`;     // what the left side shows
  const dataKey = () => `${chartSym}|${chartTf}`;                    // what the panel's signals are for
  const tvSymbol = (s) => s === "^GSPC" ? "SP:SPX" : s === "^NDX" ? "NASDAQ:NDX" : s === "^VIX" ? "CBOE:VIX" : s === "^DJI" ? "DJ:DJI" : /-USD$/.test(s) ? "COINBASE:" + s.replace("-", "") : s.replace(/^\^/, "");
  async function loadClean(sym, tf, force) {
    const k = `${sym}|${tf}`; if (cleanBusy.has(k) || STATIC_MODE) return;
    const have = cleanCache[k]; if (have && !force && Date.now() - have.at < 300000) return;
    cleanBusy.add(k);
    const soon = Date.now() - 295000;             // a failed read (signed out, server busy) is retried in about 5 seconds
    try { const res = await api(`/api/oneview-clean/${encodeURIComponent(sym)}?tf=${tf}`, { cache: "no-store" }); const j = res.ok ? await res.json() : { status: "error" };
      cleanCache[k] = { at: j.status === "ok" || j.status === "no_data" ? Date.now() : soon, data: j }; }
    catch (e) { cleanCache[k] = { at: soon, data: { status: "error" } }; }
    cleanBusy.delete(k); if (currentView === "charts" && dataKey() === k) refreshChartsPanel();
  }
  async function pollTvSignals() {
    if (STATIC_MODE || currentView !== "charts") return;
    try { const res = await api("/api/tv/signals", { cache: "no-store" }); if (res.ok) { tvSig = await res.json(); refreshChartsPanel(); } } catch (e) {}
  }
  async function loadTvSetup() {
    if (STATIC_MODE || !(user && user.role === "admin") || tvSetup) return;
    try { const res = await api("/api/tv/setup", { cache: "no-store" }); if (res.ok) { tvSetup = await res.json(); refreshChartsPanel(); } } catch (e) {}
  }
  setInterval(() => {
    if (currentView !== "charts") return;
    if (chartMode !== "day") { pollTvSignals(); loadClean(chartSym, chartTf); }
    if (chartMode !== "tv" && ovData && Date.now() - ovData.at > 90000) loadOv();
  }, 30000);
  function refreshChartsPanel() {
    const el = $("#chs-panel");
    if (el) {
      const states = new Map([...el.querySelectorAll("[data-day-detail]")].map((node) => [node.dataset.dayDetail, node.open]));
      const active = document.activeElement && document.activeElement.parentElement;
      const focused = active && active.dataset.dayDetail;
      const scrollTop = el.scrollTop;
      el.innerHTML = chartsPanel();
      el.querySelectorAll("[data-day-detail]").forEach((node) => {
        node.open = states.has(node.dataset.dayDetail) ? states.get(node.dataset.dayDetail) : node.dataset.dayDetail === "1h";
        if (focused && focused === node.dataset.dayDetail) node.querySelector("summary").focus({preventScroll:true});
      });
      if (chartMode === "day") el.scrollTop = scrollTop;
    }
    fitCharts();
  }
  function fitCharts() {                 // the chart and the panel fill the window below the toolbar, no page scroll
    const g = $(".chs-grid"); if (!g) return;
    if (innerWidth <= 980) { g.style.height = ""; return; }
    const v = $("#app .view"); const bottom = v ? Math.min(innerHeight, v.getBoundingClientRect().bottom) : innerHeight;
    const top = g.getBoundingClientRect().top; g.style.height = Math.max(380, Math.floor(bottom - top - 10)) + "px";
  }
  addEventListener("resize", () => { if (currentView === "charts") fitCharts(); });
  function mountTv() {
    fitCharts();
    if (chartMode === "ov" || chartMode === "day") { mountOv(); return; }
    const el = $("#tvw"); if (!el || el.dataset.mounted === chartKey()) return;
    el.dataset.mounted = chartKey();
    const make = () => { if (!$("#tvw")) return; el.innerHTML = '<div id="tvw-in" style="height:100%;width:100%"></div>';
      try { new window.TradingView.widget({ container_id: "tvw-in", symbol: tvSymbol(chartSym), interval: chartTf, timezone: "America/New_York", theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
        style: "1", locale: "en", autosize: true, allow_symbol_change: false, withdateranges: true, hide_side_toolbar: false, hide_top_toolbar: true, save_image: false, details: false, calendar: false }); }
      catch (e) { el.innerHTML = '<div class="cr-loading">The TradingView chart could not load here.</div>'; } };
    if (window.TradingView && window.TradingView.widget) { make(); return; }
    let sc = document.getElementById("tvjs");
    if (!sc) { sc = document.createElement("script"); sc.id = "tvjs"; sc.src = "https://s3.tradingview.com/tv.js"; sc.async = true; document.head.appendChild(sc); }
    sc.addEventListener("load", make, { once: true });
    sc.addEventListener("error", () => { el.innerHTML = '<div class="cr-loading">The TradingView chart could not load (blocked or offline).</div>'; }, { once: true });
  }
  // ---- the OneView chart: candles from OneView's data, with the drawings switched on in the panel
  let ovChart = null, ovSeries = null, ovVol = null, ovBoxes = null, ovData = null, ovLines = [], ovRO = null;
  let dayVwapSeries = null;
  class OvBoxes {                 // rectangles (gaps) drawn under the candles, from their first bar to the right edge
    constructor() { this.boxes = []; this.chart = null; this.series = null; this.req = null; }
    attached(p) { this.chart = p.chart; this.series = p.series; this.req = p.requestUpdate; }
    detached() { this.chart = null; }
    set(b) { this.boxes = b; if (this.req) this.req(); }
    updateAllViews() {}
    paneViews() { const self = this; return [{ zOrder: () => "bottom", renderer: () => ({ draw: (target) => {
      if (!self.chart || !self.series) return;
      target.useBitmapCoordinateSpace((sc) => { const ctx = sc.context, hr = sc.horizontalPixelRatio, vr = sc.verticalPixelRatio, ts = self.chart.timeScale(); const W = sc.bitmapSize.width;
        for (const b of self.boxes) { const y1 = self.series.priceToCoordinate(b.top), y2 = self.series.priceToCoordinate(b.bottom); if (y1 == null || y2 == null) continue;
          let x1 = ts.timeToCoordinate(b.from); x1 = x1 == null ? 0 : x1 * hr; const top = Math.min(y1, y2) * vr, hgt = Math.max(1, Math.abs(y2 - y1) * vr);
          ctx.fillStyle = b.fill; ctx.fillRect(x1, top, W - x1, hgt); ctx.fillStyle = b.edge; ctx.fillRect(x1, top, W - x1, Math.max(1, vr));
          if (hgt > 9 * vr) { ctx.font = `${Math.round(10 * vr)}px system-ui, sans-serif`; ctx.fillStyle = b.text; ctx.fillText(b.label, x1 + 4 * hr, top + 11 * vr); } } }); } }) }]; }
  }
  function mountOv() {
    const el = $("#tvw"); if (!el || el.dataset.mounted === chartKey()) return;
    el.dataset.mounted = chartKey();
    try { if (ovRO) ovRO.disconnect(); if (ovChart) ovChart.remove(); } catch (e) {}
    ovChart = null; ovData = null; ovLines = []; dayVwapSeries = null;
    const LW = window.LightweightCharts; if (!LW) { el.innerHTML = '<div class="cr-loading">The chart library did not load.</div>'; return; }
    el.innerHTML = '<div id="ovc" style="position:relative;width:100%;height:100%"></div><div class="ovc-note" id="ovc-note">Loading…</div>';
    const box = $("#ovc");
    const day = chartMode === "day";
    ovChart = mkChart(LW, box, { width: box.clientWidth, height: box.clientHeight, layout: { background: { color: tok("slate-950") }, textColor: tok("zinc-400"), fontSize: 11 },
      grid: { vertLines: { color: tokA("zinc-0", .035) }, horzLines: { color: tokA("zinc-0", .035) } }, rightPriceScale: { borderColor: tokA("zinc-0", .08) },
      ...(day ? { localization: { timeFormatter: dayTime } } : {}),
      timeScale: { borderColor: tokA("zinc-0", .08), timeVisible: day || chartTf !== "D", secondsVisible: false, rightOffset: 6, ...(day ? { tickMarkFormatter: dayTime } : {}) }, crosshair: { mode: 0 } });
    ovSeries = ovChart.addCandlestickSeries({ upColor: tok("rise-400"), downColor: tok("fall-400"), borderVisible: false, wickUpColor: tok("rise-400"), wickDownColor: tok("fall-400"), priceLineColor: tok("caution-400") });
    ovVol = ovChart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false, priceLineVisible: false });
    ovChart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    ovBoxes = new OvBoxes(); ovSeries.attachPrimitive(ovBoxes);
    if (day) dayVwapSeries = ovChart.addLineSeries({ color: tok("caution-400"), lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    ovRO = new ResizeObserver(() => { if (ovChart && box.clientWidth) ovChart.applyOptions({ width: box.clientWidth, height: box.clientHeight }); }); ovRO.observe(box);
    loadOv(true);
  }
  async function loadOv(first) {
    const key = chartKey(); if (STATIC_MODE) { if (chartMode === "day" && $("#ovc-note")) $("#ovc-note").textContent = "Open the signed-in dashboard for intraday data."; return; }
    if (chartMode === "day") { await loadDayZone(key); return; }
    try { const res = await api(`/api/oneview-chart/${encodeURIComponent(chartSym)}?tf=${chartTf}`, { cache: "no-store" }); const j = res.ok ? await res.json() : { status: "error" };
      if (chartKey() !== key || !ovSeries) return;
      const note = $("#ovc-note");
      if (j.status !== "ok") { if (note) { note.textContent = j.status === "no_data" ? `No ${CH_TF_NAME[chartTf]} data for ${chartSym}.` : "Could not load the chart; trying again shortly."; note.hidden = false; } ovData = { at: Date.now() - 100000 }; return; }
      ovData = { ...j, at: Date.now() };
      ovSeries.setData(j.bars.map((b) => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })));
      ovVol.setData(j.bars.map((b) => ({ time: b.t, value: b.v, color: b.c >= b.o ? tokA("rise-400", .28) : tokA("fall-400", .28) })));
      if (note) note.hidden = true;
      if (first) ovChart.timeScale().setVisibleLogicalRange({ from: Math.max(0, j.bars.length - 140), to: j.bars.length + 6 });
      applyDraws();
    } catch (e) { ovData = { at: Date.now() - 100000 }; }
  }
  const dayClock = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
  const dayTime = (t) => dayClock.format(new Date(t * 1000));
  function dayTraderPanel() {
    const d = ovData && ovData.key === chartKey() ? ovData : null;
    const head = `<div class="chp-h"><b>Intraday structure</b><span>${esc(chartSym)} · ${dayTf}m</span><em class="chp-src ov">Yahoo Finance</em></div>`;
    const notice = STATIC_MODE ? "Open the signed-in dashboard to load intraday bars."
      : !d ? "Loading completed candles…"
      : d.status === "unsupported" ? "Use a US equity or ETF ticker, such as SPY, QQQ or NVDA."
      : d.status === "no_data" ? "No completed regular-session candles are available."
      : "Could not load intraday candles. Retrying shortly.";
    if (!d || d.status !== "ok") return head + `<p class="muted">${notice}</p>`;
    const px = (v) => isNum(v) ? fnum(v, v < 10 ? 3 : 2) : "n/a";
    const close = d.bars[d.bars.length - 1].c;
    const vwap = d.vwap.length ? d.vwap[d.vwap.length - 1].value : null;
    const tone = d.structure === "Uptrend" ? "up" : d.structure === "Downtrend" ? "down" : "flat";
    const row = (name, value) => `<div class="chp-r"><span>${esc(name)}</span><b>${esc(value)}</b></div>`;
    const horizons = [["1h", "Next 1 hour"], ["4h", "Next 4 hours"]];
    const maps = d.scenarios || {};
    const path = (x) => {
      const up = x.side === "up";
      const side = up ? "Upside" : "Downside";
      if (!isNum(x.trigger)) return row(side, "No mapped trigger");
      const level = px(x.trigger);
      return row(side, "Close " + (up ? "above " : "below ") + level + " (" + x.name + "). " +
        (isNum(x.target) ? "Next level " + px(x.target) + ". " : "No next level mapped. ") +
        "Invalidated by a close back " + (up ? "at or below " : "at or above ") + level + ".");
    };
    const score = [
      ["Market regime", d.structure],
      ["Price action", d.events.length ? d.events[d.events.length - 1].label : "No confirmed swing event"],
      ["Liquidity", d.events.some((e) => e.label.startsWith("Wicked")) ? "Wick rejection observed; tape not connected" : "No tape or order book"],
      ["Volume / auction", vwap === null ? "VWAP unavailable" : "VWAP " + px(vwap) + (isNum(d.rvol) ? " · " + d.rvol.toFixed(2) + "× volume vs " + d.rvol_sessions + " sessions" : " · relative volume unavailable")],
      ["Volatility", "No validated expected range"],
      ["Statistics / ML", "No calibrated odds"],
      ["Derivatives", "Not connected"],
      ["Cross-asset / macro", "Not connected"],
      ["Events / sentiment", "Not connected; check the calendar separately"],
      ["Risk / red team", d.coverage_gap || "Data coverage unknown"]
    ];
    return head + `<div class="chp-todo ${tone}">${esc(d.structure)}</div>
      <p class="chp-note">${esc(d.session)} · Last completed bar ${dayTime(d.bar_end)} ET${d.earlier_session ? " · Prior session, not current" : d.lagging ? " · Updates delayed or stopped" : ""}</p>
      ${row("Last close", px(close))}
      ${row("Session VWAP", vwap === null ? "n/a" : px(vwap) + (close > vwap ? " · above" : close < vwap ? " · below" : " · at"))}
      <div class="chp-sep"></div><div class="chp-ev"><span>Key levels</span></div>
      ${d.levels.map((x) => row(x.name, px(x.price))).join("")}
      <div class="chp-sep"></div><div class="chp-ev"><span>Recent price action</span></div>
      ${d.events.length ? [...d.events].reverse().map((e) => row(e.label, px(e.level) + " · " + dayTime(e.t) + " ET")).join("") : '<p class="muted">No confirmed swing break or wick rejection yet.</p>'}
      <div class="chp-sep"></div>
      ${row("Directional read", (d.earlier_session || d.lagging || !d.minutes_remaining ? "Not current" : (d.bias || "Neutral")) + " · edge not validated")}
      ${row("Data quality", d.coverage || "Unknown")}
      ${horizons.map(([k, title]) => `<details class="chp-setup" data-day-detail="${k}"><summary>${title} · conditional map</summary>
        ${d.earlier_session || d.lagging || !d.minutes_remaining ? '<p class="muted">Historical or delayed levels, not a live outlook.</p>' : d.minutes_remaining < (k === "1h" ? 60 : 240) ? '<p class="muted">Less time remains than this horizon before the usual close.</p>' : ""}
        ${(maps[k] || []).map(path).join("")}
        ${row("Range case", "Neither trigger confirms")}
        ${row("Odds / expected range", "Not calibrated")}
        ${row("Session note", "Only applies within the US regular session")}
      </details>`).join("")}
      <details class="chp-setup" data-day-detail="score"><summary>Desk scorecard · ${score.length} checks</summary>${score.map(([n, v]) => row(n,v)).join("")}</details>
      <details class="chp-setup" data-day-detail="risk"><summary>Red team · what changes the read</summary>
        ${row("Counter-case", d.counter || "Not enough evidence")}
        ${row("Biggest gap", d.coverage_gap || "Data coverage unknown")}
        ${row("Tail risk", "Scheduled news, unexpected headlines or gaps are not priced in here")}
        ${row("Watch next", "A close above the upper trigger; a close below the lower trigger; a VWAP cross if volume is available.")}
      </details>
      <p class="chp-note">Swings need two closed candles to confirm. HH/HL = higher high/low; LH/LL = lower high/low. Opening range is the first 15 minutes. VWAP is estimated from candle prices and volume; gaps or a missing open make it unavailable.</p>
      <p class="chp-note">US regular session only. Yahoo candles may be delayed. Observations, not trade signals.</p>`;
  }

  async function loadDayZone(key) {
    const chart = ovChart, sym = chartSym, tf = dayTf;
    let d;
    try {
      const res = await api(`/api/day-trader-zone/${encodeURIComponent(sym)}?tf=${tf}`, { cache: "no-store" });
      d = res.ok ? await res.json() : { status: "error" };
    } catch (e) { d = { status: "error" }; }
    if (currentView !== "charts" || chartKey() !== key || ovChart !== chart || !dayVwapSeries) return;
    const newSession = !ovData || ovData.status !== "ok" || ovData.session !== d.session;
    ovData = { ...d, key, at: Date.now() - (d.status === "error" ? 90000 : 0) };
    const note = $("#ovc-note");
    const bars = d.status === "ok" ? d.bars : [];
    ovSeries.setData(bars.map((b) => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })));
    ovVol.setData(bars.filter((b) => isNum(b.v)).map((b) => ({ time: b.t, value: b.v, color: tokA(b.c >= b.o ? "rise-400" : "fall-400", .28) })));
    dayVwapSeries.setData(d.vwap || []);
    ovLines.forEach((l) => ovSeries.removePriceLine(l)); ovLines = [];
    if (d.status === "ok") {
      d.levels.filter((x) => isNum(x.price) && /^Opening range|^Prior session/.test(x.name)).forEach((x) =>
        ovLines.push(ovSeries.createPriceLine({ price: x.price, color: tokA(/High|high/.test(x.name) ? "fall-400" : "rise-400", .7),
          lineWidth: 1, lineStyle: x.name.startsWith("Opening") ? 2 : 1, title: x.name, axisLabelVisible: true })));
      if (newSession) chart.timeScale().fitContent();
    }
    ovSeries.setMarkers((d.markers || []).map((m) => ({
      time: m.t, position: m.high ? "aboveBar" : "belowBar", shape: "circle", color: tok("zinc-400"), text: m.label
    })));
    if (note) {
      note.textContent = d.status === "unsupported" ? "Use a US equity or ETF ticker." : d.status === "error" ? "Could not load candles. Retrying shortly." : "No completed regular-session candles.";
      note.hidden = d.status === "ok";
    }
    refreshChartsPanel();
  }
  function applyDraws() {
    if (!ovSeries || !ovData || !ovData.bars) return;
    ovLines.forEach((l) => { try { ovSeries.removePriceLine(l); } catch (e) {} }); ovLines = [];
    const line = (price, color, title, style, width) => { if (!isNum(price)) return; ovLines.push(ovSeries.createPriceLine({ price, color, lineWidth: width || 1, lineStyle: style == null ? 2 : style, axisLabelVisible: true, title })); };
    const d = ovData;
    if (draws.levels) d.levels.forEach((lv) => line(lv.price, /high/i.test(lv.name) ? tokA("fall-400", .75) : /low/i.test(lv.name) ? tokA("rise-400", .75) : tokA("zinc-400", .8), lv.name, 1));
    if (draws.sr) { (d.resistance || []).forEach((z) => line(z.price, tok("ember-500"), `Resistance · ${z.touches} touches`, 0, z.touches >= 4 ? 2 : 1)); (d.support || []).forEach((z) => line(z.price, tok("signal-500"), `Support · ${z.touches} touches`, 0, z.touches >= 4 ? 2 : 1)); }
    const boxes = [];
    if (draws.fvg) (d.fvg || []).forEach((g) => boxes.push({ ...g, fill: g.dir === "up" ? tokA("rise-400", .13) : tokA("fall-400", .13), edge: g.dir === "up" ? tokA("rise-400", .5) : tokA("fall-400", .5), text: g.dir === "up" ? tok("rise-400") : tok("fall-400"), label: g.dir === "up" ? "FVG · buyers" : "FVG · sellers" }));
    if (draws.vi) (d.vi || []).forEach((g) => boxes.push({ ...g, fill: tokA("chart-violet", .14), edge: tokA("chart-violet", .55), text: tok("chart-violet"), label: g.dir === "up" ? "Volume imbalance · up" : "Volume imbalance · down" }));
    ovBoxes.set(boxes);
    const EVM = { buy: ["belowBar", "arrowUp", tok("rise-400"), "BUY"], sell: ["aboveBar", "arrowDown", tok("fall-400"), "SELL"], target1: ["aboveBar", "circle", tok("rise-400"), "T1 hit"], target2: ["aboveBar", "circle", tok("rise-400"), "T2 hit"], exit: ["aboveBar", "square", tok("zinc-400"), "EXIT"], stopped: ["belowBar", "square", tok("fall-400"), "STOP"] };
    const marks = draws.trade ? (d.markers || []).filter((m) => EVM[m.event]).map((m) => { const x = EVM[m.event]; return { time: m.t, position: x[0], shape: x[1], color: x[2], text: x[3] }; }).sort((a, b) => a.time - b.time) : [];
    ovSeries.setMarkers(marks);
    const t = d.trade;
    if (draws.trade && t && t.open) { line(t.entry, tokA("zinc-200", .8), `Entry (${t.side === "buy" ? "bought" : "sold"})`, 2); line(t.stop, tok("fall-400"), "Get out here", 0, 2); line(t.t1, tokA("rise-400", .9), "Target 1" + (t.t1_hit ? " (hit)" : ""), 1); line(t.t2, tokA("rise-400", .9), "Target 2", 1); }
  }
  function secCharts() {
    if (!chartSym) chartSym = activeList()[0] || "SPY";
    if (chartMode !== "day") { loadClean(chartSym, chartTf); pollTvSignals(); loadTvSetup(); }
    const names = [...new Set(["SPY", "QQQ", ...activeList()])].slice(0, 16);
    if (!names.includes(chartSym)) names.unshift(chartSym);
    const chips = names.map((t) => `<button type="button" class="chs-chip ${t === chartSym ? "on" : ""}" data-ch-sym="${esc(t)}">${esc(t)}</button>`).join("");
    const day = chartMode === "day", tf = day ? dayTf : chartTf;
    const tfs = (day ? DAY_TFS : CH_TFS).map(([k, l]) => `<button type="button" class="${k === tf ? "on" : ""}" data-ch-tf="${k}" aria-pressed="${k === tf}">${l}</button>`).join("");
    const modeSeg = `<div class="pz-seg chs-mode" role="group" aria-label="Chart"><button type="button" class="${chartMode === "tv" ? "on" : ""}" data-ch-mode="tv" title="TradingView's live chart">TradingView</button><button type="button" class="${chartMode === "ov" ? "on" : ""}" data-ch-mode="ov" title="OneView's chart, with levels, gaps and support/resistance drawn">OneView · draw</button><button type="button" class="${day ? "on" : ""}" data-ch-mode="day" aria-pressed="${day}">Price action</button></div>`;
    return `<section class="chs">
      <div class="chs-bar">${modeSeg}<div class="chs-chips">${chips}</div><form class="chs-find" data-ch-find><input name="t" placeholder="Ticker" maxlength="12" aria-label="Any ticker" autocomplete="off"><button type="submit">Go</button></form><div class="pz-seg chs-tf" role="group" aria-label="Timeframe">${tfs}</div></div>
      <div class="chs-grid">
        <div class="chs-chart" id="tvw" data-key="${esc(chartKey())}"><div class="cr-loading">${day ? "Loading intraday candles…" : chartMode === "ov" ? "Loading the OneView chart…" : "Loading the live TradingView chart…"}</div></div>
        <aside class="chs-panel" id="chs-panel" aria-live="polite">${chartsPanel()}</aside>
      </div>
    </section>`;
  }
  const agoTxt = (ms) => { if (!ms) return ""; const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  const tsMs = (x) => (x == null ? null : typeof x === "number" ? (x < 1e12 ? x * 1000 : x) : Date.parse(x));
  function chartsPanel() {
    if (chartMode === "day") return dayTraderPanel();
    const k = dataKey(); const bk = cleanCache[k]; const d = bk && bk.data && bk.data.status === "ok" ? bk.data : null;
    const tvName = chartSym.replace(/^\^/, "").replace("-USD", "USD");
    const tvT = tvSig && (tvSig.trades || []).find((t) => t.ticker === tvName && String(t.tf) === chartTf);
    const src = tvT ? "tv" : "ov";
    const t = tvT ? { side: tvT.side, entry: tvT.entry, stop: tvT.stop, t1: tvT.t1, t2: tvT.t2, t1_hit: tvT.t1_hit, open: tvT.open, result: tvT.result, score: tvT.score, opened: tsMs(tvT.opened_at), closed: tvT.open ? null : tsMs(tvT.updated_at), exit: tvT.exit }
      : d && d.trade ? { ...d.trade, opened: tsMs(d.trade.opened_at), closed: tsMs(d.trade.closed_at) } : null;
    const q = qp(chartSym, stockFor(chartSym) || idxOf(report, chartSym) || {}); const px = isNum(q.last) ? q.last : d ? d.price : null;
    const dir = t ? (t.side === "buy" ? 1 : -1) : 0;
    const pnl = t && isNum(t.entry) ? (((t.open ? px : (isNum(t.exit) ? t.exit : px)) - t.entry) / t.entry) * 100 * dir : null;
    const recent = t && !t.open && t.closed && Date.now() - t.closed < 4 * 3600000;
    const todo = t && t.open ? (t.t1_hit ? "HOLD · target 1 hit, stop moved to entry" : dir > 0 ? "HOLD the buy" : "HOLD the sell") : recent ? String(t.result || "Trade closed").toUpperCase() : "WAIT · no trade right now";
    const todoCls = t && t.open ? (dir > 0 ? "up" : "down") : recent && /Stopped/.test(t.result) ? "down" : "flat";
    const f = (x) => (isNum(x) ? fnum(x, x < 10 ? 3 : 2) : "n/a");
    const row = (kk, v, c) => `<div class="chp-r"><span>${kk}</span><b class="${c || ""}">${v}</b></div>`;
    const up = d ? d.bias >= 0 : true; const ck = d && d.checks ? d.checks[up ? "buy" : "sell"] : null;
    const bw = !d ? "Reading…" : d.bias >= 3 ? "Buyers in control" : d.bias >= 1 ? "Leaning up" : d.bias <= -3 ? "Sellers in control" : d.bias <= -1 ? "Leaning down" : "No clear side";
    const evs = (tvT ? (tvSig.events || []).filter((e) => e.ticker === tvName && String(e.tf) === chartTf).slice(0, 5).map((e) => ({ ev: e.signal, px: e.price, at: tsMs(e.at) }))
      : d ? (d.events || []).slice(-5).reverse().map((e) => ({ ev: e.event, px: e.price, at: tsMs(e.at) })) : []);
    const EVN = { buy: ["BUY", "up"], sell: ["SELL", "down"], target1: ["T1 hit", "up"], target2: ["T2 done", "up"], exit: ["EXIT", "flat"], stopped: ["STOP", "down"] };
    const admin = user && user.role === "admin";
    const setup = !admin ? "" : `<details class="chp-setup"${tvSig && tvSig.received ? "" : " open"}><summary>Connect TradingView alerts${tvSig && tvSig.received ? ` · ${tvSig.received} received` : ""}</summary>
      ${tvSetup && tvSetup.url ? `<ol>
        <li>On TradingView, open this name's chart with <b>OneView Clean</b> on it, on the timeframe you want.</li>
        <li>Click <b>Alert</b> (the clock icon). Condition: <b>OneView Clean</b> → <b>Any alert() function call</b>.</li>
        <li>Notifications tab: tick <b>Webhook URL</b> and paste the address below. Name it, then Create.</li>
        <li>Repeat per name and timeframe (your plan allows 100 alerts).</li></ol>
        <div class="chp-url"><input readonly value="${esc(tvSetup.url)}" aria-label="Webhook URL"><button type="button" data-copy-url>Copy</button></div>
        <p class="muted">The address holds a secret key: keep it to yourself. ${tvSetup.last ? `Last alert: ${esc(tvSetup.last.ticker)} ${esc(tvSetup.last.signal)} · ${agoTxt(tsMs(tvSetup.last.at))}.` : "No alert received yet."}</p>`
        : `<p class="muted">The permanent address is not set up yet, so the webhook URL is not ready.</p>`}</details>`;
    const drawBtns = chartMode !== "ov" ? "" : `<div class="chp-draw"><span>Draw on the chart (${CH_TF_NAME[chartTf]})</span><div>${DRAWS.map(([dk, dl, dt]) => `<button type="button" class="${draws[dk] ? "on" : ""}" data-draw="${dk}" aria-pressed="${!!draws[dk]}" title="${esc(dt)}"><i class="dw-${dk}"></i>${dl}</button>`).join("")}</div></div>`;
    return `<div class="chp-h"><b>${esc(chartSym)}</b><span>${CH_TF_NAME[chartTf]}</span><em class="chp-src ${src}">${src === "tv" ? "TradingView alert" : "OneView data"}</em></div>
      ${drawBtns}
      <div class="chp-todo ${todoCls}">${esc(todo)}</div>
      ${row("Trade", t ? `${dir > 0 ? "Bought" : "Sold"} at ${f(t.entry)} · ${agoTxt(t.opened)}` : "none yet")}
      ${row("Get out if price hits", t && t.open ? f(t.stop) + (t.t1_hit ? " (at entry: no loss)" : "") : "n/a", t && t.open ? "down" : "")}
      ${row("Targets", t ? `1st ${f(t.t1)}${t.t1_hit ? " (hit)" : ""} · 2nd ${f(t.t2)}${/Target 2/.test(t.result || "") ? " (hit)" : ""}` : "n/a", "up")}
      ${row(t && t.open ? "Profit / loss" : "Last trade", isNum(pnl) ? `${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}%${t.open ? " so far" : " · " + esc(t.result || "")}` : "n/a", isNum(pnl) ? (pnl >= 0 ? "up" : "down") : "")}
      <div class="chp-sep"></div>
      ${row("Market", d ? `${bw} · ${Math.max(d.score_buy, d.score_sell)} of 5 agree` : "Reading…", d ? (d.bias > 0 ? "up" : d.bias < 0 ? "down" : "") : "")}
      ${d && d.htf_up != null ? row("Bigger trend", d.htf_up ? "▲ up" : "▼ down", d.htf_up ? "up" : "down") : ""}
      ${ck ? `<div class="chp-checks"><span>Checks ${up ? "for a buy" : "for a sell"}</span>${Object.entries(ck).map(([n, ok]) => `<i class="${ok ? "ok" : "no"}">${ok ? ICO.check : ICO.x} ${esc(n)}</i>`).join("")}</div>` : ""}
      ${d && d.ceiling ? row("Ceiling above", `${f(d.ceiling.price)} · ${esc(d.ceiling.name)}`, "down") : ""}
      ${d && d.floor ? row("Floor below", `${f(d.floor.price)} · ${esc(d.floor.name)}`, "up") : ""}
      ${d && isNum(d.location_pct) ? row("Price is", `${d.location_pct > 70 ? "expensive" : d.location_pct < 30 ? "cheap" : "in the middle"} (${Math.round(d.location_pct)}% of the range)`) : ""}
      ${evs.length ? `<div class="chp-sep"></div><div class="chp-ev"><span>Recent signals</span>${evs.map((e) => `<div><b class="${(EVN[e.ev] || ["", ""])[1]}">${(EVN[e.ev] || [e.ev])[0]}</b><em>${f(e.px)}</em><i>${agoTxt(e.at)}</i></div>`).join("")}</div>` : ""}
      ${!d && bk && bk.data && bk.data.status === "no_data" ? `<p class="muted">OneView has no ${CH_TF_NAME[chartTf]} data for ${esc(chartSym)}.</p>` : !d && bk && bk.data && bk.data.status !== "ok" ? `<p class="muted">Could not read the signals just now; trying again shortly.</p>` : ""}
      ${setup}
      <p class="chp-note">${chartMode === "ov" ? "OneView chart: Yahoo prices, up to 15 minutes delayed on some names. Drawings are for the timeframe you picked." : "Chart: TradingView, live. Use the name and timeframe buttons above so the chart and the signals move together."} Signals: OneView Clean. Information, not advice.</p>`;
  }
  async function openDayTraderZone(button) {
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = "Opening…";
    try {
      const origin = new URL(API || location.origin).origin;
      if (origin === location.origin) { location.assign("/day-trader-zone"); return; }
      const res = await api("/api/quant-desk/session", { method: "POST", cache: "no-store" });
      if (!res.ok) throw new Error("Could not open Day Trader Zone. Sign in again as the owner.");
      const { ticket } = await res.json();
      if (!/^[A-Za-z0-9_-]{32}$/.test(ticket || "")) throw new Error("Could not open Day Trader Zone. Try again.");
      const form = document.createElement("form");
      form.method = "POST";
      form.action = origin + "/quant-desk/open";
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = "ticket";
      input.value = ticket;
      form.appendChild(input);
      document.body.appendChild(form);
      form.submit();
    } catch (err) {
      button.disabled = false;
      button.textContent = "Day Trader Zone";
      notice(err.message || "Could not open Day Trader Zone. Try again.");
    }
  }
  document.addEventListener("click", (e) => {
    const desk = e.target.closest("[data-day-zone]"); if (desk) { openDayTraderZone(desk); return; }
    const s = e.target.closest("[data-ch-sym]"); if (s) { chartSym = s.getAttribute("data-ch-sym"); renderAll(); return; }
    const tf = e.target.closest("[data-ch-tf]"); if (tf) { if (chartMode === "day") dayTf = tf.getAttribute("data-ch-tf"); else chartTf = tf.getAttribute("data-ch-tf"); renderAll(); return; }
    const md = e.target.closest("[data-ch-mode]"); if (md) { chartMode = md.getAttribute("data-ch-mode"); saveDraws(); renderAll(); return; }
    const dw = e.target.closest("[data-draw]"); if (dw && chartMode === "ov") { const dk = dw.getAttribute("data-draw");   // drawings belong to the OneView chart only
      draws[dk] = !draws[dk]; saveDraws(); applyDraws(); refreshChartsPanel(); return; }
    const cp = e.target.closest("[data-copy-url]"); if (cp) { const inp = cp.parentElement.querySelector("input"); try { navigator.clipboard.writeText(inp.value); cp.textContent = "Copied"; } catch (er) { inp.select(); } }
  });
  document.addEventListener("submit", (e) => { const fm = e.target.closest("[data-ch-find]"); if (!fm) return; e.preventDefault(); const v = (fm.querySelector("input").value || "").trim().toUpperCase().replace(/[^A-Z0-9.^=-]/g, ""); if (v) { chartSym = v; renderAll(); } });

  // ======================= LIVE: the session as it happens (09:00 to 16:00 ET) =======================
  const LIVE_EVERY_MS = 15 * 60 * 1000, CLOSED_RELOAD_MS = 4 * 3600 * 1000, IDLE_LOGOUT_MS = 3 * 3600 * 1000;
  const FEED_VIEWS = ["home", "live", "liveview"];
  const onFeedView = () => FEED_VIEWS.includes(currentView);
  function etParts() {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false, weekday: "short", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { h: +p.hour % 24, m: +p.minute, wd: p.weekday };
  }
  function inLiveWindow() { const t = etParts(); if (t.wd === "Sat" || t.wd === "Sun") return false; const mins = t.h * 60 + t.m; return mins >= 540 && mins < 960; }
  let nextLiveAt = 0; const pageLoadedAt = Date.now();
  async function liveTick() {
    const el = document.querySelector("[data-live-next]");
    if (inLiveWindow()) {
      if (!nextLiveAt) nextLiveAt = Date.now() + LIVE_EVERY_MS;
      const left = nextLiveAt - Date.now();
      if (el) el.textContent = `next update in ${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}`;
      if (left <= 0) {
        nextLiveAt = Date.now() + LIVE_EVERY_MS;
        if (!STATIC_MODE) { try { await Promise.all([poll(), pollDirection(), pollLiveScan && pollLiveScan(), pollCrowd(), pollNews && pollNews()]); } catch (e) {} }
        if (["live", "liveview"].includes(currentView) && report) renderAll();
      }
    } else {
      nextLiveAt = 0;
      if (el) el.textContent = "the session runs 09:00 to 16:00 ET";
      // outside the session the page reloads itself every 4 hours, unless someone is in the middle of using it
      if (Date.now() - pageLoadedAt > CLOSED_RELOAD_MS && Date.now() - lastInteraction > 120000 && !document.querySelector("input:focus")) location.reload();
    }
  }
  // idle sign-out: three hours with no click, key, scroll or touch in any OneView tab
  const ACT_KEY = "mu-last-active"; let actWrite = 0;
  const markActive = () => { const n = Date.now(); if (n - actWrite < 15000) return; actWrite = n; try { localStorage.setItem(ACT_KEY, String(n)); } catch (e) {} };
  ["pointerdown", "keydown", "wheel", "touchstart", "scroll"].forEach((ev) => addEventListener(ev, markActive, { passive: true, capture: true }));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) idleCheck(); });
  function lastActive() { let v = 0; try { v = +localStorage.getItem(ACT_KEY) || 0; } catch (e) {} return v || lastInteraction; }   // the stored time wins: a reopened tab must not count as fresh activity
  let idleSignedOut = false;
  async function idleCheck() {
    if (!user || idleSignedOut) return;
    if (user.role === "admin" && ownerDevice()) return;      // the owner approved this device: it stays signed in until sign-out there, or 30 days away
    if (Date.now() - lastActive() > IDLE_LOGOUT_MS) { idleSignedOut = true; await signOut(); signedOutNote = "idle"; renderGate(); idleSignedOut = false; }
  }
  function liveStatus(r) {
    const ms = marketStateNow(); const win = inLiveWindow();
    return ms === "open" ? ["LIVE", "on", "Regular session, 09:30 to 16:00 ET"] : win ? ["PRE-MARKET", "pre", "The regular session opens at 09:30 ET"] : ["CLOSED", "off", "Showing the last session. Live resumes at 09:00 ET on the next market day"];
  }
  function liveHead(r, title, sub) {
    const [w, c, d] = liveStatus(r);
    return `<div class="lv-head"><span class="lv-chip ${c}"><i></i>${w}</span><span class="lv-sub">${esc(d)} · <b data-live-next></b></span>
      <h2>${title}</h2><p>${sub}</p>
      <nav class="lv-tabs"><button type="button" class="${currentView === "live" ? "on" : ""}" data-lv="live">${ICONS.live}Intraday</button><button type="button" class="${currentView === "liveview" ? "on" : ""}" data-lv="liveview">${ICONS.liveview}Intraday view</button></nav></div>`;
  }
  // ---- Intraday v3: the read leads, the session is drawn from the reads themselves (each one stores SPY and QQQ at its
  // minute), then where the market is, what the read looked at, and the small caps moving now. Same parts as the Overview.
  let lvSym = "SPY", lvDay = null, lvDayAsked = "";
  const etMin = (ts) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false, hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ts * 1000)).map((x) => [x.type, x.value])); return (+p.hour % 24) * 60 + +p.minute; };
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const lvWord = (e) => (DIR[e] ? DIR[e][0].split(" ")[0] : "No read");
  // Today's reads, or the last session's when today has none yet (one request, kept).
  function lvReads() {
    const d = direction; const today = (d && d.today) || []; if (today.length) return { reads: today, day: "today" };
    const day = d && d.latest && d.latest.date; if (!day) return { reads: [], day: "" };
    if (lvDay && lvDay.day === day) return { reads: lvDay.reads || [], day };
    if (!STATIC_MODE && lvDayAsked !== day) { lvDayAsked = day;
      api(`/api/direction/day?day=${encodeURIComponent(day)}`, { cache: "no-store" }).then((res) => (res.ok ? res.json() : null)).then((j) => { if (!j) return; lvDay = { day, reads: j.reads || [] }; lvSwap(); }).catch(() => { /* server restarting */ }); }
    return { reads: [], day, loading: !STATIC_MODE };
  }
  function lvSwap() { if (currentView !== "live" || !report) return; const lv = $("#app .lv"); if (!lv) return; ovcHide(); const tmp = document.createElement("div"); tmp.innerHTML = secLive(report, true); lv.replaceWith(tmp.firstElementChild); wireStocks(); }
  function lvChart(got, f) {
    const key = lvSym === "QQQ" ? "qqq" : "spy", fx = (f && f[key]) || {}, hr = fx.hourly || {};
    const pts = got.reads.filter((x) => isNum(x[key]) && isNum(x.ts)).map((x) => { const m = etMin(x.ts);
      return { x: clamp01((m - 570) / 390), c: x[key], lab: `${hhmm(m)} ET`, note: `Read: ${lvWord(x.expected).toLowerCase()}${x.hit == null ? "" : x.hit ? ", right" : ", wrong"}`, e: x.expected, hit: x.hit }; });
    if (pts.length < 2) { ovcData = null; return `<div class="ovc" data-ovc><p class="ov-empty">${got.loading ? "Loading the last session." : marketStateNow() === "open" ? "The session line starts with the second read, about 15 minutes after the open." : "The session line appears once the market opens: one point every 15 minutes from 09:30 ET."}</p></div>`; }
    const lines = [["v", fx.vwap, "Day's average price", "The average price paid in the session, weighted by volume"], ["r", hr.nearest_resistance, "1-hour ceiling", "The nearest price above where sellers stepped in on the 1-hour chart"], ["s", hr.nearest_support, "1-hour floor", "The nearest price below where buyers stepped in on the 1-hour chart"]];
    const marks = pts.map((p) => `<i class="${p.e === "higher" ? "up" : p.e === "lower" ? "down" : "flat"} ${p.hit === 1 ? "hit" : p.hit === 0 ? "miss" : ""}" style="left:${(p.x * 100).toFixed(2)}%">${p.e === "higher" ? ICON_UP : p.e === "lower" ? ICON_DOWN : ICON_FLAT}</i>`).join("");
    const hits = pts.filter((p) => p.hit === 1).length, scored = pts.filter((p) => p.hit != null).length;
    const strip = `<div class="lvm" role="img" aria-label="${pts.length} reads in the session${scored ? `, ${hits} of ${scored} scored reads right` : ""}">${marks}</div>`;
    const xl = [[0, "09:30"], ...[10, 11, 12, 13, 14, 15].map((h) => [(h * 60 - 570) / 390, `${h}:00`])];
    const first = pts[0].c, last = pts[pts.length - 1].c, chg = (last / first - 1) * 100;
    const aria = `${lvSym} through the session, one point every 15 minutes: from ${fnum(first)} at ${pts[0].lab} to ${fnum(last)} at ${pts[pts.length - 1].lab}, ${chg >= 0 ? "up" : "down"} ${fnum(Math.abs(chg), 2)} percent. Use the left and right arrow keys to read each point.`;
    return ovcRender({ pts, lines, first, rel: `since ${pts[0].lab.replace(" ET", "")}`, xl, strip, keyFirst: `${lvSym} at each read`, aria });
  }
  function lvHero(r) {
    const d = direction, L = d && d.latest, f = (L && L.facts) || {}; const m = L ? DIR[L.expected] || ["No read", "flat"] : null;
    const got = lvReads(); const key = lvSym === "QQQ" ? "qqq" : "spy", fx = f[key] || {};
    const hits = got.reads.filter((x) => x.hit === 1).length, scored = got.reads.filter((x) => x.hit != null).length;
    const seg = [["SPY", "S&amp;P 500"], ["QQQ", "Nasdaq 100"]].map(([s, l]) => `<button type="button" class="${s === lvSym ? "on" : ""}" data-lv-sym="${s}" aria-pressed="${s === lvSym}">${l}</button>`).join("");
    const live = marketStateNow() === "open" && got.day === "today";
    const when = L ? `${live ? "" : "Last read: "}${esc((L.at || "").slice(11, 16))} ET${!live && L.date ? ", " + ovDate(L.date) : ""}` : "";
    const st = (f.sentiment || {}).stocktwits_spy;
    const why = L ? [L.driver && DIR_DRIVER[L.driver] ? `Why: ${esc(DIR_DRIVER[L.driver])}.` : "", st && st.label ? `The crowd on SPY: ${esc(String(st.label).toLowerCase().replace(/_/g, " "))}.` : ""].filter(Boolean).join(" ")
      : marketStateNow() === "open" ? "The first read of the session arrives within 15 minutes." : "Reads run every 15 minutes from 09:30 to 16:00 ET.";
    const cell = (l, v, c) => `<div class="ovs"><span>${l}</span><b class="num ${c || ""}">${v}</b></div>`;
    const stats = [isNum(fx.chg_from_open_pct) ? cell("From the open", fpct(fx.chg_from_open_pct, 2), cls(fx.chg_from_open_pct)) : "", isNum(fx.chg_day_pct) ? cell("On the day", fpct(fx.chg_day_pct, 2), cls(fx.chg_day_pct)) : "",
      isNum(fx.vwap) ? cell("Day's average price", fnum(fx.vwap)) : "", scored ? cell(`Reads right ${got.day === "today" ? "today" : "that day"}`, `${hits} of ${scored}`) : ""].join("");
    return `<article class="ovx ov-hero lv-hero" data-lv-hero>
      <div class="ovh-top"><span class="ovx-q">Which way into the close?</span><div class="pz-seg" role="group" aria-label="Index on the chart">${seg}</div></div>
      <div class="ovh-read"><b class="lvh-word ${m ? m[1] : "flat"}">${L ? lvWord(L.expected) : "No read yet"}</b>${L ? convTag(L.confidence) : ""}${when ? `<span class="ovh-dir flat">${when}</span>` : ""}</div>
      <p class="ovh-say">${why}</p>
      ${lvChart(got, f)}
      ${stats ? `<div class="ovs-row">${stats}</div>` : ""}
      <p class="ovx-foot">A new read arrives every 15 minutes while the market is open and the page updates itself. Each arrow under the chart is one read; a faded arrow turned out wrong. A read is a lean, not a forecast.</p>
    </article>`;
  }
  function lvIdx(sym, f, x) {
    const pos = isNum(f.range_pos) ? Math.round(f.range_pos * 100) : null, hr = f.hourly || {};
    return `<div class="lvi"><div class="lvi-h"><span><b>${sym}</b>${sym === "SPY" ? "S&amp;P 500" : "Nasdaq 100"}</span>${f.above_vwap == null ? "" : `<em class="${f.above_vwap ? "up" : "down"}">${f.above_vwap ? "above" : "below"} the day's average price</em>`}</div>
      ${priceHtml(sym, x || {})}
      ${pos != null ? `<div class="ovs-rng" title="${pos}% of the way from the day's low to its high"><div class="ovs-bar"><i style="left:${pos}%"></i></div><div class="ovs-ends"><span>day's low</span><span>day's high</span></div></div>` : ""}
      <ul class="lvi-list">
        ${isNum(hr.rsi_1h) ? `<li><span>1-hour momentum</span><b>RSI <span class="num">${fnum(hr.rsi_1h, 0)}</span>, ${rsiWord(hr.rsi_1h)}</b></li>` : ""}
        ${isNum(hr.nearest_support) && isNum(hr.nearest_resistance) ? `<li><span>1-hour floor and ceiling</span><b class="num">${fnum(hr.nearest_support)} to ${fnum(hr.nearest_resistance)}</b></li>` : ""}
      </ul></div>`;
  }
  function lvMarket(r, f) {
    return `<article class="ovx lv-mk3"><div class="ovx-h"><h3>Where the market is</h3><span class="ovx-hint">15-minute delayed quotes</span></div>${lvIdx("SPY", f.spy || {}, idxOf(r, "SPY"))}${lvIdx("QQQ", f.qqq || {}, idxOf(r, "QQQ"))}</article>`;
  }
  function lvInputs(f) {
    const s = f.sentiment || {}; const low = (v) => String(v).toLowerCase().replace(/_/g, " "); const tone = (v) => (/bull/i.test(v) ? "up" : /bear/i.test(v) ? "down" : "");
    const rows = [
      isNum(f.breadth_pct_above_20d) ? ["Stocks above their 20-day average", `${fnum(f.breadth_pct_above_20d, 0)}%`, f.breadth_pct_above_20d >= 55 ? "up" : f.breadth_pct_above_20d <= 45 ? "down" : ""] : null,
      s.stocktwits_spy && s.stocktwits_spy.label ? ["StockTwits mood on SPY", low(s.stocktwits_spy.label), tone(s.stocktwits_spy.label)] : null,
      s.reddit_spy ? ["Reddit mood on SPY", low(s.reddit_spy), tone(s.reddit_spy)] : null,
      s.reddit_qqq ? ["Reddit mood on QQQ", low(s.reddit_qqq), tone(s.reddit_qqq)] : null,
      s.trump_lean_recent ? [`The President's posts${isNum(s.trump_posts_6h) ? `, ${s.trump_posts_6h} in 6 hours` : ""}`, low(s.trump_lean_recent), tone(s.trump_lean_recent)] : null,
      isNum(f.minutes_to_close) ? ["Time left when it was made", `${f.minutes_to_close} min`, ""] : null,
    ].filter(Boolean);
    if (!rows.length) return "";
    return `<article class="ovx lv-in"><div class="ovx-h"><h3>What the read looked at</h3></div><ul class="lvi-list">${rows.map(([l, v, c]) => `<li><span>${l}</span><b class="${c}">${esc(v)}</b></li>`).join("")}</ul>
      <p class="ovx-foot">Price against the day's average and the 1-hour trend come first; the crowd only tips a close call.</p></article>`;
  }
  function secLive(r, quiet) {
    const f = (direction && direction.latest && direction.latest.facts) || {}; const [w, c, d] = liveStatus(r);
    return `<section class="lv ov2 ov3 lv3${quiet ? " no-anim" : ""}">
      <div class="ov-head"><div><span class="ov-hi">${esc(d)} · <b data-live-next></b></span><h2>The session, as it happens</h2></div>
        <div class="ov-meta"><span class="lv-chip ${c}"><i></i>${w}</span><nav class="lv-tabs" aria-label="Live pages"><button type="button" class="on" data-lv="live" aria-current="page">${ICONS.live}Intraday</button><button type="button" data-lv="liveview">${ICONS.liveview}Intraday view</button></nav></div></div>
      <div class="ov-deck">${lvHero(r)}<div class="ov-rail lv-rail">${lvMarket(r, f)}${lvInputs(f)}</div></div>
      <article class="pz lv-run"><div class="pz-h"><span class="pz-eye">Moving right now</span><span class="pz-hint">small caps far above normal volume</span></div>${secRunners(r)}</article>
      <div class="deep-h lv-next"><span>Want the full picture?</span><i>briefings, big money, the President's posts, the crowd and the betting markets</i><button type="button" class="btn" data-lv="liveview">Open Intraday view</button></div>
    </section>`;
  }
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-lv-sym]"); if (!b || !report) return; lvSym = b.getAttribute("data-lv-sym"); ovcHide(); ovSwap("[data-lv-hero]", lvHero(report)); const again = $(`[data-lv-sym="${lvSym}"]`); if (again) again.focus({ preventScroll: true }); });
  function secLiveViewHead(r) { return `<section class="pulse lv">${liveHead(r, "Intraday view", "The briefings, where the big money is moving, the President's market-relevant posts, what the crowd is saying, the top traders, the betting markets and today's runners, in one place.")}</section>`; }
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-lv]"); if (!b) return; switchView(b.getAttribute("data-lv")); });

  // ======================= US MARKET THEMES: ten themes, each split into its sectors =======================
  const TI = {
    ai: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>',
    power: '<svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
    cloud: '<svg viewBox="0 0 24 24"><path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8z"/></svg>',
    bank: '<svg viewBox="0 0 24 24"><path d="M3 10 12 4l9 6"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/></svg>',
    cart: '<svg viewBox="0 0 24 24"><circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/><path d="M3 4h2l2.4 11h11l2-8H6.2"/></svg>',
    health: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-4.4-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.6-9 9-9 9z"/><path d="M9 12h2l1-2 1.5 4 1-2H17"/></svg>',
    oil: '<svg viewBox="0 0 24 24"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/></svg>',
    factory: '<svg viewBox="0 0 24 24"><path d="M3 20V10l5 3V10l5 3V6l8 4v10z"/><path d="M3 20h18"/></svg>',
    rocket: '<svg viewBox="0 0 24 24"><path d="M5 19c1-3 2.5-4.5 4-5l1 1c-.5 1.5-2 3-5 4z"/><path d="M14.5 4.5C18 3 21 3 21 3s0 3-1.5 6.5L13 16l-5-5z"/><circle cx="15.5" cy="8.5" r="1.4"/></svg>',
    car: '<svg viewBox="0 0 24 24"><path d="M5 16h14l-1.5-5.5A2 2 0 0 0 15.6 9H8.4a2 2 0 0 0-1.9 1.5z"/><path d="M4 16v3h3v-3M17 16v3h3v-3"/><circle cx="8" cy="16" r="1"/><circle cx="16" cy="16" r="1"/></svg>',
  };
  const US_THEMES = [
    { key: "ai", name: "AI & semiconductors", icon: TI.ai, drives: "The chips behind artificial intelligence. Moves with AI spending, chip supply and export rules.",
      groups: [["Compute chips", ["NVDA", "AMD", "AVGO", "ARM", "TSM", "MRVL", "ALAB", "CRDO", "INTC"]], ["Memory & storage", ["MU", "SNDK", "WDC", "STX"]], ["Networking & optics", ["ANET", "CIEN", "COHR", "LITE", "AAOI", "FN"]], ["Chip equipment", ["ASML", "AMAT", "LRCX", "KLAC", "TER"]], ["Other chips", ["QCOM", "TXN", "ON", "MPWR"]]] },
    { key: "power", name: "Power & AI infrastructure", icon: TI.power, drives: "Data centres need servers, cooling and a lot of electricity. Moves with data-centre building and power prices.",
      groups: [["Servers & cooling", ["SMCI", "DELL", "HPE", "VRT", "MOD", "NVT"]], ["Power & grid", ["GEV", "ETN", "PWR", "VST", "CEG", "NRG", "TLN"]], ["Nuclear & new power", ["OKLO", "SMR", "BE"]], ["Data-centre property", ["EQIX", "DLR", "IRM"]]] },
    { key: "cloud", name: "Cloud & software", icon: TI.cloud, drives: "The platforms that rent AI and the software built on it. Moves with cloud growth and interest rates.",
      groups: [["Hyperscalers", ["MSFT", "GOOGL", "AMZN", "META", "ORCL"]], ["AI clouds", ["CRWV", "NBIS"]], ["Software", ["CRM", "NOW", "ADBE", "INTU", "SNOW", "DDOG", "PLTR", "APP", "SHOP"]], ["Cybersecurity", ["CRWD", "PANW", "ZS", "NET"]]] },
    { key: "fin", name: "Banks, rates & fintech", icon: TI.bank, drives: "Lenders, brokers and payments. Moves with interest rates, loan growth and trading activity.",
      groups: [["Big banks", ["JPM", "BAC", "WFC", "C"]], ["Brokers & asset managers", ["GS", "MS", "SCHW", "BLK", "HOOD"]], ["Payments", ["V", "MA", "AXP", "PYPL"]], ["Fintech lenders", ["SOFI", "AFRM", "UPST"]]] },
    { key: "cons", name: "The US consumer", icon: TI.cart, drives: "What Americans buy. Moves with jobs, wages, inflation and confidence.",
      groups: [["Big-box retail", ["WMT", "COST", "TGT", "DG", "DLTR"]], ["Brands & restaurants", ["MCD", "SBUX", "CMG", "NKE", "LULU", "CELH", "ELF"]], ["Household staples", ["KO", "PEP", "PG"]], ["Home & housing", ["HD", "LOW", "OPEN", "CVNA"]], ["Streaming & media", ["NFLX", "DIS", "SPOT", "WBD", "RBLX"]]] },
    { key: "health", name: "Health care & weight-loss drugs", icon: TI.health, drives: "Drug makers, biotech and insurers. Moves with drug approvals, weight-loss drug demand and US policy.",
      groups: [["Weight-loss leaders", ["LLY", "NVO"]], ["Big pharma", ["JNJ", "PFE", "MRK", "ABBV"]], ["Biotech", ["AMGN", "GILD", "REGN", "VRTX", "MRNA"]], ["Care & devices", ["UNH", "ISRG", "HIMS"]]] },
    { key: "energy", name: "Energy & materials", icon: TI.oil, drives: "Oil, gas and metals. Moves with commodity prices, the dollar and global growth.",
      groups: [["Oil & gas", ["XOM", "CVX", "OXY", "SLB"]], ["Metals & mining", ["FCX", "NEM", "NUE"]]] },
    { key: "ind", name: "Industrials & defense", icon: TI.factory, drives: "Planes, machines, freight and weapons. Moves with factory activity, government spending and tariffs.",
      groups: [["Aerospace & defense", ["LMT", "RTX", "BA", "GE"]], ["Machinery", ["CAT", "DE", "HON"]], ["Transport", ["UPS", "FDX", "UBER"]]] },
    { key: "frontier", name: "Crypto & frontier tech", icon: TI.rocket, drives: "The high-risk corner: crypto, quantum computing and space. Moves with risk appetite and Bitcoin.",
      groups: [["Crypto", ["COIN", "MSTR", "IBIT", "MARA"]], ["Quantum computing", ["IONQ", "RGTI", "QUBT"]], ["Space", ["RKLB", "ASTS", "LUNR"]], ["Flying taxis & AI apps", ["ACHR", "JOBY", "SOUN", "BBAI"]]] },
    { key: "ev", name: "EVs & autos", icon: TI.car, drives: "Carmakers old and new. Moves with rates, subsidies, tariffs and Tesla.",
      groups: [["Tesla", ["TSLA"]], ["EV makers", ["RIVN", "LCID", "NIO"]], ["Detroit", ["GM", "F"]]] },
  ];
  let themePeriod = "1m";
  const TP_FIELD = { "1w": "ret_5d", "1m": "ret_1m", "3m": "ret_3m" }, TP_WORD = { "1w": "1 week", "1m": "1 month", "3m": "3 months" };
  function themeRec(r, t) {
    const s = stockFor(t), l = (r.lite || {})[t]; const o = s || l; if (!o) return null; const tech = o.technicals || {};
    return { t, name: (s && s.name) || (l && l.name) || t, chg: qp(t, o).chg, ret_5d: tech.ret_5d, ret_1m: tech.ret_1m, ret_3m: tech.ret_3m, up: tech.above_sma50 === true, trend: tech.trend };
  }
  const avgOf = (xs, f) => { const v = xs.map((x) => x[f]).filter(isNum); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  function themeStats(r) {
    const spy = (idxOf(r, "SPY") || {}).technicals || {};
    return US_THEMES.map((th) => {
      const groups = th.groups.map(([name, ts]) => { const recs = ts.map((t) => themeRec(r, t)).filter(Boolean); return { name, recs, ret: avgOf(recs, TP_FIELD[themePeriod]), r5: avgOf(recs, "ret_5d"), r1m: avgOf(recs, "ret_1m"), up: recs.filter((x) => x.up).length }; }).filter((g) => g.recs.length);
      const all = groups.flatMap((g) => g.recs);
      const r1m = avgOf(all, "ret_1m"), r5 = avgOf(all, "ret_5d");
      const rel1m = isNum(r1m) && isNum(spy.ret_1m) ? r1m - spy.ret_1m : null, rel5 = isNum(r5) && isNum(spy.ret_5d) ? r5 - spy.ret_5d : null;
      const state = !isNum(rel1m) || !isNum(rel5) ? ["No read", "flat"] : rel1m >= 0 ? (rel5 >= 0 ? ["Leading", "lead"] : ["Weakening", "weak"]) : (rel5 >= 0 ? ["Improving", "imp"] : ["Lagging", "lag"]);
      const ret = avgOf(all, TP_FIELD[themePeriod]); const spyRet = spy[TP_FIELD[themePeriod]];
      const sorted = all.filter((x) => isNum(x[TP_FIELD[themePeriod]])).sort((a, b) => b[TP_FIELD[themePeriod]] - a[TP_FIELD[themePeriod]]);
      return { ...th, groups, all, ret, vs: isNum(ret) && isNum(spyRet) ? ret - spyRet : null, state, up: all.filter((x) => x.up).length, leaders: sorted.slice(0, 3), laggards: sorted.slice(-2).reverse() };
    }).filter((x) => x.all.length);
  }
  const STATE_HELP = { lead: "beating the S&P over a month and still pulling ahead this week", imp: "behind the S&P over a month but gaining this week", weak: "ahead of the S&P over a month but slipping this week", lag: "behind the S&P and still falling behind", flat: "" };
  function secUsThemes(r) {
    const T = themeStats(r); if (!T.length) return "";
    const spy = ((idxOf(r, "SPY") || {}).technicals || {})[TP_FIELD[themePeriod]];
    const ranked = T.slice().sort((a, b) => (b.ret ?? -1e9) - (a.ret ?? -1e9));
    const mx = Math.max(1, ...ranked.map((x) => Math.abs(x.ret || 0)), Math.abs(spy || 0));
    const seg = Object.keys(TP_WORD).map((k) => `<button type="button" class="${k === themePeriod ? "on" : ""}" data-theme-period="${k}">${k.toUpperCase()}</button>`).join("");
    const board = ranked.map((x) => `<li data-jump='[data-tm="${x.key}"]' role="button" tabindex="0"><span class="tb-ic">${x.icon}</span><span class="tb-n">${esc(x.name)}</span><span class="ps-bar"><i class="${cls(x.ret)}" style="${(x.ret || 0) >= 0 ? "left:50%" : "right:50%"};width:${((Math.abs(x.ret || 0) / mx) * 50).toFixed(1)}%"></i>${isNum(spy) ? `<b class="tb-spy" style="left:${(50 + (spy / mx) * 50).toFixed(1)}%" title="S&P 500 ${fpct(spy, 1)}"></b>` : ""}</span><span class="ps-v ${cls(x.ret)}">${fpct(x.ret, 1)}</span><span class="tm-state s-${x.state[1]}">${x.state[0]}</span></li>`).join("");
    const lead = ranked.filter((x) => x.state[1] === "lead").map((x) => x.name), lag = ranked.filter((x) => x.state[1] === "lag").map((x) => x.name);
    const cards = T.map((x) => {
      const gm = Math.max(1, ...x.groups.map((g) => Math.abs(g.ret || 0)));
      const rows = x.groups.map((g) => `<li><span class="tg-n">${esc(g.name)}</span><span class="ps-bar"><i class="${cls(g.ret)}" style="${(g.ret || 0) >= 0 ? "left:50%" : "right:50%"};width:${((Math.abs(g.ret || 0) / gm) * 50).toFixed(1)}%"></i></span><span class="ps-v ${cls(g.ret)}">${fpct(g.ret, 1)}</span><span class="tg-dots" title="${g.up} of ${g.recs.length} above their 50-day average">${g.recs.map((s) => `<i class="${s.up ? "on" : ""}"></i>`).join("")}</span></li>`).join("");
      const chip = (s) => `<span class="tm-chip ${cls(s[TP_FIELD[themePeriod]])}" data-ticker-page="${esc(s.t)}" title="${esc(s.name)}">${tlogo(s.t, "sm")}${esc(s.t)}<i>${fpct(s[TP_FIELD[themePeriod]], 1)}</i></span>`;
      const pctUp = x.all.length ? Math.round((x.up / x.all.length) * 100) : 0;
      return `<article class="tm-card s-${x.state[1]}" data-tm="${x.key}">
        <div class="tm-top"><span class="tm-ic">${x.icon}</span><div class="tm-tt"><h3>${esc(x.name)}</h3><p>${esc(x.drives)}</p></div><span class="tm-state s-${x.state[1]}" title="${esc(STATE_HELP[x.state[1]])}">${x.state[0]}</span></div>
        <div class="tm-kpis"><div><b class="${cls(x.ret)}">${fpct(x.ret, 1)}</b><span>average, ${TP_WORD[themePeriod]}</span></div><div><b class="${cls(x.vs)}">${fpct(x.vs, 1)}</b><span>vs the S&amp;P 500</span></div><div class="tm-ring" style="--p:${pctUp}"><em>${x.up}/${x.all.length}</em><span>in an uptrend</span></div></div>
        <ul class="tm-groups">${rows}</ul>
        <div class="tm-movers"><div><span class="cr-lbl">Leading</span>${x.leaders.map(chip).join("")}</div><div><span class="cr-lbl">Lagging</span>${x.laggards.map(chip).join("")}</div></div>
      </article>`; }).join("");
    return `<section class="pulse tms">
      <div class="pulse-head"><span class="pz-live"><i></i>US market themes · updated ${esc(r.generated_at.slice(11, 16))} ET</span>
        <h2>Where the market's story is</h2><p>${lead.length ? `<b class="up">Leading:</b> ${esc(lead.join(", "))}. ` : ""}${lag.length ? `<b class="down">Lagging:</b> ${esc(lag.join(", "))}.` : ""} Each theme is split into the sectors that make it up. Numbers are equal-weight averages of the stocks listed.</p></div>
      <article class="pz tm-board"><div class="pz-h"><span class="pz-eye">The scoreboard</span><div class="pz-seg">${seg}</div></div>
        <ul class="tb-list">${board}</ul>
        <div class="tm-key">${[["lead", "Leading"], ["imp", "Improving"], ["weak", "Weakening"], ["lag", "Lagging"]].map(([k, l]) => `<span class="tm-state s-${k}">${l}</span><i>${STATE_HELP[k]}</i>`).join("")}<span class="tb-spyk"><b></b>S&amp;P 500 over the same period</span></div></article>
      <div class="tm-grid">${cards}</div>
      <details class="ctx-more"><summary>Deep dive: the AI data-centre build-out, part by part, with the model's read</summary>${secTheme(r)}</details>
      <div class="pz-foot">Themes and the stocks in them are OneView's grouping. "Uptrend" means above the 50-day average. Information, not advice.</div>
    </section>`;
  }
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-theme-period]"); if (!b || !report) return; themePeriod = b.getAttribute("data-theme-period"); const el = $("#app .tms"); if (!el) return; const y = ($("#app .view") || {}).scrollTop; const tmp = document.createElement("div"); tmp.innerHTML = secUsThemes(report); el.replaceWith(tmp.firstElementChild); const v = $("#app .view"); if (v && y != null) v.scrollTop = y; wireStocks(); });

  // ======================= COMPANY MAP: type a name, see how the money and the dependencies connect =======================
  let mapSym = null, mapData = null, mapBusy = false, mapErr = null, mapSim = null;
  try { mapSym = sessionStorage.getItem("mu-map") || null; } catch (e) {}
  const MAP_COL = { center: tok("ember-500"), customer: tok("rise-400"), supplier: tok("ember-300"), partner: tok("chart-blue"), rival: tok("fall-400"), risk: tok("caution-400"), owner: tok("zinc-450"), peer: tok("slate-400"), second: tok("chart-copper") };
  const MAP_WORD = { customer: "buys from it", supplier: "supplies it", partner: "partner", rival: "rival", risk: "risk", owner: "owns shares", peer: "same industry", second: "supplier's supplier" };
  const bn = (v) => (!isNum(v) ? "n/a" : Math.abs(v) >= 1e12 ? "$" + (v / 1e12).toFixed(2) + "T" : Math.abs(v) >= 1e9 ? "$" + (v / 1e9).toFixed(1) + "B" : Math.abs(v) >= 1e6 ? "$" + (v / 1e6).toFixed(0) + "M" : "$" + Math.round(v));
  function resolveMapQuery(q) {
    q = (q || "").trim(); if (!q) return null;
    if (/^[A-Za-z.\-]{1,6}$/.test(q) && q === q.toUpperCase()) return q.toUpperCase();
    const low = q.toLowerCase();
    const known = { nvidia: "NVDA", apple: "AAPL", microsoft: "MSFT", amazon: "AMZN", google: "GOOGL", alphabet: "GOOGL", meta: "META", facebook: "META", tesla: "TSLA", broadcom: "AVGO", tsmc: "TSM", amd: "AMD", intel: "INTC", micron: "MU", oracle: "ORCL", coreweave: "CRWV", supermicro: "SMCI", dell: "DELL", palantir: "PLTR", netflix: "NFLX", arista: "ANET", marvell: "MRVL", asml: "ASML", vertiv: "VRT" };
    if (known[low]) return known[low];
    if (symbolIndex) { const hit = symbolIndex.find((r) => String(r[1] || "").toLowerCase().startsWith(low)) || symbolIndex.find((r) => String(r[1] || "").toLowerCase().includes(low)); if (hit) return hit[0]; }
    return q.toUpperCase().replace(/[^A-Z.\-]/g, "").slice(0, 6) || null;
  }
  async function loadMap(sym) {
    if (!sym) return; mapSym = sym; mapBusy = true; mapErr = null; mapData = null; try { sessionStorage.setItem("mu-map", sym); } catch (e) {}
    rerenderMap();
    try { const res = await api(`/api/company/${encodeURIComponent(sym)}`, { cache: "no-store" }); const j = await res.json().catch(() => ({}));
      if (j.status === "ok") mapData = j; else mapErr = j.status === "not_found" ? `No company found for "${sym}". Try the ticker, such as NVDA.` : (j.detail || "The data could not be loaded right now.");
    } catch (e) { mapErr = "The server is not reachable right now."; }
    mapBusy = false; rerenderMap();
  }
  function rerenderMap() { if (currentView !== "map") return; const el = $("#app .cm"); if (!el) return; const tmp = document.createElement("div"); tmp.innerHTML = secMap(); el.replaceWith(tmp.firstElementChild); mountMap(); }
  function sankey(flow) {
    if (!flow || !flow.links.length) return "";
    const colOf = { rev: 0, cost: 1, gross: 1, rnd: 2, sga: 2, oth: 2, op: 2, tax: 3, ni: 3, capex: 4, bb: 4, dv: 4, acq: 4, kept: 4 };
    const colour = { rev: tok("ember-500"), cost: tok("fall-400"), gross: tok("rise-400"), rnd: tok("chart-blue"), sga: tok("zinc-400"), oth: tok("zinc-400"), op: tok("rise-400"), tax: tok("caution-400"), ni: tok("rise-400"), capex: tok("ember-300"), bb: tok("chart-blue"), dv: tok("chart-blue"), acq: tok("chart-copper"), kept: tok("rise-400") };
    const val = {}; flow.links.forEach((l) => { val[l.s] = Math.max(val[l.s] || 0, 0); val[l.t] = (val[l.t] || 0) + l.v; }); val.rev = flow.revenue;
    const outSum = {}; flow.links.forEach((l) => { outSum[l.s] = (outSum[l.s] || 0) + l.v; });
    Object.keys(outSum).forEach((k) => { val[k] = Math.max(val[k] || 0, outSum[k]); });
    const W = 900, H = 360, cols = 5, nodeW = 14, gap = 12, colX = (c) => 10 + c * ((W - 150 - nodeW) / (cols - 1));
    const maxCol = Math.max(...[0, 1, 2, 3, 4].map((c) => flow.nodes.filter((n) => colOf[n.id] === c).reduce((a, n) => a + (val[n.id] || 0), 0)));
    const k = (H - 40 - gap * 4) / (maxCol || 1);
    const pos = {};
    [0, 1, 2, 3, 4].forEach((c) => { let y = 20; flow.nodes.filter((n) => colOf[n.id] === c).forEach((n) => { const h = Math.max(3, (val[n.id] || 0) * k); pos[n.id] = { x: colX(c), y, h, out: 0, in: 0 }; y += h + gap; }); });
    const bands = flow.links.map((l) => { const a = pos[l.s], b = pos[l.t]; if (!a || !b) return ""; const h = Math.max(1.5, l.v * k); const y1 = a.y + a.out + h / 2, y2 = b.y + b.in + h / 2; a.out += h; b.in += h;
      const x1 = a.x + nodeW, x2 = b.x, mx = (x1 + x2) / 2;
      return `<path d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" stroke="${colour[l.t]}" stroke-width="${h.toFixed(1)}" class="sk-band"><title>${esc(flow.nodes.find((n) => n.id === l.t).label)}: ${bn(l.v)}</title></path>`; }).join("");
    const nodes = flow.nodes.map((n) => { const p = pos[n.id]; if (!p) return ""; const right = colOf[n.id] === 4; return `<g><rect x="${p.x}" y="${p.y}" width="${nodeW}" height="${p.h}" rx="3" fill="${colour[n.id]}"/><text x="${right ? p.x + nodeW + 6 : p.x + nodeW + 6}" y="${p.y + Math.min(p.h / 2 + 4, p.h + 12)}" class="sk-l">${esc(n.label)} <tspan>${bn(val[n.id])}</tspan></text></g>`; }).join("");
    return `<svg class="sankey" viewBox="0 0 ${W} ${H}" role="img" aria-label="Where the money went in fiscal ${esc(flow.year || "")}">${bands}${nodes}</svg>`;
  }
  function barsYears(st, keys) {
    const years = (st.years || []).slice().reverse(); if (!years.length) return "";
    const series = keys.map(([k, label, col]) => ({ label, col, v: (st[k] || []).slice(0, years.length).reverse() }));
    const all = series.flatMap((s) => s.v).filter(isNum); if (!all.length) return "";
    const mx = Math.max(...all.map(Math.abs)), W = 420, H = 170, P = 22, gw = (W - P) / years.length, bw = Math.min(24, (gw - 14) / series.length);
    const Y = (v) => H - P - (Math.max(0, v) / mx) * (H - P - 14);
    const bars = years.map((y, i) => series.map((s, j) => { const v = s.v[i]; if (!isNum(v)) return ""; const x = P / 2 + i * gw + (gw - bw * series.length) / 2 + j * bw; return `<rect x="${x.toFixed(1)}" y="${Y(v).toFixed(1)}" width="${(bw - 3).toFixed(1)}" height="${(H - P - Y(v)).toFixed(1)}" rx="3" fill="${s.col}"><title>${esc(s.label)} ${esc(y.slice(0, 4))}: ${bn(v)}</title></rect>`; }).join("") + `<text x="${(P / 2 + i * gw + gw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="yb-l">FY${esc(y.slice(2, 4))}</text>`).join("");
    return `<svg class="ybars" viewBox="0 0 ${W} ${H}">${bars}</svg><div class="yb-key">${series.map((s) => `<span><i style="background:${s.col}"></i>${esc(s.label)} <b>${bn(s.v[s.v.length - 1])}</b></span>`).join("")}</div>`;
  }
  function capexBars(cap) {
    const ok = (cap || []).filter((c) => (c.capex || []).some(isNum)); if (!ok.length) return "";
    const years = ok[0].years.slice().reverse();
    const totals = years.map((y, i) => ok.reduce((a, c) => a + ((c.capex || []).slice().reverse()[i] || 0), 0));
    const mx = Math.max(...totals), W = 420, H = 180, P = 22, gw = (W - P) / years.length, bw = Math.min(46, gw - 20);
    const pal = [tok("ember-500"), tok("ember-300"), tok("chart-blue"), tok("rise-400"), tok("caution-400"), tok("chart-copper")];
    const bars = years.map((y, i) => { let top = H - P; return ok.map((c, j) => { const v = (c.capex || []).slice().reverse()[i] || 0; const h = (v / mx) * (H - P - 16); top -= h; return `<rect x="${(P / 2 + i * gw + (gw - bw) / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, h - 1).toFixed(1)}" fill="${pal[j % pal.length]}"><title>${esc(c.sym)} ${esc(y)}: ${bn(v)}</title></rect>`; }).join("") + `<text x="${(P / 2 + i * gw + gw / 2).toFixed(1)}" y="${(top - 4).toFixed(1)}" text-anchor="middle" class="yb-t">${bn(totals[i]).replace(".0B", "B")}</text><text x="${(P / 2 + i * gw + gw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="yb-l">${esc(y)}</text>`; }).join("");
    return `<svg class="ybars" viewBox="0 0 ${W} ${H}">${bars}</svg><div class="yb-key">${ok.map((c, j) => `<span><i style="background:${pal[j % pal.length]}"></i>${esc(c.sym)}</span>`).join("")}</div>`;
  }
  function secMap() {
    const d = mapData;
    const chips = ["NVDA", "AMD", "TSM", "AVGO", "MSFT", "META", "AMZN", "AAPL", "TSLA", "SMCI"].map((s) => `<button type="button" class="${s === mapSym ? "on" : ""}" data-map-go="${s}">${s}</button>`).join("");
    const head = `<div class="cm-head"><span class="pz-live"><i></i>Company map</span><h2>How a company really works</h2><p>Type a company. OneView maps who it depends on and who depends on it, follows the money through its statements, and shows where it is critical and where it could break.</p>
      <form class="cm-search" data-map-form><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><input id="map-q" type="search" placeholder="Type a company, such as NVIDIA or TSLA" autocomplete="off" value="${esc(mapSym || "")}" aria-label="Company name or ticker"><button type="submit" class="lg-btn"><span>Map it</span><i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6"/></svg></i></button></form>
      <div class="cm-chips">${chips}</div></div>`;
    if (mapBusy) return `<section class="cm">${head}<div class="cm-loading"><div class="cm-bubble"><i></i><i></i><i></i><b>${esc(mapSym || "")}</b></div><p>Reading the statements, the latest annual report and the supply chain…</p></div></section>`;
    if (mapErr) return `<section class="cm">${head}<div class="cr-none cm-err">${esc(mapErr)}</div></section>`;
    if (!d) return `<section class="cm">${head}<div class="cm-empty">Pick a company above to draw its map.</div></section>`;
    const P = d.profile || {}, V = d.valuation || {}, st = d.statements || {}, sec = d.sec, vd = d.verdicts || {};
    const g = d.graph || {};
    const legend = ["customer", "supplier", "partner", "rival", "risk", g.curated ? "second" : "peer", "owner"].map((k) => `<span><i style="background:${MAP_COL[k]}"></i>${MAP_WORD[k]}</span>`).join("");
    const cust = sec && (sec.top || []).length ? (() => { const tops = sec.top.map((t) => t.pct); const rest = Math.max(0, 100 - tops.reduce((a, b) => a + b, 0));
      return `<div class="cm-cust"><div class="cr-split cm-cbar">${tops.map((p, i) => `<i style="width:${p}%;background:${[tok("ember-500"), tok("ember-300"), tok("caution-400"), tok("chart-copper"), tok("chart-blue")][i]}" title="Customer ${String.fromCharCode(65 + i)} ${p}%"></i>`).join("")}<i style="width:${rest}%;background:color-mix(in srgb,var(--p-zinc-0) 14%,transparent)"></i></div>
        <div class="yb-key">${tops.map((p, i) => `<span><i style="background:${[tok("ember-500"), tok("ember-300"), tok("caution-400"), tok("chart-copper"), tok("chart-blue")][i]}"></i>Customer ${String.fromCharCode(65 + i)} <b>${p}%</b></span>`).join("")}<span><i style="background:color-mix(in srgb,var(--p-zinc-0) 30%,transparent)"></i>everyone else <b>${rest.toFixed(0)}%</b></span></div>
        <blockquote class="cm-quote">"${esc(sec.quotes[0] || "").slice(0, 280)}"<span>${esc(sec.form)} filed ${esc(sec.filed)} · <a href="${esc(sec.url)}" target="_blank" rel="noopener">read the filing</a></span></blockquote></div>`; })()
      : `<p class="od-p">${sec ? "The latest annual report names no single customer above 10% of revenue." : "No SEC annual report found for this ticker."}</p>`;
    const named = (g.links || []).filter((l) => l.rel === "customer" && !l.second).sort((a, b) => b.w - a.w).slice(0, 8).map((l) => { const n = g.nodes.find((x) => x.id === l.s); return `<li><b>${esc(n ? n.label : l.s)}</b><span>${esc(l.why)}</span></li>`; }).join("");
    const ytt = V.years_to_20;
    return `<section class="cm">${head}
      <div class="cm-title"><div><b>${esc(P.name || d.symbol)}</b><span>${esc(d.symbol)} · ${esc(P.industry || "")}${P.country ? " · " + esc(P.country) : ""}</span></div>
        <div class="cm-kpis"><div><span>Market value</span><b>${bn(V.market_cap)}</b></div><div><span>Revenue, FY${esc((st.years || [""])[0].slice(2, 4))}</span><b>${bn((st.revenue || [])[0])}</b></div><div><span>Net income</span><b>${bn((st.net_income || [])[0])}</b></div><div><span>P/E</span><b>${fnum(V.pe, 1)}</b></div></div></div>
      <div class="pulse-grid cm-grid">
        <article class="pz cm-graph-card"><div class="pz-h"><span class="pz-eye">The map · drag the circles, scroll to zoom, click a company to map it</span><span class="pz-hint">${g.curated ? "supply chain from public filings and reporting" : "who owns it and its industry peers"}</span></div>
          <div class="cm-stage" id="cm-graph" aria-label="Network map of ${esc(P.name || d.symbol)}"></div><div class="cm-legend">${legend}<span><i class="crit"></i>single point of failure</span></div><div class="cm-tip" id="cm-tip" hidden></div></article>
        <article class="pz cm-crit"><div class="pz-h"><span class="pz-eye up">Why it is critical</span></div><ul class="cm-v up">${(vd.critical || []).map((x) => `<li><b>${esc(x.t)}</b><span>${esc(x.d)}</span></li>`).join("") || "<li><span>Nothing stands out.</span></li>"}</ul></article>
        <article class="pz cm-vul"><div class="pz-h"><span class="pz-eye down">Where it could break</span></div><ul class="cm-v down">${(vd.vulnerable || []).map((x) => `<li><b>${esc(x.t)}</b><span>${esc(x.d)}</span></li>`).join("") || "<li><span>Nothing stands out.</span></li>"}</ul></article>
        <article class="pz cm-flow"><div class="pz-h"><span class="pz-eye">Where the money went · fiscal ${esc(((d.flow || {}).year || "").slice(0, 4))}</span><span class="pz-hint">from the income and cash-flow statements</span></div>${sankey(d.flow) || '<div class="cr-none">No statement data.</div>'}
          <p class="od-p">Of every dollar of sales, <b>${isNum(V.gross_margin) ? Math.round(V.gross_margin * 100) : "n/a"}¢</b> is left after making the product and <b>${isNum(V.net_margin) ? Math.round(V.net_margin * 100) : "n/a"}¢</b> after everything. The cash it earned went to ${["capex", "buybacks", "dividends"].map((k) => [k, Math.abs(((st[k] || [])[0]) || 0)]).sort((a, b) => b[1] - a[1]).filter((x) => x[1] > 0).map(([k, v]) => `${{ capex: "building capacity", buybacks: "buying back shares", dividends: "dividends" }[k]} (${bn(v)})`).join(", ") || "none of the usual uses"}.</p></article>
        <article class="pz cm-hist"><div class="pz-h"><span class="pz-eye">Four years of growth</span></div>${barsYears(st, [["revenue", "Revenue", tok("ember-500")], ["net_income", "Net income", tok("rise-400")], ["fcf", "Free cash flow", tok("chart-blue")]])}</article>
        <article class="pz cm-bal"><div class="pz-h"><span class="pz-eye">Balance sheet</span></div>${barsYears(st, [["cash", "Cash and investments", tok("rise-400")], ["debt", "Debt", tok("fall-400")], ["inventory", "Inventory", tok("caution-400")]])}</article>
        <article class="pz cm-cus"><div class="pz-h"><span class="pz-eye">Who pays them</span><span class="pz-hint">annual report, customers above 10%</span></div>${cust}${named ? `<h5 class="cm-h5">Named on the map</h5><ul class="cm-named">${named}</ul>` : ""}</article>
        ${(d.capex || []).length ? `<article class="pz cm-cap"><div class="pz-h"><span class="pz-eye">The spending wave flowing in</span><span class="pz-hint">capital spending of its biggest customers</span></div>${capexBars(d.capex)}<p class="od-p">What its customers spend building data centers is, in large part, its next revenue.</p></article>` : ""}
        <article class="pz cm-val"><div class="pz-h"><span class="pz-eye">What the price assumes</span></div>
          <div class="wd-odds"><div><span>Price / earnings</span><b>${fnum(V.pe, 1)}</b><em>forward ${fnum(V.forward_pe, 1)}</em></div><div><span>Price / sales</span><b>${fnum(V.ps, 1)}</b><em>market value ÷ revenue</em></div><div><span>Growth, latest</span><b class="${cls(V.growth)}">${isNum(V.growth) ? fpct(V.growth * 100, 0) : "n/a"}</b><em>earnings, year on year</em></div><div><span>Operating margin</span><b>${isNum(V.op_margin) ? Math.round(V.op_margin * 100) + "%" : "n/a"}</b><em>profit from operations</em></div></div>
          <p class="od-p">${isNum(ytt) ? `At today's growth, profits catch up with the price, to a market-like 20 times earnings, in about <b>${ytt < 1 ? "under a year" : ytt.toFixed(1) + " years"}</b>. The longer that takes, the more the price depends on growth continuing.` : isNum(V.pe) && V.pe <= 20 ? "Priced at or below a market-like 20 times earnings." : "Not enough data to say what the price assumes."}</p></article>
        ${(d.holders || []).length ? `<article class="pz cm-own"><div class="pz-h"><span class="pz-eye">Who owns it</span></div><ul class="cm-named">${d.holders.map((h) => `<li><b>${esc(h.name)}</b><span>${isNum(h.pct) ? h.pct.toFixed(2) + "% of the shares" : ""}</span></li>`).join("")}</ul></article>` : ""}
      </div>
      <div class="pz-foot">${d.currency && d.currency.reported && d.currency.reported !== "USD" ? `Statements are reported in ${esc(d.currency.reported)} and shown in US dollars${d.currency.usd_rate ? ` at today's rate (1 ${esc(d.currency.reported)} = $${d.currency.usd_rate.toFixed(4)})` : " (no rate available, so figures are in " + esc(d.currency.reported) + ")"}. ` : ""}Statements and holders: Yahoo Finance. Customers: the company's latest ${sec ? esc(sec.form) : "annual report"} on SEC EDGAR. Connections: OneView's map of the AI supply chain from public filings and reporting. Information, not advice.</div>
    </section>`;
  }
  function loadD3() { return window.d3 ? Promise.resolve(window.d3) : new Promise((res, rej) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js"; s.onload = () => res(window.d3); s.onerror = rej; document.head.appendChild(s); }); }
  async function mountMap() {
    const el = $("#cm-graph"); if (!el || !mapData) return;
    let d3; try { d3 = await loadD3(); } catch (e) { el.innerHTML = '<div class="cr-none">The map library could not load.</div>'; return; }
    if (mapSim) { mapSim.stop(); mapSim = null; }
    const g0 = mapData.graph; const W = el.clientWidth || 900, H = el.clientHeight || 560;
    const nodes = g0.nodes.map((n) => ({ ...n, x: W / 2, y: H / 2 }));
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const links = g0.links.filter((l) => byId[l.s] && byId[l.t]).map((l) => ({ ...l, source: l.s, target: l.t }));
    const deg = {}; links.forEach((l) => { deg[l.s] = Math.max(deg[l.s] || 0, l.w); });
    const critIds = new Set(links.filter((l) => l.critical).map((l) => l.s));
    const R = (n) => (n.group === "center" ? 46 : n.group === "owner" || n.group === "peer" ? 13 : 11 + (deg[n.id] || 1) * 3.2);
    el.innerHTML = "";
    const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("class", "cm-svg");
    const defs = svg.append("defs");
    const gr = defs.append("radialGradient").attr("id", "cmc"); gr.append("stop").attr("offset", "0").attr("stop-color", tok("ember-300")); gr.append("stop").attr("offset", "1").attr("stop-color", tok("ember-500"));
    const root = svg.append("g");
    svg.call(d3.zoom().scaleExtent([0.4, 3]).on("zoom", (ev) => root.attr("transform", ev.transform)));
    const link = root.append("g").selectAll("line").data(links).join("line").attr("class", (l) => `cm-link ${l.rel}${l.critical ? " crit" : ""}${l.second ? " second" : ""}`).attr("stroke", (l) => (l.critical ? tok("fall-400") : MAP_COL[l.rel] || tok("zinc-450"))).attr("stroke-width", (l) => 0.8 + l.w * 0.7);
    const tip = $("#cm-tip");
    const node = root.append("g").selectAll("g").data(nodes).join("g").attr("class", (n) => `cm-node g-${n.group}`).style("cursor", (n) => (/^[A-Z0-9.\-]{1,10}$/.test(n.id) && n.group !== "center" && n.group !== "risk" ? "pointer" : "grab"));
    node.append("circle").attr("class", "cm-halo").attr("r", (n) => R(n) + 6).attr("fill", "none").attr("stroke", (n) => (critIds.has(n.id) ? tok("fall-400") : "transparent")).attr("stroke-width", 2).attr("stroke-dasharray", "3 3");
    node.append("circle").attr("class", "cm-dot").attr("r", 0).attr("fill", (n) => (n.group === "center" ? "url(#cmc)" : MAP_COL[n.group] || tok("zinc-450"))).attr("fill-opacity", (n) => (n.group === "center" ? 1 : 0.9))
      .transition().duration(900).delay((n, i) => (n.group === "center" ? 0 : 250 + i * 25)).ease(d3.easeBackOut.overshoot(1.4)).attr("r", R);
    const short = (n) => n.label.replace(" (private)", "").replace(/,? (Inc\.?|LLC|L\.?P\.?|Corporation|Corp\.?|Company|Co\.?)$/i, "").replace(/\s*&\s*$/, "").replace(/ (Capital|Asset|Investment) Management.*$/i, "").replace(/ Group$/i, "");
    node.append("text").attr("class", "cm-lbl").attr("text-anchor", "middle").attr("dy", (n) => (n.group === "center" ? 5 : R(n) + 14)).text((n) => (n.group === "center" ? n.id : short(n)));
    node.filter((n) => n.group === "center").append("text").attr("class", "cm-sub").attr("text-anchor", "middle").attr("dy", 66).text((n) => n.label);
    node.on("mouseenter", (ev, n) => { const ls = links.filter((l) => l.s === n.id || l.t === n.id); tip.hidden = n.group === "center"; if (n.group === "center") return;
        tip.innerHTML = `<b>${esc(n.label)}</b><i style="color:${MAP_COL[n.group]}">${esc(MAP_WORD[n.group] || n.group)}${n.also ? " · also " + esc(MAP_WORD[n.also] || n.also) : ""}${critIds.has(n.id) ? " · single point of failure" : ""}</i>${ls.slice(0, 2).map((l) => `<span>${esc(l.why)}</span>`).join("")}`;
        const r = el.getBoundingClientRect(); tip.style.left = Math.min(r.width - 280, Math.max(8, ev.clientX - r.left + 14)) + "px"; tip.style.top = Math.max(8, ev.clientY - r.top + 14) + "px";
        link.classed("dim", (l) => l.s !== n.id && l.t !== n.id); node.classed("dim", (m) => m.id !== n.id && !ls.some((l) => l.s === m.id || l.t === m.id)); })
      .on("mouseleave", () => { tip.hidden = true; link.classed("dim", false); node.classed("dim", false); })
      .on("click", (ev, n) => { if (ev.defaultPrevented) return; if (n.group !== "center" && n.group !== "risk" && /^[A-Z0-9.\-]{1,10}$/.test(n.id) && !["OPENAI", "XAI", "HUAWEI", "EXPORT", "TAIWAN"].includes(n.id)) { const q = $("#map-q"); if (q) q.value = n.id; loadMap(n.id); } });
    const ring = { customer: 0.30, supplier: 0.30, partner: 0.36, rival: 0.34, risk: 0.24, owner: 0.44, peer: 0.34, second: 0.46 };
    const ang = { customer: 0, supplier: Math.PI, partner: Math.PI * 1.5, rival: Math.PI * 0.5, risk: Math.PI * 0.75, owner: Math.PI * 1.25, peer: Math.PI * 0.25, second: Math.PI };
    const side = Math.min(W, H);
    mapSim = d3.forceSimulation(nodes)
      .force("link", d3.forceLink(links).id((n) => n.id).distance((l) => (l.second ? 70 : side * (ring[l.rel] || 0.32))).strength((l) => (l.second ? 0.6 : 0.25)))
      .force("charge", d3.forceManyBody().strength((n) => (n.group === "center" ? -900 : -260)))
      .force("collide", d3.forceCollide().radius((n) => Math.max(R(n) + 16, (n.group === "center" ? 0 : Math.min(60, short(n).length * 3.4)))).iterations(2))
      .force("x", d3.forceX((n) => (n.group === "center" ? W / 2 : W / 2 + Math.cos(ang[n.group] || 0) * side * 0.34)).strength((n) => (n.group === "center" ? 0.9 : 0.12)))
      .force("y", d3.forceY((n) => (n.group === "center" ? H / 2 : H / 2 + Math.sin(ang[n.group] || 0) * side * 0.30)).strength((n) => (n.group === "center" ? 0.9 : 0.14)))
      .on("tick", () => {
        nodes.forEach((n) => { const r = R(n) + 4, lx = n.group === "center" ? r : Math.max(r, short(n).length * 3.3 + 4); n.x = Math.max(lx, Math.min(W - lx, n.x)); n.y = Math.max(r, Math.min(H - r - 16, n.y)); });
        link.attr("x1", (l) => l.source.x).attr("y1", (l) => l.source.y).attr("x2", (l) => l.target.x).attr("y2", (l) => l.target.y);
        node.attr("transform", (n) => `translate(${n.x},${n.y})`);
      });
    node.call(d3.drag().on("start", (ev, n) => { if (!ev.active) mapSim.alphaTarget(0.25).restart(); n.fx = n.x; n.fy = n.y; }).on("drag", (ev, n) => { n.fx = ev.x; n.fy = ev.y; }).on("end", (ev, n) => { if (!ev.active) mapSim.alphaTarget(0); n.fx = null; n.fy = null; }));
  }
  document.addEventListener("submit", (e) => { const f = e.target.closest && e.target.closest("[data-map-form]"); if (!f) return; e.preventDefault(); const s2 = resolveMapQuery(($("#map-q") || {}).value); if (s2) loadMap(s2); });
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-map-go]"); if (!b) return; const q = $("#map-q"); if (q) q.value = b.getAttribute("data-map-go"); loadMap(b.getAttribute("data-map-go")); });

  // ======================= MARKET CONTEXT: the bigger picture, drawn =======================
  let ctxWin = "3m";
  const CTX_WINS = [["1m", "1 month"], ["3m", "3 months"], ["6m", "6 months"], ["12m", "12 months"]];
  const REGIME_WORD = { strong_uptrend: ["Strong uptrend", "up"], uptrend_pulling_back: ["Uptrend, pulling back", "up"], range: ["Going sideways", "flat"], topping: ["Topping out", "warn"], downtrend: ["Downtrend", "down"], bottoming: ["Bottoming", "warn"] };
  const MACRO_WORD = { growth_boom: "a growth boom", disinflation_rally: "a disinflation rally", inflation_scare: "an inflation scare", growth_scare: "a growth scare", liquidity_melt_up: "a liquidity melt-up", risk_off: "risk-off", mixed: "mixed signals" };
  function ctxRegime(r) {
    const H = r.horizons || {}; const a = (H.assets || []).find((x) => x.symbol === "ES=F") || (H.assets || [])[0]; if (!a) return "";
    const ai = a.ai || {}, cx = H.ai || {};
    const rg = ai.regime ? REGIME_WORD[ai.regime.choice] || [pretty(ai.regime.choice), "flat"] : null;
    const closes = a.closes_12m || [];
    const lean = cx.equity_lean_3m ? cx.equity_lean_3m.choice : null, risk = cx.biggest_risk ? pretty(cx.biggest_risk.choice) : null, macro = cx.macro_read ? cx.macro_read.choice : null;
    return `<article class="pz ctx-reg" data-ctx="regime">
      <div class="pz-h"><span class="pz-eye">The primary trend · S&amp;P 500</span><span class="pz-hint">12 months</span></div>
      <div class="cx-word ${rg ? rg[1] : "flat"}">${rg ? rg[0] : "No read"}</div>
      <p class="pl-lede">${ai.alignment ? esc(HZ.alignment[ai.alignment.choice] || "") : ""} ${a.above_sma200 ? "It trades above its 200-day average." : "It trades below its 200-day average."}</p>
      ${areaSpark(closes, cls(closes[closes.length - 1] - closes[0]), "cxsp")}
      <div class="cx-facts">
        <div><span>Macro backdrop</span><b>${macro ? esc(MACRO_WORD[macro] || pretty(macro)) : "n/a"}</b></div>
        <div><span>Next 3 months</span><b class="${{ higher: "up", lower: "down" }[lean] || "flat"}">${lean ? esc(lean) : "n/a"}</b></div>
        <div><span>Biggest risk</span><b class="warn">${risk ? esc(risk) : "n/a"}</b></div>
      </div>
      <div class="pz-foot">Reads from OneView's model or its backup rules; not a forecast.</div>
    </article>`;
  }
  function ctxRace(r) {
    const H = r.horizons || {};
    const rows = (H.assets || []).map((a) => { const h = (a.horizons || {})[ctxWin] || {}; return { label: a.label.replace(" futures", ""), sym: a.symbol, v: h.return_pct, pos: h.range_pos, dd: h.max_drawdown_pct, yield: a.kind === "yield" }; })
      .concat((r.indices || []).filter((i) => ["IWM", "DIA"].includes(i.symbol)).map((i) => { const t = i.technicals || {}; const v = { "1m": t.ret_1m, "3m": t.ret_3m, "6m": t.ret_6m, "12m": t.ret_12m }[ctxWin]; return { label: IDX_NAMES[i.symbol], sym: i.symbol, v, pos: null }; }))
      .filter((x) => isNum(x.v)).sort((a, b) => b.v - a.v);
    if (!rows.length) return "";
    const mx = Math.max(1, ...rows.map((x) => Math.abs(x.v)));
    const seg = CTX_WINS.map(([k, l]) => `<button type="button" class="${k === ctxWin ? "on" : ""}" data-ctx-win="${k}">${l.replace(" months", "M").replace(" month", "M")}</button>`).join("");
    const bars = rows.map((x) => `<li><span class="rc-l">${esc(x.label)}${x.yield ? "<i>yield change</i>" : ""}</span><span class="ps-bar"><i class="${cls(x.v)}" style="${x.v >= 0 ? "left:50%" : "right:50%"};width:${((Math.abs(x.v) / mx) * 50).toFixed(1)}%"></i></span><span class="ps-v ${cls(x.v)}">${fpct(x.v, 1)}</span>${isNum(x.pos) ? `<span class="rc-pos" title="Where it sits between the low and the high of the period"><i style="left:${(x.pos * 100).toFixed(0)}%"></i></span>` : `<span class="rc-pos none"></span>`}</li>`).join("");
    const lead = rows[0], lag = rows[rows.length - 1];
    return `<article class="pz ctx-race" data-ctx="race">
      <div class="pz-h"><span class="pz-eye">The asset race</span><div class="pz-seg">${seg}</div></div>
      <p class="pl-lede"><b class="${cls(lead.v)}">${esc(lead.label)}</b> leads over ${CTX_WINS.find((w) => w[0] === ctxWin)[1]}, <b class="${cls(lag.v)}">${esc(lag.label)}</b> trails.</p>
      <ul class="ps-list rc-list">${bars}</ul>
      <div class="rc-legend"><span>return</span><span>where it sits in the period's range, low to high</span></div>
    </article>`;
  }
  function ctxRates(r) {
    const R = r.rates || {}; if (!R.curve || !R.curve.length) return "";
    const pts = (key) => R.curve.filter((c) => isNum(c[key])).map((c) => ({ x: Math.log(c.tenor_years * 12 + 1), y: c[key], title: `${c.label} ${c[key].toFixed(2)}%` }));
    const xl = R.curve.map((c) => ({ x: Math.log(c.tenor_years * 12 + 1), text: c.label })).filter((_, i) => i % 2 === 0 || i === R.curve.length - 1);
    const curve = lineChart([{ cls: "l3", points: pts("year_ago") }, { cls: "l2", points: pts("month_ago") }, { cls: "l1", points: pts("today"), dots: true }], { w: 560, h: 190, xlabels: xl, yfmt: (v) => v.toFixed(1) + "%" });
    const s2 = ((R.spreads || {})["2s10s"] || {}).latest;
    const ten = (R.live || []).find((y) => /10/.test(y.label)) || {};
    const ang = isNum(s2) ? Math.max(-90, Math.min(90, (s2 / 150) * 90)) : 0;
    const shape = !isNum(s2) ? "n/a" : s2 < 0 ? ["Inverted", "down", "Short rates above long rates: the classic recession warning."] : s2 < 50 ? ["Flat to normal", "warn", "Barely positive: the curve is only just back to its normal shape."] : ["Normal, upward", "up", "Long rates comfortably above short rates: the healthy shape."];
    const up = isNum(R.chg_10y_1m_bp) && R.chg_10y_1m_bp > 0;
    return `<article class="pz ctx-rates" data-ctx="rates">
      <div class="pz-h"><span class="pz-eye">Interest rates</span><span class="pz-hint">Treasury curve · FRED ${esc(R.as_of || "")}</span></div>
      <div class="cr-grid2">
        <div>${curve}<div class="legend"><span><i class="k1"></i>today</span><span><i class="k2"></i>1 month ago</span><span><i class="k3"></i>1 year ago</span></div></div>
        <div class="rt-side">
          <div class="rt-dial"><svg viewBox="0 0 120 70" aria-label="2s10s spread ${isNum(s2) ? Math.round(s2) : "n/a"} basis points"><path d="M10 62 A50 50 0 0 1 110 62" class="rt-track"/><path d="M10 62 A50 50 0 0 1 60 12" class="rt-inv"/><g style="transform:rotate(${ang}deg);transform-origin:60px 62px"><line x1="60" y1="62" x2="60" y2="20" class="rt-needle"/></g><circle cx="60" cy="62" r="4" class="rt-hub"/></svg>
            <div class="rt-read"><b class="${shape[1]}">${shape[0]}</b><span>2s10s ${isNum(s2) ? (s2 > 0 ? "+" : "") + Math.round(s2) + " bp" : "n/a"}</span></div></div>
          <p class="od-p">${shape[2] || ""}</p>
          <div class="rt-10"><span>10-year</span><b>${isNum(ten.last) ? fnum(ten.last, 2) + "%" : "n/a"}</b><em class="${up ? "down" : "up"}">${fbp(R.chg_10y_1m_bp)} in a month</em></div>
          <p class="od-p">${up ? "Rising long yields make bonds more attractive and weigh most on growth stocks." : "Easing long yields help stocks, growth names most."}</p>
        </div>
      </div>
    </article>`;
  }
  function ring(pct, label, sub) {
    const C = 2 * Math.PI * 30, p = Math.max(0, Math.min(1, pct / 100));
    return `<div class="br-ring"><svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="30" class="br-bg"/><circle cx="40" cy="40" r="30" class="br-fg ${pct >= 60 ? "up" : pct <= 40 ? "down" : "warn"}" style="stroke-dasharray:${(C * p).toFixed(1)} ${C.toFixed(1)}"/></svg><b>${Math.round(pct)}%</b><span>${label}</span><i>${sub}</i></div>`;
  }
  function ctxBreadth(r) {
    const B = (r.flows || {}).breadth || {}; if (!B.n) return "";
    const pc2 = (v) => (v / B.n) * 100;
    const ad = B.adv + B.dec ? (B.adv / (B.adv + B.dec)) * 100 : 50;
    return `<article class="pz ctx-br" data-ctx="breadth">
      <div class="pz-h"><span class="pz-eye">How many stocks are joining in</span><span class="pz-hint">${B.n} large US stocks</span></div>
      <div class="br-rings">${ring(pc2(B.above20), "above 20-day", "short term")}${ring(pc2(B.above50), "above 50-day", "medium term")}${ring(pc2(B.above200), "above 200-day", "long term")}</div>
      <div class="br-ad"><span>Up today <b class="up">${B.adv}</b></span><div class="cr-split"><i class="up" style="width:${ad.toFixed(0)}%"></i><i class="down" style="width:${(100 - ad).toFixed(0)}%"></i></div><span>Down <b class="down">${B.dec}</b></span></div>
      <p class="od-p">${pc2(B.above200) >= 60 && pc2(B.above20) < 50 ? "Most stocks are in long uptrends but the short-term push is fading: a pullback inside a healthy market." : pc2(B.above20) >= 60 ? "A broad move: most stocks are above their short-term averages." : pc2(B.above200) < 40 ? "Most stocks are below their long-term averages: a weak market under the surface." : "A mixed picture: participation is middling."}</p>
    </article>`;
  }
  function ctxRotation(r) {
    const S = ((r.flows || {}).sectors || []).filter((s) => isNum(s.rel_1m) && isNum(s.chg_5d)); if (S.length < 4) return "";
    const W = 640, H = 340, P = 36;
    const xs = S.map((s) => s.rel_1m), ys = S.map((s) => s.chg_5d);
    const mx = Math.max(2, ...xs.map(Math.abs)) * 1.15, my = Math.max(1, ...ys.map(Math.abs)) * 1.2;
    const X = (v) => P + ((v + mx) / (2 * mx)) * (W - 2 * P), Y = (v) => H - P - ((v + my) / (2 * my)) * (H - 2 * P);
    const quad = (s) => (s.rel_1m >= 0 ? (s.chg_5d >= 0 ? ["Leading", "up"] : ["Weakening", "warn"]) : (s.chg_5d >= 0 ? ["Improving", "acc"] : ["Lagging", "down"]));
    // labels: try a few positions around each dot and keep the first that does not touch a placed label
    const placed = [];
    const hit = (b) => placed.some((o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
    const pts2 = S.map((s) => ({ s, x: X(s.rel_1m), y: Y(s.chg_5d) }));
    pts2.forEach((p) => placed.push({ x: p.x - 8, y: p.y - 8, w: 16, h: 16 }));      // dots are obstacles too
    const labelled = pts2.map((p) => {
      const w = p.s.label.length * 6.4 + 4, h = 13;
      const tries = [[10, -6], [10, -18], [10, 6], [-10 - w, -6], [-10 - w, -18], [-10 - w, 6], [-w / 2, -24], [-w / 2, 12], [10, -30], [10, 18]];
      let best = null;
      for (const [dx, dy] of tries) { const b = { x: p.x + dx, y: p.y + dy, w, h }; if (b.x < 2 || b.x + w > W - 2) continue; if (!hit(b)) { best = [dx, dy]; placed.push(b); break; } }
      if (!best) { best = [10, -6]; }
      return { ...p, lx: best[0], ly: best[1] + 10, lead: Math.abs(best[1] + 6) > 8 || best[0] < 0 };
    });
    const dots = labelled.map(({ s, x, y, lx, ly }) => { const q = quad(s); return `<g class="rt-pt ${q[1]}" transform="translate(${x.toFixed(1)},${y.toFixed(1)})"><title>${esc(s.label)}: ${fpct(s.rel_1m, 1)} vs the S&P over a month, ${fpct(s.chg_5d, 1)} this week (${q[0].toLowerCase()})</title><circle r="7"/><text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}">${esc(s.label)}</text></g>`; }).join("");
    const groups = { Leading: [], Weakening: [], Improving: [], Lagging: [] }; S.forEach((s) => groups[quad(s)[0]].push(s.label));
    return `<article class="pz ctx-rot" data-ctx="rotation">
      <div class="pz-h"><span class="pz-eye">Where the money is rotating</span><span class="pz-hint">sectors and themes · right = beating the S&amp;P over a month · up = rising this week</span></div>
      <div class="rot-wrap"><svg class="rot" viewBox="0 0 ${W} ${H}" role="img" aria-label="Sector rotation map">
        <rect x="${X(0)}" y="${P}" width="${W - P - X(0)}" height="${Y(0) - P}" class="q q-lead"/><rect x="${X(0)}" y="${Y(0)}" width="${W - P - X(0)}" height="${H - P - Y(0)}" class="q q-weak"/>
        <rect x="${P}" y="${P}" width="${X(0) - P}" height="${Y(0) - P}" class="q q-imp"/><rect x="${P}" y="${Y(0)}" width="${X(0) - P}" height="${H - P - Y(0)}" class="q q-lag"/>
        <line x1="${X(0)}" x2="${X(0)}" y1="${P}" y2="${H - P}" class="axis"/><line x1="${P}" x2="${W - P}" y1="${Y(0)}" y2="${Y(0)}" class="axis"/>
        <text x="${W - P - 6}" y="${P + 16}" text-anchor="end" class="ql up">LEADING</text><text x="${W - P - 6}" y="${H - P - 8}" text-anchor="end" class="ql warn">WEAKENING</text>
        <text x="${P + 6}" y="${P + 16}" class="ql acc">IMPROVING</text><text x="${P + 6}" y="${H - P - 8}" class="ql down">LAGGING</text>
        ${dots}</svg>
        <div class="rot-key">${[["Leading", "up", "beating the market and still rising"], ["Improving", "acc", "behind the market but turning up"], ["Weakening", "warn", "ahead of the market but slipping"], ["Lagging", "down", "behind and still falling"]].map(([k, c, d]) => `<div><b class="${c}">${k}</b><span>${d}</span><em>${groups[k].map(esc).join(", ") || "none"}</em></div>`).join("")}</div>
      </div>
    </article>`;
  }
  function secContext(r) {
    const cx = (r.horizons || {}).ai || {};
    const macro = cx.macro_read ? MACRO_WORD[cx.macro_read.choice] || pretty(cx.macro_read.choice) : null;
    return `<section class="pulse ctx">
      <div class="pulse-head"><span class="pz-live"><i></i>Market context · updated ${esc(r.generated_at.slice(11, 16))} ET</span>
        <h2>The bigger picture</h2><p>${macro ? `The backdrop reads as <b>${esc(macro)}</b>. ` : ""}The trend, the rates, how many stocks are joining in and where the money is rotating, in one screen.</p>
        <nav class="ctx-nav">${[["regime", "Trend"], ["race", "Asset race"], ["rates", "Rates"], ["breadth", "Breadth"], ["rotation", "Rotation"], ["weekly", "Weekly charts"]].map(([k, l]) => `<button type="button" data-jump='[data-ctx="${k}"]'>${l}</button>`).join("")}</nav></div>
      <div class="pulse-grid">${ctxRegime(r)}${ctxRace(r)}${ctxRates(r)}${ctxBreadth(r)}${ctxRotation(r)}${pulseRadar(r).replace('data-pz="radar"', 'data-pz="radar" data-ctx="radar"')}</div>
      <div data-ctx="weekly" class="ctx-weekly">${secIndexesWeekly(r)}</div>
      <details class="ctx-more"><summary>Full tables: every asset and horizon, every sector</summary>${secHorizons(r)}${secFlows(r)}</details>
    </section>`;
  }
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-ctx-win]"); if (!b || !report) return; ctxWin = b.getAttribute("data-ctx-win"); const el = $('[data-ctx="race"]'); if (!el) return; const tmp = document.createElement("div"); tmp.innerHTML = ctxRace(report); tmp.firstElementChild.classList.add("no-anim"); el.replaceWith(tmp.firstElementChild); });

  // ======================= HERO: the crowd right now, the top traders, the big bets =======================
  let prosSnap = null;
  async function pollPros() {
    if (STATIC_MODE) return;
    try { const res = await api("/api/pros", { cache: "no-store" }); if (!res.ok) return; const j = await res.json(); if (j.status !== "ok") { prosSnap = prosSnap || j; return; } prosSnap = j;
      if (onFeedView() && report) { refreshPulse("pros"); refreshPulse("gauge"); const el = $(".pros"); const tmp = document.createElement("div"); tmp.innerHTML = secPros(report); if (el) { if (tmp.firstElementChild) el.replaceWith(tmp.firstElementChild); } else if (tmp.firstElementChild) { const a = $(".crowd") || $(".home-hero"); if (a) a.insertAdjacentElement("afterend", tmp.firstElementChild); } wireStocks(); }
    } catch (e) { /* server restarting */ }
  }
  const leanWord = (share) => (!isNum(share) ? ["No read", "flat"] : share >= 65 ? ["Bullish", "up"] : share >= 55 ? ["Leaning bullish", "up"] : share <= 35 ? ["Bearish", "down"] : share <= 45 ? ["Leaning bearish", "down"] : ["Split", "flat"]);
  function timelineBars(tl, id) {
    const pts = (tl || []).filter((x) => isNum(x.share)); if (pts.length < 2) return "";
    const W = 300, H = 64, bw = W / pts.length;
    const bars = pts.map((x, i) => { const h = Math.max(3, (x.share / 100) * (H - 14)); const c = x.share >= 55 ? "up" : x.share <= 45 ? "down" : "flat";
      return `<rect class="${c}" x="${(i * bw + 2).toFixed(1)}" y="${(H - 12 - h).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${h.toFixed(1)}" rx="3"><title>${x.bull} bullish, ${x.bear} bearish · to ${esc(agoShort(x.to))}</title></rect>`; }).join("");
    const y50 = H - 12 - (H - 14) / 2;
    return `<svg class="tl-bars" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Bullish share of posts through the sample, oldest on the left, now on the right">${bars}<line x1="0" x2="${W}" y1="${y50.toFixed(1)}" y2="${y50.toFixed(1)}" class="tl-50"/><text x="2" y="${H - 1}">older</text><text x="${W - 2}" y="${H - 1}" text-anchor="end">now</text></svg>`;
  }
  function heroCrowdCol(sym, name) {
    const t = crowd && crowd.talk && crowd.talk[sym]; const mood = crowd && crowd.moods && crowd.moods[sym];
    if (!t) return `<div class="hc-col"><div class="hc-h"><b>${sym}</b><i>${name}</i></div><div class="cr-loading">Reading the latest posts…</div></div>`;
    const last = t.last50 && isNum(t.last50.share) ? t.last50 : { share: t.newer && t.newer.bull_share, bull: t.newer && t.newer.bull, bear: t.newer && t.newer.bear };
    const w = leanWord(last.share); const wk = mood ? crowdWordFor(mood) : null;
    const q = (t.quotes.bull[0] && t.quotes.bear[0]) ? [t.quotes.bull[0], t.quotes.bear[0]] : [t.quotes.bull[0] || t.quotes.bear[0]].filter(Boolean);
    return `<div class="hc-col">
      <div class="hc-h"><b>${sym}</b><i>${name}</i><span class="hc-n" title="The newest ${t.posts} posts on ${sym}. People wrote them over the last ${esc(spanWords(t))}: busy names fill ${t.posts} posts in minutes, quiet ones take days.">Last ${t.posts} posts · written over ${esc(spanWords(t))}</span></div>
      <div class="hc-word ${w[1]}">${w[0]}<small>right now</small></div>
      <div class="hc-now">Latest ${last.bull + last.bear} tagged posts: <b class="up">${last.bull} bullish</b> · <b class="down">${last.bear} bearish</b></div>
      ${timelineBars(t.timeline)}
      ${wk && isNum(mood.score) ? `<div class="hc-week">Week mood vs normal: <b class="${wk[1]}">${wk[0].toLowerCase()}</b> (${mood.score}/100)${wk[1] !== w[1] && w[1] !== "flat" ? ' · <em>the latest chatter is going against it</em>' : ""}</div>` : ""}
      ${q.map((m) => `<blockquote class="hc-q ${t.quotes.bull.includes(m) ? "up" : "down"}">${((x) => esc(x.length > 120 ? x.slice(0, 117).replace(/\s+\S*$/, "") + "…" : x))(postText(m.text))}<span>${agoShort(m.at)}</span></blockquote>`).join("")}
    </div>`;
  }
  // On-the-spot refresh for the card: reads the newest StockTwits posts for SPY and QQQ now (about 20-40 seconds).
  let crowdRefreshing = false, crowdRefreshMsg = "";
  const crowdRefreshBtn = () => STATIC_MODE ? "" : `<button type="button" class="pz-refresh${crowdRefreshing ? " spin" : ""}" data-crowd-refresh ${crowdRefreshing ? "disabled" : ""} title="Refresh now: read the newest posts" aria-label="Refresh what people are saying"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg></button>`;
  async function refreshCrowdNow() {
    if (crowdRefreshing || STATIC_MODE) return;
    crowdRefreshing = true; crowdRefreshMsg = "Reading the newest posts on SPY and QQQ…"; refreshPulse("crowd");
    let ok = 0;
    for (const sym of ["SPY", "QQQ"]) {
      try { const res = await api(`/api/crowd/${sym}?fresh=1`, { cache: "no-store" }); const j = res.ok ? await res.json() : null;
        if (j && j.status === "ok" && j.talk) { crowd = crowd || { status: "ok", talk: {}, moods: {} }; crowd.talk = crowd.talk || {}; crowd.moods = crowd.moods || {};
          crowd.talk[sym] = j.talk; if (j.mood) crowd.moods[sym] = { ...(crowd.moods[sym] || {}), ...Object.fromEntries(Object.entries(j.mood).filter(([, v]) => v != null)) };
          crowdExtra[sym] = { at: Date.now(), ok: true, talk: j.talk, mood: j.mood }; ok++; }
      } catch (e) { /* keep what is on screen */ }
      if (ok) refreshPulse("crowd");
    }
    crowdRefreshing = false;
    crowdRefreshMsg = ok ? `Updated ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Could not reach StockTwits just now. What you see is the last read.";
    refreshPulse("crowd");
    setTimeout(() => { if (!crowdRefreshing) { crowdRefreshMsg = ""; } }, 60000);
  }
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-crowd-refresh]"); if (!b) return; e.preventDefault(); refreshCrowdNow(); });
  function heroCrowd(r) {
    if (!crowd || crowd.status !== "ok") return `<article class="pz pz-crowd" data-pz="crowd"><div class="pz-h"><span class="pz-eye">What people are saying</span>${crowdRefreshBtn()}</div><div class="cr-loading">Reading StockTwits…</div></article>`;
    return `<article class="pz pz-crowd" data-pz="crowd">
      <div class="pz-h"><span class="pz-eye">What people are saying</span><span class="pz-hr"><a class="pz-hint pz-jump" href="#crowd" data-jump=".crowd">StockTwits · all names ↓</a>${crowdRefreshBtn()}</span></div>
      ${crowdRefreshMsg ? `<div class="hc-upd" role="status">${esc(crowdRefreshMsg)}</div>` : ""}
      <div class="hc-grid">${heroCrowdCol("SPY", "S&P 500")}${heroCrowdCol("QQQ", "Nasdaq 100")}</div>
    </article>`;
  }
  const handleLink = (u) => `<a class="tr-h" href="https://stocktwits.com/${encodeURIComponent(u)}" target="_blank" rel="noopener">@${esc(u)}</a>`;
  function heroPros(r) {
    const p = prosSnap;
    if (!p || p.status !== "ok") return `<article class="pz pz-pros" data-pz="pros"><div class="pz-h"><span class="pz-eye">Top traders · measured</span></div>
      <p class="pl-lede">OneView is scoring the most-followed StockTwits traders on every call they made: did the price go their way over the next five sessions? The first run takes about 6 minutes.</p><div class="cr-loading">Scoring the calls…</div></article>`;
    const q = p.qualified || [], c = p.consensus || {};
    const lean = (sym) => (c.tickers || []).find((x) => x.sym === sym);
    const row = (sym, name) => { const x = lean(sym); if (!x) return `<div class="tp-lean"><b>${sym}</b><span class="muted">no calls in ${c.window_h || 72} h</span></div>`;
      const sh = isNum(x.lean) ? Math.round(x.lean * 100) : 50; const w = leanWord(sh);
      return `<div class="tp-lean"><b>${sym}</b><div class="cr-split"><i class="up" style="width:${sh}%"></i><i class="down" style="width:${100 - sh}%"></i></div><span class="${w[1]}">${w[0]}</span><em>${x.bull} bull · ${x.bear} bear · ${x.traders} ${x.traders === 1 ? "trader" : "traders"}</em></div>`; };
    const others = (c.tickers || []).filter((x) => !["SPY", "QQQ"].includes(x.sym)).slice(0, 6).map((x) => { const sh = isNum(x.lean) ? Math.round(x.lean * 100) : 50; return `<span class="tp-chip ${sh >= 55 ? "up" : sh <= 45 ? "down" : "flat"}" data-ticker-page="${esc(x.sym)}">$${esc(x.sym)}<i>${x.bull}↑ ${x.bear}↓</i></span>`; }).join("");
    const latest = (c.latest || []).filter((x) => x.text).slice(0, 3).map((x) => `<li><div>${handleLink(x.username)}<span class="tr-rate">${Math.round(x.hit_rate * 100)}% of ${x.scored}</span><span class="tr-call ${x.side === "bullish" ? "up" : "down"}">${x.side} $${esc(x.sym)}</span><span class="tr-at">${agoShort(x.at)}</span></div><p>${esc(x.text.length > 130 ? x.text.slice(0, 127).replace(/\s+\S*$/, "") + "…" : x.text)}</p></li>`).join("");
    return `<article class="pz pz-pros" data-pz="pros">
      <div class="pz-h"><span class="pz-eye">Top traders · measured</span><a class="pz-hint pz-jump" href="#pros" data-jump=".pros">the leaderboard ↓</a></div>
      <p class="pl-lede">OneView has scored <b>${(p.rated || 0).toLocaleString()}</b> popular StockTwits traders on their own calls${isNum(p.median_hit) ? `. The typical one is right <b>${Math.round(p.median_hit * 100)}%</b> of the time` : ""}. Only <b>${q.length}</b> ${q.length === 1 ? "clears" : "clear"} <b>${Math.round(((p.method || {}).min_hit || 0.7) * 100)}%</b>${q.length ? `, and ${c.active || 0} of them posted in the last ${c.window_h || 72} hours` : ""}. The list grows as more accounts are scored.</p>
      ${q.length ? `${row("SPY", "S&P 500")}${row("QQQ", "Nasdaq 100")}${others ? `<div class="tp-others"><span class="cr-lbl">Also on their screens</span><div class="cr-topics">${others}</div></div>` : ""}${latest ? `<ul class="tp-latest">${latest}</ul>` : ""}` : `<div class="cr-none">No trader cleared the bar on this run. The leaderboard below shows who came closest.</div>`}
    </article>`;
  }
  function heroBets(r) {
    const m = oddsSnap && oddsSnap.market;
    if (!m) return `<article class="pz pz-bets" data-pz="bets"><div class="pz-h"><span class="pz-eye">The big bets</span></div><div class="cr-loading">Reading Polymarket and Kalshi…</div></article>`;
    const color = (l) => (/increase|hike/i.test(l) ? "down" : /decrease|cut/i.test(l) ? "up" : "flat");
    const fed = m.fed; const top = fed && fed.options[0];
    const line = (lbl, p, sub, c) => `<div class="hb-line"><span>${lbl}</span><b class="${c}">${pc(p)}</b><em>${sub}</em></div>`;
    return `<article class="pz pz-bets" data-pz="bets">
      <div class="pz-h"><span class="pz-eye">The big bets · real money</span><a class="pz-hint pz-jump" href="#odds" data-jump=".odds">all markets ↓</a></div>
      ${fed ? `<div class="hb-fed"><span class="hb-t">${esc(fed.title.replace("?", ""))}</span><div class="hb-big ${color(top.label)}">${pc(top.p)}<small>${esc(top.label.toLowerCase())}</small></div>
        <div class="od-stack">${fed.options.filter((x) => x.p >= 0.005).map((x) => `<i class="${color(x.label)}" style="width:${(x.p * 100).toFixed(1)}%" title="${esc(x.label)} ${pc(x.p)}"></i>`).join("")}</div>
        <div class="hb-opts">${fed.options.filter((x) => x.p >= 0.02).slice(0, 3).map((x) => `<span><i class="od-dot ${color(x.label)}"></i>${esc(x.label)} <b>${pc(x.p)}</b></span>`).join("")}</div>
        <div class="od-foot">${usd(fed.volume)} traded · Polymarket</div></div>` : ""}
      ${m.spx_close ? line("S&amp;P 500 closes above today's " + fnum(m.spx_close.spot, 0), m.spx_close.p_above_spot, esc((m.spx_close.when || "").replace(/^On /, "")) + " · " + usd(m.spx_close.volume), m.spx_close.p_above_spot >= 0.55 ? "up" : m.spx_close.p_above_spot <= 0.45 ? "down" : "flat") : ""}
      ${m.recession ? line("US recession by the end of 2026", m.recession.p, usd(m.recession.volume) + " traded", m.recession.p >= 0.3 ? "down" : "up") : ""}
      ${m.spx_year && m.spx_year.up && m.spx_year.up[0] ? line("S&amp;P 500 hits " + fnum(m.spx_year.up[0].k, 0) + " by December", m.spx_year.up[0].p, usd(m.spx_year.volume) + " traded", "flat") : ""}
    </article>`;
  }
  function heroMini(r) {
    return ["SPY", "QQQ", "IWM", "DIA"].map((sym) => { const x = idxOf(r, sym); if (!x) return ""; const closes = (x.ohlc || []).slice(-20).map((c) => c.c);
      return `<button type="button" class="hm-chip" data-ticker-page="${sym}" title="${IDX_NAMES[sym]}"><b>${sym}</b>${priceHtml(sym, x)}${spark(closes, closes.length > 1 ? cls(closes[closes.length - 1] - closes[0]) : "flat")}</button>`; }).join("");
  }
  // the traders' leaderboard, the method and the receipts, further down the page
  function secPros(r) {
    const p = prosSnap; if (!p || p.status !== "ok") return "";
    const q = p.qualified || [], m = p.method || {};
    const rows = q.map((t, i) => `<tr><td class="tp-rank">${i + 1}</td><td>${handleLink(t.username)}${t.name && t.name !== t.username ? `<i>${esc(t.name)}</i>` : ""}</td>
      <td><div class="tp-rate"><span class="tp-bar"><b style="width:${Math.round(t.hit_rate * 100)}%"></b></span><strong>${Math.round(t.hit_rate * 100)}%</strong></div><i>${t.hits} of ${t.scored} calls right</i></td>
      <td>${Math.round((t.bull_share || 0) * 100)}% bullish<i>${t.calls} calls read</i></td>
      <td>${t.likes.toLocaleString()} likes<i>on ${t.symbols.length} of the ${m.symbols ? m.symbols.length : 20} big names</i></td>
      <td class="tp-rc">${(t.receipts || []).slice(-4).map((c) => `<span class="${c.hit ? "up" : "down"}" title="${esc(c.side)} $${esc(c.sym)} on ${esc(c.entry_day)}: ${fpct(c.ret, 1)} in ${m.horizon_sessions} sessions">${c.hit ? ICO.check : ICO.x} $${esc(c.sym)}</span>`).join("")}</td></tr>`).join("");
    return `<section class="pros" id="pros">
      <div class="cr-head"><h3>Top traders, measured <span class="muted">StockTwits · updated ${esc(etTime(p.as_of))} ET · ${(p.rated || 0).toLocaleString()} traders rated · ${p.scored.toLocaleString()} calls scored${isNum(p.median_hit) ? ` · typical trader ${Math.round(p.median_hit * 100)}% right` : ""}</span></h3></div>
      <p class="cr-how">No one publishes verified hit rates for social-media traders, so OneView measures them. We read about ${m.posts_per_symbol || 200} recent posts on each of ${m.symbols ? m.symbols.length : 20} of the most-watched tickers, rank the authors by the likes their posts earn (StockTwits does not share follower counts), and read each leading account's last ${m.posts_per_trader || 90} posts, about ${m.per_run || 30} new accounts per run, building a ledger that keeps every call from the last year. Every post the author tagged bullish or bearish is a call, and so is an untagged post TypeSafe reads as a clear call. Entry is that session's close; the result is the close 1, 5 or 20 sessions later depending on the call's time frame (5 when none is given), one call per ticker per day. A trader makes this list with <b>${m.min_scored || 12}+ scored calls and ${Math.round((m.min_hit || 0.7) * 100)}%+ right</b>. In a rising market, bullish calls win more often, so check the bullish share too.</p>
      ${rows ? `<div class="od-tablew"><table class="od-table tp-table"><thead><tr><th>#</th><th>Trader</th><th>Hit rate</th><th>Calls</th><th>Following</th><th>Latest results</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="cr-none">No trader cleared ${Math.round((m.min_hit || 0.7) * 100)}% on ${m.min_scored || 12}+ calls in this run.</div>`}
      ${(p.near || []).length ? `<div class="od-none">Closest below the bar: ${p.near.slice(0, 6).map((t) => `@${esc(t.username)} ${Math.round((t.hit_rate || 0) * 100)}% of ${t.scored}`).join(" · ")}.</div>` : ""}
      ${(() => { const a = p.ai || {}; if (a.status === "no_credits") return `<div class="od-none">TypeSafe post reading is paused: the TypeSafe account has no credits. ${(a.pending || 0).toLocaleString()} untagged posts are waiting; until then only posts the authors tagged themselves count, judged five sessions later.</div>`;
        if (a.read || p.ai_calls) return `<div class="od-none">TypeSafe read ${(a.read || 0).toLocaleString()} posts this run: it turns clear untagged calls into calls (${(p.ai_calls || 0).toLocaleString()} so far, only when 75%+ sure) and sets each call's time frame, so a day trade is judged the next session and a long-term call after 20.</div>`; return ""; })()}
      <div class="pz-foot">Past calls do not guarantee future ones. Opinions from public accounts, not advice.</div>
    </section>`;
  }
  document.addEventListener("click", (e) => { const j = e.target.closest("[data-jump]"); if (!j) return; e.preventDefault(); const el = $(j.getAttribute("data-jump")); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); });

  // ======================= THE BETTING MARKETS: what people with money on the line expect =======================
  let oddsSnap = null; const oddsExtra = {}; const oddsBusy = new Set();
  const usd = (x) => (!isNum(x) ? "n/a" : x >= 1e6 ? "$" + (x / 1e6).toFixed(1) + "M" : x >= 1e3 ? "$" + (x / 1e3).toFixed(x >= 1e5 ? 0 : 1) + "K" : "$" + Math.round(x));
  const pc = (p) => (isNum(p) ? Math.round(p * 100) + "%" : "n/a");
  const thin = (v) => (isNum(v) && v < 1000 ? `<span class="od-thin" title="Under $1,000 traded: one or two people's opinion. Treat with care.">thin</span>` : "");
  const moneyTag = (v, url, src) => `<span class="od-money">${usd(v)} traded${thin(v)}${url ? ` · <a href="${esc(url)}" target="_blank" rel="noopener">${esc(src || "open")}</a>` : ""}</span>`;
  async function pollOdds() {
    if (STATIC_MODE) return;
    const retry = () => { if (!oddsSnap) setTimeout(pollOdds, 20000); };      // still warming after a restart: ask again soon
    try { const res = await api("/api/odds", { cache: "no-store" }); if (!res.ok) { retry(); return; } const j = await res.json(); if (j.status !== "ok") { retry(); return; } oddsSnap = j;
      if (onFeedView() && report) { const el = $(".odds"); const tmp = document.createElement("div"); tmp.innerHTML = secOdds(report); if (el) { if (tmp.firstElementChild) el.replaceWith(tmp.firstElementChild); } else if (tmp.firstElementChild) { const anchor = $(".crowd") || $(".home-hero"); if (anchor) anchor.insertAdjacentElement("afterend", tmp.firstElementChild); } wireStocks(); }
      if (onFeedView() && report) { refreshPulse("bets"); const mb = document.querySelector("[data-mk-bets]"); if (mb) { const tmp = document.createElement("div"); tmp.innerHTML = mkBets(); if (tmp.firstElementChild) mb.replaceWith(tmp.firstElementChild); } }
      if (currentView === "watch") rerenderWatch();
    } catch (e) { /* server restarting */ }
  }
  async function loadOddsSym(sym) {
    if (STATIC_MODE || oddsBusy.has(sym) || (oddsSnap && oddsSnap.tickers && oddsSnap.tickers[sym])) return;
    const have = oddsExtra[sym]; if (have && Date.now() - have.at < 900000) return;
    oddsBusy.add(sym);
    try { const res = await api(`/api/odds/${encodeURIComponent(sym)}`, { cache: "no-store" }); const j = res.ok ? await res.json() : {}; oddsExtra[sym] = { at: Date.now(), data: j.status === "ok" ? j : null }; } catch (e) { oddsExtra[sym] = { at: Date.now(), data: null }; }
    oddsBusy.delete(sym);
    if (currentView === "watch" && wlSel === sym) rerenderWatch();
  }
  const oddsFor = (sym) => (oddsSnap && oddsSnap.tickers && oddsSnap.tickers[sym]) || (oddsExtra[sym] && oddsExtra[sym].data) || null;
  const hasOdds = (o) => o && (o.updown || o.above || o.hit || (o.other || []).length);
  function ladderSvg(L, fmt) {
    const pts = (L.points || []).filter((x) => isNum(x.k) && isNum(x.p)); if (pts.length < 3) return "";
    const spot = L.spot || L.spot_price; const ks = pts.map((x) => x.k); const lo = Math.min(...ks), hi = Math.max(...ks);
    // zoom to where the curve actually moves (5% to 95%)
    const a = (pts.find((x) => x.p < 0.97) || pts[0]).k, b = ([...pts].reverse().find((x) => x.p > 0.03) || pts[pts.length - 1]).k;
    const x0 = Math.min(a, spot || a), x1 = Math.max(b, spot || b), pad = (x1 - x0) * 0.08 || 1, A = x0 - pad, B = x1 + pad;
    const W = 320, H = 96, X = (k) => ((k - A) / (B - A)) * W, Y = (p) => 8 + (1 - p) * (H - 24);
    const line = pts.filter((x) => x.k >= A && x.k <= B).map((x) => `${X(x.k).toFixed(1)},${Y(x.p).toFixed(1)}`).join(" ");
    return `<svg class="od-lad" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2="${W}" y1="${Y(0.5)}" y2="${Y(0.5)}" class="od-50"/>
      <polyline points="${line}"/>
      ${spot ? `<line x1="${X(spot)}" x2="${X(spot)}" y1="4" y2="${H - 14}" class="od-now"/><text x="${Math.min(W - 4, Math.max(4, X(spot)))}" y="${H - 2}" text-anchor="middle">now ${fmt(spot)}</text>` : ""}
      ${L.median ? `<circle cx="${X(L.median)}" cy="${Y(0.5)}" r="4" class="od-mid"/>` : ""}
    </svg>`;
  }
  function closeCard(label, d) {
    if (!d) return "";
    const pa = d.p_above_spot, lean = !isNum(pa) ? "" : pa >= 0.55 ? ["expects it higher", "up"] : pa <= 0.45 ? ["expects it lower", "down"] : ["sees a coin flip", "flat"];
    return `<div class="od-card"><div class="od-h"><b>${esc(label)}</b><span>${esc((d.when || "").replace(/^On /, ""))}</span></div>
      <div class="od-big ${lean[1] || ""}">${pc(pa)}</div>
      <p class="od-p">chance it closes <b>above today's ${fnum(d.spot, 0)}</b>. The market ${lean[0] || ""}; its middle guess for the close is <b>${fnum(d.median, 0)}</b> (${fpct((d.median / d.spot - 1) * 100, 1)}).</p>
      ${ladderSvg(d, (v) => fnum(v, 0))}
      <div class="od-foot">${moneyTag(d.volume, d.url, "Kalshi")}</div></div>`;
  }
  function secOdds(r) {
    const o = oddsSnap; if (!o || !o.market) return "";
    const m = o.market;
    const fed = m.fed ? (() => { const opts = m.fed.options.filter((x) => x.p >= 0.005); const top = opts[0];
      const color = (l) => (/increase|hike/i.test(l) ? "down" : /decrease|cut/i.test(l) ? "up" : "flat");
      return `<div class="od-card od-fed"><div class="od-h"><b>${esc(m.fed.title.replace("?", ""))}</b><span>ends ${esc(String(m.fed.end || "").slice(0, 10))}</span></div>
        <div class="od-big ${color(top.label)}">${pc(top.p)}</div><p class="od-p">chance of <b>${esc(top.label.toLowerCase())}</b>, the favourite. A hike is a headwind for stocks, a cut a tailwind.</p>
        <div class="od-stack">${opts.map((x) => `<i class="${color(x.label)}" style="width:${(x.p * 100).toFixed(1)}%" title="${esc(x.label)} ${pc(x.p)}"></i>`).join("")}</div>
        <ul class="od-opts">${opts.slice(0, 4).map((x) => `<li><span class="od-dot ${color(x.label)}"></span>${esc(x.label)}<b>${pc(x.p)}</b></li>`).join("")}</ul>
        <div class="od-foot">${moneyTag(m.fed.volume, m.fed.url, "Polymarket")}</div></div>`; })() : "";
    const rec = m.recession ? `<div class="od-card od-small"><div class="od-h"><b>${esc(m.recession.title.replace("?", ""))}</b></div><div class="od-big ${m.recession.p >= 0.3 ? "down" : "up"}">${pc(m.recession.p)}</div><p class="od-p">chance, priced by the market.</p><div class="od-foot">${moneyTag(m.recession.volume, m.recession.url, "Polymarket")}</div></div>` : "";
    const yr = m.spx_year ? `<div class="od-card od-small"><div class="od-h"><b>S&amp;P 500 by the end of December</b></div>
        <div class="od-targets">${(m.spx_year.up || []).map((x) => `<span class="up">hits ${fnum(x.k, 0)}<b>${pc(x.p)}</b></span>`).join("")}${(m.spx_year.down || []).map((x) => `<span class="down">falls to ${fnum(x.k, 0)}<b>${pc(x.p)}</b></span>`).join("")}</div>
        <div class="od-foot">${moneyTag(m.spx_year.volume, m.spx_year.url, "Polymarket")}</div></div>` : "";
    const fund = ["SPY", "QQQ", "IWM", "DIA"].map((s) => { const t = (o.tickers || {})[s]; const u = t && t.updown; if (!u) return `<div class="od-fund none"><b>${s}</b><span>no market</span></div>`;
      return `<div class="od-fund"><b>${s}</b><div class="od-meter"><i style="width:${(u.p_up * 100).toFixed(0)}%"></i></div><span class="${u.p_up >= 0.55 ? "up" : u.p_up <= 0.45 ? "down" : "flat"}">${pc(u.p_up)} up</span><em>${esc(u.when)} · ${usd(u.volume)}${u.volume < 1000 ? " · thin" : ""}</em></div>`; }).join("");
    const mine = activeList().filter((s) => !["SPY", "QQQ", "IWM", "DIA"].includes(s));
    const rows = mine.map((s) => ({ s, t: oddsFor(s) })).filter((x) => hasOdds(x.t));
    const none = mine.filter((s) => !hasOdds(oddsFor(s)));
    const wl = rows.map(({ s, t }) => { const u = t.updown, a = t.above, h = t.hit; const px = qp(s, stockFor(s) || (r.lite || {})[s] || {}).last;
      const midPct = a && a.median && isNum(px) ? (a.median / px - 1) * 100 : null; const vol = Math.max(u ? u.volume : 0, a ? a.volume : 0, h ? h.volume : 0);
      return `<tr data-ticker-page="${esc(s)}"><td><b>${tlogo(s, "sm")}${esc(s)}</b></td>
        <td>${u ? `<span class="${u.p_up >= 0.55 ? "up" : u.p_up <= 0.45 ? "down" : "flat"}">${pc(u.p_up)}</span><i>${esc(u.when)}</i>` : "n/a"}</td>
        <td>${a && isNum(a.p_above_spot) ? `<span class="${a.p_above_spot >= 0.55 ? "up" : a.p_above_spot <= 0.45 ? "down" : "flat"}">${pc(a.p_above_spot)}</span><i>${esc(a.when)}</i>` : "n/a"}</td>
        <td>${a && a.median ? `${fnum(a.median)} <span class="${cls(midPct)}">${fpct(midPct, 1)}</span>` : "n/a"}</td>
        <td>${h ? `${h.up ? `<span class="up">↑ ${fnum(h.up.k, 0)} ${pc(h.up.p)}</span>` : ""}${h.down ? ` <span class="down">↓ ${fnum(h.down.k, 0)} ${pc(h.down.p)}</span>` : ""}<i>${esc(h.when)}</i>` : "n/a"}</td>
        <td class="od-oth">${(t.other || []).slice(0, 2).map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener" data-stop>${esc(x.title.replace(/\?$/, ""))}${x.label ? " · " + esc(x.label) : ""}</a><b>${pc(x.p)}</b>`).join("<br>") || "n/a"}</td>
        <td class="od-v">${usd(Math.max(vol, ...(t.other || []).map((x) => x.volume || 0)))}${Math.max(vol, ...(t.other || []).map((x) => x.volume || 0)) < 1000 ? '<span class="od-thin">thin</span>' : ""}</td></tr>`; }).join("");
    return `<section class="odds">
      <div class="od-head"><h3>The betting markets <span class="muted">Polymarket and Kalshi · real money on the outcome · updated ${esc(etTime(o.as_of))} ET</span></h3></div>
      <p class="cr-how">A price of 64¢ on "Yes" means the market puts the chance at about 64%. These are bets, not forecasts from OneView. Where little money has traded the number is marked <span class="od-thin">thin</span>: treat it as one or two people's opinion.</p>
      <div class="od-grid">${fed}${closeCard("S&P 500 next close", m.spx_close)}${closeCard("Nasdaq-100 next close", m.ndx_close)}<div class="od-col">${rec}${yr}</div></div>
      <div class="od-funds"><h4>Index funds: up or down next session</h4><div class="od-fund-grid">${fund}</div></div>
      <div class="od-wl"><h4>Your watchlist on the betting markets</h4>
        ${wl ? `<div class="od-tablew"><table class="od-table"><thead><tr><th>Name</th><th>Up next session</th><th>Closes above today</th><th>Market's middle guess</th><th>Will it hit</th><th>Other bets</th><th>Money</th></tr></thead><tbody>${wl}</tbody></table></div>` : `<div class="cr-none">None of your names has an open betting market right now.</div>`}
        ${none.length ? `<div class="od-none">No open betting market for: ${none.map(esc).join(", ")}. Prediction markets list mostly the biggest names.</div>` : ""}
      </div>
    </section>`;
  }
  // the selected Watchlist name: its crowd and its betting markets, both fetched on demand
  function wlCrowdOdds(sym) {
    if (STATIC_MODE) return "";
    const t = talkFor(sym), ex = crowdExtra[sym];
    if (!t && !ex) setTimeout(() => loadCrowdSym(sym), 0);
    const o = oddsFor(sym), oe = oddsExtra[sym];
    if (!o && !oe) setTimeout(() => loadOddsSym(sym), 0);
    const mood = (crowd && crowd.moods && crowd.moods[sym]) || (ex && ex.mood);
    const w = mood ? crowdWordFor(mood) : null;
    const tg = t ? t.bull + t.bear : 0, bs = tg ? Math.round((t.bull / tg) * 100) : null;
    const crowdHtml = t ? `<div class="wd-crowd"><div class="wd-ch"><span>StockTwits · last ${t.posts} posts over ${esc(spanWords(t))}</span>${w && isNum(mood.score) ? `<b class="${w[1]}">${w[0]} <small>${mood.score}/100 vs normal</small></b>` : ""}</div>
        <div class="cr-split"><i class="up" style="width:${bs ?? 50}%"></i><i class="down" style="width:${100 - (bs ?? 50)}%"></i></div>
        <div class="wd-cn"><span class="up">${t.bull} bullish</span><span class="down">${t.bear} bearish</span>${isNum((t.older || {}).bull_share) && isNum((t.newer || {}).bull_share) ? `<span>shift ${t.older.bull_share}% → ${t.newer.bull_share}% bullish</span>` : ""}</div>
        ${(t.topics || []).length ? `<div class="cr-topics">${t.topics.slice(0, 4).map((x) => `<span class="cr-topic">${esc(x.label)}<i>${x.n}</i></span>`).join("")}</div>` : ""}</div>`
      : `<div class="wd-crowd"><div class="cr-loading">${ex ? "No StockTwits posts to read on this name." : "Reading the last 200 StockTwits posts. About half a minute the first time."}</div></div>`;
    let oddsHtml;
    if (hasOdds(o)) {
      const u = o.updown, a = o.above, h = o.hit;
      oddsHtml = `<div class="wd-odds">
        ${u ? `<div><span>Up ${esc(u.when)}</span><b class="${u.p_up >= 0.55 ? "up" : u.p_up <= 0.45 ? "down" : "flat"}">${pc(u.p_up)}</b><em>${usd(u.volume)}${u.volume < 1000 ? " · thin" : ""}</em></div>` : ""}
        ${a && isNum(a.p_above_spot) ? `<div><span>Above today ${esc(a.when)}</span><b class="${a.p_above_spot >= 0.55 ? "up" : a.p_above_spot <= 0.45 ? "down" : "flat"}">${pc(a.p_above_spot)}</b><em>middle ${fnum(a.median)} · ${usd(a.volume)}${a.volume < 1000 ? " · thin" : ""}</em></div>` : ""}
        ${h && h.up ? `<div><span>Hits ${fnum(h.up.k, 0)} (${esc(h.when)})</span><b class="up">${pc(h.up.p)}</b><em>${usd(h.volume)}</em></div>` : ""}
        ${h && h.down ? `<div><span>Drops to ${fnum(h.down.k, 0)} (${esc(h.when)})</span><b class="down">${pc(h.down.p)}</b><em>${usd(h.volume)}</em></div>` : ""}
        ${(o.other || []).map((x) => `<div class="wd-oth"><span>${esc(x.title.replace(/\?$/, ""))}${x.label ? " · " + esc(x.label) : ""}</span><b>${pc(x.p)}</b><em>${usd(x.volume)}${x.volume < 1000 ? " · thin" : ""} · <a href="${esc(x.url)}" target="_blank" rel="noopener">open</a></em></div>`).join("")}
      </div><div class="pz-foot">Polymarket prices. A bet, not a OneView forecast.${(u || a || h) && (u || a || h).url ? ` <a href="${esc((u || a || h).url)}" target="_blank" rel="noopener">open</a>` : ""}</div>`;
    } else oddsHtml = `<div class="cr-none">${o || oe ? "No open betting market on this name. Prediction markets list mostly the biggest names." : "Looking up the betting markets…"}</div>`;
    return `<div class="wd-sec"><h5>The crowd</h5>${crowdHtml}</div><div class="wd-sec"><h5>The betting markets</h5>${oddsHtml}</div>`;
  }
  // ======================= WATCHLIST 2.0: a grid to scan, insights to prioritise, a panel to understand =======================
  // Every figure is the report, the quote store or arithmetic over them; nothing is predicted. Layout choices (columns,
  // sort, density, pins, notes) are kept in this browser: the account stores the lists themselves.
  let wlSel = null, wlFilter = "all", wlSorts = [], wlView = "table", wlDensity = "standard", wlCols = null, wlPins = [], wlHeat = { size: "cap", period: "d" }, wlFind = "", wlTf = "D", wlKind = "candle", wlMenu = false, wlNotes = {};
  let wlFlash = {}; const wlLastPx = {};
  const WL_DEF_COLS = ["spark", "last", "chg", "read", "rvol", "rsi", "w52", "cap", "avgs", "earn"];
  const WL_PRESETS = [["Overview", WL_DEF_COLS], ["Technical", ["last", "chg", "rsi", "avgs", "d20", "atr", "w52", "vwap", "read"]], ["Momentum", ["spark", "last", "chg", "w1", "m1", "m3", "rvol", "vol", "read"]]];
  try { const j = JSON.parse(localStorage.getItem("mu-wl-ui") || "{}");
    wlFilter = j.filter || "all"; wlSorts = Array.isArray(j.sorts) ? j.sorts : []; wlView = j.view === "heat" ? "heat" : "table"; wlDensity = ["compact", "standard", "expanded"].includes(j.density) ? j.density : "standard";
    wlCols = Array.isArray(j.cols) ? j.cols : null; wlPins = Array.isArray(j.pins) ? j.pins : []; if (j.heat) wlHeat = { size: j.heat.size || "cap", period: j.heat.period || "d" }; wlTf = j.tf || "D"; wlKind = j.kind || "candle";
    wlNotes = JSON.parse(localStorage.getItem("mu-wl-notes") || "{}") || {}; } catch (e) {}
  const saveWlUi = () => { try { localStorage.setItem("mu-wl-ui", JSON.stringify({ filter: wlFilter, sorts: wlSorts, view: wlView, density: wlDensity, cols: wlCols, pins: wlPins, heat: wlHeat, tf: wlTf, kind: wlKind })); } catch (e) {} };
  const saveWlNotes = () => { try { localStorage.setItem("mu-wl-notes", JSON.stringify(wlNotes)); } catch (e) {} };
  const WL_FILTERS = [["all", "All"], ["gain", "Gainers"], ["lose", "Losers"], ["bull", "Bullish read"], ["bear", "Bearish read"], ["vol", "High volume"], ["high", "Near 52-week high"], ["earn", "Earnings in 7 days"]];
  const toneOf = (c) => (c === "up" || c === "up2" ? "up" : c === "down" ? "down" : c === "flat" ? "flat" : "none");
  const wlVolFmt = (x) => (!isNum(x) ? "n/a" : x >= 1e9 ? (x / 1e9).toFixed(1) + "B" : x >= 1e6 ? (x / 1e6).toFixed(1) + "M" : x >= 1e3 ? (x / 1e3).toFixed(0) + "K" : String(Math.round(x)));
  const NA = '<span class="wlg-na">n/a</span>';
  function wlItem(t, r) {
    const s = stockFor(t), l = (r.lite || {})[t] || null, T = (s && s.technicals) || (l && l.technicals) || {}, F = (s && s.fundamentals) || {};
    const q = qp(t, s || l || {});
    const v = s ? readFor(s) : l && ETF_KINDS.has(l.kind) ? verdictFor({ ...l, ticker: t }) : null;
    const a = (s && s.ai) || {};
    const score = !s ? null : horizon === "day" ? s.scores.day : horizon === "long" ? (a.long_term_quality ? a.long_term_quality.score / 3 : null) : s.scores.swing;
    const chg = isNum(q.chg) && Math.abs(q.chg) < 0.05 ? 0 : q.chg;
    const rvol = [q.rvol, s && s.rel_volume, l && l.rel_volume].find(isNum);
    const w52 = isNum(T.range_pos_52w) ? T.range_pos_52w : isNum(T.hi52) && isNum(T.lo52) && isNum(q.last) && T.hi52 > T.lo52 ? (q.last - T.lo52) / (T.hi52 - T.lo52) : null;
    const m = { last: q.last, chg, chgAbs: isNum(q.last) && isNum(chg) ? q.last - q.last / (1 + chg / 100) : null, vol: isNum(q.vol) ? q.vol : null, rvol: isNum(rvol) ? rvol : null, cap: capOf(t),
      day: isNum(q.range_pos) ? clamp01(q.range_pos) : null, w52: w52 == null ? null : clamp01(w52), fromHi: isNum(T.pct_from_hi52) ? T.pct_from_hi52 : null, rsi: isNum(T.rsi14) ? T.rsi14 : null,
      a20: T.above_sma20, a50: T.above_sma50, a200: T.above_sma200, d20: isNum(T.dist_sma20_pct) ? T.dist_sma20_pct : null, vwap: q.above_vwap == null ? null : !!q.above_vwap, atr: isNum(T.atr_pct) ? T.atr_pct : null,
      w1: isNum(T.ret_5d) ? T.ret_5d : null, m1: isNum(T.ret_1m) ? T.ret_1m : null, m3: isNum(T.ret_3m) ? T.ret_3m : null, gap: s && isNum(s.gap_pct) ? s.gap_pct : null,
      earn: isNum(F.days_to_earnings) && F.days_to_earnings >= 0 ? F.days_to_earnings : null, earnDate: F.next_earnings || "", hi20: T.hi20, lo20: T.lo20, newHi: T.new_high_20d, newLo: T.new_low_20d };
    return { t, s, l, q, v, chg, score, m, T, tone: v ? toneOf(v.cls) : "none", name: (s && s.name) || (l && l.name) || "", closes: s ? (s.ohlc || []).slice(-30).map((c) => c.c) : [] };
  }
  const WL_TEST = { all: () => true, gain: (x) => x.chg > 0, lose: (x) => x.chg < 0, bull: (x) => x.tone === "up", bear: (x) => x.tone === "down", vol: (x) => x.m.rvol >= 2, high: (x) => isNum(x.m.fromHi) && x.m.fromHi >= -3, earn: (x) => x.m.earn != null && x.m.earn <= 7 };
  function wlItems(r) {
    const all = activeList().map((t, i) => ({ ...wlItem(t, r), i }));
    const f = WL_TEST[wlFilter] || WL_TEST.all, qy = wlFind.trim().toUpperCase();
    let rows = all.filter((x) => f(x) && (!qy || x.t.includes(qy) || x.name.toUpperCase().includes(qy) || ((wlNotes[x.t] || {}).tags || "").toUpperCase().includes(qy)));
    const sorts = wlSorts.filter(([c]) => WL_COL[c] && WL_COL[c].sort);
    rows = rows.slice().sort((a, b) => { const pa = wlPins.includes(a.t), pb = wlPins.includes(b.t); if (pa !== pb) return pa ? -1 : 1;
      for (const [c, d] of sorts) { const va = WL_COL[c].sort(a), vb = WL_COL[c].sort(b); if (va == null && vb == null) continue; if (va == null) return 1; if (vb == null) return -1; if (va !== vb) return (va < vb ? -1 : 1) * (d === "asc" ? 1 : -1); }
      return a.i - b.i; });
    return { all, rows };
  }
  // The columns. Each one: header, what it means, width, the value it sorts by, and the cell. A value that is not available reads n/a.
  const wlPct = (v, nd = 1) => (isNum(v) ? `<span class="${cls(v)}">${fpct(v, nd)}</span>` : NA);
  const wlBar = (p, lab) => `<span class="wlg-bar" title="${lab}"><i style="left:${(p * 100).toFixed(0)}%"></i></span>`;
  const WL_COL = {
    spark: { h: "30 days", tip: "Daily closes over the past 30 sessions", w: "84px", cell: (x) => (x.closes.length > 1 ? areaSpark(x.closes, cls(x.closes[x.closes.length - 1] - x.closes[0]), "ws" + x.t.replace(/[^A-Za-z0-9]/g, "")) : NA) },
    last: { h: "Price", tip: "Latest price, 15-minute delayed", w: "76px", num: 1, sort: (x) => x.m.last, cell: (x) => { const d = isNum(x.m.last) && x.m.last < 10 ? 3 : 2; return `<span class="qx wq-p" data-q="${esc(x.t)}" data-nd="${d}"><span class="px ${wlFlash[x.t] ? "fl-" + wlFlash[x.t] : ""}">${fnum(x.m.last, d)}</span><span class="delta"></span></span>`; } },
    chg: { h: "Day", tip: "Change since the previous close", w: "78px", num: 1, sort: (x) => x.m.chg, cell: (x) => `<span class="qx wq-c" data-q="${esc(x.t)}"><span class="px"></span><span class="delta ${cls(x.m.chg)}">${arrow(x.m.chg)} ${fpct(x.m.chg)}</span></span>` },
    chgAbs: { h: "Day, price", tip: "The day's change in price terms (calculated from the price and the percentage)", w: "84px", num: 1, sort: (x) => x.m.chgAbs, cell: (x) => (isNum(x.m.chgAbs) ? `<span class="${cls(x.m.chgAbs)}">${x.m.chgAbs > 0 ? "+" : x.m.chgAbs < 0 ? "−" : ""}${fnum(Math.abs(x.m.chgAbs))}</span>` : NA) },
    vol: { h: "Volume", tip: "Shares traded this session", w: "78px", num: 1, sort: (x) => x.m.vol, cell: (x) => (isNum(x.m.vol) ? wlVolFmt(x.m.vol) : NA) },
    rvol: { h: "Volume ×", tip: "Today's volume against its usual pace. 2× or more is unusual", w: "76px", num: 1, sort: (x) => x.m.rvol, cell: (x) => (isNum(x.m.rvol) ? `<span class="${x.m.rvol >= 2 ? "warn" : ""}">${x.m.rvol.toFixed(1)}×</span>` : NA) },
    cap: { h: "Market cap", tip: "The value of all the company's shares. Funds and crypto have none", w: "82px", num: 1, sort: (x) => x.m.cap, cell: (x) => (isNum(x.m.cap) ? fcap(x.m.cap) : ETF_KINDS.has(kindOf(x.t)) ? '<span class="wlg-na">Fund</span>' : NA) },
    day: { h: "Day range", tip: "Where the price sits between today's low and high", w: "92px", sort: (x) => x.m.day, cell: (x) => (x.m.day == null ? NA : wlBar(x.m.day, `${Math.round(x.m.day * 100)}% of the way from the day's low to its high`)) },
    w52: { h: "52-week", tip: "Where the price sits between its 52-week low and high", w: "88px", sort: (x) => (x.m.w52 != null ? x.m.w52 : x.m.fromHi), cell: (x) => (x.m.w52 != null ? wlBar(x.m.w52, `${Math.round(x.m.w52 * 100)}% of the way from the 52-week low to the high`) : isNum(x.m.fromHi) ? `<span class="wlg-sm">${x.m.fromHi > -0.5 ? "at the high" : fpct(x.m.fromHi, 0) + " from high"}</span>` : NA) },
    rsi: { h: "RSI", tip: "14-day RSI. Under 30 is washed out, over 70 is overheated", w: "44px", num: 1, sort: (x) => x.m.rsi, cell: (x) => (isNum(x.m.rsi) ? `<span class="${x.m.rsi >= 70 || x.m.rsi <= 30 ? "warn" : ""}">${fnum(x.m.rsi, 0)}</span>` : NA) },
    avgs: { h: "Averages", tip: "Lit when the price is above its 20, 50 and 200-day average", w: "86px", sort: (x) => [x.m.a20, x.m.a50, x.m.a200].filter((v) => v === true).length + ([x.m.a20, x.m.a50, x.m.a200].every((v) => v == null) ? -9 : 0),
      cell: (x) => ([x.m.a20, x.m.a50, x.m.a200].every((v) => v == null) ? NA : `<span class="wlg-avg">${[["20", x.m.a20], ["50", x.m.a50], ["200", x.m.a200]].map(([n, v]) => `<i class="${v === true ? "on" : v === false ? "off" : ""}" title="${v == null ? "No " + n + "-day average yet" : (v ? "Above" : "Below") + " its " + n + "-day average"}">${n}</i>`).join("")}</span>`) },
    d20: { h: "vs 20-day", tip: "Distance from the 20-day average", w: "84px", num: 1, sort: (x) => x.m.d20, cell: (x) => wlPct(x.m.d20) },
    vwap: { h: "Day's avg price", tip: "Above or below the average price paid today, weighted by volume", w: "104px", sort: (x) => (x.m.vwap == null ? null : x.m.vwap ? 1 : 0), cell: (x) => (x.m.vwap == null ? NA : `<span class="${x.m.vwap ? "up" : "down"}">${x.m.vwap ? "above" : "below"}</span>`) },
    atr: { h: "Moves a day", tip: "The size of a normal day's move (14-day ATR as a percentage)", w: "92px", num: 1, sort: (x) => x.m.atr, cell: (x) => (isNum(x.m.atr) ? fpct(x.m.atr, 1, false) : NA) },
    w1: { h: "5 days", tip: "Change over five sessions", w: "74px", num: 1, sort: (x) => x.m.w1, cell: (x) => wlPct(x.m.w1) },
    m1: { h: "1 month", tip: "Change over one month", w: "76px", num: 1, sort: (x) => x.m.m1, cell: (x) => wlPct(x.m.m1) },
    m3: { h: "3 months", tip: "Change over three months", w: "80px", num: 1, sort: (x) => x.m.m3, cell: (x) => wlPct(x.m.m3) },
    gap: { h: "Gap at open", tip: "Today's open against the previous close", w: "88px", num: 1, sort: (x) => x.m.gap, cell: (x) => wlPct(x.m.gap) },
    earn: { h: "Earnings", tip: "Days until the next earnings report", w: "72px", sort: (x) => x.m.earn, cell: (x) => (x.m.earn == null ? NA : `<span class="${x.m.earn <= 7 ? "warn" : ""}" title="${esc(x.m.earnDate)}">${x.m.earn === 0 ? "today" : "in " + x.m.earn + "d"}</span>`) },
    read: { h: "Read", tip: "OneView's read for the horizon you picked (a model read, not a forecast)", w: "minmax(104px,auto)", sort: (x) => ({ up: 3, flat: 2, down: 1, none: null }[x.tone]), cell: (x) => (x.v ? `<em class="wr-pill ${x.tone}">${esc(x.v.word)}</em>` : `<em class="wr-pill none">${analyzing.has(x.t) ? "Analysing" : "No read"}</em>`) },
    score: { h: "Setup", tip: "Setup score for the horizon you picked, 0 to 100", w: "70px", sort: (x) => x.score, cell: (x) => (isNum(x.score) ? `<span class="wr-score" title="Setup score ${Math.round(x.score * 100)} of 100"><i style="width:${Math.max(4, x.score * 100).toFixed(0)}%"></i></span>` : NA) },
  };
  const wlColIds = () => (wlCols || WL_DEF_COLS).filter((c) => WL_COL[c]);
  const WL_HZ = { day: "today's read", swing: "the swing read", long: "the long-term read" };
  function wlSummary(all) {
    const withChg = all.filter((x) => isNum(x.chg)); if (!withChg.length) return "";
    const up = withChg.filter((x) => x.chg > 0).length, dn = withChg.filter((x) => x.chg < 0).length;
    const avg = withChg.reduce((a, x) => a + x.chg, 0) / withChg.length;
    const best = withChg.slice().sort((a, b) => b.chg - a.chg)[0], worst = withChg.slice().sort((a, b) => a.chg - b.chg)[0];
    const cnt = { up: 0, flat: 0, down: 0, none: 0 }; all.forEach((x) => cnt[x.tone]++);
    const tot = all.length || 1;
    return `<div class="wl-sum">
      <div class="ws-tile"><span>Up today</span><b>${up}<i>/${withChg.length}</i></b><em>${dn} down</em></div>
      <div class="ws-tile"><span>Average move</span><b class="${cls(avg)}">${fpct(avg, 2)}</b><em>equal weight</em></div>
      <div class="ws-tile" data-wl-sel="${esc(best.t)}" role="button" tabindex="0"><span>Best</span><b>${esc(best.t)} <small class="${cls(best.chg)}">${fpct(best.chg, 1)}</small></b><em>${esc(best.name || "")}</em></div>
      <div class="ws-tile" data-wl-sel="${esc(worst.t)}" role="button" tabindex="0"><span>Worst</span><b>${esc(worst.t)} <small class="${cls(worst.chg)}">${fpct(worst.chg, 1)}</small></b><em>${esc(worst.name || "")}</em></div>
      <div class="ws-tile ws-mix"><span>Reads · ${WL_HZ[horizon]}</span><div class="ws-bar"><i class="up" style="width:${(cnt.up / tot) * 100}%"></i><i class="flat" style="width:${(cnt.flat / tot) * 100}%"></i><i class="down" style="width:${(cnt.down / tot) * 100}%"></i><i class="none" style="width:${(cnt.none / tot) * 100}%"></i></div><em><b class="up">${cnt.up}</b> bullish · <b>${cnt.flat}</b> neutral · <b class="down">${cnt.down}</b> bearish${cnt.none ? ` · ${cnt.none} no read` : ""}</em></div>
    </div>`;
  }
  function wlReadTile(key, label, sub, word, plain, tone, conv) {
    const on = horizon === key;
    return `<button type="button" class="wd-read ${on ? "on" : ""} ${tone}" data-wl-hz="${key}" aria-pressed="${on}"><span class="wd-rl">${label}<i>${sub}</i></span><b>${esc(word || "No read")}</b>${conv ? convTag(conv) : ""}<span class="wd-rp">${esc(plain || "")}</span></button>`;
  }
  function wlDetail(x, r, id) {
    if (!x) return `<div class="wd-empty">Pick a name on the left to see its full story.</div>`;
    const s = x.s, l = x.l, t = (s && s.technicals) || (l && l.technicals) || {}, f = (s && s.fundamentals) || {}, a = (s && s.ai) || {};
    const head = `<div class="wd-h"><div class="wd-id tk-id-l">${tlogo(x.t, "xl")}<b>${esc(x.t)}</b><span>${esc(x.name)}${s && s.sector ? " · " + esc(s.sector) : ""}</span></div><div class="wd-px">${priceHtml(x.t, s || l || {})}</div></div>`;
    const closes = s ? (s.ohlc || []).slice(-90).map((c) => c.c) : [];
    const lo = closes.length ? Math.min(...closes) : null, hi = closes.length ? Math.max(...closes) : null;
    const ch90 = closes.length > 1 ? (closes[closes.length - 1] / closes[0] - 1) * 100 : null;
    const cbox = wlChartBox(x, id); const chart = cbox ? cbox : closes.length > 1 ? `<div class="wd-chart"><div class="wd-ch-h"><span>3 months</span><b class="${cls(ch90)}">${fpct(ch90, 1)}</b><span class="wd-ch-r">low ${fnum(lo)} · high ${fnum(hi)}</span></div>${areaSpark(closes, cls(ch90), "wd" + id + x.t.replace(/[^A-Za-z0-9]/g, ""))}</div>` : "";
    const pos = isNum(t.hi52) && isNum(t.lo52) && isNum(x.q.last) && t.hi52 > t.lo52 ? Math.max(0, Math.min(1, (x.q.last - t.lo52) / (t.hi52 - t.lo52))) : null;
    const range52 = pos != null ? `<div class="wd-52"><span>52-week range</span><div class="wd-52bar"><i style="left:${(pos * 100).toFixed(1)}%"></i></div><div class="wd-52n"><span>${fnum(t.lo52)}</span><span>${isNum(t.pct_from_hi52) ? (t.pct_from_hi52 > -0.5 ? "at the high" : fpct(t.pct_from_hi52, 1) + " from the high") : ""}</span><span>${fnum(t.hi52)}</span></div></div>` : "";
    if (!s) {
      const busy = analyzing.has(x.t);
      return `${head}${wlChartBox(x, id)}${range52}<div class="wd-note">${busy ? "Reading the tape, the news, smart money and options now. This takes about 20 seconds." : analyzeError[x.t] ? `The last analysis failed: ${esc(analyzeError[x.t])}.` : "This name has a quote and basic technicals only. Run the full analysis to get the day, swing and long-term reads."}</div>
        <div class="wd-stats">${[["Trend", t.trend || "n/a", { up: "up", down: "down" }[t.trend] || ""], ["RSI 14", fnum(t.rsi14, 0), ""], ["Moves a day", fpct(t.atr_pct, 1, false), ""], ["1 month", fpct(t.ret_1m, 1), cls(t.ret_1m)], ["3 months", fpct(t.ret_3m, 1), cls(t.ret_3m)], ["vs 20-day avg", fpct(t.dist_sma20_pct, 1), cls(t.dist_sma20_pct)]].map(([k, v, c]) => `<div><span>${k}</span><b class="${c}">${v}</b></div>`).join("")}</div>
        ${wlExtras(x)}<div class="wd-act">${STATIC_MODE ? "" : `<button type="button" class="btn" data-wl-analyze="${esc(x.t)}" ${busy ? "disabled" : ""}>${busy ? "Analysing…" : "Run full analysis"}</button>`}<a class="btn ghost" href="${tvLink(x.t)}" target="_blank" rel="noopener">Chart</a><button type="button" class="btn ghost" data-wl-remove="${esc(x.t)}">Remove</button></div>`;
    }
    const it = a.intraday ? ST.intraday[a.intraday.choice] : null, sv = verdictFor(s), ltv = a.long_term ? LT.stance[a.long_term.choice] : null;
    const reads = `<div class="wd-reads">${wlReadTile("day", "Day", "today", it && it[0], it && it[1], it ? toneOf(it[2]) : "none", a.intraday && convOf(a.intraday.confidence))}${wlReadTile("swing", "Swing", "1 to 10 days", sv && sv.word, sv && sv.plain, sv ? toneOf(sv.cls) : "none", sv && sv.conviction)}${wlReadTile("long", "Long term", "3 to 12 months", ltv && ltv[0], ltv && ltv[1], ltv ? toneOf(ltv[2]) : "none", a.long_term && convOf(a.long_term.confidence))}</div>`;
    const cur = readFor(s);
    const why = cur && cur.why && cur.why.length ? `<div class="wd-why"><h5>Why · ${WL_HZ[horizon]}</h5><ul>${cur.why.slice(0, 4).map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div>` : "";
    const pl = plan(s);
    let planHtml = "";
    if (pl && pl.stop && isNum(pl.target)) {
      const px = x.q.last, lo2 = Math.min(pl.stop, px, pl.target), hi2 = Math.max(pl.stop, px, pl.target), rg = hi2 - lo2 || 1, at = (v) => (((v - lo2) / rg) * 100).toFixed(1);
      const longSide = pl.target > px;
      const sup = Math.min(pl.stop, pl.target), res = Math.max(pl.stop, pl.target);
      planHtml = `<div class="wd-plan"><h5>Key levels</h5>
        <div class="wd-pbar"><span class="risk" style="left:${Math.min(at(pl.stop), at(px))}%;width:${Math.abs(at(px) - at(pl.stop))}%"></span><span class="rew" style="left:${Math.min(at(px), at(pl.target))}%;width:${Math.abs(at(pl.target) - at(px))}%"></span>
          <i class="stop" style="left:${at(pl.stop)}%"></i><i class="now" style="left:${at(px)}%"></i><i class="tgt" style="left:${at(pl.target)}%"></i></div>
        <div class="wd-pn"><span class="down">Support <b>${fnum(sup)}</b></span><span>Now <b>${fnum(px)}</b></span><span class="up">Resistance <b>${fnum(res)}</b></span><span class="wd-rr">${fpct((res / px - 1) * 100, 1)} to resistance · ${fpct((sup / px - 1) * 100, 1)} to support</span></div></div>`;
    } else if (pl && pl.text) planHtml = `<div class="wd-plan"><h5>Key levels</h5><p class="wd-note">${esc(pl.text)}</p></div>`;
    const ck = checklist(s, r);
    const stats = horizon === "long"
      ? [["3 months", fpct(t.ret_3m, 0), cls(t.ret_3m)], ["12 months", fpct(t.ret_12m, 0), cls(t.ret_12m)], ["P/E (forward)", fnum(f.forward_pe, 0), ""], ["Price / sales", fnum(f.ps, 1), ""], ["Revenue growth", isNum(f.rev_growth) ? fpct(f.rev_growth * 100, 0) : "n/a", cls(f.rev_growth)], ["Analysts", pretty(f.analyst) || "n/a", ""]]
      : horizon === "day"
      ? [["Moves a day", fpct(t.atr_pct, 1, false), ""], ["Volume vs normal", isNum(s.rel_volume) ? s.rel_volume.toFixed(1) + "×" : "n/a", s.rel_volume >= 1.5 ? "up" : ""], ["Yesterday's range", `${fnum(t.prev_low)} to ${fnum(t.prev_high)}`, ""], ["Gap at the open", fpct(s.gap_pct, 1), cls(s.gap_pct)], ["RSI 14", fnum(t.rsi14, 0), t.rsi14 >= 70 ? "warn" : t.rsi14 <= 30 ? "warn" : ""], ["Day score", isNum(s.scores.day) ? Math.round(s.scores.day * 100) + "/100" : "n/a", ""]]
      : [["5 days", fpct(t.ret_5d, 1), cls(t.ret_5d)], ["1 month", fpct(t.ret_1m, 1), cls(t.ret_1m)], ["vs 20-day avg", fpct(t.dist_sma20_pct, 1), cls(t.dist_sma20_pct)], ["RSI 14", fnum(t.rsi14, 0), t.rsi14 >= 70 || t.rsi14 <= 30 ? "warn" : ""], ["Setup", a.setup ? pretty(a.setup.choice) : "n/a", ""], ["Checklist", ck ? `${ck.passed}/${ck.total}` : "n/a", ck ? (ck.passed >= 8 ? "up" : ck.passed >= 6 ? "warn" : "down") : ""]];
    const who = whoHtml(s);
    return `${head}${chart}${range52}${reads}${why}${planHtml}${wlCrowdOdds(x.t)}
      <div class="wd-stats">${stats.map(([k, v, c]) => `<div><span>${k}</span><b class="${c}">${esc(String(v))}</b></div>`).join("")}</div>
      ${who ? `<div class="wd-who"><h5>Who is buying</h5>${who}</div>` : ""}
      ${wlExtras(x)}<div class="wd-act"><button type="button" class="btn" data-wl-open="${esc(x.t)}">Full analysis</button><button type="button" class="btn ghost" data-wl-page="${esc(x.t)}">Open page</button><a class="btn ghost" href="${tvLink(x.t)}" target="_blank" rel="noopener">Chart</a><button type="button" class="btn ghost wd-rm" data-wl-remove="${esc(x.t)}">Remove</button></div>`;
  }
  function wlRow(x, cols) {
    const on = x.t === wlSel, pin = wlPins.includes(x.t), nt = wlNotes[x.t] || {};
    const tags = (nt.tags || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 3).map((s) => `<em class="wlg-tag">${esc(s)}</em>`).join("");
    return `<div class="wlg-row ${on ? "on" : ""} ${pin ? "pin" : ""}" role="row" data-wl-sel="${esc(x.t)}" aria-selected="${on}" tabindex="${on ? 0 : -1}">
      <div class="wlg-c c-sym" role="gridcell"><button type="button" class="wlg-pin ${pin ? "on" : ""}" data-wl-pin="${esc(x.t)}" aria-pressed="${pin}" title="${pin ? "Unpin" : "Pin to the top"}" aria-label="${pin ? "Unpin" : "Pin"} ${esc(x.t)}">${ICO.star}</button>${tlogo(x.t)}
        <span class="wr-id"><b>${esc(x.t)}${nt.note ? '<i class="wlg-nt" title="You wrote a note on this name"></i>' : ""}</b><i>${esc(x.name)}</i>${tags ? `<span class="wlg-tags">${tags}</span>` : ""}</span></div>
      ${cols.map((c) => `<div class="wlg-c c-${c} ${WL_COL[c].num ? "num" : ""}" role="gridcell">${WL_COL[c].cell(x)}</div>`).join("")}
      <div class="wlg-c c-x" role="gridcell"><button type="button" class="wr-x" data-wl-remove="${esc(x.t)}" title="Remove ${esc(x.t)} from this list" aria-label="Remove ${esc(x.t)}">${ICO.x}</button></div>
    </div>`;
  }
  function wlGrid(rows) {
    const cols = wlColIds(); const tpl = `minmax(150px,1.5fr) ${cols.map((c) => WL_COL[c].w).join(" ")} 34px`;
    const head = cols.map((c) => { const k = wlSorts.findIndex(([id]) => id === c), d = k >= 0 ? wlSorts[k][1] : "", C = WL_COL[c];
      return `<div class="wlg-h c-${c} ${C.num ? "num" : ""} ${d ? "sorted" : ""}" role="columnheader" aria-sort="${d === "asc" ? "ascending" : d === "desc" ? "descending" : "none"}" draggable="true" data-wl-col="${c}">
        <span class="wlg-hb" ${C.sort ? `role="button" tabindex="0" data-wl-sort="${c}"` : ""} title="${esc(C.tip)}${C.sort ? ". Click to sort, Shift-click to add a second sort." : ""} Drag to move the column.">${C.h}${d ? `<i class="wlg-ar ${d}">${d === "asc" ? ICON_UP : ICON_DOWN}</i>${wlSorts.length > 1 ? `<sup>${k + 1}</sup>` : ""}` : ""}</span></div>`; }).join("");
    return `<div class="wlg-wrap"><div class="wlg d-${wlDensity}" role="grid" aria-label="Watchlist" aria-rowcount="${rows.length + 1}" style="--wlg-cols:${tpl}">
      <div class="wlg-row wlg-head" role="row"><div class="wlg-h c-sym" role="columnheader"><span class="wlg-hb" role="button" tabindex="0" data-wl-sort-clear title="Back to your own order">Name${wlSorts.length ? "" : '<i class="wlg-mine">your order</i>'}</span></div>${head}<div class="wlg-h c-x" role="columnheader"></div></div>
      ${rows.map((x) => wlRow(x, cols) + (x.t === wlSel && wlInlineOpen ? `<div class="wl-inline">${wlPanel(x, report, "m")}</div>` : "")).join("") || `<div class="wl-none">Nothing matches. <button type="button" class="lnk" data-wl-filter="all">Show every name</button></div>`}
    </div></div>`;
  }
  // Insights: rules over the same numbers the grid shows. Each card says what happened, why it matters and what to watch,
  // and is labelled by how it was made: market data, a calculation, or a rule of thumb.
  function wlInsights(all) {
    const out = [], have = all.filter((x) => isNum(x.chg)); if (have.length < 2) return "";
    const card = (kind, t, title, what, why, watch, tone) => out.push({ kind, t, title, what, why, watch, tone });
    const day = ovDay();
    const best = have.slice().sort((a, b) => b.chg - a.chg)[0], worst = have.slice().sort((a, b) => a.chg - b.chg)[0];
    if (best.chg > 0.15) card("Market data", best.t, "Strongest in this list", `${best.t} is up ${fpct(best.chg, 1, false)} ${day}.`, isNum(best.m.atr) ? `A normal day for it is about ${fpct(best.m.atr, 1, false)}.` : "It leads every other name here.", isNum(best.m.hi20) ? `Its 20-day high at ${fnum(best.m.hi20)}.` : "Whether the gain holds into the close.", "up");
    if (worst.chg < -0.15 && worst.t !== best.t) card("Market data", worst.t, "Weakest in this list", `${worst.t} is down ${fpct(Math.abs(worst.chg), 1, false)} ${day}.`, isNum(worst.m.atr) ? `A normal day for it is about ${fpct(worst.m.atr, 1, false)}.` : "It trails every other name here.", isNum(worst.m.lo20) ? `Its 20-day low at ${fnum(worst.m.lo20)}.` : "Whether sellers keep pressing.", "down");
    const rv = all.filter((x) => x.m.rvol >= 2).sort((a, b) => b.m.rvol - a.m.rvol)[0];
    if (rv) card("Calculated", rv.t, "Unusual volume", `${rv.t} is trading ${rv.m.rvol.toFixed(1)}× its usual volume.`, "Heavy volume means more people are acting on it than usual, so the move carries more weight.", isNum(rv.chg) ? `Direction so far: ${fpct(rv.chg, 1)} ${day}.` : "Which way the price resolves.", "warn");
    const big = have.filter((x) => isNum(x.m.atr) && x.m.atr > 0 && Math.abs(x.chg) >= 1.5 * x.m.atr).sort((a, b) => Math.abs(b.chg) / b.m.atr - Math.abs(a.chg) / a.m.atr)[0];
    if (big && big.t !== best.t && big.t !== worst.t) card("Calculated", big.t, "Bigger move than usual", `${big.t} has moved ${fpct(big.chg, 1)}, ${(Math.abs(big.chg) / big.m.atr).toFixed(1)}× its normal day.`, "Swings are widening, so the usual levels can give way faster.", "Whether the range keeps expanding tomorrow.", big.chg > 0 ? "up" : "down");
    const nearHi = all.filter((x) => isNum(x.m.fromHi) && x.m.fromHi >= -2 && x.m.fromHi < 0.01).sort((a, b) => b.m.fromHi - a.m.fromHi)[0];
    if (nearHi) card("Calculated", nearHi.t, "Close to its 52-week high", `${nearHi.t} is ${nearHi.m.fromHi > -0.5 ? "at" : fnum(Math.abs(nearHi.m.fromHi), 1) + "% below"} its 52-week high.`, "Prices often pause at an old high before breaking through or turning back.", "A close above the high, or a rejection from it.", "up");
    const hot = all.filter((x) => isNum(x.m.rsi) && (x.m.rsi >= 70 || x.m.rsi <= 30)).sort((a, b) => Math.abs(b.m.rsi - 50) - Math.abs(a.m.rsi - 50))[0];
    if (hot) card("Rule of thumb", hot.t, hot.m.rsi >= 70 ? "Stretched to the upside" : "Washed out", `${hot.t} has an RSI of ${fnum(hot.m.rsi, 0)}.`, hot.m.rsi >= 70 ? "Above 70 a run is often tired. It can stay stretched, so this is not a signal by itself." : "Below 30 selling is often exhausted. It can stay weak, so this is not a signal by itself.", "A turn in price to confirm it.", "warn");
    const mom = all.filter((x) => isNum(x.m.w1) && isNum(x.m.m1) && x.m.a20 === false && x.m.w1 < 0 && x.m.m1 > 0).sort((a, b) => a.m.w1 - b.m.w1)[0];
    if (mom) card("Calculated", mom.t, "Momentum is fading", `${mom.t} is up ${fpct(mom.m.m1, 1, false)} over a month but down ${fpct(Math.abs(mom.m.w1), 1, false)} this week, and below its 20-day average.`, "A strong month that loses its short-term average is losing speed.", "Whether it reclaims the 20-day average.", "down");
    const er = all.filter((x) => x.m.earn != null && x.m.earn <= 7).sort((a, b) => a.m.earn - b.m.earn);
    if (er.length) card("Market data", er[0].t, "Earnings this week", `${er.slice(0, 4).map((x) => `${x.t} (${x.m.earn === 0 ? "today" : x.m.earn + "d"})`).join(", ")} ${er.length === 1 ? "reports" : "report"} within a week.`, "Prices can gap on the report, in either direction.", "The date and the reaction to the numbers.", "warn");
    if (!out.length) return "";
    return `<div class="wl-ins" aria-label="What stands out in this list">${out.slice(0, 6).map((c) => `<button type="button" class="wli ${c.tone}" data-wl-sel="${esc(c.t)}"><span class="wli-k">${c.kind}</span><b>${c.title}</b><span class="wli-w">${esc(c.what)}</span><span class="wli-y"><i>Why it matters</i>${esc(c.why)}</span><span class="wli-n"><i>Watch next</i>${esc(c.watch)}</span></button>`).join("")}</div>`;
  }
  const WL_HEAT_SIZE = [["cap", "Market cap"], ["vol", "Volume"], ["eq", "Equal"]], WL_HEAT_PER = [["d", "Day", 1], ["w", "Week", 2.5], ["m", "Month", 5]];
  function wlHeatView(rows) {
    const per = WL_HEAT_PER.find((p) => p[0] === wlHeat.period) || WL_HEAT_PER[0]; const val = (x) => (per[0] === "d" ? x.chg : per[0] === "w" ? x.m.w1 : x.m.m1);
    const items = rows.map((x) => ({ it: x, c: val(x), v: wlHeat.size === "cap" ? x.m.cap : wlHeat.size === "vol" ? x.m.vol : 1 })).filter((o) => isNum(o.c));
    const sized = items.filter((o) => isNum(o.v) && o.v > 0), rest = items.length - sized.length;
    const seg = (cur, opts, attr) => opts.map(([k, l]) => `<button type="button" class="${k === cur ? "on" : ""}" ${attr}="${k}" aria-pressed="${k === cur}">${l}</button>`).join("");
    const tiles = (W, H) => ovSquarify(sized.map((o) => ({ ...o, v: Math.sqrt(o.v) })).sort((a, b) => b.v - a.v), W, H).map((o) => { const x = o.it, big = o.w * o.h > W * H * 0.07 && o.w > W * 0.16, tiny = o.w < W * 0.07 || o.h < H * 0.1;
      return `<button type="button" class="ovt ${ovHeatK(o.c / per[2])} ${big ? "big" : tiny ? "tiny" : "mid"} ${x.t === wlSel ? "sel" : ""}" style="left:${((o.x / W) * 100).toFixed(3)}%;top:${((o.y / H) * 100).toFixed(3)}%;width:${((o.w / W) * 100).toFixed(3)}%;height:${((o.h / H) * 100).toFixed(3)}%" data-wl-sel="${esc(x.t)}" title="${esc(x.name || x.t)} · ${fpct(o.c, 1)} · ${isNum(x.m.cap) ? fcap(x.m.cap) : "no market cap"}${isNum(x.m.rvol) ? " · volume " + x.m.rvol.toFixed(1) + "× normal" : ""}" aria-label="${esc(x.t)} ${fpct(o.c, 1)}"><b>${esc(x.t)}</b><span class="num">${fpct(o.c, 1)}</span></button>`; }).join("");
    const note = wlHeat.size === "eq" ? "Every name gets the same size." : `Bigger box = bigger ${wlHeat.size === "cap" ? "company" : "volume today"} (square-root scale, so small names stay readable).${rest ? ` ${rest} ${rest === 1 ? "name has" : "names have"} no ${wlHeat.size === "cap" ? "market cap" : "volume"} figure and ${rest === 1 ? "is" : "are"} left out.` : ""}`;
    return `<div class="wlh"><div class="wlh-tools"><span>Size</span><div class="pz-seg">${seg(wlHeat.size, WL_HEAT_SIZE, "data-wl-hsize")}</div><span>Colour</span><div class="pz-seg">${seg(wlHeat.period, WL_HEAT_PER, "data-wl-hper")}</div></div>
      ${sized.length ? `<div class="ovmap wlh-map">${tiles(1000, 560)}</div><div class="ovmap-key"><span>${esc(note)}</span><div class="ovt-scale">${[["d3", fpct(-2 * per[2], 0)], ["d2", ""], ["d1", ""], ["f0", "flat"], ["u1", ""], ["u2", ""], ["u3", fpct(2 * per[2], 0)]].map(([k, l]) => `<span class="ovt-sw ${k}">${l}</span>`).join("")}</div></div>`
        : `<div class="wl-none">No ${wlHeat.size === "cap" ? "market cap" : "volume"} figures for these names yet. <button type="button" class="lnk" data-wl-hsize="eq">Use equal sizes</button></div>`}</div>`;
  }
  // The chart in the panel: candles, line or area on four timeframes, with volume and the levels the server works out.
  const wlBars = {}; let wlChart = null;
  const WL_TFS = [["15", "15 min"], ["60", "1 hour"], ["D", "Day"], ["W", "Week"]], WL_KINDS = [["candle", "Candles"], ["line", "Line"], ["area", "Area"]];
  function wlChartBox(x, id) {
    if (STATIC_MODE || !window.LightweightCharts) return "";
    const seg = (cur, opts, attr) => opts.map(([k, l]) => `<button type="button" class="${k === cur ? "on" : ""}" ${attr}="${k}" aria-pressed="${k === cur}">${l}</button>`).join("");
    return `<div class="wdc" data-wdc="${esc(x.t)}"><div class="wdc-h"><div class="pz-seg" role="group" aria-label="Timeframe">${seg(wlTf, WL_TFS, "data-wl-tf")}</div><div class="pz-seg" role="group" aria-label="Chart type">${seg(wlKind, WL_KINDS, "data-wl-kind")}</div></div>
      <div class="wdc-plot" role="img" aria-label="${esc(x.t)} price chart"><div class="wdc-sk"></div></div><ul class="wdc-lv"></ul><p class="wdc-note">Yahoo prices, up to 15 minutes delayed.</p></div>`;
  }
  function wlChartKill() { if (wlChart) { try { wlChart.ro.disconnect(); wlChart.chart.remove(); } catch (e) { /* already gone */ } wlChart = null; } }
  async function wlChartMount() {
    wlChartKill(); if (currentView !== "watch") return;
    const box = [...document.querySelectorAll("#app .wdc")].find((el) => el.clientWidth > 0); if (!box) return;
    const t = box.getAttribute("data-wdc"), tf = wlTf, key = t + "|" + tf, plot = box.querySelector(".wdc-plot"), lv = box.querySelector(".wdc-lv");
    let d = wlBars[key]; if (!d || Date.now() - d.at > 60000) {
      try { const res = await api(`/api/oneview-chart/${encodeURIComponent(t)}?tf=${tf}`, { cache: "no-store" }); d = { at: Date.now(), j: res.ok ? await res.json() : { status: "error" } }; } catch (e) { d = { at: Date.now(), j: { status: "error" } }; }
      wlBars[key] = d; }
    if (!plot.isConnected || wlSel !== t || wlTf !== tf) return;                 /* the user moved on while it loaded */
    const j = d.j; if (j.status !== "ok" || !(j.bars || []).length) { plot.innerHTML = `<div class="wdc-msg">${j.status === "no_data" ? `No ${esc((WL_TFS.find((x) => x[0] === tf) || [])[1] || "")} price history for ${esc(t)}.` : "The chart could not load just now. It will try again when you reopen this name."}</div>`; return; }
    plot.innerHTML = "";
    const LW = window.LightweightCharts, up = tok("rise-400"), dn = tok("fall-400");
    const chart = mkChart(LW, plot, { width: plot.clientWidth, height: plot.clientHeight, layout: { background: { color: "transparent" }, textColor: tok("zinc-400"), fontSize: 11 },
      grid: { vertLines: { color: tokA("zinc-0", .03) }, horzLines: { color: tokA("zinc-0", .05) } }, rightPriceScale: { borderColor: tokA("zinc-0", .08) },
      timeScale: { borderColor: tokA("zinc-0", .08), timeVisible: tf === "15" || tf === "60", secondsVisible: false, rightOffset: 3 }, crosshair: { mode: 0 } });
    const last = j.bars[j.bars.length - 1], first = j.bars[0], col = last.c >= first.c ? up : dn;
    const s = wlKind === "line" ? chart.addLineSeries({ color: col, lineWidth: 2, priceLineColor: tok("zinc-400") })
      : wlKind === "area" ? chart.addAreaSeries({ lineColor: col, topColor: tokA(last.c >= first.c ? "rise-400" : "fall-400", .28), bottomColor: tokA(last.c >= first.c ? "rise-400" : "fall-400", 0), lineWidth: 2, priceLineColor: tok("zinc-400") })
      : chart.addCandlestickSeries({ upColor: up, downColor: dn, borderVisible: false, wickUpColor: up, wickDownColor: dn, priceLineColor: tok("zinc-400") });
    s.setData(wlKind === "candle" ? j.bars.map((b) => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })) : j.bars.map((b) => ({ time: b.t, value: b.c })));
    const vol = chart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    vol.setData(j.bars.map((b) => ({ time: b.t, value: b.v, color: b.c >= b.o ? tokA("rise-400", .26) : tokA("fall-400", .26) })));
    const lo = Math.min(...j.bars.slice(-120).map((b) => b.l)), hi = Math.max(...j.bars.slice(-120).map((b) => b.h));
    const levels = (j.levels || []).filter((l) => isNum(l.price) && l.price > lo * 0.97 && l.price < hi * 1.03);
    levels.forEach((l) => s.createPriceLine({ price: l.price, color: /high/i.test(l.name) ? tokA("fall-400", .7) : /low/i.test(l.name) ? tokA("rise-400", .7) : tokA("zinc-400", .8), lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" }));
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, j.bars.length - (tf === "15" ? 78 : tf === "60" ? 70 : tf === "D" ? 120 : 104)), to: j.bars.length + 2 });
    lv.innerHTML = levels.slice().sort((a, b) => Math.abs(a.price - last.c) - Math.abs(b.price - last.c)).slice(0, 4).sort((a, b) => b.price - a.price).map((l) => `<li><i class="${/high/i.test(l.name) ? "r" : /low/i.test(l.name) ? "s" : ""}"></i><span>${esc(l.name)}</span><b class="num">${fnum(l.price)}</b><em class="num ${cls(l.price - last.c)}">${fpct((l.price / last.c - 1) * 100, 1)}</em></li>`).join("");
    const nt = box.querySelector(".wdc-note"); if (nt) nt.textContent = `Yahoo prices, up to 15 minutes delayed. ${levels.length ? `Dashed lines are ${tf === "15" || tf === "60" ? "yesterday's and last week's high, low and close" : tf === "D" ? "last week's and last month's high and low" : "last month's and last year's high and low"}: prices where it turned before, not predictions.` : "No earlier high or low sits inside this view."}`;
    const ro = new ResizeObserver(() => { if (plot.clientWidth) chart.applyOptions({ width: plot.clientWidth, height: plot.clientHeight }); }); ro.observe(plot);
    wlChart = { chart, ro };
  }
  // What the report has on the name besides the reads: earnings, headlines with their source, and the user's own note.
  function wlExtras(x) {
    const s = x.s, nt = wlNotes[x.t] || {};
    const er = x.m.earn != null ? `<div class="wd-earn ${x.m.earn <= 7 ? "warn" : ""}"><span>Next earnings</span><b>${x.m.earn === 0 ? "today" : "in " + x.m.earn + (x.m.earn === 1 ? " day" : " days")}</b>${x.m.earnDate ? `<em>${esc(ovDate(String(x.m.earnDate).slice(0, 10), true))}</em>` : ""}</div>` : "";
    const hl = ((s && s.headlines) || []).filter((h) => h && h.headline).slice(0, 4);
    const news = hl.length ? `<div class="wd-sec wd-news"><h5>Headlines</h5><ul>${hl.map((h) => `<li>${/^https?:\/\//.test(h.url || "") ? `<a href="${esc(h.url)}" target="_blank" rel="noopener">${esc(h.headline)}</a>` : `<span>${esc(h.headline)}</span>`}<em>${esc(h.source || "source not given")}${h.published ? " · " + esc(ovDate(String(h.published).slice(0, 10))) : ""}</em></li>`).join("")}</ul></div>` : "";
    return `${er}${news}<div class="wd-sec wd-notes"><h5>Your notes</h5>
      <label class="wd-lab" for="wdn-${esc(x.t)}">Note</label><textarea id="wdn-${esc(x.t)}" data-wl-note="${esc(x.t)}" rows="3" maxlength="600" placeholder="What you are watching for on ${esc(x.t)}">${esc(nt.note || "")}</textarea>
      <label class="wd-lab" for="wdt-${esc(x.t)}">Tags</label><input id="wdt-${esc(x.t)}" type="text" data-wl-tags="${esc(x.t)}" maxlength="60" placeholder="AI, earnings play, long term" value="${esc(nt.tags || "")}">
      <p class="wd-help">Notes and tags are kept in this browser only.</p></div>`;
  }
  function wlPanel(x, r, id) { return wlDetail(x, r, id); }
  function wlBody(r) {
    const { all, rows } = wlItems(r);
    if (!all.length) return `<div class="wl-empty"><b>Your watchlist is empty</b><p>Type a ticker or company in the box above. Stocks, ETFs and crypto all work.</p><div class="wl-sugg">${["NVDA", "AAPL", "TSLA", "SPY", "AMD", "META"].map((t) => `<button type="button" data-wl-add="${t}">+ ${t}</button>`).join("")}</div></div>`;
    if (!wlSel || !all.some((x) => x.t === wlSel)) wlSel = (rows[0] || all[0]).t;
    const sel = all.find((x) => x.t === wlSel);
    return `${wlSummary(all)}${wlInsights(all)}
      <div class="wl-split">${wlLeftHtml(all, rows)}
        <aside class="wl-detail" aria-live="polite">${wlPanel(sel, r, "d")}</aside>
      </div>`;
  }
  function wlLeftHtml(all, rows) {
    const fcount = (k) => all.filter(WL_TEST[k]).length;
    const filters = WL_FILTERS.filter(([k]) => k === "all" || k === wlFilter || fcount(k) > 0).map(([k, lbl]) => `<button type="button" class="${k === wlFilter ? "on" : ""}" data-wl-filter="${k}" aria-pressed="${k === wlFilter}">${lbl}<i>${fcount(k)}</i></button>`).join("");
    const cols = wlColIds();
    const menu = !wlMenu ? "" : `<div class="wl-menu" role="dialog" aria-label="Columns"><div class="wlm-h"><b>Columns</b><button type="button" class="lnk" data-wl-menu>Done</button></div>
      <div class="wlm-pre"><span>Presets</span>${WL_PRESETS.map(([n], i) => `<button type="button" data-wl-preset="${i}">${n}</button>`).join("")}<button type="button" data-wl-preset="all">Everything</button></div>
      <ul>${[...cols, ...Object.keys(WL_COL).filter((id) => !cols.includes(id))].map((id) => { const c = WL_COL[id], on = cols.includes(id), i = cols.indexOf(id);
        return `<li><label><input type="checkbox" data-wl-colv="${id}" ${on ? "checked" : ""}><span><b>${c.h}</b><i>${esc(c.tip)}</i></span></label>${on ? `<span class="wlm-mv"><button type="button" data-wl-mv="${id}" data-d="-1" ${i === 0 ? "disabled" : ""} aria-label="Move ${c.h} earlier" title="Move earlier">${ICON_UP}</button><button type="button" data-wl-mv="${id}" data-d="1" ${i === cols.length - 1 ? "disabled" : ""} aria-label="Move ${c.h} later" title="Move later">${ICON_DOWN}</button></span>` : ""}</li>`; }).join("")}</ul>
      <p class="wd-help">You can also drag a column heading to move it. Your layout is kept in this browser.</p></div>`;
    const dens = [["compact", "Compact"], ["standard", "Standard"], ["expanded", "Expanded"]].map(([k, l]) => `<button type="button" class="${k === wlDensity ? "on" : ""}" data-wl-dens="${k}" aria-pressed="${k === wlDensity}">${l}</button>`).join("");
    return `<div class="wl-left">
          <div class="wl-tools"><div class="pz-seg wl-filters">${filters}</div>
            <div class="wl-tools-r"><input type="search" class="wl-find" data-wl-find placeholder="Find in this list" value="${esc(wlFind)}" aria-label="Find a name, company or tag in this list">
              <div class="pz-seg" role="group" aria-label="View"><button type="button" class="${wlView === "table" ? "on" : ""}" data-wl-view="table" aria-pressed="${wlView === "table"}">Table</button><button type="button" class="${wlView === "heat" ? "on" : ""}" data-wl-view="heat" aria-pressed="${wlView === "heat"}">Heat map</button></div>
              ${wlView === "table" ? `<div class="pz-seg wl-dens" role="group" aria-label="Row height">${dens}</div><div class="wl-menu-wrap"><button type="button" class="btn sm ghost" data-wl-menu aria-expanded="${wlMenu}">Columns</button>${menu}</div>` : ""}</div></div>
          ${wlView === "heat" ? wlHeatView(rows) : wlGrid(rows)}
        </div>`;
  }
  function secWatchPage(r) {
    const names = Object.keys(lists.lists); const ms = marketStateNow();
    const tabs = names.map((n) => `<button class="ltab ${n === lists.active ? "active" : ""}" data-list="${esc(n)}">${esc(n)}<span class="cnt">${lists.lists[n].length}</span></button>`).join("");
    const st = { pre: ["Pre-market", "pre"], open: ["Regular hours", "on"], post: ["After hours", "pre"], closed: ["Closed", "off"] }[ms] || ["Closed", "off"];
    return `<section class="wl2 wl3">
      <div class="wl-bar">
        <div class="wl-cmd"><div class="wl-lists">${tabs}<button class="ltab ghost" data-newlist title="Create another list">+ New list</button></div>
          <div class="wl-status"><span class="lv-chip ${st[1]}" title="US market session"><i></i>${st[0]}</span><span class="wl-stamp" data-qstamp>${quoteStamp()}</span></div></div>
        <div class="wl-newbar" id="list-new" hidden><input class="wl-newinput" placeholder="Name the list, then press Enter" maxlength="30"><button class="lnk" data-newcancel>cancel</button></div>
        <div class="wl-addrow"><div class="wl-add hud-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><input id="search" type="search" placeholder="Add a ticker or company" autocomplete="off" spellcheck="false" aria-label="Add a ticker to your watchlist"><kbd>/</kbd><div id="search-results" class="search-results" hidden></div></div>
          <span class="wl-saved">${activeList().length} of 40 names · ${user ? "saved to your account" : "kept in this browser"}</span>
          <span class="wl-lists-actions"><button class="lnk" data-renamelist>Rename</button><button class="lnk" data-wl-dup>Duplicate</button><button class="lnk" data-deletelist>Delete</button></span></div>
      </div>
      <div class="wl2-body">${wlBody(r)}</div>
    </section>`;
  }
  function rerenderWatch(focusSel) {
    if (currentView !== "watch" || !report) return;
    const b = $("#app .wl2-body"); if (!b) return;
    const act = document.activeElement;                 /* a refresh that arrives while a note is being typed waits until the field is left */
    if (act && act.matches && act.matches("[data-wl-note],[data-wl-tags]") && b.contains(act)) return;
    if (act && act.matches && act.matches(".wlg-row")) focusSel = true;
    const view = $("#app .view"); const y = view ? view.scrollTop : 0; const wy = window.scrollY; const gw = b.querySelector(".wlg-wrap"), gx = gw ? gw.scrollLeft : 0;
    const fi = document.activeElement && document.activeElement.matches && document.activeElement.matches("[data-wl-find]") ? document.activeElement.selectionStart : null;
    wlChartKill(); b.innerHTML = wlBody(report);
    if (view) view.scrollTop = y; window.scrollTo(0, wy); const gw2 = b.querySelector(".wlg-wrap"); if (gw2) gw2.scrollLeft = gx;
    if (fi != null) { const f = b.querySelector("[data-wl-find]"); if (f) { f.focus({ preventScroll: true }); f.setSelectionRange(fi, fi); } }
    else if (focusSel) { const el = b.querySelector(".wlg-row.on"); if (el) el.focus({ preventScroll: true }); }
    if (matchMedia("(max-width: 900px)").matches && focusSel) { const il = b.querySelector(".wl-inline"); if (il) il.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
    wlChartMount();
  }
  // Fresh quotes: the price cells are patched in place; the rest of the grid follows unless someone is typing, dragging or reading a menu.
  function wlLive() {
    if (currentView !== "watch" || !report || wlMenu || wlDrag) return; const a = document.activeElement;
    if (a && a.matches && a.matches(".wl2 input, .wl2 textarea")) return;
    const b = $("#app .wl2-body"), aside = b && b.querySelector(".wl-detail"); if (!aside || !aside.clientWidth) return;      /* on a phone the open panel sits inside the list: leave it alone */
    wlFlash = {}; activeList().forEach((t) => { const q = Q.map[t]; if (!q || !isNum(q.last)) return; if (isNum(wlLastPx[t]) && q.last !== wlLastPx[t]) wlFlash[t] = q.last > wlLastPx[t] ? "up" : "down"; wlLastPx[t] = q.last; });
    const { all, rows } = wlItems(report), tmp = document.createElement("div"), row = a && a.matches && a.matches(".wlg-row"), gw = b.querySelector(".wlg-wrap"), gx = gw ? gw.scrollLeft : 0;
    tmp.innerHTML = wlSummary(all) + wlInsights(all) + wlLeftHtml(all, rows); wlFlash = {};
    [".wl-sum", ".wl-ins", ".wl-left"].forEach((sel) => { const o = b.querySelector(sel), n = tmp.querySelector(sel); if (o && n) o.replaceWith(n); });
    const gw2 = b.querySelector(".wlg-wrap"); if (gw2) gw2.scrollLeft = gx; if (row) { const el = b.querySelector(".wlg-row.on"); if (el) el.focus({ preventScroll: true }); }
  }
  function duplicateList() {
    const names = Object.keys(lists.lists); if (names.length >= 12) { notice("You can keep up to 12 lists. Delete one before copying another.", true); return; }
    let n = (lists.active + " copy").slice(0, 30), k = 2; while (lists.lists[n]) n = (lists.active.slice(0, 22) + " copy " + k++).slice(0, 30);
    lists.lists[n] = lists.lists[lists.active].slice(); lists.active = n; saveLists(); renderAll();
  }
  let wlDrag = null, wlNoteTimer = null, wlInlineOpen = false;      /* on a phone the panel opens under a name only when it is tapped */
  document.addEventListener("click", (e) => {
    const root = e.target.closest(".wl2"); if (!root) return;
    const rm = e.target.closest("[data-wl-remove]"); if (rm) { e.stopPropagation(); const t = rm.getAttribute("data-wl-remove"); if (t === wlSel) wlSel = null; wlPins = wlPins.filter((p) => p !== t); saveWlUi(); removeTicker(t); return; }
    const pin = e.target.closest("[data-wl-pin]"); if (pin) { e.stopPropagation(); const t = pin.getAttribute("data-wl-pin"); wlPins = wlPins.includes(t) ? wlPins.filter((p) => p !== t) : [...wlPins, t]; saveWlUi(); rerenderWatch(); return; }
    const op = e.target.closest("[data-wl-open]"); if (op) { openDetail(op.getAttribute("data-wl-open")); return; }
    const pg = e.target.closest("[data-wl-page]"); if (pg) { openTicker(pg.getAttribute("data-wl-page")); return; }
    const an = e.target.closest("[data-wl-analyze]"); if (an) { requestAnalysis(an.getAttribute("data-wl-analyze")); rerenderWatch(); return; }
    const hz = e.target.closest("[data-wl-hz]"); if (hz) { setHorizon(hz.getAttribute("data-wl-hz")); return; }
    const fl = e.target.closest("[data-wl-filter]"); if (fl) { wlFilter = fl.getAttribute("data-wl-filter"); if (wlFilter === "all") wlFind = ""; saveWlUi(); rerenderWatch(); return; }
    const add = e.target.closest("[data-wl-add]"); if (add) { addTicker(add.getAttribute("data-wl-add")); return; }
    const so = e.target.closest("[data-wl-sort]"); if (so) { const c = so.getAttribute("data-wl-sort"), k = wlSorts.findIndex(([id]) => id === c), cur = k >= 0 ? wlSorts[k][1] : "", nx = cur === "" ? "desc" : cur === "desc" ? "asc" : "";
      if (e.shiftKey) { if (k >= 0) { if (nx) wlSorts[k][1] = nx; else wlSorts.splice(k, 1); } else wlSorts.push([c, "desc"]); } else wlSorts = nx ? [[c, nx]] : [];
      saveWlUi(); rerenderWatch(); return; }
    if (e.target.closest("[data-wl-sort-clear]")) { wlSorts = []; saveWlUi(); rerenderWatch(); return; }
    const vw = e.target.closest("[data-wl-view]"); if (vw) { wlView = vw.getAttribute("data-wl-view"); wlMenu = false; saveWlUi(); rerenderWatch(); return; }
    const dn = e.target.closest("[data-wl-dens]"); if (dn) { wlDensity = dn.getAttribute("data-wl-dens"); saveWlUi(); rerenderWatch(); return; }
    if (e.target.closest("[data-wl-menu]")) { wlMenu = !wlMenu; rerenderWatch(); const m = $(".wl-menu input"); if (m) m.focus({ preventScroll: true }); return; }
    const mv = e.target.closest("[data-wl-mv]"); if (mv) { const id = mv.getAttribute("data-wl-mv"), d = +mv.getAttribute("data-d"), cols = wlColIds().slice(), i = cols.indexOf(id), j = i + d;
      if (i >= 0 && j >= 0 && j < cols.length) { cols.splice(i, 1); cols.splice(j, 0, id); wlCols = cols; saveWlUi(); rerenderWatch(); const again = $(`[data-wl-mv="${id}"][data-d="${d}"]:not(:disabled)`) || $(`[data-wl-mv="${id}"]:not(:disabled)`); if (again) again.focus({ preventScroll: true }); } return; }
    const pr = e.target.closest("[data-wl-preset]"); if (pr) { const k = pr.getAttribute("data-wl-preset"); wlCols = k === "all" ? Object.keys(WL_COL) : WL_PRESETS[+k][1].slice(); saveWlUi(); rerenderWatch(); const again = $(`[data-wl-preset="${k}"]`); if (again) again.focus({ preventScroll: true }); return; }
    const hs = e.target.closest("[data-wl-hsize]"); if (hs) { wlHeat.size = hs.getAttribute("data-wl-hsize"); saveWlUi(); rerenderWatch(); return; }
    const hp = e.target.closest("[data-wl-hper]"); if (hp) { wlHeat.period = hp.getAttribute("data-wl-hper"); saveWlUi(); rerenderWatch(); return; }
    const tf = e.target.closest("[data-wl-tf]"); if (tf) { wlTf = tf.getAttribute("data-wl-tf"); saveWlUi(); rerenderWatch(); return; }
    const kd = e.target.closest("[data-wl-kind]"); if (kd) { wlKind = kd.getAttribute("data-wl-kind"); saveWlUi(); rerenderWatch(); return; }
    if (e.target.closest("[data-wl-dup]")) { duplicateList(); return; }
    if (wlMenu && !e.target.closest(".wl-menu-wrap")) { wlMenu = false; rerenderWatch(); return; }
    const sel = e.target.closest("[data-wl-sel]"); if (sel && !e.target.closest("a,.wl-inline,textarea,input")) { const t = sel.getAttribute("data-wl-sel"), aside = $("#app .wl-detail"), narrow = !aside || !aside.clientWidth;
      if (narrow) { wlInlineOpen = t === wlSel ? !wlInlineOpen : true; wlSel = t; rerenderWatch(true); } else if (t !== wlSel) { wlSel = t; rerenderWatch(sel.matches(".wlg-row")); } }
  });
  document.addEventListener("change", (e) => { const c = e.target.closest && e.target.closest("[data-wl-colv]"); if (!c) return; const id = c.getAttribute("data-wl-colv"); let cols = wlColIds().slice();
    if (c.checked) { if (!cols.includes(id)) cols.push(id); } else cols = cols.filter((x) => x !== id); wlCols = cols; saveWlUi(); rerenderWatch(); const again = $(`[data-wl-colv="${id}"]`); if (again) again.focus({ preventScroll: true }); });
  document.addEventListener("input", (e) => {
    const f = e.target.closest && e.target.closest("[data-wl-find]"); if (f) { wlFind = f.value; rerenderWatch(); return; }
    const n = e.target.closest && (e.target.closest("[data-wl-note]") || e.target.closest("[data-wl-tags]")); if (!n) return;
    const t = n.getAttribute("data-wl-note") || n.getAttribute("data-wl-tags"), o = wlNotes[t] || (wlNotes[t] = {}); o[n.hasAttribute("data-wl-note") ? "note" : "tags"] = n.value; if (!o.note && !o.tags) delete wlNotes[t];
    clearTimeout(wlNoteTimer); wlNoteTimer = setTimeout(saveWlNotes, 400);
  });
  document.addEventListener("focusout", (e) => { if (e.target.closest && (e.target.closest("[data-wl-note]") || e.target.closest("[data-wl-tags]"))) { saveWlNotes(); setTimeout(() => { const a = document.activeElement; if (!(a && a.matches && a.matches(".wl2 input, .wl2 textarea"))) rerenderWatch(); }, 0); } });
  // Drag a column heading onto another to move it there.
  document.addEventListener("dragstart", (e) => { const h = e.target.closest && e.target.closest("[data-wl-col]"); if (!h) return; wlDrag = h.getAttribute("data-wl-col"); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", wlDrag); } catch (er) { /* Safari */ } h.classList.add("drag"); });
  document.addEventListener("dragover", (e) => { if (!wlDrag) return; const h = e.target.closest && e.target.closest("[data-wl-col]"); if (!h) return; e.preventDefault(); document.querySelectorAll(".wlg-h.over").forEach((el) => el.classList.remove("over")); if (h.getAttribute("data-wl-col") !== wlDrag) h.classList.add("over"); });
  document.addEventListener("drop", (e) => { if (!wlDrag) return; const h = e.target.closest && e.target.closest("[data-wl-col]"); const from = wlDrag; wlDrag = null; if (!h) return; e.preventDefault(); const to = h.getAttribute("data-wl-col"); if (to === from) { rerenderWatch(); return; }
    const cols = wlColIds().filter((c) => c !== from); cols.splice(cols.indexOf(to), 0, from); wlCols = cols; saveWlUi(); rerenderWatch(); });
  document.addEventListener("dragend", () => { if (wlDrag) { wlDrag = null; document.querySelectorAll(".wlg-h.over,.wlg-h.drag").forEach((el) => el.classList.remove("over", "drag")); } });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && wlMenu && currentView === "watch") { wlMenu = false; rerenderWatch(); const b = $("[data-wl-menu]"); if (b) b.focus({ preventScroll: true }); return; }
    if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches(".wlg-hb[role=button]")) { e.preventDefault(); e.target.click(); return; }
    const row = e.target.closest && e.target.closest(".wlg-row[data-wl-sel]"); if (!row || e.target !== row) return;
    const t = row.getAttribute("data-wl-sel");
    if (e.key === "Enter") { e.preventDefault(); openDetail(t); return; }
    if (e.key === "p" || e.key === "P") { e.preventDefault(); wlPins = wlPins.includes(t) ? wlPins.filter((p) => p !== t) : [...wlPins, t]; saveWlUi(); rerenderWatch(true); return; }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
      e.preventDefault(); const rows = [...document.querySelectorAll("#app .wlg-row[data-wl-sel]")]; const i = rows.indexOf(row); const nx = e.key === "Home" ? rows[0] : e.key === "End" ? rows[rows.length - 1] : rows[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (nx && nx !== row) { wlSel = nx.getAttribute("data-wl-sel"); rerenderWatch(true); }
    }
  });
  function watchStrip(r) {
    const tickers = activeList();
    const chips = tickers.map((t) => { const s = stockFor(t); const q = s || (r.lite || {})[t] || {}; const st = s && s.ai && s.ai.stance ? s.ai.stance.choice : null;
      return `<span class="chip-t ${analyzing.has(t) ? "busy" : ""}"><button class="chip-open" data-ticker-page="${esc(t)}" title="Open ${esc(t)}"><i class="st-dot ${st ? ST.cls[st] : "none"}"></i><b>${esc(t)}</b><span class="delta ${cls(qp(t, q).chg)}">${isNum(qp(t, q).chg) ? fpct(qp(t, q).chg, 1) : ""}</span></button><button class="chip-x" data-remove="${esc(t)}" title="Remove ${esc(t)} from your watchlist" aria-label="Remove ${esc(t)}">×</button></span>`; }).join("");
    const names = Object.keys(lists.lists);
    const tabs = names.map((n) => `<button class="ltab ${n === lists.active ? "active" : ""}" data-list="${esc(n)}">${esc(n)}<span class="cnt">${lists.lists[n].length}</span></button>`).join("");
    return `<div class="wl-strip">
      <div class="wl-lists">${tabs}<button class="ltab ghost" data-newlist title="Create another list">+ New list</button><span class="wl-lists-actions"><button class="lnk" data-renamelist>Rename</button><button class="lnk" data-deletelist>Delete</button></span></div>
      <div class="wl-newbar" id="list-new" hidden><input class="wl-newinput" placeholder="Name the list, then press Enter" maxlength="30"><button class="lnk" data-newcancel>cancel</button></div>
      <div class="wl-head"><div><b>${esc(lists.active)}</b><span class="muted"> · ${tickers.length} ${tickers.length === 1 ? "name" : "names"} · ${user ? "saved to your account" : "kept in this browser"}</span></div><span class="muted wl-hint">Type a ticker to add · press × to remove · click a name for its page</span></div>
      <div class="wl-chips">${chips}<div class="wl-add hud-search"><input id="search" type="search" placeholder="Add ticker or company" autocomplete="off" spellcheck="false" aria-label="Add a ticker to your watchlist"><div id="search-results" class="search-results" hidden></div></div></div>
    </div>`;
  }
  function secWorld(r) {
    const W = (r.world || []).filter((x) => isNum(x.last)).map((x) => ({ ...x, chg_pct: qchg(x) }));
    if (!W.length) return "";
    const up = W.filter((x) => (x.chg_pct || 0) > 0.2).length, dn = W.filter((x) => (x.chg_pct || 0) < -0.2).length;
    const asia = W.filter((x) => ["Japan", "Hong Kong", "China", "Korea", "India", "Australia"].includes(x.region)), eu = W.filter((x) => ["UK", "Germany", "Europe"].includes(x.region));
    const tone = (g) => { const u = g.filter((x) => (x.chg_pct || 0) > 0.2).length, d = g.filter((x) => (x.chg_pct || 0) < -0.2).length; return u > d ? "up" : d > u ? "down" : "mixed"; };
    const line = `Asia ${tone(asia)}, Europe ${tone(eu)}: ${up > dn + 2 ? "risk appetite abroad is firm; the US open has a tailwind." : dn > up + 2 ? "selling abroad; expect a defensive US open." : "no lead from abroad; the US sets its own tone."}`;
    return `<section class="world"><h3>Around the world <span class="muted">${esc(line)}</span></h3><div class="world-grid">${W.map((x) => `<div class="wi ${cls(x.chg_pct)}"><span class="wi-r">${esc(x.region)}</span><b>${esc(x.label)}</b><span class="mono">${fnum(x.last, 0)}</span><span class="delta ${cls(x.chg_pct)}">${arrow(x.chg_pct)} ${fpct(x.chg_pct)}</span></div>`).join("")}</div></section>`;
  }
  const INDEX_ETFS = { SPY: "S&P 500", QQQ: "Nasdaq 100", DIA: "Dow 30", IWM: "Small caps" };
  // FIX 3: one source for sector performance. Every "leading" label on the page comes from the top row of this list.
  // The sector list also carries ARK Innovation, high-yield credit, gold and long bonds for the flow gauges. They are not
  // industry groups, so no "leading group" label or industry ranking may pick them.
  const NON_INDUSTRY = new Set(["ARKK", "HYG", "GLD", "TLT"]);
  const industryRows = (r) => ((r.flows || {}).sectors || []).filter((x) => !NON_INDUSTRY.has(x.symbol));
  function sectorRows(r) {
    return industryRows(r).map((x) => ({ ...x, chg: qp(x.symbol, { chg_pct: x.chg_1d, last: x.last }).chg })).filter((x) => isNum(x.chg)).sort((a, b) => b.chg - a.chg);
  }
  function leadingSector(r) { const rows = sectorRows(r); return rows.length ? rows[0] : null; }
  const leaderLabel = (r, fallback) => { const l = leadingSector(r); return l ? `${l.label} (${fpct(l.chg, 1)})` : fallback; };
  // FIX 2: the activity phrase is derived from the same classification as the verdict pill, so the two can never disagree.
  function pressingFor(v, q) {
    const code = v && v.code;
    if (["selling_today", "momentum_down", "drifting_down", "trend_down", "short_setup", "avoid"].includes(code)) return ["sellers pressing", "down"];
    if (["buying_today", "momentum_up", "drifting_up", "pullback_in_uptrend", "trend_up", "buy_now", "buy_the_dip"].includes(code)) return ["buyers pressing", "up"];
    if (code) return ["two-way", "flat"];
    const d = q && q.direction;                        // no verdict at all: fall back to the scanner's direction
    return d === "up" ? ["buyers pressing", "up"] : d === "down" ? ["sellers pressing", "down"] : ["two-way", "flat"];
  }
  // The short-term "who is in control" read follows the card's verdict: when the latest candles lean the other way it is
  // named as a pullback or bounce inside the verdict's move, never as a second, opposite call on the same card.
  function paControl(s) {
    const c = s && s.ai && s.ai.price_action && s.ai.price_action.choice; if (!c) return null;
    const v = verdictFor(s), side = v && v.code ? pressingFor(v, null)[1] : null, cs = { buyers_in_control: "up", sellers_in_control: "down" }[c];
    if ((side === "up" || side === "down") && cs && cs !== side)
      return side === "up" ? ["Pullback in the up move", "Sellers have the latest candles, against the card's up verdict: so far a pullback inside the move."]
                           : ["Bounce in the down move", "Buyers have the latest candles, against the card's down verdict: so far a bounce inside the move."];
    return [pretty(c), PA.control[c] || ""];
  }
  const bigCap = (t, r) => { const s = stockFor(t); if (s && isNum((s.fundamentals || {}).market_cap)) return s.fundamentals.market_cap >= 10e9; const q = (r.lite || {})[t]; return !!(q && isNum(q.avg_dollar_volume) && q.avg_dollar_volume >= 1e9 && q.kind !== "ETF"); };
  const flowOf = (t, r) => { const q = Q.map[t] || {}; if (isNum(q.rvol)) return q; const l = ((r.lite || {})[t] || {}).scan; return l ? { rvol: l.rvol_tod, above_vwap: l.above_vwap, score: l.score, direction: l.direction } : {}; };
  function secBigMoney(r) {
    const sectors = sectorRows(r);
    const idx = Object.keys(INDEX_ETFS).map((t) => { const q = qp(t, (r.lite || {})[t] || (r.indices || []).find((i) => i.symbol === t)); const f = flowOf(t, r); return { t, q, f }; }).filter((x) => isNum(x.q.last));
    const tile = (x) => { const busy = isNum(x.f.rvol) ? (x.f.rvol >= 1.5 ? "up" : x.f.rvol <= 0.7 ? "down" : "flat") : "flat";
      const act = isNum(x.f.rvol) ? `<b class="${busy}">${x.f.rvol.toFixed(1)}×</b> the usual activity` : '<span class="muted">activity n/a</span>';
      const side = x.f.above_vwap == null ? "" : x.f.above_vwap ? '<span class="up">holding above the day\'s average price</span>' : '<span class="down">below the day\'s average price</span>';
      return `<div class="bm-tile ${cls(x.q.chg)}" data-ticker-page="${esc(x.t)}"><div class="bm-h"><b>${tlogo(x.t, "sm")}${esc(x.t)}</b><span class="muted">${INDEX_ETFS[x.t]}</span></div>${priceHtml(x.t, null)}<div class="bm-act">${act}</div><div class="bm-side">${side}</div></div>`; };
    const large = Object.entries(Q.map).filter(([t, q]) => bigCap(t, r) && isNum(q.rvol) && q.rvol >= 1.3 && isNum(q.last)).map(([t, q]) => ({ t, q })).sort((a, b) => (b.q.dollar_vol || 0) - (a.q.dollar_vol || 0) || b.q.rvol - a.q.rvol).slice(0, 8);
    const nm = (t) => { const s = stockFor(t); return (s && s.name) || ((r.lite || {})[t] || {}).name || ""; };
    const rows = large.slice(0, 6).map(({ t, q }) => { const v = verdictFor(stockFor(t)); return `<tr class="clickable" data-ticker-page="${esc(t)}"><td class="sym">${tlogo(t)}<b>${esc(t)}</b><div class="meta2">${esc(nm(t))}</div></td><td class="num">${priceHtml(t, null)}</td><td class="num"><b>${isNum(q.dollar_vol) ? fcap(q.dollar_vol) : "n/a"}</b><div class="meta2">traded today</div></td><td class="num"><b class="${q.rvol >= 2 ? "up" : ""}">${q.rvol.toFixed(1)}×</b><div class="meta2 ${pressingFor(v, q)[1]}">${pressingFor(v, q)[0]}</div></td><td>${v ? `<span class="pill ${v.cls}">${v.word}</span>` : '<span class="muted">not analysed</span>'}</td></tr>`; }).join("");
    const mx = Math.max(0.1, ...sectors.map((x) => Math.abs(x.chg)));
    const lead = sectors[0], lag = sectors[sectors.length - 1];
    const secLine = lead && lag && Math.abs(lead.chg) >= 0.15 ? `${esc(lead.label)} is the strongest group (${fpct(lead.chg, 1)}), ${esc(lag.label)} the weakest (${fpct(lag.chg, 1)}).` : sectors.length ? "No sector stands out yet: every group is within a fraction of a percent." : "";
    const bars = sectors.map((x) => `<div class="tb" data-ticker-page="${esc(x.symbol)}"><span class="tb-l">${esc(x.label)}</span><span class="tb-bar"><i class="${cls(x.chg)}" style="width:${(Math.abs(x.chg) / mx * 100).toFixed(0)}%"></i></span><span class="mono ${cls(x.chg)}">${fpct(x.chg, 1)}</span></div>`).join("");
    const stamp = `<span class="muted" data-qstamp>${quoteStamp()}</span>`;
    return `<section class="bigmoney"><h3>Where the big money is moving ${stamp}</h3>
      ${explain("The four funds below are where most professional money trades. When one trades far more than usual for the time of day, big players are moving. Below them: the largest companies trading unusually heavily right now, and which industry groups lead or lag.")}
      <div class="bm-grid">${idx.map(tile).join("") || '<div class="muted">Index quotes are not in this build.</div>'}</div>
      <div class="bm-two"><div><h4>Large companies with unusual activity ${large.length ? "" : '<span class="muted">none right now</span>'}</h4>${large.length ? `<table class="tbl bm-tbl"><thead><tr><th>Name</th><th>Price</th><th>Dollars</th><th>Activity</th><th>Read</th></tr></thead><tbody>${rows}</tbody></table>` : `<div class="empty">${Q.liveAt ? "No large company is trading unusually heavily right now. Quiet tape among the big names." : "The minute-by-minute scan has not reported yet; this fills in shortly after the app connects."}</div>`}</div>
      <div><h4>Industry groups today</h4><div class="meta2" style="margin-bottom:6px">${secLine}</div><div class="tb-list">${bars || '<span class="muted">no sector data</span>'}</div></div></div>
    </section>`;
  }
  let brief = null;                     // {date, briefs: {morning, midday, close}}
  async function pollBrief() {
    if (STATIC_MODE) return;
    try { const res = await api("/api/brief", { cache: "no-store" }); if (!res.ok) return; const j = await res.json(); const sig = j.status === "ok" ? Object.values(j.briefs || {}).map((b) => b.generated_at).join("|") : ""; if (j.status === "ok" && (!brief || brief.sig !== sig)) { brief = j; brief.sig = sig; if (onFeedView() && report) { const el = $(".briefs"); const tmp = document.createElement("div"); tmp.innerHTML = secBrief(report); if (el) el.replaceWith(tmp.firstElementChild); /* the Overview stays simple: briefings live in Live > Intraday view */ refreshPulse("levels"); ovLive(); wireStocks(); jumpToBrief(); } } } catch (e) { /* server restarting */ }
  }
  const BRIEF_MOVE = { push_higher: ["Pointing higher", "up"], pullback_then_higher: ["Stretched: a dip first is likelier", "flat"], range_bound: ["Range-bound", "flat"], break_lower: ["At risk of breaking lower", "down"], rebound: ["Set up for a rebound", "up2"] };
  const BRIEF_DRIVER = { momentum: "rising averages and higher highs", overbought: "overbought on the 1-hour chart", resistance_overhead: "resistance right overhead", support_nearby: "support close underneath", trend_intact: "the trend held through the last dip", trend_broken: "the trend broke" };
  const BRIEF_SLOTS = [["morning", "Morning briefing", "07:00"], ["direction", "Intraday direction", "every 15 min"], ["close", "After the close", "16:30"]];
  let direction = null;
  async function pollDirection() {
    if (STATIC_MODE) return;
    try { const res = await api("/api/direction", { cache: "no-store" }); if (!res.ok) return; direction = await res.json();
      lvSwap();
      if (onFeedView() && report) { const el = $('[data-brief-slot="direction"]'); if (el) { const tmp = document.createElement("div"); tmp.innerHTML = directionCard(); el.replaceWith(tmp.firstElementChild); wireStocks(); } } } catch (e) { /* server restarting */ }
  }
  const DIR = { higher: ["Higher into the close", "up"], lower: ["Lower into the close", "down"], sideways: ["Sideways into the close", "flat"] };
  const DIR_DRIVER = { trend_and_vwap: "price is on the same side of the day's average price as the 1-hour trend", level_break: "a level just gave way", level_hold: "a level held on the test", exhaustion: "the move is stretched and stalling", sentiment: "the crowd's mood is the deciding factor", no_edge: "nothing clear, so sideways is the honest read" };
  function directionCardText() {
    const d = direction; const open = briefOpen === "direction";
    if (!d || d.status !== "ok" || !d.latest) return `<article class="bcard pending" data-brief-slot="direction"><div class="bcard-h"><b>Intraday direction</b><span class="muted">every 15 min</span></div><div class="muted">${d && d.market_state === "open" ? "First read of the session arrives within 15 minutes." : "Runs every 15 minutes while the market is open (09:30 to 16:00 ET): technicals plus the crowd's mood, scored after the close."}</div></article>`;
    const L = d.latest, f = L.facts || {}, sp = f.spy || {}, qq = f.qqq || {}, sm = f.sentiment || {};
    const m = DIR[L.expected] || ["No read", "flat"];
    const facts = f.spy ? `<div class="meta2">SPY ${fnum(sp.last)} · ${sp.above_vwap == null ? "" : sp.above_vwap ? "above" : "below"} the day's average price · ${isNum(sp.range_pos) ? Math.round(sp.range_pos * 100) + "% of the day's range" : ""} · 1-hour RSI ${fnum((sp.hourly || {}).rsi_1h, 0)}</div><div class="meta2">QQQ ${fnum(qq.last)} · ${qq.above_vwap == null ? "" : qq.above_vwap ? "above" : "below"} the day's average price · RSI ${fnum((qq.hourly || {}).rsi_1h, 0)}${isNum(f.breadth_pct_above_20d) ? ` · breadth ${f.breadth_pct_above_20d}% above the 20-day` : ""}</div><div class="meta2">Mood: Reddit on SPY ${esc(sm.reddit_spy || "none")}, on QQQ ${esc(sm.reddit_qqq || "none")}${sm.stocktwits_spy && sm.stocktwits_spy.label ? ` · StockTwits on SPY ${esc(String(sm.stocktwits_spy.label).toLowerCase().replace(/_/g, " "))} (${sm.stocktwits_spy.score_0_100}/100)` : ""} · the President's recent posts ${esc(sm.trump_lean_recent || "none")}</div>` : "";
    const strip = (d.today || []).map((r) => { const k = DIR[r.expected] ? DIR[r.expected][1] : "flat"; const t = new Date(r.ts * 1000).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false }); return `<span class="dir-dot ${k} ${r.hit === 1 ? "hit" : r.hit === 0 ? "miss" : ""}" title="${t} ET: ${r.expected || "n/a"}${r.hit == null ? "" : r.hit ? " · hit" : " · miss"}">${r.expected === "higher" ? "▲" : r.expected === "lower" ? "▼" : "▬"}</span>`; }).join("");
    const st = (d.stats || {}).totals || {};
    const scoredToday = (d.today || []).filter((r) => r.hit != null); const hitsToday = scoredToday.filter((r) => r.hit === 1).length;
    const verdict = d.market_state !== "open" && scoredToday.length ? `<div class="day-verdict"><b>Day verdict</b> ${hitsToday} of ${scoredToday.length} reads right (${Math.round(hitsToday / scoredToday.length * 100)}%). ${hitsToday / scoredToday.length >= 0.6 ? "The desk read the tape well today." : hitsToday / scoredToday.length >= 0.4 ? "A mixed day: the tape flipped on the desk more than once." : "The desk was wrong-footed today; the reads are logged for the model to learn from."}</div>` : "";
    return `<article class="bcard ${open ? "open" : ""}" data-brief-slot="direction">
      <div class="bcard-h"><b>Intraday direction</b><span class="muted">${esc((L.at || "").slice(11, 16))} ET · ${d.market_state === "open" ? (isNum(d.next_in_s) ? `next in ${Math.ceil(d.next_in_s / 60)} min` : "live") : "last read of the session"}</span></div>
      <div class="bc-idx"><span class="pill ${m[1]}">${m[0]}</span> ${convTag(L.confidence)}${user && user.role === "admin" ? ` <a class="lnk small" href="#view=check" data-view-link="check">today's reads →</a>` : ""}${L.source === "rules" ? ` <span class="src-badge" title="The model read service was unavailable, so this read comes from OneView's backup rules (same facts, fixed rules, conviction capped at MED).">backup read</span>` : ""}<div class="meta2">${L.driver ? "Mainly " + (DIR_DRIVER[L.driver] || pretty(L.driver)) + "." : ""}</div></div>
      ${facts}
      <div class="dir-strip">${strip || '<span class="muted">no reads yet today</span>'}</div>
      ${verdict}
      <div class="bc-more"><div class="meta2">Every 15 minutes during the regular session the desk reads SPY and QQQ against the day's average price, the day's range, the 1-hour trend, RSI and levels, plus the crowd's mood, and says which way the market is likelier to go into the close. After the close each read is scored against where SPY actually finished. ${isNum(st.scored) && st.scored ? `Last 30 days: ${st.hits || 0} of ${st.scored} reads right (${Math.round((st.hits || 0) / st.scored * 100)}%).` : "Scores appear after the first close."} Monitoring only, not advice.</div></div>
      <button type="button" class="lnk bc-toggle" data-brief-toggle="direction">${open ? "less" : "more"}</button>
    </article>`;
  }
  let briefOpen = null;
  function jumpToBrief() {                       // email link "#view=home&brief=1": open the morning card and bring it into view
    let want = /brief=1/.test(location.hash); try { if (sessionStorage.getItem("mu-open-brief") === "1") { want = true; } } catch (e) {}
    if (!want) return;
    try { sessionStorage.removeItem("mu-open-brief"); } catch (e) {}
    if (currentView === "home") { try { sessionStorage.setItem("mu-open-brief", "1"); } catch (e) {} switchView("liveview"); return; }   // the briefings live in Live > Intraday view now
    const el = $(".briefs"); if (!el) return;
    briefOpen = "morning"; const d = el.querySelector('[data-brief-slot="morning"]'); if (d) d.classList.add("open");
    el.scrollIntoView({ block: "start", behavior: "smooth" });
    try { history.replaceState(null, "", "#view=" + currentView); } catch (e) {}
  }
  function briefCardText(b, slot, label, at, today) {
    if (!b) return `<article class="bcard pending" data-brief-slot="${slot}"><div class="bcard-h"><b>${label}</b><span class="muted">${at} ET</span></div><div class="muted">${slot === "morning" ? "Arrives at 07:00 every day." : slot === "midday" ? "Arrives at 13:00 on market days." : "Arrives after the close on market days."}</div></article>`;
    const tape = Object.fromEntries((b.tape || []).map((x) => [x.symbol, x]));
    const y = b.yields || {};
    const chip = (l, v) => `<span class="bc-chip"><i>${esc(l)}</i>${v}</span>`;
    const tp = (sym, l) => { const x = tape[sym]; return x && isNum(x.chg_pct) ? chip(l, `<b class="${cls(x.chg_pct)}">${fpct(x.chg_pct, 1)}</b>`) : ""; };
    const ses = b.session || {}; const sidx = Object.fromEntries((ses.indexes || []).map((x) => [x.symbol, x]));
    const chips = slot === "morning"
      ? [tp("ES=F", "S&P fut"), tp("NQ=F", "Nasdaq fut"), tp("CL=F", "Oil"), tp("GC=F", "Gold"), tp("BTC-USD", "BTC"), isNum(y["10y"]) ? chip("10-yr", `<b>${fnum(y["10y"], 2)}%</b>`) : "", isNum(y["5y"]) ? chip("5-yr", `<b>${fnum(y["5y"], 2)}%</b>`) : ""].join("")
      : [["SPY", "S&P 500"], ["QQQ", "Nasdaq 100"], ["IWM", "Small caps"]].map(([k, l]) => sidx[k] && isNum(sidx[k].chg_pct) ? chip(l, `<b class="${cls(sidx[k].chg_pct)}">${fpct(sidx[k].chg_pct, 1)}</b>`) : "").join("") + tp("CL=F", "Oil") + tp("GC=F", "Gold") + tp("BTC-USD", "BTC");
    const idx = ["SPY", "QQQ"].map((sym) => { const x = (b.indexes || {})[sym]; if (!x) return ""; const a = (x.ai || {}).next_move; const mv = a ? BRIEF_MOVE[a.choice] : null; const dr = (x.ai || {}).driver; const pl = x.plan || {};
      const plan = slot === "morning" && (pl.see || []).length ? `<div class="bc-plan"><div><i>What we see:</i> ${esc(pl.see.join("; "))}.</div>${pl.shape ? `<div><i>Next 1 to 4 hours:</i> ${esc(pl.shape)}.</div>` : ""}${(pl.levels || []).length ? `<ul>${pl.levels.slice(0, 4).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}</div>` : "";
      return `<div class="bc-idx"><b>${sym}</b> ${mv ? `<span class="pill ${mv[1]}">${mv[0]}</span> ${convTag(a.confidence)}` : '<span class="muted">no read</span>'}<div class="meta2">${dr ? "Mainly " + (BRIEF_DRIVER[dr.choice] || pretty(dr.choice)) + " · " : ""}RSI ${fnum(x.rsi_1h, 0)} · support ${fnum(x.nearest_support)} · resistance ${fnum(x.nearest_resistance)}</div>${plan}</div>`; }).join("");
    const mega = (b.mega || []).slice(0, 8).map((m) => `<span class="bf-mega" data-ticker-page="${esc(m.ticker)}"><b>${tlogo(m.ticker, "sm")}${esc(m.ticker)}</b><span class="delta ${cls(m.chg_pct)}">${fpct(m.chg_pct, 1)}</span></span>`).join("");
    const movers = (ses.movers || []).slice(0, 5).map((m) => `<span class="bf-mega" data-ticker-page="${esc(m.ticker)}"><b>${tlogo(m.ticker, "sm")}${esc(m.ticker)}</b><span class="delta ${cls(m.chg_pct)}">${fpct(m.chg_pct, 1)}</span>${m.read ? `<i>${esc(m.read.toLowerCase())}</i>` : ""}</span>`).join("");
    const sectors = (ses.leaders || []).length ? `<div class="meta2">Leading: ${ses.leaders.map((x) => `${esc(x.label)} ${fpct(x.chg_pct, 1)}`).join(", ")} · Lagging: ${(ses.laggards || []).map((x) => `${esc(x.label)} ${fpct(x.chg_pct, 1)}`).join(", ")}</div>` : "";
    const trump = (b.trump || []).map((p) => { const a = p.ai || {}; const d = a.direction ? TP.dir[a.direction.choice] : null; return `<li><span class="pill ${d ? d[1] : "flat"}">${d ? d[0] : "read"}</span> ${esc(p.text.slice(0, 140))}${p.text.length > 140 ? "…" : ""} ${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">open</a>` : ""}</li>`; }).join("");
    const ev = (b.events || []).slice(0, 4).map((c) => `<li><samp>${esc(c.time_et)}</samp> ${esc(c.title)}</li>`).join("");
    const open = briefOpen === slot;
    let share = "";
    if (slot === "morning") {                          // FIX 4: plain-text summary for WhatsApp, morning briefing only
      const lv = ["SPY", "QQQ"].map((sym) => { const x = (b.indexes || {})[sym]; if (!x) return null; const a = (x.ai || {}).next_move; return `${sym} ${fnum(x.last)} · support ${fnum(x.nearest_support)} · resistance ${fnum(x.nearest_resistance)}${a && BRIEF_MOVE[a.choice] ? " · " + BRIEF_MOVE[a.choice][0].toLowerCase() : ""}`; }).filter(Boolean);
      const mv = (b.mega || []).filter((m) => isNum(m.chg_pct)).sort((a, c) => Math.abs(c.chg_pct) - Math.abs(a.chg_pct)).slice(0, 4).map((m) => `${m.ticker} ${fpct(m.chg_pct, 1)}`);
      const text = [`OneView morning briefing · ${b.date || ""}`, "", b.summary || "", "", "Key levels:", ...lv, mv.length ? "" : null, mv.length ? "Notable movers: " + mv.join(", ") : null, "", "Full briefing: " + (APP_URL || location.origin + location.pathname) + "#view=home&brief=1", "", "Information only, not financial advice."].filter((x) => x !== null).join("\n");
      share = `<a class="lnk bc-share" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener" title="Share this briefing on WhatsApp">Share on WhatsApp</a>`;
    }
    return `<article class="bcard ${open ? "open" : ""}" data-brief-slot="${slot}">
      <div class="bcard-h"><b>${label}</b><span class="muted">${esc((b.generated_at || "").slice(11, 16))} ET${today ? "" : " · " + esc(b.date || "")}</span></div>
      <p class="bc-summary">${esc(b.summary || "")}</p>
      <div class="bc-chips">${chips}</div>
      <div class="bc-idx-row">${idx}</div>
      ${slot === "close" && b.scorecard ? (() => { const sc = b.scorecard; const mm = sc.morning_call ? (BRIEF_MOVE[sc.morning_call] || [pretty(sc.morning_call), "flat"])[0] : null; return `<div class="scorecard"><div class="sc-h">Scorecard <span class="muted">expectation vs what the market did</span></div>
        <div class="scr-row"><span>Intraday reads</span><b>${sc.scored ? `${sc.hits} of ${sc.scored} right · ${sc.hit_rate}%` : (sc.reads ? "not scored" : "none today")}</b></div>
        <div class="scr-row"><span>Morning call on SPY</span><b>${mm ? `${mm} → SPY ${fpct(sc.spy_day_pct, 2)} · ${sc.morning_hit === 1 ? '<i class="up">hit</i>' : sc.morning_hit === 0 ? '<i class="down">miss</i>' : "no direction"}` : "no call"}</b></div>
        <div class="dir-strip">${(sc.timeline || []).map((r) => `<span class="dir-dot ${DIR[r.expected] ? DIR[r.expected][1] : "flat"} ${r.hit === 1 ? "hit" : r.hit === 0 ? "miss" : ""}" title="${new Date(r.at * 1000).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false })} ET: ${r.expected}, SPY then ${fpct(r.move_spy_pct, 2)} to the close">${r.expected === "higher" ? "▲" : r.expected === "lower" ? "▼" : "▬"}</span>`).join("")}</div>
        <div class="meta2">${esc(sc.how || "")}</div></div>`; })() : ""}
      <div class="bc-more">
        ${slot === "morning" ? `<h5>Mega caps overnight</h5><div class="bf-megas">${mega || '<span class="muted">no quotes</span>'}</div>` : `<h5>Biggest moves</h5><div class="bf-megas">${movers || '<span class="muted">none</span>'}</div>${sectors}`}
        ${trump ? `<h5>The President, market-relevant</h5><ul class="bf-list">${trump}</ul>` : ""}
        ${ev ? `<h5>${slot === "close" ? "Tomorrow" : "Today"}</h5><ul class="bf-list">${ev}</ul>` : ""}
        <div class="meta2">${esc(b.note || "")}</div>
      </div>
      <div class="bc-actions"><button type="button" class="lnk bc-toggle" data-brief-toggle="${slot}">${open ? "less" : "more"}</button>${share}</div>
    </article>`;
  }
  // ======================= THE DAY IN PICTURES: morning, during the day, after the close =======================
  // Each card leads with one plain verdict and draws the numbers; the written briefing sits behind "Read the full text".
  const DB_ICO = {
    up: '<svg viewBox="0 0 24 24"><path d="M5 17 12 7l7 10z"/></svg>', down: '<svg viewBox="0 0 24 24"><path d="M5 7l7 10 7-10z"/></svg>', flat: '<svg viewBox="0 0 24 24"><path d="M5 10.5h14v3H5z"/></svg>',
    sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>',
    pulse: '<svg viewBox="0 0 24 24"><path d="M3 12h4l2.5-6 4 12 2.5-6H21"/></svg>',
    moon: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
    oil: '<svg viewBox="0 0 24 24"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/></svg>',
    gold: '<svg viewBox="0 0 24 24"><path d="M8 9h8l2.5 6h-13zM3 21l2-5h6l2 5zM13 21l1.3-3.2"/><path d="M11 21h10l-2-5h-5"/></svg>',
    btc: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 7.500h4a2 2 0 0 1 0 4.500h-4zM9.5 12h4.500a2.2 2.2 0 0 1 0 4.500H9.500zM9.5 7.500v9M11 6v1.500M13 6v1.500M11 16.500V18M13 16.500V18"/></svg>',
    fear: '<svg viewBox="0 0 24 24"><path d="M4 16a8 8 0 0 1 16 0"/><path d="m12 16 4-5"/></svg>',
    chart: '<svg viewBox="0 0 24 24"><path d="M4 19V5M4 19h16M8 15l3-4 3 2 4-6"/></svg>',
    chip: '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/></svg>',
    rate: '<svg viewBox="0 0 24 24"><path d="M6 18 18 6"/><circle cx="7.5" cy="7.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.500L19 7.5"/></svg>', cross: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  };
  const dbIco = (k, c) => `<span class="db-ico ${c || ""}">${DB_ICO[k] || ""}</span>`;
  const DB_MOVE = { push_higher: ["Likely to keep rising", "up"], pullback_then_higher: ["Ran hot: a dip first is likely", "flat"], range_bound: ["Likely to move sideways", "flat"], break_lower: ["At risk of falling", "down"], rebound: ["Could bounce back", "up"] };
  const DB_DIR = { higher: ["Leaning higher", "up"], lower: ["Leaning lower", "down"], sideways: ["Going sideways", "flat"] };
  // one row per market: a bar growing right (green) or left (red) from a centre line
  function dbBars(rows) {
    rows = rows.filter((x) => x && isNum(x.v)); if (!rows.length) return "";
    const cap = Math.max(0.6, ...rows.filter((x) => !x.clamp).map((x) => Math.abs(x.v)));
    return `<div class="db-bars">${rows.map((x) => { const w = Math.max(3, Math.min(100, Math.abs(x.v) / cap * 100)); const k = cls(x.v);
      return `<div class="db-bar"><span class="db-bl">${x.ico || ""}<b>${esc(x.l)}</b></span><span class="db-track"><i class="${k === "flat" ? "flat" : (k === "up" ? "r " : "l ") + (x.inv ? cls(x.v, true) : k)}" style="width:${(k === "flat" ? 3 : w / 2).toFixed(1)}%"></i></span><span class="db-bv ${x.inv ? cls(x.v, true) : k}">${fpct(x.v, 1)}</span></div>`; }).join("")}</div>`;
  }
  // where the price sits between the nearest floor and ceiling
  function dbLadder(sym, name, x) {
    if (!x || !isNum(x.last) || (!isNum(x.nearest_support) && !isNum(x.nearest_resistance))) return "";
    const noHi = !isNum(x.nearest_resistance), noLo = !isNum(x.nearest_support);                 // at a fresh high there is no ceiling above (and the reverse at a fresh low)
    const lo = noLo ? Math.min(x.last, x.nearest_resistance * 0.97) : x.nearest_support, hi = noHi ? Math.max(x.last, x.nearest_support * 1.03) : x.nearest_resistance;
    if (hi <= lo) return ""; const pos = Math.max(0, Math.min(1, (x.last - lo) / (hi - lo)));
    const a = (x.ai || {}).next_move; const mv = a ? DB_MOVE[a.choice] : null;
    return `<div class="db-ladder"><div class="db-lh"><b>${tlogo(sym, "sm")}${esc(name)}</b>${mv ? `<span class="db-tag ${mv[1]}">${dbIco(mv[1])}${mv[0]}</span>` : ""}</div>
      <div class="db-ltrack"><i style="left:${(8 + pos * 84).toFixed(1)}%"><em>${fnum(x.last)}</em></i></div>
      <div class="db-lends"><span><small>Floor</small>${noLo ? "none below" : fnum(lo)}</span><span><small>Ceiling</small>${noHi ? "none: new high" : fnum(hi)}</span></div></div>`;
  }
  const dbTiles = (list) => list.filter((m) => m && isNum(m.chg_pct)).map((m) => { const k = cls(m.chg_pct); const a = Math.min(1, Math.abs(m.chg_pct) / 4);
    return `<span class="db-tile ${k}" style="--a:${(0.1 + a * 0.3).toFixed(2)}" data-ticker-page="${esc(m.ticker)}" title="${esc(m.name || m.ticker)}">${tlogo(m.ticker, "sm")}<span><b>${esc(m.ticker)}</b><i>${fpct(m.chg_pct, 1)}</i></span></span>`; }).join("");
  // share right as a ring
  function dbRing(hits, n, word) {
    if (!n) return ""; const f = hits / n, c = 2 * Math.PI * 15;
    return `<div class="db-ring"><svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="15" class="t"/><circle cx="20" cy="20" r="15" class="f ${f >= 0.6 ? "up" : f >= 0.4 ? "flat" : "down"}" stroke-dasharray="${(c * f).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 20 20)"/></svg><span><b>${Math.round(f * 100)}%</b><small>${hits} of ${n} ${word}</small></span></div>`;
  }
  // the session drawn as a line, with one marker per 15-minute read
  function dbDayChart(rows) {
    rows = (rows || []).filter((r) => isNum(r.spy) && isNum(r.ts)); if (rows.length < 2) return "";
    const first = rows[0]; const hm = etTime(first.ts).split(":").map(Number); const open = first.ts - ((hm[0] * 60 + hm[1]) - 570) * 60, close = open + 390 * 60;
    const pts = rows.map((r) => [r.ts, r.spy]); const end = rows[rows.length - 1].close_spy; if (isNum(end)) pts.push([close, end]);
    const W = 340, H = 132, L = 6, R = 6, T = 14, B = 20;
    let lo = Math.min(...pts.map((q) => q[1])), hi = Math.max(...pts.map((q) => q[1])); const pad = (hi - lo) * 0.18 || 1; lo -= pad; hi += pad;
    const X = (t) => L + Math.max(0, Math.min(1, (t - open) / (close - open))) * (W - L - R), Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const d = pts.map((q, i) => (i ? "L" : "M") + X(q[0]).toFixed(1) + " " + Y(q[1]).toFixed(1)).join(" ");
    const up = pts[pts.length - 1][1] >= pts[0][1]; const k = up ? "up" : "down";
    const area = d + ` L${X(pts[pts.length - 1][0]).toFixed(1)} ${H - B} L${X(pts[0][0]).toFixed(1)} ${H - B} Z`;
    const marks = rows.map((r) => { const x = X(r.ts), y = Y(r.spy); const e = r.expected; const c = e === "higher" ? "up" : e === "lower" ? "down" : "flat"; const st = r.hit === 1 ? "hit" : r.hit === 0 ? "miss" : "";
      const shape = e === "higher" ? `<path d="M${x - 4} ${y - 5}h8l-4 -7z"/>` : e === "lower" ? `<path d="M${x - 4} ${y + 5}h8l-4 7z"/>` : `<rect x="${x - 4}" y="${y - 9.5}" width="8" height="3" rx="1"/>`;
      return `<g class="m ${c} ${st}"><title>${etTime(r.ts)} ET: expected ${esc(e || "no read")}${r.hit == null ? "" : r.hit ? ", turned out right" : ", turned out wrong"}</title>${shape}</g>`; }).join("");
    const ticks = [[570, "9:30"], [720, "12:00"], [840, "2:00"], [960, "4:00"]].map(([m, l], i, arr) => `<text x="${X(open + (m - 570) * 60).toFixed(1)}" y="${H - 5}" text-anchor="${i === 0 ? "start" : i === arr.length - 1 ? "end" : "middle"}">${l}</text>`).join("");
    const chg = (pts[pts.length - 1][1] / pts[0][1] - 1) * 100;
    return `<div class="db-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="S&P 500 through the session with a marker at each 15-minute read"><defs><linearGradient id="dbg-${k}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${up ? "#3DDC97" : "#FF6B85"}" stop-opacity=".3"/><stop offset="1" stop-color="${up ? "#3DDC97" : "#FF6B85"}" stop-opacity="0"/></linearGradient></defs>
      <line class="base" x1="${L}" x2="${W - R}" y1="${Y(pts[0][1]).toFixed(1)}" y2="${Y(pts[0][1]).toFixed(1)}"/><g class="${k}"><path class="area" d="${area}" fill="url(#dbg-${k})"/><path class="ln" d="${d}"/><circle cx="${X(pts[pts.length - 1][0]).toFixed(1)}" cy="${Y(pts[pts.length - 1][1]).toFixed(1)}" r="3.2" class="dot"/></g>${marks}${ticks}</svg>
      <div class="db-cfoot"><span><b class="${k}">${fpct(chg, 1)}</b> S&amp;P 500 since the first read</span><span class="db-key"><i class="up">▲</i>expected up <i class="down">▼</i>down <i class="flat">▬</i>sideways · bright = turned out right</span></div></div>`;
  }
  const dbHead = (n, ico, title, when) => `<div class="db-h"><span class="db-n">${n}</span>${dbIco(ico)}<b>${title}</b><span class="db-when">${when}</span></div>`;
  const dbVerdict = (k, big, small) => `<div class="db-verdict ${k}">${dbIco(k, "big")}<div><b>${big}</b>${small ? `<small>${small}</small>` : ""}</div></div>`;
  const dbMore = (slot, open, html) => `<div class="db-text">${html}</div><button type="button" class="db-toggle" data-brief-toggle="${slot}">${open ? "Hide the full text" : "Read the full text"}</button>`;

  function dayMorning(b, today, textHtml) {
    const open = briefOpen === "morning";
    if (!b) return `<article class="dcard pending" data-brief-slot="morning">${dbHead(1, "sun", "Before the open", "07:00 ET")}<div class="db-wait">${dbIco("sun", "big")}<span>The morning picture arrives at 07:00 every day.</span></div></article>`;
    const tape = Object.fromEntries((b.tape || []).map((x) => [x.symbol, x])); const v = (k) => (tape[k] || {}).chg_pct; const y = b.yields || {};
    const es = v("ES=F"); const k = !isNum(es) ? "flat" : es > 0.25 ? "up" : es < -0.25 ? "down" : "flat";
    const big = !isNum(es) ? "No read on the open yet" : k === "up" ? "Stocks point to a higher open" : k === "down" ? "Stocks point to a lower open" : "A flat open is expected";
    const vix = v("^VIX"); const mood = isNum(vix) ? (vix <= -3 ? "fear is easing" : vix >= 3 ? "fear is rising" : "nerves are steady") : "";
    const megas = (b.mega || []).slice(0, 10); const upN = megas.filter((m) => m.chg_pct > 0).length;
    return `<article class="dcard ${open ? "open" : ""}" data-brief-slot="morning">
      ${dbHead(1, "sun", "Before the open", `${esc((b.generated_at || "").slice(11, 16))} ET`)}
      ${dbVerdict(k, big, [isNum(es) ? `S&P 500 futures ${fpct(es, 1)}` : "", mood].filter(Boolean).join(" · "))}
      <h5>Overnight moves</h5>
      ${dbBars([{ l: "US stocks", v: es, ico: dbIco("chart") }, { l: "Tech stocks", v: v("NQ=F"), ico: dbIco("chip") }, { l: "Oil", v: v("CL=F"), ico: dbIco("oil") }, { l: "Gold", v: v("GC=F"), ico: dbIco("gold") }, { l: "Bitcoin", v: v("BTC-USD"), ico: dbIco("btc") }, { l: "Fear gauge", v: vix, ico: dbIco("fear"), clamp: true, inv: true }])}
      ${isNum(y["10y"]) ? `<div class="db-rate">${dbIco("rate")}<span>10-year interest rate</span><b>${fnum(y["10y"], 2)}%</b>${isNum(y["10y_chg_bp"]) && y["10y_chg_bp"] ? `<i class="${cls(y["10y_chg_bp"], true)}">${y["10y_chg_bp"] > 0 ? "up" : "down"} ${Math.abs(y["10y_chg_bp"])} bp</i>` : ""}</div>` : ""}
      <h5>Where prices sit <span>between floor and ceiling</span></h5>
      ${dbLadder("SPY", "S&P 500", (b.indexes || {}).SPY)}${dbLadder("QQQ", "Nasdaq 100", (b.indexes || {}).QQQ)}
      ${megas.length ? `<h5>Biggest companies, pre-market <span>${upN} of ${megas.length} up</span></h5><div class="db-tiles">${dbTiles(megas)}</div>` : ""}
      ${dbMore("morning", open, textHtml)}
    </article>`;
  }
  function dayDirection(textHtml) {
    const d = direction || {}; const open = briefOpen === "direction"; const live = d.market_state === "open";
    const rows = (d.today || []).length ? d.today : ((d.last || {}).rows || []); const isPrev = !(d.today || []).length && rows.length > 0;
    const days = ((d.stats || {}).by_day || []).filter((x) => x.scored).slice(0, 12).reverse();
    const hist = days.length ? `<h5>How often the reads were right <span>last ${days.length} sessions</span></h5><div class="db-hist">${days.map((x) => { const f = x.hits / x.scored; return `<span title="${esc(x.day)}: ${x.hits} of ${x.scored} right"><i class="${f >= 0.6 ? "up" : f >= 0.4 ? "flat" : "down"}" style="height:${Math.max(8, Math.round(f * 100))}%"></i><small>${esc(x.day.slice(8))}</small></span>`; }).join("")}</div>` : "";
    if (!rows.length) return `<article class="dcard pending ${open ? "open" : ""}" data-brief-slot="direction">${dbHead(2, "pulse", "During the day", "every 15 min")}<div class="db-wait">${dbIco("pulse", "big")}<span>${live ? "The first read of the session arrives within 15 minutes." : "A fresh read every 15 minutes while the market is open, 09:30 to 16:00 ET."}</span></div>${hist}</article>`;
    const L = rows[rows.length - 1]; const m = DB_DIR[L.expected] || ["No clear read", "flat"];
    const lv = convOf(L.confidence); const scored = rows.filter((r) => r.hit != null); const hits = scored.filter((r) => r.hit === 1).length;
    const nUp = rows.filter((r) => r.expected === "higher").length, nDn = rows.filter((r) => r.expected === "lower").length, nSd = rows.length - nUp - nDn;
    const when = isPrev ? `last session · ${esc(String((d.last || {}).day || "").slice(5))}` : `${etTime(L.ts)} ET · ${live ? (isNum(d.next_in_s) ? `next in ${Math.ceil(d.next_in_s / 60)} min` : "live") : "final read"}`;
    return `<article class="dcard ${open ? "open" : ""}" data-brief-slot="direction">
      ${dbHead(2, "pulse", "During the day", when)}
      ${dbVerdict(m[1], m[0] + (live ? " into the close" : ""), `${live ? "Latest read" : "Final read"} · <span class="db-conv ${lv}" title="How sure the read is"><i></i><i></i><i></i></span> ${lv === "high" ? "strong" : lv === "med" ? "moderate" : "weak"} confidence`)}
      ${dbDayChart(rows)}
      <div class="db-split"><div class="db-mix" title="What the ${rows.length} reads expected"><div class="db-mixbar"><i class="up" style="flex:${nUp}"></i><i class="flat" style="flex:${nSd}"></i><i class="down" style="flex:${nDn}"></i></div><small><b class="up">${nUp}</b> up · <b>${nSd}</b> sideways · <b class="down">${nDn}</b> down</small></div>${dbRing(hits, scored.length, "reads right")}</div>
      ${hist}
      ${dbMore("direction", open, textHtml)}
    </article>`;
  }
  function dayClose(b, today, textHtml) {
    const open = briefOpen === "close";
    if (!b) return `<article class="dcard pending" data-brief-slot="close">${dbHead(3, "moon", "After the close", "16:30 ET")}<div class="db-wait">${dbIco("moon", "big")}<span>The closing picture arrives after 16:30 ET on market days.</span></div></article>`;
    const ses = b.session || {}; const ix = Object.fromEntries((ses.indexes || []).map((x) => [x.symbol, x])); const sc = b.scorecard || null;
    const spy = isNum((sc || {}).spy_day_pct) ? sc.spy_day_pct : (ix.SPY || {}).chg_pct; const k = !isNum(spy) ? "flat" : spy > 0.15 ? "up" : spy < -0.15 ? "down" : "flat";
    const big = !isNum(spy) ? "The session is in" : k === "up" ? "Stocks finished higher" : k === "down" ? "Stocks finished lower" : "Stocks finished about flat";
    const br = ses.breadth || {}; const adv = br.adv, dec = br.dec;
    const sectors = [...(ses.leaders || []), ...(ses.laggards || []).slice().reverse()].map((x) => ({ l: x.label, v: x.chg_pct, ico: secIco(x.label) }));
    return `<article class="dcard ${open ? "open" : ""}" data-brief-slot="close">
      ${dbHead(3, "moon", "After the close", `${esc((b.generated_at || "").slice(11, 16))} ET`)}
      ${dbVerdict(k, big, isNum(spy) ? `S&P 500 ${fpct(spy, 1)} on the day` : "")}
      <h5>The four big indexes</h5>
      ${dbBars([{ l: "S&P 500", v: isNum(spy) ? spy : null, ico: dbIco("chart") }, { l: "Nasdaq 100", v: isNum((sc || {}).qqq_day_pct) ? sc.qqq_day_pct : (ix.QQQ || {}).chg_pct, ico: dbIco("chip") }, { l: "Small companies", v: (ix.IWM || {}).chg_pct, ico: dbIco("chart") }, { l: "Dow 30", v: (ix.DIA || {}).chg_pct, ico: dbIco("chart") }])}
      ${isNum(adv) && isNum(dec) && adv + dec > 0 ? `<h5>Winners and losers <span>of ${br.n || adv + dec} stocks tracked</span></h5><div class="db-mix"><div class="db-mixbar tall"><i class="up" style="flex:${adv}"></i><i class="down" style="flex:${dec}"></i></div><small><b class="up">${adv}</b> went up · <b class="down">${dec}</b> went down</small></div>` : ""}
      ${sectors.length ? `<h5>Best and worst sectors</h5>${dbBars(sectors)}` : ""}
      ${(ses.movers || []).length ? `<h5>Biggest movers</h5><div class="db-tiles">${dbTiles(ses.movers.slice(0, 6))}</div>` : ""}
      ${sc ? `<h5>Did our reads hold up?</h5><div class="db-split">${sc.morning_call ? `<div class="db-call ${sc.morning_hit === 1 ? "up" : sc.morning_hit === 0 ? "down" : "flat"}">${dbIco(sc.morning_hit === 1 ? "check" : sc.morning_hit === 0 ? "cross" : "flat")}<span><b>Morning call ${sc.morning_hit === 1 ? "was right" : sc.morning_hit === 0 ? "was wrong" : "had no direction"}</b><small>${esc((DB_MOVE[sc.morning_call] || [pretty(sc.morning_call)])[0])}</small></span></div>` : ""}${dbRing(sc.hits || 0, sc.scored || 0, "reads right")}</div>` : ""}
      ${dbMore("close", open, textHtml)}
    </article>`;
  }
  let dayTabUser = null;
  function dayTabNow(bs) {
    if (dayTabUser) return dayTabUser;
    const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false, weekday: "short" }).formatToParts(new Date()); const g = (k) => (p.find((x) => x.type === k) || {}).value;
    const m = (Number(g("hour")) % 24) * 60 + Number(g("minute")); const wk = !["Sat", "Sun"].includes(g("weekday"));
    if (wk && m >= 990 && bs.close) return "close"; if (wk && m >= 570 && m < 990) return "direction"; return bs.morning ? "morning" : "direction";
  }
  document.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("[data-daytab]"); if (!b) return; dayTabUser = b.getAttribute("data-daytab"); const sec = b.closest(".dayboard"); if (sec) { sec.setAttribute("data-tab", dayTabUser); sec.querySelectorAll("[data-daytab]").forEach((x) => x.classList.toggle("on", x === b)); } });
  // phone: keep the active menu item in view in the scrolling menu row
  const navReveal = () => setTimeout(() => { const a = document.querySelector("#nav .side-item.active"); if (a && innerWidth <= 700 && a.scrollIntoView) a.scrollIntoView({ inline: "center", block: "nearest" }); }, 60);
  window.addEventListener("hashchange", navReveal); window.addEventListener("load", navReveal);
  function secBrief(r) {
    const j = brief; if (!j) return "";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    const isToday = j.date === today; const bs = j.briefs || {};
    const text = (slot, label, at) => (bs[slot] ? briefCardText(bs[slot], slot, label, at, isToday) : "");
    const nice = (() => { try { return new Date((j.date || today) + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }); } catch (e) { return j.date || ""; } })();
    const tab = dayTabNow(bs); const tb = (k, ico, l) => `<button type="button" class="${tab === k ? "on" : ""}" data-daytab="${k}">${dbIco(ico)}${l}</button>`;
    return `<section class="briefs dayboard" data-tab="${tab}"><div class="db-tabs" role="group" aria-label="Part of the day">${tb("morning", "sun", "Morning")}${tb("direction", "pulse", "During the day")}${tb("close", "moon", "Close")}</div><div class="db-top"><h3>${isToday ? "Today" : "The last session"} in pictures</h3><span>${esc(nice)} · monitoring only, not advice</span></div>
      <div class="db-row">${dayMorning(bs.morning, isToday, text("morning", "Morning briefing", "07:00"))}${dayDirection(directionCardText())}${dayClose(bs.close, isToday, text("close", "After the close", "16:30"))}</div></section>`;
  }
  let crowd = null;
  async function pollCrowd() {
    if (STATIC_MODE) return;
    try { const res = await api("/api/stocktwits", { cache: "no-store" }); if (!res.ok) return; const j = await res.json(); crowd = j;
      if (onFeedView() && report) { refreshPulse("gauge"); refreshPulse("crowd"); const el = $(".crowd"); const tmp = document.createElement("div"); tmp.innerHTML = secCrowd(report); if (el) { if (tmp.firstElementChild) el.replaceWith(tmp.firstElementChild); else el.remove(); } else if (tmp.firstElementChild) { const hero = $(".home-hero"); if (hero) hero.insertAdjacentElement("afterend", tmp.firstElementChild); } wireStocks(); } } catch (e) { /* server restarting */ }
  }
  const ST_LABEL = { BULLISH: ["Bullish", "up"], EXTREMELY_BULLISH: ["Extremely bullish", "up"], BEARISH: ["Bearish", "down"], EXTREMELY_BEARISH: ["Extremely bearish", "down"], NEUTRAL: ["Neutral", "flat"] };
  // ======================= THE CROWD (StockTwits): mood versus normal, and what people are saying =======================
  // StockTwits' score (0-100) compares the crowd with that stock's own normal: 50 is a normal day. The raw share of
  // bullish-tagged posts always runs high (the crowd leans long), so it is shown only as a footnote.
  const CROWD_WORD = (sc) => (!isNum(sc) ? ["no read", "flat"] : sc < 20 ? ["Extremely bearish", "down"] : sc < 40 ? ["Bearish", "down"] : sc < 46 ? ["Slightly bearish", "down"] : sc <= 54 ? ["Normal", "flat"] : sc <= 60 ? ["Slightly bullish", "up"] : sc <= 80 ? ["Bullish", "up"] : ["Extremely bullish", "up"]);
  const CROWD_LBL = { EXTREMELY_BULLISH: ["Extremely bullish", "up"], BULLISH: ["Bullish", "up"], SLIGHTLY_BULLISH: ["Slightly bullish", "up"], NEUTRAL: ["Normal", "flat"], SLIGHTLY_BEARISH: ["Slightly bearish", "down"], BEARISH: ["Bearish", "down"], EXTREMELY_BEARISH: ["Extremely bearish", "down"] };
  const crowdWordFor = (x) => CROWD_LBL[String((x && x.label) || "").toUpperCase().replace(/\s+/g, "_")] || CROWD_WORD(x && x.score);   // StockTwits' own label wins
  let crowdSym = null;
  const agoShort = (iso) => { if (!iso) return ""; const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000); return s < 90 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
  function crowdMeter(sc, w) {
    w = w || CROWD_WORD(sc);
    return `<div class="cr-meter" title="50 is this stock's normal mood. Higher is more bullish than usual, lower is more bearish than usual."><span class="cr-mid"></span>${isNum(sc) ? `<i class="${w[1]}" style="left:${Math.max(0, Math.min(100, sc))}%"></i>` : ""}</div>`;
  }
  function crowdLine(series) {
    const v = (series || []).map((x) => x.v).filter(isNum); if (v.length < 2) return "";
    const W = 260, H = 54, y = (x) => H - 3 - (x / 100) * (H - 6);
    const pts = v.map((x, i) => `${((i / (v.length - 1)) * W).toFixed(1)},${y(x).toFixed(1)}`).join(" ");
    const last = v[v.length - 1], first = v[0];
    return `<svg class="cr-line ${last >= 50 ? "up" : "down"}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Crowd mood over the last week, from ${first} to ${last}"><line x1="0" x2="${W}" y1="${y(50).toFixed(1)}" y2="${y(50).toFixed(1)}" class="cr-50"/><polyline points="${pts}"/></svg>`;
  }
  function crowdMood(c, sym, name) {
    const x = (c.moods || {})[sym]; if (!x) return "";
    const wk = crowdWordFor(x); const tk = (c.talk || {})[sym];
    const last = tk && tk.last50 && isNum(tk.last50.share) ? tk.last50 : null;
    const w = last ? leanWord(last.share) : wk;
    const clash = last && wk && ((wk[1] === "up" && w[1] === "down") || (wk[1] === "down" && w[1] === "up"));
    return `<div class="cr-card" data-ticker-page="${esc(sym)}" role="button" tabindex="0">
      <div class="cr-card-h"><span><b>${esc(sym)}</b><i>${esc(name)}</i></span>${x.volume_label ? `<span class="cr-chat" title="How much people are posting versus normal">chatter ${esc(String(x.volume_label).toLowerCase().replace(/_/g, " "))}</span>` : ""}</div>
      <div class="cr-word ${w[1]}">${w[0]}<small>${last ? "right now" : "this week"}</small></div>
      ${last ? `<div class="cr-now2">Latest ${last.bull + last.bear} tagged posts: <b class="up">${last.bull} bullish</b> · <b class="down">${last.bear} bearish</b> · of ${tk.posts} read over ${esc(spanWords(tk))}</div>` : ""}
      ${tk ? timelineBars(tk.timeline) : ""}
      <div class="cr-weekrow"><span>Week mood vs normal</span>${crowdMeter(x.score, wk)}<b class="${wk[1]}">${wk[0]} · ${isNum(x.score) ? x.score : "n/a"}/100</b></div>
      ${clash ? `<div class="cr-now clash">The latest chatter is going against the week's mood.</div>` : ""}
    </div>`;
  }

  // the crowd on names outside the snapshot (the user's watchlist), fetched on demand and kept for 15 minutes
  const crowdExtra = {}; const crowdBusy = new Set();
  async function loadCrowdSym(sym) {
    if (STATIC_MODE || crowdBusy.has(sym)) return;
    const have = crowdExtra[sym]; if (have && Date.now() - have.at < 900000) return;
    crowdBusy.add(sym);
    try { const res = await api(`/api/crowd/${encodeURIComponent(sym)}`, { cache: "no-store" }); const j = res.ok ? await res.json() : { status: "error" };
      crowdExtra[sym] = { at: Date.now(), ok: j.status === "ok" && !!j.talk, talk: j.talk, mood: j.mood };
    } catch (e) { crowdExtra[sym] = { at: Date.now(), ok: false }; }
    crowdBusy.delete(sym);
    const el = $("[data-crowd-talk]"); if (el && crowd && crowdSym === sym) { const tmp = document.createElement("div"); tmp.innerHTML = crowdTalk(crowd); el.replaceWith(tmp.firstElementChild); }
    if (currentView === "watch" && wlSel === sym) rerenderWatch();
  }
  const talkFor = (sym) => (crowd && crowd.talk && crowd.talk[sym]) || (crowdExtra[sym] && crowdExtra[sym].talk) || null;
  const spanWords = (t) => { if (!t.oldest || !t.newest) return ""; const h = (Date.parse(t.newest) - Date.parse(t.oldest)) / 3600000; return h < 1 ? `${Math.max(1, Math.round(h * 60))} minutes` : h < 48 ? `${Math.round(h)} hours` : `${Math.round(h / 24)} days`; };
  function talkBody(t, sym) {
    const tagged = t.bull + t.bear, bs = tagged ? Math.round((t.bull / tagged) * 100) : 0;
    const lean = !tagged ? "Nobody tagged a side" : bs >= 65 ? "Mostly bullish talk" : bs >= 55 ? "Leaning bullish" : bs <= 35 ? "Mostly bearish talk" : bs <= 45 ? "Leaning bearish" : "An even fight";
    const topics = (t.topics || []).map((x) => `<span class="cr-topic">${esc(x.label)}<i>${x.n}</i></span>`).join("");
    const also = (t.also || []).map((x) => `<span class="cr-also" data-ticker-page="${esc(String(x.symbol).replace(/\.X$/, "-USD"))}">$${esc(x.symbol)}</span>`).join("");
    const o = t.older || {}, n = t.newer || {};
    const d = isNum(o.bull_share) && isNum(n.bull_share) ? n.bull_share - o.bull_share : null;
    const shift = d == null ? "" : `<div class="cr-shift"><span class="cr-lbl">Shift</span><div class="cr-shift-bars">
        <div><i>older ${Math.floor(t.posts / 2)} posts</i><span class="cr-mini"><b style="width:${o.bull_share}%"></b></span><em>${o.bull_share}% bullish</em></div>
        <div><i>newer ${Math.ceil(t.posts / 2)} posts</i><span class="cr-mini"><b style="width:${n.bull_share}%"></b></span><em>${n.bull_share}% bullish</em></div></div>
        <span class="cr-shift-w ${d >= 8 ? "up" : d <= -8 ? "down" : "flat"}">${d >= 8 ? "turning more bullish" : d <= -8 ? "turning more bearish" : "steady"}</span></div>`;
    const q = (side) => (t.quotes[side] || []).map((m) => `<blockquote class="cr-q ${side === "bull" ? "up" : "down"}"><p>${esc(postText(m.text))}</p><footer>${agoShort(m.at)}${m.id ? ` · <a href="https://stocktwits.com/message/${encodeURIComponent(m.id)}" target="_blank" rel="noopener">open</a>` : ""}</footer></blockquote>`).join("") || `<div class="cr-none">No clean ${side === "bull" ? "bullish" : "bearish"} post in this sample.</div>`;
    return `<div class="cr-sum"><b>${lean}</b> on ${esc(sym)}: <span class="up">${t.bull} bullish</span> vs <span class="down">${t.bear} bearish</span> in the last <b>${t.posts} posts</b>${t.untagged ? ` (${t.untagged} took no side)` : ""}, covering the last ${spanWords(t) || "stretch"}.</div>
      <div class="cr-split" aria-hidden="true"><i class="up" style="width:${tagged ? bs : 50}%"></i><i class="down" style="width:${tagged ? 100 - bs : 50}%"></i></div>
      ${shift}
      ${topics ? `<div class="cr-row"><span class="cr-lbl">Hot topics</span><div class="cr-topics">${topics}</div></div>` : ""}
      ${also ? `<div class="cr-row"><span class="cr-lbl">Also mentioned</span><div class="cr-topics">${also}</div></div>` : ""}
      <div class="cr-quotes"><div><h5 class="up">The bull side</h5>${q("bull")}</div><div><h5 class="down">The bear side</h5>${q("bear")}</div></div>`;
  }
  function crowdTalk(c) {
    const order = c.talk_order || Object.keys(c.talk || {}); if (!order.length) return "";
    const mine = activeList().filter((s) => !order.includes(s) && !/[-=^]/.test(s));
    if (!crowdSym || (!order.includes(crowdSym) && !mine.includes(crowdSym))) crowdSym = order[0];
    const tabs = order.map((s) => `<button type="button" class="${s === crowdSym ? "on" : ""}" data-crowd-sym="${esc(s)}">${esc(s)}</button>`).join("");
    const pick = mine.length && !STATIC_MODE ? `<div class="cr-pick">${lbx("crowd-pick", "Your watchlist", mine.map((s) => [s, s]), crowdSym, "pick a name")}</div>` : "";
    const t = talkFor(crowdSym); const ex = crowdExtra[crowdSym];
    const body = t ? talkBody(t, crowdSym) : crowdBusy.has(crowdSym) || !ex ? `<div class="cr-loading">Reading the last 200 posts on ${esc(crowdSym)}. The first look at a name takes about half a minute.</div>` : `<div class="cr-none">No StockTwits posts to read on ${esc(crowdSym)} right now.</div>`;
    if (!t && !ex && !crowdBusy.has(crowdSym)) setTimeout(() => loadCrowdSym(crowdSym), 0);
    return `<div class="cr-talk" data-crowd-talk>
      <div class="cr-talk-h"><h4>What people are saying</h4><div class="cr-talk-ctl"><div class="pz-seg">${tabs}</div>${pick}</div></div>
      ${body}
      <div class="pz-foot">Real posts from StockTwits, newest first, about 200 per name. Usernames are hidden and posts with insults or slurs are left out. Opinions, not advice.</div>
    </div>`;
  }
  function secCrowd(r) {
    const c = crowd; if (!c || c.status !== "ok") return "";
    const m = c.moods || {};
    const bigs = ["NVDA", "AAPL", "MSFT", "AMZN", "META", "TSLA", "GOOGL", "AVGO"].filter((s) => m[s]).map((s) => { const x = m[s]; const w = crowdWordFor(x); const q = qp(s, (r.stocks || []).find((z) => z.ticker === s));
      return `<li data-ticker-page="${esc(s)}"><b>${tlogo(s, "sm")}${esc(s)}</b>${crowdMeter(x.score, w)}<span class="cr-bw ${w[1]}">${w[0]}</span><span class="cr-bs">${isNum(x.score) ? x.score : "n/a"}</span>${(() => { const ch = isNum(q.chg) && Math.abs(q.chg) < 0.05 ? 0 : q.chg; return `<span class="delta ${cls(ch)}">${ch === 0 ? "0.0%" : fpct(ch, 1)}</span>`; })()}</li>`; }).join("");
    const trend = (c.trending || []).slice(0, 8).map((t) => `<div class="cr-tr" data-ticker-page="${esc(t.symbol)}" role="button" tabindex="0"><div class="cr-tr-h"><b>${tlogo(t.symbol, "sm")}${esc(t.symbol)}</b><span class="delta ${cls(t.change_pct)}">${fpct(t.change_pct, 1)}</span></div><i class="cr-tr-n">${esc(t.title || "")}</i>${spark(t.spark, (t.spark || []).length > 1 ? cls(t.spark[t.spark.length - 1] - t.spark[0]) : "flat")}<span class="cr-tr-w" title="The line is the latest session${t.session && /POST|OVERNIGHT|PRE/.test(t.session) ? " (extended hours)" : ""}">${isNum(t.watchers) ? fvol(t.watchers) + " watching" : ""}</span></div>`).join("");
    return `<section class="crowd crowd2">
      <div class="cr-head"><h3>The crowd <span class="muted">StockTwits · updated ${esc(etTime(c.as_of))} ET · every 10 minutes in market hours</span></h3></div>
      <p class="cr-how">Each score compares today's mood with that stock's normal. <b>50 is a normal day</b>, higher is more bullish than usual, lower is more bearish than usual. A crowd at an extreme is a warning that a trade is crowded, not a signal to follow it.</p>
      <div class="cr-top">${crowdMood(c, "SPY", "S&P 500")}${crowdMood(c, "QQQ", "Nasdaq 100")}</div>
      ${crowdTalk(c)}
      <div class="cr-bottom">
        ${bigs ? `<div class="cr-bigs"><h4>Big caps vs their normal mood</h4><ul>${bigs}</ul></div>` : ""}
        ${trend ? `<div class="cr-trend"><h4>Trending on StockTwits right now</h4><div class="cr-tr-grid">${trend}</div></div>` : ""}
      </div>
    </section>`;
  }
  LBX_PICK["crowd-pick"] = (v) => {
    if (!v || !crowd) return;
    crowdSym = v; const el = $("[data-crowd-talk]"); if (!el) return;
    const tmp = document.createElement("div"); tmp.innerHTML = crowdTalk(crowd); el.replaceWith(tmp.firstElementChild);
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-crowd-sym]"); if (!b || !crowd) return;
    crowdSym = b.getAttribute("data-crowd-sym"); const el = $("[data-crowd-talk]"); if (!el) return;
    const tmp = document.createElement("div"); tmp.innerHTML = crowdTalk(crowd); el.replaceWith(tmp.firstElementChild); wireStocks();
  });
  let social = null, socialAll = false;
  const TP = {
    theme: { tariffs_trade: "Tariffs & trade", fed_rates: "Fed & rates", taxes_spending: "Taxes & spending", geopolitics: "Geopolitics", energy_oil: "Energy & oil", specific_company_or_sector: "A company or industry", crypto: "Crypto", immigration_labor: "Immigration & labor", not_market: "Not about markets" },
    dir: { bullish_for_stocks: ["Leans bullish", "up"], bearish_for_stocks: ["Leans bearish", "down"], mixed_or_unclear: ["Unclear", "flat"] },
    who: { broad_market: "the whole market", large_cap_tech: "big tech", chips_semis: "chip makers", industrials_manufacturing: "manufacturers", autos: "car makers", energy: "energy", banks_financials: "banks", defense: "defense", healthcare_pharma: "healthcare", crypto_linked: "crypto names", retail_consumer: "retailers", no_clear_group: "" },
  };
  const agoIso = (iso) => { if (!iso) return ""; const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000); return s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
  function secVoices(r) {
    const S = social || r.social; if (!S) return "";
    const T = S.trump || {}, C = S.crowd || {};
    const posts = (T.posts || []);
    const relevant = posts.filter((p) => p.ai && p.ai.market_relevance && p.ai.market_relevance.p >= 0.5);
    const shown = socialAll ? posts : relevant.length ? relevant.slice(0, 4) : posts.slice(0, 2);
    const post = (p) => { const a = p.ai || {}; const d = a.direction ? TP.dir[a.direction.choice] : null; const rel = a.market_relevance ? a.market_relevance.p >= 0.5 : null;
      return `<li class="tp-post ${rel === false ? "dim" : ""}"><div class="tp-meta"><samp>${agoIso(p.posted)}</samp>${a.theme && a.theme.choice !== "not_market" ? `<span class="tag acc">${TP.theme[a.theme.choice] || pretty(a.theme.choice)}</span>` : ""}${d && rel ? `<span class="pill ${d[1]}">${d[0]}</span>` : ""}${a.who_benefits && TP.who[a.who_benefits.choice] && rel ? `<span class="muted">hits ${TP.who[a.who_benefits.choice]}</span>` : ""}${rel === false ? '<span class="muted">not market-moving</span>' : !a.market_relevance ? '<span class="muted">not read yet</span>' : ""}</div>
        <div class="tp-text">${((x) => esc(x.length > 260 ? x.slice(0, 257) + "…" : x))(postText(p.text))}</div>
        <div class="meta2">${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">open the post</a>` : ""}${isNum(p.reposts) ? ` · ${fvol(p.reposts)} reposts` : ""}</div></li>`; };
    const rows = (C.rows || []).slice(0, 8).map((x) => { const st = stockFor(x.ticker); const v = verdictFor(st); const q = qp(x.ticker, (r.lite || {})[x.ticker]); const d = isNum(x.mentions) && isNum(x.mentions_24h_ago) && x.mentions_24h_ago ? (x.mentions / x.mentions_24h_ago - 1) * 100 : null;
      const mood = x.wsb_sentiment ? `<span class="${x.wsb_sentiment === "Bullish" ? "up" : "down"}">${x.wsb_sentiment.toLowerCase()}</span>` : '<span class="muted">n/a</span>';
      return `<tr class="clickable" data-ticker-page="${esc(x.ticker)}"><td class="sym">${tlogo(x.ticker)}<b>${esc(x.ticker)}</b><div class="meta2">${esc((x.name || "").slice(0, 26))}</div></td><td class="num"><b>${isNum(x.mentions) ? x.mentions : "n/a"}</b>${isNum(d) ? `<div class="delta ${cls(d)}">${fpct(d, 0)} 24h</div>` : ""}</td><td>${mood}${isNum(x.wsb_comments) ? `<div class="meta2">${x.wsb_comments} comments</div>` : ""}</td><td class="num">${isNum(q.last) ? priceHtml(x.ticker, null) : '<span class="muted">n/a</span>'}</td><td>${v ? `<span class="pill ${v.cls}">${v.word}</span>` : '<span class="muted">not analysed</span>'}</td></tr>`; }).join("");
    const clash = (C.rows || []).slice(0, 10).filter((x) => { const v = verdictFor(stockFor(x.ticker)); return v && x.wsb_sentiment === "Bullish" && v.cls === "down"; }).map((x) => x.ticker);
    const srcLine = `${T.source ? esc(T.source) : "Trump feed unavailable"} · ${(C.sources || []).length ? "Reddit via " + esc((C.sources || []).map((x) => x.split(" (")[0]).join(" + ")) : "Reddit feed unavailable"}${S.blossom && S.blossom.count ? " · Blossom Social (Market News topic)" : ""}`;
    return `<section class="voices"><h3>Voices moving the tape <span class="muted" data-qstamp-src>free public feeds</span></h3>
      ${explain(`The President's posts and a sudden Reddit crowd have both moved prices without warning. The model reads each post once: does it matter, which way, and for whom. Reddit numbers are mention counts, not a forecast; a spike means a crowded name, and crowded names reverse hard. <span class="muted">Sources: ${srcLine}.</span>`)}
      <div class="voices-grid">
        <div class="tp-col"><h4>Trump on the tape ${T.status === "unavailable" ? '<span class="tag warn">feed unavailable</span>' : `<span class="muted">${relevant.length} of ${posts.length} recent posts read as market-moving</span>`}</h4>
          <ul class="tp-list">${shown.map(post).join("") || '<li class="muted">No posts in the feed right now.</li>'}</ul>
          ${posts.length > shown.length || socialAll ? `<button class="lnk" data-social-all>${socialAll ? "show only market-moving posts" : `show all ${posts.length} recent posts`}</button>` : ""}</div>
        <div class="cr-col"><h4>Where the crowd is going ${C.status === "unavailable" ? '<span class="tag warn">feed unavailable</span>' : '<span class="muted">Reddit mentions, last 24 hours</span>'}</h4>
          ${rows ? `<table class="tbl cr-tbl"><thead><tr><th>Name</th><th>Mentions</th><th>Crowd mood</th><th>Price</th><th>Desk read</th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="empty">No crowd data right now.</div>'}
          ${clash.length ? `<div class="meta2 warn" style="margin-top:6px">Crowd bullish, desk bearish: ${clash.join(", ")}. That gap is where crowded trades usually end.</div>` : ""}
          ${secBlossom(S.blossom)}</div>
      </div></section>`;
  }
  // Blossom Social's Market News topic: the tickers its posts tag most over the last 24 hours, and the most-read posts
  function secBlossom(B) {
    if (!B) return "";
    if (B.status === "unavailable" || !B.count) return `<div class="bl-blk"><h4>On Blossom <span class="tag warn">feed unavailable</span></h4></div>`;
    const hrs = B.since ? Math.max(1, Math.round((Date.now() - Date.parse(B.since)) / 3600000)) : null;
    const chips = (B.rows || []).slice(0, 8).map((x) => `<button type="button" class="bl-chip" data-ticker-page="${esc(x.ticker)}"><b>${tlogo(x.ticker, "sm")}${esc(x.ticker)}</b><span>${x.posts} ${x.posts === 1 ? "post" : "posts"}</span></button>`).join("");
    const top = (B.top_posts || []).slice(0, 3).map((p) => { const t = postText(p.title || p.text || "").replace(/\s+/g, " ").trim();
      return `<li class="tp-post"><div class="tp-text">${esc(t.length > 180 ? t.slice(0, 177) + "…" : t)}</div><div class="meta2">${p.user ? esc(p.user) + " · " : ""}${fvol(p.views)} views · ${p.ts ? agoIso(new Date(p.ts).toISOString()) : ""}${p.url ? ` · <a href="${esc(p.url)}" target="_blank" rel="noopener">open the post</a>` : ""}</div></li>`; }).join("");
    return `<div class="bl-blk"><h4>On Blossom <span class="muted">Market News topic · ${B.count} posts${hrs ? ` over the last ${hrs} h` : ""} · tickers by posts</span></h4>
      ${chips ? `<div class="bl-chips">${chips}</div>` : '<div class="empty">No tickers tagged yet.</div>'}
      ${top ? `<div class="bl-sub">Most-read posts</div><ul class="tp-list">${top}</ul>` : ""}
      <div class="meta2">What members post, not a forecast. <a href="${esc(B.url || "https://www.blossomsocial.com")}" target="_blank" rel="noopener">Open the topic on Blossom</a></div></div>`;
  }
  async function pollSocial() {
    if (STATIC_MODE || !report) return;
    try { const res = await api("/api/social", { cache: "no-store" }); if (!res.ok) return; social = await res.json();
      { const el = $(".voices"); if (el) { const tmp = document.createElement("div"); tmp.innerHTML = secVoices(report); el.replaceWith(tmp.firstElementChild); wireStocks(); } } } catch (e) { /* server restarting */ }
  }
  function secRunners(r) {
    const rows = [];
    const S = (!STATIC_MODE && liveScan && liveScan.rows) ? liveScan : r.scan;
    ((S && S.rows) || []).filter((x) => x.qualifies !== false && !bigCap(x.ticker, r) && !(x.ticker in INDEX_ETFS)).slice(0, 14).forEach((x) => { const a = x.ai || {}; const rd = a.read ? a.read.choice : null; const q = qp(x.ticker, x);
      rows.push({ t: x.ticker, name: x.name, chg: q.chg, vol: isNum(x.rvol_tod) ? x.rvol_tod : ((x.session || {}).rvol_time_of_day), why: rd ? SC.read[rd][0] : `volume building, strongest on the ${x.lead || x.lead_timeframe} chart`, cls: rd ? SC.read[rd][1] : (x.direction === "up" ? "up" : x.direction === "down" ? "down" : "flat"), play: a.play ? SC.play[a.play.choice] || pretty(a.play.choice) : "", src: "scanner" }); });
    ((r.low_float || {}).rows || []).filter((x) => isNum(x.float_turnover) && x.float_turnover >= 0.5).slice(0, 6).forEach((x) => { const a = x.ai || {}; const q = qp(x.ticker, x); rows.push({ t: x.ticker, name: x.name, chg: q.chg, vol: x.rel_volume, why: `changed hands ${x.float_turnover.toFixed(1)}× over today · only ${(x.float / 1e6).toFixed(1)}M shares available${a.state ? " · " + LF.state[a.state.choice][0] : ""}`, cls: a.state ? LF.state[a.state.choice][1] : "flat", play: a.play ? LF.play[a.play.choice] || pretty(a.play.choice) : "", src: "thin stock" }); });
    const seen = new Set(); const uniq = rows.filter((x) => { if (seen.has(x.t)) return false; seen.add(x.t); return true; }).sort((a, b) => Math.abs(b.chg || 0) - Math.abs(a.chg || 0)).slice(0, 12);
    if (!uniq.length) return `<section class="action"><h3>Small-cap runners</h3><div class="empty">Nothing small is running right now. Quiet tape.</div></section>`;
    return `<section class="action"><h3>Small-cap runners <span class="muted">smaller names trading far above normal or changing hands fast · click to open</span></h3>
      <table class="tbl act-tbl"><thead><tr><th>Name</th><th>Price</th><th>Activity</th><th>What is happening</th><th>The pattern</th><th></th></tr></thead><tbody>${uniq.map((x) => `<tr class="clickable" data-ticker-page="${esc(x.t)}"><td class="sym">${tlogo(x.t)}<b>${esc(x.t)}</b><div class="meta2">${esc(x.name || "")} · ${x.src}</div></td><td class="num">${priceHtml(x.t, null)}</td><td class="num"><b class="${isNum(x.vol) && x.vol >= 2 ? "up" : ""}">${isNum(x.vol) ? x.vol.toFixed(1) + "×" : "n/a"}</b><div class="meta2">vs normal</div></td><td><span class="pill ${x.cls}">${esc(x.why)}</span></td><td class="meta2">${esc(x.play)}</td><td>${isWatched(x.t) ? '<span class="muted">on list</span>' : `<button class="btn sm ghost" data-add-ticker="${esc(x.t)}" data-stop>+ Watch</button>`}</td></tr>`).join("")}</tbody></table></section>`;
  }
  function secThemes(r) {
    const sec = industryRows(r).filter((x) => isNum(x.chg_1d)).slice().sort((a, b) => b.chg_1d - a.chg_1d);
    const T_ = r.theme || {}; const groups = (T_.groups || []).filter((g) => isNum(g.avg_ret_1m)).slice().sort((a, b) => b.avg_ret_1m - a.avg_ret_1m);
    if (!sec.length && !groups.length) return "";
    const mx = Math.max(0.1, ...sec.map((x) => Math.abs(x.chg_1d)));
    const bar = (x) => `<div class="tb"><span class="tb-l">${esc(x.label)}</span><span class="tb-bar"><i class="${cls(x.chg_1d)}" style="width:${(Math.abs(x.chg_1d) / mx * 100).toFixed(0)}%"></i></span><span class="mono ${cls(x.chg_1d)}">${fpct(x.chg_1d, 1)}</span><span class="mono muted">${fpct(x.chg_5d, 1)} 5d</span></div>`;
    const lead = sec[0], lag = sec[sec.length - 1];
    const line = lead && lag && Math.abs(lead.chg_1d) >= 0.15 ? `${esc(lead.label)} leads (${fpct(lead.chg_1d, 1)}), ${esc(lag.label)} lags (${fpct(lag.chg_1d, 1)}).` : "no group stands out yet";
    const tg = groups.slice(0, 4).map((g) => `<div class="tg"><b>${TH.group[g.group] || pretty(g.group)}</b><span class="mono ${cls(g.avg_ret_1m)}">${fpct(g.avg_ret_1m, 1)} 1m</span><span class="muted">${Math.round((g.share_in_uptrend || 0) * 100)}% in uptrend</span></div>`).join("");
    const stage = T_.ai && T_.ai.stage ? `<span class="pill ${{ early: "up", building: "up2", crowded: "flat", broken: "down" }[T_.ai.stage.choice] || "flat"}">${pretty(T_.ai.stage.choice)}</span>` : "";
    return `<section class="themes"><h3>What is moving <span class="muted">${line}</span></h3>
      <div class="themes-grid"><div class="tb-list">${sec.map(bar).join("")}</div>
      <div class="tg-list"><div class="tg-h">${esc(T_.name || "Theme")} ${stage}<span class="muted">${T_.ai && T_.ai.next_group ? "next leg: " + (TH.group[T_.ai.next_group.choice] || pretty(T_.ai.next_group.choice)) : ""}</span></div>${tg}</div></div></section>`;
  }
  function secAction(r) {
    const rows = [];
    const S = (!STATIC_MODE && liveScan && liveScan.rows) ? liveScan : r.scan;
    ((S && S.rows) || []).filter((x) => x.qualifies !== false).slice(0, 12).forEach((x) => { const a = x.ai || {}; const rd = a.read ? a.read.choice : null; if (rd && !["breakout_with_volume", "selling_with_volume", "building_toward_breakout", "climax_or_exhaustion"].includes(rd)) return;
      rows.push({ t: x.ticker, name: x.name, px: x.price, chg: x.chg_pct, vol: isNum(x.rvol_tod) ? x.rvol_tod : ((x.session || {}).rvol_time_of_day), why: rd ? SC.read[rd][0] : `volume build ${(x.score || 0).toFixed(0)}/100 on ${x.lead || x.lead_timeframe}`, cls: rd ? SC.read[rd][1] : (x.direction === "up" ? "up" : x.direction === "down" ? "down" : "flat"), play: a.play ? (SC.play[a.play.choice] || LF.play[a.play.choice] || pretty(a.play.choice)) : "", src: "scanner" }); });
    ((r.low_float || {}).rows || []).filter((x) => isNum(x.float_turnover) && x.float_turnover >= 1).slice(0, 4).forEach((x) => { const a = x.ai || {}; rows.push({ t: x.ticker, name: x.name, px: x.price, chg: x.chg_pct, vol: x.rel_volume, why: `float traded ${x.float_turnover.toFixed(1)}× · ${(x.float / 1e6).toFixed(1)}M float${a.state ? " · " + LF.state[a.state.choice][0] : ""}`, cls: a.state ? LF.state[a.state.choice][1] : "flat", play: a.play ? (SC.play[a.play.choice] || LF.play[a.play.choice] || pretty(a.play.choice)) : "", src: "low float" }); });
    (r.stocks || []).filter((x) => isNum(x.chg_pct) && Math.abs(x.chg_pct) >= 3 && x.ai && x.ai.stance).slice(0, 6).forEach((x) => { const st = x.ai.stance.choice; rows.push({ t: x.ticker, name: x.name, px: x.last_price, chg: x.chg_pct, vol: x.rel_volume, why: `${x.ai.setup ? pretty(x.ai.setup.choice) : "big move"} · ${x.ai.catalyst ? pretty(x.ai.catalyst.choice) : ""}`, cls: ST.cls[st], play: ST.stance[st][1], src: "mover" }); });
    const seen = new Set(); const uniq = rows.filter((x) => { if (seen.has(x.t)) return false; seen.add(x.t); return true; }).sort((a, b) => Math.abs(b.chg || 0) - Math.abs(a.chg || 0)).slice(0, 12);
    if (!uniq.length) return `<section class="action"><h3>Where the action is</h3><div class="empty">Nothing is qualifying right now. Quiet tape.</div></section>`;
    return `<section class="action"><h3>Where the action is <span class="muted">names with a real signal now: volume breaks, float rotations, big moves with a verdict · click to open</span></h3>
      <table class="tbl act-tbl"><thead><tr><th>Name</th><th>Move</th><th>Volume</th><th>Signal</th><th>The pattern</th><th></th></tr></thead><tbody>${uniq.map((x) => `<tr class="clickable" data-ticker-page="${esc(x.t)}"><td class="sym">${tlogo(x.t)}<b>${esc(x.t)}</b><div class="meta2">${esc(x.name || "")} · ${x.src}</div></td><td class="num">${fnum(x.px)}<div class="delta ${cls(x.chg)}">${arrow(x.chg)} ${fpct(x.chg)}</div></td><td class="num"><b class="${isNum(x.vol) && x.vol >= 2 ? "up" : ""}">${isNum(x.vol) ? x.vol.toFixed(1) + "×" : "n/a"}</b></td><td><span class="pill ${x.cls}">${esc(x.why)}</span></td><td>${esc(x.play)}</td><td>${isWatched(x.t) ? '<span class="muted">on list</span>' : `<button class="btn sm ghost" data-add-ticker="${esc(x.t)}" data-stop>+ Watch</button>`}</td></tr>`).join("")}</tbody></table></section>`;
  }
  function secBoard(r) {
    const tickers = activeList();
    const others = r.stocks.filter((s) => !isWatched(s.ticker) && s.tags.includes("swing")).sort((a, b) => b.scores.swing - a.scores.swing).slice(0, 4);
    const cards = tickers.map((t) => { const s = stockFor(t); if (s) return watchCard(s, false, r); const q = r.lite && r.lite[t]; return q ? liteCard(t, q, r) : pendingCard(t); });
    const watchHtml = cards.length ? `<div class="board">${cards.join("")}</div>`
      : `<div class="empty">Your watchlist is empty. Type a ticker or company name in the box above (press <kbd>/</kbd>) and pick a result: stocks and ETFs both work. Each name gets a verdict, a plan and a checklist here.</div>`;
    return `<section class="top">
      ${watchStrip(r)}
      ${watchHtml}
      ${others.length ? `<div class="ideas"><h3>Ideas outside your list <span class="muted">top ${others.length} swing setups from the scan · click to open</span></h3><table class="tbl ideas-tbl"><thead><tr><th>Name</th><th>Price</th><th>Verdict</th><th>Setup</th><th>Swing</th><th>Day</th><th></th></tr></thead><tbody>${others.map((s) => { const a = s.ai || {}; const st = a.stance ? a.stance.choice : null; return `<tr class="clickable" data-ticker-page="${esc(s.ticker)}"><td class="sym">${tlogo(s.ticker)}<b>${esc(s.ticker)}</b><div class="meta2">${esc(s.name)}</div></td><td class="num">${fnum(s.last_price)}<div class="delta ${cls(s.chg_pct)}">${fpct(s.chg_pct)}</div></td><td>${st ? `<span class="pill ${ST.cls[st]}">${ST.stance[st][0]}</span>` : "n/a"}</td><td>${a.setup ? pretty(a.setup.choice) : "n/a"}</td><td class="num"><b>${(s.scores.swing * 100).toFixed(0)}</b></td><td class="num">${(s.scores.day * 100).toFixed(0)}</td><td><button class="btn sm ghost" data-add-ticker="${esc(s.ticker)}" data-stop>+ Watch</button></td></tr>`; }).join("")}</tbody></table></div>` : ""}
    </section>`;
  }

  // ---------------------------------------------------------------- options flow
  const OP = {
    read: { aggressive_call_buying: ["Aggressive call buying", "Speculators are paying up for near-dated upside.", "up"], call_positioning_measured: ["Measured call positioning", "Steady bullish positioning in longer or at-the-money strikes.", "up2"], put_hedging: ["Put hedging", "Holders buying protection under a rising stock, not a bearish bet.", "flat"], put_buying_bearish: ["Bearish put buying", "Directional downside bet in near-dated puts.", "down"], two_sided_or_premium_selling: ["Two-sided / premium selling", "Spreads or income trades; no clean direction.", "flat"], quiet: ["Quiet", "Nothing unusual against open interest.", "flat"] },
    intensity: ["ordinary", "elevated", "heavy", "extreme"],
    pos: { complacent: "Complacent: low put/call, call-heavy single-stock flow, little hedging. Crowded long.", bullish_healthy: "Bullish and healthy: call-leaning flow with normal index hedging.", balanced: "Balanced: no side dominant.", hedged: "Hedged: index puts elevated while single-stock calls stay active.", fearful: "Fearful: put buying across categories." },
  };
  const opBadge = (s) => { const o = s && s.options; if (!o || !o.ai) return ""; const rd = OP.read[o.ai.read.choice]; const cl = { up: "ok", up2: "ok", down: "bad", flat: "" }[rd[2]] || ""; return `<span class="tag ${cl}" title="${esc(rd[1])} Intensity ${OP.intensity[Math.round(o.ai.intensity.score)]}, put/call ${o.pc_volume ?? "n/a"}.">options: ${rd[0].toLowerCase()}${o.ai.intensity.score >= 2 ? " · heavy" : ""}</span>`; };
  // strike against the spot price, in words: out of the money, in the money or at the money
  const moneyness = (p) => (!isNum(p) ? "" : Math.abs(p) < 0.5 ? "at the money" : `${Math.abs(p).toFixed(0)}% ${p > 0 ? "OTM" : "ITM"}`);
  function opProView(r) {
    const O = r.options; if (!O || !O.rows || !O.rows.length) return `<section><h2>Options flow</h2><div class="muted">No options data this build.</div></section>`;
    const cb = O.cboe || {}; const rt = cb.ratios || {};
    const tile = (l, v, sub) => `<div class="tile"><div class="tile-label">${l}</div><div class="tile-value">${v}</div><div class="tile-sub">${sub || ""}</div></div>`;
    const ratioTiles = ["TOTAL PUT/CALL RATIO", "INDEX PUT/CALL RATIO", "EQUITY PUT/CALL RATIO", "EXCHANGE TRADED PRODUCTS PUT/CALL RATIO"].filter((k) => isNum(rt[k])).map((k) => tile(k.replace(" PUT/CALL RATIO", " put/call").toLowerCase(), rt[k].toFixed(2), k.startsWith("TOTAL") ? (rt[k] > 1 ? "more puts than calls" : rt[k] < 0.7 ? "call-heavy" : "normal") : "")).join("");
    const agg = O.scanned || {};
    const head = `<div class="grid c6" style="margin-bottom:12px">
      ${ratioTiles}
      ${tile("scanned names put/call", isNum(agg.aggregate_put_call) ? agg.aggregate_put_call.toFixed(2) : "n/a", `${fvol(agg.aggregate_call_volume)} calls · ${fvol(agg.aggregate_put_volume)} puts across ${agg.n} names`)}
      ${O.ai ? `<div class="tile"><div class="tile-label">Positioning read</div><div class="tile-value small">${pretty(O.ai.positioning.choice)}</div>${explain(OP.pos[O.ai.positioning.choice] || "")}<div class="tile-sub">${convTag(O.ai.positioning.confidence)} · most dollars in <b>${pretty(O.ai.where_volume_flows.choice)}</b></div></div>` : ""}
    </div>`;
    const rows = O.rows.map((o) => { const a = o.ai || {}; const rd = a.read ? OP.read[a.read.choice] : null; const tc = (o.top_calls || [])[0], tp = (o.top_puts || [])[0];
      return `<tr>
        <td class="sym">${tlogo(o.ticker)}<b>${esc(o.ticker)}</b><div class="meta2">${isNum(o.spot) ? fnum(o.spot) : ""} · IV ${isNum(o.atm_iv) ? (o.atm_iv * 100).toFixed(0) + "%" : "n/a"}</div></td>
        <td class="num">${fcap(o.total_notional)}<div class="meta2">${fcap(o.call_notional)} calls · ${fcap(o.put_notional)} puts</div></td>
        <td class="num"><span class="up">${fvol(o.call_volume)}</span> / <span class="down">${fvol(o.put_volume)}</span><div class="meta2">P/C ${o.pc_volume ?? "n/a"} · OI P/C ${o.pc_oi ?? "n/a"}</div></td>
        <td><div class="brd" style="grid-template-columns:1fr 44px;margin:0"><span class="bar" style="width:100%"><span class="bar-fill up" style="width:${isNum(o.call_share) ? (o.call_share * 100).toFixed(0) : 0}%"></span></span><span class="num">${isNum(o.call_share) ? (o.call_share * 100).toFixed(0) + "%" : "n/a"}</span></div><div class="meta2">share of $ in calls</div></td>
        <td>${tc ? `<b>${fnum(tc.strike, 0)}C</b> ${tc.dte}d <span class="muted">${fvol(tc.volume)} vol · ${fcap(tc.notional)}${isNum(tc.otm_pct) ? " · " + moneyness(tc.otm_pct) : ""}</span>` : "n/a"}<div class="meta2">${tp ? `<b>${fnum(tp.strike, 0)}P</b> ${tp.dte}d ${fvol(tp.volume)} vol · ${fcap(tp.notional)}` : ""}</div></td>
        <td>${(o.unusual || []).slice(0, 2).map((u) => `<div class="op-unu"><span class="${u.side === "call" ? "up" : "down"}">${fnum(u.strike, 0)}${u.side === "call" ? "C" : "P"}</span> ${u.dte}d · <b>${fcap(u.notional)}</b><div class="meta2">${fvol(u.volume)} vol vs ${fvol(u.oi)} OI (${u.vol_oi}×)</div></div>`).join("") || '<span class="muted">none</span>'}</td>
        <td>${rd ? `<span class="pill ${rd[2]}">${rd[0]}</span> ${convTag(a.read.confidence)}<div class="meta2">${OP.intensity[Math.round(a.intensity.score)]} · ${esc(rd[1])}</div>` : "n/a"}</td></tr>`; }).join("");
    const heavy = (O.heavy || []).slice(0, 12).map((u) => `<li><b>${esc(u.ticker)}</b> <span class="${u.side === "call" ? "up" : "down"}">${fnum(u.strike, 0)} ${u.side}</span> · ${esc(u.expiry)} (${u.dte}d) · ${fvol(u.volume)} contracts vs ${fvol(u.oi)} open (${u.vol_oi}×) · <b>${fcap(u.notional)}</b>${isNum(u.otm_pct) ? ` · ${fpct(u.otm_pct, 0)} from spot` : ""}</li>`).join("");
    return `<section class="op-section"><h2>Every scanned name <span class="muted">source: Yahoo option chains, 15-minute delayed, refreshed every 30 min · ${cb.as_of ? `Cboe daily totals as of ${esc(cb.as_of)} · ` : ""}"unusual" = today's contracts ≥ 3× the ones already open and ≥ $250k</span></h2>
      ${explain("Calls can gain when prices rise and puts when they fall, but either can also be a hedge or sold for income, so volume alone does not show what traders expect. Notional is contracts × price × 100, the dollars traded. When volume far exceeds open interest, many of the positions are likely new today.")}
      ${head}
      <h3 style="margin-top:4px">Contracts trading far above their open interest</h3>
      <div class="heavy-strip">${(O.heavy || []).slice(0, 10).map((u) => `<div class="hv ${u.side}"><div class="hv-t"><b>${esc(u.ticker)}</b> <span class="${u.side === "call" ? "up" : "down"}">${fnum(u.strike, 0)} ${u.side.toUpperCase()}</span></div><div class="hv-n">${fcap(u.notional)}</div><div class="meta2">${u.dte}d · ${fvol(u.volume)} contracts${u.vol_oi ? ` · ${u.vol_oi}× OI` : " · OI not posted"}${isNum(u.otm_pct) ? ` · ${moneyness(u.otm_pct)}` : ""}</div></div>`).join("") || '<div class="muted">nothing unusual</div>'}</div>
      <div class="tbl-wrap" style="margin-top:12px"><table class="tbl op-tbl"><thead><tr><th>Ticker</th><th>$ traded</th><th>Call / put vol</th><th>Call share</th><th>Top strikes</th><th>Unusual</th><th>Model read</th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>`;
  }

  // ======================= OPTIONS FLOW 3.0: what is happening in options, in plain words =======================
  // What the data is: each contract's totals for the day (contracts traded, contracts already open, last price) for the
  // names OneView scans, and Cboe's totals for the whole market. What it is not: a tape of individual trades. So the page
  // never says who bought or sold, never calls call activity bullish, and measures how unusual activity is, not direction.
  let opMode = "simple", opSel = null;
  try { opMode = localStorage.getItem("mu-op-mode") === "pro" ? "pro" : "simple"; } catch (e) {}
  const OP_CATS = [[90, "Exceptional", "hot"], [75, "Unusual", "hot"], [50, "Elevated", "warn"], [25, "Normal", "flat"], [0, "Quiet", "flat"]];
  const opCat = (s) => OP_CATS.find(([lo]) => s >= lo) || OP_CATS[4];
  const opDays = (d) => (!isNum(d) ? "n/a" : d <= 0 ? "today" : d === 1 ? "tomorrow" : `${d} days away`);
  const opStrikeTxt = (c) => (!isNum(c.otm_pct) ? "" : Math.abs(c.otm_pct) < 1 ? "right at the share price" : `${fnum(Math.abs(c.otm_pct), 0)}% ${c.otm_pct > 0 ? "above" : "below"} the share price`);
  const opName = (t) => { const s = stockFor(t), l = liteOf(t); return (s && s.name) || (l && l.name) || ""; };
  const opEarn = (t) => { const s = stockFor(t), d = s && (s.fundamentals || {}).days_to_earnings; return isNum(d) && d >= 0 && d <= 14 ? d : null; };
  // The Activity Score, 0 to 100: how far today's activity is from ordinary. Four measured parts, weights in OP_PARTS.
  const OP_PARTS = [["Volume against open contracts", "Today's contracts traded as a share of all contracts already open. 5% scores 0, 150% scores 100."],
    ["Money in unusual contracts", "The share of today's premium that sits in contracts trading at 3 times or more of what was open. 40% or more scores 100."],
    ["Number of unusual contracts", "How many contracts crossed that line, up to six."],
    ["Against its own recent days", "Today's volume against this name's average over earlier sessions. Half scores 0, four times scores 100."]];
  function opItem(o, H) {
    const cv = o.call_volume || 0, pv = o.put_volume || 0, vol = cv + pv, prem = o.total_notional || 0, un = o.unusual || [];
    const unPrem = (o.unusual_call_notional || 0) + (o.unusual_put_notional || 0);
    const h = H && H.names && H.names[o.ticker], ratio = h && h.n >= (H.min_days || 5) && h.avg_volume > 0 ? vol / h.avg_volume : null;
    const A = isNum(o.volume_to_oi) && o.volume_to_oi > 0 ? clamp01((Math.log10(o.volume_to_oi) - Math.log10(0.05)) / (Math.log10(1.5) - Math.log10(0.05))) * 100 : 0;
    const B = prem > 0 ? clamp01(unPrem / prem / 0.4) * 100 : 0, C = (Math.min(6, un.length) / 6) * 100, D = ratio != null ? clamp01((Math.log2(ratio) + 1) / 3) * 100 : null;
    const w = D != null ? [0.3, 0.25, 0.15, 0.3] : [0.45, 0.35, 0.2, 0];
    const score = Math.round(w[0] * A + w[1] * B + w[2] * C + w[3] * (D || 0));
    const seen = new Set(); const contracts = [...un, ...(o.top_calls || []), ...(o.top_puts || [])].filter((c) => { const k = c.side + c.strike + c.expiry; if (seen.has(k)) return false; seen.add(k); return isNum(c.notional); }).sort((a, b) => b.notional - a.notional);
    return { o, t: o.ticker, cv, pv, vol, prem, un, unPrem, ratio, score, cat: opCat(score), parts: [A, B, C, D], w, callShare: vol ? cv / vol : null, contracts };
  }
  const opScoreChip = (it) => `<span class="ops ${it.cat[2]}" title="Activity Score ${it.score} of 100: ${it.cat[1]}. It measures how unusual the activity is, not which way the price will go."><b class="num">${it.score}</b>${it.cat[1]}</span>`;
  // One sentence on why a name is here, from its own numbers.
  function opReason(it) {
    const o = it.o, q = qp(it.t, stockFor(it.t) || liteOf(it.t) || {}), bits = [];
    if (it.ratio != null) bits.push(`Options volume is ${it.ratio >= 1.15 ? fnum(it.ratio, 1) + " times its recent average" : it.ratio <= 0.85 ? "below its recent average" : "close to its recent average"}`);
    else if (isNum(o.volume_to_oi)) bits.push(`Options volume ${ovDay()} equals ${fnum(o.volume_to_oi * 100, 0)}% of the contracts already open in its nearest expiries`);
    if (it.un.length) bits.push(`${it.un.length} ${it.un.length === 1 ? "contract is" : "contracts are"} trading at 3 times or more of what was open`);
    const tail = isNum(q.chg) ? ` The share price is ${Math.abs(q.chg) < 0.15 ? "flat" : (q.chg > 0 ? "up " : "down ") + fpct(Math.abs(q.chg), 1, false)} ${ovDay()}.` : "";
    return (bits.length ? bits.join(", and ") + "." : "Activity is ordinary for this name.") + tail;
  }
  // Explain one contract: what happened, why it matters, what to watch. Facts only; intent is never claimed.
  function opExplain(c, t) {
    const call = c.side === "call", er = opEarn(t);
    const what = `${fvol(c.volume)} contracts of the ${esc(t)} ${fnum(c.strike, c.strike % 1 ? 2 : 0)} ${c.side} option changed hands ${ovDay()}, worth about ${fcap(c.notional)} in total. It expires ${opDays(c.dte) === "today" || opDays(c.dte) === "tomorrow" ? opDays(c.dte) : "in " + c.dte + " days"}${opStrikeTxt(c) ? `, and its strike is ${opStrikeTxt(c)}` : ""}.`;
    const why = isNum(c.vol_oi) && isNum(c.oi) ? `That is ${fnum(c.vol_oi, 1)} times the ${fvol(c.oi)} contracts that were open before, so much of this is likely new positions being opened. ` : `It is one of the busiest contracts in ${esc(t)} ${ovDay()}. `;
    const means = call ? "A call can gain when the share price rises. This activity alone does not show whether traders are betting on a rise, selling the option for income, or hedging something else." : "A put can gain when the share price falls. Puts are also bought as protection and sold for income, so this activity alone does not show what traders expect.";
    const watch = `Whether this contract stays busy in the next session, how ${esc(t)} trades around ${fnum(c.strike, c.strike % 1 ? 2 : 0)}, and ${er != null ? `the earnings report ${er === 0 ? "today" : "in " + er + (er === 1 ? " day" : " days")}` : `the expiry ${opDays(c.dte) === "today" || opDays(c.dte) === "tomorrow" ? opDays(c.dte) : "in " + c.dte + " days"}`}.`;
    return { what, why: why + means, watch };
  }
  function opContractCard(c, t, withName) {
    const ex = opExplain(c, t), call = c.side === "call";
    return `<article class="opc ${call ? "call" : "put"}">
      <div class="opc-h">${withName ? `<span class="opc-id"><b>${esc(t)}</b><i>${esc(opName(t))}</i></span>` : ""}<span class="opc-kind">${isNum(c.vol_oi) ? "Unusually busy contract" : "Busiest contract"}</span></div>
      <dl class="opc-f"><div><dt>Value traded ${ovDay()}</dt><dd class="num">${fcap(c.notional)}</dd></div><div><dt>Contract type</dt><dd>${call ? "Call option" : "Put option"}</dd></div>
        <div><dt>Expiration</dt><dd>${opDays(c.dte)}</dd></div><div><dt>Activity</dt><dd>${isNum(c.vol_oi) ? `${fnum(c.vol_oi, 1)}× what was open` : `${fvol(c.volume)} contracts`}</dd></div></dl>
      <p class="opc-m"><b>What this means</b>${ex.why}</p>
      <details class="opc-x"><summary>Explain this contract</summary><div><h5>What happened?</h5><p>${ex.what}</p><h5>Why does it matter?</h5><p>${ex.why}</p><h5>What should I watch next?</h5><p>${ex.watch}</p>
        <p class="opc-t">Strike ${fnum(c.strike, c.strike % 1 ? 2 : 0)} · expires ${esc(c.expiry || "")} · ${fvol(c.volume)} traded${isNum(c.oi) ? " · " + fvol(c.oi) + " open before" : ""}${isNum(c.last) ? " · last price " + fnum(c.last) : ""}. These are the contract's totals for the day, not one single trade.</p></div></details>
      ${withName ? `<button type="button" class="btn sm ghost" data-op-sel="${esc(t)}">View details</button>` : ""}</article>`;
  }
  function opMarket(O) {
    const cb = O.cboe || {}, tot = ((cb["SUM OF ALL PRODUCTS"] || [])[0]) || {}, oi = ((cb["SUM OF ALL PRODUCTS"] || [])[1]) || {}, H = O.history || {}, hm = H.market || {}, ready = hm.n >= (H.min_days || 5) && hm.avg_total > 0;
    const rel = ready && isNum(tot.total) ? tot.total / hm.avg_total : null;
    const level = rel == null ? null : rel < 0.8 ? ["Quiet", "flat"] : rel < 1.2 ? ["Normal", "flat"] : rel < 1.6 ? ["Busy", "warn"] : ["Extremely busy", "hot"];
    const share = isNum(tot.call) && isNum(tot.put) && tot.call + tot.put > 0 ? tot.call / (tot.call + tot.put) : null;
    const bal = share == null ? null : share > 0.55 ? "More call activity" : share < 0.45 ? "More put activity" : "Balanced activity";
    return { cb, tot, oi, H, hm, ready, rel, level, share, bal, when: cb.as_of ? ovDate(cb.as_of) : "" };
  }
  function opCards(O, M, items) {
    const vs = (now, avg) => (M.ready && isNum(now) && avg > 0 ? `<span class="opk-vs ${now / avg >= 1.2 ? "warn" : ""}">${fpct((now / avg - 1) * 100, 0)} against the average of the last ${M.hm.n} sessions</span>` : `<span class="opk-vs">Comparison with normal appears after ${M.H.min_days || 5} sessions of history (${M.hm.n || 0} so far).</span>`);
    const unTotal = items.reduce((a, it) => a + it.un.length, 0), unTop = items.filter((it) => it.un.length).sort((a, b) => b.unPrem - a.unPrem).slice(0, 3);
    const watch = items.filter((it) => !(it.t in INDEX_ETFS)).sort((a, b) => b.score - a.score).slice(0, 5);
    const card = (k, q, big, sub, say, extra) => `<article class="opk ${k}"><span class="ovx-q">${q}</span><div class="opk-a">${big}</div>${sub}<p class="opk-say">${say}</p>${extra || ""}</article>`;
    return `<div class="opk-row">
      ${card("act", "Are options traders unusually active?", M.level ? `<b class="${M.level[1]}">${M.level[0]}</b>` : `<b class="num">${isNum(M.tot.total) ? fvol(M.tot.total) : "n/a"}</b><span>contracts${M.when ? " on " + M.when : ""}</span>`, `${M.level ? `<span class="opk-n num">${isNum(M.tot.total) ? fvol(M.tot.total) : "n/a"} contracts${M.when ? " on " + M.when : ""}</span>` : ""}${vs(M.tot.total, M.hm.avg_total)}`, "All option contracts traded on Cboe's exchanges that day, the widest public count there is.")}
      ${card("call", "How busy are calls?", `<b class="num">${isNum(M.tot.call) ? fvol(M.tot.call) : "n/a"}</b>`, vs(M.tot.call, M.hm.avg_call), "Calls are options that can benefit when prices rise, but call trading does not always mean investors expect prices to rise.")}
      ${card("put", "How busy are puts?", `<b class="num">${isNum(M.tot.put) ? fvol(M.tot.put) : "n/a"}</b>`, vs(M.tot.put, M.hm.avg_put), "Puts can benefit when prices fall. They are used both to bet on a drop and to protect shares people already own.")}
      ${card("unu", "Where is activity far above normal?", `<b class="num">${unTotal}</b><span>unusual ${unTotal === 1 ? "contract" : "contracts"}</span>`, unTop.length ? `<div class="opk-chips">${unTop.map((it) => `<button type="button" data-op-sel="${esc(it.t)}">${esc(it.t)}<i class="num">${it.un.length}</i></button>`).join("")}</div>` : "", `A contract counts as unusual when ${ovDay()}'s trading is 3 times or more of the contracts already open and worth $250K or more.`)}
      ${card("watch", "Which stocks stand out?", "", `<ol class="opk-list">${watch.map((it) => `<li><button type="button" data-op-sel="${esc(it.t)}"><b>${esc(it.t)}</b><span>${esc(opName(it.t))}</span>${opScoreChip(it)}</button></li>`).join("")}</ol>`, "Ranked by Activity Score: how far each name's options activity is from ordinary. Index funds are left out.")}
    </div>`;
  }
  function opBalance(O, M) {
    if (M.share == null) return "";
    const eq = ((M.cb["EQUITY OPTIONS"] || [])[0]) || {}, es = isNum(eq.call) && isNum(eq.put) && eq.call + eq.put > 0 ? eq.call / (eq.call + eq.put) : null;
    const bar = (s, lab) => `<div class="opb-row"><span>${lab}</span><div class="opb-bar" role="img" aria-label="${lab}: calls ${Math.round(s * 100)} percent, puts ${Math.round((1 - s) * 100)} percent"><i class="c" style="width:${(s * 100).toFixed(1)}%"></i><i class="p" style="width:${((1 - s) * 100).toFixed(1)}%"></i><em style="left:50%"></em></div><b class="num">${Math.round(s * 100)}% calls · ${Math.round((1 - s) * 100)}% puts</b></div>`;
    return `<section class="ovx opb"><div class="ovx-h"><h3>Calls against puts</h3><span class="ovx-hint">${M.when ? "Cboe totals for " + M.when : ""}</span></div>
      <div class="opb-top"><b>${M.bal}</b><span>More call activity above 55% calls, more put activity below 45%.</span></div>
      ${bar(M.share, "All options")}${es != null ? bar(es, "Options on single stocks") : ""}
      <p class="opb-note">Call and put activity show where options are trading. They do not necessarily reveal whether traders are bullish or bearish.</p>
      <p class="ovx-foot">OneView cannot see whether each trade was a purchase or a sale, so there is no buying-against-selling gauge here.</p></section>`;
  }
  function opSummary(O, M, items) {
    const byPrem = items.slice().sort((a, b) => b.prem - a.prem), top = byPrem[0], odd = items.filter((it) => !(it.t in INDEX_ETFS)).sort((a, b) => b.score - a.score)[0];
    const s1 = M.level ? `Options trading was ${{ Quiet: "quieter than usual", Normal: "about normal", Busy: "busier than usual", "Extremely busy": "far busier than usual" }[M.level[0]]}${M.when ? " on " + M.when : ""}: ${fvol(M.tot.total)} contracts.`
      : isNum(M.tot.total) ? `${fvol(M.tot.total)} option contracts traded on Cboe's exchanges${M.when ? " on " + M.when : ""}. OneView has ${M.hm.n || 0} earlier ${M.hm.n === 1 ? "session" : "sessions"} on file, so it cannot yet say whether that is more or less than usual.` : "";
    const s2 = byPrem.length ? `Among the ${items.length} names OneView scans, the most money is trading in ${byPrem.slice(0, 3).map((it) => it.t).join(", ").replace(/, ([^,]*)$/, " and $1")}.` : "";
    const s3 = M.bal ? `${M.bal === "Balanced activity" ? "Call and put trading are roughly balanced" : M.bal === "More call activity" ? "Call trading is the larger side" : "Put trading is the larger side"} (${Math.round(M.share * 100)}% calls), which shows where options are trading, not which way prices will go.` : "";
    const ers = items.map((it) => [it, opEarn(it.t)]).filter(([, d]) => d != null).sort((a, b) => a[1] - b[1])[0];
    const ev = (report.calendar || []).find((c) => c.ff_impact === "High");
    const quick = [
      top ? `<button type="button" class="opq" data-op-sel="${esc(top.t)}"><span>Most active stock</span><b>${esc(top.t)}</b><i>${fcap(top.prem)} in options traded ${ovDay()}</i></button>` : "",
      odd ? `<button type="button" class="opq" data-op-sel="${esc(odd.t)}"><span>Most unusual activity</span><b>${esc(odd.t)}</b><i>Activity Score ${odd.score} of 100, ${odd.cat[1].toLowerCase()}</i></button>` : "",
      ers ? `<button type="button" class="opq" data-op-sel="${esc(ers[0].t)}"><span>Biggest upcoming event</span><b>${esc(ers[0].t)} earnings</b><i>${ers[1] === 0 ? "today" : "in " + ers[1] + (ers[1] === 1 ? " day" : " days")}</i></button>`
        : ev ? `<div class="opq"><span>Biggest upcoming event</span><b>${esc(ev.title)}</b><i>${esc(ev.time_et || "")} ET, on today's economic calendar</i></div>` : `<div class="opq"><span>Biggest upcoming event</span><b>None found</b><i>No earnings within 14 days for these names and no major release on today's calendar.</i></div>`,
    ].join("");
    return `<section class="ovx op-sum"><span class="ov-k">Today's options market, in 30 seconds</span><p class="ops-lead">${[s1, s2, s3].filter(Boolean).join(" ")}</p><div class="opq-row">${quick}</div></section>`;
  }
  function opStockCard(it) {
    const s = stockFor(it.t), rec = s || liteOf(it.t) || {}, closes = s ? (s.ohlc || []).slice(-30).map((c) => c.c) : [], top = it.contracts[0];
    return `<article class="opn ${opSel === it.t ? "on" : ""}">
      <div class="opn-h"><span class="opc-id"><b>${esc(it.t)}</b><i>${esc(opName(it.t))}</i></span>${opScoreChip(it)}</div>
      <div class="opn-px">${priceHtml(it.t, rec)}${closes.length > 1 ? areaSpark(closes, cls(closes[closes.length - 1] - closes[0]), "op" + it.t.replace(/[^A-Za-z0-9]/g, "")) : ""}</div>
      <p class="opn-why">${opReason(it)}</p>
      ${top ? `<p class="opn-top"><span>Busiest contract</span>${fnum(top.strike, top.strike % 1 ? 2 : 0)} ${top.side}, expires ${opDays(top.dte) === "today" || opDays(top.dte) === "tomorrow" ? opDays(top.dte) : "in " + top.dte + " days"}, ${fcap(top.notional)} traded</p>` : ""}
      <button type="button" class="btn sm" data-op-sel="${esc(it.t)}" aria-expanded="${opSel === it.t}">See what's happening</button></article>`;
  }
  // "Why is this stock getting attention?": the verified facts, what is only possible, and what is not known.
  function opWhy(it, O) {
    const o = it.o, t = it.t, s = stockFor(t), rec = s || liteOf(t) || {}, q = qp(t, rec), T = (s && s.technicals) || (liteOf(t) || {}).technicals || {}, er = opEarn(t);
    const rvol = [q.rvol, s && s.rel_volume, (liteOf(t) || {}).rel_volume].find(isNum);
    const facts = [
      `${fvol(it.vol)} option contracts traded ${ovDay()}, worth about ${fcap(it.prem)}.`,
      isNum(o.volume_to_oi) ? `That volume equals ${fnum(o.volume_to_oi * 100, 0)}% of all the contracts already open in the expiries OneView reads.` : "",
      it.ratio != null ? `It is ${fnum(it.ratio, 1)} times this name's average over earlier sessions.` : "",
      it.un.length ? `${it.un.length} ${it.un.length === 1 ? "contract is" : "contracts are"} trading at 3 times or more of what was open, ${fcap(it.unPrem)} in total.` : "No single contract is trading far above what was already open.",
      it.callShare != null ? `Calls are ${Math.round(it.callShare * 100)}% of the contracts traded and puts ${Math.round((1 - it.callShare) * 100)}%.` : "",
      isNum(q.chg) ? `The share price is ${Math.abs(q.chg) < 0.15 ? "flat" : (q.chg > 0 ? "up " : "down ") + fpct(Math.abs(q.chg), 1, false)} ${ovDay()}${isNum(rvol) ? `, on ${fnum(rvol, 1)} times its usual share volume` : ""}.` : "",
      isNum(o.atm_iv) ? `Options are pricing in swings of about ${fnum(o.atm_iv * 100, 0)}% a year (implied volatility: the size of move the market expects, not its direction).` : "",
      er != null ? `Earnings are due ${er === 0 ? "today" : "in " + er + (er === 1 ? " day" : " days")}.` : "",
    ].filter(Boolean);
    const maybe = er != null ? "Options trading often rises before an earnings report because traders position for a bigger move. Which direction they expect is not known."
      : it.un.length ? "Heavy trading in new contracts can be a directional bet, a hedge, or a seller collecting income. The data does not say which." : "";
    const hl = ((s && s.headlines) || []).filter((h) => h && h.headline).slice(0, 3);
    const closes = s ? (s.ohlc || []).slice(-30) : []; let chart = "";
    if (closes.length > 2) { const n = closes.length, pts = closes.map((b, i) => ({ x: i / (n - 1), c: b.c, t: b.t })); const tc = (o.top_calls || [])[0], tp = (o.top_puts || [])[0];
      chart = ovcRender({ pts, first: pts[0].c, rel: `since ${ovDate(pts[0].t)}`, xl: [[0, ovDate(pts[0].t)], [0.5, ovDate(pts[Math.floor(n / 2)].t)]], keyFirst: `${esc(t)} share price, last 30 sessions`,
        lines: [tc ? ["cl", tc.strike, "Busiest call strike", "The strike price of the most traded call"] : null, tp ? ["pt", tp.strike, "Busiest put strike", "The strike price of the most traded put"] : null].filter(Boolean),
        aria: `${t} share price over the last 30 sessions, from ${fnum(pts[0].c)} to ${fnum(pts[n - 1].c)}. Use the left and right arrow keys to read each day.` }); }
    const parts = OP_PARTS.map(([l, tip], i) => (it.parts[i] == null ? `<li title="${esc(tip)}"><span>${l}</span><span class="ovb"></span><b>needs history</b></li>` : `<li title="${esc(tip)}"><span>${l}</span><span class="ovb"><i class="${it.parts[i] >= 75 ? "warn" : "flat"}" style="width:${Math.max(3, it.parts[i]).toFixed(0)}%"></i></span><b class="num">${Math.round(it.parts[i])}</b></li>`)).join("");
    return `<section class="ovx op-why" data-op-why tabindex="-1" aria-label="Why ${esc(t)} is getting attention">
      <div class="opw-h"><div><span class="ov-k">Why is this stock getting attention?</span><h3>${esc(t)} <i>${esc(opName(t))}</i></h3></div><div class="opw-r">${priceHtml(t, rec)}${opScoreChip(it)}<button type="button" class="btn sm ghost" data-op-close>Close</button></div></div>
      <div class="opw-grid">
        <div class="opw-col"><h4>What the data shows</h4><ul class="opw-facts">${facts.map((f) => `<li>${f}</li>`).join("")}</ul>
          <h4>What it could mean</h4><p class="opw-maybe">${maybe ? `<em>Possible, not confirmed.</em> ${maybe}` : "No reliable reason is known from the data OneView has."}</p>
          ${hl.length ? `<h4>Recent headlines</h4><ul class="opw-news">${hl.map((h) => `<li>${/^https?:\/\//.test(h.url || "") ? `<a href="${esc(h.url)}" target="_blank" rel="noopener">${esc(h.headline)}</a>` : esc(h.headline)}<em>${esc(h.source || "source not given")}</em></li>`).join("")}</ul>` : ""}</div>
        <div class="opw-col">${chart || `<p class="ov-empty">This build has no price history for ${esc(t)}, so there is no chart here.</p>`}
          <p class="ovx-foot">The dotted lines are the strike prices of the busiest call and put, drawn against the share price. OneView has no time for each trade, so it cannot mark when the activity happened, and nothing here means the options moved the price.</p>
          <h4>How the score of ${it.score} is made</h4><ul class="ovb-list wide opw-parts">${parts}</ul>
          <p class="ovx-foot">${it.parts[3] == null ? "Until five earlier sessions are on file the score uses the first three parts only." : "All four parts are in use."} The cut-offs are OneView's own and will be tuned as history builds. The score says how unusual the activity is. It says nothing about where the price goes.</p></div>
      </div>
      <h4>The busiest contracts in ${esc(t)}</h4><div class="opc-row">${it.contracts.slice(0, 4).map((c) => opContractCard(c, t, false)).join("") || `<p class="ov-empty">No contract data for ${esc(t)} in this build.</p>`}</div>
    </section>`;
  }
  const OP_LEARN = [["What is a call option?", "A contract that gives its buyer the right to buy an asset at a set price, before or at expiration depending on the contract."],
    ["What is a put option?", "A contract that gives its buyer the right to sell an asset at a set price."],
    ["What is options premium?", "The price paid for a contract. The value traded is that price times the contract multiplier (100 shares for US stock options) times the number of contracts."],
    ["What is unusual options activity?", "Trading that is far from what is normally seen. Here: a contract trading at 3 times or more of the contracts already open, worth $250K or more."],
    ["What is open interest?", "The number of contracts that exist and have not been closed. Volume far above it suggests new positions."],
    ["What is implied volatility?", "The size of price swing the options market is pricing in, as a yearly percentage. It says how big, never which way."]];
  function secOptions(r) {
    const O = r.options; if (!O || !O.rows || !O.rows.length) return `<section class="op3 ov2 ov3"><div class="ovx"><h3>Options flow</h3><p class="ov-empty">There is no options data in this build. It is collected with the regular refresh, so it should appear at the next one.</p></div></section>`;
    const H = O.history || {}, M = opMarket(O), items = O.rows.filter((o) => o.ok !== false).map((o) => opItem(o, H));
    const ranked = items.filter((it) => !(it.t in INDEX_ETFS)).sort((a, b) => b.score - a.score); if (opSel && !items.some((it) => it.t === opSel)) opSel = null;
    const selIt = opSel ? items.find((it) => it.t === opSel) : null;
    const seg = [["simple", "Simple"], ["pro", "Pro"]].map(([k, l]) => `<button type="button" class="${k === opMode ? "on" : ""}" data-op-mode="${k}" aria-pressed="${k === opMode}">${l}</button>`).join("");
    const head = `<div class="ov-head"><div><span class="ov-hi">Yahoo option chains, 15-minute delayed, refreshed every 30 minutes · report ${esc(r.generated_at.slice(11, 16))} ET${M.when ? " · Cboe totals for " + M.when : ""}</span><h2>Options flow</h2></div>
      <div class="ov-meta"><div class="pz-seg" role="group" aria-label="How much detail">${seg}</div></div></div>`;
    if (opMode === "pro") return `<section class="op3 ov2 ov3">${head}
      <section class="ovx op-pro-note"><h3>Pro view</h3><p class="ovx-p">The same data as the simple view, as tables: money traded, call and put volume, the top strikes, contracts trading far above their open interest, and OneView's rule-based read.</p>
        <p class="ovx-foot">Not available, because OneView has no trade-by-trade feed: a live tape, whether trades hit the bid or the ask, sweeps and blocks, the Greeks, and alerts. Implied volatility is shown per name; open interest is the previous session's.</p></section>
      ${opProView(r)}</section>`;
    const heavy = (O.heavy || []).slice(0, 6);
    return `<section class="op3 ov2 ov3">${head}
      ${opSummary(O, M, items)}
      ${opCards(O, M, items)}
      ${opBalance(O, M)}
      <div class="op-sec"><div class="ovx-h"><h3>Where is the action today?</h3><span class="ovx-hint">the ${Math.min(8, ranked.length)} highest Activity Scores of ${items.length} names scanned. Index funds such as SPY and QQQ are left out: their very short-dated contracts look unusual every day.</span></div>
        <div class="opn-row">${ranked.slice(0, 8).map(opStockCard).join("")}</div></div>
      ${selIt ? opWhy(selIt, O) : ""}
      ${heavy.length ? `<div class="op-sec"><div class="ovx-h"><h3>The most money in unusual contracts</h3><span class="ovx-hint">each card is one contract's total for the day, not a single trade</span></div><div class="opc-row">${heavy.map((u) => opContractCard(u, u.ticker, true)).join("")}</div></div>` : ""}
      <section class="ovx op-score"><div class="ovx-h"><h3>How the Activity Score works</h3><span class="ovx-hint">0 to 100</span></div>
        <div class="opsc">${[...OP_CATS].reverse().map(([lo, n, k], i, a) => `<div class="${k}"><b>${n}</b><span class="num">${lo} to ${i < a.length - 1 ? a[i + 1][0] - 1 : 100}</span></div>`).join("")}</div>
        <p class="ovx-p">The score adds up four measured parts: volume against the contracts already open, the share of money in unusual contracts, how many contracts are unusual, and (once five sessions are on file) volume against the name's own recent days. It measures how unusual the activity is. It does not measure the chance that a stock rises or falls.</p></section>
      <details class="ov-detail op-learn"><summary><span><b>New to options?</b><i>six short definitions</i></span><em aria-hidden="true"></em></summary><div class="ov-detail-in"><dl class="opl">${OP_LEARN.map(([q, a]) => `<div><dt>${q}</dt><dd>${a}</dd></div>`).join("")}</dl></div></details>
      <p class="op-foot">Alerts for options activity are not available yet: they need a checker that runs on every refresh and a way to deliver the message, which OneView does not have for options. Everything here is information, not advice.</p>
    </section>`;
  }
  function opRerender(focusWhy) {
    if (currentView !== "smart" || !report) return; const el = $("#app .op3"); if (!el) return; ovcHide();
    const tmp = document.createElement("div"); tmp.innerHTML = secOptions(report); const n = tmp.firstElementChild; n.classList.add("no-anim"); el.replaceWith(n);
    if (focusWhy) { const w = $("[data-op-why]"); if (w) { w.focus({ preventScroll: true }); w.scrollIntoView({ block: "nearest", behavior: "smooth" }); } }
  }
  document.addEventListener("click", (e) => {
    const root = e.target.closest(".op3"); if (!root) return;
    const md = e.target.closest("[data-op-mode]"); if (md) { opMode = md.getAttribute("data-op-mode"); try { localStorage.setItem("mu-op-mode", opMode); } catch (er) { /* private window */ } opRerender(); const again = $(`[data-op-mode="${opMode}"]`); if (again) again.focus({ preventScroll: true }); return; }
    const sl = e.target.closest("[data-op-sel]"); if (sl) { const t = sl.getAttribute("data-op-sel"); opSel = opSel === t && sl.matches(".opn .btn") ? null : t; opRerender(!!opSel); return; }
    if (e.target.closest("[data-op-close]")) { const t = opSel; opSel = null; opRerender(); const b = $(`.opn [data-op-sel="${t}"]`); if (b) b.focus({ preventScroll: true }); }
  });

  // ---------------------------------------------------------------- smart money
  const SM = {
    conv: ["Distribution: insiders selling, institutions trimming.", "Quiet: routine activity only.", "Accumulation: a real insider buy or clear institutional adds.", "Cluster buying: several informed buyers with real money."],
    who: { insiders_buying: "Insiders are buying on the open market.", insiders_selling: "Insiders are selling beyond routine diversification.", institutions_adding: "Top holders added in the latest filings.", institutions_trimming: "Top holders trimmed.", politicians_buying: "Members of Congress reported purchases.", shorts_pressing: "Short interest is rising into the move.", nobody: "No informative activity." },
  };
  const smBadge = (s) => {
    const m = s && s.smart; if (!m || !m.ai) return "";
    const c = m.ai.conviction.score;
    const label = c >= 2.5 ? "smart money: cluster buying" : c >= 1.5 ? "smart money: buying" : c < 0.5 ? "smart money: selling" : "smart money: quiet";
    const cl = c >= 1.5 ? "ok" : c < 0.5 ? "bad" : "";
    return `<span class="tag ${cl}" title="${esc(SM.conv[Math.round(c)])} Score ${c.toFixed(1)} of 3.">${label}</span>`;
  };
  function secSmart(r) {
    const S = r.smart_money; if (!S || !S.rows || !S.rows.length) return "";
    const rows = S.rows.filter((m) => m.ai).slice().sort((a, b) => b.ai.conviction.score - a.ai.conviction.score);
    const sig = (m) => {
      const ins = m.insider || {}, inst = m.institutions || {}, sh = m.short || {}, cg = m.congress || [];
      const buys = (ins.open_market_buys_90d || []).length, sells = (ins.open_market_sales_90d || []).length;
      const cells = [
        { k: "Insiders", st: buys ? "yes" : sells ? "no" : "na", t: buys ? `${buys} buy${buys > 1 ? "s" : ""} · ${fcap(ins.buy_value_90d)}` : sells ? `${sells} sale${sells > 1 ? "s" : ""} · ${fcap(ins.sell_value_90d)}` : "quiet" },
        { k: "Funds", st: isNum(inst.top10_avg_change) ? (inst.top10_avg_change > 0.01 ? "yes" : inst.top10_avg_change < -0.01 ? "no" : "na") : "na", t: isNum(inst.top10_avg_change) ? `top-10 ${fpct(inst.top10_avg_change * 100, 0)}` : "no data" },
        { k: "Congress", st: cg.some((c) => c.type === "buy") ? "yes" : cg.some((c) => c.type === "sale") ? "no" : "na", t: cg.length ? `${cg.filter((c) => c.type === "buy").length} buy · ${cg.filter((c) => c.type === "sale").length} sell` : "none" },
        { k: "Shorts", st: isNum(sh.change_pct) ? (sh.change_pct < -5 ? "yes" : sh.change_pct > 5 ? "no" : "na") : "na", t: isNum(sh.change_pct) ? `${fpct(sh.change_pct, 0)} m/m · ${isNum(sh.short_pct_float) ? (sh.short_pct_float * 100).toFixed(0) + "% float" : ""}` : "no data" },
      ];
      return `<div class="sig">${cells.map((c) => `<div class="sig-cell ${c.st}" title="${esc(c.k)}: ${esc(c.t)}"><span class="sig-k">${c.k}</span><span class="sig-v">${esc(c.t)}</span></div>`).join("")}</div>`;
    };
    const meter = (v) => `<div class="meter" title="conviction ${v.toFixed(1)} of 3">${[0, 1, 2].map((i) => `<span class="${v >= i + 0.5 ? "on" : ""}"></span>`).join("")}</div>`;
    const dataWho = (m) => {                       // the card's label comes from the filings themselves, so the heading can never contradict the line under it
      const ins = m.insider || {}, inst = m.institutions || {}, cg = m.congress || [], sh = m.short || {};
      const buys = (ins.open_market_buys_90d || []).length, sells = (ins.open_market_sales_90d || []).length || ((ins.sell_value_90d || 0) > 0 ? 1 : 0);
      if (buys && sells) return ["insiders mixed", "flat"]; if (buys) return ["insiders buying", "up"]; if (sells) return ["insiders selling", "down"];
      if (isNum(inst.top10_avg_change) && inst.top10_avg_change > 0.01) return ["big holders adding", "up"]; if (isNum(inst.top10_avg_change) && inst.top10_avg_change < -0.01) return ["big holders trimming", "down"];
      if (cg.some((c) => c.type === "buy")) return ["congress buying", "up"]; if (isNum(sh.change_pct) && sh.change_pct > 5) return ["shorts pressing", "down"]; return ["quiet", "flat"]; };
    const card = (m) => { const c = m.ai.conviction.score; const b = (m.insider.open_market_buys_90d || [])[0]; const [wl, wc] = dataWho(m);
      const headline = b ? `${b.insider} (${(b.position || "").toLowerCase().replace("chief executive officer", "CEO").replace("chief financial officer", "CFO")}) bought ${fcap(b.value)} · ${b.date.slice(5)}` : wl === "insiders selling" ? `${fcap(m.insider.sell_value_90d)} sold by insiders in 90 days` : SM.who[m.ai.who.choice];
      return `<article class="sm-card ${c >= 1.5 ? "acc" : c < 0.5 ? "dist" : "quiet"}" data-open="${esc(m.ticker)}">
        <div class="sm-head"><b class="sm-t">${esc(m.ticker)}</b>${meter(c)}<span class="sm-who pill ${wc}">${wl}</span></div>
        <div class="sm-line">${esc(headline)}</div>
        ${sig(m)}
      </article>`; };
    const groups = [["Accumulating", rows.filter((m) => m.ai.conviction.score >= 1.5), "Informed money is adding"], ["Quiet", rows.filter((m) => m.ai.conviction.score >= 0.5 && m.ai.conviction.score < 1.5), "Nothing informative either way"], ["Distributing", rows.filter((m) => m.ai.conviction.score < 0.5), "Insiders or funds are selling"]];
    const allBuys = rows.flatMap((m) => (m.insider.open_market_buys_90d || []).map((b) => ({ t: m.ticker, ...b }))).filter((b) => b.value).sort((a, b) => b.value - a.value);
    const allSells = rows.map((m) => ({ t: m.ticker, v: m.insider.sell_value_90d || 0 })).filter((x) => x.v).sort((a, b) => b.v - a.v);
    const tot = (arr, f) => arr.reduce((n, x) => n + f(x), 0);
    const stat = (l, v, sub, cl) => `<div class="tile"><div class="tile-label">${l}</div><div class="tile-value ${cl || ""}">${v}</div><div class="tile-sub">${sub || ""}</div></div>`;
    const cg = S.congress_top || [];
    const head = `<div class="grid c5" style="margin-bottom:12px">
      ${stat("Accumulating / quiet / distributing", `<span class="up">${groups[0][1].length}</span> / ${groups[1][1].length} / <span class="down">${groups[2][1].length}</span>`, `${rows.length} names scored by the model`)}
      ${stat("Insider buying, 90 days", fcap(tot(allBuys, (b) => b.value)), allBuys[0] ? `largest: ${allBuys[0].t} ${fcap(allBuys[0].value)} (${allBuys[0].insider})` : "none", "up")}
      ${stat("Insider selling, 90 days", fcap(tot(allSells, (x) => x.v)), allSells[0] ? `largest: ${allSells[0].t} ${fcap(allSells[0].v)}` : "none", "down")}
      ${stat("Congress most bought", cg[0] ? `${cg[0].ticker} ×${cg[0].buys}` : "n/a", cg.slice(1, 4).map((x) => `${x.ticker} ×${x.buys}`).join(" · "))}
      ${stat("Read the strip", '<span class="sig demo"><span class="sig-cell yes"><span class="sig-k">buying</span></span><span class="sig-cell na"><span class="sig-k">quiet</span></span><span class="sig-cell no"><span class="sig-k">selling</span></span></span>', "insiders · funds · Congress · shorts, left to right")}
    </div>`;
    const cols = groups.map(([name, arr, sub]) => `<div class="sm-col"><h3>${name} <span class="muted">${arr.length} · ${sub}</span></h3>${arr.map(card).join("") || '<div class="empty">none</div>'}</div>`).join("");
    const src = `<div class="src-line"><b>Sources and delays:</b> insider trades from SEC filings via Yahoo, posted up to 2 business days after the trade · big holders from quarterly filings, up to 45 days old · Congress trades from STOCK Act filings, 30 to 45 days late · short interest published twice a month. ${S.rows.some((m) => m.congress && m.congress.length) ? "" : "Congress feed: nothing returned this build."}</div>`;
    return `<section class="sm-section"><h2>Filings and flow <span class="muted">what insiders, big holders and Congress have reported · click a card for the full analysis</span></h2>
      ${src}${head}
      <div class="sm-board">${cols}</div></section>`;
  }

  // ---------------------------------------------------------------- theme screen: who can run
  const TH = {
    stage: { early: "Early: leaders just breaking out, most groups still flat.", mid: "Mid: leaders extended, second-tier groups turning up; participation broadening.", late: "Late: nearly every group up and extended; laggards running.", exhausted: "Exhausted: leaders rolling over while laggards spike.", broken: "Broken: most groups in downtrends." },
    phase: { leader: "Leading the group", catching_up: "Catching up", laggard: "Lagging", extended: "Extended after a vertical run", broken: "Broken" },
    lev: ["peripheral", "meaningful", "core", "pure play"],
    levPlain: ["Barely tied to the theme", "Partly tied to the theme", "Core to the theme", "Pure play on the theme"],
    move: ["market-like", "amplified", "explosive", "parabolic candidate"],
    movePlain: ["Moves like the market", "Moves more than the market", "Can move a lot in a day", "Can go parabolic"],
    phasePlain: { leader: "Already leading. Chase less; buy pullbacks.", catching_up: "Just starting to move. Often the better entry.", laggard: "Has not moved yet. Needs a trigger first.", extended: "Ran too far, too fast. Wait for a rest.", broken: "Trend is broken. Leave it alone." },
    phaseCls: { leader: "up", catching_up: "up2", laggard: "flat", extended: "warn", broken: "down" },
    fund: ["story only", "mixed", "supported", "underpriced"],
    group: { compute: "Compute", memory_storage: "Memory & storage", networking_optics: "Networking & optics", servers_cooling: "Servers & cooling", power: "Power", semicap: "Chip equipment", real_estate: "Data-center REITs", platforms: "Hyperscalers & clouds" },
  };
  let themeGroup = "all";
  function secTheme(r) {
    const T_ = r.theme; if (!T_ || !T_.rows || !T_.rows.length) return "";
    const ai = T_.ai;
    const head = ai ? `<div class="hz-cross th-cross">
        <div class="tile"><div class="tile-label">Where the theme is</div><div class="tile-value small">${pretty(ai.stage.choice)}</div>${explain(TH.stage[ai.stage.choice] || "")}<div class="tile-sub">${convTag(ai.stage.confidence)}</div></div>
        <div class="tile"><div class="tile-label">Likely next leg</div><div class="tile-value small">${TH.group[ai.next_group.choice] || pretty(ai.next_group.choice)}</div>${explain("The part of the stack whose relative strength is turning while the leaders rest.")}<div class="tile-sub">${convTag(ai.next_group.confidence)}</div></div>
        <div class="tile"><div class="tile-label">How to read the strip below</div><div class="tile-value small">Pick a part of the stack</div>${explain("Each box is one part of the data-center build-out. The number is how the group did against the S&P over one month; the bar is how many of its names are in an uptrend. Money rotates through these boxes: the leaders run first, then the next ones. Click a box to see its names.")}</div>
      </div>` : "";
    const groups = ["all", ...Object.keys(TH.group).filter((k) => T_.rows.some((x) => x.group === k))];
    const gstat = (k) => (T_.groups || []).find((g) => g.group === k) || {};
    const allRel = (T_.groups || []).filter((g) => isNum(g.avg_rel_vs_spy_1m)); const allAvg = allRel.length ? allRel.reduce((n, g) => n + g.avg_rel_vs_spy_1m, 0) / allRel.length : null;
    const tabs = groups.map((k) => { const g = k === "all" ? { avg_rel_vs_spy_1m: allAvg, share_in_uptrend: allRel.length ? allRel.reduce((n, x) => n + (x.share_in_uptrend || 0), 0) / allRel.length : null, n: T_.rows.length } : gstat(k);
      const rel = g.avg_rel_vs_spy_1m, up = g.share_in_uptrend, c = cls(rel);
      return `<button class="gsel ${themeGroup === k ? "active" : ""} ${c}" data-theme-group="${k}"><span class="gsel-n">${k === "all" ? "All names" : TH.group[k]}</span><span class="gsel-v mono ${c}">${isNum(rel) ? fpct(rel, 1) : "n/a"}</span><span class="gsel-s"><i class="gsel-bar"><b style="width:${isNum(up) ? (up * 100).toFixed(0) : 0}%"></b></i>${isNum(up) ? Math.round(up * 100) + "% in uptrend" : ""}${isNum(g.n) ? ` · ${g.n}` : ""}</span></button>`; }).join("");
    const rows = T_.rows.filter((x) => themeGroup === "all" || x.group === themeGroup).map((x) => {
      const a = x.ai || {}, t = x.technicals, f = x.fundamentals || {};
      const ph = a.phase ? a.phase.choice : "";
      const rk = x.rank || 0, rkWord = words(rk, 1.0001, SCORE_WORDS), rkCls = rk >= 0.75 ? "up" : rk >= 0.5 ? "up2" : rk >= 0.25 ? "flat" : "down";
      const lev = a.theme_leverage ? Math.round(a.theme_leverage.score) : null, mv = a.move_potential ? Math.round(a.move_potential.score) : null;
      const flags = [...(x.tags || []).map((g) => `<span class="tag ${g === "extended" ? "bad" : g === "earnings_soon" ? "warn" : g === "new_high" ? "ok" : "acc"}">${pretty(g)}</span>`), smBadge(x), opBadge(x)].filter(Boolean).join("");
      return `<tr>
        <td class="sym">${tlogo(x.ticker)}<b>${esc(x.ticker)}</b><div class="meta2">${esc(x.name || "")} · ${TH.group[x.group] || x.group}</div></td>
        <td class="th-run"><b class="${rkCls}">${rkWord}</b><span class="mono muted">${(rk * 100).toFixed(0)}</span><div class="th-bar"><i class="${rkCls}" style="width:${(rk * 100).toFixed(0)}%"></i></div></td>
        <td class="th-ph">${ph ? `<span class="pill ${TH.phaseCls[ph] || "flat"}">${TH.phase[ph] || pretty(ph)}</span><div class="meta2">${TH.phasePlain[ph] || ""}</div>` : '<span class="muted">n/a</span>'}</td>
        <td class="th-lv">${lev != null ? `<div class="dots">${[0, 1, 2].map((i) => `<i class="${i < lev ? "on" : ""}"></i>`).join("")}</div><div class="meta2">${TH.levPlain[lev]}</div>` : '<span class="muted">n/a</span>'}</td>
        <td class="th-mv">${mv != null ? `<div class="dots mv">${[0, 1, 2].map((i) => `<i class="${i < mv ? "on" : ""}"></i>`).join("")}</div><div class="meta2">${TH.movePlain[mv]}</div>` : '<span class="muted">n/a</span>'}</td>
        <td class="num">${fnum(x.last_price)}<div class="delta ${cls(x.chg_pct)}">${arrow(x.chg_pct)} ${fpct(x.chg_pct)}</div></td>
        <td class="num"><span class="${cls(x.rel_1m)}">${fpct(x.rel_1m, 0)}</span><div class="meta2">vs S&amp;P, 1 month</div></td>
        <td class="th-fl">${flags || '<span class="muted">n/a</span>'}</td>
        <td><a class="btn sm ghost" href="${tvLink(x.ticker)}" target="_blank" rel="noopener">Chart</a></td></tr>`;
    }).join("");
    const legend = `<div class="th-legend"><span><b>Run score</b> how likely the name is to move if the theme runs: strong, good, modest or weak.</span><span><b>Phase</b> where it is in its own move.</span><span><b>Theme tie</b> how much of its business is the theme (dots: one to three).</span><span><b>Move size</b> how big its moves tend to be.</span></div>`;
    return `<section class="th-section"><h2>${esc(T_.name)}: who can run <span class="muted">${T_.rows.length} names by role in the stack · ranked by theme leverage × move potential × trend × volatility × relative strength · SPY ${fpct(T_.spy_ret_1m, 1)} / ${fpct(T_.spy_ret_3m, 1)} over 1 / 3 months</span></h2>
      ${head}
      <div class="gstrip">${tabs}</div>
      ${legend}
      <div class="tbl-wrap"><table class="tbl th-tbl"><thead><tr><th>Name</th><th>Run score</th><th>Phase</th><th>Theme tie</th><th>Move size</th><th>Price</th><th>1 month</th><th>Flags</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }

  // ---------------------------------------------------------------- big picture: 1 / 3 / 6 / 12 months
  function secHorizons(r) {
    const H = r.horizons; if (!H || !H.assets || !H.assets.length) return "";
    const cx = H.ai;
    const keys = Object.keys(H.windows);
    const cell = (a, k) => {
      const h = a.horizons[k] || {}; const y = a.kind === "yield";
      const v = y ? h.change_bp : h.return_pct; const c = cls(v, y);
      const pos = h.range_pos;
      return `<td class="num hz ${c}"><div class="hz-v">${arrow(v)} ${y ? fbp(v) : fpct(v, 1)}</div><div class="hz-pos" title="where price sits in this window's range"><span class="bar"><span class="bar-fill" style="width:${isNum(pos) ? (pos * 100).toFixed(0) : 0}%"></span></span><span class="muted">${isNum(pos) ? (pos * 100).toFixed(0) + "% of range" : "n/a"}</span></div><div class="meta2">dd ${fpct(h.max_drawdown_pct, 1)} · ${pretty(h.structure || "")}</div></td>`;
    };
    const rows = H.assets.map((a) => {
      const ai = a.ai || {}; const y = a.kind === "yield";
      const read = ai.regime ? `<div class="hz-read"><b>${pretty(ai.regime.choice)}</b> ${conf(ai.regime.confidence)}<div class="explain">${HZ.regime[ai.regime.choice] || ""} ${HZ.alignment[(ai.alignment || {}).choice] || ""} ${ai.strength ? HZ.strength[Math.round(ai.strength.score)] : ""}</div></div>` : "";
      return `<tr class="clickable hz-row" data-hz="${esc(a.symbol)}">
        <td class="sym">${tlogo(a.label)}<b>${esc(a.label)}</b><div class="meta2">${esc(a.symbol)} · ${y ? fnum(a.last, 3) + "%" : fnum(a.last)} <span class="delta ${cls(a.chg_pct, y)}">${fpct(a.chg_pct)}</span></div><div class="meta2">${a.above_sma50 == null ? "" : (a.above_sma50 ? "above" : "below") + " 50d · "}${a.above_sma200 == null ? "" : (a.above_sma200 ? "above" : "below") + " 200d"} · RSI ${fnum(a.rsi14, 0)}</div></td>
        ${keys.map((k) => cell(a, k)).join("")}
        <td class="hz-readcell">${read}</td></tr>
      <tr class="hz-chart-row" data-hz-chart="${esc(a.symbol)}" hidden><td colspan="${keys.length + 2}"><div class="chart" data-chart-weekly="${esc(a.symbol)}"></div><div class="legend"><span>52 weekly candles · </span><span><i class="k1"></i>10-week average</span><span><i class="k2"></i>40-week average</span></div></td></tr>`;
    }).join("");
    const cross = cx ? `<div class="hz-cross">
        <div class="tile"><div class="tile-label">Macro picture, last 3 to 6 months</div><div class="tile-value small">${pretty(cx.macro_read.choice)}</div>${explain(HZ.macro[cx.macro_read.choice] || "")}<div class="tile-sub">${convTag(cx.macro_read.confidence)}</div></div>
        <div class="tile"><div class="tile-label">Equity lean, next 3 months</div><div class="tile-value small ${{ higher: "up", lower: "down" }[cx.equity_lean_3m.choice] || "flat"}">${cx.equity_lean_3m.choice}</div>${explain(HZ.lean[cx.equity_lean_3m.choice] || "")}<div class="tile-sub">${convTag(cx.equity_lean_3m.confidence)} · a lean, not a forecast</div></div>
        <div class="tile"><div class="tile-label">Biggest risk to the trend</div><div class="tile-value small">${pretty(cx.biggest_risk.choice)}</div>${explain(HZ.risk[cx.biggest_risk.choice] || "")}<div class="tile-sub">${convTag(cx.biggest_risk.confidence)}</div></div>
      </div>` : "";
    return `<section class="hz-section"><h2>Big picture: 1, 3, 6 and 12 months <span class="muted">S&amp;P futures, Nasdaq 100, gold, oil, 10-year · return, position in range, drawdown, structure · click a row for the weekly chart</span></h2>
      ${cross}
      <div class="tbl-wrap"><table class="tbl hz-tbl"><thead><tr><th>Asset</th>${keys.map((k) => `<th>${k.replace("m", " month").replace("1 month", "1 month").replace("12 month", "12 months").replace("3 month", "3 months").replace("6 month", "6 months")}</th>`).join("")}<th>Model read</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }

  function weeklyChart(el, bars, levels, height) {
    if (!window.LightweightCharts || !bars || !bars.length) { el.innerHTML = '<div class="muted" style="padding:20px">chart unavailable</div>'; return; }
    const dark = document.documentElement.getAttribute("data-theme") === "dark" || (!document.documentElement.getAttribute("data-theme") && matchMedia("(prefers-color-scheme: dark)").matches);
    const chart = mkChart(LightweightCharts, el, { height: height || 220, layout: { background: { color: "transparent" }, textColor: cssVar("--muted") || tok("zinc-450"), fontSize: 11 },
      grid: { vertLines: { color: dark ? tok("zinc-800") : tok("zinc-100") }, horzLines: { color: dark ? tok("zinc-800") : tok("zinc-100") } },
      rightPriceScale: { borderColor: cssVar("--border") }, timeScale: { borderColor: cssVar("--border") }, crosshair: { mode: 0 }, handleScroll: false, handleScale: false });
    const up = cssVar("--up"), down = cssVar("--down");
    const s = chart.addCandlestickSeries({ upColor: up, downColor: down, borderUpColor: up, borderDownColor: down, wickUpColor: up, wickDownColor: down });
    s.setData(bars.map((b) => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })));
    const sma = (n) => { const out = []; for (let i = n - 1; i < bars.length; i++) { let a = 0; for (let j = i - n + 1; j <= i; j++) a += bars[j].c; out.push({ time: bars[i].t, value: a / n }); } return out; };
    if (bars.length >= 10) chart.addLineSeries({ color: cssVar("--s1"), lineWidth: 1, priceLineVisible: false, lastValueVisible: false }).setData(sma(10));
    if (bars.length >= 40) chart.addLineSeries({ color: cssVar("--s2"), lineWidth: 1, priceLineVisible: false, lastValueVisible: false }).setData(sma(40));
    (levels || []).forEach((l) => { if (isNum(l.price)) s.createPriceLine({ price: l.price, color: l.color || cssVar("--muted"), lineWidth: l.width || 1, lineStyle: l.style == null ? 2 : l.style, axisLabelVisible: true, title: l.title }); });
    chart.timeScale().fitContent();
    const ro = new ResizeObserver(() => chart.applyOptions({ width: el.clientWidth })); ro.observe(el);
    charts.push({ chart, ro });
  }

  // ---------------------------------------------------------------- HOME right column: live news feed
  function feedItems(r) { return newsItems.length ? newsItems : (r.headlines || []); }
  function feedHtml(r) {
    const items = feedItems(r).filter((h) => h.ai && ((h.ai.actionable && h.ai.actionable.p >= 0.5) || (h.ai.impact && h.ai.impact.score >= 1.5))).slice(0, 40);
    if (!items.length) return '<li class="muted" style="padding:8px 0">Nothing market-moving in the last hours. Headlines that cannot move prices are left out on purpose.</li>';
    return items.map((h) => { const a = h.ai; const d = a ? a.direction.choice : null; const dc = { bullish: "up", bearish: "down" }[d] || "flat";
      return `<li class="feed-item ${h._new ? "fresh" : ""}"><div class="feed-meta"><samp data-age="${Date.parse(h.published) || ""}" title="${esc(timeET(h.published))} ET">${feedAge(Date.parse(h.published)) || esc(timeET(h.published).slice(6))}</samp>${(h.related_tickers || []).slice(0, 3).map((t) => `<span class="tag feed-tk" data-ticker-page="${esc(t)}">${tlogo(t, "sm")}${esc(t)}</span>`).join("")}${a ? `<span class="pill ${dc}">${arrow({ bullish: 1, bearish: -1 }[d] || 0)} ${d}</span><span class="muted">impact ${a.impact.score.toFixed(1)}</span>` : ""}</div>
        ${h.url ? `<a class="feed-h" href="${esc(h.url)}" target="_blank" rel="noopener">${esc(headText(h.headline))}</a>` : `<span class="feed-h">${esc(headText(h.headline))}</span>`}
        <div class="meta2">${esc(h.source || "")}${a && a.theme ? ` · ${pretty(a.theme.choice)}` : ""}</div></li>`; }).join("");
  }
  // the feed shows it is alive: ages tick, a pulse marks the last check, new headlines slide in, and the list drifts on its own
  const feedAge = (ms) => { if (!ms) return ""; const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.floor(m / 60) + " h ago" : Math.floor(m / 1440) + " d ago"; };
  let feedCheckedAt = 0, feedNewN = 0, feedHold = 0, feedLast = 0, feedPos = 0;
  function feedTick() {
    const st = $("#feed-stamp"); if (!st || STATIC_MODE) return;
    const sec = feedCheckedAt ? Math.round((Date.now() - feedCheckedAt) / 1000) : null;
    st.innerHTML = `<i class="feed-dot"></i><b>Live</b> ${sec == null ? "connecting" : sec < 5 ? "checked just now" : "checked " + sec + "s ago"}${feedNewN ? ` · <em>${feedNewN} new</em>` : ""}`;
    if (sec == null || sec % 15 === 0) document.querySelectorAll("#feed [data-age]").forEach((el) => { const v = feedAge(Number(el.getAttribute("data-age"))); if (v) el.textContent = v; });
  }
  function feedDrift(now) {                              // a slow upward drift; any touch, wheel or hover hands control back to the reader
    requestAnimationFrame(feedDrift);
    const el = $("#feed"); const dt = Math.min(100, now - (feedLast || now)); feedLast = now;
    if (!el || document.hidden || now < feedHold || el.matches(":hover") || el.scrollHeight <= el.clientHeight + 4) { if (el) feedPos = el.scrollTop; return; }
    if (Math.abs(el.scrollTop - feedPos) > 2) { feedPos = el.scrollTop; feedHold = now + 6000; return; }   // the reader moved it
    feedPos += dt * 0.014; el.scrollTop = feedPos;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) { feedHold = now + 2500; setTimeout(() => { el.scrollTo({ top: 0, behavior: "smooth" }); feedPos = 0; }, 1800); feedHold = now + 4500; }
  }
  if (!STATIC_MODE && !(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches)) requestAnimationFrame(feedDrift);
  if (!STATIC_MODE) { setInterval(feedTick, 1000); ["wheel", "touchstart", "pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, (e) => { if (e.target && e.target.closest && e.target.closest("#feed")) feedHold = performance.now() + 8000; }, { passive: true, capture: true })); }
  async function pollNews() {
    if (STATIC_MODE || !report) return;
    try {
      const j = await (await api("/api/news", { cache: "no-store" })).json();
      const items = j.items || [];
      items.forEach((x) => { x._new = newsSeen.size > 0 && !newsSeen.has(x.id); });
      items.forEach((x) => newsSeen.add(x.id));
      newsItems = items;
      const fresh = items.filter((x) => x._new).length; if (fresh) feedNewN = fresh;
      const el = $("#feed"); if (el) { const keep = el.scrollTop; el.innerHTML = feedHtml(report); if (fresh) { el.scrollTo({ top: 0, behavior: "smooth" }); feedPos = 0; feedHold = performance.now() + 6000; } else el.scrollTop = keep; wireStocks(); }
      feedCheckedAt = Date.now(); feedTick();
    } catch (e) { /* server restarting */ }
  }
  function secToday(r) {
    const cal = (r.calendar || []).slice(0, 4).map((c) => `<li><samp>${esc(c.time_et)}</samp> ${esc(c.title)}</li>`).join("") || "<li class=\"muted\">no relevant events</li>";
    const earn = (r.earnings || []).slice(0, 5).map((e) => `<b>${esc(e.symbol)}</b> <span class="muted">${esc(e.report_time)}</span>`).join(" · ") || '<span class="muted">none</span>';
    return `<aside class="today">
      ${discPanel()}
      <section class="panel"><h3>Today, ${esc(r.session_date)}</h3><ul class="list">${cal}</ul><div class="meta2" style="margin-top:6px">Earnings: ${earn}</div></section>
      <section class="panel feed-panel"><h3>News that can move the market <span id="feed-stamp" class="muted feed-stamp" style="letter-spacing:0;text-transform:none">${STATIC_MODE ? "from the latest build" : '<i class="feed-dot"></i><b>Live</b> connecting'}</span></h3>
        <ul class="feed" id="feed">${feedHtml(r)}</ul></section>
    </aside>`;
  }
  // ---------------------------------------------------------------- sections
  function secRegime(r) {
    const g = r.regime;
    if (!g) return `<section class="card"><div class="muted">${r.ai_enabled ? "Regime call unavailable this build." : "AI judgments disabled for this build."}</div></section>`;
    const volL = ["Quiet", "Normal", "Elevated", "Extreme"];
    const toneCls = { risk_on: "up", risk_off: "down", mixed: "flat" }[g.tone.choice];
    const tile = (label, value, sub, why) => `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value small">${value}</div>${explain(why)}<div class="tile-sub">${sub}</div></div>`;
    const vi = Math.round(g.volatility.score);
    return `<section><h2>How the market feels today <span class="muted">model read of the overnight tape, rates, flows and news</span></h2><div class="regime">
      <div class="tile hero"><div class="tile-label">Mood</div><div class="tile-value ${toneCls}">${pretty(g.tone.choice).toUpperCase()}</div>${explain(EX.tone[g.tone.choice])}<div class="tile-sub">${convTag(g.tone.confidence)}</div></div>
      <div class="tile"><div class="tile-label">Expected swings</div><div class="tile-value small">${volL[vi]}</div>${explain(EX.vol[vi])}<div class="tile-sub">${bar(g.volatility.score, 3)} ${volL[vi].toLowerCase()} ${convTag(g.volatility.confidence)}</div></div>
      ${tile("What's driving it", pretty(g.driver.choice), convTag(g.driver.confidence), EX.driver[g.driver.choice] || "")}
      ${tile("Who should lead", esc(leaderLabel(r, pretty(g.leadership.choice))), leadingSector(r) ? "top of today's industry table" : convTag(g.leadership.confidence), (leadingSector(r) ? "The strongest industry group in today's table leads the tape. " : "") + (EX.lead[g.leadership.choice] ? "Model view: " + EX.lead[g.leadership.choice] : ""))}
      ${tile("Interest rates", `<span class="${{ tailwind: "up", headwind: "down", growth_scare: "warn" }[g.rates_read.choice] || "flat"}">${pretty(g.rates_read.choice)}</span>`, convTag(g.rates_read.confidence), EX.rates[g.rates_read.choice] || "")}
      ${tile("Where money is going", pretty(g.flow_read.choice), convTag(g.flow_read.confidence), EX.flow[g.flow_read.choice] || "")}
    </div></section>`;
  }

  function secMacro(r) {
    const inv = new Set(["^VIX", "^TNX", "DX-Y.NYB"]);
    const tiles = r.macro.map((m) => {
      const c = cls(m.change_pct, inv.has(m.symbol));
      const val = m.kind === "yield" ? fnum(m.last, 2) + "%" : fnum(m.last, (m.last || 0) < 1000 ? 2 : 1);
      const chg = m.kind === "yield" ? `${arrow(m.change)} ${fbp((m.change || 0) * 100)}` : `${arrow(m.change_pct)} ${fpct(m.change_pct)}`;
      return `<div class="tape-item"><div class="tile-label">${esc(m.label)}</div><div class="tile-row"><span class="tile-value">${val}</span><span class="delta ${c}">${chg}</span></div>${spark(m.spark, c)}</div>`;
    }).join("");
    return `<section><h2>What moved overnight <span class="muted">futures, ${term("vix", "VIX")}, yields, dollar, oil, gold, bitcoin · change vs prior close · 5-day line</span></h2><div class="tape">${tiles}</div></section>`;
  }

  function secIndexesWeekly(r) {
    const cards = r.indices.map((i) => {
      const t = i.technicals, c = cls(i.chg_pct), L = i.weekly_levels || {};
      const trendCls = { up: "up", down: "down", mixed: "flat" }[t.trend];
      return `<div class="card idx">
        <div class="detail-head"><b>${esc(i.symbol)}</b><span class="muted">${esc(i.name)}</span><span class="px">${fnum(i.last)}</span><span class="delta ${c}">${arrow(i.chg_pct)} ${fpct(i.chg_pct)}</span><span class="tag ${trendCls}">trend ${t.trend}</span>${L.structure ? `<span class="tag">${pretty(L.structure).replace("hh hl", "").replace("lh ll", "").trim()}</span>` : ""}</div>
        <div class="chart wk" data-chart-weekly-idx="${esc(i.symbol)}"></div>
        <div class="lvl"><span class="lvl-r"><i></i>Resistance ${fnum(L.resistance)} <span class="muted">${isNum(L.resistance_pct) ? fpct(L.resistance_pct, 1) : ""}</span></span><span class="lvl-s"><i></i>Support ${fnum(L.support)} <span class="muted">${isNum(L.support_pct) ? fpct(L.support_pct, 1) : ""}</span></span><span class="lvl-x"><i></i>52-week ${fnum(L.lo52)} to ${fnum(L.hi52)}</span><span class="muted">${term("rsi", "RSI")} ${fnum(t.rsi14, 0)} · 1m <span class="${cls(t.ret_1m)}">${fpct(t.ret_1m, 1)}</span> · 3m <span class="${cls(t.ret_3m)}">${fpct(t.ret_3m, 1)}</span></span></div>
      </div>`;
    }).join("");
    return `<section class="idx-section"><h2>The big indexes, weekly <span class="muted">52 weekly candles · support and resistance are the nearest weekly swing low and high · thin lines: 10 and 40-week averages</span></h2><div class="idx-grid">${cards}</div></section>`;
  }
  function secIndices(r) {
    const cards = r.indices.map((i) => {
      const t = i.technicals, c = cls(i.chg_pct);
      const pos = t.range_pos_52w;
      const trendCls = { up: "up", down: "down", mixed: "flat" }[t.trend];
      const b = (v) => (v == null ? '<span class="muted">n/a</span>' : v ? '<span class="up">above</span>' : '<span class="down">below</span>');
      return `<div class="card">
        <div class="detail-head"><b>${esc(i.symbol)}</b><span class="muted">${esc(i.name)}</span><span class="px">${fnum(i.last)}</span><span class="delta ${c}">${arrow(i.chg_pct)} ${fpct(i.chg_pct)}</span><span class="tag ${trendCls}">trend ${t.trend}</span></div>
        <div class="chart" data-chart="${esc(i.symbol)}"></div>${i.price_action && i.price_action.pattern ? explain(`${PA.structure[i.price_action.structure] || ""} Last candle: ${pretty(i.price_action.pattern)}, closed ${(i.price_action.close_location * 100).toFixed(0)}% up its range on ${isNum(i.price_action.volume_vs_avg) ? i.price_action.volume_vs_avg.toFixed(1) + "× average volume" : "unknown volume"}.`) : ""}
        <div class="legend"><span><i class="k1"></i>SMA 20</span><span><i class="k2"></i>SMA 50</span><span>dashed lines: prior high / low, pivot</span></div>
        <div class="grid c2" style="margin-top:12px">
          <dl class="kv"><dt>${term("sma", "SMA 20 / 50 / 200")}</dt><dd>${b(t.above_sma20)} / ${b(t.above_sma50)} / ${b(t.above_sma200)}</dd><dt>${term("rsi", "RSI 14")}</dt><dd>${fnum(t.rsi14, 1)}</dd><dt>${term("atr", "ATR 14")}</dt><dd>${fnum(t.atr14)} (${fpct(t.atr_pct, 2, false)})</dd></dl>
          <dl class="kv"><dt>5d / 1m / 3m</dt><dd><span class="${cls(t.ret_5d)}">${fpct(t.ret_5d, 1)}</span> / <span class="${cls(t.ret_1m)}">${fpct(t.ret_1m, 1)}</span> / <span class="${cls(t.ret_3m)}">${fpct(t.ret_3m, 1)}</span></dd><dt>From 52w high</dt><dd class="${cls(t.pct_from_hi52)}">${fpct(t.pct_from_hi52, 1)}</dd><dt>52w range position</dt><dd>${isNum(pos) ? (pos * 100).toFixed(0) + "%" : "n/a"}</dd>
          <dt>Prev H / L / C</dt><dd>${fnum(t.prev_high)} / ${fnum(t.prev_low)} / ${fnum(t.prev_close)}</dd><dt>${term("pivot", "Pivot R1 / P / S1")}</dt><dd>${fnum(t.pivots.r1)} / ${fnum(t.pivots.p)} / ${fnum(t.pivots.s1)}</dd><dt>20d high / low</dt><dd>${fnum(t.hi20)} / ${fnum(t.lo20)}</dd></dl>
        </div></div>`;
    }).join("");
    return `<section><h2>The big indexes <span class="muted">S&amp;P 500, Nasdaq 100, Russell 2000, Dow · where price sits versus its ${term("sma", "moving averages")} and yesterday's range</span></h2><div class="grid c2">${cards}</div></section>`;
  }

  function secRates(r) {
    const R = r.rates || {};
    if (!R.curve || !R.curve.length) return `<section><h2>Rates</h2><div class="card muted">Yield curve unavailable.</div></section>`;
    const pts = (key) => R.curve.filter((c) => isNum(c[key])).map((c) => ({ x: Math.log(c.tenor_years * 12 + 1), y: c[key], title: `${c.label} ${c[key].toFixed(2)}%` }));
    const xl = R.curve.map((c) => ({ x: Math.log(c.tenor_years * 12 + 1), text: c.label })).filter((_, i) => i % 2 === 0 || i === R.curve.length - 1);
    const curve = lineChart([{ cls: "l3", points: pts("year_ago") }, { cls: "l2", points: pts("month_ago") }, { cls: "l1", points: pts("today"), dots: true }], { w: 620, h: 220, xlabels: xl, yfmt: (v) => v.toFixed(1) + "%" });
    const sp = R.spreads || {};
    const hist = (s) => ((s && s.history) || []).map((p, i) => ({ x: i, y: p.v }));
    const h2 = hist(sp["2s10s"]), h3 = hist(sp["3m10y"]);
    const n = Math.max(h2.length, 1);
    const lab = (s) => { const H = (s && s.history) || []; return [0, Math.floor(H.length / 2), H.length - 1].filter((i) => H[i]).map((i) => ({ x: i, text: H[i].t.slice(0, 7) })); };
    const spreads = lineChart([{ cls: "l2", points: h3 }, { cls: "l1", points: h2, area: true }], { w: 620, h: 200, xlabels: lab(sp["2s10s"]), yfmt: (v) => v.toFixed(0), zero: true });
    const ten = lineChart([{ cls: "l1", points: (R.ten_year_history || []).map((p, i) => ({ x: i, y: p.v })) }], { w: 620, h: 160, xlabels: [0, Math.floor((R.ten_year_history || []).length / 2), (R.ten_year_history || []).length - 1].filter((i) => (R.ten_year_history || [])[i]).map((i) => ({ x: i, text: R.ten_year_history[i].t.slice(0, 7) })), yfmt: (v) => v.toFixed(2) + "%" });
    const live = (R.live || []).map((y) => `<div class="tile mini"><div class="tile-label">${esc(y.label)} live</div><div class="tile-row"><span class="tile-value">${fnum(y.last, 3)}%</span><span class="delta ${cls(y.change_bp, true)}">${fbp(y.change_bp)}</span></div></div>`).join("");
    const s2 = (sp["2s10s"] || {}).latest, s3 = (sp["3m10y"] || {}).latest;
    return `<section><h2>Interest rates <span class="muted">the ${term("curve", "yield curve")} from FRED as of ${esc(R.as_of || "n/a")} · live yields from Yahoo</span></h2>
      ${explain(`Higher yields make bonds more attractive than stocks and hurt growth names most. The ${term("spread2s10s", "2s10s spread")} is ${fbp(s2)}: ${isNum(s2) && s2 < 0 ? "inverted, a classic recession warning" : "positive, the normal shape"}. The 10-year moved ${fbp(R.chg_10y_1m_bp)} over the last month.`)}
      <div class="grid c4" style="margin-bottom:12px">${live}
        <div class="tile mini"><div class="tile-label">2s10s spread</div><div class="tile-row"><span class="tile-value ${isNum(s2) && s2 < 0 ? "down" : ""}">${fbp(s2)}</span><span class="muted">3m10y ${fbp(s3)}</span></div></div>
        <div class="tile mini"><div class="tile-label">1-month change</div><div class="tile-row"><span class="muted">2Y</span><span class="delta ${cls(R.chg_2y_1m_bp, true)}">${fbp(R.chg_2y_1m_bp)}</span><span class="muted">10Y</span><span class="delta ${cls(R.chg_10y_1m_bp, true)}">${fbp(R.chg_10y_1m_bp)}</span></div></div>
      </div>
      <div class="grid c2">
        <div class="card"><h3>Treasury curve</h3>${curve}<div class="legend"><span><i class="k1"></i>today</span><span><i class="k2"></i>1 month ago</span><span><i class="k3"></i>1 year ago</span></div></div>
        <div class="card"><h3>Curve spreads, 1 year (bp)</h3>${spreads}<div class="legend"><span><i class="k1"></i>2s10s</span><span><i class="k2"></i>3m10y</span><span class="muted">below zero = inverted</span></div><h3>10-year yield, 1 year</h3>${ten}</div>
      </div></section>`;
  }

  function secFlows(r) {
    const F = r.flows || {}; const B = F.breadth || {};
    const gauges = (F.gauges || []).map((g) => {
      const c = cls(g.chg_5d, g.key === "vixterm");
      return `<div class="tile mini"><div class="tile-label">${esc(g.label)}</div><div class="tile-row"><span class="tile-value">${fnum(g.value, g.value < 2 ? 3 : 2)}</span><span class="delta ${cls(g.chg_1d, g.key === "vixterm")}">${fpct(g.chg_1d)}</span></div>${spark(g.spark, c)}<div class="meta2">5d <span class="${cls(g.chg_5d, g.key === "vixterm")}">${fpct(g.chg_5d, 1)}</span> · 1m <span class="${cls(g.chg_1m, g.key === "vixterm")}">${fpct(g.chg_1m, 1)}</span><br>↑ = ${esc(g.up_means)}</div></div>`;
    }).join("");
    const bl = (label, v, n, colour) => `<div class="brd"><span class="muted">${label}</span><span class="bar"><span class="bar-fill ${colour || ""}" style="width:${n ? (v / n * 100).toFixed(0) : 0}%"></span></span><span class="num">${n ? (v / n * 100).toFixed(0) : 0}% <span class="muted">(${v})</span></span></div>`;
    const breadth = `<div class="card"><h3>${term("breadth", "Breadth")}: how many of ${B.n || 0} stocks are joining in</h3>
      ${bl("> SMA 20", B.above20, B.n)}${bl("> SMA 50", B.above50, B.n)}${bl("> SMA 200", B.above200, B.n)}
      ${bl("Advancing", B.adv, B.n, "up")}${bl("Declining", B.dec, B.n, "down")}
      <div class="meta2" style="margin-top:6px">20-day highs ${B.new_high_20d} · 20-day lows ${B.new_low_20d} · unchanged ${B.unch}</div></div>`;
    const sectors = (F.sectors || []).map((s) => `<tr><td class="sym">${tlogo(s.label)}<b>${esc(s.label)}</b> <span class="muted">${esc(s.symbol)}</span></td>
      <td class="num ${cls(s.chg_1d)}">${fpct(s.chg_1d)}</td><td class="num ${cls(s.chg_5d)}">${fpct(s.chg_5d)}</td><td class="num ${cls(s.chg_1m)}">${fpct(s.chg_1m)}</td><td class="num ${cls(s.rel_1m)}">${fpct(s.rel_1m)}</td></tr>`).join("");
    return `<section><h2>Where the money is going <span class="muted">each gauge divides one asset by another; rising means the first is winning · ${term("breadth", "breadth")} · sector returns</span></h2>
      <div class="grid c4" style="margin-bottom:12px">${gauges}</div>
      <div class="grid c2"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sector ETF</th><th>1D</th><th>5D</th><th>1M</th><th>vs SPY 1M</th></tr></thead><tbody>${sectors}</tbody></table></div>${breadth}</div></section>`;
  }

  function secHeadlines(r) {
    const rows = r.headlines.map((h) => {
      const a = h.ai; const link = h.url ? `<a href="${esc(h.url)}" target="_blank" rel="noopener">${esc(headText(h.headline))}</a>` : esc(headText(h.headline));
      if (!a) return `<tr><td class="num">n/a</td><td>n/a</td><td class="hl">${link}<div class="meta2">${esc(h.source)} · ${timeET(h.published)} ET</div></td></tr>`;
      const d = a.direction.choice, dc = { bullish: "up", bearish: "down" }[d] || "flat";
      return `<tr><td class="num">${bar(a.impact.score, 3, `impact ${a.impact.score.toFixed(2)} of 3`)}<span class="mono">${a.impact.score.toFixed(1)}</span></td>
        <td><span class="pill ${dc}">${arrow({ bullish: 1, bearish: -1 }[d] || 0)} ${d}</span> ${convTag(a.direction.confidence)}</td>
        <td class="hl">${link}<div class="meta2">${esc(h.source)} · ${timeET(h.published)} ET · <span class="tag">${pretty(a.scope.choice)}</span><span class="tag">${pretty(a.theme.choice)}</span>${a.actionable.p >= 0.6 ? ' <span class="tag ok">worth acting on</span>' : ""}</div></td></tr>`;
    }).join("") || '<tr><td colspan="3" class="muted">No headlines in the lookback window.</td></tr>';
    return `<section><h2>News that actually matters <span class="muted">${r.headlines.length} kept · ${r.headlines_dropped} listicles and fluff dropped out of ${r.headlines_judged} judged</span></h2>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Impact</th><th>Lean</th><th>Headline</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }

  // ---------------------------------------------------------------- stocks
  function stockRows(r) {
    let list = r.stocks.slice();
    const tab = subTab.stock || stockTab;
    if (tab === "day") list = list.filter((s) => s.tags.includes("day"));
    if (tab === "swing") list = list.filter((s) => s.tags.includes("swing"));
    if (tab === "large") list = list.filter((s) => isNum((s.fundamentals || {}).market_cap) && s.fundamentals.market_cap >= 10e9);
    if (tab === "small") list = list.filter((s) => isNum((s.fundamentals || {}).market_cap) && s.fundamentals.market_cap < 2e9);
    if (tab === "gappers") list = list.filter((s) => s.is_gapper);
    if (tab === "watchlist") list = list.filter((s) => isWatched(s.ticker));
    const keyf = { score: (s) => Math.max(s.scores.day, s.scores.swing), day: (s) => s.scores.day, swing: (s) => s.scores.swing, atr: (s) => s.technicals.atr_pct || 0, chg: (s) => Math.abs(s.chg_pct || 0), rvol: (s) => s.rel_volume || 0 }[sortKey];
    list.sort((a, b) => keyf(b) - keyf(a));
    return list;
  }

  function tagHtml(t) {
    const m = { gapper: ["acc", "gapper"], watchlist: ["acc", "watchlist"], day: ["ok", "day trade"], swing: ["ok", "swing"], event_risk: ["warn", "event risk"], extended: ["bad", "extended"], heavy_options: ["acc", "heavy options"] }[t] || ["", t];
    return `<span class="tag ${m[0]}">${m[1]}</span>`;
  }

  function secStocks(r) {
    const tabs = "";
    const th = (k, l) => `<th class="sortable ${sortKey === k ? "active" : ""}" data-sort="${k}">${l}${sortKey === k ? " ▾" : ""}</th>`;
    const list = stockRows(r);
    if (!list.some((s) => s.ticker === selectedTicker)) selectedTicker = list.length ? list[0].ticker : null;   // the detail always belongs to the group on screen
    const rows = list.map((s) => {
      const a = s.ai || {}, t = s.technicals, c = cls(s.chg_pct);
      const bias = a.bias ? `<span class="pill ${{ long: "up", short: "down" }[a.bias.choice] || "flat"}">${a.bias.choice}</span>` : '<span class="muted">n/a</span>';
      return `<tr class="clickable ${selectedTicker === s.ticker ? "selected" : ""}" data-ticker="${esc(s.ticker)}">
        <td class="sym">${tlogo(s.ticker)}<b>${esc(s.ticker)}</b><div class="meta2">${esc(s.name)}</div></td>
        <td class="num">${priceHtml(s.ticker, s)}</td>
        <td>${(() => { const v = readFor(s); return v ? `<span class="pill ${v.cls}">${v.word}</span> ${convTag(v.conviction)}` : bias; })()}<div class="meta2">${a.setup ? pretty(a.setup.choice) : ""}</div></td>
        <td class="num sc2"><span title="Swing score">S <b>${(s.scores.swing * 100).toFixed(0)}</b></span><span title="Day score">D <b>${(s.scores.day * 100).toFixed(0)}</b></span><div class="meta2">${fpct(t.atr_pct, 1, false)}/day${isNum(s.rel_volume) ? " · " + s.rel_volume.toFixed(1) + "× vol" : ""}</div></td></tr>`;
    }).join("") || `<tr><td colspan="4" class="muted">Nothing in this group right now. Pick another group in the left menu.</td></tr>`;
    const sel = list.find((s) => s.ticker === selectedTicker);
    const tabName = (SUBTABS.stock.find(([k]) => k === (subTab.stock || "all")) || ["", "All names"])[1];
    return `<section><h2>Stocks · ${esc(tabName)} <span class="muted">${stockRows(r).length} of ${r.stocks.length} analysed names (${r.stocks_scanned} liquid stocks scanned) · pick a group in the left menu · click a row for the full breakdown</span></h2>
      ${subTabs("stock")}
      <div class="tbl-wrap"><table class="tbl stk-list" id="stocks-tbl"><thead><tr><th>Stock</th>${th("chg", "Price")}<th>Read · ${HZ_NAME[horizon].toLowerCase()}</th>${th("swing", "Swing · Day")}</tr></thead><tbody>${rows}</tbody></table></div>
      <div id="stock-detail" class="detail">${sel ? stockDetail(sel, r) : '<div class="card muted">Nothing to show for this group. Pick another group in the left menu.</div>'}</div></section>`;
  }

  const probRows = (obj) => `<div class="tile-sub">${convTag(obj && isNum(obj.confidence) ? obj.confidence : 0)}</div>`;   // conviction word instead of a probability table

  function stockDetail(s, r) {
    const t = s.technicals, f = s.fundamentals, a = s.ai, c = cls(s.chg_pct);
    const b = (v) => (v == null ? "n/a" : v ? '<span class="up">above</span>' : '<span class="down">below</span>');
    const dayL = { 0: "too quiet / thin", 1: "ordinary", 2: "in play", 3: "prime" }, swingL = { 0: "no edge", 1: "marginal", 2: "reasonable", 3: "high quality" };
    const judg = a ? `<div class="judg">
        <div class="tile"><div class="tile-label">Lean, next 1 to 5 days</div><div class="tile-value small ${{ long: "up", short: "down" }[a.bias.choice] || "flat"}">${a.bias.choice}</div>${explain(EX.bias[a.bias.choice])}${probRows(a.bias)}</div>
        <div class="tile"><div class="tile-label">Chart setup</div><div class="tile-value small">${pretty(a.setup.choice)}</div>${explain(EX.setup[a.setup.choice] || "")}${probRows(a.setup)}</div>
        <div class="tile"><div class="tile-label">Day-trade fit</div><div class="tile-value small">${a.day_trade_fit.score.toFixed(1)} / 3 · ${dayL[Math.round(a.day_trade_fit.score)]}</div>${explain(EX.day[Math.round(a.day_trade_fit.score)])}${probRows(a.day_trade_fit, dayL)}</div>
        <div class="tile"><div class="tile-label">Swing fit</div><div class="tile-value small">${a.swing_fit.score.toFixed(1)} / 3 · ${swingL[Math.round(a.swing_fit.score)]}</div>${explain(EX.swing[Math.round(a.swing_fit.score)])}${probRows(a.swing_fit, swingL)}</div>
        <div class="tile"><div class="tile-label">Why it's moving</div><div class="tile-value small">${pretty(a.catalyst.choice)}</div>${explain(EX.catalyst[a.catalyst.choice] || "")}${probRows(a.catalyst)}</div>
        <div class="tile"><div class="tile-label">Watch out for</div><div class="tile-sub" style="margin-top:2px"><span class="tag ${a.event_risk.p >= 0.6 ? "warn" : ""}">${a.event_risk.p >= 0.6 ? "event ahead" : "no event this week"}</span><span class="tag ${a.extended.p >= 0.6 ? "bad" : ""}">${a.extended.p >= 0.6 ? "stretched" : "not stretched"}</span></div>
          ${explain(`${a.event_risk.p >= 0.6 ? "Something scheduled (earnings, a decision) could gap this stock against you within a week." : "No scheduled event inside the next week."} ${a.extended.p >= 0.6 ? "It has run far from its averages, so chasing here is risky." : "It is close to its averages, so entries are not chasing."}`)}</div>
      </div>` : '<div class="card muted">Model judgments disabled for this build.</div>';
    const news = s.headlines.length ? s.headlines.slice(0, 6).map((h) => `<li>${h.url ? `<a href="${esc(h.url)}" target="_blank" rel="noopener">${esc(headText(h.headline))}</a>` : esc(headText(h.headline))} <span class="muted">· ${esc(h.source)} ${timeET(h.published)}</span></li>`).join("") : '<li class="muted">No recent headlines.</li>';
    const pv = t.pivots || {};
    return `<div class="card">
      <div class="detail-head"><b style="font-size:18px">${esc(s.ticker)}</b><span class="muted">${esc(s.name)} · ${esc(s.sector)}${s.industry ? " · " + esc(s.industry) : ""}</span>${priceHtml(s.ticker, s)}<span class="muted">prev close ${fnum(s.prev_close)}</span>${s.tags.map(tagHtml).join("")}</div>
      <div class="detail-grid">
        <div class="col">
          <div><div class="chart tall" data-chart="${esc(s.ticker)}"></div><div class="legend"><span><i class="k1"></i>SMA 20</span><span><i class="k2"></i>SMA 50</span><span>dashed: prior high / low, pivot, 20-day high / low, swing levels</span></div></div>
          ${paTile(s)}
          <div class="tile"><div class="tile-label">How many reads agree</div>${explain("Ten checks on trend, structure, mood, volume, levels and events. Each line says why it passed or failed. A description of the chart, not a signal to act.")}${checklistHtml(checklist(s, r), true)}</div>
          ${judg}
        </div>
        <div class="col">
          ${verdictFor(s) ? `<div class="tile"><div class="tile-label">Verdict</div>${verdictBlock(s)}</div>` : ""}
          ${s.scan ? `<div class="tile"><div class="tile-label">Intraday volume scan</div><div class="tile-value small ${s.scan.direction === "up" ? "up" : s.scan.direction === "down" ? "down" : ""}">${s.scan.score.toFixed(0)} / 100 · ${s.scan.lead} ${s.scan.direction}</div><div class="tile-sub">${Object.entries(s.scan.timeframes || {}).map(([k, v]) => `${k}: ${v.vol_ratio_3bar}× vol, ${v.building_bars} rising`).join(" · ")}${isNum(s.scan.rvol_tod) ? ` · ${s.scan.rvol_tod.toFixed(1)}× RVOL by time of day` : ""}${s.scan.above_vwap == null ? "" : s.scan.above_vwap ? " · above VWAP" : " · below VWAP"}</div>${s.scan.read ? explain(SC.read[s.scan.read][2]) : ""}</div>` : ""}
          <div class="tile"><div class="tile-label">Who is buying</div>${whoHtml(s) || '<div class="muted">no smart-money data for this name</div>'}</div>
          <div class="tile"><div class="tile-label">How much it moves</div><dl class="kv"><dt>${term("atr", "ATR 14")}</dt><dd>${fnum(t.atr14)} (${fpct(t.atr_pct, 2, false)})</dd><dt>Realized vol 20d</dt><dd>${fpct(t.rv20, 0, false)}</dd><dt>Prev day range</dt><dd>${fpct(t.prev_range_pct, 1, false)}</dd><dt>${term("beta", "Beta")}</dt><dd>${fnum(f.beta, 2)}</dd><dt>${term("relvol", "Volume vs normal")}</dt><dd>${isNum(s.rel_volume) ? s.rel_volume.toFixed(2) + "×" : "n/a"}</dd><dt>Avg $ volume</dt><dd>${fcap(s.avg_dollar_volume)}</dd><dt>Volatility rank</dt><dd>#${s.volatility_rank} / ${s.volatility_universe}</dd></dl></div>
          <div class="tile"><div class="tile-label">Trend and key levels</div><dl class="kv"><dt>Trend</dt><dd class="${{ up: "up", down: "down" }[t.trend] || "flat"}">${t.trend}</dd><dt>${term("sma", "SMA 20 / 50 / 200")}</dt><dd>${b(t.above_sma20)} / ${b(t.above_sma50)} / ${b(t.above_sma200)}</dd><dt>Distance from SMA 20</dt><dd class="${cls(t.dist_sma20_pct)}">${fpct(t.dist_sma20_pct, 1)}</dd><dt>${term("rsi", "RSI 14")}</dt><dd>${fnum(t.rsi14, 1)}</dd><dt>5d / 1m / 3m return</dt><dd><span class="${cls(t.ret_5d)}">${fpct(t.ret_5d, 1)}</span> / <span class="${cls(t.ret_1m)}">${fpct(t.ret_1m, 1)}</span> / <span class="${cls(t.ret_3m)}">${fpct(t.ret_3m, 1)}</span></dd><dt>From 52w high / low</dt><dd>${fpct(t.pct_from_hi52, 1)} / ${fpct(t.pct_from_lo52, 1)}</dd><dt>Prev H / L</dt><dd>${fnum(t.prev_high)} / ${fnum(t.prev_low)}</dd><dt>${term("pivot", "Pivot R1 / P / S1")}</dt><dd>${fnum(pv.r1)} / ${fnum(pv.p)} / ${fnum(pv.s1)}</dd><dt>20d high / low</dt><dd>${fnum(t.hi20)} / ${fnum(t.lo20)}</dd></dl></div>
          <div class="tile"><div class="tile-label">The business${["forward_pe", "ps", "rev_growth"].every((k) => !isNum(f[k])) ? ' <span class="tag warn">data feed empty this build</span>' : f.profile_stale ? ` <span class="tag">as of ${new Date(f.profile_as_of * 1000).toLocaleDateString()}</span>` : ""}</div><dl class="kv"><dt>Market cap</dt><dd>${fcap(f.market_cap)}</dd><dt>P/E trailing / fwd</dt><dd>${fnum(f.trailing_pe, 1)} / ${fnum(f.forward_pe, 1)}</dd><dt>P/S</dt><dd>${fnum(f.ps, 1)}</dd><dt>Revenue growth</dt><dd class="${cls(f.rev_growth)}">${isNum(f.rev_growth) ? fpct(f.rev_growth * 100, 1) : "n/a"}</dd><dt>EPS growth</dt><dd class="${cls(f.eps_growth)}">${isNum(f.eps_growth) ? fpct(f.eps_growth * 100, 1) : "n/a"}</dd><dt>Profit margin</dt><dd>${isNum(f.margins) ? fpct(f.margins * 100, 1, false) : "n/a"}</dd><dt>${term("shortfloat", "Short % float")}</dt><dd class="${isNum(f.short_float) && f.short_float > 0.15 ? "warn" : ""}">${isNum(f.short_float) ? fpct(f.short_float * 100, 1, false) : "n/a"}</dd><dt>Analysts / target</dt><dd>${pretty(f.analyst) || "n/a"} / ${fnum(f.target)}</dd><dt>Next earnings</dt><dd class="${isNum(f.days_to_earnings) && f.days_to_earnings >= 0 && f.days_to_earnings <= 7 ? "warn" : ""}">${f.next_earnings || "n/a"}${isNum(f.days_to_earnings) ? ` (${f.days_to_earnings}d)` : ""}</dd></dl></div>
          <div class="tile"><div class="tile-label">What people are saying</div><ul style="margin:6px 0 0;padding-left:18px;font-size:12.5px">${news}</ul></div>
        </div></div></div>`;
  }

  function paTile(s) {
    const pa = s.price_action || {}, a = s.ai || {};
    if (!pa.pattern) return "";
    const pc = paControl(s), ctrl = pc ? `<div class="tile-value small">${esc(pc[0])}</div>${explain(pc[1])}` : "";
    const entry = a.entry_quality ? `<div class="wc-scores" style="margin-top:6px"><span>Entry quality ${bar(a.entry_quality.score, 3)}<b class="mono">${a.entry_quality.score.toFixed(1)}/3</b> · ${PA.entry[Math.round(a.entry_quality.score)]}</span></div>` : "";
    const sh = (pa.swing_highs || []).map((p) => fnum(p.v)).join(" → "), sl = (pa.swing_lows || []).map((p) => fnum(p.v)).join(" → ");
    return `<div class="tile"><div class="tile-label">Price action · who is in control</div>${ctrl}${entry}
      <div class="grid c2" style="margin-top:10px">
        <dl class="kv"><dt>${term("candle", "Last candle")}</dt><dd>${pretty(pa.pattern)}</dd><dt>${term("closeloc", "Closed")}</dt><dd>${isNum(pa.close_location) ? (pa.close_location * 100).toFixed(0) + "% up its range" : "n/a"}</dd><dt>Body</dt><dd>${isNum(pa.body_pct) ? (pa.body_pct * 100).toFixed(0) + "% of range" : "n/a"}</dd><dt>Size vs ATR</dt><dd>${isNum(pa.range_vs_atr) ? pa.range_vs_atr.toFixed(2) + "×" : "n/a"}</dd><dt>Volume vs 20d avg</dt><dd>${isNum(pa.volume_vs_avg) ? pa.volume_vs_avg.toFixed(2) + "×" : "n/a"}</dd><dt>Streak</dt><dd>${isNum(pa.streak_days) ? `${Math.abs(pa.streak_days)} ${pa.streak_days > 0 ? "up" : pa.streak_days < 0 ? "down" : ""} day${Math.abs(pa.streak_days) === 1 ? "" : "s"}` : "n/a"}</dd><dt>Opened</dt><dd>${fpct(pa.gap_open_pct)} vs prior close</dd></dl>
        <dl class="kv"><dt>${term("structure", "Structure")}</dt><dd>${pretty(pa.structure)}</dd><dt>${term("swinglvl", "Swing highs")}</dt><dd>${sh || "n/a"}</dd><dt>${term("swinglvl", "Swing lows")}</dt><dd>${sl || "n/a"}</dd><dt>Nearest resistance</dt><dd>${fnum(pa.nearest_resistance)}</dd><dt>Nearest support</dt><dd>${fnum(pa.nearest_support)}</dd><dt>Broke last swing high</dt><dd class="${pa.broke_last_swing_high ? "up" : ""}">${pa.broke_last_swing_high ? "yes" : "no"}</dd><dt>Broke last swing low</dt><dd class="${pa.broke_last_swing_low ? "down" : ""}">${pa.broke_last_swing_low ? "yes" : "no"}</dd></dl>
      </div>${explain(`${esc(pa.pattern_read || "")}. ${PA.structure[pa.structure] || ""}`)}</div>`;
  }

  function secCalendar(r) {
    const rows = r.calendar.map((c) => `<tr class="${c.relevance >= 2 ? "hi" : ""}"><td class="mono">${esc(c.time_et)}</td><td><span class="tag">${esc(c.country)}</span></td><td>${esc(c.title)}</td><td class="num">${bar(c.relevance, 3)}<span class="mono">${c.relevance.toFixed(1)}</span></td><td class="mono">${esc(c.forecast) || "n/a"}</td><td class="mono">${esc(c.previous) || "n/a"}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">No relevant scheduled events.</td></tr>';
    return `<section><h2>Today's economic events <span class="muted">${esc(r.session_label)} · times ET · relevance for US stocks judged by the model · highlighted rows can move the whole market</span></h2><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Time</th><th>Ccy</th><th>Event</th><th>Relevance</th><th>Forecast</th><th>Previous</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }

  // ---------------------------------------------------------------- Earnings calendar with a review of each report
  // One week at a time from /api/earnings: who reports when, the consensus, and once out: beat / in line / miss and
  // how the stock took it in the next session. The review is rules on the numbers, no model calls.
  let earnWeek = 0, earnFilter = "all"; const earnData = {}, earnBusy = new Set();
  async function loadEarnings(w) {
    if (STATIC_MODE || earnBusy.has(w)) return; earnBusy.add(w);
    let retry = false;
    try { const res = await api(`/api/earnings?week=${w}`, { cache: "no-store" });
      if (res.status === 401) retry = true;                      // still signing in: ask again shortly, never keep this
      else { const j = await res.json(); earnData[w] = res.ok && j.status === "ok" ? j : { error: j.detail || "The calendar did not load." }; } }
    catch (e) { earnData[w] = { error: "The server is not reachable right now." }; }
    earnBusy.delete(w);
    if (retry) { setTimeout(() => { if (currentView === "earnings") loadEarnings(w); }, 3000); return; }
    if (currentView === "earnings") renderAll();
  }
  const EA_RES = { beat: ["Beat", "up"], miss: ["Miss", "down"], inline: ["In line", "flat"] };
  const EA_REACT = { bought: "Bought", sold: "Sold", flat: "Shrugged off" };
  const EA_SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const EA_MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  const eaEps = (x) => (isNum(x) ? (x < 0 ? "−$" : "$") + Math.abs(x).toFixed(2) : "n/a");
  function myTickers() { const o = new Set(); if (lists && lists.lists) Object.values(lists.lists).forEach((a) => (a || []).forEach((t) => o.add(t))); return o; }
  function eaCard(r, mine) {
    const watched = mine.has(r.symbol);
    const top = `<div class="ea-top"><b class="ea-sym">${tlogo(r.symbol, "sm")}${esc(r.symbol)}</b>${watched ? '<span class="ea-mine" title="On your list">your list</span>' : ""}<span class="ea-cap mono">${fcap(r.market_cap)}</span></div><div class="ea-name">${esc(r.name)}</div>`;
    if (r.status !== "reported") {
      return `<li class="ea-card up-next" data-ticker-page="${esc(r.symbol)}" title="${esc(r.name)} reports ${r.when === "before" ? "before the open" : r.when === "after" ? "after the close" : ""} on ${esc(r.date)}">${top}
        <div class="ea-est"><span>Est <b class="mono">${eaEps(r.eps_est)}</b></span>${isNum(r.eps_last_year) ? `<span>last yr <span class="mono">${eaEps(r.eps_last_year)}</span></span>` : ""}${isNum(r.growth_pct) ? `<span class="${cls(r.growth_pct)}">${fpct(r.growth_pct, 0)}</span>` : ""}</div></li>`;
    }
    const res = EA_RES[r.result] || ["Reported", "flat"];
    const mv = r.reaction_pct;
    return `<li class="ea-card done ${res[1]}" data-ticker-page="${esc(r.symbol)}" title="${esc(r.review || "")}">${top}
      <div class="ea-res"><span class="ea-pill ${res[1]}">${res[0]}${isNum(r.surprise_pct) && r.result !== "inline" ? ` ${fpct(r.surprise_pct, 0)}` : ""}</span><span class="mono ea-eps">${eaEps(r.eps)} <i>vs ${eaEps(r.eps_est)}</i></span></div>
      ${isNum(mv) ? `<div class="ea-react ${cls(mv)}"><span class="ea-mv mono">${fpct(mv, 1)}</span><span>${EA_REACT[r.reaction] || ""}${r.result === "beat" && r.reaction === "sold" ? " anyway" : r.result === "miss" && r.reaction === "bought" ? " anyway" : ""}</span><i>${r.reaction_span ? "two sessions" : "next session"}</i></div>` : '<div class="ea-react muted"><span>Reaction after the next session</span></div>'}</li>`;
  }
  function eaDay(d, j, mine) {
    const dt = new Date(d.date + "T12:00:00"); const isToday = d.date === j.today;
    const head = `<div class="ea-dh${isToday ? " today" : ""}"><b>${dt.toLocaleDateString("en-US", { weekday: "short" })}</b><span>${dt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>${isToday ? '<em>today</em>' : ""}<i>${d.holiday ? "market closed" : `${d.rows.length} of ${d.total}`}</i></div>`;
    if (d.holiday) return `<section class="ea-day off">${head}<p class="ea-empty">Market holiday.</p></section>`;
    let rows = d.rows;
    if (earnFilter === "mine") rows = rows.filter((r) => mine.has(r.symbol));
    else if (earnFilter === "big") rows = rows.filter((r) => (r.market_cap || 0) >= 1e11);
    else if (earnFilter === "out") rows = rows.filter((r) => r.status === "reported");
    const grp = (when, label, icon) => { const g = rows.filter((r) => (when === "unknown" ? !["before", "after"].includes(r.when) : r.when === when)); return g.length ? `<div class="ea-g"><div class="ea-gh">${icon}${label}<span>${g.length}</span></div><ul>${g.map((r) => eaCard(r, mine)).join("")}</ul></div>` : ""; };
    const body = grp("before", "Before the open", EA_SUN) + grp("after", "After the close", EA_MOON) + grp("unknown", "Time not given", "");
    return `<section class="ea-day${isToday ? " today" : ""}">${head}${body || `<p class="ea-empty">${earnFilter === "all" ? "No companies of $2B or more." : "Nothing for this filter."}</p>`}</section>`;
  }
  function secEarningsCal() {
    if (STATIC_MODE) return `<section><h2>Earnings calendar</h2><div class="muted">The calendar lives on the app server.</div></section>`;
    const j = earnData[earnWeek];
    const weeks = [[-1, "Last week"], [0, "This week"], [1, "Next week"]].map(([w, l]) => `<button type="button" class="${earnWeek === w ? "on" : ""}" data-ea-week="${w}">${l}</button>`).join("");
    const filters = [["all", "All"], ["out", "Reported"], ["big", "$100B+"], ["mine", "My lists"]].map(([k, l]) => `<button type="button" class="${earnFilter === k ? "on" : ""}" data-ea-filter="${k}">${l}</button>`).join("");
    const head = (sub) => `<div class="ea-head"><div><span class="ea-eye">Earnings · ${sub}</span><h2 class="ea-title">Who reports, and how it landed</h2></div><div class="ea-ctl"><div class="ea-seg" role="tablist" aria-label="Week">${weeks}</div><div class="ea-seg sm" aria-label="Filter">${filters}</div></div></div>`;
    if (!j) { loadEarnings(earnWeek); return `<section class="ea">${head("loading")}<div class="ea-grid">${[0, 1, 2, 3, 4].map((i) => `<section class="ea-day sk" style="--i:${i}"><span class="sk-b"></span><span class="sk-b tall"></span><span class="sk-b tall"></span></section>`).join("")}</div></section>`; }
    if (j.error) return `<section class="ea">${head("unavailable")}<div class="ea-err">${esc(j.error)} <button type="button" class="lnk" data-ea-retry>Try again</button></div></section>`;
    const S = j.summary || {}, mine = myTickers();
    const wk = new Date(j.week_of + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const tile = (label, val, sub, c) => `<div class="ea-tile"><span>${label}</span><b class="mono ${c || ""}">${val}</b><i>${sub}</i></div>`;
    const movers = (S.movers || []).map((m) => `<button type="button" class="ea-mover ${cls(m.reaction_pct)}" data-ticker-page="${esc(m.symbol)}"><b>${tlogo(m.symbol, "sm")}${esc(m.symbol)}</b><span class="mono">${fpct(m.reaction_pct, 1)}</span></button>`).join("");
    return `<section class="ea">${head(`week of ${wk}`)}
      <div class="ea-sum">
        ${tile("Reported", `${S.reported || 0}<small>/${S.companies || 0}</small>`, `${S.upcoming || 0} still to come`)}
        ${tile("Beat estimates", isNum(S.beat_rate) ? S.beat_rate + "%" : "n/a", `${S.beat || 0} beat · ${S.inline || 0} in line · ${S.miss || 0} missed`, isNum(S.beat_rate) ? (S.beat_rate >= 70 ? "up" : S.beat_rate < 55 ? "down" : "") : "")}
        ${tile("Average reaction", isNum(S.avg_reaction) ? fpct(S.avg_reaction, 1) : "n/a", "in the session after each report", cls(S.avg_reaction))}
        ${tile("Beat but sold", S.beat_but_sold || 0, "good numbers the market still sold")}
        <div class="ea-tile wide"><span>Biggest moves</span><div class="ea-movers">${movers || '<i class="muted">none yet</i>'}</div></div>
      </div>
      <div class="ea-grid">${(j.days || []).map((d) => eaDay(d, j, mine)).join("")}</div>
      <p class="ea-foot">Companies worth $2B or more, plus your list names. Beat or miss is earnings per share against the consensus estimate; within 2% counts as in line. The reaction is the close before the report to the close after it. Source: Nasdaq earnings calendar, prices from Yahoo. Information, not advice.</p></section>`;
  }
  document.addEventListener("click", (e) => {
    const w = e.target.closest("[data-ea-week]"); if (w) { earnWeek = +w.getAttribute("data-ea-week"); renderAll(); return; }
    const f = e.target.closest("[data-ea-filter]"); if (f) { earnFilter = f.getAttribute("data-ea-filter"); renderAll(); return; }
    if (e.target.closest("[data-ea-retry]")) { delete earnData[earnWeek]; renderAll(); }
  });
  // ---------------------------------------------------------------- Crypto (top menu > Crypto)
  // The major coins, the US stocks and funds that move with them, and headlines, from /api/crypto (Yahoo). Coins
  // trade around the clock, so the board refreshes itself every minute whatever the day.
  let cryData = null, cryBusy = false, cryAt = 0, crySpan = "24h";
  const CRY_TONE = { BTC: "#f7931a", ETH: "#8c8cf5", XRP: "#9aa4b1", BNB: "#f3ba2f", SOL: "#9945ff", DOGE: "#c2a633", ADA: "#3b7be0", TRX: "#ef2d47", LINK: "#3b6cf0", AVAX: "#e84142", LTC: "#a6a9aa", DOT: "#e6007a" };
  const CRY_SPANS = [["24h", "24 hours", "chg_24h"], ["7d", "7 days", "chg_7d"], ["30d", "30 days", "chg_30d"]];
  // the coin's own logo over the letter badge; a coin with no logo in the open icon set keeps its letters
  const cryLogo = (t) => `<span class="cry-badge" aria-hidden="true"><em>${esc(String(t).slice(0, 4))}</em><img src="https://cdn.jsdelivr.net/npm/cryptocurrency-icons@0.18.1/svg/color/${encodeURIComponent(String(t).toLowerCase())}.svg" alt="" loading="lazy" decoding="async" onerror="this.remove()"></span>`;
  const cryPrice = (x) => (!isNum(x) ? "n/a" : "$" + (x >= 1000 ? fnum(x, 0) : x >= 1 ? fnum(x, 2) : x >= 0.01 ? fnum(x, 4) : fnum(x, 6)));
  async function loadCrypto() {
    if (STATIC_MODE || cryBusy) return; cryBusy = true;
    let retry = false;
    try { const res = await api("/api/crypto", { cache: "no-store" });
      if (res.status === 401) retry = true;
      else { const j = await res.json(); if (res.ok && j.status === "ok") { cryData = j; cryAt = Date.now(); } else if (!cryData) cryData = { error: j.detail || "Crypto prices did not load." }; } }
    catch (e) { if (!cryData) cryData = { error: "The server is not reachable right now." }; }
    cryBusy = false;
    if (retry) { setTimeout(() => { if (currentView === "crypto") loadCrypto(); }, 3000); return; }
    cryPaint();
  }
  function cryPaint() {                      // swap the board in place so the page keeps its scroll position
    if (currentView !== "crypto") return;
    const el = $("#cry-root"); if (!el) { renderAll(); return; }
    const tmp = document.createElement("div"); tmp.innerHTML = secCrypto(); const fresh = tmp.firstElementChild; if (fresh) el.replaceWith(fresh);
  }
  setInterval(() => { if (currentView === "crypto" && !document.hidden && cryData && Date.now() - cryAt > 60000) loadCrypto(); const a = $("#cry-age"); if (a && cryAt) a.textContent = cryAge(); }, 10000);
  const cryAge = () => { const s = Math.round((Date.now() - cryAt) / 1000); return s < 50 ? "updated just now" : `updated ${Math.max(1, Math.round(s / 60))} min ago`; };
  function cryCoin(c, key, i, hero) {
    const v = c[key], tone = CRY_TONE[c.ticker] || "#8a8a96";
    const lo = c.lo_24h, hi = c.hi_24h, pos = isNum(lo) && isNum(hi) && hi > lo ? Math.max(0, Math.min(100, (c.price - lo) / (hi - lo) * 100)) : null;
    const trend = { up: ["Uptrend", "up"], down: ["Downtrend", "down"], mixed: ["No clear trend", "flat"] }[c.trend] || ["No clear trend", "flat"];
    const vol = isNum(c.volume_vs_avg) ? (c.volume_vs_avg >= 1.5 ? "busy" : c.volume_vs_avg <= 0.6 ? "quiet" : "normal") : "";
    const mini = (l, x) => `<span>${l} <b class="mono ${cls(x)}">${fpct(x, 1)}</b></span>`;
    return `<li class="cry-card ${cls(v)}${hero ? " hero" : ""}" style="--tone:${tone};--i:${i}">
      <div class="cry-top">${cryLogo(c.ticker)}<span class="cry-nm"><b>${esc(c.name)}</b><i>${esc(c.ticker)}</i></span><span class="cry-chip ${trend[1]}" title="Price against its 50-day and 200-day averages">${trend[0]}</span></div>
      <div class="cry-px"><b class="mono">${cryPrice(c.price)}</b><span class="cry-pct mono ${cls(v)}">${fpct(v, 2)}</span></div>
      ${spark(c.spark, cls(c.chg_7d))}
      <div class="cry-mini">${CRY_SPANS.filter((x) => x[2] !== key).map((x) => mini(x[1], c[x[2]])).join("")}</div>
      ${pos != null ? `<div class="cry-rng" title="Where the price sits in the last 24 hours' range"><span class="mono">${cryPrice(lo)}</span><div class="cry-bar"><i style="left:${pos.toFixed(0)}%"></i></div><span class="mono">${cryPrice(hi)}</span></div>` : ""}
      <div class="cry-ft"><span>${isNum(c.volume_usd) ? `Volume <b class="mono">${fcap(c.volume_usd)}</b>${vol ? ` <em class="${vol}">${vol}</em>` : ""}` : ""}</span><span>${isNum(c.from_high) ? `<b class="mono">${fpct(Math.abs(c.from_high), 0, false)}</b> below 1-year high` : ""}</span></div>
      <button type="button" class="cry-go" data-cry-an="${esc(c.ticker)}" aria-label="Analyse ${esc(c.name)} now">Analyse now<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></li>`;
  }
  function cryHeat(j) {
    const H = j.heat || [], LV = { early: "Early", building: "Building", strong: "Strong" };
    const cards = H.map((h) => `<button type="button" class="cry-hot ${esc(h.level)}" data-cry-an="${esc(h.ticker)}" style="--tone:${CRY_TONE[h.ticker] || "#ff7a1a"}" aria-label="Analyse ${esc(h.name)} now">
      <span class="cry-hot-top">${cryLogo(h.ticker)}<span class="cry-nm"><b>${esc(h.name)}</b><i>${esc(h.ticker)} · ${cryPrice(h.price)}</i></span><span class="cry-pct mono ${cls(h.chg_24h)}">${fpct(h.chg_24h, 1)}</span></span>
      <span class="cry-hot-lv"><em>${LV[h.level] || "Early"}</em><span class="cry-meter" aria-hidden="true">${[1, 2, 3, 4, 5, 6].map((n) => `<i class="${n <= h.score ? "on" : ""}"></i>`).join("")}</span></span>
      <span class="cry-hot-why">${(h.why || []).map((w) => `<i>${esc(w)}</i>`).join("")}</span></button>`).join("");
    return `<div class="cry-box cry-heat"><h3>Where activity is picking up</h3><p class="cry-note">${j.scanned || 0} coins checked every minute for unusual volume together with a rising price. A flag shows where interest is building now. It cannot tell you a pump is coming, and fast moves often reverse just as fast.</p>
      ${cards ? `<div class="cry-hots">${cards}</div>` : `<p class="cry-none">Nothing stands out right now: no coin is rising on unusual volume.</p>`}</div>`;
  }
  function secCrypto() {
    if (STATIC_MODE) return `<section><h2>Crypto</h2><div class="muted">The crypto board lives on the app server.</div></section>`;
    const j = cryData;
    const seg = CRY_SPANS.map(([k, l]) => `<button type="button" class="${crySpan === k ? "on" : ""}" data-cry-span="${k}">${l}</button>`).join("");
    const head = (sub, title) => `<div class="ea-head"><div><span class="ea-eye"><i class="cry-live" aria-hidden="true"></i>Crypto · trades 24/7 · <span id="cry-age">${sub}</span></span><h2 class="ea-title">${title}</h2></div><div class="ea-ctl"><a class="cry-term" href="${esc((API || "") + "/crypto-flux" + (API && authToken ? "#st=" + authToken : ""))}"><i class="cry-live" aria-hidden="true"></i>Open the live terminal<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a><div class="ea-seg" aria-label="Change over">${seg}</div></div></div>`;
    if (!j) { loadCrypto(); return `<section class="ea cry" id="cry-root">${head("loading", "Where crypto stands right now")}<ul class="cry-grid">${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<li class="cry-card sk" style="--i:${i}"><span class="sk-b"></span><span class="sk-b tall"></span><span class="sk-b"></span></li>`).join("")}</ul></section>`; }
    if (j.error) return `<section class="ea cry" id="cry-root">${head("unavailable", "Where crypto stands right now")}<div class="ea-err">${esc(j.error)} <button type="button" class="lnk" data-cry-retry>Try again</button></div></section>`;
    const M = j.mood || {}, key = CRY_SPANS.find((x) => x[0] === crySpan)[2];
    const share = M.total ? M.up / M.total : 0.5;
    const title = share >= 0.75 ? "Buying across the board" : share <= 0.25 ? "Selling across the board" : share > 0.5 ? "More coins up than down" : share < 0.5 ? "More coins down than up" : "An even split";
    const tile = (label, val, sub, c) => `<div class="ea-tile"><span>${label}</span><b class="mono ${c || ""}">${val}</b><i>${sub}</i></div>`;
    const nq = M.with_nasdaq;
    const stocks = (j.stocks || []).map((s) => `<button type="button" class="cry-stk ${cls(s.chg_day)}" data-ticker-page="${esc(s.symbol)}" title="${esc(s.name)}: last US session ${esc(s.as_of || "")}">${tlogo(s.symbol, "sm")}<span class="cry-snm"><b>${esc(s.symbol)}</b><i>${esc(s.name)}</i></span><span class="cry-sp"><b class="mono">$${fnum(s.price, 2)}</b><em class="mono ${cls(s.chg_day)}">${fpct(s.chg_day, 2)}</em></span></button>`).join("");
    const news = (j.news || []).map((n) => `<li><a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a><span>${esc(n.source)}${n.time ? " · " + agoShort(n.time) : ""}</span></li>`).join("");
    return `<section class="ea cry" id="cry-root">${head(cryAge(), title)}
      <div class="ea-sum cry-sum">
        ${tile("Coins up, 24 hours", `${M.up || 0}<small>/${M.total || 0}</small>`, M.best ? `${esc(M.best)} strongest · ${esc(M.worst)} weakest` : "", share > 0.5 ? "up" : share < 0.5 ? "down" : "")}
        ${tile("Average move, 24 hours", fpct(M.avg_24h, 2), "across the twelve coins", cls(M.avg_24h))}
        ${tile("In an uptrend", `${M.uptrend || 0}<small>/${(j.coins || []).length}</small>`, `${M.downtrend || 0} in a downtrend`, (M.uptrend || 0) > (M.downtrend || 0) ? "up" : (M.uptrend || 0) < (M.downtrend || 0) ? "down" : "")}
        ${tile("Ether against Bitcoin", fpct(M.eth_vs_btc_30d, 1), "over 30 days. Up means Ether is leading", cls(M.eth_vs_btc_30d))}
        ${tile("Bitcoin and the Nasdaq", nq ? fnum(nq.corr, 2) : "n/a", nq ? `Bitcoin has moved ${esc(nq.word)} tech stocks over ${nq.sessions} sessions` : "not enough sessions yet")}
      </div>
      <div class="cry-cols">
        <div class="cry-left">
          ${cryHeat(j)}
          <h3 class="cry-h">The top five <span>tap Analyse now on any coin for a fresh read</span></h3>
          <ul class="cry-grid top">${(j.coins || []).slice(0, 5).map((c, i) => cryCoin(c, key, i, i === 0)).join("")}</ul>
          <h3 class="cry-h">More coins</h3>
          <ul class="cry-grid">${(j.coins || []).slice(5).map((c, i) => cryCoin(c, key, i + 5)).join("")}</ul>
          <div class="cry-box"><h3>Stocks and funds that move with crypto</h3><p class="cry-note">Prices from the last US session. These only trade in market hours, so on weekends they lag the coins.</p><div class="cry-stks">${stocks || '<i class="muted">No prices right now.</i>'}</div></div>
        </div>
        <aside class="cry-right" aria-label="Crypto headlines"><div class="cry-box cry-newsbox"><h3><i class="cry-live" aria-hidden="true"></i>Crypto headlines</h3><ul class="cry-news">${news || '<li><span>No headlines right now.</span></li>'}</ul></div></aside>
      </div>
      <p class="ea-foot">Coin prices are hourly bars from Yahoo, refreshed every minute; they are not tick by tick and can run a few minutes behind an exchange. Trend compares the price with its 50-day and 200-day averages. Volume is the last 24 hours against the 30-day average. Coin logos are from the open cryptocurrency-icons set. Information, not advice.${j.stale ? " Showing the last good update." : ""}</p></section>`;
  }
  // Analysis on demand: one coin, worked out on the server when asked, shown in a sheet over the board.
  let cryAn = null;                                  // { tick, data | error | null while loading, chart: "h7" | "d90", crowd }
  function cryChart(d, mode) {
    const C = (d.chart || {})[mode]; if (!C || (C.c || []).filter(isNum).length < 5) return "";
    const v = C.c, n = v.length, W = 520, H = 190, L = 6, R = 62, T = 10, B = 22;
    const lines = mode === "d90" ? [["50-day average", null]] : [];
    const lv = (name) => (d.levels || []).find((l) => l.name === name);
    const marks = (mode === "h7" ? ["24-hour high", "24-hour low", "7-day high", "7-day low"] : ["30-day high", "30-day low"]).map(lv).filter(Boolean);
    const all = v.filter(isNum).concat(marks.map((m) => m.price), mode === "d90" ? (C.ma50 || []).filter(isNum) : []);
    const lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.06 || 1, y0 = lo - pad, y1 = hi + pad;
    const X = (i) => L + i / (n - 1) * (W - L - R), Y = (p) => T + (1 - (p - y0) / (y1 - y0)) * (H - T - B);
    const path = (arr) => arr.map((p, i) => (isNum(p) ? `${X(i).toFixed(1)},${Y(p).toFixed(1)}` : null)).filter(Boolean).join(" ");
    const up = v[n - 1] >= v[0], col = up ? "var(--up)" : "var(--down)";
    const fmtT = (t) => new Date(mode === "d90" ? t + "T12:00:00" : t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const tag = (p, text, c) => `<line x1="${L}" x2="${W - R}" y1="${Y(p).toFixed(1)}" y2="${Y(p).toFixed(1)}" stroke="${c}" stroke-dasharray="3 4" stroke-width="1" opacity=".7"/><text x="${W - R + 5}" y="${(Y(p) + 3.5).toFixed(1)}" fill="${c}" font-size="11">${esc(text)}</text>`;
    const used = []; const sp = (p) => { const y = Y(p); if (used.some((u) => Math.abs(u - y) < 13)) return false; used.push(y); return true; };
    used.push(Y(v[n - 1]));
    const short = { "24-hour high": "24h high", "24-hour low": "24h low", "7-day high": "7d high", "7-day low": "7d low", "30-day high": "30d high", "30-day low": "30d low" };
    return `<svg class="cry-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${mode === "h7" ? "Seven days of hourly prices" : "Three months of daily prices with the 50-day average"}">
      <defs><linearGradient id="cryg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".28"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
      ${marks.map((m) => (sp(m.price) ? tag(m.price, short[m.name] || m.name, "var(--muted)") : "")).join("")}
      <polygon points="${X(0).toFixed(1)},${H - B} ${path(v)} ${X(n - 1).toFixed(1)},${H - B}" fill="url(#cryg)"/>
      ${mode === "d90" && C.ma50 ? `<polyline points="${path(C.ma50)}" fill="none" stroke="var(--brand)" stroke-width="1.3" stroke-dasharray="5 4" opacity=".9"/>` : ""}
      <polyline points="${path(v)}" fill="none" stroke="${col}" stroke-width="1.8" stroke-linejoin="round"/>
      <circle cx="${X(n - 1).toFixed(1)}" cy="${Y(v[n - 1]).toFixed(1)}" r="3.5" fill="${col}"/><text x="${W - R + 5}" y="${(Y(v[n - 1]) + 3.5).toFixed(1)}" fill="var(--text)" font-size="11" font-weight="600">${cryPrice(v[n - 1])}</text>
      <text x="${L}" y="${H - 6}" fill="var(--muted)" font-size="11">${fmtT(C.t[0])}</text><text x="${W - R}" y="${H - 6}" fill="var(--muted)" font-size="11" text-anchor="end">now</text></svg>
      ${mode === "d90" ? '<p class="cry-key"><i class="ln"></i>price <i class="ln ma"></i>50-day average</p>' : ""}`;
  }
  function cryCrowd() {
    const cw = cryAn && cryAn.crowd;
    if (!cw) return `<div class="cry-an-wait sm"><i></i>Reading what people are posting…</div>`;
    const tk = cw.talk, m = cw.mood || {};
    if (cw.status !== "ok" || !tk || !isNum(tk.bull_share)) return `<p class="cry-none">The crowd read is not available for this coin right now.</p>`;
    const b = tk.bull_share, nw = (tk.newer || {}).bull_share, od = (tk.older || {}).bull_share;
    const shift = isNum(nw) && isNum(od) ? (nw - od >= 8 ? "The newer posts are more bullish than the older ones." : od - nw >= 8 ? "The newer posts are more bearish than the older ones." : "The split has held steady through the sample.") : "";
    const say = b >= 65 ? "Mostly bullish" : b >= 55 ? "Leaning bullish" : b > 45 ? "Split down the middle" : b > 35 ? "Leaning bearish" : "Mostly bearish";
    const q = (side, label) => { const x = ((tk.quotes || {})[side] || [])[0]; return x ? `<li class="${side === "bull" ? "up" : "down"}"><b>${label}</b><span>“${esc(String(x.text).slice(0, 170))}”</span></li>` : ""; };
    return `<p class="cry-an-say sm">${say}</p>
      <div class="cry-split" role="img" aria-label="${b}% bullish, ${100 - b}% bearish"><i style="width:${b}%"></i></div>
      <div class="cry-split-k"><span class="up mono">${b}% bullish</span><span class="down mono">${100 - b}% bearish</span></div>
      <p class="cry-note">${tk.bull + tk.bear} of the last ${tk.posts} StockTwits posts picked a side. ${shift}${isNum(m.score) ? ` StockTwits' own mood score is ${Math.round(m.score)} out of 100.` : ""}</p>
      ${(tk.topics || []).length ? `<div class="cry-topics">${tk.topics.map((t) => `<i>${esc(t.label)} <b class="mono">${t.n}</b></i>`).join("")}</div>` : ""}
      ${q("bull", "A bull says") || q("bear", "A bear says") ? `<ul class="cry-an-pts q">${q("bull", "A bull says")}${q("bear", "A bear says")}</ul>` : ""}`;
  }
  async function cryLoadCrowd(t, sym) {
    let out = { status: "error" };
    try { const res = await api(`/api/crowd/${encodeURIComponent(sym)}`, { cache: "no-store" }); if (res.ok) out = await res.json(); } catch (e) {}
    if (!cryAn || cryAn.tick !== t) return; cryAn.crowd = out; cryAnPaint();
  }
  function cryAnSheet() { let el = $("#cry-an"); if (!el) { el = document.createElement("div"); el.id = "cry-an"; el.className = "cry-an"; el.hidden = true; document.body.appendChild(el); } return el; }
  function cryAnClose() { cryAn = null; const el = $("#cry-an"); if (el) el.hidden = true; }
  function cryAnPaint() {
    const el = cryAnSheet(); if (!cryAn) { el.hidden = true; return; }
    const t = cryAn.tick, tone = CRY_TONE[t] || "#8a8a96", d = cryAn.data, c = (d && d.coin) || ((cryData && cryData.coins) || []).find((x) => x.ticker === t) || { ticker: t, name: t };
    const top = `<div class="cry-an-top">${cryLogo(t)}<span class="cry-nm"><b>${esc(c.name)}</b><i>${esc(t)} · analysis on demand</i></span><button type="button" class="cry-an-x" data-cry-an-close aria-label="Close">×</button></div>`;
    let body;
    if (cryAn.error) body = `<div class="ea-err">${esc(cryAn.error)} <button type="button" class="lnk" data-cry-an="${esc(t)}">Try again</button></div>`;
    else if (!d) body = `<div class="cry-an-wait"><i></i>Reading the latest ${esc(c.name)} prices…</div>`;
    else {
      const px = c.price, lv = d.levels || [], at = lv.findIndex((l) => l.price < px);
      const row = (l) => `<li class="${l.price > px ? "above" : "below"}"><span>${esc(l.name)}</span><b class="mono">${cryPrice(l.price)}</b><em class="mono">${fpct(l.dist, 1)}</em></li>`;
      const here = `<li class="here"><span>Price now</span><b class="mono">${cryPrice(px)}</b><em class="mono ${cls(c.chg_24h)}">${fpct(c.chg_24h, 2)}</em></li>`;
      const ladder = (at < 0 ? lv.map(row).join("") + here : lv.slice(0, at).map(row).join("") + here + lv.slice(at).map(row).join(""));
      const mode = cryAn.chart || "h7";
      body = `<div class="cry-an-head"><b class="mono">${cryPrice(px)}</b><span class="cry-pct mono ${cls(c.chg_24h)}">${fpct(c.chg_24h, 2)}</span><i>24 hours</i></div>
        <p class="cry-an-say">${esc(d.headline)}</p>
        <div class="cry-an-sec"><h4>What the chart looks like</h4><div class="ea-seg sm" aria-label="Chart range">${[["h7", "7 days"], ["d90", "3 months"]].map(([k, l]) => `<button type="button" class="${mode === k ? "on" : ""}" data-cry-chart="${k}">${l}</button>`).join("")}</div></div>
        ${cryChart(d, mode)}
        <ul class="cry-an-pts">${(d.points || []).map((p) => `<li class="${esc(p.tone)}"><b>${esc(p.k)}</b><span>${esc(p.t)}</span></li>`).join("")}</ul>
        <h4>What people are saying</h4><div class="cry-crowd">${cryCrowd()}</div>
        <h4>Levels around the price</h4><ul class="cry-an-lv">${ladder}</ul>
        <p class="ea-foot">Worked out at ${new Date(d.as_of).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} from Yahoo price bars, by fixed rules on the numbers. The crowd read is StockTwits posts. It describes what the chart and the posts show; it is not a forecast or advice. <button type="button" class="lnk" data-cry-an="${esc(t)}" data-fresh>Run it again</button></p>`;
    }
    const was = el.querySelector(".cry-an-card"), top0 = was ? was.scrollTop : 0;
    el.innerHTML = `<div class="cry-an-bg" data-cry-an-close></div><div class="cry-an-card" role="dialog" aria-modal="true" aria-label="${esc(c.name)} analysis" style="--tone:${tone}">${top}${body}</div>`;
    el.hidden = false;
    const now = el.querySelector(".cry-an-card"); if (now && top0) now.scrollTop = top0;
  }
  async function cryAnalyse(t) {
    cryAn = { tick: t, data: null, chart: "h7", crowd: null }; cryAnPaint();
    try { const res = await api("/api/crypto/analyse/" + encodeURIComponent(t), { cache: "no-store" }); const j = await res.json();
      if (!cryAn || cryAn.tick !== t) return;
      if (res.ok && j.status === "ok") { cryAn.data = j; cryLoadCrowd(t, j.stocktwits || t + ".X"); } else cryAn.error = res.status === 401 ? "Sign in to run an analysis." : j.detail || "The analysis did not load."; }
    catch (e) { if (!cryAn || cryAn.tick !== t) return; cryAn.error = "The server is not reachable right now."; }
    cryAnPaint();
  }
  addEventListener("keydown", (e) => { if (e.key === "Escape" && cryAn) cryAnClose(); });
  document.addEventListener("click", (e) => {
    const an = e.target.closest("[data-cry-an]"); if (an) { cryAnalyse(an.getAttribute("data-cry-an")); return; }
    if (e.target.closest("[data-cry-an-close]")) { cryAnClose(); return; }
    const ch = e.target.closest("[data-cry-chart]"); if (ch && cryAn) { cryAn.chart = ch.getAttribute("data-cry-chart"); cryAnPaint(); return; }
    const sp = e.target.closest("[data-cry-span]"); if (sp) { crySpan = sp.getAttribute("data-cry-span"); cryPaint(); return; }
    if (e.target.closest("[data-cry-retry]")) { cryData = null; cryPaint(); }
  });
  // ---------------------------------------------------------------- Tipster X-ray (Research > Tipster X-ray)
  // An honest report card for any StockTwits account, from the top-traders ledger or read live. Every call is scored
  // against the price over its window and compared with what the market's own direction gave calls on the same side.
  let xrIndex = null, xrUser = (location.hash.match(/[&#]u=([A-Za-z0-9_.\-]+)/) || [])[1] || null; const xrData = {}, xrBusy = new Set();
  async function loadXrIndex() {
    if (STATIC_MODE || xrBusy.has("_index")) return; xrBusy.add("_index");
    try { const res = await api("/api/xray", { cache: "no-store" }); if (res.status === 401) { xrBusy.delete("_index"); setTimeout(loadXrIndex, 3000); return; } const j = await res.json(); xrIndex = j.status === "ok" ? j : { warming: true }; } catch (e) { xrIndex = { error: true }; }
    xrBusy.delete("_index"); if (currentView === "xray") renderAll();
  }
  async function loadXr(u) {
    const k = u.toLowerCase(); if (STATIC_MODE || xrBusy.has(k)) return; xrBusy.add(k);
    try { const res = await api(`/api/xray/${encodeURIComponent(u)}`, { cache: "no-store" });
      if (res.status === 401) { xrBusy.delete(k); setTimeout(() => loadXr(u), 3000); return; }
      const j = await res.json(); xrData[k] = j.status === "ok" ? j : { error: j.detail || "That account could not be read." }; }
    catch (e) { xrData[k] = { error: "The server is not reachable right now." }; }
    xrBusy.delete(k); if (currentView === "xray") renderAll();
  }
  function xrGo(u) { u = (u || "").trim().replace(/^@/, "").replace(/^.*stocktwits\.com\//i, "").split(/[/?#]/)[0]; if (!u) return; xrUser = u; try { history.replaceState(null, "", "#view=xray&u=" + encodeURIComponent(u)); } catch (e) {} if (!xrData[u.toLowerCase()]) loadXr(u); renderAll(); }
  const XR_G = { edge: ["up", "Real edge so far"], maybe: ["up2", "Promising, not proven"], luck: ["warn", "Looks like luck"], worse: ["down", "Worse than the market"], few: ["flat", "Too few calls to judge"] };
  const xrPct = (x, d = 0) => (isNum(x) ? (x * 100).toFixed(d) + "%" : "n/a");
  const XR_ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg>';
  const XR_OK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>', XR_NO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';
  // where this account lands against callers with no skill and the same bullish/bearish mix (a bell curve)
  function xrCurve(r) {
    const D = r.dist; if (!D || !isNum(D.sd) || D.sd <= 0) return "";
    const W = 560, H = 150, P = 18, x = (v) => P + v * (W - 2 * P), pdf = (v) => Math.exp(-0.5 * ((v - D.mean) / D.sd) ** 2);
    const pts = []; for (let i = 0; i <= 200; i++) { const v = i / 200; pts.push([x(v), H - 26 - pdf(v) * (H - 52)]); }
    const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    const tail = pts.filter((p) => p[0] >= x(D.actual)); const tailPath = tail.length ? `M${x(D.actual).toFixed(1)} ${H - 26} ` + tail.map((p) => `L${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ") + ` L${x(1).toFixed(1)} ${H - 26} Z` : "";
    const ax = x(D.actual), mx = x(D.mean), g = XR_G[r.grade.key] || XR_G.luck;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((v) => `<text x="${x(v)}" y="${H - 8}" text-anchor="middle">${v * 100}%</text>`).join("");
    return `<figure class="xr-curve"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="A no-skill caller with the same mix lands around ${xrPct(D.mean)} right; @${esc(r.username)} landed at ${xrPct(D.actual)} of separate bets.">
        <line class="xr-base" x1="${P}" y1="${H - 26}" x2="${W - P}" y2="${H - 26}"/>
        <path class="xr-bell" d="${line}"/>${tailPath ? `<path class="xr-tail ${g[0]}" d="${tailPath}"/>` : ""}
        <line class="xr-mean" x1="${mx}" y1="${H - 26}" x2="${mx}" y2="14"/><text class="xr-lbl" x="${mx}" y="10" text-anchor="middle">no-skill caller ${xrPct(D.mean)}</text>
        <line class="xr-act ${g[0]}" x1="${ax}" y1="${H - 26}" x2="${ax}" y2="30"/><circle class="xr-dot ${g[0]}" cx="${ax}" cy="30" r="5"/>
        <text class="xr-lbl strong" x="${Math.min(W - 60, Math.max(60, ax))}" y="${ax > mx ? 50 : 50}" text-anchor="middle">@${esc(r.username)} ${xrPct(D.actual)}</text>${ticks}</svg>
      <figcaption>Each separate bet counted once. The shaded tail is how often a caller with <b>no skill</b> and the same bullish/bearish mix would do at least this well: <b>${isNum(r.luck) ? (r.luck < 0.001 ? "under 0.1%" : xrPct(r.luck, r.luck < 0.1 ? 1 : 0)) : "n/a"}</b>.</figcaption></figure>`;
  }
  function xrReport(r) {
    const g = XR_G[r.grade.key] || XR_G.luck;
    const bull = isNum(r.bull_share) ? Math.round(r.bull_share * 100) : null;
    const share = `I X-rayed @${r.username} on OneView: ${xrPct(r.hit_rate)} of ${r.scored} calls right, against ${xrPct(r.expected_rate)} for the market's own direction. Verdict: ${r.grade.label}. ${APP_URL || location.origin + location.pathname}#view=xray&u=${r.username}`;
    const tile = (label, val, sub, c) => `<div class="xr-k"><span>${label}</span><b class="mono ${c || ""}">${val}</b><i>${sub}</i></div>`;
    const rec = (c, open) => `<li class="xr-r ${open ? "open" : c.hit ? "hit" : "miss"}"><span class="xr-ic">${open ? '<i class="xr-clock"></i>' : c.hit ? XR_OK : XR_NO}</span>
        <div class="xr-rm"><div class="xr-rh"><b>${esc(c.sym)}</b><span class="pill ${c.side === "bullish" ? "up" : "down"}">${c.side === "bullish" ? "bull" : "bear"}</span><samp>${esc((c.at || "").slice(0, 10))}</samp>${open ? '<em>window still open</em>' : `<em class="mono ${cls(c.side === "bullish" ? c.ret : -c.ret)}">${fpct(c.ret, 1)} by ${esc(c.exit_day || "")}</em>`}</div>${c.text ? `<p>${esc(c.text)}</p>` : ""}</div></li>`;
    const tick = (r.tickers || []).map((t) => `<li><b>${esc(t.sym)}</b><span class="xr-tb"><i style="width:${Math.round(t.hit_rate * 100)}%"></i></span><span class="mono">${xrPct(t.hit_rate)}</span><em>${t.n}</em></li>`).join("");
    const months = (r.months || []).map((m) => `<span class="xr-mo" title="${esc(m.m)}: ${xrPct(m.hit_rate)} of ${m.n}"><i style="height:${Math.max(6, Math.round(m.hit_rate * 100))}%" class="${m.hit_rate >= 0.5 ? "up" : "down"}"></i><em>${esc(m.m.slice(5))}</em></span>`).join("");
    return `<article class="xr-rep ${g[0]}">
      <header class="xr-top"><div class="xr-id"><span class="xr-av">${esc(r.username.slice(0, 2).toUpperCase())}</span><div><h3>@${esc(r.username)}</h3><span class="muted">${r.source === "live" ? "read live just now" : "in the OneView ledger"} · ${r.scored} scored calls in ${r.bets} separate bets${isNum(r.likes) ? ` · ${r.likes} likes` : ""}</span></div></div>
        <div class="xr-stamp ${g[0]}"><span>Verdict</span><b>${esc(r.grade.label)}</b></div></header>
      <p class="xr-say">${esc(r.grade.say)}</p>
      <div class="xr-keys">
        ${tile("Right", xrPct(r.hit_rate), `${r.hits} of ${r.scored} calls`)}
        ${tile("Market alone", xrPct(r.expected_rate), "same sides, same weeks")}
        ${tile("Edge", isNum(r.edge_pts) ? (r.edge_pts > 0 ? "+" : "") + r.edge_pts.toFixed(1) + " pts" : "n/a", isNum(r.edge_pts) && r.edge_pts < 0 ? "right less often than the market" : "right more often than the market", isNum(r.edge_pts) ? (r.edge_pts >= 3 ? "up" : r.edge_pts <= -3 ? "down" : "") : "")}
        ${tile("If you copied every call", isNum(r.copy_avg) ? fpct(r.copy_avg, 2) : "n/a", "average per call, before costs", cls(r.copy_avg))}
      </div>
      ${xrCurve(r)}
      <div class="xr-two">
        <section class="xr-box"><h4>Which way they lean</h4>${bull !== null ? `<div class="xr-bias"><span class="up" style="width:${bull}%"></span><span class="down" style="width:${100 - bull}%"></span></div><div class="xr-bias-l"><span class="up">${bull}% bullish</span><span class="down">${100 - bull}% bearish</span></div>${r.bias ? `<p class="xr-warn">Almost always ${r.bias}. One-way callers look brilliant while the market goes their way and give it back when it turns.</p>` : ""}` : ""}
          ${months ? `<h4>Month by month</h4><div class="xr-months">${months}</div>` : ""}</section>
        <section class="xr-box"><h4>What they call most</h4><ul class="xr-tk">${tick || '<li class="muted">n/a</li>'}</ul></section>
      </div>
      <section class="xr-box"><h4>Receipts <span class="muted">every call, scored over its window</span></h4><ul class="xr-rs">${(r.pending || []).map((c) => rec(c, true)).join("")}${(r.receipts || []).map((c) => rec(c, false)).join("")}</ul></section>
      <div class="xr-act-row"><a class="btn" href="https://wa.me/?text=${encodeURIComponent(share)}" target="_blank" rel="noopener">Share this X-ray on WhatsApp</a><a class="btn ghost" href="https://stocktwits.com/${encodeURIComponent(r.username)}" target="_blank" rel="noopener">Open on StockTwits</a></div>
    </article>`;
  }
  function secXray() {
    if (STATIC_MODE) return `<section><h2>Tipster X-ray</h2><div class="muted">The X-ray runs on the app server.</div></section>`;
    if (!xrIndex) loadXrIndex();
    const I = xrIndex && !xrIndex.warming && !xrIndex.error ? xrIndex : null, S = (I && I.stats) || {}, P = I && I.persistence;
    const gr = S.grades || {}; const tot = (gr.edge || 0) + (gr.maybe || 0) + (gr.luck || 0) + (gr.worse || 0);
    const seg = (k, c) => (tot ? `<span class="${c}" style="width:${((gr[k] || 0) / tot * 100).toFixed(2)}%" title="${XR_G[k][1]}: ${gr[k] || 0}"></span>` : "");
    const slope = P ? (() => { const y = (v) => 70 - (v - 0.4) / 0.4 * 60; return `<svg class="xr-slope" viewBox="0 0 220 84" aria-label="Top 20 accounts: ${xrPct(P.top_before)} right before ${P.cut}, ${xrPct(P.top_after)} after"><line x1="40" y1="${y(P.top_before)}" x2="180" y2="${y(P.top_after)}"/><circle cx="40" cy="${y(P.top_before)}" r="5"/><circle cx="180" cy="${y(P.top_after)}" r="5" class="after"/><text x="40" y="${y(P.top_before) - 10}" text-anchor="middle">${xrPct(P.top_before)}</text><text x="180" y="${y(P.top_after) - 10}" text-anchor="middle">${xrPct(P.top_after)}</text><text class="m" x="40" y="82" text-anchor="middle">before</text><text class="m" x="180" y="82" text-anchor="middle">after</text></svg>`; })() : "";
    const hero = `<section class="xr-hero">
      <div class="xr-ask"><span class="xr-eye">Research · Tipster X-ray</span><h2 class="xr-title">Is that trader<br>any good?</h2>
        <p class="xr-lede">Type any StockTwits username. OneView scores every call they made against what the price did, then checks whether it beats plain luck.</p>
        <form class="xr-search" data-xr-form><span>@</span><input name="u" list="xr-names" autocomplete="off" spellcheck="false" placeholder="username or profile link" value="${esc(xrUser || "")}" aria-label="StockTwits username"><button type="submit" class="xr-go">X-ray<i>${XR_ARROW}</i></button></form>
        <datalist id="xr-names">${((I && I.names) || []).slice(0, 1500).map((n) => `<option value="${esc(n)}">`).join("")}</datalist></div>
      <div class="xr-truth"><span class="xr-eye">What the ledger shows</span>
        ${I ? `<div class="xr-big"><b class="mono">${xrPct(S.median_hit)}</b><span>the typical account is right, out of ${(S.rated || 0).toLocaleString()} rated and ${(S.calls || 0).toLocaleString()} calls</span></div>
        <div class="xr-split">${seg("edge", "up")}${seg("maybe", "up2")}${seg("luck", "warn")}${seg("worse", "down")}</div>
        <ul class="xr-split-l"><li class="up"><b>${gr.edge || 0}</b> real edge so far</li><li class="up2"><b>${gr.maybe || 0}</b> promising</li><li class="warn"><b>${gr.luck || 0}</b> luck</li><li class="down"><b>${gr.worse || 0}</b> worse than the market</li></ul>
        ${P ? `<div class="xr-persist">${slope}<p>The 20 best accounts up to ${esc(P.cut)} were right <b>${xrPct(P.top_before)}</b> of the time. Since then: <b>${xrPct(P.top_after)}</b>, about the same as everyone else (${xrPct(P.rest_after)}). Hot streaks rarely last.</p></div>` : ""}` : `<p class="muted">${xrIndex && xrIndex.warming ? "The ledger is still being built." : "Loading the ledger…"}</p>`}</div></section>`;
    let body = "";
    if (xrUser) {
      const d = xrData[xrUser.toLowerCase()];
      if (!d) { loadXr(xrUser); body = `<div class="xr-scan" aria-busy="true"><div class="xr-beam"></div><b>Scanning @${esc(xrUser)}</b><span>reading their calls and checking each one against the price…</span></div>`; }
      else if (d.error) body = `<div class="xr-err">${esc(d.error)}</div>`;
      else body = xrReport(d);
    }
    const pop = I && (I.popular || []).length ? `<section class="xr-pop"><h3>Most-liked accounts, X-rayed <span class="muted">click any card</span></h3><div class="xr-grid">${I.popular.slice(0, 12).map((x, i) => { const g = XR_G[x.grade] || XR_G.luck; return `<button type="button" class="xr-card ${g[0]}" data-xr-user="${esc(x.username)}" style="--i:${i}"><span class="xr-c-h"><b>@${esc(x.username)}</b><em>${x.likes || 0} likes</em></span><span class="xr-c-v ${g[0]}">${esc(g[1])}</span><span class="xr-c-n"><span><b class="mono">${xrPct(x.hit_rate)}</b> right</span><span><b class="mono ${cls(x.edge_pts)}">${x.edge_pts > 0 ? "+" : ""}${isNum(x.edge_pts) ? x.edge_pts.toFixed(0) : "n/a"}</b> pts vs market</span><span><b class="mono">${x.bets}</b> bets</span></span></button>`; }).join("")}</div></section>` : "";
    const foot = `<p class="xr-foot">How it works: a call is a post the author tagged bullish or bearish, or one TypeSafe read as a clear call. It is scored over its time frame (1, 5 or 20 sessions; 5 when none is given) from the next session's close. Repeating a call on the same ticker in the same week counts as one bet. "Market alone" is how often calls on the same side in the same weeks were right across every account. OneView can only see posts that still exist: accounts that delete losing calls look better than they are. Information, not advice.</p>`;
    return `<div class="xr">${hero}${body}${xrUser ? "" : pop}${xrUser && body ? pop : ""}${foot}</div>`;
  }
  document.addEventListener("submit", (e) => { const f = e.target.closest("[data-xr-form]"); if (!f) return; e.preventDefault(); xrGo(new FormData(f).get("u")); });
  document.addEventListener("click", (e) => { const c = e.target.closest("[data-xr-user]"); if (c) { xrGo(c.getAttribute("data-xr-user")); scrollTo({ top: 0, behavior: "smooth" }); } });
  // ---------------------------------------------------------------- Big money bets (Research > Big money bets)
  // What the big funds hold in calls and puts, from their 13F filings (funds13f.py).
  let bbFunds = null, bbFund = null, bbFind = "", bbGroup = "conviction";
  const bbBusy = new Set();
  async function loadBb(kind) {
    if (STATIC_MODE || bbBusy.has(kind)) return; bbBusy.add(kind);
    try { const res = await api("/api/funds13f", { cache: "no-store" });
      if (res.status === 401) { bbBusy.delete(kind); setTimeout(() => loadBb(kind), 3000); return; }
      bbFunds = await res.json(); }
    catch (e) { bbFunds = { error: true }; }
    bbBusy.delete(kind); if (currentView === "bigbets") renderAll();
  }
  const bbUsd = (x) => (!isNum(x) ? "n/a" : x >= 1e9 ? "$" + (x / 1e9).toFixed(1) + "B" : x >= 1e6 ? "$" + (x / 1e6).toFixed(1) + "M" : x >= 1e3 ? "$" + Math.round(x / 1e3) + "K" : "$" + Math.round(x));
  const bbMon = (iso) => { const d = new Date(iso + "T12:00:00"); return d.toLocaleDateString("en-US", { month: "short", day: "numeric" }); };
  function bbBooks() {
    const F = bbFunds; if (!F) { loadBb("funds"); return `<div class="bb-sk">${[0, 1, 2].map(() => '<span class="sk-b"></span>').join("")}</div>`; }
    if (F.error) return '<div class="bb-empty">The server is not reachable right now.</div>';
    if (F.status === "warming") return '<div class="bb-empty">Reading the funds\' latest filings from the SEC. This takes a few minutes the first time.</div>';
    const G = (F.groups || {})[bbGroup] || { tickers: [], top: [], moves: [] };
    const funds = (F.funds || []).filter((f) => f.group === bbGroup), stale = (f) => (Date.now() - Date.parse(f.period + "T00:00:00")) / 864e5 > 200;
    const chips = [`<button type="button" class="${!bbFund ? "on" : ""}" data-bb-fund="">All funds</button>`].concat(funds.filter((f) => f.calls + f.puts > 0).sort((a, b) => (b.calls + b.puts) - (a.calls + a.puts)).map((f) => `<button type="button" class="${bbFund === f.name ? "on" : ""}" data-bb-fund="${esc(f.name)}">${esc(f.name)}</button>`)).join("");
    const sel = bbFund ? funds.find((f) => f.name === bbFund) : null;
    const moves = (G.moves || []).filter((m) => (!bbFund || m.fund === bbFund) && m.change !== "cut").slice(0, 12).map((m, i) => { const d = m.value - (m.prev_value || 0);
      return `<article class="bb-move ${m.type} ${m.change}" style="--i:${i}"><div class="bb-m-h"><b>${esc(m.ticker)}</b><span class="bb-m-t ${m.type}">${m.type === "call" ? "Calls" : "Puts"}</span><span class="bb-m-c">${{ new: "New", added: "Added", closed: "Closed" }[m.change] || m.change}</span></div>
        <div class="bb-m-v mono ${d >= 0 ? "" : "down"}">${d >= 0 ? "+" : "−"}${bbUsd(Math.abs(d))}</div><div class="bb-m-f">${esc(m.fund)}</div><div class="bb-m-i">${esc(m.issuer)}</div></article>`; }).join("");
    const q = bbFind.trim().toUpperCase();
    const book = (G.tickers || []).filter((t) => !q || t.ticker.includes(q) || (t.issuer || "").toUpperCase().includes(q)).slice(0, 40);
    const mx = Math.max(1, ...book.map((t) => Math.max(t.calls, t.puts)));
    const bookRows = book.map((t) => `<tr><td><b>${esc(t.ticker)}</b><div class="meta2">${esc((t.issuer || "").slice(0, 28))}</div></td>
        <td class="bb-bk"><span class="bb-bear"><i style="width:${(t.puts / mx * 100).toFixed(1)}%"></i></span></td><td class="num down">${bbUsd(t.puts)}<div class="meta2">${t.funds_puts.length} funds</div></td>
        <td class="bb-bk"><span class="bb-bull"><i style="width:${(t.calls / mx * 100).toFixed(1)}%"></i></span></td><td class="num up">${bbUsd(t.calls)}<div class="meta2">${t.funds_calls.length} funds</div></td>
        <td class="num bb-new">${t.new_calls > 0 ? `<span class="up">+${bbUsd(t.new_calls)} calls</span>` : ""}${t.new_puts > 0 ? `<span class="down">+${bbUsd(t.new_puts)} puts</span>` : ""}${t.new_calls <= 0 && t.new_puts <= 0 ? '<span class="muted">n/a</span>' : ""}</td></tr>`).join("");
    const top = (G.top || []).filter((p) => bbFund && p.fund === bbFund).slice(0, 25).map((p) => `<tr><td><b>${esc(p.ticker)}</b><div class="meta2">${esc(p.issuer.slice(0, 30))}</div></td><td><span class="bb-m-t ${p.type}">${p.type === "call" ? "Calls" : "Puts"}</span></td><td class="num">${bbUsd(p.value)}</td><td>${{ new: "New", added: "Added", cut: "Cut", held: "Held" }[p.change] || ""}</td></tr>`).join("");
    const period = funds.length ? funds.map((f) => f.period).sort().slice(-1)[0] : null;
    const groups = [["conviction", "Conviction funds"], ["multi", "Multi-strategy giants"]].map(([k, l]) => `<button type="button" class="${bbGroup === k ? "on" : ""}" data-bb-group="${k}">${l}</button>`).join("");
    const gNote = bbGroup === "conviction" ? "Funds that take concentrated views: when they hold options, it is usually a real bet or a hedge on a big stake." : "Citadel, Millennium, D. E. Shaw, Point72 and others run huge two-way option books, calls and puts almost equal: mostly hedges and relative-value trades, not a view on direction.";
    return `<div class="bb-groups"><div class="ea-seg">${groups}</div><p class="muted">${gNote}</p></div><div class="bb-fchips">${chips}</div>
      ${sel ? `<div class="bb-fund"><div><b>${esc(sel.name)}</b><span class="muted">${esc(sel.legal || "")} · holdings as of ${esc(sel.period)}, filed ${esc(sel.filed)}${stale(sel) ? " · <span class=\"warn\">this fund has not filed since; it may have stopped reporting</span>" : ""}</span></div><div class="bb-fund-n"><span class="up">${bbUsd(sel.calls)} in calls</span><span class="down">${bbUsd(sel.puts)} in puts</span></div></div>` : ""}
      <section class="bb-box"><h3>Biggest new option bets ${period ? `<span class="muted">latest filings, holdings as of ${esc(period)} · change against the quarter before</span>` : ""}</h3><div class="bb-moves">${moves || '<p class="muted">No new option positions in the latest filings.</p>'}</div></section>
      ${sel ? `<section class="bb-box"><h3>${esc(sel.name)}'s biggest option positions</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Stock</th><th>Type</th><th class="num">Value</th><th>Since last quarter</th></tr></thead><tbody>${top || '<tr><td colspan="4" class="muted">No option positions.</td></tr>'}</tbody></table></div></section>` : ""}
      <section class="bb-box"><div class="bb-tape-h"><h3>The funds' option book, stock by stock <span class="muted">every tracked fund added together</span></h3><input class="bb-find" data-bb-find placeholder="Find a stock" value="${esc(bbFind)}" aria-label="Find a stock"></div>
        <div class="tbl-wrap"><table class="tbl bb-book"><thead><tr><th>Stock</th><th colspan="2">Puts held</th><th colspan="2">Calls held</th><th class="num">Added this quarter</th></tr></thead><tbody>${bookRows || '<tr><td colspan="6" class="muted">No match.</td></tr>'}</tbody></table></div></section>
      <p class="bb-foot">From each fund's latest SEC 13F filing, which lands up to 45 days after the quarter ends. Values are the dollar value of the shares the options control, not the premium paid. A 13F lists long positions only, so a fund holding puts may be hedging shares it owns rather than betting on a fall. Market makers (Susquehanna, Jane Street, Optiver and others) are left out: their option books are hedges from making markets. Information, not advice.</p>`;
  }
  function secBigBets() {
    if (STATIC_MODE) return `<section><h2>Big money bets</h2><div class="muted">This page runs on the app server.</div></section>`;
    return `<div class="bb"><header class="bb-head"><div><span class="bb-eye">Research · Big money bets</span><h2 class="bb-title">Where the big money is betting</h2>
        <p class="bb-lede">What the largest hedge funds hold in calls and puts, from their own SEC filings.</p></div></header>
      ${bbBooks()}</div>`;
  }
  document.addEventListener("click", (e) => {
    const fd = e.target.closest("[data-bb-fund]"); if (fd) { bbFund = fd.getAttribute("data-bb-fund") || null; renderAll(); return; }
    const gp = e.target.closest("[data-bb-group]"); if (gp) { bbGroup = gp.getAttribute("data-bb-group"); bbFund = null; renderAll(); }
  });
  document.addEventListener("input", (e) => { const i = e.target.closest("[data-bb-find]"); if (!i) return; bbFind = i.value; clearTimeout(i._t); i._t = setTimeout(() => { renderAll(); const n = document.querySelector("[data-bb-find]"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); });
  function secEarnings(r) {
    const rows = r.earnings.map((e) => `<tr class="${e.attention >= 2 ? "hi" : ""}"><td class="sym">${tlogo(e.symbol)}<b>${esc(e.symbol)}</b><div class="meta2">${esc(e.name)}</div></td><td>${esc(e.report_time)}</td><td class="num">${fcap(e.market_cap)}</td><td class="mono">${esc(e.eps_forecast) || "n/a"}<div class="meta2">yr ago ${esc(e.last_year_eps) || "n/a"}</div></td><td class="num">${bar(e.attention, 3)}<span class="mono">${e.attention.toFixed(1)}</span></td><td>${e.ai ? `<span class="tag">${pretty(e.ai.read_through.choice)}</span>` : "n/a"}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">No earnings.</td></tr>';
    return `<section><h2>Companies reporting earnings <span class="muted">${r.earnings.length} shown of ${r.earnings_total} reporting · attention score says how many traders will care</span></h2><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Company</th><th>When</th><th>Mkt cap</th><th>EPS est.</th><th>Attention</th><th>Read-through</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }

  // ---------------------------------------------------------------- render

  // ---------------------------------------------------------------- watchlists (dynamic)
  function loadLists() { try { const j = JSON.parse(localStorage.getItem(LISTS_KEY)); if (j && j.lists && j.active in j.lists) return j; } catch (e) {} return null; }
  function ensureLists(r) {
    if (lists) return;
    const P = user && user.profile;
    if (P && P.lists && Object.keys(P.lists).length) { lists = { active: P.active in P.lists ? P.active : Object.keys(P.lists)[0], lists: Object.fromEntries(Object.entries(P.lists).map(([k, v]) => [k, v.slice()])) }; return; }
    const fromProfile = P && Array.isArray(P.tickers) && P.tickers.length ? P.tickers.slice() : null;
    const saved = loadLists();
    if (!fromProfile && saved && saved.lists && Object.keys(saved.lists).length) { lists = saved; if (!(lists.active in lists.lists)) lists.active = Object.keys(lists.lists)[0]; return; }
    const tickers = fromProfile || (r.default_watchlist || r.watchlist || []).slice(0, 7);
    lists = { active: "My watchlist", lists: { "My watchlist": tickers } };
  }
  function newList() {
    const bar = $("#list-new"); if (!bar) return;
    bar.hidden = false; const inp = bar.querySelector("input"); inp.value = ""; inp.focus();
  }
  function createList(name) {
    const n = (name || "").trim().slice(0, 30); if (!n || lists.lists[n]) return;
    lists.lists[n] = []; lists.active = n; saveLists(); renderAll();
  }
  function renameList(name) {
    const n = (name || "").trim().slice(0, 30); if (!n || n === lists.active || lists.lists[n]) return;
    const out = {}; Object.entries(lists.lists).forEach(([k, v]) => { out[k === lists.active ? n : k] = v; }); lists.lists = out; lists.active = n; saveLists(); renderAll();
  }
  function deleteList() {
    const names = Object.keys(lists.lists); if (names.length <= 1) { notice("You need at least one list. Create another before deleting this one.", true); return; }
    if (!confirm(`Delete the list "${lists.active}" and its ${lists.lists[lists.active].length} names?`)) return;
    delete lists.lists[lists.active]; lists.active = Object.keys(lists.lists)[0]; saveLists(); renderAll();
  }
  let profileTimer = null;
  function saveLists() {
    try { localStorage.setItem(LISTS_KEY, JSON.stringify(lists)); } catch (e) {}
    syncServerWatchlist();
    if (!STATIC_MODE && user && user.profile) {           // every list lives with the account, so they follow the user to any browser
      user.profile.tickers = activeList().slice(); user.profile.lists = Object.fromEntries(Object.entries(lists.lists).map(([k, v]) => [k, v.slice()])); user.profile.active = lists.active;
      clearTimeout(profileTimer);
      profileTimer = setTimeout(() => api("/api/profile/tickers", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lists: lists.lists, active: lists.active }) }).catch(() => {}), 600);
    } else if (STATIC_MODE && user) { user.profile = Object.assign({}, user.profile, { tickers: activeList().slice() }); try { localStorage.setItem(USER_KEY, JSON.stringify(user)); } catch (e) {} }
  }
  const activeList = () => (lists && lists.lists[lists.active]) || [];
  const isWatched = (t) => activeList().includes(t);
  const stockFor = (t) => report && report.stocks.find((s) => s.ticker === t);
  let syncTimer = null;
  function syncServerWatchlist() {
    if (STATIC_MODE) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { const all = [...new Set(Object.values(lists.lists).flat())]; api("/api/watchlist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tickers: all }) }).catch(() => {}); }, 800);
  }
  function addTicker(t) {
    t = (t || "").toUpperCase().trim(); if (!t || !report) return;
    ensureLists(report);
    const l = lists.lists[lists.active];
    if (!l.includes(t)) { l.push(t); saveLists(); }
    wlSel = t; if (wlFilter !== "all") { wlFilter = "all"; saveWlUi(); }      // the new name is selected and visible straight away
    if (!stockFor(t) && !STATIC_MODE) requestAnalysis(t);
    closeSearch(); if (currentView !== "home" && currentView !== "watch") switchView("watch"); else renderAll();
  }
  function removeTicker(t) {
    const l = lists.lists[lists.active]; const i = l.indexOf(t); if (i < 0) return;
    l.splice(i, 1); saveLists();
    if (currentView === "ticker" && tickerSel === t) { currentView = "home"; try { history.replaceState(null, "", "#view=home"); } catch (e) {} }
    renderAll();
  }
  function openTicker(t) {
    tickerSel = t; currentView = "ticker"; try { history.replaceState(null, "", "#view=ticker&t=" + encodeURIComponent(t)); } catch (e) {}
    if (report && !stockFor(t) && !STATIC_MODE) requestAnalysis(t);
    if (report) renderAll();
    const m = $("main"); if (m) m.scrollTop = 0;
  }
  async function requestAnalysis(t, attempt = 0) {
    if (analyzing.has(t) && attempt === 0) return;
    analyzing.add(t); delete analyzeError[t];
    try {
      const res = await api(`/api/stock/${encodeURIComponent(t)}`, { cache: "no-store" });
      if (res.status === 202) { if (attempt < 30) setTimeout(() => requestAnalysis(t, attempt + 1), 5000); return; }
      const j = await res.json();
      if (!res.ok) throw new Error(j.detail || res.statusText);
      const rec = j.stock; rec.on_watchlist = true; rec.adhoc = j.source === "adhoc";
      const i = report.stocks.findIndex((s) => s.ticker === t);
      if (i >= 0) report.stocks[i] = rec; else report.stocks.push(rec);
      analyzing.delete(t);
    } catch (e) { analyzing.delete(t); analyzeError[t] = e.message || "failed"; }
    if (currentView === "home" || currentView === "stock") renderAll();
  }
  function refreshAdhoc() {                        // after a new report: names the build did not cover get re-analysed on this build
    if (STATIC_MODE || !lists) return;
    [...new Set(Object.values(lists.lists).flat())].forEach((t) => { const s = stockFor(t); if (!s || s.adhoc) requestAnalysis(t); });
  }

  // ---------------------------------------------------------------- ticker search (menu bar)
  function symbolEntries(r) {
    const m = new Map();
    Object.entries(r.lite || {}).forEach(([t, q]) => m.set(t, [t, q.name, q.kind, ""]));
    r.stocks.forEach((s) => m.set(s.ticker, [s.ticker, s.name, s.kind || "Stock", ""]));
    return m;
  }
  async function loadSymbols() {
    if (symbolIndex || symbolLoading) return; symbolLoading = true;
    try {
      const emb = document.getElementById("symbols-data");
      if (emb) symbolIndex = JSON.parse(emb.textContent);
      else { const res = await (API ? api("/symbols.json") : fetch("./symbols.json")); if (res.ok) symbolIndex = await res.json(); }
    } catch (e) { /* search still works over the report's own names */ } finally { symbolLoading = false; }
    if (symbolIndex && document.activeElement === $("#search")) renderSearch();
  }
  function searchSymbols(q) {
    q = q.trim().toUpperCase(); if (!q || !report) return [];
    const seen = new Set(), out = [];
    const test = (row) => { const sym = row[0], name = (row[1] || "").toUpperCase(); if (sym === q) return 0; if (sym.startsWith(q)) return 1; if (name.startsWith(q)) return 2; if (name.split(/[\s,.\-&]+/).some((w) => w.startsWith(q))) return 3; if (q.length >= 3 && name.includes(q)) return 4; return -1; };
    const consider = (row, bonus) => { const k = test(row); if (k < 0 || seen.has(row[0])) return; seen.add(row[0]); out.push({ row, rank: k + bonus }); };
    symbolEntries(report).forEach((row) => consider(row, -0.25));
    (symbolIndex || []).forEach((row) => consider(row, 0));
    return out.sort((a, b) => a.rank - b.rank || a.row[0].length - b.row[0].length || a.row[0].localeCompare(b.row[0])).slice(0, 12).map((x) => x.row);
  }
  function searchState(t) {
    if (isWatched(t)) return ["in this list", "ok"];
    if (stockFor(t)) return ["full analysis ready", "ok"];
    if (report.lite && report.lite[t]) return ["quote + technicals", ""];
    return STATIC_MODE ? ["not in this build", "dim"] : ["analysed on add", ""];
  }
  function renderSearch() {
    const box = $("#search-results"), q = $("#search").value;
    searchRows = searchSymbols(q);
    if (!q.trim()) { box.hidden = true; return; }
    searchSel = Math.min(searchSel, Math.max(0, searchRows.length - 1));
    box.innerHTML = searchRows.length ? searchRows.map((row, i) => { const [st, cl] = searchState(row[0]); return `<button class="sr ${i === searchSel ? "sel" : ""}" data-add="${esc(row[0])}"><b>${esc(row[0])}</b><span class="sr-name">${esc(row[1] || "")}</span><span class="tag ${row[2] === "ETF" ? "acc" : ""}">${esc(row[2] || "Stock")}</span><span class="sr-state ${cl}">${row[3] ? esc(row[3]) + " · " : ""}${st}</span></button>`; }).join("")
      : `<div class="sr-empty">${symbolIndex ? "No match. Try the ticker symbol." : "Loading the symbol directory…"}</div>`;
    box.hidden = false;
    box.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("mousedown", (e) => { e.preventDefault(); addTicker(b.getAttribute("data-add")); }));
  }
  function closeSearch() { const i = $("#search"); if (i) { i.value = ""; i.blur(); } const b = $("#search-results"); if (b) b.hidden = true; searchSel = 0; }
  function wireSearch() {
    const input = $("#search"); if (!input || input.dataset.wired) return; input.dataset.wired = "1";
    input.addEventListener("focus", () => { loadSymbols(); renderSearch(); });
    input.addEventListener("input", () => { searchSel = 0; renderSearch(); });
    input.addEventListener("blur", () => setTimeout(() => { const b = $("#search-results"); if (b) b.hidden = true; }, 150));
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); searchSel = Math.min(searchRows.length - 1, searchSel + 1); renderSearch(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); searchSel = Math.max(0, searchSel - 1); renderSearch(); }
      else if (e.key === "Enter" || e.key === "Return" || e.keyCode === 13) { e.preventDefault(); const row = searchRows[searchSel] || (input.value.trim() && [input.value.trim().toUpperCase()]); if (row) addTicker(row[0]); }
      else if (e.key === "Escape") { closeSearch(); }
    });
  }

  // ---------------------------------------------------------------- lite / pending cards
  function liteCard(t, q, r) {
    const tech = q.technicals || {}, c = cls(q.chg_pct), sc = q.scan;
    const sub = STATIC_MODE ? "quote and daily technicals · the hourly build runs the full model read only for names in watchlist.txt"
      : analyzing.has(t) ? "analysing: technicals, smart money, options and the model verdict · about 20 seconds" : analyzeError[t] ? `analysis failed: ${esc(analyzeError[t])}` : "quote and daily technicals · press Analyze for the full read";
    return `<article class="wcard lite" data-ticker="${esc(t)}">
      <div class="wc-head"><div><span class="wc-ticker">${esc(t)}</span><span class="wc-name">${esc(q.name || "")}</span> <span class="tag ${q.kind === "ETF" ? "acc" : ""}">${esc(q.kind || "Stock")}</span></div><div class="wc-price">${priceHtml(t, q)}<button class="wc-x" data-remove="${esc(t)}" title="Remove from this list">×</button></div></div>
      ${q.kind === "ETF" ? verdictBlock({ ...q, ticker: t }, { noWhy: true }) : ""}
      <div class="wc-lean"><span class="lean flat">${analyzing.has(t) ? "WORKING" : "QUOTE"}</span><span class="wc-leansub" style="text-transform:none">${sub}</span></div>
      <dl class="kv lite-kv"><dt>Trend</dt><dd class="${{ up: "up", down: "down" }[tech.trend] || "flat"}">${tech.trend || "n/a"}</dd><dt>${term("rsi", "RSI 14")}</dt><dd>${fnum(tech.rsi14, 0)}</dd><dt>Moves a day</dt><dd>${fpct(tech.atr_pct, 1, false)}</dd><dt>vs 20-day avg</dt><dd class="${cls(tech.dist_sma20_pct)}">${fpct(tech.dist_sma20_pct, 1)}</dd><dt>1m / 3m</dt><dd><span class="${cls(tech.ret_1m)}">${fpct(tech.ret_1m, 1)}</span> / <span class="${cls(tech.ret_3m)}">${fpct(tech.ret_3m, 1)}</span></dd><dt>${term("relvol", "Volume vs normal")}</dt><dd>${isNum(q.rel_volume) ? q.rel_volume.toFixed(2) + "×" : "n/a"}</dd>${sc ? `<dt>Volume scan</dt><dd class="${sc.direction === "up" ? "up" : sc.direction === "down" ? "down" : ""}">${sc.score}/100 · ${sc.lead} ${sc.direction}</dd>` : ""}</dl>
      <div class="wc-actions">${STATIC_MODE ? "" : `<button class="btn sm" data-analyze="${esc(t)}" ${analyzing.has(t) ? "disabled" : ""}>${analyzing.has(t) ? "Analysing…" : "Analyze"}</button>`}<a class="btn sm ghost" href="${tvLink(t)}" target="_blank" rel="noopener">Open chart</a></div>
    </article>`;
  }
  function pendingCard(t) {
    const msg = STATIC_MODE ? "Not in this build's data. The hourly build quotes about 250 names and fully analyses the ones in watchlist.txt; other tickers show here once you run the server locally."
      : analyzing.has(t) ? "Fetching a year of history, news, smart money and options, then asking the model. About 20 seconds." : analyzeError[t] ? `Analysis failed: ${esc(analyzeError[t])}.` : "Not analysed yet.";
    return `<article class="wcard lite pending" data-ticker="${esc(t)}">
      <div class="wc-head"><div><span class="wc-ticker">${esc(t)}</span></div><div class="wc-price"><button class="wc-x" data-remove="${esc(t)}" title="Remove from this list">×</button></div></div>
      <div class="wc-lean"><span class="lean flat">${analyzing.has(t) ? "WORKING" : "NO DATA"}</span><span class="wc-leansub" style="text-transform:none">${msg}</span></div>
      <div class="wc-actions">${STATIC_MODE ? "" : `<button class="btn sm" data-analyze="${esc(t)}" ${analyzing.has(t) ? "disabled" : ""}>${analyzing.has(t) ? "Analysing…" : "Analyze"}</button>`}<a class="btn sm ghost" href="${tvLink(t)}" target="_blank" rel="noopener">Open chart</a></div>
    </article>`;
  }
  // ---------------------------------------------------------------- volume scanner + low float
  const SC = {
    read: { breakout_with_volume: ["Breakout on volume", "up", "Price is clearing its recent range on rising volume and closing near the highs of its bars: buyers are pressing."],
            building_toward_breakout: ["Building toward breakout", "up2", "Volume is rising bar over bar while price holds near the highs or above VWAP. No clean break yet."],
            climax_or_exhaustion: ["Climax / exhaustion", "flat", "A huge volume spike after a big move, with the bar closing well off its extreme. The move may be ending."],
            selling_with_volume: ["Selling on volume", "down", "The range is breaking down on heavy volume with price below VWAP and closing near the lows: sellers are in control."],
            pullback_on_lighter_volume: ["Pullback, lighter volume", "flat", "Price is easing back toward VWAP on volume lighter than the impulse bars. Constructive if the trend is up."],
            noise: ["Noise", "flat", "Volume is up but price is going nowhere. No confirmation from VWAP or the range."] },
    cont: ["poor", "below even", "decent", "strong"],
    play: { long_breakout: "Pushing through the range high.", buy_pullback_to_vwap: "Pulling back toward VWAP or the old range top.", short_pop: "Spiking into resistance after an exhaustion bar.", short_breakdown: "Breaking below the range low.", no_trade: "Nothing clean here." },
    playCls: { long_breakout: "up", buy_pullback_to_vwap: "up2", short_pop: "down", short_breakdown: "down", no_trade: "flat" },
  };
  const LF = {
    state: { squeeze_in_progress: ["Squeeze in progress", "up", "Heavy short interest, the float rotating and price holding near the highs: shorts are being forced out."],
             momentum_run: ["Momentum run", "up2", "The float is turning over on a big up move with volume still rising; shorts are not the main driver."],
             fading_after_spike: ["Fading after spike", "flat", "The big volume is spent and price is well off the high or below VWAP: the run is being sold."],
             selling_pressure: ["Selling pressure", "down", "Down hard on heavy volume near the low of the day: distribution or dilution being absorbed."],
             quiet_low_float: ["Quiet", "flat", "Volume is elevated but the move is modest. A name to watch, not a move yet."] },
    risk: ["ordinary", "elevated", "high", "extreme"],
    play: { long_momentum: "Holding above VWAP with volume still rising.", wait_for_pullback: "Basing after the move; volume has cooled.", short_the_fade: "Failing at the high after a volume climax.", avoid: "Too extended or too thin; halts and reversals are common in names like this." },
    playCls: { long_momentum: "up", wait_for_pullback: "up2", short_the_fade: "down", avoid: "down" },
  };
  const sessionLabel = (r, S) => (S.market_state === "open" ? "live · bars to " + (S.last_bar || "").slice(11, 16) + " ET" : `last session ${S.as_of || ""} · ${S.market_state === "pre" ? "pre-market, waiting for the open" : "market closed"}`);
  async function pollLiveScan() {
    if (STATIC_MODE || !report) return;
    try {
      const res = await api("/api/scan/live", { cache: "no-store" });
      if (res.status === 202) return;
      const j = await res.json(); liveScan = j; liveScan.received = Date.now();
      applyLiveQuotes(j); refreshQuotes(); ovLive(); wlLive();
      if (currentView === "scan" && subTab.scan === "scanner") { const sec = $(".sc-section"); if (sec) { const tmp = document.createElement("div"); tmp.innerHTML = secScan(report); sec.replaceWith(tmp.firstElementChild); wireStocks(); } }
      if (currentView === "home") { const bm = $(".bigmoney"); if (bm) { const tmp = document.createElement("div"); tmp.innerHTML = secBigMoney(report); bm.replaceWith(tmp.firstElementChild); wireStocks(); } }
    } catch (e) { /* server restarting */ }
  }
  function liveCountdown() {
    const el = $("#sc-next"); if (!el || !liveScan) return;
    const left = Math.max(0, Math.round((liveScan.next_in_s || 60) - (Date.now() - liveScan.received) / 1000));
    el.textContent = `next scan in ${left}s`;
  }
  function secScan(r) {
    const live = !STATIC_MODE && liveScan && liveScan.rows;
    const S = live ? liveScan : r.scan; if (!S) return `<section class="sc-section"><h2>Volume scanner</h2><div class="muted">No scan this build.</div></section>`;
    const tfs = ["15m", "30m", "1h", "2h"].filter((k) => (S.rows[0] && S.rows[0].timeframes && S.rows[0].timeframes[k]) || (S.settings && (S.settings.timeframes || []).includes(k)));
    let rows = S.rows.filter((x) => x.qualifies !== false);
    if (scanTf !== "lead") rows.sort((a, b) => ((b.timeframes[scanTf] || {}).score || 0) - ((a.timeframes[scanTf] || {}).score || 0));
    const lead = (x) => x.lead || x.lead_timeframe;
    const tfCell = (x, k) => { const v = x.timeframes[k]; if (!v) return `<td class="tf"><span class="muted">n/a</span></td>`;
      const sc = v.score || 0, dir = v.direction || x.direction; return `<td class="tf ${lead(x) === k ? "lead" : ""}"><div class="tf-score ${dir === "up" ? "up" : dir === "down" ? "down" : ""}">${sc.toFixed(0)}</div><div class="tf-bar"><i class="${dir}" style="width:${sc}%"></i></div><div class="tf-meta">${v.vol_ratio_3bar}× <span class="muted">vol</span> · ${v.building_bars}<span class="muted">↑</span> · <span class="${cls(v.chg_3bar_pct)}">${fpct(v.chg_3bar_pct, 1)}</span>${v.breakout ? ' <span class="up">▲brk</span>' : v.breakdown ? ' <span class="down">▼brk</span>' : ""}</div></td>`; };
    const body = rows.slice(0, 30).map((x) => { const a = x.ai || {}, ses = x.session || {}, rd = a.read ? SC.read[a.read.choice] : null, t = x.ticker;
      const vw = x.above_vwap != null ? x.above_vwap : ses.above_vwap, rp = isNum(x.range_pos) ? x.range_pos : ses.range_pos, rv = isNum(x.rvol_tod) ? x.rvol_tod : ses.rvol_time_of_day;
      return `<tr class="clickable sc-row ${x.qualifies === false ? "dim" : ""}" data-ticker-page="${esc(t)}" title="Open ${esc(t)}: chart, verdict, smart money">
        <td class="sym">${tlogo(t)}<b>${esc(t)}</b> ${capTag(t)}<div class="meta2">${esc(x.name || "")}</div></td>
        <td class="num">${priceHtml(t, x)}</td>
        <td class="num rv"><b class="${isNum(rv) && rv >= 2 ? "up" : ""}">${isNum(rv) ? rv.toFixed(1) + "×" : "n/a"}</b><div class="meta2">${fvol(ses.session_volume)} today</div></td>
        ${tfs.map((k) => tfCell(x, k)).join("")}
        <td class="ses"><span class="${vw ? "up" : "down"}">${vw == null ? "n/a" : vw ? "above VWAP" : "below VWAP"}</span><div class="meta2">${isNum(rp) ? (rp * 100).toFixed(0) + "% of range" : ""}${isNum(ses.chg_from_open_pct) ? ` · open <span class="${cls(ses.chg_from_open_pct)}">${fpct(ses.chg_from_open_pct, 1)}</span>` : ""}</div></td>
        <td class="num total"><b class="${x.direction === "up" ? "up" : x.direction === "down" ? "down" : ""}">${(x.score || 0).toFixed(0)}</b><div class="meta2">${lead(x)} · ${x.direction}</div></td>
        <td class="read">${rd ? `<span class="pill ${rd[1]}">${rd[0]}</span><div class="meta2">${SC.cont[Math.round(a.continuation.score)]} odds · ${esc(SC.play[a.play.choice] || pretty(a.play.choice))}</div>` : '<span class="muted">numbers only</span>'}</td></tr>`; }).join("") || `<tr><td colspan="${6 + tfs.length}" class="muted">Nothing passed the filters this session.</td></tr>`;
    const tabs = [["lead", "Best timeframe"], ...tfs.map((k) => [k, k])].map(([k, l]) => `<button class="tab ${scanTf === k ? "active" : ""}" data-scan-tf="${k}">${l}</button>`).join("");
    const stamp = live ? `<span class="live-dot"></span> live · scanned ${new Date(S.as_of * 1000).toTimeString().slice(0, 8)} · <span id="sc-next">next scan in ${S.next_in_s}s</span>` : `${STATIC_MODE ? "hourly build · the minute-by-minute scan runs on the app server" : "warming up the live scan…"} · ${sessionLabel(r, S)}`;
    return `<section class="sc-section"><div class="sc-head"><h2>Volume scanner <span class="muted">${S.scanned} names checked · ${rows.length} trading far above normal${rows.length !== S.qualified ? ` (${S.qualified} qualified, ${Math.min(rows.length, 30)} shown)` : ""}</span></h2><div class="sc-stamp">${stamp}</div></div>
      <div class="sc-bar"><div class="tabs">${tabs}</div><div class="chips"><span class="chip">15m · 30m · 1h · 2h</span><span class="chip">activity ≥ ${(S.settings || {}).min_rvol || 1.5}× normal for the time of day</span><span class="chip">price ≥ $${(S.settings || {}).min_price || 2}</span><span class="chip">click a name for chart, verdict and smart money</span></div></div>
      <div class="tbl-wrap"><table class="tbl sc-tbl"><thead><tr><th>Stock</th><th>Price</th><th>Activity vs normal</th>${tfs.map((k) => `<th>${k} chart</th>`).join("")}<th>Today</th><th>Score</th><th>Model read</th></tr></thead><tbody>${body}</tbody></table></div>
    </section>`;
  }
  function secLowFloat(r) {
    const F = r.low_float; if (!F) return `<section><h2>Low float</h2><div class="muted">No low-float data this build.</div></section>`;
    const M = (x) => (isNum(x) ? (x / 1e6).toFixed(1) + "M" : "n/a");
    const body = (F.rows || []).map((x) => { const a = x.ai || {}, st = a.state ? LF.state[a.state.choice] : null, it = x.intraday, risk = a.risk ? Math.round(a.risk.score) : null;
      return `<tr>
        <td class="sym">${tlogo(x.ticker)}<b>${esc(x.ticker)}</b>${x.micro ? ' <span class="tag bad">micro</span>' : ""}<div class="meta2">${esc(x.name || "")}${x.sector ? " · " + esc(x.sector) : ""}</div></td>
        <td class="num">${priceHtml(x.ticker, x)}</td>
        <td class="num">${fvol(x.volume)}<div class="meta2">${isNum(x.rel_volume) ? x.rel_volume.toFixed(1) + "× normal" : ""}</div></td>
        <td class="num"><b>${M(x.float)}</b><div class="meta2">of ${M(x.shares_outstanding)} out</div></td>
        <td class="num"><b class="${isNum(x.float_turnover) && x.float_turnover >= 1 ? "warn" : ""}">${isNum(x.float_turnover) ? x.float_turnover.toFixed(1) + "×" : "n/a"}</b><div class="meta2">float traded today</div></td>
        <td class="num">${isNum(x.short_pct_float) ? fpct(x.short_pct_float * 100, 1, false) : "n/a"}<div class="meta2">${isNum(x.days_to_cover) ? x.days_to_cover.toFixed(1) + "d to cover" : ""}</div></td>
        <td class="num">${isNum(x.insiders_pct) ? (x.insiders_pct * 100).toFixed(0) + "%" : "n/a"} / ${isNum(x.institutions_pct) ? (x.institutions_pct * 100).toFixed(0) + "%" : "n/a"}<div class="meta2">${fcap(x.market_cap)}</div></td>
        <td class="num">${isNum(x.range_pos) ? (x.range_pos * 100).toFixed(0) + "%" : "n/a"}<div class="meta2">${isNum(x.pct_from_hi52) ? fpct(x.pct_from_hi52, 0) + " vs 52w high" : ""}</div></td>
        <td>${it ? `<span class="${it.direction === "up" ? "up" : it.direction === "down" ? "down" : ""}">${it.score.toFixed(0)}/100</span><div class="meta2">${it.lead} ${it.direction}${isNum(it.rvol_tod) ? " · " + it.rvol_tod.toFixed(1) + "× RVOL" : ""}${it.above_vwap == null ? "" : it.above_vwap ? " · above VWAP" : " · below VWAP"}</div>` : '<span class="muted">no bars</span>'}</td>
        <td>${st ? `<span class="pill ${st[1]}">${st[0]}</span>${risk != null ? ` <span class="tag ${risk >= 2 ? "bad" : risk >= 1 ? "warn" : ""}">${LF.risk[risk]} risk</span>` : ""}<div class="meta2">${esc(st[2])} <b>${pretty(a.play.choice)}</b>: ${LF.play[a.play.choice]} ${convTag(a.state.confidence)}</div>` : '<span class="muted">numbers only</span>'}</td></tr>`; }).join("") || `<tr><td colspan="10" class="muted">No low-float names passed the screen (${esc(F.status)}).</td></tr>`;
    return `<section class="lf-section"><h2>Thin stocks (low float) <span class="muted">fewer than ${M(F.settings.max_float)} shares available to trade · price $${F.settings.price[0]} to ${F.settings.price[1]} · volume ≥ ${fvol(F.settings.min_volume)} · ${F.candidates} candidates from Yahoo's screens, ${F.checked} checked · ${(F.as_of || "").slice(0, 16).replace("T", " ")} ET</span></h2>
      ${explain("Float is the number of shares actually available to trade. A small float plus heavy volume means the whole supply can change hands several times in a day, which is what makes these names move 30 to 300% and halt. Turnover = today's volume divided by the float. Short % of float and days to cover show how much fuel a squeeze has. Owners = insiders / institutions. The model labels each name (squeeze, momentum run, fading, selling, quiet), rates the risk of a violent reversal or halt, and suggests the sensible play, which is often to avoid.")}
      <div class="tbl-wrap"><table class="tbl lf-tbl"><thead><tr><th>Stock</th><th>Price</th><th>Volume</th><th>Float</th><th>Turnover</th><th>${term("shortfloat", "Short % float")}</th><th>Owners</th><th>Day range</th><th>Intraday volume</th><th>Model read</th></tr></thead><tbody>${body}</tbody></table></div>
    </section>`;
  }


  // ---------------------------------------------------------------- left menu
  // The rail must fit on one line for a reader (9 items) and the admin (12 items) at any width:
  // try full labels, then compact labels, then icons with the active label only, then allow a sideways scroll.
  // Priority menu: full labels -> compact labels -> the items that do not fit move into a "More" tray
  // (the active item always stays on the rail) -> icons only as the last resort. Phones scroll sideways instead.
  const MORE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg>';
  function navTray() {
    let t = $("#nav-tray");
    if (!t) { t = document.createElement("div"); t.id = "nav-tray"; t.className = "nav-tray"; t.hidden = true; t.setAttribute("role", "menu"); const h = $("#side"); if (h) h.appendChild(t); }
    return t;
  }
  function closeTray() { const t = $("#nav-tray"), m = $("#nav [data-more]"); if (t) t.hidden = true; if (m) { m.setAttribute("aria-expanded", "false"); m.classList.remove("open"); } }
  function toggleTray() {
    const t = navTray(), m = $("#nav [data-more]"), h = $("#side"); if (!m || !h) return;
    if (!t.hidden) { closeTray(); return; }
    const hr = h.getBoundingClientRect(), mr = m.getBoundingClientRect();
    t.style.right = Math.max(8, Math.round(hr.right - mr.right)) + "px";
    t.hidden = false; m.setAttribute("aria-expanded", "true"); m.classList.add("open");
    const first = t.querySelector(".side-item"); if (first) first.focus({ preventScroll: true });
  }
  addEventListener("click", (e) => { const t = $("#nav-tray"); if (!t || t.hidden) return; if (e.target.closest("#nav-tray") || e.target.closest("[data-more]")) return; closeTray(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") closeTray(); });
  function fitNav() {
    const nav = $("#nav"); if (!nav) return;
    const tray = navTray(); const more = nav.querySelector("[data-more]");
    tray.querySelectorAll(".side-item").forEach((b) => nav.insertBefore(b, more));   // reset: everything back on the rail
    tray.hidden = true; nav.classList.remove("dense", "tight", "icons", "has-more");
    if (more) { more.hidden = true; more.classList.remove("open"); more.setAttribute("aria-expanded", "false"); }
    const fits = () => nav.scrollWidth <= nav.clientWidth + 1;
    if (fits()) return;
    nav.classList.add("dense"); if (fits()) return;
    if (matchMedia("(max-width: 700px)").matches) return;                            // phones: a fixed tab bar, nothing to fit
    nav.classList.add("tight"); if (fits()) return;                                  // eight places on a small laptop: closer together, no arrows
    if (!more) { nav.classList.add("icons"); return; }
    more.hidden = false; nav.classList.add("has-more");
    const spare = [...nav.querySelectorAll(".side-item:not([data-more]):not(.active)")];
    while (!fits() && spare.length) tray.insertBefore(spare.pop(), tray.firstChild);  // popped from the end, so the tray keeps the menu order
    if (!fits()) nav.classList.add("icons");
    more.title = tray.children.length + " more";
  }
  let fitTimer = null;
  addEventListener("resize", () => { clearTimeout(fitTimer); fitTimer = setTimeout(fitNav, 120); });
  // The menu: four places at the top (five for the admin), the rest one tap away in a labelled panel.
  const NAV_ICON = {
    markets: '<svg viewBox="0 0 24 24"><path d="M4 19h16"/><path d="M5 15l4-4 3 3 6-7"/><path d="M15 7h3v3"/></svg>',
    research: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/><path d="M8 11.5 10 9.5l1.5 1.5L13 9"/></svg>',
    chev: '<svg class="nv-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>',
  };
  const NAV_SHORT = { home: "Home", watch: "Watch", dayzone: "Day Zone", crypto: "Crypto" };   // one-word names for the phone tab bar
  const MENU = [
    { k: "home" },
    { k: "dayzone", zone: true },          // shown to whoever dzOpen() allows
    { link: "/order-blocks", label: "Order Blocks", short: "Blocks", icon: '<svg viewBox="0 0 24 24"><rect x="3" y="12" width="4" height="8" rx="1"/><rect x="10" y="6" width="4" height="14" rx="1"/><rect x="17" y="3" width="4" height="17" rx="1"/></svg>' },
    { g: "live", label: "Live", icon: '<svg viewBox="0 0 24 24"><path d="M3 12h4l2.5-6 4 12 2.5-6H21"/></svg>', items: [["live", "The session as it happens: 15-minute reads, SPY and QQQ, runners"], ["liveview", "Briefings, big money, the President's posts, the crowd, the bets"]] },
    { k: "crypto" },
    { k: "watch" },
    { g: "markets", label: "Markets", icon: NAV_ICON.markets, items: [["macro", "The bigger picture: trend, rates, rotation"], ["theme", "Ten US themes, split into sectors"], ["stock", "Every analysed name in one table"], ["scan", "Unusual volume and low-float movers"], ["gex", "Option positions by strike, beside the price"], ["earnings", "Who reports this week, and how it landed"]] },
    { g: "research", label: "Research", icon: NAV_ICON.research, items: [["map", "Type a company, see how it connects"], ["smart", "Insiders, big holders, Congress, options"], ["bigbets", "Hedge funds' calls and puts, from their SEC filings"], ["xray", "Is that trader any good? An honest report card"]] },
    { g: "admin", label: "Admin", admin: true, icon: ICONS.admin, items: [["charts", "TradingView and OneView signals (owner only)"], ["desk", "Three scores per name and the big-cap scan"], ["check", "Every 15-minute read, scored"], ["record", "Every call scored against the market"], ["admin", "Users, sessions and traffic"]] },
  ];
  let navOpen = null;
  function navPop() {
    let p = $("#nav-pop");
    if (!p) { p = document.createElement("div"); p.id = "nav-pop"; p.className = "nav-pop"; p.hidden = true; p.setAttribute("role", "menu"); document.body.appendChild(p); }   // on the body: the blurred header would trap a fixed panel
    return p;
  }
  function closeNavPop() { const p = $("#nav-pop"); if (p) p.hidden = true; document.querySelectorAll("#nav [data-grp]").forEach((b) => { b.setAttribute("aria-expanded", "false"); b.classList.remove("open"); }); navOpen = null; }
  function openNavPop(g, btn) {
    const m = MENU.find((x) => x.g === g); if (!m) return;
    if (navOpen === g) { closeNavPop(); return; }
    closeNavPop();
    const p = navPop(); const label = (k) => (VIEWS.find((v) => v[0] === k) || [k, k, ""]);
    const NP_SAY = { live: "The session as it happens, from the first bell to the close.", markets: "The whole market: the big picture, themes, every name and what is moving.", research: "Dig into one company, one fund or one trader.", admin: "The desk's own tools and the site's traffic." };
    p.innerHTML = `<div class="np-core"><div class="np-h"><span class="np-ic np-gic">${m.icon}</span><span><b>${esc(m.label)}</b><i>${esc(NP_SAY[m.g] || "")}</i></span></div>
      <div class="np-list">${m.items.map(([k, d], i) => { const [, l, n] = label(k);
      return `<button type="button" class="np-it ${currentView === k ? "on" : ""}" data-view="${k}" role="menuitem" style="--i:${i}"><span class="np-ic">${ICONS[k] || ""}</span><span class="np-tx"><b>${esc(l)}</b><i>${esc(d)}</i></span>${currentView === k ? `<em class="np-here">You are here</em>` : n ? `<kbd>${n}</kbd>` : ""}</button>`; }).join("")}</div>
      <div class="np-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div></div>`;
    p.dataset.grp = m.g;
    const br = btn.getBoundingClientRect();
    p.style.left = Math.max(8, Math.min(innerWidth - 408, br.left - 10)) + "px"; p.style.top = (br.bottom + 8) + "px";
    p.hidden = false; btn.setAttribute("aria-expanded", "true"); btn.classList.add("open"); navOpen = g;
    p.querySelectorAll(".np-it").forEach((it) => { it.onclick = () => { closeNavPop(); switchView(it.getAttribute("data-view")); }; });
    const first = p.querySelector(".np-it.on") || p.querySelector(".np-it"); if (first) first.focus({ preventScroll: true });
  }
  addEventListener("click", (e) => { if (!navOpen) return; if (e.target.closest("#nav-pop") || e.target.closest("[data-grp]")) return; closeNavPop(); });
  addEventListener("keydown", (e) => { if (!navOpen) return; if (e.key === "Escape") { closeNavPop(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return; const its = [...document.querySelectorAll("#nav-pop .np-it")]; if (!its.length) return; e.preventDefault();
    const i = its.indexOf(document.activeElement); its[(i + (e.key === "ArrowDown" ? 1 : -1) + its.length) % its.length].focus({ preventScroll: true }); });
  addEventListener("resize", () => { if (navOpen) closeNavPop(); });
  addEventListener("scroll", () => { if (navOpen && !matchMedia("(max-width: 700px)").matches) closeNavPop(); }, true);
  function renderNav() {
    const label = (k) => VIEWS.find((v) => v[0] === k);
    const isAdmin = user && user.role === "admin";
    navTray().innerHTML = "";
    closeNavPop();
    $("#nav").innerHTML = MENU.filter((m) => (m.zone ? dzOpen() : !(m.admin || m.ownerAccess) || isAdmin)).map((m) => {
      if (m.link) return '<a class="side-item v-orderblocks" href="' + esc((API || "") + m.link + (API && authToken ? "#st=" + authToken : "")) + '" title="' + esc(m.label) + '" aria-label="' + esc(m.label) + '"><span class="nav-ico">' + m.icon + '</span><span class="side-label">' + esc(m.label) + '</span><span class="side-short" aria-hidden="true">' + esc(m.short || m.label) + '</span></a>';
      if (m.dayZone) return '<button type="button" class="side-item v-dayzone" data-day-zone title="Day Trader Zone" aria-label="Day Trader Zone"><span class="nav-ico">' + ICONS.charts + '</span><span class="side-label">Day Trader Zone</span><span class="side-short" aria-hidden="true">Day Zone</span></button>';
      if (m.k) { const [k, l] = label(m.k); const on = currentView === k;
        return `<button class="side-item v-${k} ${on ? "active" : ""}" data-view="${k}" title="${l}" aria-label="${l}" aria-current="${on ? "page" : "false"}"><span class="nav-ico">${ICONS[k]}</span><span class="side-label">${l}${k === "watch" && lists ? ` <span class="cnt">${activeList().length}</span>` : ""}</span><span class="side-short" aria-hidden="true">${NAV_SHORT[k] || l}</span></button>`; }
      const on = m.items.some(([k]) => k === currentView); const cur = on ? label(currentView)[1] : "";
      const liveDot = m.g === "live" && typeof inLiveWindow === "function" && inLiveWindow() ? '<i class="nv-live" aria-label="live"></i>' : "";
      return `<button class="side-item nv-grp ${on ? "active" : ""} ${liveDot ? "is-live" : ""}" data-grp="${m.g}" aria-haspopup="menu" aria-expanded="false" title="${esc(m.label)}${cur ? ": " + esc(cur) : ""}" aria-label="${esc(m.label)}${cur ? ", now on " + esc(cur) : ""}"><span class="nav-ico">${m.icon}</span>${liveDot}<span class="side-label">${esc(m.label)}${cur ? `<em class="nv-cur">${esc(cur)}</em>` : ""}</span><span class="side-short" aria-hidden="true">${esc(m.label)}</span>${NAV_ICON.chev}</button>`;
    }).join("");
    const gb = $("#guide-btn"); if (gb) { gb.onclick = () => switchView("guide"); gb.classList.toggle("on", currentView === "guide"); }
    fitNav();
    const sw = $("#side-watch"); if (sw) sw.innerHTML = sideWatch();
    const foot = $("#side-foot");
    if (foot) foot.innerHTML = user ? `<div class="side-user"><span class="st-dot up"></span><b>${esc(user.name || user.email.split("@")[0])}</b>${user.role === "admin" ? ' <span class="tag acc">admin</span>' : ""}</div><div class="side-mail" title="${esc(user.email)}">${esc(user.email)}</div><div class="side-links">watchlist saved to your account · <button class="lnk" data-signout>Sign out</button></div>`
      : `<div class="side-links">Watchlist kept in this browser · <button class="lnk" data-signin>${STATIC_MODE ? "Sign in / sign up on the app" : "Sign in or sign up"}</button></div>`;
    if (foot) foot.insertAdjacentHTML("beforeend", `<a class="lnk invite" href="https://wa.me/?text=${encodeURIComponent(inviteText())}" target="_blank" rel="noopener">Invite friends on WhatsApp</a>`);
    const si = foot && foot.querySelector("[data-signin]"); if (si) si.addEventListener("click", () => { gateOpen = true; renderGate(); });
    const so = foot && foot.querySelector("[data-signout]"); if (so) so.addEventListener("click", signOut);
    wireNav();
  }
  function inviteText() {
    const link = APP_URL || ((document.querySelector('meta[property="og:url"]') || {}).content || location.origin + "/").replace(/\/$/, "") + "/";
    return ["OneView - a clearer market desk for day trades, swing setups and long-term decisions", "", "Desk: " + link, "Group: " + WA_GROUP, "",
      "Create your free account with your email and a password. Then you get:",
      "- A plain read on every stock you follow (strong setup, under a ceiling, conflicted, weak) with the reasons",
      "- Day trade, swing and long-term reads side by side on your watchlist",
      "- A volume scanner that runs every minute on 15m and 30m bars",
      "- Low-float movers with float, turnover and short interest",
      "- Who is buying: insiders, institutions, Congress and options flow",
      "- What today's numbers mean, in plain words: VIX, yields, breadth, the curve",
      "- Markets around the world and the themes that are moving",
      "- Crypto, live 24/7: a live order book and money flow for the top five coins",
      "", "Information only, not financial advice. You trade at your own risk."].join("\n");
  }
  function wireNav() {                       // the menu re-renders on its own, so it binds its own handlers (assignment, never duplicates)
    const root = $("#side"); if (!root) return;
    root.querySelectorAll("#nav .side-item[data-view]").forEach((b) => { b.onclick = () => { closeTray(); closeNavPop(); switchView(b.getAttribute("data-view")); }; });
    root.querySelectorAll("#nav [data-grp]").forEach((b) => { b.onclick = (e) => { e.stopPropagation(); openNavPop(b.getAttribute("data-grp"), b); }; });
    const more = root.querySelector("[data-more]"); if (more) more.onclick = (e) => { e.stopPropagation(); toggleTray(); };
    root.querySelectorAll("[data-sub]").forEach((b) => { b.onclick = () => { const [v, k] = b.getAttribute("data-sub").split(":"); subTab[v] = k; renderAll(); }; });
    root.querySelectorAll("[data-ticker-page]").forEach((b) => { b.onclick = (e) => { e.stopPropagation(); openTicker(b.getAttribute("data-ticker-page")); }; });
    root.querySelectorAll("[data-remove]").forEach((b) => { b.onclick = (e) => { e.stopPropagation(); removeTicker(b.getAttribute("data-remove")); }; });
  }
  function sideWatch() {
    if (!lists || !report) return "";
    const rows = activeList().map((t) => { const s = stockFor(t); const q = s || (report.lite || {})[t] || {}; const px = q.last_price, ch = q.chg_pct; const st = s && s.ai && s.ai.stance ? s.ai.stance.choice : null;
      return `<div class="side-tick ${currentView === "ticker" && tickerSel === t ? "active" : ""}"><button class="st-open" data-ticker-page="${esc(t)}" title="Open ${esc(t)}'s page"><span class="st-dot ${st ? ST.cls[st] : "none"}"></span><b>${esc(t)}</b><span class="st-px">${isNum(px) ? fnum(px) : "n/a"}</span><span class="delta ${cls(ch)}">${isNum(ch) ? fpct(ch, 1) : ""}</span></button><button class="st-x" data-remove="${esc(t)}" title="Remove ${esc(t)}">×</button></div>`; }).join("");
    return rows ? rows + `<div class="side-count">${activeList().length} ${activeList().length === 1 ? "name" : "names"} · analysed every hour</div>` : `<div class="side-empty">No names yet. Add your first ticker above and its card appears on the home page.</div>`;
  }
  function marketStateNow() {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false, weekday: "short", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date());
    const get = (k) => (p.find((x) => x.type === k) || {}).value; const wd = get("weekday"), m = parseInt(get("hour"), 10) * 60 + parseInt(get("minute"), 10);
    if (["Sat", "Sun"].includes(wd)) return "closed";
    return m >= 570 && m < 960 ? "open" : m >= 240 && m < 570 ? "pre" : m >= 960 && m < 1200 ? "post" : "closed";
  }
  function ovToast(title, text) {                                  // a small confirmation in the corner; goes away by itself
    let t = $("#ov-toast"); if (!t) { t = document.createElement("div"); t.id = "ov-toast"; t.className = "ov-toast"; t.setAttribute("role", "status"); t.setAttribute("aria-live", "polite"); document.body.appendChild(t); }
    t.innerHTML = `<b>${esc(title)}</b><span>${esc(text || "")}</span><button type="button" aria-label="Dismiss">×</button>`; t.querySelector("button").onclick = () => t.classList.remove("on");
    requestAnimationFrame(() => t.classList.add("on")); clearTimeout(ovToast._t); ovToast._t = setTimeout(() => t.classList.remove("on"), 9000);
  }
  document.addEventListener("click", async (e) => {                // admin: email a member a one-time password link
    const b = e.target.closest("[data-adm-pw]"); if (!b || b.disabled) return; const email = b.getAttribute("data-adm-pw"); const label = b.textContent;
    b.disabled = true; b.textContent = "Sending…";
    try { const res = await api("/api/admin/password-link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) }); const j = await res.json().catch(() => ({}));
      if (!res.ok) { b.textContent = typeof j.detail === "string" ? j.detail : "Could not send"; }
      else if (j.sent) { b.textContent = "Link emailed"; ovToast("Link emailed", "A one-time password link went to " + email + ". It works for " + (j.minutes || 30) + " minutes."); }
      else if (j.dev_link) { b.outerHTML = `<a class="btn sm" href="${esc(j.dev_link)}" target="_blank" rel="noopener">Open the link</a>`; return; }
      else b.textContent = "Email is not set up";
    } catch (err) { b.textContent = "Server not reachable"; }
    setTimeout(() => { if (b.isConnected) { b.disabled = false; b.textContent = label; } }, 6000);
  });
  function flash(text, sub) {
    let f = $("#flash"); if (!f) { f = document.createElement("div"); f.id = "flash"; document.body.appendChild(f); }
    f.innerHTML = `<div class="flash-in"><div class="flash-word">${text}</div><div class="flash-sub">${sub || ""}</div></div>`; f.classList.add("on");
    clearTimeout(flash._t); flash._t = setTimeout(() => f.classList.remove("on"), 9000);
  }
  function marketWatch() {
    const st = marketStateNow();
    if (lastMarketState && lastMarketState !== "open" && st === "open") flash("MARKET OPEN", "9:30 ET · regular session under way");
    if (lastMarketState === "open" && st === "post") flash("MARKET CLOSED", "4:00 ET · after-hours session");
    lastMarketState = st;
    const ms = $("#market-state"); if (ms && report && report.market_state !== st) { ms.textContent = { pre: "pre-market", open: "market open", post: "after hours", closed: "closed" }[st]; ms.className = "badge " + st; }
  }
  function scheduleHourly() {
    const now = new Date(); nextRefreshAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1, 0, 5).getTime();
  }
  async function hourlyTick() {
    const el = $("#refresh-count"); if (!nextRefreshAt) scheduleHourly();
    const left = Math.max(0, nextRefreshAt - Date.now());
    if (el) { const ms = marketStateNow(); el.textContent = currentView === "crypto" ? "Crypto trades 24/7 and streams live" : ms === "open" || ms === "pre" ? "Updates every 10 min while the market is open" : "Updates every 4 h while the market is closed"; el.classList.remove("soon"); }
    if (left > 0) return;
    scheduleHourly();
    if (!STATIC_MODE) { poll(); return; }
    if (STATIC_MODE) { try { const res = await fetch("./report.json", { cache: "no-store" }); if (res.ok) { const fresh = await res.json(); if (fresh.build_id !== report.build_id) { pendingReport = fresh; applyPending(); } } } catch (e) {} }
    else { try { await api("/api/refresh", { method: "POST" }); } catch (e) {} poll(); }
  }
  function initSide() {
    const shell = $("#shell"), tg = $("#side-toggle"); if (!shell || !tg) return;
    const c = false;                                   // OneView: the navigation is a top bar, never collapsed
    shell.classList.toggle("collapsed", c); tg.textContent = c ? "›" : "‹";
    tg.addEventListener("click", () => { const now = !shell.classList.contains("collapsed"); shell.classList.toggle("collapsed", now); tg.textContent = now ? "›" : "‹"; try { localStorage.setItem("mu-side", now ? "collapsed" : "open"); } catch (e) {} window.dispatchEvent(new Event("resize")); });
  }

  // ---------------------------------------------------------------- sign-in gate + onboarding
  async function loadUser() {
    if (STATIC_MODE) { user = null; try { localStorage.removeItem(USER_KEY); } catch (e) {} }
    else {
      // Only a clear "not signed in" answer signs anyone out. A restart or a bad connection is asked again, so members keep their session.
      let res = null; for (const wait of [0, 1500, 4000]) { if (wait) await new Promise((r) => setTimeout(r, wait)); try { res = await api("/api/me", { cache: "no-store" }); } catch (e) { res = null; } if (res && res.status < 500) break; if (!authToken && !user) break; }
      if (res && res.ok) user = await res.json();
      else if (res && res.status < 500) { user = null; if (authToken && res.status === 401) { authToken = null; try { localStorage.removeItem("mu-token"); } catch (e) {} } }
      else { user = null; if (authToken) authNote = "OneView is not reachable right now. Your sign-in is kept: reload the page in a minute."; }
    }
    lists = null;                                   // rebuild the watchlist from the account on every (re)load
    if (user && user.profile && !(user.profile.tickers || []).length) {   // first sign-in from this browser: keep what was built here
      const saved = loadLists(); const mine = saved && saved.lists[saved.active];
      if (mine && mine.length) { user.profile.tickers = mine.slice(); if (!STATIC_MODE) api("/api/profile/tickers", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tickers: mine }) }).catch(() => {}); }
    }
  }
  let endedCheck = 0;
  async function sessionEnded() {                                 // the server said "sign in first" while this page thinks it is signed in: check once, then show the sign-in screen
    if (Date.now() - endedCheck < 10000) return; endedCheck = Date.now();
    try { const r = await api("/api/me", { cache: "no-store" }); if (r.status !== 401 || !user) return; } catch (e) { return; }
    authEmail = user.email || ""; user = null; lists = null; authToken = null; try { localStorage.removeItem("mu-token"); } catch (e) {}
    closeAccount(); landing = false; signedOutNote = false; authMode = "signin"; authNote = "Your session ended. That happens after a password change or a sign-out on another device. Sign in again to carry on.";
    if (report) { ensureLists(report); renderAll(); } renderGate();
  }
  const discThisSession = () => { try { return sessionStorage.getItem("mu-disc-s") === "1"; } catch (e) { return false; } };
  // Signed in and agreed once (the Continue button records it) = straight to the dashboard, no second step.
  const gateNeeded = () => (STATIC_MODE ? true : (!user || resetOpen || !((user.profile && user.profile.accepted_disclaimer_at) || discThisSession())));
  function disclaimerHtml() {
    const needName = !STATIC_MODE && !(user && user.name);
    return `<div class="ov-login disc-stage"><section class="ov-formpanel disc-panel-wrap"><div class="disc-logo-wrap">${brandLogo(190)}</div><div class="ov-form ov-form-wide disc-card" id="lg-card">
      ${brandLogo(170)}<button class="gate-x" data-decline title="Close without agreeing (signs you out)" aria-label="Close">×</button>
      ${user ? `<div class="ov-eyebrow">Signed in as ${esc(user.email)} · step 2 of 2</div>` : ""}
      <h1 class="disc-h">Before you continue: this is not financial advice.</h1>
      <div class="disc-body">
        <p>OneView is an information tool. It shows market data, arithmetic over that data (levels, ranges, volume, scores) and model reads produced by typed questions. None of it is investment, legal or tax advice, and nothing here is a recommendation or solicitation to buy, sell or hold any security, option or other instrument.</p>
        <p>Markets move fast and against you. Thinly traded names halt and gap. Data from public sources can be late or wrong, and model reads are probabilities, not predictions. Past patterns do not guarantee future results. You alone decide what to trade, and you alone carry the risk of loss, which can exceed your original stake with leverage or options.</p>
        <p>Nothing on this site creates an adviser, broker or fiduciary relationship. If you need advice, consult a licensed professional who knows your situation.</p>
      </div>
      ${needName ? `<div class="ov-fields"><label for="name-input">Your name (shown in the menu)</label><input id="name-input" maxlength="60" autocomplete="name" value="${esc(user.email.split("@")[0])}"></div>` : ""}
      <label class="ck"><input type="checkbox" id="disc-ok"><span>I have read this. I understand that nothing on OneView is financial advice and that I trade at my own risk.</span></label>
      <div class="gate-actions"><button class="ov-primary" id="disc-go" disabled>I agree, continue to my desk</button><button type="button" class="lnk decline" data-decline>I do not agree · sign out</button><span id="disc-status" class="gate-status" role="status" aria-live="polite"></span></div>
    </div></section></div>`;
  }
  function leaveGate(then) {                     // one short fade (guide: 120-180 ms), nothing staged
    const g = $("#gate"); if (!g || g.hidden) { then(); return; }
    g.classList.add("leaving");
    setTimeout(() => { g.classList.remove("leaving"); then(); const m = $("#app"); if (m) m.focus({ preventScroll: true }); }, 160);
  }
  const hexSteps = (n) => { const steps = ["Sign in", "Disclaimer", "Dashboard"]; return `<div class="hexflow" aria-label="Setup steps">${steps.map((l, i) => `<div class="hex ${i < n ? "done" : i === n ? "on" : ""}"><svg viewBox="0 0 100 100"><path d="M50 4 90 27v46L50 96 10 73V27z"/></svg><span class="hex-n">${i + 1}</span><span class="hex-l">${l}</span></div>${i < 2 ? '<i class="hex-line"></i>' : ""}`).join("")}</div>`; };
  const gateBrand = () => brandLogo(170);
  const pillBtn = (label, attrs = "") => `<button class="pill-btn" ${attrs}><span>${label}</span><i aria-hidden="true">↗</i></button>`;
  function mailLine() {
    if (STATIC_MODE) return "";
    if (!mailStatus) return `<div class="mail-line muted">Checking the mail service…</div>`;
    if (mailStatus.instant_login) return "";
    return mailStatus.configured ? `<div class="mail-line ok">Links are sent by <b>${esc(mailStatus.from_name)}</b>. Check your spam folder the first time.</div>`
      : `<div class="mail-line warn">No mail service is connected yet (${esc(mailStatus.problem || "")}). The site owner adds a sender and one transport to <code>.env</code>; until then the link appears here for local use.</div>`;
  }
  const WA_GROUP = "https://chat.whatsapp.com/C4NROWURa0SI1hoegnfHOc?mode=gi_t";
  const brandLogo = (w) => `<img class="ov-logo" src="static/brand/oneview-logo.png?v=6" alt="OneView" width="${w || 190}" style="height:auto">`;
  // ---- PUBLIC LANDING PAGE: what a signed-out visitor sees first. The hero's live board rotates through four real panels
  // (the market now, what people are saying, the President's posts with their read, a company map), all from public data:
  // the report and /api/showcase. Nothing is invented (no reviews, no member counts). Sign-in sits behind "Get started".
  let resetToken = ((location.hash + "&" + location.search).match(/[#?&]rt=(pw_[A-Za-z0-9_\-]+)/) || [])[1] || "";   // after # normally; some mail apps drop that part, so the link carries it twice
  if (resetToken) { try { sessionStorage.setItem("ov-rt", resetToken); history.replaceState(null, "", location.pathname); } catch (e) {} }
  else { try { resetToken = sessionStorage.getItem("ov-rt") || ""; } catch (e) {} }        // a reload on the "choose a password" screen keeps the link
  let resetOpen = !!resetToken, resetInfo = null;                                         // an opened reset link shows its screen even when someone is signed in here
  let authEmail = ""; try { authEmail = decodeURIComponent((location.hash.match(/[#&]em=([^&]+)/) || [])[1] || ""); } catch (e) {}   // the address typed or confirmed last, carried between the screens
  if (authEmail) { try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {} }
  const dropReset = () => { resetToken = ""; resetOpen = false; resetInfo = null; try { sessionStorage.removeItem("ov-rt"); } catch (e) {} };
  let landing = !/[?&](signin|reset|forgot)=1/.test(location.search) && !/signin/.test(location.hash) && !resetToken;
  let lpShow = null, lpTab = 0, lpTimer = null, lpPaused = false, lpObs = null;
  const LP_TABS = [["now", "Market now"], ["crowd", "What people say"], ["posts", "President's posts"], ["map", "Company map"]];
  const LP_ROTATE_MS = 6500;
  const LP_DIR = { bullish_for_stocks: ["Good for stocks", "up"], bearish_for_stocks: ["Bad for stocks", "down"], mixed_or_unclear: ["Mixed for stocks", "flat"] };
  const LP_THEME = { tariffs_trade: "tariffs and trade", fed_rates: "the Fed and rates", taxes_spending: "taxes and spending", geopolitics: "geopolitics", energy_oil: "energy and oil",
    specific_company_or_sector: "one company or sector", crypto: "crypto", immigration_labor: "immigration and jobs", not_market: "not the market" };
  const LP_WHO = { broad_market: "the whole market", large_cap_tech: "big tech", chips_semis: "chip makers", industrials_manufacturing: "industrials", autos: "car makers", energy: "energy",
    banks_financials: "banks", defense: "defense", healthcare_pharma: "healthcare", crypto_linked: "crypto stocks", retail_consumer: "retail", no_clear_group: "no clear group" };
  const lpAgo = (iso) => { const m = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; };
  function lpPanelNow() {
    if (!report) return `<div class="lb-empty">Loading the market…</div>`;
    const spy = idxOf(report, "SPY"); const q = spy ? qp("SPY", spy) : {}; const ch = q.chg; const m = ovMood(report);
    const vx = macroOf(report, "^VIX"); const vl = vx ? qp("^VIX", vx).last : null; const sw = isNum(vl) ? (vl < 20 ? ["Calm", "up"] : vl < 28 ? ["Mixed", "warn"] : ["Jumpy", "down"]) : ["n/a", "flat"];
    const dir = !isNum(ch) ? ["n/a", "flat"] : Math.abs(ch) < 0.15 ? ["Flat", "flat"] : ch > 0 ? ["Up", "up"] : ["Down", "down"];
    const closes = ((spy && spy.ohlc) || []).slice(-30).map((c) => c.c);
    return `<div class="lb-now">
      <div class="lb-q ${dir[1]}"><span>Is the market up?</span><b>${dir[0]}</b><em class="num">S&amp;P 500 ${fpct(ch, 1)}</em></div>
      <div class="lb-q" style="--t:${m ? m.col : tok("zinc-300")}"><span>How does it feel?</span><b>${m ? m.word : "n/a"}</b><em class="num">${m ? "mood " + m.score + " / 100" : ""}</em></div>
      <div class="lb-q ${sw[1]}"><span>Calm or jumpy?</span><b>${sw[0]}</b><em class="num">${isNum(vl) ? "VIX " + fnum(vl, 1) : ""}</em></div></div>
      <div class="lb-spark">${areaSpark(closes, cls(closes.length > 1 ? closes[closes.length - 1] - closes[0] : 0), "lbspy")}<span>S&amp;P 500 · last 30 days</span></div>`;
  }
  function lpPanelCrowd() {
    const c = (lpShow && lpShow.crowd) || []; if (!c.length) return `<div class="lb-empty">${lpShow ? "The crowd is quiet right now." : "Reading the crowd…"}</div>`;
    const mx = Math.max(...c.map((x) => x.mentions || 0), 1);
    const st = lpShow.st_spy && isNum(lpShow.st_spy.score) ? `<div class="lb-st"><span>StockTwits mood on the S&amp;P 500</span><b class="num">${Math.round(lpShow.st_spy.score)}</b><i>${esc(lpShow.st_spy.label || "")} · 50 is normal</i></div>` : "";
    return `${st}<ul class="lb-crowd">${c.map((x) => { const d = x.mentions_24h_ago ? (x.mentions / x.mentions_24h_ago - 1) * 100 : null; const s = (x.wsb_sentiment || "").toLowerCase();
      return `<li><b class="num">${esc(x.ticker)}</b><span class="lb-bar"><i style="width:${Math.max(6, (x.mentions / mx) * 100).toFixed(0)}%"></i></span><span class="num">${lpInt(x.mentions)}<small>${isNum(d) ? (d >= 0 ? " +" : " ") + Math.round(d) + "%" : ""}</small></span><em class="${s === "bullish" ? "up" : s === "bearish" ? "down" : "flat"}">${esc(x.wsb_sentiment || "n/a")}</em></li>`; }).join("")}</ul>
      <p class="lb-note">Most-talked-about stocks on Reddit's trading forums, mentions in the last 24 hours and the change from the day before.</p>`;
  }
  function lpPanelPosts() {
    const ps = (lpShow && lpShow.posts) || []; if (!ps.length) return `<div class="lb-empty">${lpShow ? "No market-moving posts in the latest batch." : "Reading the latest posts…"}</div>`;
    return `<div class="lb-posts">${ps.slice(0, 2).map((p, i) => { const d = LP_DIR[p.direction] || LP_DIR.mixed_or_unclear; const mk = p.theme && p.theme !== "not_market";
      return `<article class="lb-post${i ? " sm" : ""}"><div class="lb-post-h"><span class="lb-av">DT</span><span><b>Donald J. Trump</b><i>Truth Social · ${esc(lpAgo(p.posted))}</i></span></div>
        <p>${esc(p.text)}</p><div class="lb-chips"><span class="lb-read">OneView's read</span>${mk ? `<em class="${d[1]}">${d[0]}</em><em>About ${esc(LP_THEME[p.theme] || "the market")}</em><em>Touches ${esc(LP_WHO[p.who] || "the market")}</em>` : `<em>Not market news</em><em>Nothing to act on</em>`}</div></article>`; }).join("")}</div>`;
  }
  function lpPanelMap() {
    const mp = lpShow && lpShow.map; const nodes = ((mp && mp.nodes) || []).filter((n) => n.group !== "center");
    if (!nodes.length) return `<div class="lb-empty">${lpShow ? "The company map is warming up." : "Drawing the map…"}</div>`;
    const W = 560, H = 310, cx = W / 2, cy = H / 2 + 18, Rx = 168, Ry = 112;
    const arc = { supplier: [Math.PI * 0.72, Math.PI * 1.28], customer: [-Math.PI * 0.28, Math.PI * 0.28], partner: [Math.PI * 1.36, Math.PI * 1.64] };
    const groups = {}; nodes.forEach((n) => { const g = arc[n.group] ? n.group : "partner"; (groups[g] = groups[g] || []).push(n); });
    const pts = []; Object.entries(groups).forEach(([g, arr]) => { const [a, b] = arc[g];
      arr.slice(0, g === "partner" ? 3 : 6).forEach((n, i, all) => { const t = all.length === 1 ? (a + b) / 2 : a + (b - a) * (i / (all.length - 1));
        pts.push({ n, g, x: cx + Math.cos(t) * Rx * (g === "partner" ? 0.9 : 1), y: cy + Math.sin(t) * Ry * (g === "partner" ? 1.05 : 1) }); }); });
    const col = { supplier: tok("signal-300"), customer: tok("rise-400"), partner: tok("caution-400") };
    const lines = pts.map((p) => `<line x1="${cx}" y1="${cy}" x2="${p.x.toFixed(1)}" y2="${p.y.toFixed(1)}" stroke="${col[p.g]}" stroke-opacity=".35"/>`).join("");
    const dots = pts.map((p, i) => `<g class="lb-node" style="--i:${i}"><circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="5" fill="${col[p.g]}"/>${p.g === "partner" ? `<text x="${p.x.toFixed(1)}" y="${(p.y - 11).toFixed(1)}" text-anchor="middle">${esc(p.n.label)}</text>` : `<text x="${(p.x + (p.x < cx ? -10 : 10)).toFixed(1)}" y="${(p.y + 4).toFixed(1)}" text-anchor="${p.x < cx ? "end" : "start"}">${esc(p.n.label)}</text>`}</g>`).join("");
    return `<svg class="lb-map" viewBox="0 0 ${W} ${H}" role="img" aria-label="NVIDIA's suppliers, partners and customers">${lines}<circle cx="${cx}" cy="${cy}" r="30" class="lb-hub"/><text x="${cx}" y="${cy + 5}" text-anchor="middle" class="lb-hub-t">NVDA</text>${dots}</svg>
      <div class="lb-legend"><span><i style="background:var(--p-signal-300)"></i>Sells to NVIDIA</span><span><i style="background:var(--p-caution-400)"></i>Builds with it</span><span><i style="background:var(--p-rise-400)"></i>Buys from it</span><em>from the 10-K filing</em></div>`;
  }
  function lpBoardBody() { return [lpPanelNow, lpPanelCrowd, lpPanelPosts, lpPanelMap][lpTab](); }
  function lpBoardHtml() {
    return `<div class="lb-tabs" role="tablist">${LP_TABS.map(([k, l], i) => `<button type="button" role="tab" aria-selected="${i === lpTab}" class="${i === lpTab ? "on" : ""}" data-lp-tab="${i}"><span>${l}</span><i style="--ms:${LP_ROTATE_MS}ms"></i></button>`).join("")}</div>
      <div class="lb-body" data-k="${LP_TABS[lpTab][0]}">${lpBoardBody()}</div>`;
  }
  function lpPaintBoard() { const b = $("#lp-board-in"); if (b) b.innerHTML = lpBoardHtml(); }
  function lpRotate() { clearInterval(lpTimer); lpTimer = setInterval(() => { if (!$("#lp-board-in")) { clearInterval(lpTimer); return; } if (lpPaused || document.hidden) return; lpTab = (lpTab + 1) % LP_TABS.length; lpPaintBoard(); }, LP_ROTATE_MS); }
  async function lpLoad() {
    if (lpShow) return;
    try { const res = await api("/api/showcase", { cache: "no-store" }); if (res.ok) lpShow = await res.json(); } catch (e) { /* the board shows what it has */ }
    if (!lpShow) lpShow = { posts: [], crowd: [], map: null };
    lpPaintBoard(); const s = $("#lp-stat"); if (s && lpShow.symbols) s.innerHTML = lpStat();
  }
  const lpStat = () => `<b class="num">${lpInt((lpShow && lpShow.symbols) || Object.keys((report && report.lite) || {}).length || 0)}</b> stocks tracked · the crowd, the posts and the options map refreshed through the day`;
  const lpIc = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const LP_IC = {
    coin: '<circle cx="12" cy="12" r="9"/><path d="M9.5 7.5h4a2.2 2.2 0 0 1 0 4.5h-4zM9.5 12h4.6a2.2 2.2 0 0 1 0 4.5H9.5zM9.5 7.5v9M11 6v1.5M13 6v1.5M11 16.5V18M13 16.5V18"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    pulse: '<path d="M3 12h4l2.5-6 4 12L16 12h5"/>', gauge: '<path d="M4 15a8 8 0 1 1 16 0"/><path d="M12 15l4-5"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r=".8"/><circle cx="4" cy="12" r=".8"/><circle cx="4" cy="18" r=".8"/>',
    radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12l6-6"/>', desk: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', bank: '<path d="M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 21h18"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', xray: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h5M8 16h8"/>',
    crowd: '<circle cx="8" cy="9" r="3"/><circle cx="17" cy="10" r="2.5"/><path d="M2 20c.8-3.5 3.2-5 6-5s5.2 1.5 6 5M14 20c.4-2.4 1.8-3.6 3.5-3.6S21 17.6 21 20"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>', layers: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
    map: '<circle cx="6" cy="7" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="13" cy="17" r="2.5"/><path d="M8 8l3.5 7M16 7.5l-2 7.5M8.5 7h7"/>',
    bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>', chat: '<path d="M4 5h16v11H9l-5 4z"/>',
    check: '<path d="M4 12l5 5L20 6"/>', arrow: '<path d="M5 12h13M13 6l6 6-6 6"/>', ledger: '<path d="M5 3h11l3 3v15H5z"/><path d="M9 9h6M9 13h6M9 17h4"/>',
  };
  const LP_SERVICES = [
    ["sun", "Morning briefing", "Before the bell: what moved overnight, the levels that matter and the day's events, on the site and in the WhatsApp group.", "Daily"],
    ["pulse", "Live intraday read", "A direction read every 15 minutes, today's timeline, and where SPY and QQQ sit against VWAP and the day's range.", "Every 15 min"],
    ["gauge", "Calm or Jumpy?", "The options map for ES, NQ and SPY: VIX, gamma walls, the flip level and put/call, drawn as a road a beginner can read.", "Every 10 min"],
    ["list", "Watchlists", "Named lists with a day-trade, swing and long-term read on every name, a setup score and a 30-day sparkline.", "Yours"],
    ["radar", "Volume scanner", "Unusual relative volume on 30-minute, 1-hour and 2-hour bars, plus small-float names that are moving.", "Live"],
    ["desk", "Trading desk", "Re-entry, hold, trim or stay-out for more than 900 mid to mega caps, scored on trend, momentum and the macro backdrop.", "900+ names"],
    ["cal", "Earnings calendar", "The week's reports with consensus, then the review: beat, in line or miss, and how the stock actually took it.", "Weekly"],
    ["bank", "Big money bets", "Hedge funds' calls and puts from their SEC 13F filings: new, added, cut or closed, conviction funds apart from the giants.", "Quarterly"],
    ["eye", "Smart money", "Insider buying and selling, and the options flow that stands out from a name's normal.", "Daily"],
    ["xray", "Tipster X-ray", "A report card for any StockTwits account: hit rate against the market, a luck test, and every call as a receipt.", "Any account"],
    ["crowd", "Crowd and odds", "StockTwits mood against each name's normal, and real-money odds from Polymarket and Kalshi on the Fed and the S&amp;P 500.", "Live"],
    ["globe", "Macro desk", "Rates and the curve, the dollar, oil, gold and Bitcoin, money flows between assets, and weekly index charts with levels.", "Daily"],
    ["layers", "US themes and sectors", "Ten market themes ranked leading, improving, weakening or lagging against the S&amp;P 500 over a week, a month and a quarter.", "Daily"],
    ["map", "Company map", "Who a company sells to and buys from, read from its 10-K, drawn as a map you can click through.", "On demand"],
    ["bell", "Posts that move markets", "The latest posts from the White House with a read on which markets they touch, next to what the Reddit crowd is saying.", "Live"],
    ["coin", "Crypto, live 24/7", "The top five coins with a live order book read out in plain words, big buy and sell walls, and money flow from five exchanges.", "Live"],
    ["ledger", "A guide for beginners", "Every section explained in plain words, with what day, swing and long-term traders look at first.", "Help"],
  ];
  const LP_PILLARS = [
    ["01", "Stocks", "We read<br>the business", "Earnings against consensus, the customers and suppliers in the 10-K, insider trades and where each name sits in its trend.", ["Earnings reviews", "10-K customers", "Insider trades", "Trend and momentum"]],
    ["02", "Macro and indexes", "We read<br>the backdrop", "Volatility and its curve, rates and the yield curve, the dollar and commodities, and the odds the market puts on the Fed.", ["VIX curve", "Rates and 2s10s", "Dollar, oil, gold", "Fed odds"]],
    ["03", "Options and money", "We read<br>the money", "Dealer gamma and the levels it pins, put/call against normal, and what the big funds hold in options each quarter.", ["Gamma walls", "Put/call", "13F option books", "Unusual volume"]],
    ["04", "The crowd", "We read<br>the people", "What traders are posting, the President's market-moving posts, and the odds real money puts on the Fed and the S&amp;P 500.", ["StockTwits mood", "Reddit mentions", "President's posts", "Betting odds"]],
  ];
  const LP_STEPS = [
    ["Collect", "Prices, filings, option chains, earnings and posts, refreshed through the session.", "DATA"],
    ["Read", "Rules and typed model questions turn the data into a plain read: up, down, or wait.", "READ"],
    ["Publish", "On the site, in the morning briefing and in the WhatsApp group, with the levels and the reason.", "SHARE"],
    ["Explain", "Every read comes in plain English with its reasons, and the words a beginner needs are explained on the page.", "PLAIN"],
  ];
  const LP_SOURCES = ["SEC EDGAR", "Nasdaq", "Cboe", "Yahoo Finance", "FRED", "StockTwits", "Reddit", "Truth Social", "Polymarket", "Kalshi"];
  const LP_FAQ = [
    ["What is OneView?", "A free market research desk: stocks, options, macro and the crowd on one screen, with a plain-English read on each and a public record of how those reads turned out."],
    ["Is this financial advice?", "No. Everything on OneView is market data, arithmetic over that data and model reads from typed questions. None of it is a recommendation to buy or sell anything, and you trade at your own risk."],
    ["What is the company map?", "Type a company and see who it buys from, who it sells to and who it builds with, read from its annual 10-K filing, with its money flow and weak points next to it."],

    ["What does it cost?", "Nothing. There is no card and no trial that turns into a charge. You sign up with your email and a password, and that is it."],
    ["How fresh is the data?", "Quotes and option chains can be delayed by up to 15 minutes, filings arrive when the SEC publishes them, and the live views refresh every 10 to 15 minutes during the session."],
    ["What do you keep about me?", "Your email, the display name you choose, your watchlists and settings, and a log of sign-ins and page activity so the site can be kept running. Nothing is sold, and nothing is shared beyond the services that run the site, such as the mail sender."],
  ];
  const lpInt = (x) => (isNum(x) ? Math.round(x).toLocaleString("en-US") : "n/a");
  function lpTape() {
    if (!report) return "";
    const pick = [["SPY", "S&P 500"], ["QQQ", "Nasdaq 100"], ["DIA", "Dow"], ["IWM", "Russell 2000"], ["^VIX", "VIX"], ["^TNX", "10-year"], ["DX-Y.NYB", "Dollar"], ["CL=F", "Oil"], ["GC=F", "Gold"], ["BTC-USD", "Bitcoin"], ["NVDA", "Nvidia"], ["AAPL", "Apple"]];
    const items = pick.map(([sym, lbl]) => { try { const o = (report.indices || []).find((x) => x.symbol === sym) || (report.macro || []).find((x) => x.symbol === sym) || ((report.lite || {})[sym] ? { symbol: sym, ...(report.lite[sym]) } : null);
      if (!o) return ""; const q = qp(sym, o); if (!isNum(q.last)) return "";
      return `<span><i>${lbl}</i><b class="num">${fnum(q.last, 2)}</b><em class="num ${q.chg > 0 ? "up" : q.chg < 0 ? "down" : ""}">${fpct(q.chg, 2)}</em></span>`; } catch (e) { return ""; } }).filter(Boolean).join("");
    return items ? `<div class="lp-tape" aria-label="Markets now"><div class="lp-tape-in">${items}${items}</div></div>` : "";
  }
  function landingHtml() {
    const stat = lpStat();
    const nav = [["board", "Live board"], ["why", "Why OneView"], ["services", "Services"], ["pricing", "Pricing"], ["faq", "FAQ"]];
    const cta = (label, cls = "") => `<button type="button" class="lp-btn ${cls}" data-lp-signin><span>${label}</span><i>${lpIc(LP_IC.arrow)}</i></button>`;
    return `<div class="lp" id="lp">
      <div class="ie-bar lp-ie" role="note"><span>For information and entertainment only. Not financial advice, and nothing here is a recommendation to buy or sell.</span><button type="button" data-terms>Terms</button></div>
      <header class="lp-nav"><div class="lp-nav-in">
        <button type="button" class="lp-logo" data-lp-go="top" aria-label="OneView home">${brandLogo(132)}</button>
        <nav aria-label="Sections">${nav.map(([k, l]) => `<button type="button" data-lp-go="${k}">${l}</button>`).join("")}</nav>
        <div class="lp-nav-act"><button type="button" class="lp-link" data-lp-signin>Member login</button>${cta("Get started", "sm")}</div>
      </div></header>

      <section class="lp-hero" id="lp-top"><div class="lp-glow" aria-hidden="true"><i></i><i></i></div><div class="lp-grid-bg" aria-hidden="true"></div>
        <div class="lp-wrap lp-hero-in">
          <div class="lp-hero-l lp-rv">
            <span class="lp-eye"><i></i>Live market desk · free</span>
            <h1>The whole market,<br><em>on one screen</em>.</h1>
            <p class="lp-lede">What traders are saying, what the President just posted and what it could touch, how a company's money connects to others, and a plain-English read on every stock. Crypto too, with a live order book, 24/7. Built for people starting out.</p>
            <div class="lp-ctas">${cta("Get started free")}<button type="button" class="lp-btn ghost" data-lp-go="board"><span>See it live</span><i>${lpIc(LP_IC.pulse)}</i></button></div>
            <p class="lp-fine">Information, not advice. You trade at your own risk.</p>
            <div class="lp-proof"><span class="lp-dot"></span><span id="lp-stat">${stat}</span></div>
          </div>
          <div class="lp-hero-r lp-rv" style="--d:120ms"><div class="lp-shell"><div class="lp-core lp-score lp-board" id="lp-board">
            <div class="lp-score-h"><div><b>Live board</b><span>A look inside, from today's data</span></div><span class="lp-live"><i></i>Live</span></div>
            <div id="lp-board-in">${lpBoardHtml()}</div>
            <button type="button" class="lp-more" data-lp-signin>Open the full desk, free <i>→</i></button>
          </div></div></div>
        </div>
        ${lpTape()}
      </section>

      <section class="lp-sec lp-strip"><div class="lp-wrap lp-feats">
        ${[["crowd", "The crowd, measured", "Reddit and StockTwits, read every hour."], ["gauge", "Risk first", "Levels and what would prove a read wrong."], ["pulse", "Through the session", "Live views refresh every 10 to 15 minutes."], ["list", "Built around you", "Your lists, your names, your horizon."]]
          .map(([ic, h, p], i) => `<div class="lp-feat lp-rv" style="--d:${i * 70}ms"><span class="lp-ic">${lpIc(LP_IC[ic])}</span><div><b>${h}</b><span>${p}</span></div></div>`).join("")}
      </div></section>

      <section class="lp-sec lp-sources"><div class="lp-wrap"><span class="lp-k lp-rv">Built on public data from</span>
        <div class="lp-src lp-rv">${LP_SOURCES.map((s) => `<span>${s}</span>`).join("")}</div><p class="lp-noaff lp-rv">OneView is independent and is not affiliated with, endorsed by or sponsored by any of these sources. Names belong to their owners.</p></div></section>

      <section class="lp-sec paper" id="lp-why"><div class="lp-wrap">
        <div class="lp-head lp-rv"><span class="lp-k">Why OneView</span><h2>What goes into every read</h2><p>Headlines tell you what happened. A read needs the business, the backdrop, the money and the crowd, so OneView pulls all four onto one screen.</p></div>
        <div class="lp-pillars">${LP_PILLARS.map(([n, k, h, p, tags], i) => `<article class="lp-pillar lp-rv" style="--d:${i * 80}ms"><div class="lp-pn"><span>${n}</span>${k}</div><h3>${h}</h3><p>${p}</p><ul>${tags.map((x) => `<li>${lpIc(LP_IC.check)}${x}</li>`).join("")}</ul></article>`).join("")}</div>
      </div></section>

      <section class="lp-sec" id="lp-services"><div class="lp-wrap">
        <div class="lp-head lp-rv"><span class="lp-k">Services</span><h2>Sixteen tools, one sign-in</h2><p>Everything below is included for every member. Open a tool from the menu once you are in; each one explains itself in plain words.</p></div>
        <div class="lp-svc">${LP_SERVICES.map(([ic, h, p, tag], i) => `<article class="lp-s lp-rv${[0, 5, 7, 9].includes(i) ? " wide" : ""}" style="--d:${(i % 4) * 60}ms"><div class="lp-s-top"><span class="lp-ic">${lpIc(LP_IC[ic])}</span><em>${tag}</em></div><h3>${h}</h3><p>${p}</p></article>`).join("")}</div>
      </div></section>

      <section class="lp-sec paper" id="lp-method"><div class="lp-wrap lp-method">
        <div class="lp-head lp-rv"><span class="lp-k">Method</span><h2>From raw data to a scored call</h2><p>The same four steps run for every name, every session. The last step is the one most research skips.</p></div>
        <ol class="lp-steps">${LP_STEPS.map(([h, p, tag], i) => `<li class="lp-step lp-rv" style="--d:${i * 90}ms"><span class="lp-sn num">0${i + 1}</span><div><h3>${h}</h3><p>${p}</p></div><em>${tag}</em></li>`).join("")}</ol>
      </div></section>

      <section class="lp-sec" id="lp-pricing"><div class="lp-wrap lp-price">
        <div class="lp-head lp-rv"><span class="lp-k">Pricing</span><h2>Free. No card, no trial.</h2><p>OneView is free while it grows. Sign up with your email and a password and every tool on this page is yours.</p>
          <ul class="lp-assure">${["No card needed", "Nothing renews", "Leave any time", "Information, not advice"].map((x) => `<li>${lpIc(LP_IC.check)}${x}</li>`).join("")}</ul></div>
        <div class="lp-shell lp-rv" style="--d:100ms"><div class="lp-core lp-plan">
          <span class="lp-tag">Membership</span><div class="lp-amt"><b class="num">$0</b><span>per month</span></div>
          <p>Full access to the research desk, the live views and your own watchlists.</p>
          <ul>${["Morning briefing and live intraday read", "Calm or Jumpy? options map", "Watchlists, scanner and trading desk", "Earnings, 13F books and smart money", "Tipster X-ray, crowd and odds", "Posts that move markets", "The WhatsApp group"].map((x) => `<li>${lpIc(LP_IC.check)}${x}</li>`).join("")}</ul>
          ${cta("Create my free desk")}
        </div></div>
      </div></section>

      <section class="lp-sec paper" id="lp-faq"><div class="lp-wrap lp-faq">
        <div class="lp-head lp-rv"><span class="lp-k">FAQ</span><h2>Before you sign in</h2></div>
        <div class="lp-qs">${LP_FAQ.map(([q, a], i) => `<details class="lp-q lp-rv" style="--d:${i * 50}ms"${i === 0 ? " open" : ""}><summary>${q}<i aria-hidden="true"></i></summary><p>${a}</p></details>`).join("")}</div>
      </div></section>

      <section class="lp-sec lp-final"><div class="lp-wrap lp-final-in lp-rv"><div><h2>See the market the way the record does.</h2><p>Free, with your email. Your desk is ready in under a minute.</p></div>${cta("Get started free")}</div></section>

      <footer class="lp-foot"><div class="lp-wrap">
        <div class="lp-foot-top">${brandLogo(120)}<nav>${nav.map(([k, l]) => `<button type="button" data-lp-go="${k}">${l}</button>`).join("")}<button type="button" data-terms>Terms of use</button></nav></div>
        <p><b>Important.</b> OneView provides market data and research for information and entertainment only. It is not financial advice and does not recommend buying, selling or holding any security. OneView and its owner are not registered investment advisers. Past results do not guarantee future results. Trading and investing carry a real risk of loss. Speak to a qualified adviser before you make investment decisions.</p>
        <small>© ${new Date().getFullYear()} OneView. Quotes can be delayed up to 15 minutes.</small>
      </div></footer>

      <nav class="lp-dock" aria-label="Jump to">${[["top", "Home"], ["board", "Live"], ["why", "Why"], ["services", "Services"], ["pricing", "Pricing"]].map(([k, l]) => `<button type="button" data-lp-go="${k}" data-dock="${k}">${l}</button>`).join("")}</nav>
    </div>`;
  }
  function wireLanding() {
    const g = $("#gate"), root = $("#lp"); if (!g || !root) return;
    const go = (k) => { const el = $("#lp-" + k); if (!el) return;
      const y = el.getBoundingClientRect().top + g.scrollTop - (k === "top" ? 0 : k === "board" ? 110 : 64); g.scrollTo({ top: Math.max(0, y), behavior: "smooth" }); };
    root.addEventListener("click", (e) => {
      const s = e.target.closest("[data-lp-signin]"); if (s) { landing = false; authMode = s.classList.contains("lp-link") ? "signin" : "create"; authNote = ""; renderGate(); if (!matchMedia("(pointer: coarse)").matches) setTimeout(() => { const i = $("#au-login") || $("#au-email"); if (i) i.focus(); }, 60); return; }   // on a phone the first tap must open the keyboard, so nothing is selected for them
      const k = e.target.closest("[data-lp-tab]"); if (k) { lpTab = Number(k.dataset.lpTab) || 0; lpPaintBoard(); lpRotate(); return; }
      const n = e.target.closest("[data-lp-go]"); if (n) go(n.dataset.lpGo);
    });
    const nav = root.querySelector(".lp-nav"), dock = root.querySelector(".lp-dock");
    g.addEventListener("scroll", () => { const y = g.scrollTop; nav.classList.toggle("stuck", y > 24); dock.classList.toggle("show", y > innerHeight * 0.7); }, { passive: true });
    if (lpObs) lpObs.disconnect();
    const reveal = root.querySelectorAll(".lp-rv");
    if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) reveal.forEach((x) => x.classList.add("in"));
    else { lpObs = new IntersectionObserver((es) => es.forEach((x) => { if (x.isIntersecting) { x.target.classList.add("in"); lpObs.unobserve(x.target); } }), { root: g, rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
      reveal.forEach((x) => lpObs.observe(x)); }
    const secs = ["top", "board", "why", "services", "pricing"].map((k) => [k, $("#lp-" + k)]).filter((x) => x[1]);
    const spy = new IntersectionObserver((es) => es.forEach((x) => { if (!x.isIntersecting) return; const k = (x.target.id || "").replace("lp-", "");
      dock.querySelectorAll("[data-dock]").forEach((b) => b.classList.toggle("on", b.dataset.dock === k)); }), { root: g, rootMargin: "-45% 0px -50% 0px" });
    secs.forEach(([, el]) => spy.observe(el));
    const bd = $("#lp-board"); if (bd) { bd.addEventListener("mouseenter", () => { lpPaused = true; bd.classList.add("paused"); }); bd.addEventListener("mouseleave", () => { lpPaused = false; bd.classList.remove("paused"); }); }
    lpLoad(); lpRotate();
  }
  const TERMS = [
    ["Information and entertainment only", "OneView shows market data, arithmetic on that data and automated reads. It is not financial, investment, tax or trading advice, and nothing on it is an offer or a recommendation to buy, sell or hold any security."],
    ["Not an adviser", "OneView and its owner are not registered investment advisers, broker-dealers or financial planners. Nothing here takes your own situation, goals or risk tolerance into account."],
    ["Data can be wrong", "Prices, filings, posts and other data come from third parties. They can be delayed by 15 minutes or more, incomplete or wrong, and the automated reads can be wrong too. Check anything that matters with the original source."],
    ["Your decisions, your risk", "Trading and investing can lose money, and leverage or options can lose more than you put in. Past patterns do not predict future results. You alone decide what to do and you carry the risk. Speak to a licensed professional before you invest."],
    ["No liability", "To the fullest extent the law allows, OneView and its owner are not liable for any loss or damage that comes from using, or relying on, anything on this site."],
    ["Other people's content", "Social posts, the President's posts and crowd data are shown as others published them. They are not OneView's views, and OneView does not check them for accuracy."],
    ["Your data", "OneView keeps your email, display name, watchlists and settings, and a record of each sign-in and of your agreement to these terms (with the time, network address and browser). It is not sold."],
    ["Not affiliated", "OneView is independent. It is not affiliated with, endorsed by or sponsored by any exchange, data provider, social network or person shown on it."],
    ["Changes", "These terms can change. The version you agreed to is recorded each time you sign in."],
  ];
  function showTerms() {
    let m = $("#terms-modal"); if (m) m.remove();
    m = document.createElement("div"); m.id = "terms-modal"; m.className = "terms-modal"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true"); m.setAttribute("aria-label", "Terms of use");
    m.innerHTML = `<div class="tm-card"><div class="tm-h"><div><b>Terms of use and disclaimer</b><span>Version 2026-10-30</span></div><button type="button" class="tm-x" data-terms-close aria-label="Close">×</button></div>
      <ol>${TERMS.map(([h, p]) => `<li><b>${h}.</b> ${p}</li>`).join("")}</ol>
      <button type="button" class="tm-ok" data-terms-close>I understand</button></div>`;
    document.body.appendChild(m);
    const close = () => m.remove(); m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-terms-close]")) close(); });
    addEventListener("keydown", function k(e) { if (e.key === "Escape") { close(); removeEventListener("keydown", k); } });
    const ok = m.querySelector(".tm-ok"); if (ok) ok.focus();
  }
  document.addEventListener("click", (e) => { const t = e.target.closest("[data-terms]"); if (t) { e.preventDefault(); e.stopPropagation(); showTerms(); } }, true);
  // ---- sign-in screen: email + password, create account, reset; email-only stays for members without a password
  let authMode = resetToken ? "reset" : /[?&](forgot|reset)=1/.test(location.search) ? "forgot" : "signin", authNote = /[?&]confirmed=1/.test(location.search) ? "Email confirmed. Sign in with your email and password." : /[?&]reset=1/.test(location.search) && !resetToken ? "That link came through incomplete. Enter your email and we send a fresh one." : "";
  if (authNote) { try { history.replaceState(null, "", location.pathname + "?signin=1"); } catch (e) {} }
  const AU_IC = { eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4"/><path d="M6.5 6.6A16.7 16.7 0 0 0 2 12s3.6 7 10 7a10 10 0 0 0 4.3-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg>', back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H6M11 6l-6 6 6 6"/></svg>',
    chat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.6A8 8 0 1 1 21 12z"/></svg>', flow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17l5-6 4 3 5-8 4 5"/><path d="M3 21h18"/></svg>',
    coin: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 7.5h4a2.2 2.2 0 0 1 0 4.5h-4zM9.5 12h4.6a2.2 2.2 0 0 1 0 4.5H9.5zM9.5 7.5v9M11 6v1.5M13 6v1.5M11 16.5V18M13 16.5V18"/></svg>',
    scale: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M6 21h12M4 7h16M7 7l-3 7a3.5 3.5 0 0 0 6 0L7 7zM17 7l-3 7a3.5 3.5 0 0 0 6 0l-3-7z"/></svg>' };
  const agreeHtml = (id) => `<label class="au-agree" for="${id}"><input type="checkbox" id="${id}" required><span>I understand OneView is for <b>information and entertainment only</b>. It is not financial advice or a recommendation to buy or sell anything, and I make my own decisions at my own risk. <button type="button" class="lnk" data-terms>Read the terms</button></span></label>`;
  const pwField = (id, label, auto, hint) => `<div class="au-field"><label for="${id}">${label}</label><div class="au-pw"><input type="password" id="${id}" name="${id}" autocomplete="${auto}" autocapitalize="none" autocorrect="off" spellcheck="false" required minlength="8" maxlength="128" ${hint ? `aria-describedby="${id}-hint"` : ""}><button type="button" class="au-eye" data-eye="${id}" aria-label="Show password" aria-pressed="false">${AU_IC.eye}</button></div>${hint ? `<div class="au-hint" id="${id}-hint">${hint}</div>` : ""}</div>`;
  const auBtn = (id, label, disabled) => `<button class="au-primary" type="submit" id="${id}" ${disabled ? "disabled" : ""}><span>${label}</span><i aria-hidden="true">${AU_IC.arrow}</i></button>`;
  function authCardHtml() {
    const tabs = authMode === "signin" || authMode === "create" ? `<div class="au-tabs" role="tablist" aria-label="Sign in or create an account"><button type="button" role="tab" data-auth="signin" aria-selected="${authMode === "signin"}">Sign in</button><button type="button" role="tab" data-auth="create" aria-selected="${authMode === "create"}">Create account</button></div>` : `<button type="button" class="au-back" data-auth="signin">${AU_IC.back}<span>Back to sign in</span></button>`;
    const note = authNote || (signedOutNote === "idle" ? "You were signed out after 3 hours without activity. Sign in again to pick up where you left off." : signedOutNote ? "You are signed out. See you back soon." : "");
    const status = `<div id="login-status" class="gate-status au-status" role="status" aria-live="polite">${esc(note)}</div>`;
    const body = authMode === "create" ? `<h1>Create your OneView account</h1><p class="au-lead">Your email and a password are all you need. It is free, and there is no card.</p>
        <form id="au-create" class="au-form" novalidate>
          <div class="au-field"><label for="au-email">Email address</label><input type="email" id="au-email" name="email" autocomplete="email" inputmode="email" placeholder="you@example.com" value="${esc(authEmail)}" required maxlength="120"><div class="au-hint">You sign in with this email, and we send your welcome email here. Already a member? Use the same email and your watchlist comes with you.</div></div>
          ${pwField("au-pass", "Password", "new-password", "At least 8 characters. A short phrase works well.")}
          <div class="au-meter" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
          ${pwField("au-pass2", "Type the password again", "new-password", "")}
          ${agreeHtml("au-agree")}
          ${auBtn("au-create-go", "Create account")}
        </form>${status}`
      : authMode === "email" ? `<h1>Sign in with your email</h1><p class="au-lead">For members who have not set a password yet. Once you are in, create a password so only you can open your desk.</p>
        <form id="login-form" class="au-form" novalidate>
          <div class="au-field"><label for="login-email">Email address</label><input type="email" id="login-email" name="email" placeholder="you@example.com" required autocomplete="email" inputmode="email"></div>
          ${agreeHtml("login-agree")}
          ${auBtn("login-submit", "Continue", true)}
        </form>${status}${mailLine()}`
      : authMode === "forgot" ? `<h1>Reset your password</h1><p class="au-lead">Enter your email. We email a link that lets you choose a new password. Already a member but never made a password? The same link sets your first one.</p>
        <form id="au-forgot" class="au-form" novalidate>
          <div class="au-field"><label for="au-fg">Email address</label><input type="text" inputmode="email" id="au-fg" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(authEmail)}" required maxlength="120"></div>
          ${auBtn("au-forgot-go", "Email me a reset link")}
        </form>${status}`
      : authMode === "reset" && resetInfo && resetInfo.valid === false ? `<h1>This link has expired</h1><p class="au-lead">Password links work once, for 30 minutes. Enter your email and we send a fresh one.</p>
        <form id="au-forgot" class="au-form" novalidate>
          <div class="au-field"><label for="au-fg">Email address</label><input type="text" inputmode="email" id="au-fg" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(authEmail)}" required maxlength="120"></div>
          ${auBtn("au-forgot-go", "Email me a new link")}
        </form>${status}`
      : authMode === "reset" ? `<h1>${resetInfo && resetInfo.new ? "Choose your password" : "Choose a new password"}</h1><p class="au-lead">${resetInfo && resetInfo.email ? `For <b>${esc(resetInfo.email)}</b>. ` : ""}Saving signs you in here and signs out every other device.</p>
        <form id="au-reset" class="au-form" novalidate>
          <input type="text" name="username" autocomplete="username" value="${esc((resetInfo && resetInfo.email) || "")}" hidden>
          ${pwField("au-new", "New password", "new-password", "At least 8 characters.")}
          ${pwField("au-new2", "Type it again", "new-password", "")}
          ${auBtn("au-reset-go", "Save and sign in")}
        </form>${status}`
      : `<h1>Welcome back</h1><p class="au-lead">Sign in to open your market desk.</p>
        <form id="au-signin" class="au-form" novalidate>
          <div class="au-field"><label for="au-login">Email address</label><input type="text" inputmode="email" id="au-login" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(authEmail)}" required maxlength="120"></div>
          ${pwField("au-pw", "Password", "current-password", "")}
          <div class="au-row"><span></span><button type="button" class="lnk" data-auth="forgot">Forgot password?</button></div>
          ${auBtn("au-signin-go", "Sign in")}
        </form>${status}
        <p class="au-fine">By signing in you agree OneView is information and entertainment only, not financial advice. <button type="button" class="lnk" data-terms>Read the terms</button></p>`;
    return `<button type="button" class="au-home" data-lp-home>${AU_IC.back}<span>OneView home</span></button>${tabs}<div class="au-body">${body}</div>`;
  }
  function loginHtml() {
    const form = STATIC_MODE
      ? `<div class="au-card" id="login-core"><button type="button" class="au-home" data-lp-home>${AU_IC.back}<span>OneView home</span></button><div class="au-body"><h1>Welcome to OneView</h1><p class="au-lead">Sign-in runs on the app server; this copy is not connected to one yet.</p>
        ${APP_URL ? `<a class="au-primary" href="${esc(APP_URL)}/?signin=1"><span>Go to the sign-in page</span><i aria-hidden="true">${AU_IC.arrow}</i></a>` : `<p class="au-fine">Ask the site owner for the app link.</p>`}</div></div>`
      : `<div class="au-card" id="login-core">${authCardHtml()}</div>`;
    const live = (() => { try { if (!report) return ""; const pick = [["SPY", "S&P 500"], ["QQQ", "Nasdaq 100"], ["^VIX", "VIX"], ["BTC-USD", "Bitcoin"]];
      const items = pick.map(([sym, lbl]) => { const o = (report.indices || []).find((x) => x.symbol === sym) || (report.macro || []).find((x) => x.symbol === sym); if (!o) return ""; const q = qp(sym, o); if (!isNum(q.last)) return "";
        return `<span><i>${lbl}</i><b>${fnum(q.last, 2)}</b><em class="${cls(q.chg)}">${fpct(q.chg, 2)}</em></span>`; }).join("");
      return items ? `<div class="au-live"><span class="au-dot" aria-hidden="true"></span><span class="au-live-l">Latest</span>${items}</div>` : ""; } catch (e) { return ""; } })();
    const pts = [[AU_IC.chat, "What people are saying", "About 200 posts per name, newest first, so you see the mood right now."], [AU_IC.flow, "Where the money is moving", "Order flow, options activity and filings, in plain words."], [AU_IC.coin, "Crypto, live 24/7", "A live order book and money flow for the top five coins."], [AU_IC.scale, "Real-money odds", "The Fed, the S&amp;P 500 and your names, priced by prediction markets."]];
    return `<div class="au-stage">
      <section class="au-brand" aria-label="OneView">
        <div class="au-brand-in">${brandLogo(176)}
          <h2 class="au-tagline">Read the market.<br><span>Own your next move.</span></h2>
          <p class="au-sub">One desk for stocks and crypto: day trades, swing setups and long-term decisions.</p>
          <ul class="au-points">${pts.map(([ic, t, d]) => `<li><i aria-hidden="true">${ic}</i><div><b>${t}</b><span>${d}</span></div></li>`).join("")}</ul>
          ${live}
          <p class="au-fine">Free. Market data, model reads and scans are information, not advice.</p></div>
      </section>
      <section class="au-panel" aria-label="Sign in">${form}</section>
    </div>`;
  }
  const checkReset = async () => {                                // ask the server about the link before anyone types into it
    if (!resetToken || resetInfo || STATIC_MODE) return;
    try { const res = await api("/api/auth/reset-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: resetToken }) }); if (!res.ok) return; resetInfo = await res.json(); } catch (e) { return; }
    if (resetInfo.email) authEmail = resetInfo.email; if (authMode !== "reset") return;
    const a = $("#au-new"), typed = a && (a.value || ($("#au-new2") || {}).value); if (resetInfo.valid && typed) return;       // already typing: leave the form alone
    if (!resetInfo.valid) { try { sessionStorage.removeItem("ov-rt"); } catch (e) {} } setAuthMode("reset", authNote);
  };
  function setAuthMode(m, note) { if (m !== "reset" && resetOpen) { const inside = !!user; dropReset(); if (inside) { authMode = "signin"; leaveGate(() => { renderGate(); renderAll(); }); return; } }
    authMode = m; authNote = note || ""; signedOutNote = false; const core = $("#login-core"); if (!core) { renderGate(); return; } core.innerHTML = authCardHtml();
    core.querySelectorAll("[data-lp-home]").forEach((b) => b.addEventListener("click", () => { dropReset(); authMode = "signin"; authNote = ""; landing = true; renderGate(); if (!gateNeeded()) renderAll(); })); wireGate();
    if (!mailStatus && m === "email") api("/api/auth/mail-status").then((r) => r.json()).then((j) => { mailStatus = j; const ml = $("#gate .mail-line"); if (ml) ml.outerHTML = mailLine(); }).catch(() => {});
    const f = [...core.querySelectorAll("input:not([hidden]):not([type=checkbox])")].find((x, i, all) => !x.value || i === all.length - 1); if (f && !matchMedia("(pointer: coarse)").matches) f.focus(); else { const g = $("#gate"); if (g) g.scrollTop = 0; } }   // on a phone the keyboard waits until a field is tapped
  async function authEnter(j) {                                  // a session just started: store it and open the desk
    authToken = j.token; try { localStorage.setItem("mu-token", j.token); localStorage.setItem("mu-last-active", String(Date.now())); } catch (e2) {}
    signedOutNote = false; byeDismissed = true; authNote = ""; authMode = "signin"; authEmail = j.email || ""; dropReset();
    try { localStorage.setItem("mu-disc", "1"); sessionStorage.setItem("mu-disc-s", "1"); } catch (e2) {}
    await loadUser(); if (report) ensureLists(report);
    currentView = "home"; try { history.replaceState(null, "", location.pathname + location.search.replace(/[?&](reset|signin|forgot|confirmed)=1/g, "").replace(/^&/, "?")); } catch (e2) {}
    leaveGate(() => { renderGate(); renderAll(); if (lists) refreshAdhoc(); scrollTo(0, 0);
      if (j.created) ovToast("Password created", j.welcome ? "You are signed in. A welcome email is on its way to " + j.email + "." : "You are signed in. Next time, use " + j.email + " and your password.");
      else if (j.changed) ovToast("Password changed", "You are signed in. Use the new password from now on."); });
  }
  // the phone keyboard covers the bottom of the sign-in screens: add that much room so the button can always be scrolled into view
  if (window.visualViewport) visualViewport.addEventListener("resize", () => { const kb = Math.round(innerHeight - visualViewport.height * visualViewport.scale); document.documentElement.style.setProperty("--kb", (kb > 120 ? kb : 0) + "px"); });
  function wireAuth() {
    const core = $("#login-core"); if (!core) return;
    core.querySelectorAll("[data-auth]").forEach((b) => b.addEventListener("click", () => setAuthMode(b.getAttribute("data-auth"))));
    core.querySelectorAll("[data-eye]").forEach((b) => b.addEventListener("click", () => { const inp = $("#" + b.getAttribute("data-eye")), show = inp.type === "password"; inp.type = show ? "text" : "password"; b.innerHTML = show ? AU_IC.eyeOff : AU_IC.eye; b.setAttribute("aria-pressed", String(show)); b.setAttribute("aria-label", show ? "Hide password" : "Show password"); inp.focus(); }));
    const st = $("#login-status"), say = (msg, err) => { if (!st) return; st.className = "gate-status au-status" + (err ? " err" : ""); st.textContent = msg || ""; if (msg) st.scrollIntoView({ block: "nearest" }); };
    const mark = (inp, bad) => { if (inp) inp.setAttribute("aria-invalid", bad ? "true" : "false"); };
    const busy = (btn, on, label) => { if (!btn) return; btn.disabled = on; btn.classList.toggle("busy", on); btn.setAttribute("aria-busy", String(on)); const sp = btn.querySelector("span"); if (sp && label) sp.textContent = label; };
    let failed = {};                                              // the last refusal: its status decides which screen helps
    const post = async (path, body, btn, labels) => {              // one request with a loading state; returns the JSON on success, null after showing the error
      busy(btn, true, labels[0]); say(""); failed = {}; const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 30000);
      try { const res = await api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal }); const j = await res.json().catch(() => ({}));
        if (!res.ok) { failed = { status: res.status }; busy(btn, false, labels[1]); say(typeof j.detail === "string" ? j.detail : "That did not work. Try again in a moment.", true); return null; }
        return j;
      } catch (err) { busy(btn, false, labels[1]); say(navigator.onLine === false ? "You are offline. Check your connection and try again." : "OneView is not reachable right now. Try again in a moment.", true); return null; }
      finally { clearTimeout(tm); }
    };
    // "Check your inbox": the same panel for a reset link and for confirming a new account, with a timed "send again"
    const inbox = (o) => { const body = core.querySelector(".au-body"); authNote = "";
      body.innerHTML = `<h1>${o.title}</h1><p class="au-lead">${o.text}</p>${o.extra || ""}<div class="au-acts"><button type="button" class="au-ghost" data-again disabled>Send it again</button><div class="au-pair"><button type="button" class="lnk" data-other>${o.otherLabel}</button><button type="button" class="lnk" data-in>Go to sign in</button></div></div><div class="gate-status au-status" role="status" aria-live="polite"></div>`;
      const ag = body.querySelector("[data-again]"), st2 = body.querySelector(".au-status"); let left = 60, t = 0;
      const tick = () => { if (!ag.isConnected) { clearInterval(t); return; } ag.disabled = left > 0; ag.textContent = left > 0 ? `Send it again in ${left}s` : "Send it again"; if (left-- <= 0) clearInterval(t); };
      const run = () => { clearInterval(t); left = 60; tick(); t = setInterval(tick, 1000); }; run();
      ag.addEventListener("click", async () => { ag.disabled = true; ag.textContent = "Sending…"; st2.className = "gate-status au-status";
        try { const res = await api(o.path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(o.body) }); const j = await res.json().catch(() => ({}));
          if (!res.ok) { st2.classList.add("err"); st2.textContent = typeof j.detail === "string" ? j.detail : "That did not work. Try again in a moment."; } else st2.textContent = "Sent again. Open the newest email."; run();
        } catch (err) { st2.classList.add("err"); st2.textContent = "OneView is not reachable right now. Try again in a moment."; ag.disabled = false; ag.textContent = "Send it again"; } });
      body.querySelector("[data-other]").addEventListener("click", () => setAuthMode(o.otherMode)); body.querySelector("[data-in]").addEventListener("click", () => setAuthMode("signin"));
      const h = body.querySelector("h1"); h.tabIndex = -1; h.focus({ preventScroll: true }); };
    const confirmInbox = (email, sent, hours) => inbox({ title: "Confirm your email", path: "/api/auth/resend-confirm", body: { email }, otherLabel: "Wrong address? Start again", otherMode: "create",
      text: sent ? `Your password is saved. We sent a link to <b>${esc(email)}</b>. Open it to confirm the address is yours, then sign in. It works for ${hours || 24} hours. <b>Look in Spam or Junk too</b>: it often lands there.` : `Your password is saved, but the email to <b>${esc(email)}</b> did not go out. Use the button below to send it again.` });
    const si = $("#au-signin"); if (si) si.addEventListener("submit", async (e) => { e.preventDefault(); const lg = $("#au-login"), pw = $("#au-pw"), btn = $("#au-signin-go");
      mark(lg, !lg.value.trim()); mark(pw, !pw.value); if (!lg.value.trim()) { say("Enter your email address.", true); lg.focus(); return; } if (!pw.value) { say("Enter your password.", true); pw.focus(); return; }
      const j = await post("/api/auth/login", { login: lg.value.trim(), password: pw.value }, btn, ["Signing in…", "Sign in"]); if (j && j.token) await authEnter(j); else if (!j && failed.status === 403 && lg.value.includes("@")) confirmInbox(lg.value.trim().toLowerCase(), true); else if (!j) { if (failed.status === 401) { mark(pw, true); pw.select(); } } });
    core.querySelectorAll("#au-login, #au-email, #au-fg").forEach((i) => i.addEventListener("input", () => { authEmail = i.value.trim().slice(0, 120); mark(i, false); }));
    const cr = $("#au-create"); if (cr) { const em = $("#au-email"), pw = $("#au-pass"), pw2 = $("#au-pass2"), ag = $("#au-agree"), btn = $("#au-create-go"), meter = cr.querySelector(".au-meter");
      const okMail = (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
      const score = (v) => (v.length >= 8 ? 1 : 0) + (v.length >= 12 ? 1 : 0) + (/[^A-Za-z0-9]/.test(v) || /\d/.test(v) && /[A-Za-z]/.test(v) ? 1 : 0) + (v.length >= 16 || /[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v) && v.length >= 10 ? 1 : 0);
      const sync = () => { const n = pw.value ? Math.max(1, score(pw.value)) : 0; meter.setAttribute("data-n", String(n)); };
      [em, pw, pw2].forEach((i) => i.addEventListener("input", sync)); ag.addEventListener("change", () => { if (ag.checked) say(""); });      // the button stays live: pressing it early says what is missing
      cr.addEventListener("submit", async (e) => { e.preventDefault(); mark(em, !okMail(em.value.trim())); mark(pw, pw.value.length < 8);
        if (!okMail(em.value.trim())) { say("Enter a valid email address.", true); em.focus(); return; }
        if (pw.value.length < 8) { say("Use at least 8 characters for the password.", true); pw.focus(); return; } mark(pw2, pw.value !== pw2.value); if (pw.value !== pw2.value) { say("The two passwords do not match.", true); pw2.focus(); return; } if (!ag.checked) { say("Tick the box first: OneView is for information and entertainment only.", true); ag.focus(); return; }
        const j = await post("/api/auth/register", { email: em.value.trim().toLowerCase(), password: pw.value, agreed: true }, btn, ["Creating your account…", "Create account"]); if (j && j.token) await authEnter(j);
        else if (j && j.status === "verify") confirmInbox(j.email, j.mail, j.hours);
        else if (!j && failed.status === 409) { const st3 = $("#login-status"); if (st3) { const mk = (l, m) => { const b = document.createElement("button"); b.type = "button"; b.className = "lnk"; b.textContent = l; b.addEventListener("click", () => setAuthMode(m)); return b; }; st3.append(" ", mk("Sign in", "signin"), " · ", mk("Forgot password", "forgot")); } }
        else if (j && j.status === "confirm") { core.querySelector(".au-body").innerHTML = `<h1>Confirm it is you</h1><p class="au-lead">${j.mail ? `This is the owner's address, so we emailed a link to <b>${esc(em.value.trim().toLowerCase())}</b>. Open it within ${j.minutes || 30} minutes and choose your password there. Check spam if you do not see it.` : "This is the owner's address and email is not set up on this server, so the confirmation link could not be sent."}</p>${j.dev_link ? `<a class="au-primary" href="${esc(j.dev_link)}"><span>Choose my password</span><i aria-hidden="true">${AU_IC.arrow}</i></a><p class="au-fine">Shown here only because this browser is on the machine that runs OneView.</p>` : ""}`; } }); }
    const fg = $("#au-forgot"); if (fg) fg.addEventListener("submit", async (e) => { e.preventDefault(); const inp = $("#au-fg"), btn = $("#au-forgot-go"); if (!inp.value.trim()) { mark(inp, true); say("Enter your email.", true); inp.focus(); return; }
      const j = await post("/api/auth/forgot", { login: inp.value.trim() }, btn, ["Sending…", "Email me a reset link"]); if (!j) return;
      const to = inp.value.trim();
      if (!j.mail) { core.querySelector(".au-body").innerHTML = `<h1>Reset your password</h1><p class="au-lead">Email is not set up on this server, so a reset link could not be sent. Ask the site owner to send you one.</p>${j.dev_link ? `<a class="au-primary" href="${esc(j.dev_link)}"><span>Open my reset link</span><i aria-hidden="true">${AU_IC.arrow}</i></a><p class="au-fine">Shown here only because this browser is on the machine that runs OneView.</p>` : ""}`; return; }
      dropReset(); inbox({ title: "Check your inbox", path: "/api/auth/forgot", body: { login: to }, otherLabel: "Use another email", otherMode: "forgot",
        text: `If <b>${esc(to)}</b> has an OneView account, a link to choose a new password is on its way. It works once, for ${j.minutes || 30} minutes. <b>Look in Spam or Junk too</b>: it often lands there. It comes from OneView (oneview@shayankhursheed.com); mark it "Not spam" and the next ones are more likely to reach your inbox.` }); });
    const rs = $("#au-reset"); if (rs) rs.addEventListener("submit", async (e) => { e.preventDefault(); const a1 = $("#au-new"), a2 = $("#au-new2"), btn = $("#au-reset-go"); mark(a1, a1.value.length < 8); mark(a2, a1.value !== a2.value);
      if (a1.value.length < 8) { say("Use at least 8 characters for the password.", true); a1.focus(); return; } if (a1.value !== a2.value) { say("The two passwords do not match.", true); a2.focus(); return; }
      const j = await post("/api/auth/reset", { token: resetToken, password: a1.value }, btn, ["Saving…", "Save and sign in"]); if (j && j.token) await authEnter(j);
      else if (!j && failed.status === 400) { resetInfo = null; const t = resetToken; try { const r = await api("/api/auth/reset-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: t }) }); const k = r.ok ? await r.json() : null; if (k && k.valid === false) { resetInfo = k; setAuthMode("reset"); } else resetInfo = k; } catch (e2) {} } });
    if (authMode === "reset") checkReset();
  }
  // ---- account window: who is signed in, change password (or set a first one), sign out
  let acctBack = null;
  function closeAccount() { const m = $("#acct"); if (!m) return; m.remove(); document.removeEventListener("keydown", acctKey, true); if (acctBack && acctBack.isConnected) acctBack.focus(); acctBack = null; }
  function acctKey(e) { const m = $("#acct"); if (!m) return; e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); closeAccount(); return; }
    if (e.key !== "Tab") return; const f = [...m.querySelectorAll("button:not(:disabled), input:not([hidden])")]; if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); } }
  function openAccount() {
    if (!user || STATIC_MODE) return; closeAccount(); acctBack = document.activeElement; const has = !!user.has_password;
    const m = document.createElement("div"); m.id = "acct"; m.className = "acct"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true"); m.setAttribute("aria-labelledby", "acct-t");
    m.innerHTML = `<div class="acct-card"><div class="acct-h"><div><h2 id="acct-t">Your account</h2><p>Signed in as ${esc(user.email)}</p></div><button type="button" class="acct-x" data-acct-close aria-label="Close">×</button></div>
      ${has ? `<form id="acct-pw" class="au-form" novalidate><h3>Change password</h3><input type="text" name="username" autocomplete="username" value="${esc(user.email)}" hidden>
          ${pwField("ac-cur", "Current password", "current-password", "")}${pwField("ac-new", "New password", "new-password", "At least 8 characters. Your other devices are signed out.")}${pwField("ac-new2", "Type the new password again", "new-password", "")}
          <div class="gate-status au-status" role="status" aria-live="polite"></div>
          <button type="submit" class="au-primary"><span>Change password</span><i aria-hidden="true">${AU_IC.arrow}</i></button>
          <button type="button" class="lnk" data-acct-link>Forgot the current one? Email me a link</button></form>`
        : `<div class="au-form"><h3>Set a password</h3><p class="au-lead">This account has no password yet. We email a link to ${esc(user.email)}, and you choose your password there.</p><div class="gate-status au-status" role="status" aria-live="polite"></div>
          <button type="button" class="au-primary" data-acct-link><span>Email me the link</span></button></div>`}
      <div class="acct-foot"><button type="button" class="au-ghost" data-acct-out>Sign out</button></div></div>`;
    document.body.appendChild(m); document.addEventListener("keydown", acctKey, true);
    const st = m.querySelector(".au-status"), say = (t, err) => { st.className = "gate-status au-status" + (err ? " err" : ""); st.textContent = t || ""; };
    const send = async (path, body) => { const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 30000);
      try { const res = await api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}), signal: ctl.signal }); const j = await res.json().catch(() => ({}));
        if (res.status === 401) { endedCheck = 0; closeAccount(); sessionEnded(); return null; }
        if (!res.ok) { say(typeof j.detail === "string" ? j.detail : "That did not work. Try again in a moment.", true); return { bad: res.status }; } return j;
      } catch (e) { say("OneView is not reachable right now. Try again in a moment.", true); return { bad: 0 }; } finally { clearTimeout(tm); } };
    m.addEventListener("click", async (e) => {
      if (e.target === m && !m.querySelector("input:not([hidden])") || e.target.closest("[data-acct-close]")) { closeAccount(); return; }
      if (e.target.closest("[data-acct-out]")) { closeAccount(); signOut(); return; }
      const ey = e.target.closest("[data-eye]"); if (ey) { const inp = $("#" + ey.getAttribute("data-eye")), show = inp.type === "password"; inp.type = show ? "text" : "password"; ey.innerHTML = show ? AU_IC.eyeOff : AU_IC.eye; ey.setAttribute("aria-pressed", String(show)); ey.setAttribute("aria-label", show ? "Hide password" : "Show password"); inp.focus(); return; }
      const lk = e.target.closest("[data-acct-link]"); if (lk && !lk.disabled) { lk.disabled = true; const j = await send("/api/auth/my-password-link"); if (!j) return; if (j.bad !== undefined) { lk.disabled = false; return; }
        say(j.mail ? `A link is on its way to ${user.email}. It works once, for ${j.minutes || 30} minutes.` : "Email is not set up on this server, so the link could not be sent.", !j.mail); setTimeout(() => { if (lk.isConnected) lk.disabled = false; }, 60000); }
    });
    const f = m.querySelector("#acct-pw"); if (f) f.addEventListener("submit", async (e) => { e.preventDefault(); const c = $("#ac-cur"), a = $("#ac-new"), b = $("#ac-new2"), btn = f.querySelector(".au-primary"), sp = btn.querySelector("span");
      const bad = (i, t) => { [c, a, b].forEach((x) => x.setAttribute("aria-invalid", String(x === i))); say(t, true); i.focus(); };
      if (!c.value) return bad(c, "Enter your current password."); if (a.value.length < 8) return bad(a, "Use at least 8 characters for the new password."); if (a.value !== b.value) return bad(b, "The two new passwords do not match.");
      [c, a, b].forEach((x) => x.setAttribute("aria-invalid", "false")); say(""); btn.disabled = true; btn.classList.add("busy"); sp.textContent = "Saving…";
      const j = await send("/api/auth/change-password", { current: c.value, password: a.value }); if (!j) return;
      btn.disabled = false; btn.classList.remove("busy"); sp.textContent = "Change password";
      if (j.bad !== undefined) { if (j.bad === 403) { c.setAttribute("aria-invalid", "true"); c.focus(); c.select(); } else if (j.bad === 400) { a.setAttribute("aria-invalid", "true"); a.focus(); } return; }
      closeAccount(); ovToast("Password changed", j.closed ? `You stay signed in here. ${j.closed} other device${j.closed === 1 ? " was" : "s were"} signed out.` : "You stay signed in here. Use the new password from now on."); });
    const first = m.querySelector("input:not([hidden])") || m.querySelector("[data-acct-link]"); if (first) first.focus();
  }
  function sentHtml(email, j) {
    const mins = j.expires_in_min || 10;
    return `<h1>Check your inbox</h1>
      <p>If <b>${esc(email)}</b> can receive mail, a one-time sign-in link is on its way. Open it on this device and you land on your desk.</p>
      ${j.dev_link ? `<a class="ov-primary" href="${esc(j.dev_link)}">Open my sign-in link</a><div class="ov-hint">No mail service is connected on this machine, so the link is shown here for local use.</div>` : ""}
      <div class="sent-timer"><b id="sent-count">${mins}:00</b><span>Valid for ${mins} minutes. Opening an expired link sends a fresh one automatically.</span></div>
      <p class="ov-hint">Nothing there? Check spam once, then <button type="button" class="lnk" data-resend>send it again</button>.</p>`;
  }
  let sentTimer = null;
  function startSentTimer(total) {
    clearInterval(sentTimer); const t0 = Date.now();
    sentTimer = setInterval(() => { const el = $("#sent-count"); if (!el) { clearInterval(sentTimer); return; }
      const left = Math.max(0, total - Math.floor((Date.now() - t0) / 1000)); el.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
      if (!left) { clearInterval(sentTimer); el.textContent = "expired"; } }, 1000);
  }
  function startLoginFx() { /* OneView: no decorative motion on the sign-in page */ }
  // FIX 1: a visible gate covers the working area only. The navigation element (#side) is a top bar in this layout, so the gate
  // starts below it; if the shell ever uses a vertical sidebar again (236px, 64px collapsed) the gate starts to its right instead.
  function positionGate() {
    const g = $("#gate"), side = $("#side"); if (!g) return;
    const mobile = innerWidth <= 900;
    let left = 0, top = 0;
    if (side && !mobile) { const b = side.getBoundingClientRect(); if (b.height > b.width) left = Math.round(b.width); else top = Math.round(b.bottom); }
    else if (side && mobile) { const b = side.getBoundingClientRect(); if (b.width >= innerWidth - 2) top = Math.round(b.bottom); }
    g.style.setProperty("--gate-left", left + "px"); g.style.setProperty("--gate-top", top + "px");
  }
  addEventListener("resize", positionGate);
  function renderGate() {
    const g = $("#gate"); if (!g) return;
    const acb = $("#account-btn"); if (acb) acb.hidden = !user || STATIC_MODE;
    const lb = $("#logout-btn"); if (lb) { lb.hidden = !user; if (user) setLabel(lb, `Sign out · ${(user.name || user.email.split("@")[0]).slice(0, 14)}`); }
    if (!gateNeeded()) { g.hidden = true; g.setAttribute("aria-hidden", "true"); g.innerHTML = ""; renderNav(); return; }
    const bye = !user && signedOutNote && !byeDismissed && !STATIC_MODE;
    const land = landing && (STATIC_MODE ? gateOpen : !user && !bye);
    if (land && g.querySelector("#lp") && !g.hidden) { if (!g.querySelector(".lp-tape") && report) { const h = g.querySelector(".lp-hero"); if (h) h.insertAdjacentHTML("beforeend", lpTape()); } return; }   // already up: a data refresh must not reset the visitor's scroll
    const html = land ? landingHtml() : (STATIC_MODE ? (gateOpen ? loginHtml() : disclaimerHtml()) : (resetOpen ? loginHtml() : !user ? (bye ? goodbyeHtml() : loginHtml()) : disclaimerHtml()));
    g.hidden = false; g.removeAttribute("aria-hidden"); g.innerHTML = html; positionGate();
    g.classList.toggle("gate-land", land); g.scrollTop = 0;
    if (land) wireLanding();
    g.querySelectorAll("[data-lp-home]").forEach((b) => b.addEventListener("click", () => { dropReset(); authMode = "signin"; authNote = ""; landing = true; renderGate(); if (!gateNeeded()) renderAll(); }));
    const full = !user || resetOpen;                                    // sign-in and goodbye take the whole screen, above the site header
    g.classList.toggle("gate-full", full); if (full) { g.style.setProperty("--gate-top", "0px"); g.style.setProperty("--gate-left", "0px"); }
    const again = g.querySelector("[data-signin-again]"); if (again) again.addEventListener("click", () => { byeDismissed = true; signedOutNote = false; landing = false; renderGate(); });
    wireGate(); startLoginFx();
    document.querySelectorAll("[data-gate-close]").forEach((gc) => gc.addEventListener("click", () => { gateOpen = false; if (gateNeeded()) renderGate(); else leaveGate(() => renderGate()); }));
    const decline = () => { try { sessionStorage.removeItem("mu-disc-s"); } catch (e) {} signOut(); };
    document.querySelectorAll("[data-decline]").forEach((d) => d.addEventListener("click", decline));
    if ($("#disc-go")) { const onKey = (e) => { if (e.key === "Escape" && $("#disc-go")) { removeEventListener("keydown", onKey); decline(); } }; addEventListener("keydown", onKey); }
    const dgo = $("#disc-go"); if (dgo) {
      const ok = $("#disc-ok"); ok.addEventListener("change", () => { dgo.disabled = !ok.checked; });
      dgo.addEventListener("click", async () => {
        const st = $("#disc-status"); st.textContent = "Saving…";
        try { localStorage.setItem("mu-disc", "1"); sessionStorage.setItem("mu-disc-s", "1"); } catch (e) {}
        if (!STATIC_MODE && user) {
          const nm = $("#name-input") ? $("#name-input").value.trim() : "";
          try {
            if (nm && !user.name) { const r1 = await api("/api/profile/name", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: nm }) }); if (r1.ok) user.name = (await r1.json()).name; }
            const r2 = await api("/api/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accepted: true, tickers: (user.profile && user.profile.tickers) || [] }) });
            if (!r2.ok) { st.className = "gate-status err"; st.textContent = "Could not save. Try again."; return; }
            user.profile = (await r2.json()).profile; if (!user.name) user.name = user.email.split("@")[0];
          } catch (e) { st.className = "gate-status err"; st.textContent = "The server is not reachable right now."; return; }
          lists = null; ensureLists(report);
        }
        leaveGate(() => { renderGate(); renderAll(); if (!STATIC_MODE && lists) refreshAdhoc(); });
      });
    }

    const instantCopy = () => { if (!mailStatus || mailStatus.instant_login) return;           // emailed-link mode only (MU_INSTANT_LOGIN=0)
      const p = authMode === "email" && $("#login-core .au-lead"); if (p) p.textContent = "Enter your email and we send a one-time link.";
      const b = $("#login-submit span"); if (b) b.textContent = "Send my sign-in link"; };
    if (!user && !STATIC_MODE && !mailStatus) api("/api/auth/mail-status").then((r) => r.json()).then((j) => { mailStatus = j; const m = $("#gate .mail-line"); if (m) m.outerHTML = mailLine(); instantCopy(); }).catch(() => {});
    else instantCopy();
  }
  function wireGate() {
    wireAuth();
    const agree = $("#login-agree"), sub = $("#login-submit"); if (agree && sub) agree.addEventListener("change", () => { sub.disabled = !agree.checked; });
    const lf = $("#login-form");
    if (lf) lf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = $("#login-email").value.trim().toLowerCase(), st = $("#login-status"); st.className = "gate-status"; signedOutNote = false;
      if (STATIC_MODE) return;
      const ag = $("#login-agree"); if (ag && !ag.checked) { st.className = "gate-status err"; st.textContent = "Tick the box first: OneView is for information and entertainment only."; ag.focus(); return; }
      const inp = $("#login-email"); if (!inp.checkValidity() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { st.className = "gate-status err"; st.textContent = "Enter a valid email address."; inp.focus(); return; }
      const linkMode = !!(mailStatus && !mailStatus.instant_login);
      const btn = $("#login-submit"), lab = (t) => { const sp = btn && btn.querySelector("span"); if (sp) sp.textContent = t; else if (btn) btn.textContent = t; }; if (btn) { btn.disabled = true; btn.classList.add("busy"); lab(linkMode ? "Sending…" : "Signing you in…"); }
      st.textContent = linkMode ? "Sending your link…" : "";
      try {
        const res = await api("/api/auth/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, agreed: true }) });
        const j = await res.json();
        if (res.status === 409) { setAuthMode("signin", j.detail || "This account has a password. Sign in with your email and password."); const lg = $("#au-login"); if (lg) { lg.value = email; const pw = $("#au-pw"); if (pw) pw.focus(); } return; }
        if (!res.ok) { st.className = "gate-status au-status err"; st.textContent = j.detail || "The link could not be sent. Try again in a moment."; if (btn) { btn.disabled = false; btn.classList.remove("busy"); lab(linkMode ? "Send sign-in link" : "Continue"); } inp.focus(); return; }
        if (j.status === "instant" && j.token) {                   // email-only sign-in (temporary): straight in, no link
          authToken = j.token; try { localStorage.setItem("mu-token", j.token); localStorage.setItem("mu-last-active", String(Date.now())); } catch (e2) {}
          signedOutNote = false; byeDismissed = true;
          try { localStorage.setItem("mu-disc", "1"); sessionStorage.setItem("mu-disc-s", "1"); } catch (e2) {}
          await loadUser(); if (report) ensureLists(report);
          currentView = "home"; try { history.replaceState(null, "", location.pathname + location.search); } catch (e2) {}
          leaveGate(() => { renderGate(); renderAll(); if (lists) refreshAdhoc(); scrollTo(0, 0); }); return;
        }
        const core = $("#login-core"); if (core) { core.innerHTML = sentHtml(email, j); startSentTimer(j.expires_in_s || 600);
          const rs = core.querySelector("[data-resend]"); if (rs) { rs.disabled = true; setTimeout(() => { rs.disabled = false; }, 60000); rs.addEventListener("click", async () => { rs.textContent = "sending…"; try { const r2 = await api("/api/auth/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, agreed: true }) }); const j2 = await r2.json(); rs.textContent = r2.ok ? "sent again" : (j2.detail || "try later"); if (r2.ok) startSentTimer(j2.expires_in_s || 600); } catch (err) { rs.textContent = "try later"; } }); } }
      } catch (err) { st.className = "gate-status err"; st.textContent = "The server is not reachable right now. Try again in a moment."; const b2 = $("#login-submit"); if (b2) { b2.disabled = false; b2.classList.remove("busy"); const sp = b2.querySelector("span"); if (sp) sp.textContent = linkMode ? "Send my sign-in link" : "Continue"; } }
    });
    const go = $("#picks-go"); if (!go) return;
    const state = () => { const ok = $("#disc-ok").checked; const vals = [...new Set([...document.querySelectorAll("#picks .pick")].map((i) => i.value.trim().toUpperCase()).filter(Boolean))]; go.disabled = !(ok && vals.length >= 3); const st = $("#picks-status"); if (st && !st.classList.contains("err")) st.textContent = ok ? (vals.length >= 3 ? "" : `${3 - vals.length} more to go`) : "Tick the box above first"; return vals; };
    $("#disc-ok").addEventListener("change", state);
    function wirePicks() {
      document.querySelectorAll("#picks .pick").forEach((inp) => inp.addEventListener("input", () => {
        state();
        const q = inp.value.trim().toUpperCase(); const dl = $("#sym-list"); if (!dl) return;
        loadSymbols();
        dl.innerHTML = searchSymbols(q).slice(0, 8).map((r) => `<option value="${esc(r[0])}">${esc(r[1] || "")}</option>`).join("");
      }));
    }
    wirePicks();
    go.addEventListener("click", async () => {
      const vals = state(); if (vals.length < 3) return;
      const kind = "stocks";
      const st = $("#picks-status"); st.className = "gate-status"; st.textContent = "Saving…";
      const profile = { accepted_disclaimer_at: new Date().toISOString(), kind, tickers: vals.slice(0, 4) };
      if (STATIC_MODE) { user.profile = profile; try { localStorage.setItem(USER_KEY, JSON.stringify(user)); } catch (e) {} }
      else {
        try {
          const res = await api("/api/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accepted: true, kind, tickers: profile.tickers }) });
          const j = await res.json(); if (!res.ok) { st.className = "gate-status err"; st.textContent = j.detail || "Could not save."; return; }
          user.profile = j.profile;
        } catch (e) { st.className = "gate-status err"; st.textContent = "The server is not reachable right now."; return; }
      }
      applyProfile();
    });
  }
  function disclaimerBanner() { /* replaced by the right-side panel */ }
  const discAgreed = () => { try { return localStorage.getItem("mu-disc") === "1"; } catch (e) { return false; } };
  function discPanel() {
    return (discAgreed() || (user && user.profile && user.profile.accepted_disclaimer_at))
      ? `<section class="panel disc-panel agreed"><span class="disc-mini"><b>Not financial advice.</b> Data, arithmetic and model reads only. <span class="muted">Agreed</span></span></section>`
      : `<section class="panel disc-panel"><h3>Not financial advice</h3><p>Everything on this page is market data, arithmetic over that data, and model reads from typed questions. None of it is a recommendation to buy or sell anything. You trade at your own risk.</p><button class="pill-btn small" data-agree><span>I agree</span><i aria-hidden="true">${ICO.check}</i></button></section>`;
  }
  function applyProfile() {
    const picks = (user.profile && user.profile.tickers) || [];
    lists = { active: "My watchlist", lists: { "My watchlist": picks.slice() } };
    try { localStorage.setItem(LISTS_KEY, JSON.stringify(lists)); } catch (e) {}
    syncServerWatchlist();
    picks.forEach((t) => { if (!stockFor(t) && !STATIC_MODE) requestAnalysis(t); });
    renderGate(); if (currentView !== "home") currentView = "home"; renderAll();
  }
  let signedOutNote = false, byeName = "", byeDismissed = false;
  function goodbyeHtml() {
    const idle = signedOutNote === "idle";
    return `<div class="au-stage au-bye"><section class="au-card" aria-live="polite">${brandLogo(160)}
        <div class="au-body"><h1>${idle ? "Signed out for your safety" : `Goodbye${byeName ? ", " + esc(byeName) : ""}`}</h1>
        <p class="au-lead">${idle ? "You were away for more than 3 hours, so OneView signed you out." : "You are signed out. Thanks for spending time with the markets today."}</p></div>
        <button type="button" class="au-primary" data-signin-again><span>Sign in again</span><i aria-hidden="true">${AU_IC.arrow}</i></button>
      </section></div>`;
  }
  async function signOut() {
    signedOutNote = true; byeDismissed = false; closeAccount(); if (user && user.email) authEmail = user.email; byeName = user ? (user.name || String(user.email || "").split("@")[0] || "") : "";
    if (STATIC_MODE) { try { localStorage.removeItem(USER_KEY); } catch (e) {} }
    else { try { await api("/api/auth/logout", { method: "POST" }); } catch (e) {} }
    authToken = null; try { localStorage.removeItem("mu-token"); localStorage.removeItem("mu-owner-device"); } catch (e) {}
    user = null; lists = null; try { sessionStorage.removeItem("mu-disc-s"); } catch (e) {}
    if (report) { ensureLists(report); renderAll(); }        // fall back to the browser copy of the list
    renderGate();
  }

  let lastRenderedView = null;
  function renderAll() {
    const r = report;
    document.documentElement.classList.toggle("cry-on", currentView === "crypto");   // the crypto frame scrolls inside itself; the page behind stays put
    if (currentView === "charts" && lastRenderedView === "charts" && $("#tvw") && $("#tvw").dataset.key === chartKey()) { renderNav(); refreshChartsPanel(); return; }   // keep the live chart; refresh the panel only
    if (currentView === "dayzone" && lastRenderedView === "dayzone" && $("#app .dz")) { renderNav(); return; }   // the zone refreshes itself (rerenderDz); a report poll must not rebuild its chart
    if (currentView === "gex" && lastRenderedView === "gex" && $("#app .gx")) { renderNav(); return; }
    if (currentView === "crypto" && lastRenderedView === "crypto" && $("#cry-frame")) { renderNav(); return; }   // the crypto page streams by itself; a report poll must not reload it   // the map refreshes itself (rerenderGx)
    // same view re-render: do not jump to the top. Whatever scrolls (window, main, or a wrapper) keeps its place.
    const scrollers = []; for (let el = $("#app"); el; el = el.parentElement) { if (el.scrollTop > 0) scrollers.push([el, el.scrollTop]); }
    const viewEl = $("#app .view");   // the view pane is the real scroller and is rebuilt on every render
    const keepY = lastRenderedView === currentView ? { win: window.scrollY, els: scrollers, view: viewEl ? viewEl.scrollTop : 0 } : null;
    ensureLists(r); seedQuotes(r);
    destroyCharts();
    $("#session-line").textContent = r.session_label.split(",")[0] + " " + r.session_date.slice(5).replace("-", "/");
    const ms = $("#market-state"); ms.textContent = { pre: "pre-market", open: "market open", post: "after hours", closed: "closed" }[r.market_state] || r.market_state; ms.className = "badge " + r.market_state;
    $("#generated-line").textContent = `report ${r.generated_at.slice(11, 16)} ET`;
    const app = $("#app");
    renderNav();
    const tape = $("#tape"); if (tape) { const items = [...(r.indices || []).map((i) => ({ t: i.symbol, l: i.symbol, o: i })), ...(r.macro || []).map((m) => ({ t: m.symbol, l: m.label || m.symbol, o: m })), ...(r.world || []).map((w) => ({ t: w.symbol, l: w.label, o: w }))].filter((x) => isNum(qp(x.t, x.o).last));
      const row = items.map((x) => `<span class="tp"><b>${esc(x.l)}</b>${priceHtml(x.t, x.o)}</span>`).join("");
      tape.innerHTML = `<div class="tape-track">${row}${row}</div>`; tape.hidden = !items.length; }
    const ttl = $("#hud-title"), sub = $("#hud-sub");
    if (ttl) { ttl.textContent = currentView === "ticker" ? (tickerSel || "Ticker") : (PAGE_TITLES[currentView] || "Your market overview"); }
    horizonBar();
    const mini = $("#hud-mini"); if (mini) { mini.hidden = currentView !== "home"; mini.innerHTML = currentView === "home" ? heroMini(r) : ""; }
    if (sub) { sub.innerHTML = `${esc(r.session_label.split(",")[0])} ${esc(r.session_date.slice(5).replace("-", "/"))} · report ${esc(r.generated_at.slice(11, 16))} ET · <span data-qstamp>${quoteStamp()}</span>`; }
    const entering = keepY == null;                 // a real page change (not a same-page refresh): play the entry once
    app.innerHTML = viewHtml(r);
    if (entering) { app.classList.remove("view-enter"); void app.offsetWidth; app.classList.add("view-enter"); clearTimeout(app._ve); app._ve = setTimeout(() => app.classList.remove("view-enter"), 1100); }
    firstRender = false;
    if (keepY != null) { window.scrollTo(0, keepY.win); keepY.els.forEach(([el, y]) => { el.scrollTop = y; }); const nv = $("#app .view"); if (nv && keepY.view) nv.scrollTop = keepY.view; }
    lastRenderedView = currentView;
    const st = r.ai_stats;
    $("#footer").innerHTML = `<div class="foot">Prices: Yahoo Finance, 15-minute delayed · change is versus the prior close · report built ${r.generated_at.slice(11, 16)} ET${r.ai_enabled ? "" : " · model reads off this build"} · OneView is information, not advice.</div>`;
    mountCharts();
    if (currentView === "charts") mountTv();
    if (currentView === "watch") wlChartMount(); else wlChartKill();
    if (currentView === "dayzone") dzMount(); else dzKill();
    if (currentView === "gex") gxMount(); else gxKill();
    wireStocks();
    if (currentView === "home" || currentView === "liveview") jumpToBrief();
  }

  // ======================= THE PULSE: the market in ten seconds =======================
  // Everything here is arithmetic on data already in the report (prices, averages, ATR, flows, the
  // model's tone read, the StockTwits crowd). Nothing is a forecast; the scenarios are "if this, then that".
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const scoreOn = (x, lo, hi) => (isNum(x) ? Math.round(clamp01((x - lo) / (hi - lo)) * 100) : null);
  const macroOf = (r, sym) => (r.macro || []).find((m) => m.symbol === sym);
  const idxOf = (r, sym) => (r.indices || []).find((i) => i.symbol === sym);
  const gaugeOf = (r, key) => (((r.flows || {}).gauges) || []).find((g) => g.key === key);
  let pulseSym = "SPY", pulsePeriod = "1d";
  const PULSE_BANDS = [[0, 25, "Fear", "down"], [25, 45, "Nervous", "warn"], [45, 56, "Neutral", "flat"], [56, 76, "Confident", "up"], [76, 101, "FOMO", "up"]];
  const bandOf = (s) => PULSE_BANDS.find(([lo, hi]) => s >= lo && s < hi) || PULSE_BANDS[2];
  const rsiWord = (x) => (!isNum(x) ? "" : x < 35 ? "oversold" : x < 45 ? "weak" : x < 60 ? "steady" : x < 70 ? "strong" : "overheated");
  const vixWord = (x) => (!isNum(x) ? "" : x < 15 ? "calm" : x < 20 ? "normal" : x < 30 ? "nervous" : "panic");
  function pulseInputs(r) {
    const spy = idxOf(r, "SPY"), t = (spy && spy.technicals) || {};
    const out = [];
    const above = [t.above_sma20, t.above_sma50, t.above_sma200].filter((x) => x === true).length;
    if (spy) out.push({ k: "Trend", s: Math.round(above / 3 * 100), v: `${above} of 3`, note: `S&P 500 is above ${above} of its 3 key averages (20, 50 and 200 day)` });
    if (isNum(t.rsi14)) out.push({ k: "Momentum", s: scoreOn(t.rsi14, 30, 70), v: `RSI ${fnum(t.rsi14, 0)}`, note: `14-day RSI ${fnum(t.rsi14, 0)}: ${rsiWord(t.rsi14)}. Under 30 is washed out, over 70 is overheated` });
    const vix = macroOf(r, "^VIX"); const vl = vix ? qp("^VIX", vix).last : null;
    if (isNum(vl)) out.push({ k: "Fear gauge", s: scoreOn(vl, 30, 12), v: `VIX ${fnum(vl, 1)}`, note: `VIX ${fnum(vl, 1)}: ${vixWord(vl)}. Under 15 is calm, over 30 is panic` });
    const br = gaugeOf(r, "breadth");
    if (br && isNum(br.chg_1m)) out.push({ k: "Breadth", s: scoreOn(br.chg_1m, -5, 5), v: fpct(br.chg_1m, 1), note: br.chg_1m < 0 ? "The average stock is lagging the S&P over the month: a few giants are doing the lifting" : "The average stock is keeping up with the S&P: the rally is broad" });
    const ap = ["credit", "size", "offense"].map((k) => gaugeOf(r, k)).filter((g) => g && isNum(g.chg_1m));
    if (ap.length) { const m = ap.reduce((a, g) => a + g.chg_1m, 0) / ap.length; out.push({ k: "Risk appetite", s: scoreOn(m, -5, 5), v: fpct(m, 1), note: "Junk bonds vs Treasuries, small vs large caps, and discretionary vs staples over one month" }); }
    const tp = ((r.regime || {}).tone || {}).probabilities;
    if (tp) { const d = (tp.risk_on || 0) - (tp.risk_off || 0); out.push({ k: "Model read", s: Math.round(50 + 50 * d), v: pretty(r.regime.tone.choice).replace(/^./, (c) => c.toUpperCase()), note: "OneView's read of futures, the fear gauge, rates and headlines" }); }
    const pl = prosSnap && prosSnap.status === "ok" && ((prosSnap.consensus || {}).tickers || []).find((x) => x.sym === "SPY");
    if (pl && isNum(pl.lean) && pl.bull + pl.bear >= 3) out.push({ k: "Top traders", s: Math.round(pl.lean * 100), v: `${pl.bull}↑ ${pl.bear}↓`, note: "Calls on SPY in the last 72 hours from the StockTwits traders with a measured 70%+ hit rate, weighted by their records" });
    const cm = crowd && crowd.status === "ok" && (crowd.moods || {}).SPY;
    const ct = crowd && crowd.status === "ok" && (crowd.talk || {}).SPY;
    if (ct && ct.last50 && isNum(ct.last50.share)) out.push({ k: "Crowd now", s: ct.last50.share, v: `${ct.last50.bull}↑ ${ct.last50.bear}↓`, note: "The latest tagged StockTwits posts on SPY: share that are bullish. A crowd at an extreme is a crowding warning, not a signal" });
    else if (cm && isNum(cm.score)) out.push({ k: "Crowd", s: Math.round(cm.score), v: `${Math.round(cm.score)}/100`, note: "StockTwits mood on SPY versus its normal (50 = normal). Extremes are a crowding warning, not a signal" });
    return out.filter((x) => isNum(x.s));
  }
  // A segmented meter: five zones along an arc, the current zone lit, a marker riding the arc to the score.
  const MOOD_ZONES = [[0, 25, "Fear", tok("fall-400")], [25, 45, "Nervous", tok("ember-400")], [45, 56, "Neutral", tok("zinc-300")], [56, 76, "Confident", tok("rise-300")], [76, 100, "FOMO", tok("rise-400")]];
  function moodMeter(score) {
    const cx = 130, cy = 124, R = 100, W = 16;
    const pt = (v, rad) => { const t = Math.PI * (1 - v / 100); return [cx + rad * Math.cos(t), cy - rad * Math.sin(t)]; };
    const arc = (v1, v2, rad) => { const [x1, y1] = pt(v1, rad), [x2, y2] = pt(v2, rad); return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${rad} ${rad} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`; };
    const zone = MOOD_ZONES.find(([lo, hi]) => score >= lo && score < hi) || MOOD_ZONES[MOOD_ZONES.length - 1];
    const gap = 0.9;
    const segs = MOOD_ZONES.map(([lo, hi, name, col]) => { const on = zone[2] === name;
      return `<path d="${arc(lo + (lo ? gap : 0), hi - (hi < 100 ? gap : 0), R)}" class="mm-seg ${on ? "on" : ""}" stroke="${col}"/>`; }).join("");
    const ticks = [0, 25, 50, 75, 100].map((v) => { const [x1, y1] = pt(v, R - W / 2 - 6), [x2, y2] = pt(v, R - W / 2 - 11); return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="mm-tick"/>`; }).join("");
    const labels = "";
    const [kx, ky] = pt(0, R);                         // the marker starts at 0 and turns to the score
    const deg = (score / 100) * 180;
    return `<div class="mm" style="--mm:${zone[3]}">
      <svg viewBox="16 12 228 124" role="img" aria-label="Market mood ${score} out of 100: ${zone[2]}">
        <path d="${arc(0, 100, R)}" class="mm-track"/>
        ${segs}${ticks}${labels}
        <g class="mm-knob" style="--deg:${deg}deg;transform-origin:${cx}px ${cy}px">
          <circle cx="${kx}" cy="${ky}" r="13" class="mm-knob-o"/><circle cx="${kx}" cy="${ky}" r="6" class="mm-knob-i"/>
        </g>
      </svg>
      <div class="mm-read"><b>${score}</b><span>${zone[2]}</span><i>out of 100</i></div>
      <div class="mm-scale">${MOOD_ZONES.map(([lo, hi, name, col]) => `<span class="${zone[2] === name ? "on" : ""}" style="--c:${col}"><i></i>${name}</span>`).join("")}</div>
    </div>`;
  }
  function pulseGauge(r) {
    const ins = pulseInputs(r); if (!ins.length) return "";
    const score = Math.round(ins.reduce((a, x) => a + x.s, 0) / ins.length); const [, , word, bc] = bandOf(score);
    const bars = ins.map((x) => { const b = bandOf(x.s); return `<li title="${esc(x.note)}"><span class="pg-k">${esc(x.k)}</span><span class="pg-bar"><i class="${b[3]}" style="width:${Math.max(4, x.s)}%"></i></span><span class="pg-v">${esc(x.v)}</span></li>`; }).join("");
    return `<article class="pz pz-gauge" data-pz="gauge">
      <div class="pz-h"><span class="pz-eye">Market mood</span><span class="pz-hint" title="The average of the bars below, each scored 0 (fear) to 100 (FOMO). Hover a bar to see what it measures. A mood, not a forecast.">what's this?</span></div>
      ${moodMeter(score)}
      <ul class="pg-list">${bars}</ul>
    </article>`;
  }
  function areaSpark(values, cl, id) {
    const v = (values || []).filter(isNum); if (v.length < 2) return "";
    const w = 200, h = 56, lo = Math.min(...v), hi = Math.max(...v), rg = hi - lo || 1;
    const pts = v.map((x, i) => [(i / (v.length - 1)) * w, h - 4 - ((x - lo) / rg) * (h - 10)]);
    const line = pts.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ");
    return `<svg class="aspark ${cl}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".32"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><polygon points="0,${h} ${line} ${w},${h}" fill="url(#${id})"/><polyline points="${line}"/></svg>`;
  }
  const IDX_NAMES = { SPY: "S&P 500", QQQ: "Nasdaq 100", IWM: "Small caps", DIA: "Dow 30" };
  function pulseIndexes(r) {
    const tiles = ["SPY", "QQQ", "IWM", "DIA"].map((sym) => { const x = idxOf(r, sym); if (!x) return ""; const t = x.technicals || {};
      const closes = (x.ohlc || []).slice(-30).map((c) => c.c); const m1 = closes.length > 1 ? (closes[closes.length - 1] / closes[0] - 1) * 100 : null;
      const q = qp(sym, x); const pos = isNum(t.hi52) && isNum(t.lo52) && isNum(q.last) ? clamp01((q.last - t.lo52) / (t.hi52 - t.lo52)) : null;
      const tr = t.above_sma50 && t.above_sma200 ? ["Uptrend", "up"] : !t.above_sma50 && !t.above_sma200 ? ["Downtrend", "down"] : ["Mixed trend", "warn"];
      return `<div class="pi-tile" data-ticker-page="${sym}" role="button" tabindex="0">
        <div class="pi-top"><span><b>${sym}</b><i>${IDX_NAMES[sym]}</i></span><span class="pi-chip ${tr[1]}">${tr[0]}</span></div>
        <div class="pi-px">${priceHtml(sym, x)}</div>
        ${areaSpark(closes, cls(m1), "pa" + sym)}
        <div class="pi-foot"><span>30 days <b class="${cls(m1)}">${fpct(m1, 1)}</b></span>${pos != null ? `<span class="pi-52" title="Where the price sits between its 52-week low and high"><i style="left:${(pos * 100).toFixed(1)}%"></i></span><span>${isNum(t.pct_from_hi52) ? (t.pct_from_hi52 > -0.5 ? "at the 52-wk high" : fpct(t.pct_from_hi52, 1) + " from high") : ""}</span>` : ""}</div>
      </div>`; }).join("");
    return `<article class="pz pz-idx" data-pz="idx"><div class="pz-h"><span class="pz-eye">The big four</span><span class="pz-hint">tap one for its page</span></div><div class="pi-grid">${tiles}</div></article>`;
  }
  function levelsFor(r, sym) {
    const x = idxOf(r, sym); if (!x) return null; const t = x.technicals || {}, pa = x.price_action || {};
    const last = qp(sym, x).last; const atr = t.atr14; if (!isNum(last) || !isNum(atr)) return null;
    const bi = brief && brief.briefs && brief.briefs.morning && (brief.briefs.morning.indexes || {})[sym];
    let S = bi && isNum(bi.nearest_support) && bi.nearest_support < last ? bi.nearest_support : null;
    let R = bi && isNum(bi.nearest_resistance) && bi.nearest_resistance > last ? bi.nearest_resistance : null;
    const highs = (pa.swing_highs || []).map((p) => p.v).filter(isNum), lows = (pa.swing_lows || []).map((p) => p.v).filter(isNum);
    if (R == null) { const a = highs.filter((v) => v > last); R = a.length ? Math.min(...a) : (isNum(t.hi52) && t.hi52 > last + atr * 0.25 ? t.hi52 : last + atr * 1.5); }
    if (S == null) { const b = lows.filter((v) => v < last); S = b.length ? Math.max(...b) : (isNum(t.sma20) && t.sma20 < last ? t.sma20 : last - atr * 1.5); }
    const upNext = [...highs.filter((v) => v > R + atr * 0.2), isNum(t.hi52) && t.hi52 > R + atr * 0.2 ? t.hi52 : null].filter(isNum);
    const up2 = upNext.length ? Math.min(...upNext) : R + atr;
    const dnNext = [...lows.filter((v) => v < S - atr * 0.2), isNum(t.sma50) && t.sma50 < S - atr * 0.2 ? t.sma50 : null].filter(isNum);
    const dn2 = dnNext.length ? Math.max(...dnNext) : S - atr;
    const trend = t.above_sma50 && t.above_sma200 ? "up" : !t.above_sma50 && !t.above_sma200 ? "down" : "mixed";
    return { sym, last, atr, S, R, up2, dn2, trend, sma50: t.sma50, atrPct: t.atr_pct };
  }
  function pulseLevels(r) {
    const L = levelsFor(r, pulseSym) || levelsFor(r, (pulseSym = "SPY")); if (!L) return "";
    const lo = Math.min(L.dn2, L.last - L.atr) , hi = Math.max(L.up2, L.last + L.atr); const pad = (hi - lo) * 0.06; const a = lo - pad, b = hi + pad;
    const at = (v) => (((v - a) / (b - a)) * 100).toFixed(2) + "%";
    const gap = (u, v) => Math.abs(u - v) / (b - a) * 100;          // in track percent: under ~9 the two labels would touch
    const tightDn = gap(L.dn2, L.S) < 9 ? " tight" : "", tightUp = gap(L.up2, L.R) < 9 ? " tight" : "";
    const pct = (v) => fpct((v / L.last - 1) * 100, 1);
    const inRange = clamp01((L.last - L.S) / (L.R - L.S));
    const where = inRange > 0.66 ? "closer to the ceiling" : inRange < 0.34 ? "closer to the floor" : "in the middle of the box";
    const seg = ["SPY", "QQQ", "IWM"].map((s) => `<button type="button" class="${s === pulseSym ? "on" : ""}" data-pulse-sym="${s}">${s}</button>`).join("");
    const lean = (k) => (L.trend === k ? `<em class="pl-lean">with the trend</em>` : "");
    return `<article class="pz pz-levels" data-pz="levels">
      <div class="pz-h"><span class="pz-eye">${hico("next")}What could happen next</span><div class="pz-seg" role="tablist">${seg}</div></div>
      <p class="pl-lede"><b>${L.sym} ${fnum(L.last)}</b> is ${where}. A normal day moves it about <b>±${fnum(L.atr)}</b> (${fnum(L.atrPct, 1)}%).</p>
      <div class="pl-track" aria-hidden="true">
        <span class="pl-zone" style="left:${at(L.S)};width:calc(${at(L.R)} - ${at(L.S)})"></span>
        <span class="pl-atr" style="left:${at(L.last - L.atr)};width:calc(${at(L.last + L.atr)} - ${at(L.last - L.atr)})"></span>
        <span class="pl-mk dn2${tightDn}" style="left:${at(L.dn2)}"><i></i><b>${fnum(L.dn2)}</b></span>
        <span class="pl-mk s" style="left:${at(L.S)}"><i></i><b>${fnum(L.S)}</b><em>floor</em></span>
        <span class="pl-mk px" style="left:${at(L.last)}"><i></i><em>now ${fnum(L.last)}</em></span>
        <span class="pl-mk r" style="left:${at(L.R)}"><i></i><b>${fnum(L.R)}</b><em>ceiling</em></span>
        <span class="pl-mk up2${tightUp}" style="left:${at(L.up2)}"><i></i><b>${fnum(L.up2)}</b></span>
      </div>
      <div class="pl-legend"><span><i class="z"></i>the box</span><span><i class="a"></i>a normal day's move</span></div>
      <ol class="pl-scen">
        <li class="up"><span class="pl-if">Breaks above <b>${fnum(L.R)}</b> <small>${pct(L.R)}</small></span><span class="pl-then">Buyers take over. Next stop <b>${fnum(L.up2)}</b> ${lean("up")}</span></li>
        <li class="flat"><span class="pl-if">Stays between <b>${fnum(L.S)}</b> and <b>${fnum(L.R)}</b></span><span class="pl-then">Chop. Bounces off both edges, no real trend ${L.trend === "mixed" ? `<em class="pl-lean">trend is mixed</em>` : ""}</span></li>
        <li class="down"><span class="pl-if">Drops below <b>${fnum(L.S)}</b> <small>${pct(L.S)}</small></span><span class="pl-then">Sellers take over. Next floor <b>${fnum(L.dn2)}</b> ${lean("down")}</span></li>
      </ol>
      <div class="pz-foot">Levels are recent swing highs and lows. "If this, then that", not a prediction.</div>
    </article>`;
  }
  const VITALS = [
    ["^VIX", "Fear gauge", (q) => vixWord(q.last), (q) => (q.last >= 20 ? "warn" : "up")],
    ["^TNX", "10-yr yield", (q) => (q.chg > 0 ? "rising" : q.chg < 0 ? "easing" : "flat"), (q) => (q.chg > 0 ? "down" : q.chg < 0 ? "up" : "flat")],
    ["DX-Y.NYB", "US dollar", (q) => (q.chg > 0 ? "stronger" : q.chg < 0 ? "weaker" : "flat"), () => "flat"],
    ["CL=F", "Oil", (q) => (q.chg > 0 ? "inflation risk" : q.chg < 0 ? "relief" : "flat"), (q) => (q.chg > 0 ? "warn" : "flat")],
    ["GC=F", "Gold", (q) => (q.chg > 0 ? "safety bid" : q.chg < 0 ? "fear fading" : "flat"), () => "flat"],
    ["BTC-USD", "Bitcoin", (q) => (q.chg > 0 ? "risk-on" : q.chg < 0 ? "cooling" : "flat"), (q) => cls(q.chg)],
  ];
  function pulseVitals(r) {
    const tiles = VITALS.map(([sym, label, word, tone]) => { const m = macroOf(r, sym); if (!m) return ""; const q = qp(sym, m);
      return `<div class="pv-tile"><div class="pv-h"><span class="ovk-l">${vico(sym)}${label}</span><em class="${tone(q)}">${esc(word(q))}</em></div><div class="pv-px">${priceHtml(sym, m)}</div>${spark(m.spark, cls(q.chg))}</div>`; }).join("");
    return `<article class="pz pz-vitals" data-pz="vitals"><div class="pz-h"><span class="pz-eye">Vital signs</span><span class="pz-hint">the things that move everything</span></div><div class="pv-grid">${tiles}</div></article>`;
  }
  function pulseSectors(r) {
    const key = { "1d": "chg_1d", "1w": "chg_5d", "1m": "chg_1m" }[pulsePeriod];
    const rows = industryRows(r).map((x) => ({ ...x, v: pulsePeriod === "1d" ? qp(x.symbol, { chg_pct: x.chg_1d, last: x.last }).chg : x[key] })).filter((x) => isNum(x.v)).sort((a, b) => b.v - a.v);
    if (!rows.length) return "";
    const mx = Math.max(0.5, ...rows.map((x) => Math.abs(x.v)));
    const bars = rows.map((x) => { const w = (Math.abs(x.v) / mx) * 50; return `<li><span class="ps-l">${secIco(x.label)}<span>${esc(x.label)}</span></span><span class="ps-bar"><i class="${cls(x.v)}" style="${x.v >= 0 ? `left:50%` : `right:50%`};width:${w.toFixed(1)}%"></i></span><span class="ps-v ${cls(x.v)}">${fpct(x.v, 1)}</span></li>`; }).join("");
    const seg = [["1d", "Today"], ["1w", "Week"], ["1m", "Month"]].map(([k, l]) => `<button type="button" class="${k === pulsePeriod ? "on" : ""}" data-pulse-period="${k}">${l}</button>`).join("");
    const top = rows[0], bot = rows[rows.length - 1];
    return `<article class="pz pz-sectors" data-pz="sectors"><div class="pz-h"><span class="pz-eye">${hico("flow")}Where the money went</span><div class="pz-seg">${seg}</div></div>
      <p class="pl-lede"><b class="${cls(top.v)}">${esc(top.label)}</b> led, <b class="${cls(bot.v)}">${esc(bot.label)}</b> lagged.</p><ul class="ps-list">${bars}</ul></article>`;
  }
  const RADAR = { breadth: ["More stocks joining in", "Only the giants carrying it"], size: ["Small caps winning", "Big caps preferred"], offense: ["Offense over defense", "Defense over offense"], credit: ["Bond market relaxed", "Bond market nervous"], growth: ["Growth beating fear", "Fear beating growth"], semis: ["Chips ahead of the market this month", "Chips behind the market this month"] };
  function pulseRadar(r) {
    const gs = (((r.flows || {}).gauges) || []);
    const items = gs.map((g) => { if (g.key === "vixterm") { if (!isNum(g.value)) return ""; const st = g.value > 1; return `<li class="${st ? "down" : "up"}"><span class="pr-ar">${st ? "!" : ICO.check}</span><span><b>${st ? "Short-term stress" : "No short-term stress"}</b><i>VIX vs 3-month VIX ${fnum(g.value, 2)}</i></span></li>`; }
      const t = RADAR[g.key]; if (!t || !isNum(g.chg_1m)) return ""; const up = g.chg_1m >= 0; const good = up;
      return `<li class="${good ? "up" : "down"}"><span class="pr-ar">${up ? "▲" : "▼"}</span><span><b>${t[up ? 0 : 1]}</b><i>${esc(g.label)} · ${fpct(g.chg_1m, 1)} in a month</i></span></li>`; }).join("");
    if (!items) return "";
    return `<article class="pz pz-radar" data-pz="radar"><div class="pz-h"><span class="pz-eye">Risk radar</span><span class="pz-hint">green = risk-on</span></div><ul class="pr-list">${items}</ul></article>`;
  }
  function pulseHeat(r) {
    const list = activeList(); if (!list.length) return "";
    const tiles = list.map((t) => { const s = (r.stocks || []).find((x) => x.ticker === t); const q = qp(t, s); const v = s ? verdictFor(s) : null;
      const ch = isNum(q.chg) && Math.abs(q.chg) < 0.05 ? 0 : q.chg;       // no "-0.0%": a move that rounds to nothing is flat
      const k = isNum(ch) ? Math.min(1, Math.abs(ch) / 4) : 0; const c = cls(ch);
      return `<button type="button" class="ph-tile ${c}" style="--k:${(0.12 + k * 0.6).toFixed(2)}" data-ticker-page="${esc(t)}"><b>${tlogo(t, "sm")}${esc(t)}</b><span class="ph-chg">${isNum(ch) && ch === 0 ? "0.0%" : fpct(ch, 1)}</span>${v ? `<em>${esc(v.word)}</em>` : ""}</button>`; }).join("");
    const ups = list.filter((t) => { const s = (r.stocks || []).find((x) => x.ticker === t); return (qp(t, s).chg || 0) > 0; }).length;
    return `<article class="pz pz-heat" data-pz="heat"><div class="pz-h"><span class="pz-eye">Your watchlist · ${esc(lists.active)}</span><span class="pz-hint">${ups} of ${list.length} green · colour = size of the move</span></div><div class="ph-grid">${tiles}</div></article>`;
  }
  function pulseLine(r) {
    const spy = idxOf(r, "SPY"); const q = spy ? qp("SPY", spy) : {}; const tone = ((r.regime || {}).tone || {}).choice;
    const mv = isNum(q.chg) ? (Math.abs(q.chg) < 0.15 ? "went nowhere" : q.chg > 0 ? `rose ${fpct(q.chg, 1)}` : `fell ${fpct(Math.abs(q.chg), 1, false)}`) : "";
    const day = r.market_state === "open" ? "today" : "last session";
    return `The S&P 500 ${mv} ${day}. ${tone && EX.tone[tone] ? esc(EX.tone[tone]) : ""}`;
  }
  // Market NOW: a ring counting down to the next data refresh (the server's own schedule; the page picks up the new
  // build within 15 seconds of it finishing).
  let mkNextAt = 0, mkBuilding = false;
  const MK_R = 17, MK_C = 2 * Math.PI * MK_R;
  function mkState() {
    if (mkBuilding) return { txt: "now", sub: "refreshing", frac: 1 };
    const at = mkNextAt || nextRefreshAt; if (!at) return { txt: "--:--", sub: "next refresh", frac: 0 };
    const left = Math.max(0, at - Date.now()); const total = (marketStateNow() === "open" || marketStateNow() === "pre") ? 600000 : 14400000;
    const s = Math.round(left / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return { txt: left <= 0 ? "now" : h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`, sub: left <= 0 ? "refreshing" : "next refresh", frac: Math.min(1, Math.max(0, 1 - left / total)) };
  }
  function mkTimer() {
    const t = mkState();
    return `<div class="mk-timer${t.sub === "refreshing" ? " busy" : ""}" data-mk-timer role="timer" aria-label="Next data refresh in ${t.txt}"><svg viewBox="0 0 40 40" aria-hidden="true"><circle class="mk-trk" cx="20" cy="20" r="${MK_R}"/><circle class="mk-arc" cx="20" cy="20" r="${MK_R}" stroke-dasharray="${MK_C.toFixed(2)}" stroke-dashoffset="${(MK_C * (1 - t.frac)).toFixed(2)}"/></svg><span class="mk-t"><b>${t.txt}</b><i>${t.sub}</i></span></div>`;
  }
  setInterval(() => { const el = document.querySelector("[data-mk-timer]"); if (!el) return; const t = mkState();
    el.classList.toggle("busy", t.sub === "refreshing"); el.setAttribute("aria-label", `Next data refresh in ${t.txt}`);
    el.querySelector(".mk-t b").textContent = t.txt; el.querySelector(".mk-t i").textContent = t.sub;
    el.querySelector(".mk-arc").setAttribute("stroke-dashoffset", (MK_C * (1 - t.frac)).toFixed(2)); }, 1000);
  // Market NOW: the money on the line, from Kalshi and Polymarket, in one strip under the title
  function mkBets() {
    const m = oddsSnap && oddsSnap.market;
    if (!m) return STATIC_MODE ? "" : `<div class="mkb" data-mk-bets><span class="mkb-h">Money on the line</span><span class="mkb-wait">Reading Kalshi and Polymarket…</span></div>`;
    const tone = (p) => (p >= 0.55 ? "up" : p <= 0.45 ? "down" : "flat");
    const fedTone = (l) => (/increase|hike/i.test(l) ? "down" : /decrease|cut/i.test(l) ? "up" : "flat");
    const chip = (q, p, what, src, vol, c) => !isNum(p) ? "" : `<button type="button" class="mkb-c" data-jump=".odds" title="${esc(q)}: ${pc(p)} · ${esc(src)}${vol ? " · " + usd(vol) + " traded" : ""}">
      <span class="mkb-q">${q}</span><span class="mkb-v"><b class="${c}">${pc(p)}</b><em>${what}</em></span><span class="mkb-bar"><i class="${c}" style="width:${Math.round(p * 100)}%"></i></span><span class="mkb-s"><i class="src-${src.toLowerCase()}">${src}</i>${vol ? usd(vol) : ""}</span></button>`;
    const fed = m.fed, top = fed && fed.options && fed.options[0];
    const when = fed ? (fed.title.match(/in\s+(\w+)/i) || [])[1] : "";
    const out = [
      top ? chip(`Fed${when ? " · " + esc(when) : ""}`, top.p, esc(top.label.toLowerCase()), "Polymarket", fed.volume, fedTone(top.label)) : "",
      m.spx_close ? chip("S&amp;P 500 next close", m.spx_close.p_above_spot, "above " + fnum(m.spx_close.spot, 0) + " (now)", "Kalshi", m.spx_close.volume, tone(m.spx_close.p_above_spot)) : "",
      m.ndx_close ? chip("Nasdaq-100 next close", m.ndx_close.p_above_spot, "above " + fnum(m.ndx_close.spot, 0) + " (now)", "Kalshi", m.ndx_close.volume, tone(m.ndx_close.p_above_spot)) : "",
      m.recession ? chip("US recession in 2026", m.recession.p, "yes", "Polymarket", m.recession.volume, m.recession.p >= 0.3 ? "down" : "up") : "",
      m.spx_year && m.spx_year.up && m.spx_year.up[0] ? chip(`S&amp;P 500 hits ${fnum(m.spx_year.up[0].k, 0)}`, m.spx_year.up[0].p, "by December", "Polymarket", m.spx_year.volume, "flat") : "",
    ].join("");
    return out ? `<div class="mkb" data-mk-bets><span class="mkb-h">Money on the line <i>Kalshi · Polymarket</i></span><div class="mkb-row">${out}</div></div>` : "";
  }
  // ---------------------------------------------------------------- Calm or Jumpy? (options map, every 10 minutes)
  // Dealer gamma and put/call for ES, NQ and SPY in plain words: above the flip line dealers' hedging softens moves,
  // below it hedging makes them bigger. Server: gamma.py via /api/gamma; no model calls.
  let gammaSnap = null, gammaRecv = 0;
  async function pollGamma() {
    if (STATIC_MODE) return;
    try { const res = await api("/api/gamma", { cache: "no-store" }); if (!res.ok) return; const j = await res.json(); if (j.status !== "ok") { setTimeout(pollGamma, 20000); return; }
      const changed = !gammaSnap || gammaSnap.at !== j.at; gammaSnap = j; gammaRecv = Date.now();
      if (changed && currentView === "home" && report) { const el = $("[data-cj]"); const tmp = document.createElement("div"); tmp.innerHTML = secCalm(); if (el && tmp.firstElementChild) el.replaceWith(tmp.firstElementChild); else if (!el && tmp.firstElementChild) { const h = $(".pulse .pulse-head"); if (h) h.insertAdjacentElement("afterend", tmp.firstElementChild); }  ovSwap("[data-ov-swing]", ovSwingCard()); ovSwap(".ov-take", ovTakeaway(report)); } } catch (e) { /* server restarting */ }
  }
  const CJ_MOOD = { greed: ["Greedy", "very few puts: call buyers are crowding in", "down"], calls: ["Calls leading", "more call buying than usual here", "up"], normal: ["Normal", "the usual mix of hedging and betting", "flat"], hedging: ["Extra hedging", "more puts than usual: protection is being bought", "warn"], fear: ["Fearful", "puts are piling in", "down"] };
  const cjNum = (x, key) => (isNum(x) ? fnum(x, key === "SPY" ? 2 : 0) : "n/a");
  const cjAbs = (v, key) => fnum(Math.abs(v), key === "SPY" ? 2 : 0);
  const cjGap = (v, p) => { if (!isNum(v) || !isNum(p.price)) return ""; const k = v - p.price; return `${k >= 0 ? "+" : "−"}${cjAbs(k, p.key)}`; };
  const cjZone = (p) => (p.above_flip === true || (p.above_flip == null && p.regime === "positive") ? "calm" : "jumpy");
  const cjUnit = (p) => (p.key === "SPY" ? "" : " pts");
  // The plain-English line under each road: where price is against the line, and the nearest level in its path.
  function cjSay(p) {
    if (!isNum(p.flip) || !isNum(p.price)) return cjZone(p) === "calm" ? "Dealers' hedging is cushioning moves right now." : "Dealers' hedging can make moves bigger right now.";
    const d = p.price - p.flip, u = cjUnit(p);
    if (d >= 0) return `<b>${cjAbs(d, p.key)}${u} above the line.</b> While it holds above ${cjNum(p.flip, p.key)}, dips tend to get bought and pops sold.${isNum(p.call_wall) ? ` Ceiling ahead at ${cjNum(p.call_wall, p.key)}.` : ""}`;
    return `<b>${cjAbs(d, p.key)}${u} below the line.</b> Swings can run either way until it gets back above ${cjNum(p.flip, p.key)}.${isNum(p.put_wall) ? ` Floor below at ${cjNum(p.put_wall, p.key)}.` : ""}`;
  }
  // the road: jumpy stretch drawn as a jagged line, calm stretch as a smooth wave, a "now" pin, flags for the levels
  function cjRoad(p) {
    const pts = [p.put_wall, p.flip, p.call_wall, p.price].filter(isNum); if (pts.length < 2) return '<div class="cj-road muted">Levels did not load.</div>';
    let lo = Math.min(...pts), hi = Math.max(...pts); const pad = Math.max((hi - lo) * 0.14, p.price * 0.001); lo -= pad; hi += pad;
    const x = (v) => Math.max(1, Math.min(99, (v - lo) / (hi - lo) * 100));
    const fx = isNum(p.flip) ? x(p.flip) : (cjZone(p) === "calm" ? 0 : 100);
    // labels hang toward the middle of the road so the outer ones never run past its ends
    const flag = (v, k, label) => { if (!isNum(v)) return ""; const at = x(v); const side = at > 62 ? "to-l" : at < 38 ? "to-r" : "mid";
      return `<span class="cj-flag ${k} ${side}" style="left:${at.toFixed(2)}%"><i></i><em>${label}<b class="mono">${cjNum(v, p.key)}</b></em></span>`; };
    return `<div class="cj-road" role="img" aria-label="${esc(p.key)} at ${cjNum(p.price, p.key)}. Floor ${cjNum(p.put_wall, p.key)}, line ${cjNum(p.flip, p.key)}, ceiling ${cjNum(p.call_wall, p.key)}.">
      <div class="cj-lane"><span class="cj-z jumpy" style="width:${fx.toFixed(2)}%"></span><span class="cj-z calm" style="left:${fx.toFixed(2)}%;width:${(100 - fx).toFixed(2)}%"></span>
        ${isNum(p.flip) ? `<span class="cj-gate" style="left:${fx.toFixed(2)}%"></span>` : ""}
        <span class="cj-now ${cjZone(p)}" style="left:${x(p.price).toFixed(2)}%"><em class="mono">${cjNum(p.price, p.key)}</em><i></i></span></div>
      <div class="cj-flags">${flag(p.put_wall, "floor", "Floor")}${flag(p.flip, "line", "Line")}${flag(p.call_wall, "ceil", "Ceiling")}</div></div>`;
  }
  function cjMeter(p) {
    if (!isNum(p.pc_volume)) return '<div class="cj-pc muted">No put/call volume yet.</div>';
    const [vl, lo, hi, vh] = p.pc_band, min = 0.4, max = 2.6; const at = (v) => Math.max(0, Math.min(100, (v - min) / (max - min) * 100));
    const m = CJ_MOOD[p.pc_mood] || CJ_MOOD.normal;
    const segs = [[min, vl, "greed"], [vl, lo, "calls"], [lo, hi, "normal"], [hi, vh, "hedging"], [vh, max, "fear"]].map(([a, b, k]) => `<span class="cj-seg ${k}" style="width:${(at(b) - at(a)).toFixed(2)}%"></span>`).join("");
    const hist = ((gammaSnap && gammaSnap.history) || []).map((h) => h[p.key] && h[p.key].pc).filter(isNum);
    const trail = hist.length >= 3 ? (() => { const w = 56, h = 14, a = Math.min(...hist), b = Math.max(...hist); const pts = hist.map((v, i) => `${(i / (hist.length - 1) * w).toFixed(1)},${(h - 2 - (v - a) / ((b - a) || 1) * (h - 4)).toFixed(1)}`).join(" ");
      return `<svg class="cj-trail" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-label="Today: ${hist.map((v) => v.toFixed(2)).join(", ")}"><polyline points="${pts}"/></svg>`; })() : "";
    return `<div class="cj-pc" title="${esc(m[1])}. Usual range here: ${lo} to ${hi}.">
      <div class="cj-pc-k">Puts vs calls</div>
      <div class="cj-pc-h"><b class="mono">${p.pc_volume.toFixed(2)}</b><span class="cj-mood ${m[2]}">${m[0]}</span>${trail}</div>
      <div class="cj-bar">${segs}<i class="cj-needle" style="left:${at(p.pc_volume).toFixed(1)}%"></i></div>
      <div class="cj-pc-s"><span>calls</span><span>usual ${lo} to ${hi}</span><span>puts</span></div></div>`;
  }
  function cjRow(p, i) {
    const z = cjZone(p);
    return `<li class="cj-row ${z}${p.stale ? " stale" : ""}" style="--i:${i}">
      <div class="cj-id"><div class="cj-mkt"><b class="cj-k">${esc(p.key)}</b><span class="cj-n">${esc(p.name)}</span></div>
        <div class="cj-px-c"><b class="mono">${cjNum(p.price, p.key)}</b>${isNum(p.chg_pct) ? `<span class="delta ${cls(p.chg_pct)}">${fpct(p.chg_pct, 2)}</span>` : ""}</div>
        <span class="cj-badge ${z}"><svg viewBox="0 0 24 12" aria-hidden="true">${z === "calm" ? '<path d="M1 6c3.5-4.5 7.5-4.5 11 0s7.5 4.5 11 0"/>' : '<path d="M1 9l3.5-6 3.5 6 3.5-6 3.5 6 3.5-6 3.5 6"/>'}</svg>${z === "calm" ? "Calm" : "Jumpy"}</span></div>
      <div class="cj-mid">${cjRoad(p)}<p class="cj-say">${cjSay(p)}</p></div>
      ${cjMeter(p)}
      ${p.stale ? `<div class="cj-stale">Reading from ${esc((p.stale_at || "").slice(11, 16))} ET: the latest option chain did not load, retrying.</div>` : ""}
    </li>`;
  }
  function cjNext() {
    if (!gammaSnap) return ""; const left = Math.max(0, (gammaSnap.next_in_s || 0) * 1000 - (Date.now() - gammaRecv)); const m = Math.floor(left / 60000), sec = Math.floor(left / 1000) % 60;
    return gammaSnap.market_state === "open" ? (left > 0 ? `next in ${m}:${String(sec).padStart(2, "0")}` : "updating") : "every 10 min in the session";
  }
  setInterval(() => { const el = document.querySelector("[data-cj-next]"); if (el) el.textContent = cjNext(); }, 1000);
  function cjSkeleton() {
    return `<section class="cj" data-cj aria-busy="true"><div class="cj-side"><span class="cj-eye">Options map · ES · NQ · SPY</span><h3 class="cj-title">Calm or <span>Jumpy?</span></h3><p class="cj-sum muted">Reading the option chains…</p></div>
      <div class="cj-main"><ul class="cj-rows">${[0, 1, 2].map((i) => `<li class="cj-row sk" style="--i:${i}"><span class="sk-b w1"></span><span class="sk-b w3"></span><span class="sk-b w2"></span></li>`).join("")}</ul></div></section>`;
  }
  const CJ_WAVE = { calm: '<path d="M1 6c3.5-4.5 7.5-4.5 11 0s7.5 4.5 11 0"/>', jumpy: '<path d="M1 9l3.5-6 3.5 6 3.5-6 3.5 6 3.5-6 3.5 6"/>' };
  function secCalm() {
    if (STATIC_MODE) return "";
    const g = gammaSnap; if (!g) { pollGamma(); return cjSkeleton(); }
    const P = g.products || [], jumpy = P.filter((p) => cjZone(p) === "jumpy"), calm = P.filter((p) => cjZone(p) === "calm");
    const V = g.vix || {}, vx = V.VIX || {}; const vch = isNum(vx.prev) ? vx.last - vx.prev : null;
    const vmood = { calm: ["Calm", "up"], normal: ["Normal", "flat"], nervous: ["Nervous", "warn"], stressed: ["Stressed", "down"] }[V.mood] || ["n/a", "flat"];
    const verdict = !P.length ? ["", "No reading this round."] : !jumpy.length ? ["calm", "All three are calm: dealers are cushioning moves."] : !calm.length ? ["jumpy", "All three are jumpy: swings can run further than usual."]
      : ["mixed", `${jumpy.map((p) => p.key).join(" and ")} ${jumpy.length > 1 ? "are" : "is"} jumpy, ${calm.map((p) => p.key).join(" and ")} ${calm.length > 1 ? "are" : "is"} calm.`];
    const orbs = P.map((p) => { const z = cjZone(p); return `<span class="cj-orb ${z}" title="${esc(p.key)}: ${z}"><svg viewBox="0 0 24 12" aria-hidden="true">${CJ_WAVE[z]}</svg><b>${esc(p.key)}</b></span>`; }).join("");
    const vixPos = isNum(vx.last) ? Math.max(0, Math.min(100, (vx.last - 10) / 25 * 100)) : 0;
    return `<section class="cj ${verdict[0]}" data-cj>
      <div class="cj-side">
        <span class="cj-eye"><span class="cj-dot ${g.market_state === "open" ? "on" : ""}"></span>Options map · ES · NQ · SPY · every 10 min</span>
        <h3 class="cj-title">Calm or <span>Jumpy?</span></h3>
        <div class="cj-orbs">${orbs}</div>
        <p class="cj-sum">${esc(verdict[1])}</p>
        ${isNum(vx.last) ? `<div class="cj-vix ${vmood[1]}"><div class="cj-vix-h"><span>VIX</span><b class="mono">${fnum(vx.last)}</b>${isNum(vch) ? `<span class="delta ${vch > 0 ? "down" : vch < 0 ? "up" : "flat"}">${vch >= 0 ? "+" : "−"}${Math.abs(vch).toFixed(2)}</span>` : ""}<em>${vmood[0]}</em></div>
          <div class="cj-vbar"><span></span><span></span><span></span><span></span><i style="left:${vixPos.toFixed(1)}%"></i></div>
          <div class="cj-vlab"><span>10</span><span>16</span><span>20</span><span>28</span><span>35</span></div>
          <div class="cj-vix-s">The market's fear gauge. ${V.curve === "inverted" ? "Near-term fear is above longer-term: stress is close." : "Near-term fear is below longer-term: no stress priced in."}</div></div>` : ""}
        <ol class="cj-steps">
          <li><b>Find the dot.</b> That is the price now.</li>
          <li><b><svg viewBox="0 0 24 12" aria-hidden="true" class="calm">${CJ_WAVE.calm}</svg>Smooth = calm.</b> Above the line, big dealers' hedging buys dips and sells pops.</li>
          <li><b><svg viewBox="0 0 24 12" aria-hidden="true" class="jumpy">${CJ_WAVE.jumpy}</svg>Jagged = jumpy.</b> Below the line, their hedging chases the move, so swings run further.</li>
          <li><b>Floor and ceiling</b> are the strikes with the most options open. Price often pauses there.</li></ol>
        <div class="cj-when">${esc((g.at || "").slice(11, 16))} ET · <span data-cj-next>${cjNext()}</span></div>
      </div>
      <div class="cj-main">
        <ul class="cj-rows">${P.map(cjRow).join("") || '<li class="cj-row muted">Nothing to show this round.</li>'}</ul>
        <p class="cj-foot">ES read from SPX options and NQ from QQQ options, shown in futures points. Puts vs calls: puts traded ÷ calls traded today; index products usually run above 1 because funds hedge with them. Standard dealer assumption, open interest from the previous close. Information, not advice.</p>
      </div></section>`;
  }
  function secPulse(r) {
    const st = { pre: "Pre-market", open: "Market open", post: "After hours", closed: "Market closed" }[r.market_state] || "";
    return `<section class="pulse">
      <div class="pulse-head"><div class="mk-title">${mkTimer()}<h2 class="mk-h">Market <span>NOW</span></h2><span class="pz-live ${r.market_state === "open" ? "on" : ""}" title="Data updated ${esc(r.generated_at.slice(11, 16))} ET"><i></i>${st} · ${esc(r.generated_at.slice(11, 16))} ET</span></div>
        <p>${pulseLine(r)}</p>${mkBets()}</div>
      ${secCalm()}
      <div class="pulse-grid">${pulseGauge(r)}${heroCrowd(r)}${heroPros(r)}${heroBets(r)}${pulseLevels(r)}${pulseVitals(r)}${pulseSectors(r)}${pulseRadar(r)}${pulseHeat(r)}</div>
      <div class="deep-h"><span>Deep dive</span><i>briefings, big money, the President's posts, the crowd and today's runners are in Live</i><button type="button" class="btn" data-lv="liveview">Open Intraday view</button></div>
    </section>`;
  }
  // ======================= OVERVIEW v2: three plain answers first, the detail folded away =======================
  // Built for someone new to trading: is the market up, how does it feel, are swings calm or big; then their own stocks
  // and today's biggest movers, each with its market cap. Every number comes from the report, the live quotes or the
  // options map; the sentences are rules over those numbers, not forecasts or advice.
  // Market cap: stock fundamentals, else the build's quick quotes, else /api/caps (Nasdaq screener, cached on the server).
  const CAPS = {}; const capAsked = new Set();
  const liteOf = (t) => ((report && report.lite) || {})[t];
  const kindOf = (t) => { const s = stockFor(t); if (s && s.kind) return s.kind; const l = liteOf(t); if (l && l.kind) return l.kind; return /-USD$/.test(t) ? "Crypto" : /^\^|=F$|=X$/.test(t) ? "Index" : "Stock"; };
  function capOf(t) {
    const s = stockFor(t); const a = s && (s.fundamentals || {}).market_cap; if (isNum(a)) return a;
    const l = liteOf(t); if (l && isNum(l.market_cap)) return l.market_cap;
    return isNum(CAPS[t]) ? CAPS[t] : null;
  }
  const CAP_SIZES = [[200e9, "Mega"], [10e9, "Large"], [2e9, "Mid"], [300e6, "Small"], [0, "Micro"]];
  const capSize = (c) => (CAP_SIZES.find(([lo]) => c >= lo) || CAP_SIZES[4])[1];
  function capTag(t) {
    const k = kindOf(t);
    if (ETF_KINDS.has(k)) return `<span class="cap fund" data-cap="${esc(t)}" title="A fund holds many companies, so it has no market cap of its own">Fund</span>`;
    if (k === "Crypto") return `<span class="cap fund" data-cap="${esc(t)}">Crypto</span>`;
    if (k === "Index") return "";
    const c = capOf(t); if (!isNum(c)) { capAsked.has(t) || wantCaps([t]); return `<span class="cap wait" data-cap="${esc(t)}">cap…</span>`; }
    return `<span class="cap ${capSize(c).toLowerCase()}" data-cap="${esc(t)}" title="Market cap: the value of all the company's shares. ${capSize(c)} cap.">${fcap(c)}<i>${capSize(c)}</i></span>`;
  }
  let capTimer = null; const capQueue = new Set();
  function wantCaps(list) {
    if (STATIC_MODE) return; list.forEach((t) => { if (!capAsked.has(t)) { capAsked.add(t); capQueue.add(t); } });
    clearTimeout(capTimer); capTimer = setTimeout(async () => { const syms = [...capQueue]; capQueue.clear(); if (!syms.length) return;
      try { const res = await api(`/api/caps?syms=${encodeURIComponent(syms.join(","))}`); if (!res.ok) return; const j = await res.json();
        Object.entries(j).forEach(([t, v]) => { CAPS[t] = isNum(v) ? v : NaN; });
        document.querySelectorAll(".cap.wait[data-cap]").forEach((el) => { const t = el.getAttribute("data-cap"); if (!(t in j)) return; const tmp = document.createElement("span"); tmp.innerHTML = isNum(CAPS[t]) ? capTag(t) : `<span class="cap none" data-cap="${esc(t)}">n/a</span>`; el.replaceWith(tmp.firstElementChild); });
      } catch (e) { /* server restarting */ } }, 120);
  }
  let ovMoreOpen = false;
  const ovDay = () => (marketStateNow() === "open" ? "today" : "in the last session");
  function ovMood(r) {
    const ins = pulseInputs(r); if (!ins.length) return null;
    const score = Math.round(ins.reduce((a, x) => a + x.s, 0) / ins.length); const zone = MOOD_ZONES.find(([lo, hi]) => score >= lo && score < hi) || MOOD_ZONES[4];
    const lo = [...ins].sort((a, b) => a.s - b.s)[0], hi = [...ins].sort((a, b) => b.s - a.s)[0];
    return { score, word: zone[2], col: zone[3], hi, lo, n: ins.length };
  }
  function ovSwings() {
    const g = gammaSnap; const vx = g && (g.vix || {}).VIX; const vl = vx ? vx.last : (() => { const m = report && macroOf(report, "^VIX"); return m ? qp("^VIX", m).last : null; })();
    const P = (g && g.products) || []; const calm = P.filter((p) => cjZone(p) === "calm").length;
    const fromMap = P.length ? (calm === P.length ? "calm" : calm === 0 ? "jumpy" : "mixed") : null;
    const fromVix = isNum(vl) ? (vl < 20 ? "calm" : vl < 28 ? "mixed" : "jumpy") : null;
    const k = fromMap === "jumpy" || fromVix === "jumpy" ? (fromMap === "calm" || fromVix === "calm" ? "mixed" : "jumpy") : fromMap === "mixed" || fromVix === "mixed" ? "mixed" : fromMap || fromVix || null;
    return { k, vix: vl, P, calm };
  }
  const OV_SW = { calm: ["Calm", "Small, orderly moves. Dips and pops tend to fade.", "up"], mixed: ["Mixed", "Some markets calm, some jumpy. Expect a few sharp moves.", "warn"], jumpy: ["Jumpy", "Bigger swings than usual. Moves can run further and faster.", "down"] };
  function ovRow(t, rec, extra) {
    const q = qp(t, rec); const v = rec ? verdictFor(rec) : null; const nmx = (rec && rec.name) || "";
    const m1 = rec && (rec.technicals || {}).ret_1m;
    return `<li class="ovr" data-ticker-page="${esc(t)}" role="button" tabindex="0">
      <span class="ovr-id has-logo">${tlogo(t)}<b>${esc(t)}</b><i>${esc(nmx)}</i></span>
      ${capTag(t)}
      <span class="ovr-m num ${cls(m1)}" title="Change over the past month">${isNum(m1) ? fpct(m1, 1) : ""}<small>${isNum(m1) ? "1 month" : ""}</small></span>
      <span class="ovr-px">${priceHtml(t, rec)}</span>
      ${extra != null ? extra : v ? `<span class="pill ${v.cls}">${esc(v.word)}</span>` : `<span class="pill flat">no read</span>`}</li>`;
  }
  function ovStocks(r) {
    const list = activeList();
    if (!list.length) return `<section class="ovp ov-mine"><div class="ovp-h"><h3>${hico("star")}Your stocks</h3></div><div class="ov-empty">Add a few tickers on the <button type="button" class="lnk" data-view-link="watch">Watchlist</button> page and they show up here with their price, size and OneView's read.</div></section>`;
    const rows = list.slice(0, 12).map((t) => ovRow(t, stockFor(t) || liteOf(t))).join("");
    return `<section class="ovp ov-mine"><div class="ovp-h"><h3>${hico("star")}Your stocks <span>${esc(lists.active)}</span></h3><button type="button" class="lnk" data-view-link="watch">Open watchlist ›</button></div>
      <ul class="ovr-list">${rows}</ul>${list.length > 12 ? `<div class="ov-more-n">+${list.length - 12} more on your watchlist</div>` : ""}</section>`;
  }
  function ovMovers(r) {
    const L = (r.lite || {}); const rows = Object.entries(L).filter(([t, x]) => x.kind === "Stock" && isNum(capOf(t)) && capOf(t) >= 2e9).map(([t, x]) => ({ t, x, c: qp(t, x).chg })).filter((o) => isNum(o.c));
    if (rows.length < 6) return "";
    const up = [...rows].sort((a, b) => b.c - a.c).slice(0, 5).filter((o) => o.c > 0), dn = [...rows].sort((a, b) => a.c - b.c).slice(0, 5).filter((o) => o.c < 0);
    const col = (arr, h, k) => `<div class="ovm-col ${k}"><h4>${h}</h4><ul class="ovr-list">${arr.map((o) => ovRow(o.t, o.x, "")).join("") || '<li class="ov-empty">None</li>'}</ul></div>`;
    return `<section class="ovp ov-movers"><div class="ovp-h"><h3>${hico("moves")}Biggest moves ${marketStateNow() === "open" ? "today" : "last session"} <span>companies worth $2B or more</span></h3></div>
      <div class="ovm">${col(up, "Up the most", "up")}${col(dn, "Down the most", "down")}</div></section>`;
  }
  const OV_WORDS = [
    ["Market cap", "What the whole company is worth: share price × number of shares. Mega is $200B+, large $10B+, mid $2 to 10B, small under $2B. Smaller companies usually swing more."],
    ["S&amp;P 500", "The 500 largest US companies in one number. When people say “the market”, they usually mean this."],
    ["VIX", "The fear gauge: how big a move options traders expect. Under 15 is calm, 20 is normal, over 30 is panic."],
    ["Floor and ceiling", "Prices where buyers (floor) or sellers (ceiling) stepped in before. Price often pauses there, then breaks through or turns."],
  ];
  function ovWords() {
    return `<section class="ov-words"><span class="ov-k">New here? Four words that come up everywhere</span><div class="ovw">${OV_WORDS.map(([h, p]) => `<div class="ovw-i"><b>${h}</b><p>${p}</p></div>`).join("")}</div></section>`;
  }
  // ======================= OVERVIEW v3: one chart leads, then the market is read in bands =======================
  // Band 1: the index chart (the answer to "is the market up?") with mood and swings beside it. Band 2: the plain-words
  // line. Band 3: vital signs. Band 4: the market map and how many stocks are taking part. Band 5: levels and sectors.
  // Band 6: your stocks and the biggest moves. Every figure is the report, the live quote store or the options map.
  let ovSym = "SPY", ovRange = "3M", ovcData = null, ovcOn = false;
  const OV_IDX = [
    ["SPY", "S&amp;P 500", "The S&amp;P 500 tracks the 500 biggest US companies."],
    ["QQQ", "Nasdaq 100", "The Nasdaq 100 tracks the 100 biggest Nasdaq companies, mostly tech."],
    ["DIA", "Dow 30", "The Dow tracks 30 long-established US giants."],
    ["IWM", "Small caps", "The Russell 2000 tracks about 2,000 smaller US companies."],
  ];
  const OV_RANGES = [["1M", 21, "1 month"], ["3M", 63, "3 months"], ["6M", 126, "6 months"], ["1Y", 0, "1 year"]];   /* trading days back */
  const OV_ICO = {
    levels: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 12h12M8 6.2v3.6M6.4 7.6 8 6l1.6 1.6M6.4 8.4 8 10l1.6-1.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    alert: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2 14.2 13H1.8zM8 6.6v3M8 11.3v.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };
  const etDay = (ts) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(ts ? new Date(ts * 1000) : new Date());
  const ovDate = (t, long) => new Intl.DateTimeFormat("en-US", long ? { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" } : { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(t + "T12:00:00Z"));
  const ovDirOf = (ch) => (!isNum(ch) ? ["No price yet", "flat"] : Math.abs(ch) < 0.15 ? ["Flat", "flat"] : ch > 0 ? ["Up", "up"] : ["Down", "down"]);
  const ovDirText = (ch) => { const [w] = ovDirOf(ch); return isNum(ch) ? `${w} ${ovDay()}` : w; };
  // Daily closes plus the newest price. The day-change chip decides where that price goes: when it is measured from the
  // last bar's close it is a new point after that bar, otherwise it is that bar's own latest price. nb counts the bars.
  function ovcDaily(x) {
    const all = ((x && x.ohlc) || []).filter((b) => b && isNum(b.c)).map((b) => ({ t: b.t, c: b.c })); const nb = all.length; const q = x && Q.map[x.symbol];
    if (q && isNum(q.last) && nb) { const lp = all[nb - 1]; const base = isNum(q.chg) ? q.last / (1 + q.chg / 100) : null;
      if (base != null && Math.abs(base / lp.c - 1) < 0.0005 && Math.abs(q.last / lp.c - 1) > 0.00005) all.push({ t: q.ts ? etDay(q.ts) : lp.t, c: q.last, live: true }); else lp.c = q.last; }
    return { all, nb };
  }
  // The chosen range with the 50-day average beside each close. N trading days back starts at the close N bars before the last bar.
  function ovcSeries(x) {
    const wk = ovRange === "1Y"; let all, start = 0;
    if (wk) { all = (x.weekly || []).filter((b) => b && isNum(b.c)).map((b) => ({ t: b.t, c: b.c })); const q = Q.map[x.symbol]; if (q && isNum(q.last) && all.length) all[all.length - 1].c = q.last; }
    else { const d = ovcDaily(x); all = d.all; start = Math.max(0, d.nb - 1 - (OV_RANGES.find((g) => g[0] === ovRange) || OV_RANGES[1])[1]); }
    const k = wk ? 10 : 50;                             /* ten weeks is the same stretch as fifty trading days */
    const avg = all.map((_, i) => (i >= k - 1 ? all.slice(i - k + 1, i + 1).reduce((a, b) => a + b.c, 0) / k : null));
    return all.slice(start).map((p, i) => ({ ...p, a: avg[start + i] }));
  }
  function ovTicks(lo, hi, n) {
    const raw = (hi - lo || 1) / n, mag = Math.pow(10, Math.floor(Math.log10(raw))); const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v); return out;
  }
  // One chart renderer for the Overview and the Intraday page. cfg.pts: [{x: 0..1, c, a?, lab?, note?}], cfg.lines: [[class, value, word, title]].
  function ovcRender(cfg) {
    const pts = cfg.pts, cs = pts.map((p) => p.c); let lo = Math.min(...cs), hi = Math.max(...cs); const span0 = hi - lo || hi * 0.01;
    const lv = (cfg.lines || []).filter(([, v]) => isNum(v) && v > lo - span0 * 0.5 && v < hi + span0 * 0.5);
    lv.forEach(([, v]) => { lo = Math.min(lo, v); hi = Math.max(hi, v); });
    const pad = (hi - lo) * 0.09 || 1; lo -= pad; hi += pad;
    const W = 1000, H = 300, n = pts.length; const X = (p) => p.x * W, Y = (v) => H - ((v - lo) / (hi - lo)) * H, yp = (v) => (Y(v) / H) * 100;
    const path = pts.map((p, i) => `${i ? "L" : "M"}${X(p).toFixed(1)} ${Y(p.c).toFixed(1)}`).join("");
    let avgPath = "", pen = false; pts.forEach((p) => { const ok = isNum(p.a) && p.a > lo && p.a < hi; if (ok) avgPath += `${pen ? "L" : "M"}${X(p).toFixed(1)} ${Y(p.a).toFixed(1)}`; pen = ok; });
    const last = pts[n - 1], dir = cfg.dir || cls((last.c / cfg.first - 1) * 100); const nd = hi < 100 || hi - lo < 8 ? 2 : 0;
    /* axis tags never touch: the latest price wins, then the lines, then the round numbers */
    const placed = []; const room = (v) => placed.every((u) => Math.abs(yp(u) - yp(v)) > 7.5) && yp(v) > 3 && yp(v) < 97;
    const tag = (v, k, txt) => { if (!room(v)) return ""; placed.push(v); return `<span class="ovc-tag ${k}" style="top:${yp(v).toFixed(2)}%">${txt}</span>`; };
    const ticks = ovTicks(lo, hi, 4);
    const tags = tag(last.c, "now " + dir, fnum(last.c)) + lv.map(([k, v]) => tag(v, k, fnum(v))).join("") + ticks.map((v) => tag(v, "tick", fnum(v, nd))).join("");
    ovcData = { pts, lo, hi, first: cfg.first, rel: cfg.rel };
    return `<div class="ovc ${dir}" data-ovc>
      <div class="ovc-plot" data-ovc-plot tabindex="0" role="img" aria-label="${esc(cfg.aria)}">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="ovcg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".24"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
          ${ticks.map((v) => `<line class="ovc-grid" x1="0" x2="${W}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/>`).join("")}
          ${lv.map(([k, v]) => `<line class="ovc-lvl ${k}" x1="0" x2="${W}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/>`).join("")}
          <path class="ovc-area" d="${path}L${X(last).toFixed(1)} ${H}L${X(pts[0]).toFixed(1)} ${H}Z" fill="url(#ovcg)"/>
          ${avgPath ? `<path class="ovc-avg" d="${avgPath}"/>` : ""}
          <path class="ovc-line" d="${path}"/>
        </svg>
        <i class="ovc-end" style="left:${(last.x * 100).toFixed(2)}%;top:${yp(last.c).toFixed(2)}%"></i>
        <i class="ovc-cross" hidden></i><i class="ovc-dot" hidden></i><div class="ovc-tip" hidden></div>
      </div>
      <div class="ovc-yax" aria-hidden="true">${tags}</div>
      ${cfg.strip || ""}
      <div class="ovc-xax" aria-hidden="true">${(cfg.xl || []).map(([x, t]) => `<span style="left:${(x * 100).toFixed(2)}%">${t}</span>`).join("")}</div>
      <ul class="ovc-key">
        <li><i class="k-line"></i>${cfg.keyFirst}</li>
        ${avgPath ? `<li><i class="k-avg"></i>${cfg.avgLabel || "50-day average"}</li>` : ""}
        ${lv.map(([k, v, w, t]) => `<li title="${esc(t || "")}"><i class="k-lvl ${k}"></i>${w} <b class="num">${fnum(v)}</b></li>`).join("")}
      </ul></div>`;
  }
  function ovcChart(r) {
    const x = idxOf(r, ovSym) || idxOf(r, (ovSym = "SPY")); if (!x) return "";
    const raw = ovcSeries(x); const rl = (OV_RANGES.find((g) => g[0] === ovRange) || OV_RANGES[1])[2];
    if (raw.length < 2) { ovcData = null; return `<div class="ovc" data-ovc><p class="ov-empty">No price history for this index yet. It fills in on the next refresh.</p></div>`; }
    const n = raw.length, pts = raw.map((p, i) => ({ ...p, x: i / (n - 1) })); const L = levelsFor(r, ovSym);
    const lines = L ? [["r", L.R, "Ceiling", "A price where sellers stepped in before"], ["s", L.S, "Floor", "A price where buyers stepped in before"]] : [];
    const first = pts[0].c, last = pts[n - 1].c, chg = (last / first - 1) * 100, cs = pts.map((p) => p.c);
    const xl = [];
    if (ovRange === "1M") { const step = Math.max(1, Math.round(n / 5)); for (let i = 0; i < n - 2; i += step) xl.push([pts[i].x, ovDate(pts[i].t)]); }
    else { let pm = pts[0].t.slice(0, 7); pts.forEach((p) => { const m = p.t.slice(0, 7); if (m !== pm) { pm = m; if (p.x < 0.96) xl.push([p.x, new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(p.t + "T12:00:00Z"))]); } }); }
    const nm = (OV_IDX.find((g) => g[0] === ovSym) || OV_IDX[0])[1].replace("&amp;", "&");
    const aria = `${nm}, last ${rl}: from ${fnum(first)} to ${fnum(last)}, ${chg >= 0 ? "up" : "down"} ${fnum(Math.abs(chg), 1)} percent. High ${fnum(Math.max(...cs))}, low ${fnum(Math.min(...cs))}. Use the left and right arrow keys to read each day.`;
    return ovcRender({ pts, lines, first, rel: `since ${ovDate(pts[0].t)}`, xl, keyFirst: `Price, last ${rl}`, aria });
  }
  function ovcShow(plot, i) {
    const d = ovcData; if (!d || !plot) return; const n = d.pts.length; i = Math.max(0, Math.min(n - 1, i)); const p = d.pts[i];
    const xp = p.x * 100, yp = (1 - (p.c - d.lo) / (d.hi - d.lo)) * 100;
    const cross = plot.querySelector(".ovc-cross"), dot = plot.querySelector(".ovc-dot"), tip = plot.querySelector(".ovc-tip"); if (!cross || !dot || !tip) return;
    cross.hidden = dot.hidden = tip.hidden = false; cross.style.left = dot.style.left = tip.style.left = xp + "%"; dot.style.top = yp + "%";
    const ch = (p.c / d.first - 1) * 100;
    tip.innerHTML = `<b>${p.lab || (p.live ? "Latest price" : ovDate(p.t, true))}</b><span class="num">${fnum(p.c)}</span><em class="num ${cls(ch)}">${fpct(ch, isNum(ch) && Math.abs(ch) < 1 ? 2 : 1)} ${d.rel}</em>${p.note ? `<i>${p.note}</i>` : ""}`;
    tip.classList.toggle("flip", xp > 58); plot.dataset.i = i; ovcOn = true;
  }
  function ovcHide() { if (!ovcOn) return; ovcOn = false; document.querySelectorAll(".ovc-cross,.ovc-dot,.ovc-tip").forEach((el) => { el.hidden = true; }); }
  const ovcAt = (e) => { const plot = e.target && e.target.closest ? e.target.closest("[data-ovc-plot]") : null; if (!plot || !ovcData) { ovcHide(); return; }
    const b = plot.getBoundingClientRect(), fx = (e.clientX - b.left) / b.width; let best = 0, gap = Infinity;
    ovcData.pts.forEach((p, i) => { const g = Math.abs(p.x - fx); if (g < gap) { gap = g; best = i; } }); ovcShow(plot, best); };
  document.addEventListener("pointermove", ovcAt, { passive: true });
  document.addEventListener("pointerdown", ovcAt, { passive: true });
  document.addEventListener("keydown", (e) => { const plot = e.target && e.target.matches && e.target.matches("[data-ovc-plot]") ? e.target : null; if (!plot || !ovcData) return;
    const n = ovcData.pts.length, cur = plot.dataset.i == null ? n - 1 : Number(plot.dataset.i);
    const to = { ArrowLeft: cur - 1, ArrowRight: cur + 1, Home: 0, End: n - 1 }[e.key];
    if (to != null) { e.preventDefault(); ovcShow(plot, to); } else if (e.key === "Escape") ovcHide(); });
  document.addEventListener("focusout", (e) => { if (e.target && e.target.matches && e.target.matches("[data-ovc-plot]")) ovcHide(); });

  function ovHero(r) {
    const x = idxOf(r, ovSym) || idxOf(r, (ovSym = "SPY")); if (!x) return "";
    const meta = OV_IDX.find((g) => g[0] === ovSym) || OV_IDX[0]; const q = qp(ovSym, x), t = x.technicals || {}; const dk = ovDirOf(q.chg)[1];
    const tabs = OV_IDX.map(([s, l]) => { const ix = idxOf(r, s); if (!ix) return "";
      return `<button type="button" role="tab" aria-selected="${s === ovSym}" class="ovh-tab ${s === ovSym ? "on" : ""}" data-ov-sym="${s}"><span>${l}</span>${priceHtml(s, ix)}</button>`; }).join("");
    const seg = OV_RANGES.map(([k, , l]) => `<button type="button" class="${k === ovRange ? "on" : ""}" data-ov-range="${k}" aria-pressed="${k === ovRange}" title="Last ${l}">${k}</button>`).join("");
    const above = [t.above_sma20, t.above_sma50, t.above_sma200].filter((v) => v === true).length;
    const offHi = !isNum(t.pct_from_hi52) ? "" : Math.abs(t.pct_from_hi52) < 0.5 ? "at its 52-week high" : `${fnum(Math.abs(t.pct_from_hi52), 1)}% below its 52-week high`;
    const fact = [offHi && `<b>${offHi}</b>`, `above <b>${above} of its 3</b> key averages (20, 50 and 200 day)`].filter(Boolean).join(" and ");
    const dly = ovcDaily(x); const back = (k, alt) => (dly.nb > k ? (dly.all[dly.all.length - 1].c / dly.all[dly.nb - 1 - k].c - 1) * 100 : alt);
    const perf = [["1 week", back(5, t.ret_5d), ""], ["1 month", back(21, t.ret_1m), "1M"], ["3 months", back(63, t.ret_3m), "3M"], ["6 months", back(126, t.ret_6m), "6M"], ["1 year", t.ret_12m, "1Y"]].filter(([, v]) => isNum(v))
      .map(([l, v, k]) => `<div class="ovs ${k === ovRange ? "on" : ""}"><span>${l}</span><b class="num ${cls(v)}">${fpct(v, 1)}</b></div>`).join("");
    const rp = isNum(t.range_pos_52w) && isNum(t.lo52) && isNum(t.hi52) ? clamp01(t.range_pos_52w) : null;
    const rng = rp == null ? "" : `<div class="ovs ovs-rng" title="Where the price sits between its lowest and highest close of the past year"><span>52-week range</span><div class="ovs-bar"><i style="left:${(rp * 100).toFixed(1)}%"></i></div><div class="ovs-ends num"><span>${fnum(t.lo52)}</span><span>${fnum(t.hi52)}</span></div></div>`;
    return `<article class="ovx ov-hero" data-ov-hero>
      <div class="ovh-top"><span class="ovx-q">Is the market up?</span><div class="pz-seg" role="group" aria-label="Chart range">${seg}</div></div>
      <div class="ovh-tabs" role="tablist" aria-label="Index">${tabs}</div>
      <div class="ovh-read">
        <span class="qx ovh-px" data-q="${ovSym}" data-nd="2" title="Price of ${ovSym}, the fund that tracks it"><span class="px">${fnum(q.last)}</span><span class="delta ${cls(q.chg)}">${arrow(q.chg)} ${fpct(q.chg)}</span></span>
        <span class="ovh-dir ${dk}" data-ov-dir="${ovSym}">${ovDirText(q.chg)}</span>
      </div>
      <p class="ovh-say">${meta[2]} It is ${fact}.</p>
      ${ovcChart(r)}
      <div class="ovs-row">${perf}${rng}</div>
    </article>`;
  }
  function ovMoodCard(r) {
    const m = ovMood(r);
    if (!m) return `<article class="ovx ov-mood"><span class="ovx-q">How does the market feel?</span><div class="ovx-a"><b>n/a</b></div><p class="ovx-p">Not enough data yet. The mood fills in on the next refresh.</p></article>`;
    const rows = pulseInputs(r).map((x) => { const b = bandOf(x.s); return `<li title="${esc(x.note)}"><span>${esc(x.k)}</span><span class="ovb"><i class="${b[3]}" style="width:${Math.max(4, x.s)}%"></i></span><b class="num">${esc(x.v)}</b></li>`; }).join("");
    return `<article class="ovx ov-mood" style="--mc:${m.col}"><span class="ovx-q">How does the market feel?</span>
      <div class="ovx-a"><b>${m.word}</b><span class="num">${m.score}<small>/100</small></span></div>
      <div class="ova-meter" aria-hidden="true">${MOOD_ZONES.map(([lo, hi, nm, c]) => `<i style="--c:${c};flex:${hi - lo}" class="${nm === m.word ? "on" : ""}"></i>`).join("")}<em style="left:${m.score}%"></em></div>
      <div class="ova-scale"><span>Fear</span><span>Neutral</span><span>FOMO</span></div>
      <ul class="ovb-list" aria-label="What the mood is made of">${rows}</ul>
      <p class="ovx-foot">The score is the average of these ${m.n} readings, each from 0 (fear) to 100 (FOMO). A mood, not a forecast.</p></article>`;
  }
  function ovSwingCard() {
    const sw = ovSwings(), S = sw.k ? OV_SW[sw.k] : null;
    const chips = sw.P.map((p) => `<span class="ova-chip ${cjZone(p)}">${esc(p.key)} ${cjZone(p)}</span>`).join("");
    return `<article class="ovx ov-swing ${S ? S[2] : ""}" data-ov-swing><span class="ovx-q">Are the swings calm or big?</span>
      <div class="ovx-a"><b>${S ? S[0] : "n/a"}</b>${isNum(sw.vix) ? `<span class="num">VIX ${fnum(sw.vix, 1)}</span>` : ""}</div>
      <p class="ovx-p">${S ? S[1] : "Reading the fear gauge. This fills in within a minute."}</p>
      ${chips ? `<div class="ova-chips">${chips}</div>` : ""}
      <button type="button" class="ova-link" data-ov-more>See the options map</button></article>`;
  }
  function ovTakeaway(r) {
    const spy = idxOf(r, "SPY"); const q = spy ? qp("SPY", spy) : {}; const m = ovMood(r), sw = ovSwings(), L = levelsFor(r, "SPY");
    const list = activeList(); const ups = list.filter((t) => (qp(t, stockFor(t) || liteOf(t)).chg || 0) > 0).length;
    const earn = list.map((t) => { const s = stockFor(t); const d = s && (s.fundamentals || {}).days_to_earnings; return isNum(d) && d >= 0 && d <= 7 ? [t, d] : null; }).filter(Boolean);
    const mv = !isNum(q.chg) ? "" : Math.abs(q.chg) < 0.15 ? "is flat" : q.chg > 0 ? "is rising" : "is falling";
    const parts = [mv && `The market ${mv}`, m && `the mood is <b>${m.word.toLowerCase()}</b>`, sw.k && `swings are <b>${OV_SW[sw.k][0].toLowerCase()}</b>`].filter(Boolean);
    const lead = parts.length ? parts.join(", ").replace(/, ([^,]*)$/, " and $1") + "." : "";
    const watch = [
      L ? `<li><span class="ovt-ic">${OV_ICO.levels}</span><span>S&amp;P 500 lines to watch: <b>floor ${fnum(L.S)}</b> and <b>ceiling ${fnum(L.R)}</b>. A normal day moves it about ${fnum(L.atr)} either way.</span></li>` : "",
      list.length ? `<li><span class="ovt-ic">${ICO.star}</span><span><b>${ups} of ${list.length}</b> of your stocks are up ${ovDay()}.</span></li>` : "",
      earn.length ? `<li class="warn"><span class="ovt-ic">${OV_ICO.alert}</span><span>Earnings within a week: <b>${earn.map(([t, d]) => `${esc(t)} (${d ? d + "d" : "today"})`).join(", ")}</b>. Prices can jump on the report.</span></li>` : "",
    ].join("");
    return `<section class="ov-take"><div><span class="ov-k">In plain words</span><p class="ovt-lead">${lead}</p></div>${watch ? `<ul class="ovt-list">${watch}</ul>` : ""}</section>`;
  }
  function ovCross(r) {
    const cells = VITALS.map(([sym, label, word, tone]) => { const m = macroOf(r, sym); if (!m) return ""; const q = qp(sym, m);
      return `<div class="ovk"><div class="ovk-h"><span class="ovk-l">${vico(sym)}${label}</span><em class="${tone(q)}">${esc(word(q))}</em></div>${priceHtml(sym, m)}${spark(m.spark, cls(q.chg))}</div>`; }).join("");
    return cells ? `<section class="ovx ov-cross" aria-label="Vital signs"><div class="ovx-h"><h3>${hico("pulse")}Vital signs</h3><span class="ovx-hint">fear, interest rates, the dollar, oil, gold and bitcoin move everything else</span></div><div class="ovk-grid">${cells}</div></section>` : "";
  }
  // Squarified treemap: each rectangle's area is the company's market value, laid out as close to squares as it can.
  function ovSquarify(items, W, H) {
    const total = items.reduce((a, i) => a + i.v, 0); if (!(total > 0)) return [];
    let rest = items.map((i) => ({ ...i, a: (i.v / total) * W * H })), x = 0, y = 0, w = W, h = H; const out = [];
    const worst = (row, side) => { const s = row.reduce((a, i) => a + i.a, 0), mx = Math.max(...row.map((i) => i.a)), mn = Math.min(...row.map((i) => i.a)); return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn)); };
    while (rest.length) {
      const side = Math.min(w, h); let k = 1; while (k < rest.length && worst(rest.slice(0, k + 1), side) <= worst(rest.slice(0, k), side)) k++;
      const row = rest.slice(0, k), s = row.reduce((a, i) => a + i.a, 0);
      if (w >= h) { const cw = s / h; let cy = y; row.forEach((i) => { const ch = i.a / cw; out.push({ ...i, x, y: cy, w: cw, h: ch }); cy += ch; }); x += cw; w -= cw; }
      else { const ch = s / w; let cx = x; row.forEach((i) => { const cw = i.a / ch; out.push({ ...i, x: cx, y, w: cw, h: ch }); cx += cw; }); y += ch; h -= ch; }
      rest = rest.slice(k);
    }
    return out;
  }
  const ovHeatK = (c) => (!isNum(c) || Math.abs(c) < 0.15 ? "f0" : (c > 0 ? "u" : "d") + (Math.abs(c) >= 2 ? 3 : Math.abs(c) >= 0.75 ? 2 : 1));
  function ovMapBody(r) {
    const seen = new Set(); const names = [];
    [...Object.entries(r.lite || {}).map(([t, x]) => [t, x]), ...(r.stocks || []).map((s) => [s.ticker, s])].forEach(([t, x]) => { if (seen.has(t) || kindOf(t) !== "Stock") return; seen.add(t); const v = capOf(t), c = qp(t, x).chg; if (isNum(v) && v > 0 && isNum(c)) names.push({ t, v, c, n: x.name || "" }); });
    names.sort((a, b) => b.v - a.v); if (names.length < 8) return "";
    const tiles = (list, W, H) => ovSquarify(list, W, H).map((o) => { const big = o.w * o.h > W * H * 0.035 && o.w > W * 0.13, mid = o.w > W * 0.075 && o.h > H * 0.11, tiny = o.w < W * 0.055 || o.h < H * 0.085, nil = o.w < W * 0.042 || o.h < H * 0.05, lg = big || (mid && o.h > H * 0.2);
      return `<button type="button" class="ovt ${ovHeatK(o.c)} ${big ? "big" : mid ? "mid" : nil ? "nil" : tiny ? "tiny" : "sm"}" style="left:${((o.x / W) * 100).toFixed(3)}%;top:${((o.y / H) * 100).toFixed(3)}%;width:${((o.w / W) * 100).toFixed(3)}%;height:${((o.h / H) * 100).toFixed(3)}%" data-ticker-page="${esc(o.t)}" aria-label="${esc(o.t)} ${esc(o.n)}, ${fcap(o.v)}, ${fpct(o.c, 1)}" title="${esc(o.n || o.t)} · ${fcap(o.v)} · ${fpct(o.c, 1)}">${lg ? tlogo(o.t, "map") : ""}<b>${esc(o.t)}</b><span class="num">${fpct(o.c, 1)}</span><i>${fcap(o.v)}</i></button>`; }).join("");
    const top = names.slice(0, 28), ups = top.filter((o) => o.c > 0).length, sum = top.reduce((a, o) => a + o.v, 0);
    return { html: `<div class="ovmap wide">${tiles(top, 1000, 430)}</div><div class="ovmap tall">${tiles(names.slice(0, 18), 360, 400)}</div>`, n: top.length, ups, sum };
  }
  function ovMap(r) {
    const m = ovMapBody(r); if (!m) return "";
    const scale = [["d3", "−2%"], ["d2", ""], ["d1", ""], ["f0", "flat"], ["u1", ""], ["u2", ""], ["u3", "+2%"]].map(([k, l]) => `<span class="ovt-sw ${k}">${l}</span>`).join("");
    return `<section class="ovx ov-map" data-ov-map><div class="ovx-h"><h3>${hico("map")}Market map</h3><span class="ovx-hint">the ${m.n} biggest companies OneView tracks, ${fcap(m.sum)} together</span></div>
      <p class="ovx-p"><b>${m.ups} of ${m.n}</b> are up ${ovDay()}. A bigger box is a bigger company, so it moves the indexes more.</p>
      ${m.html}
      <div class="ovmap-key" aria-hidden="true"><span>Move ${ovDay()}</span><div class="ovt-scale">${scale}</div></div></section>`;
  }
  function ovBreadth(r) {
    const b = (r.flows || {}).breadth; if (!b || !isNum(b.n) || !b.n) return "";
    const tot = (b.adv || 0) + (b.dec || 0) + (b.unch || 0) || b.n; const pa = ((b.adv || 0) / tot) * 100, pd = ((b.dec || 0) / tot) * 100;
    const say = pa >= 60 ? "Most stocks rose. The move is broad." : pd >= 60 ? "Most stocks fell. The weakness is broad." : "About as many stocks rose as fell. No clear side.";
    const bars = [["20-day", b.above20, "the past month"], ["50-day", b.above50, "the past quarter"], ["200-day", b.above200, "the past year"]].filter(([, v]) => isNum(v)).map(([l, v, w]) => { const p = (v / b.n) * 100;
      return `<li title="${v} of ${b.n} stocks are above their average price of ${w}"><span>Above ${l} average</span><span class="ovb"><i class="${p >= 55 ? "up" : p <= 45 ? "down" : "flat"}" style="width:${Math.max(3, p).toFixed(0)}%"></i></span><b class="num">${fnum(p, 0)}%</b></li>`; }).join("");
    return `<section class="ovx ov-breadth"><div class="ovx-h"><h3>${hico("people")}Who is taking part</h3><span class="ovx-hint">${b.n} stocks</span></div>
      <div class="ovbr-top"><div class="up"><b class="num">${b.adv || 0}</b><span>rose</span></div><div class="down"><b class="num">${b.dec || 0}</b><span>fell</span></div></div>
      <div class="ovbr-bar" role="img" aria-label="${b.adv || 0} stocks rose, ${b.dec || 0} fell, ${b.unch || 0} unchanged"><i class="up" style="flex:${Math.max(0.5, b.adv || 0)}"></i>${b.unch ? `<i class="flat" style="flex:${b.unch}"></i>` : ""}<i class="down" style="flex:${Math.max(0.5, b.dec || 0)}"></i></div>
      <p class="ovx-p">${say}</p>
      <ul class="ovb-list wide">${bars}</ul>
      <div class="ovbr-hl"><div><b class="num">${isNum(b.new_high_20d) ? b.new_high_20d : "n/a"}</b><span>at a 20-day high</span></div><div><b class="num">${isNum(b.new_low_20d) ? b.new_low_20d : "n/a"}</b><span>at a 20-day low</span></div></div>
      <p class="ovx-foot">Counted at the last refresh, ${esc(r.generated_at.slice(11, 16))} ET, across the stocks OneView tracks.</p></section>`;
  }
  function secOverview(r) {
    const st = { pre: "Pre-market", open: "Market open", post: "After hours", closed: "Market closed" }[r.market_state] || "";
    const hr = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false }).format(new Date()));
    const hi = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
    const who = user && (user.name || "").split(" ")[0], owner = !!(user && user.role === "admin") || dzLocal;   // dzLocal: the local test flag on this machine
    if (ovV4 || !owner) return secOverview4(r);                    // v4 for everyone; only the owner can switch back to v3
    return `<section class="ov2 ov3">
      <div class="ov-head"><div><span class="ov-hi">${hi}${who ? ", " + esc(who) : ""}</span><h2>The market at a glance</h2></div>
        <div class="ov-meta">${owner ? '<button type="button" class="btn sm ghost" data-ov4-on>Use the new Overview</button>' : ""}${mkTimer()}<span class="pz-live ${r.market_state === "open" ? "on" : ""}"><i></i>${st} · ${esc(r.generated_at.slice(11, 16))} ET</span></div></div>
      <div class="ov-deck">${ovHero(r)}<div class="ov-rail">${ovMoodCard(r)}${ovSwingCard()}</div></div>
      ${ovTakeaway(r)}
      ${ovCross(r)}
      <div class="ov-split">${ovMap(r)}${ovBreadth(r)}</div>
      <div class="ov-two">${pulseLevels(r)}${pulseSectors(r)}</div>
      <div class="ov-two">${ovStocks(r)}${ovMovers(r)}</div>
      <details class="ov-detail" data-ov-detail${ovMoreOpen ? " open" : ""}><summary><span><b>More detail</b><i>options map, mood dial, the crowd, top traders, betting odds, risk radar</i></span><em aria-hidden="true"></em></summary>
        <div class="ov-detail-in">${mkBets()}${secCalm()}<div class="pulse-grid">${pulseGauge(r)}${heroCrowd(r)}${heroPros(r)}${heroBets(r)}${pulseRadar(r)}</div></div></details>
      ${ovWords()}
      <div class="deep-h"><span>Deep dive</span><i>briefings, big money, the President's posts, the crowd and today's runners are in Live</i><button type="button" class="btn" data-lv="liveview">Open Intraday view</button></div>
    </section>`;
  }
  // One card is rebuilt at a time, so a tab or a range never moves the page.
  function ovSwap(sel, html) { const el = $(sel); if (!el || !html) return; const tmp = document.createElement("div"); tmp.innerHTML = html; const n = tmp.firstElementChild; if (!n) return; n.classList.add("no-anim"); el.replaceWith(n); }
  document.addEventListener("click", (e) => {
    const s = e.target.closest("[data-ov-sym]"), g = e.target.closest("[data-ov-range]"); if ((!s && !g) || !report) return;
    if (s) ovSym = s.getAttribute("data-ov-sym"); else ovRange = g.getAttribute("data-ov-range");
    ovcHide(); ovSwap("[data-ov-hero]", ovHero(report)); const again = $(s ? `[data-ov-sym="${ovSym}"]` : `[data-ov-range="${ovRange}"]`); if (again) again.focus({ preventScroll: true });
  });
  // Fresh prices: the direction word, the chart's last point and the map follow the quote store, unless someone is reading them.
  function ovLive() {
    if (currentView !== "home" || !report) return;
    document.querySelectorAll("[data-ov-dir]").forEach((el) => { const s = el.getAttribute("data-ov-dir"); const ch = qp(s, idxOf(report, s)).chg; el.className = "ovh-dir " + ovDirOf(ch)[1]; el.textContent = ovDirText(ch); });
    const hero = $("[data-ov-hero]"); if (hero && !ovcOn && !hero.contains(document.activeElement)) ovSwap("[data-ov-hero]", ovHero(report));
    ovSwap(".ov-take", ovTakeaway(report));
    const mp = $("[data-ov-map]"); if (mp && !mp.matches(":hover") && !mp.contains(document.activeElement)) ovSwap("[data-ov-map]", ovMap(report));
  }
  document.addEventListener("toggle", (e) => { if (e.target && e.target.matches && e.target.matches("[data-ov-detail]")) ovMoreOpen = e.target.open; }, true);
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-ov-more]"); if (!b) return; e.stopPropagation(); const d = $("[data-ov-detail]"); if (!d) return; d.open = true; ovMoreOpen = true;
    const cj = d.querySelector("[data-cj]") || d; setTimeout(() => cj.scrollIntoView({ behavior: "smooth", block: "start" }), 30); });
  function refreshPulse(which) {
    if (currentView !== "home" || !report) return;
    const make = { gauge: pulseGauge, levels: pulseLevels, sectors: pulseSectors, crowd: heroCrowd, pros: heroPros, bets: heroBets }[which]; const el = $(`.pz[data-pz="${which}"]`); if (!make || !el) return;
    const tmp = document.createElement("div"); tmp.innerHTML = make(report); if (tmp.firstElementChild) { tmp.firstElementChild.classList.add("no-anim"); el.replaceWith(tmp.firstElementChild); }
  }
  document.addEventListener("click", (e) => {
    const s = e.target.closest("[data-pulse-sym]"); if (s) { pulseSym = s.getAttribute("data-pulse-sym"); refreshPulse("levels"); return; }
    const p = e.target.closest("[data-pulse-period]"); if (p) { pulsePeriod = p.getAttribute("data-pulse-period"); refreshPulse("sectors"); }
  });

  // ======================= OVERVIEW v4 (secOverview4, .ov4): a command centre that draws on every area =======================
  // The default Overview for everyone since 2026-12-05. It reuses the v3 cards and adds a session clock, a trend board
  // from the Day Trader Zone, the day's agenda, and where the money and the crowd are leaning. The owner can go back to
  // v3 in their own browser (ovV4 off, flag mu-ov4 = "0"), which is how the two are compared.
  // The lens (day trader, swing, long term) is the site-wide `horizon`: it reorders the page and changes the reads.
  let ovV4 = true; try { ovV4 = localStorage.getItem("mu-ov4") !== "0"; } catch (e) {}
  const OV4_LENS = { day: ["Day trader", "Today's session first: the clock, the short charts and what is moving."],
    swing: ["Swing trader", "The next few days first: levels, sectors and the names setting up."],
    long: ["Long term", "The big picture first: the whole market, who owns what and what reports next."] };
  const OV4_ORDER = { day: ["clock", "deck", "take", "trend", "mine", "flow", "cross", "levels", "map"],
    swing: ["deck", "take", "levels", "trend", "mine", "flow", "cross", "map", "clock"],
    long: ["deck", "take", "map", "flow", "mine", "levels", "cross", "trend", "clock"] };
  const ov4Span = (x) => (x >= 1440 ? `${Math.floor(x / 1440)} d ${Math.floor((x % 1440) / 60)} h` : x >= 60 ? `${Math.floor(x / 60)} h ${x % 60} min` : `${x} min`);
  function ov4Clock() {
    const p = etParts(), wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.wd), m = p.h * 60 + p.m, wk = wd >= 1 && wd <= 5;
    const open = wk && m >= 570 && m < 960, pre = wk && m >= 240 && m < 570, post = wk && m >= 960 && m < 1200;
    let wait = 0; if (!open) { if (wk && m < 570) wait = 570 - m; else { let d = 0, day = wd; do { d += 1; day = (day + 1) % 7; } while (day === 0 || day === 6); wait = d * 1440 - m + 570; } }
    const PH = [["Opening rush", 570, 600, "The biggest swings and the most false starts of the day."], ["Morning trend", 600, 690, "The morning's direction usually shows itself here."], ["Midday lull", 690, 810, "Volume thins out and moves often stall."], ["Afternoon build", 810, 900, "Volume returns as the close gets nearer."], ["Power hour", 900, 960, "The day's move is often extended or reversed."]];
    const cur = open ? PH.find((x) => m >= x[1] && m < x[2]) : null, pct = open ? ((m - 570) / 390 * 100).toFixed(2) : 0;
    const head = open ? cur[0] : pre ? "Pre-market" : post ? "After hours" : "Market closed";
    const sub = open ? `${ov4Span(960 - m)} to the close. ${cur[3]}` : `Regular trading opens in ${ov4Span(wait)}.${pre ? " Early prices are thin and can mislead." : post ? " Late prices are thin and can mislead." : ""}`;
    const hr = (x) => { const h = Math.floor(x / 60), mm = x % 60; return `${((h + 11) % 12) + 1}${mm ? ":" + String(mm).padStart(2, "0") : ""}`; };
    return `<section class="ov4-clock ${open ? "live" : ""}" data-ov4="clock"><div class="ov4c-now"><i></i><b>${head}</b><span>${sub}</span></div>
      <div class="ov4c-bar" role="img" aria-label="The trading day in five parts${open ? ", now in the " + cur[0] : ""}">${PH.map((x) => `<span class="${cur === x ? "on" : open && m >= x[2] ? "done" : ""}" style="flex:${x[2] - x[1]}" title="${esc(x[3])}"><b>${x[0]}</b><em>${hr(x[1])}</em></span>`).join("")}${open ? `<u style="left:${pct}%"></u>` : ""}</div></section>`;
  }
  function ov4Trend() {
    if (STATIC_MODE) return "";                                    // a saved copy has no live bars to read
    if (!dzMkt || Date.now() - dzMkt.at > 180000) loadDzMkt();
    const M = dzMkt && dzMkt.j.status === "ok" ? dzMkt.j : null, tf = horizon === "day" ? "60" : horizon === "swing" ? "240" : "D";
    const tfs = [["30", "30 min"], ["60", "1 hour"], ["240", "4 hours"], ["D", "Day"]];
    const head = `<div class="ovp-h"><h3>${hico("trend")}Which way is the market leaning <span>four funds, four charts</span></h3><button type="button" class="lnk" data-ov4-go="dayzone">Open Day Trader Zone ›</button></div>`;
    if (!M) return `<section class="ovp ov4-trend" data-ov4-trend>${head}<div class="ov-empty">${dzMkt ? "The trend board could not load just now. It tries again shortly." : "Reading the four index funds…"}</div></section>`;
    const up = M.indexes.filter((x) => x.trend[tf] === "up").length, dn = M.indexes.filter((x) => x.trend[tf] === "down").length, nm = tfs.find((x) => x[0] === tf)[1].toLowerCase();
    const say = up >= 3 ? `On the ${nm} chart most funds point up: the market is behind trades up.` : dn >= 3 ? `On the ${nm} chart most funds point down: the market is behind trades down.` : `On the ${nm} chart the funds disagree: the market gives no help either way.`;
    return `<section class="ovp ov4-trend" data-ov4-trend>${head}
      <table class="ov4-tb"><thead><tr><th>Fund</th><th>Day</th>${tfs.map(([k, l]) => `<th class="${k === tf ? "sel" : ""}">${l}</th>`).join("")}</tr></thead><tbody>${M.indexes.map((x) => `<tr><td><button type="button" class="ov4-sym" data-ov4-dz="${esc(x.symbol)}" title="Read ${esc(x.symbol)} in the Day Trader Zone">${tlogo(x.symbol)}<b>${esc(x.symbol)}</b><i>${esc(x.name)}</i></button></td><td class="num ${cls(x.chg_pct)}">${fpct(x.chg_pct)}</td>${tfs.map(([k]) => `<td class="${k === tf ? "sel" : ""}">${dzTrendChip({ trend: x.trend[k] })}</td>`).join("")}</tr>`).join("")}</tbody></table>
      <p class="ov4-say">${say}</p></section>`;
  }
  function ov4Agenda(r) {
    const ev = (r.calendar || []).slice().sort((a, b) => String(a.time_et).localeCompare(String(b.time_et))).slice(0, 4);
    const er = (r.earnings || []).slice().sort((a, b) => (b.attention || 0) - (a.attention || 0) || (b.market_cap || 0) - (a.market_cap || 0)).slice(0, 5);
    const evs = ev.length ? `<ul class="ov4-ag">${ev.map((c) => `<li class="${c.relevance >= 2 ? "hi" : ""}"><time class="num">${esc(c.time_et)}</time><span>${esc(c.title)}</span><em>${c.relevance >= 2 ? "can move the market" : esc(c.country || "")}</em></li>`).join("")}</ul>` : `<div class="ov-empty">No market-moving data release is listed for ${esc(String(r.session_label).split(",")[0])}.</div>`;
    const ers = er.length ? `<ul class="ov4-ag">${er.map((x) => `<li><time>${esc(x.report_time || "time not set")}</time><span class="ag-co">${tlogo(x.symbol, "sm")}<b>${esc(x.symbol)}</b> ${esc(x.name || "")}</span><em>${isNum(x.market_cap) ? fcap(x.market_cap) : ""}</em></li>`).join("")}</ul>${(r.earnings_total || er.length) > er.length ? `<div class="ov-more-n">+${(r.earnings_total || er.length) - er.length} more report that day</div>` : ""}` : '<div class="ov-empty">No company on the list reports that day.</div>';
    return `<section class="ovp ov4-agenda"><div class="ovp-h"><h3>${hico("cal")}On the agenda <span>${esc(r.session_label)}</span></h3><button type="button" class="lnk" data-ov4-go="earnings">Earnings calendar ›</button></div>
      <h4>Data releases</h4>${evs}<h4>Companies reporting</h4>${ers}</section>`;
  }
  function ov4Money(r) {
    const O = r.options || {}, rows = (O.rows || []).filter((x) => x && x.ok !== false), cv = rows.reduce((a, x) => a + (x.call_volume || 0), 0), pv = rows.reduce((a, x) => a + (x.put_volume || 0), 0), tot = cv + pv;
    const eq = O.cboe && O.cboe.ratios ? O.cboe.ratios["EQUITY PUT/CALL RATIO"] : null, top = rows.slice().sort((a, b) => (b.total_notional || 0) - (a.total_notional || 0))[0];
    const share = tot ? Math.round(cv / tot * 100) : null;
    const optSay = !tot ? "No option volume in this build." : share >= 60 ? "More bets on prices rising than falling." : share <= 45 ? "More bets on prices falling than rising." : "Bets on rising and falling prices are close to even.";
    const opt = `<article class="ov4-m"><span>Options</span><b>${share == null ? "n/a" : share + "% calls"}</b>${tot ? `<div class="ov4-split"><i style="width:${share}%"></i></div>` : ""}<p>${optSay}${isNum(eq) ? ` Puts per call on all US stocks: ${eq.toFixed(2)}.` : ""}${top ? ` Busiest: ${esc(top.ticker)}.` : ""}</p><button type="button" class="lnk" data-ov4-go="smart">Options and filings ›</button></article>`;
    const S = (r.smart_money && r.smart_money.rows) || [], withIns = S.filter((x) => x.insider && isNum(x.insider.net_shares_6m)), buy = withIns.filter((x) => x.insider.net_shares_6m > 0).length, sell = withIns.filter((x) => x.insider.net_shares_6m < 0).length;
    const ins = `<article class="ov4-m"><span>Company insiders</span><b>${withIns.length ? `${buy} buying · ${sell} selling` : "n/a"}</b>${withIns.length ? `<div class="ov4-split in"><i style="width:${Math.round(buy / Math.max(1, buy + sell) * 100)}%"></i></div>` : ""}<p>${withIns.length ? `Of ${withIns.length} tracked companies, over six months. Executives sell for many reasons; buying with their own money is the rarer sign.` : "No insider filings in this build."}</p><button type="button" class="lnk" data-ov4-go="bigbets">Big money bets ›</button></article>`;
    return `<section class="ov4-flow"><div class="ov4-pair">${opt}${ins}</div>${heroCrowd(r)}${heroBets(r)}</section>`;
  }
  function secOverview4(r) {
    const st = { pre: "Pre-market", open: "Market open", post: "After hours", closed: "Market closed" }[r.market_state] || "";
    const hr = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false }).format(new Date()));
    const hi = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening", who = user && (user.name || "").split(" ")[0];
    const B = { clock: () => ov4Clock(),
      deck: () => `<div class="ov-deck">${ovHero(r)}<div class="ov-rail">${ovMoodCard(r)}${ovSwingCard()}</div></div>`,
      take: () => ovTakeaway(r),
      trend: () => `<div class="ov-two ov4-row">${ov4Trend()}${ov4Agenda(r)}</div>`,
      mine: () => `<div class="ov-two">${ovStocks(r)}${ovMovers(r)}</div>`,
      flow: () => ov4Money(r),
      cross: () => ovCross(r),
      levels: () => `<div class="ov-two">${pulseLevels(r)}${pulseSectors(r)}</div>`,
      map: () => `<div class="ov-split">${ovMap(r)}${ovBreadth(r)}</div>` };
    const lens = OV4_LENS[horizon] ? horizon : "swing";
    return `<section class="ov2 ov3 ov4">
      <div class="ov-head"><div><span class="ov-hi">${hi}${who ? ", " + esc(who) : ""}</span><h2>Your market command centre</h2></div>
        <div class="ov-meta">${mkTimer()}<span class="pz-live ${r.market_state === "open" ? "on" : ""}"><i></i>${st} · ${esc(r.generated_at.slice(11, 16))} ET</span></div></div>
      <div class="ov4-bar"><div class="ov4-lens"><span id="ov4-lens-l">I trade as a</span><div class="pz-seg" role="group" aria-labelledby="ov4-lens-l">${Object.keys(OV4_LENS).map((k) => `<button type="button" class="${k === lens ? "on" : ""}" data-ov4-lens="${k}" aria-pressed="${k === lens}">${OV4_LENS[k][0]}</button>`).join("")}</div><em>${OV4_LENS[lens][1]}</em></div>
        <form class="ov4-jump" data-ov4-jump><input name="t" placeholder="Any ticker" maxlength="12" aria-label="Open any ticker" autocomplete="off"><button type="submit" name="go" value="page">Open</button><button type="submit" name="go" value="zone" title="Read it in the Day Trader Zone">Day Trader Zone</button></form></div>
      ${OV4_ORDER[lens].map((k) => B[k]()).join("")}
      <details class="ov-detail" data-ov-detail${ovMoreOpen ? " open" : ""}><summary><span><b>More detail</b><i>options map, mood dial, top traders, risk radar</i></span><em aria-hidden="true"></em></summary>
        <div class="ov-detail-in">${mkBets()}${secCalm()}<div class="pulse-grid">${pulseGauge(r)}${heroPros(r)}${pulseRadar(r)}</div></div></details>
      ${ovWords()}
      <div class="deep-h"><span>Deep dive</span><i>briefings, big money, the President's posts, the crowd and today's runners are in Live</i><button type="button" class="btn" data-lv="liveview">Open Intraday view</button></div>
      ${user && user.role === "admin" ? '<p class="ov4-old"><button type="button" class="lnk" data-ov4-off>Owner only: show the previous Overview in this browser</button></p>' : ""}
    </section>`;
  }
  document.addEventListener("click", (e) => {
    if (currentView !== "home") return;
    const on = e.target.closest("[data-ov4-on]"), off = e.target.closest("[data-ov4-off]");
    if (on || off) { ovV4 = !!on; try { localStorage.setItem("mu-ov4", ovV4 ? "1" : "0"); } catch (err) {} lastRenderedView = null; renderAll(); return; }
    const l = e.target.closest("[data-ov4-lens]"); if (l) { setHorizon(l.getAttribute("data-ov4-lens")); return; }
    const g = e.target.closest("[data-ov4-go]"); if (g) { switchView(g.getAttribute("data-ov4-go")); return; }
    const z = e.target.closest("[data-ov4-dz]"); if (z) { dzGo(z.getAttribute("data-ov4-dz")); dzTab = "plan"; switchView("dayzone"); }
  });
  document.addEventListener("submit", (e) => {
    const fm = e.target.closest("[data-ov4-jump]"); if (!fm) return; e.preventDefault();
    const t = (fm.querySelector("input").value || "").trim().toUpperCase().replace(/[^A-Z0-9.^=-]/g, "").slice(0, 12); if (!t) return;
    if (e.submitter && e.submitter.value === "zone") { dzGo(t); dzTab = "plan"; switchView("dayzone"); } else openTicker(t);
  });

  // ======================= DAY TRADER ZONE (secDayZone, .dz): one name read for 30-minute, 1-hour and 4-hour trades =======================
  // Server: dayzone.py via /api/dayzone/{sym} and /api/dayzone-market. Arithmetic on Yahoo 5-minute bars: no model calls.
  // Five tabs so nothing needs a long scroll: the trade plan, the chart, volume and levels, the market behind the name, timing and risk.
  // Clicks re-render the .dz section alone (rerenderDz), never renderAll, so the chart and the scroll position survive.
  const DZ_H = [["30", "30 min"], ["60", "1 hour"], ["240", "4 hours"]], DZ_HN = { 30: "30 minutes", 60: "1 hour", 240: "4 hours" };
  const DZ_TABS = [["plan", "Trade plan"], ["chart", "Chart"], ["levels", "Volume and levels"], ["market", "Market"], ["timing", "Timing and risk"]];
  const DZ_SET = { 30: ["5", "5-minute candles, two sessions"], 60: ["15", "15-minute candles, five sessions"], 240: ["60", "1-hour candles, twenty sessions"] };
  const DZ_TREND = { up: ["Up", "up", ICON_UP], down: ["Down", "down", ICON_DOWN], side: ["Sideways", "flat", ICON_FLAT], none: ["Too little history", "flat", ICON_FLAT] };
  const DZ_ROLE = [["big", "Bigger picture", "Which way the larger move is going. Trades with it have the wind behind them."], ["trade", "Your trade", "The chart that matches how long you hold."], ["time", "Timing", "The small chart: used only to pick the moment."]];
  const DZ_CHK = { trend: "Trend", bigger: "Bigger picture", vwap: "Today's average", room: "Room to move", volume: "Volume", clock: "Time left", stretch: "Not stretched", market: "Market agrees", events: "No data release due" };
  const DZ_GROUP = [["today", "This session", "Made today. The freshest levels: everyone watching the name sees the same ones."],
    ["pre", "Before the open", "The high and low set before 9:30. Price often tests them in the first hour."],
    ["prior", "The session before", "Where the last full session topped, bottomed and closed. The most watched levels of all."],
    ["week", "Last week", "Bigger levels that matter most for trades held for hours."],
    ["pivot", "Pivot points", "Worked out from the last session's high, low and close. Many trading programs use the same sums, so price often reacts there."],
    ["volume", "Busiest prices", "Where the most shares changed hands. Price tends to slow down inside a busy zone and move fast outside it."],
    ["options", "Option levels", "Where the most option contracts sit. Dealers hedging those contracts can hold price near these lines."]];
  // Who sees the zone. DZ_MEMBERS = true shows it to every signed-in member (opened 2026-12-05); false makes it the
  // owner's again, plus a local preview on this machine only (address 127.0.0.1 with the mu-dz-preview flag set).
  const DZ_MEMBERS = true;
  let dzLocal = false; try { dzLocal = /^(127\.0\.0\.1|localhost)$/.test(location.hostname) && localStorage.getItem("mu-dz-preview") === "1"; } catch (e) {}
  const dzOpen = () => DZ_MEMBERS || dzLocal || !!(user && user.role === "admin");
  let dzSym = "SPY", dzH = "60", dzTab = "plan", dzMkt = null, dzChart = null, dzWhy = false, dzMktBusy = false;
  try { const s = JSON.parse(localStorage.getItem("mu-dz") || "{}"); if (/^[A-Z][A-Z0-9.-]{0,11}$/.test(s.sym || "")) dzSym = s.sym; if (DZ_H.some((x) => x[0] === s.h)) dzH = s.h; } catch (e) {}
  const dzRisk = { acct: "10000", pct: "1", entry: "", stop: "", target: "" };
  try { const s = JSON.parse(localStorage.getItem("mu-dz-risk") || "{}"); if (s.acct) dzRisk.acct = String(s.acct); if (s.pct) dzRisk.pct = String(s.pct); } catch (e) {}
  const dzData = {}, dzBusy = new Set();
  const dzSave = () => { try { localStorage.setItem("mu-dz", JSON.stringify({ sym: dzSym, h: dzH })); localStorage.setItem("mu-dz-risk", JSON.stringify({ acct: dzRisk.acct, pct: dzRisk.pct })); } catch (e) {} };
  const dzOk = () => { const hit = dzData[dzSym]; return hit && hit.j.status === "ok" ? hit.j : null; };
  const dzPx = (v) => (isNum(v) ? fnum(v, v < 10 ? 3 : 2) : "n/a");
  const dzUsd = (v) => (isNum(v) ? "$" + fnum(v, v < 10 ? 3 : 2) : "n/a");
  const dzClk = (m) => { const h = Math.floor(m / 60); return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
  const dzHM = (s) => { const [h, m] = String(s || "").split(":").map(Number); return isNum(h) && isNum(m) ? dzClk(h * 60 + m) : ""; };
  const dzSpan = (min) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? " " + (min % 60) + " min" : ""}` : `${min} min`);
  const dzDay = (iso) => { try { return new Date(iso + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }); } catch (e) { return iso; } };
  async function loadDz(sym, force) {
    if (STATIC_MODE || dzBusy.has(sym)) return; const hit = dzData[sym]; if (!force && hit && Date.now() - hit.at < 45000) return;
    dzBusy.add(sym); let j;
    try { const res = await api(`/api/dayzone/${encodeURIComponent(sym)}`, { cache: "no-store" });
      if (res.status === 401) { dzBusy.delete(sym); setTimeout(() => loadDz(sym, force), 4000); return; }
      j = await res.json(); } catch (e) { j = { status: "error" }; }
    if (j.status === "error" && hit && hit.j.status === "ok") { hit.at = Date.now() - 30000; hit.stale = true; }   // keep the last good read on screen and try again soon
    else dzData[sym] = { at: Date.now(), j };
    dzBusy.delete(sym); if (currentView === "dayzone" && dzSym === sym) rerenderDz();
  }
  async function loadDzMkt(force) {
    if (STATIC_MODE || dzMktBusy || (!force && dzMkt && Date.now() - dzMkt.at < 110000)) return; dzMktBusy = true;
    try { const res = await api("/api/dayzone-market", { cache: "no-store" }); const j = res.ok ? await res.json() : { status: "error" }; if (j.status === "ok" || !dzMkt) dzMkt = { at: Date.now(), j }; else dzMkt.at = Date.now() - 60000; }
    catch (e) { if (!dzMkt) dzMkt = { at: Date.now() - 60000, j: { status: "error" } }; }
    dzMktBusy = false; if (currentView === "dayzone" && dzTab === "market") rerenderDz();
    if (currentView === "home" && $("[data-ov4-trend]")) ovSwap("[data-ov4-trend]", ov4Trend());
  }
  function dzTick() {
    if (currentView !== "dayzone" || document.hidden) return; const hit = dzData[dzSym]; const live = hit && hit.j.state === "live";
    if (!hit || Date.now() - hit.at > (live ? 60000 : 300000)) loadDz(dzSym, true);
    if (dzTab === "market" && (!dzMkt || Date.now() - dzMkt.at > 120000)) loadDzMkt(true);
  }
  function dzGo(sym) {
    sym = String(sym || "").trim().toUpperCase().replace(/[^A-Z0-9.-]/g, "").slice(0, 12); if (!sym || sym === dzSym) return;
    dzSym = sym; dzRisk.entry = dzRisk.stop = dzRisk.target = ""; dzSave(); rerenderDz();
  }
  function rerenderDz() {
    const el = $("#app .dz"); if (!el || currentView !== "dayzone") return;
    const act = document.activeElement, fk = act && act.getAttribute && act.getAttribute("data-dz-risk"), pos = fk ? act.selectionStart : null;
    const tmp = document.createElement("div"); tmp.innerHTML = secDayZone(); el.replaceWith(tmp.firstElementChild); dzMount();
    if (fk) { const inp = $(`#app [data-dz-risk="${fk}"]`); if (inp) { inp.focus({ preventScroll: true }); try { inp.setSelectionRange(pos, pos); } catch (e) {} } }
  }
  function dzKill() { if (dzChart) { try { dzChart.ro.disconnect(); dzChart.chart.remove(); } catch (e) { /* already gone */ } dzChart = null; } }
  const dzClock = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
  const dzDate = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
  function dzMount() {
    dzKill(); if (currentView !== "dayzone" || dzTab !== "chart") return;
    const plot = $("#app .dz-plot"), d = dzOk(), LW = window.LightweightCharts; if (!plot || !d) return;
    const set = DZ_SET[dzH][0], bars = d.candles[set] || [];
    if (!LW || !bars.length) { plot.innerHTML = `<div class="dz-msg">${LW ? "No candles to draw yet." : "The chart library did not load."}</div>`; return; }
    plot.innerHTML = "";
    const up = tok("rise-400"), dn = tok("fall-400"), clk = (t) => dzClock.format(new Date(t * 1000)), dte = (t) => dzDate.format(new Date(t * 1000));
    const chart = mkChart(LW, plot, { width: plot.clientWidth, height: plot.clientHeight, layout: { background: { color: "transparent" }, textColor: tok("zinc-400"), fontSize: 11 },
      grid: { vertLines: { color: tokA("zinc-0", .03) }, horzLines: { color: tokA("zinc-0", .05) } }, rightPriceScale: { borderColor: tokA("zinc-0", .08) },
      localization: { timeFormatter: (t) => dte(t) + ", " + clk(t) + " ET" },
      timeScale: { borderColor: tokA("zinc-0", .08), timeVisible: true, secondsVisible: false, rightOffset: 4, tickMarkFormatter: (t, type) => (type < 3 ? dte(t) : clk(t)) }, crosshair: { mode: 0 } });
    const s = chart.addCandlestickSeries({ upColor: up, downColor: dn, borderVisible: false, wickUpColor: up, wickDownColor: dn, priceLineColor: tok("zinc-400") });
    s.setData(bars.map((b) => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4] })));
    const vol = chart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } });
    vol.setData(bars.map((b) => ({ time: b[0], value: b[5], color: b[4] >= b[1] ? tokA("rise-400", .26) : tokA("fall-400", .26) })));
    if (set !== "60" && (d.vwap_line || []).length) {                 // the day's average price, on the candles of that session only
      const step = set === "5" ? 300 : 900, first = d.vwap_line[0].t, pts = [];
      bars.filter((b) => b[0] >= first).forEach((b) => { const inside = d.vwap_line.filter((v) => v.t >= b[0] && v.t < b[0] + step); if (inside.length) pts.push({ time: b[0], value: inside[inside.length - 1].v }); });
      if (pts.length) chart.addLineSeries({ color: tok("caution-400"), lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }).setData(pts);
    }
    const shown = set === "5" ? bars.slice(-90) : bars, lo = Math.min(...shown.map((b) => b[3])), hi = Math.max(...shown.map((b) => b[2])), pad = (hi - lo) * 0.25;
    d.levels.filter((l) => l.price > lo - pad && l.price < hi + pad && !l.keys.includes("vwap")).sort((a, b) => Math.abs(a.dist_pct) - Math.abs(b.dist_pct)).slice(0, 6)
      .forEach((l) => { const nm = l.name.split(" + ")[0]; s.createPriceLine({ price: l.price, color: l.price >= d.last ? tokA("fall-400", .7) : tokA("rise-400", .7), lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: nm.length > 24 ? nm.slice(0, 23) + "…" : nm }); });
    const mv = d.plans[dzH].move;
    if (mv && d.state !== "closed") [1, -1].forEach((k) => s.createPriceLine({ price: d.last * (1 + k * mv.typical_pct / 100), color: tokA("zinc-200", .55), lineWidth: 1, lineStyle: 1, axisLabelVisible: true, title: k > 0 ? "usual reach" : "" }));
    if (set === "5") chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 90), to: bars.length + 4 }); else chart.timeScale().fitContent();
    const ro = new ResizeObserver(() => { if (plot.clientWidth) chart.applyOptions({ width: plot.clientWidth, height: plot.clientHeight }); }); ro.observe(plot);
    dzChart = { chart, ro };
  }
  // ---- the top: which name, how long you hold, which tab ----
  function dzBar() {
    const names = [...new Set(["SPY", "QQQ", ...activeList()])].filter((t) => /^[A-Z][A-Z0-9.]{0,9}$/.test(t)).slice(0, 14); if (!names.includes(dzSym)) names.unshift(dzSym);
    const hit = dzData[dzSym], d = dzOk();
    const stamp = dzBusy.has(dzSym) ? "Reading the bars…" : d ? (d.state === "live" ? `Bars to ${dzHM(d.as_of)} ET · refreshes every minute` : `${d.session_name}'s session`) + (hit.stale ? " · last good read" : "") : "";
    return `<div class="dz-bar">
        <div class="dz-pick"><div class="chs-chips">${names.map((t) => `<button type="button" class="chs-chip ${t === dzSym ? "on" : ""}" data-dz-sym="${esc(t)}">${esc(t)}</button>`).join("")}</div>
          <form class="chs-find" data-dz-find><input name="t" placeholder="Any ticker" maxlength="12" aria-label="Any US stock or ETF ticker" autocomplete="off"><button type="submit">Go</button></form></div>
        <div class="dz-hold"><span id="dz-hold-l">I hold a trade for</span><div class="pz-seg" role="group" aria-labelledby="dz-hold-l">${DZ_H.map(([k, l]) => `<button type="button" class="${k === dzH ? "on" : ""}" data-dz-h="${k}" aria-pressed="${k === dzH}">${l}</button>`).join("")}</div></div>
      </div>
      <div class="dz-nav"><div class="dz-tabs" role="tablist" aria-label="Day Trader Zone">${DZ_TABS.map(([k, l], i) => `<button type="button" role="tab" class="${k === dzTab ? "on" : ""}" data-dz-tab="${k}" aria-selected="${k === dzTab}"><i>${i + 1}</i>${l}</button>`).join("")}</div>
        <div class="dz-stamp"><span>${esc(stamp)}</span><button type="button" class="lnk" data-dz-refresh ${dzBusy.has(dzSym) ? "disabled" : ""}>Refresh</button></div></div>`;
  }
  function dzHero(d) {
    const p = d.plans[dzH], tone = p.lean === "up" ? "up" : p.lean === "down" ? "down" : "flat", st = stockFor(dzSym);
    const nm = (st && st.name) || INDEX_ETFS[dzSym] || (dzSym === "ES" ? "S&P 500 futures" : dzSym === "NQ" ? "Nasdaq-100 futures" : "");
    const when = d.state === "live" ? "Live session" : d.state === "pre" ? "Before the open" : "Market closed";
    const chips = p.checks.map((c) => `<span class="dz-ck ${c.ok === true ? "ok" : c.ok === false ? "no" : "na"}" title="${esc(c.text)}">${c.ok === true ? ICO.check : c.ok === false ? ICO.x : ""}${DZ_CHK[c.k] || c.k}</span>`).join("");
    const frac = p.of ? p.score / p.of : 0, R = 21, CIR = 2 * Math.PI * R;
    return `<div class="dz-hero ${tone} ${dzTab === "plan" ? "" : "mini"}">
        <div class="dz-id"><div class="dz-sym"><b>${esc(dzSym)}</b>${nm ? `<i>${esc(nm)}</i>` : ""}</div>
          <div class="dz-quote"><span class="num">${dzPx(d.last)}</span><em class="num ${cls(d.chg_pct)}">${arrow(d.chg_pct)}${fpct(d.chg_pct)}</em></div>
          <span class="dz-state ${d.state}"><i></i>${when}${d.state === "live" ? "" : ` · ${esc(d.session_name)} shown`}</span></div>
        <div class="dz-read"><span class="dz-eyebrow">${esc(DZ_HN[dzH])} trade</span><h3>${ICO_LEAN(tone)}${esc(p.head)}</h3><p>${esc(p.say)}</p></div>
        <div class="dz-score" title="Checks that line up out of those that could be read"><svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="${R}" class="bg"/><circle cx="26" cy="26" r="${R}" class="fg" stroke-dasharray="${(CIR * frac).toFixed(1)} ${CIR.toFixed(1)}" transform="rotate(-90 26 26)"/></svg><b class="num">${p.score}<i>/${p.of}</i></b><span>line up</span></div>
        <details class="dz-why" ${dzWhy ? "open" : ""}><summary data-dz-why><span class="dz-cks">${chips}</span><em>${dzWhy ? "Hide the detail" : "What each check means"}</em></summary>
          <ul>${p.checks.map((c) => `<li class="${c.ok === true ? "ok" : c.ok === false ? "no" : "na"}">${c.ok === true ? ICO.check : c.ok === false ? ICO.x : "<i></i>"}<b>${DZ_CHK[c.k] || c.k}</b><span>${esc(c.text)}</span></li>`).join("")}</ul></details>
      </div>`;
  }
  const ICO_LEAN = (tone) => `<span class="dz-arrow ${tone}">${tone === "up" ? ICON_UP : tone === "down" ? ICON_DOWN : ICON_FLAT}</span>`;
  // ---- tab 1: the trade plan ----
  function dzStepTime(d) {
    const live = d.state === "live", ev = (d.events || []).filter((e) => e.impact === "High" || e.impact === "Medium");
    const nextEv = live ? ev.find((e) => e.minute >= d.minute) : ev[0];
    const evTxt = nextEv ? `${esc(nextEv.title)} · ${dzClk(nextEv.minute)}${live ? ` (in ${dzSpan(nextEv.minute - d.minute)})` : ""}` : live ? "Nothing more listed today" : `None listed yet for ${esc(dzDay(d.events_day).split(",")[0])}`;
    const used = isNum(d.range_used) ? Math.round(d.range_used * 100) : null;
    const usedSay = used == null ? "" : used >= 100 ? "A full day's move is already done: follow-through gets harder." : used >= 70 ? "Most of a normal day's move is done." : used <= 35 ? "Little of a normal day's move is used: there is room." : "About half of a normal day's move is used.";
    const head = live ? d.phase : d.state === "pre" ? "Before the open" : "Market closed";
    const note = live ? d.phase_note : d.state === "pre" ? `Regular trading starts at 9:30 am ET. The numbers below are from ${d.session_name}; the levels are the ones today will have to deal with.` : `Nothing trades until the next open. Use this to plan: the numbers are from ${d.session_name} and the levels are for the next session.`;
    const leftOk = live && d.minutes_left >= +dzH;
    return `<article class="dz-step"><header><i>1</i><h4>Is it a good time?</h4></header>
        <div class="dz-big">${esc(head)}</div><p class="dz-say">${esc(note)}</p>
        <dl class="dz-facts">
          ${live ? `<div><dt>Time left today</dt><dd class="${leftOk ? "" : "warn"}">${dzSpan(d.minutes_left)}<small>${leftOk ? `enough for ${DZ_HN[dzH]}` : `less than ${DZ_HN[dzH]}`}</small></dd></div>` : d.state === "pre" && isNum(d.gap_pct) ? `<div><dt>Before the open</dt><dd class="${cls(d.gap_pct)}">${fpct(d.gap_pct)}<small>against ${esc(d.session_name)}'s close</small></dd></div>` : ""}
          <div><dt>${term("atr", "Day's range")} used${live ? "" : ` on ${esc(d.session_name)}`}</dt><dd>${used == null ? "n/a" : used + "%"}<small>of a normal day (${fnum(d.adr_pct, 1)}%)</small></dd><div class="dz-meter"><i style="width:${Math.min(100, used || 0)}%" class="${used >= 100 ? "full" : ""}"></i></div></div>
          <div><dt>${term("relvol", "Volume")}${live ? " so far" : ` on ${esc(d.session_name)}`}</dt><dd class="${isNum(d.rvol) && d.rvol >= 1.5 ? "up" : ""}">${isNum(d.rvol) ? d.rvol.toFixed(1) + "×" : "n/a"}<small>${isNum(d.rvol) ? (d.rvol >= 1.5 ? "far busier than normal" : d.rvol >= 1 ? "busier than normal" : "quieter than normal") : "no volume data"}</small></dd></div>
          <div><dt>Next data release</dt><dd class="txt">${evTxt}</dd></div>
        </dl>${usedSay ? `<p class="dz-tip">${usedSay}</p>` : ""}</article>`;
  }
  function dzTrendChip(r) { const t = DZ_TREND[r.trend] || DZ_TREND.none; return `<em class="dz-tr ${t[1]}">${t[2]}${t[0]}</em>`; }
  function dzStepWay(d) {
    const p = d.plans[dzH], rows = DZ_ROLE.map(([k, l, tip]) => { const r = d.reads[p.charts[k]] || { trend: "none", name: "" };
      const where = isNum(r.dist_pct) ? `${Math.abs(r.dist_pct).toFixed(2)}% ${r.dist_pct >= 0 ? "above" : "below"} its average` : "";
      return `<li class="${k}" title="${esc(tip)}"><span>${l}</span><b>${esc(r.name)} chart</b>${dzTrendChip(r)}<i>${where}</i></li>`; });
    const dirs = DZ_ROLE.map(([k]) => (d.reads[p.charts[k]] || {}).trend), n = (x) => dirs.filter((y) => y === x).length;
    const sum = n("up") === 3 ? ["All three charts point up.", "up"] : n("down") === 3 ? ["All three charts point down.", "down"] : n("up") === 2 ? ["Two of three point up; one does not agree.", "up"] : n("down") === 2 ? ["Two of three point down; one does not agree.", "down"] : ["The charts disagree: no clear direction.", "flat"];
    const all = ["5", "15", "30", "60", "240", "D"].map((tf) => { const r = d.reads[tf] || {}; return `<span><b>${esc((r.name || tf).replace("-minute", " min").replace("-hour", " hour"))}</b>${dzTrendChip(r)}${isNum(r.rsi) ? `<small title="${esc(G.rsi)}">RSI ${r.rsi}</small>` : ""}</span>`; }).join("");
    return `<article class="dz-step"><header><i>2</i><h4>Which way is it leaning?</h4></header>
        <div class="dz-big ${sum[1]}">${sum[0]}</div>
        <ol class="dz-way">${rows.join("")}</ol>
        <details class="dz-more"><summary>All six charts</summary><div class="dz-six">${all}</div><p class="dz-tip">Up means price is above its 20-candle average and that average is rising. Down is the mirror. Anything else is sideways.</p></details></article>`;
  }
  const dzReach = (l, mv) => (!mv || !isNum(l.dist_pct) ? ["", ""] : Math.abs(l.dist_pct) <= mv.typical_pct ? ["in reach", "ok"] : Math.abs(l.dist_pct) <= mv.big_pct ? ["a stretch", "mid"] : ["far", "far"]);
  function dzStepFar(d) {
    const p = d.plans[dzH], mv = p.move, tf = p.charts.time, noise = d.noise[tf] != null ? d.noise[tf] : d.noise["60"];
    if (!mv) return `<article class="dz-step"><header><i>3</i><h4>How far can it go?</h4></header><p class="dz-say">There are too few earlier sessions for ${esc(dzSym)} to measure a usual move.</p></article>`;
    const usd = (pct) => dzUsd(d.last * pct / 100), short = mv.minutes < +dzH;
    const lvl = (l, word) => { if (!l) return `<div><dt>${word}</dt><dd class="txt">Nothing mapped</dd></div>`; const [tag, c] = dzReach(l, mv); return `<div><dt>${word}</dt><dd class="txt">${esc(l.name)} · <span class="num">${dzPx(l.price)}</span><small class="num">${fpct(l.dist_pct)}${tag ? ` · <u class="dz-rc ${c}">${tag}</u>` : ""}</small></dd></div>`; };
    return `<article class="dz-step"><header><i>3</i><h4>How far can it go?</h4></header>
        <div class="dz-big"><span class="num">±${usd(mv.typical_pct)}</span> <small>the usual move in ${short ? "the " + dzSpan(mv.minutes) + " left" : DZ_HN[dzH]} (${mv.typical_pct.toFixed(2)}%)</small></div>
        <dl class="dz-facts">
          <div><dt>A big move, about 1 time in 5</dt><dd class="num">±${usd(mv.big_pct)}<small>${mv.big_pct.toFixed(2)}%</small></dd></div>
          ${d.implied && isNum(d.implied[dzH]) ? `<div><dt>What option prices expect</dt><dd class="num">±${usd(d.implied[dzH])}<small>${d.implied[dzH].toFixed(2)}% · from the ${esc(d.implied.gauge)} at ${fnum(d.implied.level, 1)}</small></dd></div>` : ""}
          <div><dt>One normal ${esc(TF_SHORT(tf))} candle</dt><dd class="num">${dzUsd(noise)}<small>anything closer is ordinary wiggle</small></dd></div>
          ${lvl(p.next_up, "Next ceiling")}${lvl(p.next_down, "Next floor")}
        </dl><p class="dz-tip">Measured on ${esc(dzSym)}'s last ${mv.n} sessions from ${d.state === "live" ? dzClk(Math.max(570, d.minute)) : "the open"}. A usual move, not a forecast.</p></article>`;
  }
  const TF_SHORT = (tf) => ({ 5: "5-minute", 15: "15-minute", 30: "30-minute", 60: "1-hour", 240: "4-hour", D: "daily" }[tf] || tf);
  function dzLadder(d, n) {
    const mv = d.plans[dzH].move, above = d.levels.filter((l) => l.dist_pct > 0.02), below = d.levels.filter((l) => l.dist_pct < -0.02), at = d.levels.filter((l) => Math.abs(l.dist_pct) <= 0.02);
    const row = (l) => { const [tag, c] = dzReach(l, mv); return `<li class="g-${l.group}"><i></i><span>${esc(l.name)}</span><b class="num">${dzPx(l.price)}</b><em class="num ${cls(l.dist_pct)}">${fpct(l.dist_pct)}</em><u class="dz-rc ${c}">${tag}</u></li>`; };
    const more = above.length + below.length - Math.min(n, above.length) - Math.min(n, below.length);
    return `<ul class="dz-ladder">${above.slice(-n).map(row).join("") || '<li class="none">No level mapped above</li>'}
        <li class="px"><i></i><span>${esc(dzSym)} now${at.length ? ` · at ${esc(at.map((l) => l.name).join(", "))}` : ""}</span><b class="num">${dzPx(d.last)}</b><em></em><u></u></li>
        ${below.slice(0, n).map(row).join("") || '<li class="none">No level mapped below</li>'}</ul>
      ${more > 0 ? `<button type="button" class="lnk dz-all" data-dz-tab="levels">See all ${d.levels.length} levels</button>` : ""}`;
  }
  function dzPlan(d) { return `<div class="dz-steps">${dzStepTime(d)}${dzStepWay(d)}${dzStepFar(d)}</div>`; }
  // ---- tab 2: the chart with its levels ----
  function dzChartTab(d) {
    const mv = d.plans[dzH].move;
    return `<div class="dz-main">
        <article class="dz-card dz-chartc"><header><h4>${esc(dzSym)} · ${DZ_SET[dzH][1]}</h4><div class="dz-key"><span><i class="k-vw"></i>Today's average price</span><span><i class="k-up"></i>Ceilings</span><span><i class="k-dn"></i>Floors</span>${mv && d.state !== "closed" ? '<span><i class="k-rc"></i>Usual reach</span>' : ""}</div></header>
          <div class="dz-plot" role="img" aria-label="${esc(dzSym)} candles with its levels"><div class="wdc-sk"></div></div></article>
        <article class="dz-card"><header><h4>Levels around price</h4><span class="dz-sub">nearest first · ${DZ_HN[dzH]} reach</span></header>${dzLadder(d, 5)}
          <p class="dz-tip">In reach: inside the usual move for your trade length. A stretch: needs a big move. Far: beyond even a big move.</p></article>
      </div>`;
  }
  // ---- tab 3: volume and levels ----
  function dzLevels(d) {
    const pf = d.profile, live = d.state === "live", last = live ? d.last : null;
    let prof = '<p class="dz-say">No volume was reported for this session, so the busiest prices cannot be drawn.</p>';
    if (pf && pf.bins.length) { const max = Math.max(...pf.bins.map((b) => b[1])) || 1, bins = [...pf.bins].reverse(), ref = d.last;
      prof = `<div class="dz-prof" role="img" aria-label="Volume by price">${bins.map((b, i) => { const top = b[0] + pf.step, inVa = b[0] >= pf.val - 1e-9 && top <= pf.vah + 1e-9, isPoc = pf.poc >= b[0] && pf.poc < top, here = ref >= b[0] && ref < top;
        return `<div class="${inVa ? "va" : ""} ${isPoc ? "poc" : ""} ${here ? "here" : ""}"><span class="num">${i % 3 === 0 || isPoc || here ? dzPx(b[0]) : ""}</span><i style="width:${(b[1] / max * 100).toFixed(1)}%"></i>${isPoc ? "<em>busiest price</em>" : here ? `<em>${live ? "price now" : "the close"}</em>` : ""}</div>`; }).join("")}</div>
        <dl class="dz-facts three"><div><dt>Busiest price</dt><dd class="num">${dzPx(pf.poc)}</dd></div><div><dt>Busy zone</dt><dd class="num">${dzPx(pf.val)} to ${dzPx(pf.vah)}</dd></div><div><dt>Price is</dt><dd class="txt">${d.last > pf.vah ? "above the busy zone" : d.last < pf.val ? "below the busy zone" : "inside the busy zone"}</dd></div></dl>`; }
    const sd = d.vwap_sd, z = isNum(d.vwap) && sd > 0 ? (d.last - d.vwap) / sd : null, zc = z == null ? 50 : Math.max(2, Math.min(98, 50 + z * 20));
    const bands = isNum(d.vwap) ? `<div class="dz-band"><div class="dz-band-track"><i style="left:${zc}%"></i></div><div class="dz-band-ax num"><span>${dzPx(d.vwap - 2 * sd)}</span><span>${dzPx(d.vwap - sd)}</span><span><b>${dzPx(d.vwap)}</b></span><span>${dzPx(d.vwap + sd)}</span><span>${dzPx(d.vwap + 2 * sd)}</span></div><div class="dz-band-ax lab"><span>far below</span><span>below</span><span>average</span><span>above</span><span>far above</span></div></div>
        <p class="dz-say">${z == null ? "" : Math.abs(z) < 0.5 ? `Price ${live ? "is" : "closed"} close to the day's average: neither side is in charge.` : `Price ${live ? "is" : "closed"} ${Math.abs(z).toFixed(1)} normal swings ${z > 0 ? "above" : "below"} the day's average${Math.abs(z) >= 2 ? ": that is stretched, and stretched prices often drift back toward the average." : z > 0 ? ": buyers have been ahead." : ": sellers have been ahead."}`}</p>` : '<p class="dz-say">The day\'s average price needs volume, which this name does not report.</p>';
    const o = d.options, opt = !o ? "" : `<article class="dz-card"><header><h4>Option levels</h4><span class="dz-sub">from ${esc(o.from || "")} options</span></header>
        <div class="dz-big ${o.regime === "positive" ? "up" : "warn"}">${o.regime === "positive" ? "Calm side" : "Jumpy side"}</div>
        <p class="dz-say">${o.regime === "positive" ? "Dealers' hedging tends to work against moves here, so swings are usually smaller." : "Dealers' hedging tends to add to moves here, so swings are usually bigger."}</p>
        <dl class="dz-facts"><div><dt>Options ceiling</dt><dd class="num">${dzPx(o.call_wall)}</dd></div><div><dt>Options floor</dt><dd class="num">${dzPx(o.put_wall)}</dd></div><div><dt>Calm / jumpy line</dt><dd class="num">${dzPx(o.flip)}</dd></div><div><dt>Magnet</dt><dd class="num">${dzPx(o.magnet)}</dd></div>
          ${isNum(o.pc) ? `<div><dt>Puts traded per call</dt><dd class="num">${o.pc.toFixed(2)}<small>${esc(o.pc_mood || "")}</small></dd></div>` : ""}</dl></article>`;
    const mv = d.plans[dzH].move;
    const groups = DZ_GROUP.map(([g, title, tip]) => { const rows = d.levels.filter((l) => l.group === g); if (!rows.length) return "";
      return `<tbody><tr class="gh"><th colspan="4"><b>${title}</b><span>${tip}</span></th></tr>${rows.map((l) => { const [tag, c] = dzReach(l, mv); return `<tr><td>${esc(l.name)}</td><td class="num">${dzPx(l.price)}</td><td class="num ${cls(l.dist_pct)}">${fpct(l.dist_pct)}</td><td><u class="dz-rc ${c}">${tag}</u></td></tr>`; }).join("")}</tbody>`; }).join("");
    return `<div class="dz-two">
        <div class="dz-col"><article class="dz-card"><header><h4>Where the trading happened</h4><span class="dz-sub">${live ? "today so far" : esc(d.session_name) + "'s session"} · shares by price</span></header>${prof}
            <p class="dz-tip">Estimated from 5-minute bars. The shaded band holds about 70% of the shares traded.</p></article>
          <article class="dz-card"><header><h4>Stretch from the day's average</h4><span class="dz-sub">VWAP and its bands</span></header>${bands}</article></div>
        <div class="dz-col">${opt}<article class="dz-card"><header><h4>Every level, and why it matters</h4><span class="dz-sub">distance from ${dzPx(d.last)} · ${DZ_HN[dzH]} reach</span></header>
            <div class="dz-tblw tall"><table class="dz-tbl"><thead><tr><th>Level</th><th>Price</th><th>Away</th><th>Reach</th></tr></thead>${groups}</table></div></article></div>
      </div>`;
  }
  // ---- tab 4: the market behind the name ----
  function dzMarket(d) {
    const M = dzMkt && dzMkt.j.status === "ok" ? dzMkt.j : null;
    if (!M) return `<div class="dz-two"><article class="dz-card"><p class="dz-say">${dzMkt ? "The market backdrop could not load just now. It will try again shortly." : "Reading the four index funds and the eleven sectors…"}</p><div class="wdc-sk dz-sk"></div></article></div>`;
    const tfs = [["30", "30 min"], ["60", "1 hour"], ["240", "4 hours"], ["D", "Day"]], closed = M.state !== "open";
    const idx = M.indexes.map((x) => `<tr><td><button type="button" class="lnk" data-dz-sym="${esc(x.symbol)}">${esc(x.symbol)}</button><small>${esc(x.name)}</small></td><td class="num">${dzPx(x.last)}</td><td class="num ${cls(x.chg_pct)}">${fpct(x.chg_pct)}</td>${tfs.map(([k]) => `<td>${dzTrendChip({ trend: x.trend[k] })}</td>`).join("")}<td class="${x.above_vwap ? "up" : "down"}">${x.above_vwap ? "above" : "below"}</td></tr>`).join("");
    const downs = M.indexes.filter((x) => x.trend[dzH] === "down").length, ups = M.indexes.filter((x) => x.trend[dzH] === "up").length;
    const idxSay = ups >= 3 ? `On the ${TF_SHORT(dzH)} chart most index funds point up: the market is a tailwind for trades up.` : downs >= 3 ? `On the ${TF_SHORT(dzH)} chart most index funds point down: the market is a tailwind for trades down.` : `On the ${TF_SHORT(dzH)} chart the index funds do not agree: the market gives no help either way.`;
    const max = Math.max(0.2, ...M.sectors.map((s) => Math.abs(s.chg_pct || 0)));
    const sec = M.sectors.map((s) => `<li><span>${esc(s.name)}</span><div class="dz-sbar ${cls(s.chg_pct)}"><i style="width:${(Math.abs(s.chg_pct || 0) / max * 50).toFixed(1)}%"></i></div><b class="num ${cls(s.chg_pct)}">${fpct(s.chg_pct)}</b></li>`).join("");
    const nS = M.sectors.length, vx = M.vix && M.vix.VIX, vday = vx ? vx.last / Math.sqrt(252) : null;
    const MOOD = { calm: "Calm", normal: "Normal", nervous: "Nervous", stressed: "Stressed" };
    const ev = (M.events || []).filter((e) => e.country === "USD" || e.impact === "High");
    const evs = ev.length ? `<ul class="dz-ev">${ev.map((e) => `<li class="${e.impact === "High" ? "hi" : ""}"><time class="num">${dzClk(e.minute)}</time><span>${esc(e.title)}${e.country && e.country !== "USD" ? ` <small>${esc(e.country)}</small>` : ""}</span><em>${e.impact === "High" ? "Big" : e.impact === "Medium" ? "Medium" : "Small"}</em><small>${e.forecast ? "expected " + esc(e.forecast) : ""}${e.previous ? (e.forecast ? " · " : "") + "last " + esc(e.previous) : ""}</small></li>`).join("")}</ul>` : `<p class="dz-say">No US data releases are listed for ${esc(dzDay(M.events_day))} yet.</p>`;
    const S = (!STATIC_MODE && liveScan && liveScan.rows) ? liveScan : report && report.scan;
    const movers = ((S && S.rows) || []).filter((x) => x.qualifies !== false && /^[A-Z][A-Z0-9.]{0,9}$/.test(x.ticker)).slice(0, 10).map((x) => { const q = qp(x.ticker, x); return `<button type="button" class="dz-mv" data-dz-sym="${esc(x.ticker)}"><b>${esc(x.ticker)}</b><em class="num ${cls(q.chg)}">${fpct(q.chg, 1)}</em></button>`; }).join("");
    const rs = d && isNum(d.vs_market) ? `<article class="dz-card"><header><h4>${esc(dzSym)} against the S&P 500</h4><span class="dz-sub">${closed ? esc(d.session_name) : "today"}</span></header>
        <div class="dz-big ${cls(d.vs_market)}"><span class="num">${fpct(d.vs_market)}</span> <small>${d.vs_market > 0.15 ? "stronger than the market" : d.vs_market < -0.15 ? "weaker than the market" : "moving with the market"}</small></div>
        <p class="dz-say">${esc(dzSym)} ${fpct(d.chg_pct)} against the S&P 500 fund ${fpct(d.chg_pct - d.vs_market)}. Names that hold up while the market falls, or lag while it rises, are the ones traders single out.</p></article>` : "";
    return `<div class="dz-two">
        <div class="dz-col"><article class="dz-card"><header><h4>The four index funds</h4><span class="dz-sub">${closed ? "as of the last close" : "bars to " + esc(dzHM(M.at)) + " ET"}</span></header>
            <div class="dz-tblw"><table class="dz-tbl idx"><thead><tr><th>Fund</th><th>Price</th><th>Day</th>${tfs.map(([k, l]) => `<th class="${k === dzH ? "sel" : ""}">${l}</th>`).join("")}<th title="Against the day's average price">Day's average</th></tr></thead><tbody>${idx}</tbody></table></div>
            <p class="dz-say">${idxSay}</p></article>
          ${rs}
          <article class="dz-card"><header><h4>Data releases</h4><span class="dz-sub">${esc(dzDay(M.events_day))} · New York time</span></header>${evs}
            <p class="dz-tip">Prices can jump the second a big number comes out. Many day traders stand aside for the minutes around it.</p></article></div>
        <div class="dz-col"><article class="dz-card"><header><h4>The eleven sectors</h4><span class="dz-sub">${M.sectors_up} of ${nS} up · ${M.sectors_above_vwap} of ${nS} above their day's average</span></header>
            ${nS ? `<ul class="dz-sec">${sec}</ul><p class="dz-say">${M.sectors_up >= 8 ? "Almost every sector is up: a broad move, the kind that tends to last." : M.sectors_up <= 3 ? "Almost every sector is down: broad selling." : "A split market: money is moving between sectors, not into or out of stocks as a whole."}</p>` : '<p class="dz-say">Sector data could not load just now.</p>'}</article>
          ${vx ? `<article class="dz-card"><header><h4>Fear gauge</h4><span class="dz-sub">${term("vix", "VIX")}</span></header>
            <div class="dz-big ${M.vix.mood === "calm" || M.vix.mood === "normal" ? "" : "warn"}"><span class="num">${fnum(vx.last, 1)}</span> <small>${MOOD[M.vix.mood] || ""}${isNum(vx.prev) ? ` · ${vx.last >= vx.prev ? "up" : "down"} from ${fnum(vx.prev, 1)}` : ""}</small></div>
            <p class="dz-say">Option prices expect the S&P 500 to move about ${fnum(vday, 1)}% in a day. ${vx.last >= 20 ? "Above 20, swings are bigger and stops get hit more easily." : "Under 20, days are usually orderly."}</p></article>` : ""}
          ${movers ? `<article class="dz-card"><header><h4>Moving on unusual volume</h4><span class="dz-sub">from the scanner · tap to read one here</span></header><div class="dz-mvs">${movers}</div></article>` : ""}</div>
      </div>`;
  }
  // ---- tab 5: timing and risk ----
  function dzRiskCalc(d) {
    const p = d.plans[dzH], up = p.lean !== "down", stopL = up ? p.next_down : p.next_up, tgtL = up ? p.next_up : p.next_down;
    const def = { entry: d.last, stop: stopL ? stopL.price : null, target: tgtL ? tgtL.price : null };
    const val = (k) => { const v = parseFloat(dzRisk[k]); return isNum(v) && v > 0 ? v : def[k]; };
    const entry = val("entry"), stop = val("stop"), target = val("target"), acct = parseFloat(dzRisk.acct), pct = parseFloat(dzRisk.pct);
    const out = []; let res = "";
    if (!isNum(entry) || !isNum(stop) || !(acct > 0) || !(pct > 0)) res = '<p class="dz-say">Fill in the account size, the share of it you accept losing, the entry and the exit-if-wrong price.</p>';
    else if (Math.abs(entry - stop) < 1e-9) res = '<p class="dz-say">The entry and the exit-if-wrong price are the same.</p>';
    else { const long = stop < entry, rps = Math.abs(entry - stop), budget = acct * pct / 100, shares = Math.floor(budget / rps), cost = shares * entry, reward = isNum(target) ? (long ? target - entry : entry - target) : null, rr = reward != null ? reward / rps : null;
      const tf = p.charts.time, noise = d.noise[tf] != null ? d.noise[tf] : d.noise["60"], mv = p.move;
      if (isNum(noise) && rps < noise) out.push(`The exit is ${dzUsd(rps)} from the entry: closer than one normal ${TF_SHORT(tf)} candle (${dzUsd(noise)}). Ordinary wiggle can reach it.`);
      if (reward != null && reward <= 0) out.push(`The target is on the wrong side of the entry for a trade ${long ? "up" : "down"}.`);
      if (rr != null && rr > 0 && rr < 1.5) out.push(`The possible gain is ${rr.toFixed(1)} times the possible loss. Below about 2, a trader has to be right most of the time just to break even.`);
      if (mv && reward != null && reward > 0 && reward / entry * 100 > mv.big_pct) out.push(`The target is ${(reward / entry * 100).toFixed(2)}% away: more than a big ${DZ_HN[dzH]} move for ${esc(dzSym)} (${mv.big_pct.toFixed(2)}%).`);
      if (cost > acct) out.push(`${shares.toLocaleString("en-US")} shares cost ${dzUsd(cost)}, more than the account. Without borrowing, the most it can hold is ${Math.floor(acct / entry).toLocaleString("en-US")} shares.`);
      res = `<dl class="dz-facts three"><div><dt>Trade direction</dt><dd class="txt ${long ? "up" : "down"}">${long ? "Up (buy first)" : "Down (sell first)"}</dd></div>
          <div><dt>Shares</dt><dd class="num">${shares.toLocaleString("en-US")}<small>${dzUsd(cost)} at the entry</small></dd></div>
          <div><dt>Most you lose</dt><dd class="num down">${dzUsd(shares * rps)}<small>${dzUsd(rps)} a share</small></dd></div>
          <div><dt>Gain at the target</dt><dd class="num ${reward > 0 ? "up" : ""}">${reward != null && reward > 0 ? dzUsd(shares * reward) : "n/a"}<small>${reward != null && reward > 0 ? dzUsd(reward) + " a share" : ""}</small></dd></div>
          <div><dt>Gain for each $1 risked</dt><dd class="num ${rr >= 2 ? "up" : rr != null && rr < 1 ? "down" : ""}">${rr != null && rr > 0 ? "$" + rr.toFixed(1) : "n/a"}</dd></div>
          <div><dt>Budget for this trade</dt><dd class="num">${dzUsd(budget)}<small>${fnum(pct, pct % 1 ? 1 : 0)}% of the account</small></dd></div></dl>
        ${out.length ? `<ul class="dz-warns">${out.map((x) => `<li>${x}</li>`).join("")}</ul>` : ""}`; }
    const inp = (k, lab, ph, pre) => `<label><span>${lab}</span><div>${pre === "$" ? "<i>$</i>" : ""}<input type="text" inputmode="decimal" data-dz-risk="${k}" value="${esc(dzRisk[k])}" placeholder="${isNum(ph) ? dzPx(ph) : ""}" autocomplete="off" maxlength="12">${pre === "%" ? "<i>%</i>" : ""}</div></label>`;
    return `<article class="dz-card dz-risk"><header><h4>Size a trade</h4><span class="dz-sub">a calculator, not a signal</span></header>
        <div class="dz-form">${inp("acct", "Account size", null, "$")}${inp("pct", "Share you accept losing", null, "%")}${inp("entry", "Entry price", def.entry, "$")}${inp("stop", "Exit if wrong", def.stop, "$")}${inp("target", "Target", def.target, "$")}</div>
        <div id="dz-risk-out">${res}</div>
        <p class="dz-tip">Blank boxes use the price now and the nearest levels${stopL ? ` (${esc(stopL.name)} and ${tgtL ? esc(tgtL.name) : "no level beyond"})` : ""}. Type your own numbers to replace them. Your account size stays in this browser.</p></article>`;
  }
  function dzTiming(d) {
    const ck = d.clock || [], max = Math.max(0.01, ...ck.map((c) => c.move || 0)), live = d.state === "live", nowB = live ? Math.floor((Math.min(959, d.minute) - 570) / 30) * 30 + 570 : -1;
    const bars = ck.map((c) => `<div class="${c.m === nowB ? "now" : ""}" title="${dzClk(c.m)} to ${dzClk(c.m + 30)}: usual move ${fnum(c.move, 2)}%${isNum(c.vol) ? ", " + fnum(c.vol, 0) + "% of the day's volume" : ""}"><em class="num">${fnum(c.move, 2)}</em><i style="height:${Math.max(4, c.move / max * 100).toFixed(1)}%"></i><span>${c.m % 60 === 0 ? dzClk(c.m).replace(":00", "") : c.m === 570 ? "9:30" : ""}</span></div>`).join("");
    const top = ck.length ? ck.reduce((a, b) => (b.move > a.move ? b : a)) : null, low = ck.length ? ck.reduce((a, b) => (b.move < a.move ? b : a)) : null, first = ck[0];
    const ckSay = top && low ? `${esc(dzSym)} usually moves most between ${dzClk(top.m)} and ${dzClk(top.m + 30)} (${fnum(top.move, 2)}%) and least between ${dzClk(low.m)} and ${dzClk(low.m + 30)} (${fnum(low.move, 2)}%).${first && isNum(first.vol) ? ` The first half hour carries about ${fnum(first.vol, 0)}% of the day's volume.` : ""}` : "";
    const hist = DZ_H.map(([k, l]) => { const mv = d.plans[k].move; if (!mv) return ""; const w = (x) => (x / mv.n * 100).toFixed(1);
      return `<li class="${k === dzH ? "sel" : ""}"><b>${l}</b><div class="dz-udb" role="img" aria-label="${mv.up} up, ${mv.flat} flat, ${mv.down} down"><i class="u" style="width:${w(mv.up)}%"></i><i class="f" style="width:${w(mv.flat)}%"></i><i class="d" style="width:${w(mv.down)}%"></i></div><span class="num"><u class="up">${mv.up} up</u> · ${mv.flat} flat · <u class="down">${mv.down} down</u></span><em class="num">usual ±${mv.typical_pct.toFixed(2)}% · big ±${mv.big_pct.toFixed(2)}%</em></li>`; }).join("");
    const from = live ? dzClk(Math.max(570, d.minute)) : "the open";
    const sess = [["Opening rush", 570, 600], ["Morning trend", 600, 690], ["Midday lull", 690, 810], ["Afternoon build", 810, 900], ["Power hour", 900, 960]].map(([n, a, b]) => `<span class="${live && d.minute >= a && d.minute < b ? "now" : ""}" style="flex:${b - a}"><b>${n}</b><i>${dzClk(a).replace(" am", "").replace(" pm", "")}</i></span>`).join("");
    return `<div class="dz-two">
        <div class="dz-col"><article class="dz-card"><header><h4>When ${esc(dzSym)} moves</h4><span class="dz-sub">usual move per half hour, % · last ${d.sessions_used} sessions</span></header>
            <div class="dz-clock">${bars}</div><div class="dz-sess">${sess}</div><p class="dz-say">${ckSay}</p></article>
          <article class="dz-card"><header><h4>From ${esc(from)}, in earlier sessions</h4><span class="dz-sub">how ${esc(dzSym)} finished each window</span></header>
            <ul class="dz-hist">${hist}</ul><p class="dz-tip">A count of what happened, not odds for today. When up and down are close to even, the clock alone tells you nothing about direction.</p></article></div>
        <div class="dz-col">${dzRiskCalc(d)}</div>
      </div>`;
  }
  function secDayZone() {
    const hit = dzData[dzSym], d = dzOk();
    if (!hit) loadDz(dzSym); if (dzTab === "market" && !dzMkt) loadDzMkt();
    let body;
    if (STATIC_MODE) body = '<div class="dz-empty"><b>Sign in to open the Day Trader Zone</b><p>It reads live 5-minute bars, which the saved copy of the site does not carry.</p></div>';
    else if (!hit) body = `<div class="dz-steps">${[1, 2, 3].map(() => '<article class="dz-step"><div class="wdc-sk dz-sk"></div></article>').join("")}</div><div class="dz-empty"><p>Reading ${esc(dzSym)}'s last 60 days of 5-minute bars…</p></div>`;
    else if (!d) body = `<div class="dz-empty"><b>${hit.j.status === "error" ? `${esc(dzSym)} could not load just now` : `No 5-minute history for ${esc(dzSym)}`}</b><p>${hit.j.status === "error" ? "The price feed did not answer. It will try again when you press Refresh." : "The zone reads US stocks and ETFs, such as SPY, QQQ or NVDA. For the S&P 500 or Nasdaq-100 futures type ES or NQ."}</p><div class="wl-sugg">${["SPY", "QQQ", "NVDA", "TSLA", "AAPL", "ES"].map((t) => `<button type="button" data-dz-sym="${t}">${t}</button>`).join("")}</div></div>`;
    else body = dzHero(d) + (dzTab === "chart" ? dzChartTab(d) : dzTab === "levels" ? dzLevels(d) : dzTab === "market" ? dzMarket(d) : dzTab === "timing" ? dzTiming(d) : dzPlan(d));
    const foot = dzTab === "plan" ? "Read in this order: is it a good time, which way is it leaning, how far can it go. Prices: Yahoo Finance 5-minute bars, regular session only; some names run up to 15 minutes behind. Usual moves are measured on each name's own earlier sessions. This describes the market; it does not tell anyone to buy or sell. Information, not advice."
      : "Yahoo Finance 5-minute bars, regular session only. This describes the market; it does not tell anyone to buy or sell. Information, not advice.";
    return `<section class="dz" data-dz>${dzBar()}${body}<p class="dz-foot">${foot}</p></section>`;
  }
  document.addEventListener("click", (e) => {
    if (currentView !== "dayzone") return;
    const s = e.target.closest("[data-dz-sym]"); if (s) { dzGo(s.getAttribute("data-dz-sym")); return; }
    const h = e.target.closest("[data-dz-h]"); if (h) { dzH = h.getAttribute("data-dz-h"); dzRisk.stop = dzRisk.target = ""; dzSave(); rerenderDz(); return; }
    const t = e.target.closest("[data-dz-tab]"); if (t) { dzTab = t.getAttribute("data-dz-tab"); rerenderDz(); const v = $("#app .view"); if (v) v.scrollTop = 0; return; }
    if (e.target.closest("[data-dz-refresh]")) { loadDz(dzSym, true); if (dzTab === "market") loadDzMkt(true); rerenderDz(); return; }
    if (e.target.closest("[data-dz-why]")) { dzWhy = !dzWhy; const em = e.target.closest("summary").querySelector("em"); if (em) em.textContent = dzWhy ? "Hide the detail" : "What each check means"; }
  });
  document.addEventListener("submit", (e) => { const fm = e.target.closest("[data-dz-find]"); if (!fm) return; e.preventDefault(); dzGo(fm.querySelector("input").value); });
  document.addEventListener("input", (e) => {
    const inp = e.target.closest && e.target.closest("[data-dz-risk]"); if (!inp) return;
    dzRisk[inp.getAttribute("data-dz-risk")] = inp.value.replace(/[^0-9.]/g, ""); dzSave();
    const d = dzOk(), out = $("#dz-risk-out"); if (!d || !out) return;
    const tmp = document.createElement("div"); tmp.innerHTML = dzRiskCalc(d); const fresh = tmp.querySelector("#dz-risk-out"); if (fresh) out.innerHTML = fresh.innerHTML;
  });

  function viewHtml(r) {
    switch (currentView) {
      case "home": return `<div class="view home"><div class="col-main">${secOverview(r)}</div>${secToday(r)}</div>`;
      case "live": return `<div class="view home live"><div class="col-main">${secLive(r)}</div>${secToday(r)}</div>`;
      case "liveview": return `<div class="view home liveview"><div class="col-main">${secLiveViewHead(r)}${secBrief(r)}<div class="home-hero">${secBigMoney(r)}${secVoices(r)}</div>${secCrowd(r)}${secPros(r)}${secOdds(r)}<div class="home-top">${moodPanel(r)}${verdictPanel(r)}</div>${secRunners(r)}${secMeaning(r)}</div>${secToday(r)}</div>`;
      case "charts": if (!(user && user.role === "admin")) { currentView = "home"; return viewHtml(r); } return `<div class="view one chs-view">${secCharts()}</div>`;
      case "dayzone": if (!dzOpen()) { currentView = "home"; return viewHtml(r); } return `<div class="view one dz-view">${secDayZone()}</div>`;
      case "gex": gxFresh = true; return `<div class="view one gx-view">${secGex()}</div>`;
      case "map": setTimeout(() => { mountMap(); if (!mapData && !mapBusy && mapSym) loadMap(mapSym); }, 0); return `<div class="view one cm-view">${secMap()}</div>`;
      case "record": if (!(user && user.role === "admin")) { currentView = "home"; return viewHtml(r); } return `<div class="view one">${secRecord()}</div>`;
      case "crypto": setTimeout(sizeCry, 0); return `<div class="view one cry-embed"><iframe id="cry-frame" title="OneView Crypto" allow="fullscreen" src="${esc((API || "") + "/crypto-flux?embed=1" + (API && authToken ? "#st=" + authToken : ""))}"></iframe></div>`;   // live order flow, inside the app
      case "earnings": return `<div class="view one ea-view">${secEarningsCal()}</div>`;
      case "xray": return `<div class="view one xr-view">${secXray()}</div>`;
      case "bigbets": return `<div class="view one bb-view">${secBigBets()}</div>`;
      case "check": if (!(user && user.role === "admin")) { currentView = "home"; return viewHtml(r); } return `<div class="view one">${secCheck()}</div>`;
      case "desk": if (!(user && user.role === "admin")) { currentView = "home"; return viewHtml(r); } return `<div class="view one">${secDesk()}</div>`;
      case "guide": return `<div class="view one">${secGuide()}</div>`;
      case "watch": return `<div class="view one">${secWatchPage(r)}</div>`;
      case "ticker": return `<div class="view one ticker-view">${secTickerPage(r)}</div>`;
      case "admin": if (!(user && user.role === "admin")) { currentView = "home"; return viewHtml(r); } return `<div class="view one admin-view">${secAdmin()}</div>`;
      case "scan": return `<div class="view sub">${subTabs("scan")}<div class="subview">${subTab.scan === "lowfloat" ? secLowFloat(r) : secScan(r)}</div></div>`;
      case "stock": return `<div class="view stock">${secStocks(r)}</div>`;
      case "theme": return `<div class="view one tms-view">${secUsThemes(r)}</div>`;
      case "smart": return `<div class="view sub">${subTabs("smart")}<div class="subview">${subTab.smart === "options" ? secOptions(r) : secSmart(r)}</div></div>`;
      case "macro": return `<div class="view one ctx-view">${secContext(r)}</div>`;
      default: currentView = "home"; return viewHtml(r);
    }
  }
  function secTickerPage(r) {
    const t = tickerSel; if (!t) { currentView = "home"; return viewHtml(r); }
    const s = stockFor(t), q = (r.lite || {})[t], src = s || q || {};
    const a = (s && s.ai) || {}; const st = a.stance ? a.stance.choice : null; const it = a.intraday ? ST.intraday[a.intraday.choice] : null;
    const watched = isWatched(t);
    const hero = `<header class="tk-hero">
      <button class="btn sm ghost" data-back-home>‹ Home</button>
      <div class="tk-id tk-id-l">${tlogo(t, "xl")}<div class="tk-sym">${esc(t)}</div><div class="tk-name">${esc(src.name || "")}${src.sector ? ` <span class="muted">· ${esc(src.sector)}</span>` : ""}${src.kind ? ` <span class="tag ${src.kind === "ETF" ? "acc" : ""}">${esc(src.kind)}</span>` : ""}${ETF_KINDS.has(kindOf(t)) ? "" : " " + capTag(t)}</div></div>
      <div class="tk-price">${priceHtml(t, src)}<span class="muted" data-qstamp style="font-size:12px">${quoteStamp()}</span></div>
      ${verdictFor(s || (q ? { ...q, ticker: t } : null)) ? `<div class="tk-verdict">${verdictBlock(s || { ...q, ticker: t }, { whyN: 4 })}</div>` : `<div class="tk-verdict verdict flat"><div class="verdict-word">${analyzing.has(t) ? "ANALYSING" : s ? "NO VERDICT" : "QUOTE ONLY"}</div><div class="verdict-why">${analyzing.has(t) ? "About 20 seconds: history, news, smart money, options and the model reads." : s ? "The model did not return a stance for this build." : STATIC_MODE ? "Daily technicals only on the public copy." : "Press Analyze for the full model read."}</div></div>`}
      <div class="tk-actions">${!s && !STATIC_MODE ? `<button class="btn sm" data-analyze="${esc(t)}" ${analyzing.has(t) ? "disabled" : ""}>${analyzing.has(t) ? "Analysing…" : "Analyze"}</button>` : ""}<a class="btn sm ghost" href="${tvLink(t)}" target="_blank" rel="noopener">Open chart</a>${watched ? `<button class="btn sm ghost" data-remove="${esc(t)}">Remove from watchlist</button>` : `<button class="btn sm" data-add-ticker="${esc(t)}">Add to watchlist</button>`}</div>
    </header>`;
    let body;
    if (s) body = stockDetail(s, r);
    else if (q) { const tech = q.technicals || {}; body = `<div class="card"><div class="grid c4" style="border:0"><div class="tile"><div class="tile-label">Trend</div><div class="tile-value small ${{ up: "up", down: "down" }[tech.trend] || "flat"}">${tech.trend || "n/a"}</div></div><div class="tile"><div class="tile-label">${term("rsi", "RSI 14")}</div><div class="tile-value">${fnum(tech.rsi14, 0)}</div></div><div class="tile"><div class="tile-label">Moves a day</div><div class="tile-value">${fpct(tech.atr_pct, 1, false)}</div></div><div class="tile"><div class="tile-label">vs 20-day avg</div><div class="tile-value ${cls(tech.dist_sma20_pct)}">${fpct(tech.dist_sma20_pct, 1)}</div></div><div class="tile"><div class="tile-label">1m / 3m</div><div class="tile-value"><span class="${cls(tech.ret_1m)}">${fpct(tech.ret_1m, 1)}</span> / <span class="${cls(tech.ret_3m)}">${fpct(tech.ret_3m, 1)}</span></div></div><div class="tile"><div class="tile-label">${term("relvol", "Volume vs normal")}</div><div class="tile-value">${isNum(q.rel_volume) ? q.rel_volume.toFixed(2) + "×" : "n/a"}</div></div><div class="tile"><div class="tile-label">20-day high / low</div><div class="tile-value small">${fnum(tech.hi20)} / ${fnum(tech.lo20)}</div></div><div class="tile"><div class="tile-label">Prev high / low</div><div class="tile-value small">${fnum(tech.prev_high)} / ${fnum(tech.prev_low)}</div></div></div>${q.scan ? explain(`Intraday volume scan: ${q.scan.score.toFixed(0)}/100 on ${q.scan.lead}, ${q.scan.direction}.`) : ""}</div>`; }
    else body = `<div class="card muted">${STATIC_MODE ? "This ticker is not in the public build's data." : analyzing.has(t) ? "Analysing…" : analyzeError[t] ? "Analysis failed: " + esc(analyzeError[t]) : "Not analysed yet."}</div>`;
    return `<section class="tk-page">${hero}${body}</section>`;
  }
  function secGuide() {
    const sec = (t, body) => `<section class="gd"><h3>${t}</h3>${body}</section>`;
    const li = (items) => `<ul class="gd-list">${items.map(([k, v]) => `<li><b>${k}</b> ${v}</li>`).join("")}</ul>`;
    return `<section class="guide"><h2>How to use OneView <span class="muted">what each part shows, what to focus on, and why it matters for day, intraday and swing traders</span></h2>
      ${explain("OneView reads the market three ways: the numbers (price, volume, levels), the model's read in plain words with its reasons, and the crowd (Reddit, StockTwits, the President's posts). Everything is information, not advice.")}
      ${sec("Start here", li([["Sign in.", "Create your account with your email and a password on the sign-in screen, then use them on any device. Forgot the password? The sign-in screen emails you a reset link."], ["Watchlist.", "Add the names you follow (ticker or company name). The desk personalises around that list."], ["Every morning at 07:00 ET", "the briefing lands at the top of the Overview: the numbers and the reads on your names."]]))}
      ${sec("The Overview, top to bottom", li([["Briefings.", "Morning at 07:00: futures, oil, gold, bitcoin, 10- and 5-year yields, mega caps, the President's market-relevant posts, today's events, and for SPY and QQQ what we see on the 1-hour chart, the likeliest next 1 to 4 hours and the levels that decide it. Middle card: a direction read every 15 minutes of the session (Higher, Lower, Sideways into the close, with the reason). After the close at 16:30: what the session did and a scorecard of the day's reads."], ["Where the big money is moving.", "SPY, QQQ, DIA and IWM against their normal activity for the time of day, the largest companies trading unusually heavily, and the groups leading or lagging."], ["Voices moving the tape.", "The President's posts read once each, and where the Reddit crowd is piling in."], ["StockTwits crowd.", "The crowd's mood on SPY, QQQ and the largest names (0 to 100), how loud the chatter is, and what is trending."], ["Market mood and assessments.", "The overall tape, then one line per name on your list: swing read, today's read, the first reason, and LOW, MED or HIGH conviction. Never a percentage."], ["Small-cap runners.", "Smaller names trading far above normal or changing hands fast, with a sensible play."], ["Today's numbers in plain words.", "Futures, VIX, yields, the dollar, breadth, overseas markets, one sentence each."], ["News that can move the market.", "Every headline read once; only the ones that can move prices stay."]]))}
      ${sec("The other sections", li([["Watchlist.", "One row per name with its price, a 30-day chart, the read and a setup score. Click a row for its full story on the right: the chart, the day, swing and long-term reads, the trade plan and the key numbers. Filter by bullish, neutral or bearish, sort by movers or best setup, and use the arrow keys to move through the list. The Day / Swing / Long term switch changes every read at once."], ["Scanner.", "Names trading far above normal on the 15-minute to 2-hour charts, plus thin low-float names that move violently."], ["Stocks.", "Every analysed name in one table, full breakdown on click."], ["Themes.", "The data-centre build-out by part of the stack, who leads and who could run next."], ["Filings & flow.", "Insiders, big holders and Congress, each source's delay stated, plus options flow."], ["Market context.", "The bigger picture in one screen: the primary trend, the asset race over 1 to 12 months, the yield curve, how many stocks are joining in, where money is rotating between sectors, and the weekly index charts."], ["Company map.", "Type a company such as NVIDIA: a draggable map of its customers, suppliers, partners and rivals with single points of failure marked, where its money went, four years of growth, the balance sheet, its biggest customers from the annual report, the spending wave flowing in, and what the price assumes. Click any company on the map to map it next."], ["The crowd and the betting markets.", "On the Overview: about 200 StockTwits posts per name read into a bull/bear split, the shift and the hot topics, plus Polymarket and Kalshi odds on the Fed, the next S&P 500 and Nasdaq close, and your names. Every bet shows the money behind it; under $1,000 is marked thin."]]))}
      ${sec("What to focus on", li([["Day and intraday traders:", "the morning levels for SPY and QQQ, the Intraday direction card, the Scanner, Small-cap runners and Where the big money is moving. Watch the levels, not the words."], ["Swing traders:", "Assessments and the swing column on your cards (strong setup, under a ceiling, fully priced, conflicted, weak, with reasons), Filings & flow, and the after-close briefing."], ["Longer horizons:", "the long-term column, Themes, Market context, and the crowd mood as a contrarian check when it is extreme."]]))}
      ${sec("What sets it apart", li([["Plain words with reasons.", "Two to four reasons per read and a conviction word instead of a fake-precision percentage."], ["The right kind of call.", "Funds get a trend read, big companies a momentum read, everything else the model's stance."], ["Three feeds in one place.", "The numbers, the model, and the crowd."], ["One price everywhere.", "Every panel reads from the same quote store, 15-minute delayed, time stamped."]]))}
      <div class="meta2">Information, not advice. Data is delayed and can be wrong. Reads are probabilities, not predictions. You decide what to trade and you carry the risk.</div>
    </section>`;
  }
  // FIX 5: alerts settings, saved on this device only. Push delivery is a later step; nothing is sent from here yet.
  const ALERTS_KEY = "mu-alerts";
  function loadAlerts() { try { const j = JSON.parse(localStorage.getItem(ALERTS_KEY) || "null"); if (j && j.lists) return j; } catch (e) {} return { lists: {}, updated: null }; }
  function saveAlerts(a) { a.updated = new Date().toISOString(); try { localStorage.setItem(ALERTS_KEY, JSON.stringify(a)); } catch (e) {} }
  function alertLists() { const names = lists && lists.lists ? Object.keys(lists.lists) : []; return names.length ? names : ["Tech", "Banks"]; }
  function openAlerts() {
    let m = $("#alerts-modal");
    if (!m) { m = document.createElement("div"); m.id = "alerts-modal"; m.className = "modal"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true"); m.setAttribute("aria-labelledby", "alerts-title"); document.body.appendChild(m); }
    const a = loadAlerts();
    const rows = alertLists().map((name) => { const c = a.lists[name] || { enabled: false, threshold: 3 }; return `<li class="al-row"><label class="al-name"><input type="checkbox" data-al-on="${esc(name)}" ${c.enabled ? "checked" : ""}> <b>${esc(name)}</b></label><label class="al-th">alert when a name trades <input type="number" min="1.5" max="20" step="0.5" value="${isNum(c.threshold) ? c.threshold : 3}" data-al-th="${esc(name)}" aria-label="Volume threshold for ${esc(name)}"> × its average volume</label></li>`; }).join("");
    m.innerHTML = `<div class="modal-card"><div class="modal-h"><h3 id="alerts-title">Volume alerts <span class="pro-badge">Pro</span></h3><button type="button" class="gate-x" data-alerts-close aria-label="Close">×</button></div>
      <p class="muted">Pick the watchlists to watch and the volume spike that should trigger an alert, as a multiple of each name's average volume. Settings are saved on this device. <b>Push delivery is coming later</b>: this is the settings screen only, nothing is sent yet.</p>
      <ul class="al-list">${rows}</ul>
      <div class="modal-actions"><button type="button" class="btn" data-alerts-save>Save settings</button><span class="meta2" id="alerts-status">${a.updated ? "Saved " + new Date(a.updated).toLocaleString() : "Not saved yet"}</span></div></div>`;
    m.hidden = false;
    const close = () => { m.hidden = true; const b = $("#alerts-btn"); if (b) b.focus(); };
    m.querySelector("[data-alerts-close]").addEventListener("click", close);
    m.addEventListener("click", (e) => { if (e.target === m) close(); });
    m.querySelector("[data-alerts-save]").addEventListener("click", () => {
      const out = { lists: {} };
      m.querySelectorAll("[data-al-on]").forEach((cb) => { const name = cb.getAttribute("data-al-on"); const th = parseFloat((m.querySelector(`[data-al-th="${CSS.escape(name)}"]`) || {}).value); out.lists[name] = { enabled: cb.checked, threshold: isNum(th) ? Math.min(20, Math.max(1.5, th)) : 3 }; });
      saveAlerts(out); const st = $("#alerts-status"); if (st) st.textContent = "Saved " + new Date(out.updated).toLocaleString() + " · delivery coming later";
    });
    const onKey = (e) => { if (e.key === "Escape") { close(); removeEventListener("keydown", onKey); } }; addEventListener("keydown", onKey);
    const first = m.querySelector("input"); if (first) first.focus();
  }
  let recordData = null;
  // A scored call is a hit or a miss; a closed window with no direction (wait, hold, range) or an unchanged price is neither.
  function recResult(x) {
    if (x.hit === 1) return "hit"; if (x.hit === 0) return "miss";
    if (!x.eval_ts) return "open";
    return isNum(x.eval_price) && x.price && Math.abs(x.eval_price / x.price - 1) < 0.0005 ? "no move" : "no direction";
  }
  async function loadRecord() { try { const res = await api("/api/track-record", { cache: "no-store" }); if (res.ok) { recordData = await res.json(); if (currentView === "record") renderAll(); } } catch (e) {} }
  function secRecord() {
    if (STATIC_MODE) return `<section><h2>Track record</h2><div class="muted">The scored history lives on the app server.</div></section>`;
    const j = recordData; if (!j) { loadRecord(); return `<section><h2>Track record</h2><div class="muted">Loading the scored history…</div></section>`; }
    const T = j.totals || {}; const rate = (h, n) => (n ? Math.round(h / n * 100) + "%" : "n/a"); const pct = (x) => (isNum(x) ? fpct(x, 1) : "n/a");
    const tile = (l, v, sub) => `<div class="tile"><div class="tile-label">${l}</div><div class="tile-value">${v}</div><div class="tile-sub">${sub || ""}</div></div>`;
    const byv = (j.by_verdict || []).map((x) => `<tr><td>${esc(x.kind)}</td><td><b>${esc(pretty(x.verdict))}</b></td><td class="num">${x.n}</td><td class="num">${x.scored || 0}</td><td class="num">${x.hits || 0}</td><td class="num"><b>${rate(x.hits || 0, x.scored || 0)}</b></td><td class="num ${cls(x.avg_move_pct)}">${pct(x.avg_move_pct)}</td></tr>`).join("") || '<tr><td colspan="7" class="muted">No calls scored yet: the first swing windows close 7 days after the first build with the ledger on.</td></tr>';
    const byt = (j.by_ticker || []).map((x) => `<tr class="clickable" data-ticker-page="${esc(x.ticker)}"><td><b>${esc(x.ticker)}</b></td><td class="num">${x.n}</td><td class="num">${x.scored || 0}</td><td class="num">${x.hits || 0}</td><td class="num"><b>${rate(x.hits || 0, x.scored || 0)}</b></td><td class="num ${cls(x.avg_move_pct)}">${pct(x.avg_move_pct)}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">Nothing scored yet.</td></tr>';
    const rec = (j.recent || []).map((x) => `<tr class="clickable" data-ticker-page="${esc(x.ticker)}"><td class="mono">${new Date(x.ts * 1000).toLocaleString()}</td><td><b>${esc(x.ticker)}</b></td><td>${esc(x.kind)}</td><td>${esc(pretty(x.verdict))}</td><td class="num">${fnum(x.price)}</td><td class="num">${fnum(x.eval_price)}</td><td class="${x.hit === 1 ? "up" : x.hit === 0 ? "down" : "muted"}">${recResult(x)}</td></tr>`).join("");
    const kindsLine = (k) => Object.entries(k || {}).filter(([, v]) => v.scored).map(([n, v]) => `${esc(n)} ${rate(v.hits, v.scored)} of ${v.scored}`).join(" · ");
    const byd = (j.by_day || []).map((x) => `<tr class="clickable" data-vday="${esc(x.day)}"><td>${esc(x.day)}</td><td class="num">${x.n}</td><td class="num">${x.scored}</td><td class="num">${x.hits}</td><td class="num"><b>${rate(x.hits, x.scored)}</b></td><td class="muted">${kindsLine(x.kinds) || (x.scored ? "" : "windows still open")}</td></tr><tr class="day-detail" data-vday-detail="${esc(x.day)}" hidden><td colspan="6"><div class="muted">Loading…</div></td></tr>`).join("");
    return `<section class="record"><h2>Track record <span class="muted">every verdict, scored against the price after its window · owner only</span></h2>
      ${explain("Each time the desk publishes a verdict, the price at that moment is written down. After the window closes (1 day for a day-trade read, 7 days for a swing read, 90 days for a long-term view) the price is checked again. Up after a bullish call, or down after a bearish one, counts as a hit. Calls with no direction (wait, hold, range, flat) are listed but not scored, and so is a call whose price has not moved by the check (the market was shut, for example). This is the desk keeping itself honest, not advice.")}
      <div class="grid c3" style="margin-bottom:12px">${tile("Calls logged", T.n || 0, T.since ? "since " + new Date(T.since * 1000).toLocaleDateString() : "")}${tile("Scored so far", T.scored || 0, "windows that have closed")}${tile("Hit rate", rate(T.hits || 0, T.scored || 0), `${T.hits || 0} hits`)}</div>
      <h3>By verdict</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Window</th><th>Verdict</th><th>Calls</th><th>Scored</th><th>Hits</th><th>Hit rate</th><th>Avg move</th></tr></thead><tbody>${byv}</tbody></table></div>
      <h3 style="margin-top:14px">Calls, day by day <span class="muted">grouped by the day the call was made · click a day for every call and its result</span></h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Day</th><th>Calls</th><th>Scored</th><th>Hits</th><th>Hit rate</th><th>By window</th></tr></thead><tbody>${byd || '<tr><td colspan="6" class="muted">No calls logged yet.</td></tr>'}</tbody></table></div>
      <h3 style="margin-top:14px">By name</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Calls</th><th>Scored</th><th>Hits</th><th>Hit rate</th><th>Avg move</th></tr></thead><tbody>${byt}</tbody></table></div>
      ${j.direction ? (() => { const md = Object.fromEntries((j.analysis_days || []).map((x) => [x.day, x])); return `<h3 style="margin-top:14px">Market direction, day by day <span class="muted">the morning call and every 15-minute read, scored at the close · click a day</span></h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Day</th><th>Morning call</th><th>Intraday reads</th><th>Scored</th><th>Hits</th><th>Hit rate</th></tr></thead><tbody>${(j.direction.by_day || []).map((x) => { const m = md[x.day] || {}; return `<tr class="clickable" data-day="${esc(x.day)}"><td>${esc(x.day)}</td><td>${m.morning_scored ? (m.morning_hits ? '<span class="up">hit</span>' : '<span class="down">miss</span>') : (m.morning_calls ? "open" : "n/a")}</td><td class="num">${x.n}</td><td class="num">${x.scored || 0}</td><td class="num">${x.hits || 0}</td><td class="num"><b>${rate(x.hits || 0, x.scored || 0)}</b></td></tr><tr class="day-detail" data-day-detail="${esc(x.day)}" hidden><td colspan="6"><div class="muted">Loading…</div></td></tr>`; }).join("") || '<tr><td colspan="6" class="muted">No reads yet. The first session with the desk running fills this in.</td></tr>'}</tbody></table></div>`; })() : ""}
      <h3 style="margin-top:14px">Most recent calls</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>When</th><th>Name</th><th>Window</th><th>Verdict</th><th>Price then</th><th>Price after</th><th>Result</th></tr></thead><tbody>${rec || '<tr><td colspan="7" class="muted">No calls logged yet.</td></tr>'}</tbody></table></div></section>`;
  }
  async function pollAdmin() {
    if (STATIC_MODE || !user || user.role !== "admin") return;
    try { const res = await api("/api/admin/overview", { cache: "no-store" }); if (res.ok) { adminData = await res.json(); if (currentView === "admin") renderAll(); } } catch (e) {}
    loadOwnDevices();
    try { const r2 = await api("/api/stocktwits/status", { cache: "no-store" }); if (r2.ok) { const j = await r2.json(); const el = $("#st-status"); if (el) el.textContent = j.connected ? `Connected · token renews itself · callback ${j.callback}` : `Not connected yet. The sign-in returns to ${j.callback}.`; } } catch (e) {}
  }
  // ---- GAMMA MAP: option positions by strike and by expiry, beside the price of any name. ----
  // Server: gexmap.py via /api/gexmap/{sym}. Arithmetic on Yahoo's delayed option chains: no model calls, no trade tape.
  const GX_BUCKETS = [["near", "Next expiry"], ["week", "This week"], ["month", "This month"], ["all", "All to 45 days"]];
  const GX_TABS = [["simple", "Simple read"], ["map", "Full map"], ["exp", "By expiry"], ["how", "How to read it"]];
  const GX_MOOD = {   // headline, colour, the plain sentence a beginner reads, the reason behind it
    strong_pos: ["Calm zone", "up", "Big swings are less common here. Dips and rallies tend to get smoothed out.", "Call positions far outweigh puts near this price, so dealers are taken to trade against each move."],
    pos: ["Leaning calm", "up", "Moves tend to be a little smaller than usual here.", "Call positions outweigh puts near this price, so dealers are taken to trade against moves."],
    mixed: ["Balanced", "flat", "Options are not pushing this name either way right now.", "Call and put positions roughly offset each other."],
    neg: ["Leaning jumpy", "down", "Moves tend to be bigger than usual here, up or down.", "Put positions outweigh calls near this price, so dealers are taken to trade with moves."],
    strong_neg: ["Jumpy zone", "down", "Big swings are more common here, in both directions.", "Put positions far outweigh calls near this price, so dealers are taken to trade with each move."],
  };
  let gxSym = "SPY", gxBucket = "month", gxMode = "net", gxTab = "simple", gxChart = null, gxFresh = true;   // gxFresh: play the entrance once, not on every toggle
  const gxData = {}, gxBusy = new Set();
  try { const s = JSON.parse(localStorage.getItem("mu-gx") || "{}"); if (/^[A-Z][A-Z0-9.-]{0,11}$/.test(s.sym || "")) gxSym = s.sym; if (GX_BUCKETS.some((b) => b[0] === s.bucket)) gxBucket = s.bucket; if (s.mode === "split") gxMode = "split"; } catch (e) {}
  const gxSave = () => { try { localStorage.setItem("mu-gx", JSON.stringify({ sym: gxSym, bucket: gxBucket, mode: gxMode })); } catch (e) {} };
  const gxM = (v, sign) => { if (!isNum(v)) return "n/a"; const a = Math.abs(v), t = a >= 1e9 ? fnum(a / 1e9, 2) + "B" : a >= 1e6 ? fnum(a / 1e6, a >= 1e8 ? 0 : 1) + "M" : a >= 1e3 ? fnum(a / 1e3, 0) + "K" : fnum(a, 0); return (v < 0 ? "−" : sign ? "+" : "") + "$" + t; };
  const gxK = (k) => (isNum(k) ? fnum(k, k % 1 ? (k < 20 ? 2 : 1) : 0) : "n/a");
  const gxN = (v) => (isNum(v) ? (v >= 1e6 ? fnum(v / 1e6, 2) + "M" : v >= 1e4 ? fnum(v / 1e3, 0) + "K" : fnum(v, 0)) : "n/a");
  const gxDate = (iso) => { try { return new Date(iso + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }); } catch (e) { return iso; } };
  const gxOk = () => { const hit = gxData[gxSym]; return hit && hit.j.status === "ok" ? hit.j : null; };
  const gxB = (d) => d.buckets[gxBucket] || d.buckets.month || d.buckets.all || Object.values(d.buckets)[0];
  async function loadGx(sym, force) {
    if (STATIC_MODE || gxBusy.has(sym)) return; const hit = gxData[sym]; if (!force && hit && Date.now() - hit.at < 300000) return;
    gxBusy.add(sym); if (currentView === "gex" && gxSym === sym && hit) rerenderGx(); let j;
    try { const res = await api(`/api/gexmap/${encodeURIComponent(sym)}`, { cache: "no-store" });
      if (res.status === 401) { gxBusy.delete(sym); setTimeout(() => loadGx(sym, force), 4000); return; }
      j = await res.json(); } catch (e) { j = { status: "error" }; }
    if (j.status === "error" && hit && hit.j.status === "ok") { hit.at = Date.now() - 240000; hit.stale = true; }   // keep the last good map on screen and try again in a minute
    else { if (!hit) gxFresh = true; gxData[sym] = { at: Date.now(), j }; }
    gxBusy.delete(sym); if (currentView === "gex" && gxSym === sym) rerenderGx();
  }
  function gxTick() { if (currentView !== "gex" || document.hidden) return; const hit = gxData[gxSym]; if (!hit || Date.now() - hit.at > 600000) loadGx(gxSym, true); }
  function gxGo(sym) { sym = String(sym || "").trim().toUpperCase().replace(/[^A-Z0-9.-]/g, "").slice(0, 12); if (!sym || sym === gxSym) return; gxSym = sym; gxFresh = true; gxSave(); rerenderGx(); }
  function rerenderGx() { const el = $("#app .gx"); if (!el || currentView !== "gex") return; const tmp = document.createElement("div"); tmp.innerHTML = secGex(); el.replaceWith(tmp.firstElementChild); gxMount(); }
  function gxKill() { if (gxChart) { try { gxChart.ro.disconnect(); gxChart.chart.remove(); } catch (e) { /* already gone */ } gxChart = null; } }
  // The strike bars sit on the chart's own price scale: each bar is placed at the height the chart gives its strike.
  function gxLay() {
    const box = $("#app [data-gx-bars]"), d = gxOk(); if (!box || !gxChart || !d) return;
    const b = gxB(d), s = gxChart.series, H = box.clientHeight, split = gxMode === "split";
    const rows = b.strikes.map((r) => ({ k: r[0], c: r[1], p: r[2], n: r[1] + r[2], coi: r[3], poi: r[4], y: s.priceToCoordinate(r[0]) })).filter((r) => isNum(r.y) && r.y > 4 && r.y < H - 4);
    if (!rows.length) { box.innerHTML = '<div class="dz-msg">No option positions near this price for these expiries.</div>'; return; }
    const ys = rows.map((r) => r.y).sort((a, c) => a - c); let gap = 99; for (let i = 1; i < ys.length; i++) gap = Math.min(gap, ys[i] - ys[i - 1]);
    const h = Math.max(2, Math.min(14, Math.floor(gap) - 1)), mx = Math.max(...rows.map((r) => (split ? Math.max(r.c, -r.p) : Math.abs(r.n))), 1);
    const big = new Set(), taken = [];                   // name the heaviest strikes, skipping any that would print over a label already placed
    [...rows].sort((a, c) => (split ? (c.c - c.p) - (a.c - a.p) : Math.abs(c.n) - Math.abs(a.n))).forEach((r) => { if (big.size < 7 && taken.every((y) => Math.abs(y - r.y) >= 15)) { big.add(r.k); taken.push(r.y); } });
    const seg = (v, cls) => { const w = Math.abs(v) / mx * 50; return w < 0.15 ? "" : `<i class="${cls} ${v < 0 ? "neg" : "pos"}" style="${v < 0 ? `right:50%` : `left:50%`};width:${w.toFixed(2)}%"></i>`; };
    const py = s.priceToCoordinate(d.price), fy = isNum(b.flip) ? s.priceToCoordinate(b.flip) : null;
    const zones = isNum(fy) && fy > 22 && fy < H - 22 ? `<span class="gx-zone calm" style="height:${fy.toFixed(1)}px"><em>calm side</em></span><span class="gx-zone jumpy" style="top:${fy.toFixed(1)}px"><em>jumpy side</em></span>` : "";
    const first = !gxChart.drawn; gxChart.drawn = true;
    box.classList.toggle("anim", first);
    box.innerHTML = `${zones}<span class="gx-zero"></span>${isNum(py) && py > 0 && py < H ? `<span class="gx-now" style="top:${py.toFixed(1)}px"><em>price ${gxK(d.price)}</em></span>` : ""}`
      + rows.map((r, i) => { const tag = big.has(r.k);
        const lean = Math.abs(r.n) < (r.c - r.p) * 0.15 ? "Calls and puts about even here." : r.n > 0 ? "Call-heavy: moves tend to slow down around here." : "Put-heavy: moves can speed up around here.";
        const tip = [gxK(r.k), gxM(r.n, true), gxM(r.c, true), gxN(r.coi), gxM(r.p), gxN(r.poi), lean, fpct((r.k / d.price - 1) * 100, 1)].join("|");
        return `<div class="gx-b ${tag ? "big" : ""}" style="top:${(r.y - h / 2).toFixed(1)}px;height:${h}px;--i:${i}" data-gx-tip="${esc(tip)}">${split ? seg(r.c, "up") + seg(r.p, "down") : seg(r.n, r.n >= 0 ? "up" : "down")}${tag ? `<b class="${split || r.n >= 0 ? "l" : "r"}">${gxK(r.k)}</b><u class="${split || r.n >= 0 ? "r" : "l"}">${split ? gxM(r.c - r.p) : gxM(r.n, true)}</u>` : ""}</div>`; }).join("");
    const sc = $("#app [data-gx-scale]"); if (sc) sc.innerHTML = `<span>${split ? "puts " : ""}−${gxM(mx)}</span><span>0</span><span>${split ? "calls " : ""}+${gxM(mx)}</span>`;
  }
  // the hover card for one strike: plain words first, the figures under them
  document.addEventListener("mouseover", (e) => {
    const bar = e.target.closest && e.target.closest("[data-gx-tip]"), wrap = bar && bar.closest(".gx-barsw"); if (!bar || !wrap) return;
    let tip = wrap.querySelector(".gx-tip"); if (!tip) { tip = document.createElement("div"); tip.className = "gx-tip"; tip.setAttribute("role", "status"); wrap.appendChild(tip); }
    const [k, n, c, coi, p, poi, lean, away] = bar.getAttribute("data-gx-tip").split("|");
    tip.innerHTML = `<header><b>Strike ${esc(k)}</b><span>${esc(away)} from price</span></header><p>${esc(lean)}</p><dl><dt>Net</dt><dd>${esc(n)}</dd><dt>Calls</dt><dd>${esc(c)} · ${esc(coi)} open</dd><dt>Puts</dt><dd>${esc(p)} · ${esc(poi)} open</dd></dl><footer>dollars of stock per 1% move</footer>`;
    const top = bar.offsetTop + bar.offsetHeight / 2, H = wrap.clientHeight; tip.style.top = Math.max(6, Math.min(H - tip.offsetHeight - 34, top - tip.offsetHeight / 2)) + "px"; tip.classList.toggle("rt", n.charAt(0) === "−" && gxMode === "net"); tip.classList.add("on");   // sits on the empty side, so it never hides the bar it describes
  });
  document.addEventListener("mouseout", (e) => { const bar = e.target.closest && e.target.closest("[data-gx-tip]"); if (!bar || (e.relatedTarget && bar.contains(e.relatedTarget))) return; const tip = document.querySelector(".gx-tip"); if (tip) tip.classList.remove("on"); });
  function gxMount() {
    gxKill(); if (currentView !== "gex" || gxTab !== "map") return;
    const plot = $("#app .gx-plot"), d = gxOk(), LW = window.LightweightCharts; if (!plot || !d) return;
    const bars = d.candles || [];
    if (!LW || !bars.length) { plot.innerHTML = `<div class="dz-msg">${LW ? "No price history to draw." : "The chart library did not load."}</div>`; return; }
    plot.innerHTML = "";
    const b = gxB(d), up = tok("rise-400"), dn = tok("fall-400"), shown = bars.slice(-45);
    const lo = Math.max(Math.min(...shown.map((x) => x[3]), d.price * 0.9), d.price * 0.75), hi = Math.min(Math.max(...shown.map((x) => x[2]), d.price * 1.1), d.price * 1.25);
    const chart = mkChart(LW, plot, { width: plot.clientWidth, height: plot.clientHeight, layout: { background: { color: "transparent" }, textColor: tok("zinc-400"), fontSize: 11 },
      grid: { vertLines: { color: tokA("zinc-0", .03) }, horzLines: { color: tokA("zinc-0", .05) } }, rightPriceScale: { borderColor: tokA("zinc-0", .08), scaleMargins: { top: 0.03, bottom: 0.03 } },
      handleScale: { axisPressedMouseMove: { time: true, price: false } }, timeScale: { borderColor: tokA("zinc-0", .08), rightOffset: 3 }, crosshair: { mode: 0 } });
    const s = chart.addCandlestickSeries({ upColor: up, downColor: dn, borderVisible: false, wickUpColor: up, wickDownColor: dn, priceLineColor: tok("zinc-400"),
      autoscaleInfoProvider: () => ({ priceRange: { minValue: lo, maxValue: hi } }) });   // a fixed price scale, so the strike bars beside it stay lined up
    s.setData(bars.map((x) => ({ time: x[0], open: x[1], high: x[2], low: x[3], close: x[4] })));
    const line = (price, title, color, style) => { if (isNum(price) && price > lo && price < hi) s.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }); };
    line(b.flip, "flip line", tok("caution-400"), 2); line(b.ceiling, "ceiling", tokA("fall-400", .8), 1); line(b.floor, "floor", tokA("rise-400", .8), 1);
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 45), to: bars.length + 3 });
    const ro = new ResizeObserver(() => { if (plot.clientWidth) { chart.applyOptions({ width: plot.clientWidth, height: plot.clientHeight }); requestAnimationFrame(gxLay); } }); ro.observe(plot);
    gxChart = { chart, ro, series: s };
    requestAnimationFrame(() => { gxLay(); setTimeout(gxLay, 120); });
  }
  function gxBar() {
    const names = [...new Set(["SPY", "QQQ", "IWM", "NVDA", "TSLA", "AAPL", ...activeList()])].filter((t) => /^[A-Z][A-Z0-9.]{0,9}$/.test(t)).slice(0, 14); if (!names.includes(gxSym)) names.unshift(gxSym);
    const hit = gxData[gxSym], d = gxOk();
    const stamp = gxBusy.has(gxSym) ? "Reading the option chains…" : d ? `Read ${esc(d.as_of.slice(11))} ET${hit.stale ? " · last good read" : ""}` : "";
    return `<div class="dz-bar">
        <div class="dz-pick"><div class="chs-chips">${names.map((t) => `<button type="button" class="chs-chip ${t === gxSym ? "on" : ""}" data-gx-sym="${esc(t)}">${esc(t)}</button>`).join("")}</div>
          <form class="chs-find" data-gx-find><input name="t" placeholder="Any ticker" maxlength="12" aria-label="Any US stock or ETF with listed options" autocomplete="off"><button type="submit">Go</button></form></div>
        <div class="dz-hold"><span id="gx-exp-l">Expiries</span><div class="pz-seg" role="group" aria-labelledby="gx-exp-l">${GX_BUCKETS.filter(([k]) => !d || d.buckets[k]).map(([k, l]) => `<button type="button" class="${d && gxB(d) === d.buckets[k] ? "on" : ""}" data-gx-b="${k}">${k === "near" && d ? (d.first_dte === 0 ? "Today" : esc(gxDate(d.first_expiry).split(", ")[1] || l)) : l}</button>`).join("")}</div></div>
      </div>
      <div class="dz-nav"><div class="dz-tabs" role="tablist" aria-label="Gamma map">${GX_TABS.map(([k, l], i) => `<button type="button" role="tab" class="${k === gxTab ? "on" : ""}" data-gx-tab="${k}" aria-selected="${k === gxTab}"><i>${i + 1}</i>${l}</button>`).join("")}</div>
        <div class="dz-stamp"><span>${stamp}</span><button type="button" class="lnk" data-gx-refresh ${gxBusy.has(gxSym) ? "disabled" : ""}>Refresh</button></div></div>`;
  }
  function gxMeter(b) {
    const r = b.gross ? b.net / b.gross : 0, knots = [[-0.7, 0], [-0.4, 20], [-0.12, 40], [0.12, 60], [0.4, 80], [0.7, 100]];
    let x = r <= -0.7 ? 0 : 100; for (let i = 1; i < knots.length; i++) { const [a, xa] = knots[i - 1], [c, xc] = knots[i]; if (r >= a && r <= c) { x = xa + (r - a) / (c - a) * (xc - xa); break; } }
    const at = ["strong_neg", "neg", "mixed", "pos", "strong_pos"].indexOf(b.regime), names = ["Very jumpy", "Jumpy", "Balanced", "Calm", "Very calm"];
    return `<div class="gx-meter" role="img" aria-label="Mood meter: ${names[at] || "Balanced"}, on a scale from very jumpy to very calm"><div class="gx-meter-t"><i style="--x:${Math.max(3, Math.min(97, x)).toFixed(1)}%"></i></div>
      <div class="gx-meter-l">${names.map((l, i) => `<span class="${i === at ? "on" : ""}">${l}</span>`).join("")}</div></div>`;
  }
  function gxHero(d) {
    const b = gxB(d), m = GX_MOOD[b.regime] || GX_MOOD.mixed, st = stockFor(gxSym), pro = gxTab === "map" || gxTab === "exp";
    const dist = (k) => (isNum(k) ? fpct((k / d.price - 1) * 100, 1) + " from price" : "none in range");
    const tile = (l, v, sub, cls) => `<div class="gx-t"><span>${l}</span><b class="num ${cls || ""}">${v}</b><em>${sub}</em></div>`;
    return `<div class="gx-hero ${m[1]} ${pro ? "pro" : ""}">
        <div class="gx-id"><div class="gx-sym"><b>${esc(gxSym)}</b>${st && st.name ? `<span>${esc(st.name)}</span>` : ""}</div><div class="gx-px"><span class="num">$${fnum(d.price, d.price < 10 ? 3 : 2)}</span><i class="num ${cls(d.chg_pct)}">${fpct(d.chg_pct)}</i></div></div>
        <div class="gx-mood"><span class="gx-eyebrow">Calm or jumpy right now?</span><h3 class="${m[1]}">${m[0]}</h3><p title="${esc(m[3])}">${m[2]}</p></div>
        ${pro ? `<div class="gx-tiles">
          ${tile("Net gamma", gxM(b.net, true), "of stock per 1% move", b.net >= 0 ? "up" : "down")}
          ${tile("Flip line", isNum(b.flip) ? gxK(b.flip) : "none", isNum(b.flip) ? `price is ${d.price >= b.flip ? "above" : "below"} it · ${fpct((b.flip / d.price - 1) * 100, 1)}` : "no sign change within 12%", "")}
          ${tile("Ceiling", gxK(b.ceiling), isNum(b.ceiling) ? "most call gamma · " + dist(b.ceiling) : "no calls above price", "")}
          ${tile("Floor", gxK(b.floor), isNum(b.floor) ? "most put gamma · " + dist(b.floor) : "no puts below price", "")}
        </div>` : gxMeter(b)}</div>`;
  }
  // Tab 1, for someone new: the few levels that matter as a price ladder, then three short facts. No chart to decode.
  function gxSimpleTab(d) {
    const b = gxB(d), P = d.price, away = (k) => fpct((k / P - 1) * 100, 1), S = b.strikes;
    const mxC = Math.max(...S.map((r) => r[1]), 1), mxP = Math.max(...S.map((r) => -r[2]), 1), mxG = Math.max(...S.map((r) => r[1] - r[2]), 1);
    const at = (k) => S.find((r) => r[0] === k) || [k, 0, 0, 0, 0], wt = (v) => (v >= 0.66 ? ["heavy", 3] : v >= 0.33 ? ["medium", 2] : ["light", 1]);
    const L = [{ k: P, t: "now", name: "Price now" }];
    if (isNum(b.ceiling)) L.push({ k: b.ceiling, t: "ceil", name: "Ceiling", txt: "Most call positions above the price sit here. Rallies often slow down near it.", w: wt(at(b.ceiling)[1] / mxC) });
    if (isNum(b.flip)) L.push({ k: b.flip, t: "flip", name: "Flip line", txt: P >= b.flip ? "Price is above it, on the calm side. Below this line, swings tend to get bigger." : "Price is below it, on the jumpy side. Above this line, swings tend to calm down." });
    if (isNum(b.magnet) && b.magnet !== b.ceiling && b.magnet !== b.floor) L.push({ k: b.magnet, t: "mag", name: "Busiest strike", txt: "Most positions near the price sit here. Price often hovers around it as expiry nears.", w: wt((at(b.magnet)[1] - at(b.magnet)[2]) / mxG) });
    if (isNum(b.floor)) L.push({ k: b.floor, t: "floor", name: "Floor", txt: "Most put positions below the price sit here. Drops often slow down near it.", w: wt(-at(b.floor)[2] / mxP) });
    L.sort((a, c) => c.k - a.k);
    const whole = b.regime === "mixed" ? "" : b.net >= 0 ? "calm" : "jumpy";          // no flip line in reach: one side holds across the whole range
    const zone = (k) => (isNum(b.flip) ? (k >= b.flip ? "calm" : "jumpy") : whole);
    const rows = L.map((l, i) => l.t === "now"
      ? `<li class="gx-lv now ${zone(l.k)}" style="--i:${i}"><span class="gx-rail"><i></i></span><div class="gx-lv-px"><b class="num">$${fnum(P, P < 10 ? 3 : 2)}</b><em class="num ${cls(d.chg_pct)}">${fpct(d.chg_pct)} today</em></div><div class="gx-lv-tx"><strong>Price now</strong></div></li>`
      : `<li class="gx-lv ${l.t} ${zone(l.k)}" style="--i:${i}"><span class="gx-rail"><i></i></span><div class="gx-lv-px"><b class="num">${gxK(l.k)}</b><em class="num">${away(l.k)}</em></div>
          <div class="gx-lv-tx"><strong>${l.name}${l.w ? `<span class="gx-wt w${l.w[1]}" title="How much sits at this strike compared with the heaviest one">${l.w[0]}<i></i><i></i><i></i></span>` : ""}</strong><p>${l.txt}</p></div></li>`).join("");
    const side = isNum(b.flip) ? (P >= b.flip ? "calm" : "jumpy") : null;
    const sum = `${esc(gxSym)} ${side ? `is on the <b class="${side === "calm" ? "up" : "down"}">${side} side</b>, ${fpct(Math.abs(P / b.flip - 1) * 100, 1, false)} ${P >= b.flip ? "above" : "below"} its flip line` : whole ? `is on the <b class="${whole === "calm" ? "up" : "down"}">${whole} side</b> across this whole range` : "is balanced across this range"}${isNum(b.floor) || isNum(b.ceiling) ? `, with ${[isNum(b.floor) ? `a floor near <b>${gxK(b.floor)}</b>` : "", isNum(b.ceiling) ? `a ceiling near <b>${gxK(b.ceiling)}</b>` : ""].filter(Boolean).join(" and ")}` : ""}.`;
    const both = isNum(b.floor) && isNum(b.ceiling) && b.ceiling > b.floor, pos = both ? Math.max(2, Math.min(98, (P - b.floor) / (b.ceiling - b.floor) * 100)) : 50;
    const room = `<article class="gx-fact"><h4>Room to move</h4>${both ? `<div class="gx-room"><span style="--x:${pos.toFixed(1)}%"><i></i></span></div>
        <div class="gx-room-l"><span><b class="num">${gxK(b.floor)}</b> floor · <em class="num">${away(b.floor)}</em></span><span><em class="num">${away(b.ceiling)}</em> · ceiling <b class="num">${gxK(b.ceiling)}</b></span></div>
        <p>The dot is today's price. The nearer side is the level it reaches first.</p>` : `<p>${isNum(b.ceiling) ? `The ceiling sits at ${gxK(b.ceiling)}, ${away(b.ceiling)} away. There is no clear floor below the price in these expiries.` : isNum(b.floor) ? `The floor sits at ${gxK(b.floor)}, ${away(b.floor)} away. There is no clear ceiling above the price in these expiries.` : "No clear floor or ceiling shows up in these expiries."}</p>`}</article>`;
    const tot = b.call_oi + b.put_oi, cp = tot ? b.call_oi / tot * 100 : 50;
    const who = `<article class="gx-fact"><h4>Calls against puts</h4><div class="gx-split"><i class="c" style="width:${cp.toFixed(1)}%"></i><i class="p"></i></div>
        <div class="gx-room-l"><span><b class="num">${gxN(b.call_oi)}</b> calls open</span><span>puts open <b class="num">${gxN(b.put_oi)}</b></span></div>
        <p>Calls often bet on a rise; puts often protect against a drop.</p></article>`;
    const lim = { near: d.first_dte, week: 7, month: 35, all: 99 }[gxBucket] ?? 35, inB = d.by_exp.filter((e) => e.dte <= lim), top = (inB.length ? inB : d.by_exp).reduce((a, e) => (e.share > a.share ? e : a));
    const when = `<article class="gx-fact"><h4>When the picture changes</h4><div class="gx-when"><b class="num">${fnum(top.share, 0)}%</b><span>of all positions counted expire on <strong>${esc(gxDate(top.exp))}</strong>${top.dte === 0 ? ", today" : `, ${top.dte} ${top.dte === 1 ? "day" : "days"} away`}</span></div>
        <p>After a big expiry those positions are gone, and the levels can move.</p></article>`;
    return `<div class="gx-simple">
        <article class="gx-ladder"><header><h4>The levels that matter, from top to bottom · areas to watch, not promises</h4><p>${sum}</p></header><ol>${rows}</ol></article>
        <div class="gx-facts">${room}${who}${when}</div>
      </div>`;
  }
  function gxMapTab(d) {
    const b = gxB(d);
    return `<div class="gx-map">
        <div class="gx-col"><header><h4>${esc(gxSym)} · daily candles</h4><span class="gx-key"><i class="k-flip"></i>flip line<i class="k-ceil"></i>ceiling<i class="k-floor"></i>floor</span></header><div class="gx-plot"><div class="wdc-sk"></div></div></div>
        <div class="gx-col gx-side"><header><h4>${gxMode === "split" ? "Calls and puts by strike" : "Net gamma by strike"}</h4>
            <div class="pz-seg" role="group" aria-label="What the bars show"><button type="button" class="${gxMode === "net" ? "on" : ""}" data-gx-mode="net">Net</button><button type="button" class="${gxMode === "split" ? "on" : ""}" data-gx-mode="split">Calls and puts</button></div></header>
          <div class="gx-barsw"><div class="gx-bars" data-gx-bars></div><div class="gx-scale" data-gx-scale></div></div></div>
      </div>
      <p class="gx-note">Each bar is one strike, at its own height on the price scale: call positions to the right, put positions to the left. Point at a bar for its numbers. ${b.expiries} ${b.expiries === 1 ? "expiry" : "expiries"} counted · ${gxN(b.call_oi)} calls and ${gxN(b.put_oi)} puts open.</p>`;
  }
  function gxExpTab(d) {
    const E = d.by_exp, mx = Math.max(...E.map((e) => Math.abs(e.net)), 1), G = d.grid, gm = Math.max(...G.rows.flat().map(Math.abs), 1);
    const near = G.strikes.reduce((a, k) => (Math.abs(k - d.price) < Math.abs(a - d.price) ? k : a), G.strikes[0]);
    const rows = E.map((e) => `<tr><td><b>${esc(gxDate(e.exp))}</b></td><td class="num">${e.dte === 0 ? "today" : e.dte + " d"}</td>
        <td class="gx-nb"><span><i class="${e.net >= 0 ? "up" : "down"}" style="${e.net >= 0 ? "left:50%" : "right:50%"};width:${(Math.abs(e.net) / mx * 50).toFixed(1)}%"></i></span><b class="num ${e.net >= 0 ? "up" : "down"}">${gxM(e.net, true)}</b></td>
        <td class="num">${gxN(e.call_oi)}</td><td class="num">${gxN(e.put_oi)}</td><td class="num">${fnum(e.share, 0)}%</td></tr>`).join("");
    const cell = (v) => { const a = Math.min(1, Math.abs(v) / gm); return `<td title="${gxM(v, true)} per 1% move" style="background:color-mix(in srgb,var(--${v >= 0 ? "up" : "down"}) ${(a * 78).toFixed(0)}%,transparent)"></td>`; };
    return `<div class="gx-exp">
        <article class="gx-card"><header><h4>Which expiries carry the weight</h4><span>share = that expiry's part of all gamma counted</span></header>
          <div class="gx-tblw"><table class="gx-tbl"><thead><tr><th>Expiry</th><th>Away</th><th>Net gamma per 1% move</th><th>Calls open</th><th>Puts open</th><th>Share</th></tr></thead><tbody>${rows}</tbody></table></div></article>
        <article class="gx-card"><header><h4>Strike by expiry</h4><span>green: net call gamma · red: net put gamma · stronger colour, bigger position</span></header>
          <div class="gx-tblw heat"><table class="gx-heat"><thead><tr><th></th>${G.strikes.map((k) => `<th class="${k === near ? "now" : ""}">${gxK(k)}</th>`).join("")}</tr></thead>
            <tbody>${E.map((e, i) => `<tr><th>${esc(gxDate(e.exp).split(", ")[1] || e.exp)}</th>${(G.rows[i] || []).map(cell).join("")}</tr>`).join("")}</tbody></table></div>
          <p class="gx-note">The highlighted column is the strike nearest the price ($${fnum(d.price, 2)}). Positions in the nearest expiries fall away first, so a level that rests on them can disappear within days.</p></article>
      </div>`;
  }
  function gxHowTab() {
    const c = (n, h, short, p) => `<article class="gx-card gx-how"><span class="gx-n">${n}</span><h4>${h}</h4><strong>${short}</strong><p>${p}</p></article>`;
    return `<div class="gx-hows">
      ${c(1, "Options leave footprints", "Big option positions pull on the stock price.", "When people buy and sell options, the dealers on the other side trade the stock itself to keep their own risk flat. The more options sit at one price, the more stock they have to trade when the price gets there. Each bar on the map is that amount for one strike, in dollars of stock per 1% move.")}
      ${c(2, "Calm side, jumpy side", "Above the flip line swings tend to shrink; below it they tend to grow.", "Where call positions dominate, dealers are taken to sell as the price rises and buy as it falls, which smooths moves out. Where put positions dominate, they are taken to do the opposite, which makes moves bigger. The flip line is the price where one turns into the other.")}
      ${c(3, "Ceiling, floor, busy strikes", "Price often slows down at heavy strikes.", "The ceiling is the strike above the price with the most call gamma. The floor is the strike below with the most put gamma. Prices often stall near heavy strikes and move faster through empty stretches. They are areas to watch, not promises.")}
      ${c(4, "What this cannot tell you", "It is an estimate from delayed, free data.", "Contract counts update once a day, after the close, and prices run about 15 minutes behind. Nobody outside the dealers sees their real books: the map assumes they hold the calls and are short the puts, which is the usual convention and is sometimes wrong. It has no record of today's trades, so it cannot say who is buying or selling. Information, not advice.")}
    </div>`;
  }
  function secGex() {
    const hit = gxData[gxSym], d = gxOk();
    if (!hit) loadGx(gxSym);
    let body;
    if (STATIC_MODE) body = '<div class="dz-empty"><b>Sign in to open the Gamma map</b><p>It reads option chains as you ask, which the saved copy of the site does not carry.</p></div>';
    else if (!hit) body = `<div class="gx-hero"><div class="wdc-sk gx-sk"></div></div><div class="dz-empty"><p>Reading ${esc(gxSym)}'s option chains for the next 45 days…</p></div>`;
    else if (!d) { const w = hit.j.why, e = hit.j.status === "error";
      body = `<div class="dz-empty"><b>${e ? `${esc(gxSym)} could not load just now` : w === "quote" ? `We could not find ${esc(gxSym)}` : w === "oi" ? `No open interest published for ${esc(gxSym)} right now` : `${esc(gxSym)} has no listed options here`}</b>
        <p>${e ? "The data source did not answer. Press Refresh to try again." : w === "quote" ? "Check the ticker. The map covers US stocks and ETFs." : w === "oi" ? "The free data source is not giving contract counts for this name at the moment. For the S&P 500, SPY shows the same picture; for the Nasdaq 100, QQQ." : "The map needs listed options, and the free data source shows none for this name."}</p></div>`; }
    else body = gxHero(d) + (gxTab === "exp" ? gxExpTab(d) : gxTab === "how" ? gxHowTab() : gxTab === "map" ? gxMapTab(d) : gxSimpleTab(d));
    const fresh = gxFresh; gxFresh = false;
    return `<section class="gx ${fresh ? "gx-in" : ""}" data-gx>${gxBar()}${body}<p class="dz-foot">Yahoo Finance option chains, about 15 minutes behind; open interest from the last close. An estimate of dealer positions, not a measurement. Information, not advice.</p></section>`;
  }
  document.addEventListener("click", (e) => {
    if (currentView !== "gex" || !e.target.closest) return;
    const s = e.target.closest("[data-gx-sym]"); if (s) { gxGo(s.getAttribute("data-gx-sym")); return; }
    const b = e.target.closest("[data-gx-b]"); if (b) { gxBucket = b.getAttribute("data-gx-b"); gxSave(); rerenderGx(); return; }
    const m = e.target.closest("[data-gx-mode]"); if (m) { gxMode = m.getAttribute("data-gx-mode"); gxSave(); rerenderGx(); return; }
    const t = e.target.closest("[data-gx-tab]"); if (t) { gxTab = t.getAttribute("data-gx-tab"); gxFresh = true; rerenderGx(); return; }
    if (e.target.closest("[data-gx-refresh]")) loadGx(gxSym, true);
  });
  document.addEventListener("submit", (e) => { const f = e.target.closest && e.target.closest("[data-gx-find]"); if (!f) return; e.preventDefault(); gxGo(f.elements.t.value); });
  setInterval(gxTick, 60000);
  // ---- OWNER DEVICES: the owner signs in on this Mac with no email, then approves a phone or another computer with a
  // one-time link (shown as a QR picture). The server makes that link only for the owner's own browser on this Mac.
  let ownDev = null, devLink = null, devTimer = null, devMsg = "";
  const devKind = (ua) => (/iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android phone" : /Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows computer" : "Browser")
    + (/Edg\//.test(ua) ? " · Edge" : /Chrome\//.test(ua) ? " · Chrome" : /Firefox\//.test(ua) ? " · Firefox" : /Safari\//.test(ua) ? " · Safari" : "");
  const devLeft = () => { const s = devLink ? Math.max(0, Math.round((devLink.until - Date.now()) / 1000)) : 0; return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  function ownerDevices() {
    const D = (ownDev && ownDev.devices) || [], local = !!(ownDev && ownDev.local), others = D.filter((d) => !d.this).length;
    const rows = D.map((d) => `<tr><td><b>${esc(devKind(d.user_agent))}</b>${d.this ? ' <span class="tag acc">this browser</span>' : ""}</td><td>${ago(d.last_seen)}</td><td>${ago(d.since)}</td></tr>`).join("")
      || `<tr><td colspan="3" class="muted">${ownDev ? "No device is signed in as owner." : "Loading…"}</td></tr>`;
    const add = devLink ? `<div class="odv-code">${devLink.qr ? `<div class="odv-qr" role="img" aria-label="Sign-in code for another device">${devLink.qr}</div>` : ""}
          <div class="odv-how"><b>${devLink.qr ? "Point the phone’s camera at this code" : "Open this link on the other device"}</b>
            <p>It signs that device in as owner. It works once and runs out in <span class="odv-left" data-dev-left>${devLeft()}</span>. Anyone who opens it becomes owner, so do not send it to anyone.</p>
            <div class="wc-actions"><button class="btn sm" type="button" data-dev-copy>Copy the link</button><button class="btn sm ghost" type="button" data-dev-hide>Hide</button></div></div></div>`
      : local ? `<div class="wc-actions"><button class="btn sm" type="button" data-dev-new>Show a sign-in code</button><span class="meta2">For your phone or another computer. No email, no password.</span></div>`
      : `<p class="meta2">To add a device, open OneView on the Mac that runs it (http://127.0.0.1:8000), sign in, and come back to this card.</p>`;
    return `<div class="card odv" data-own-dev style="margin-bottom:12px"><h3>Your devices <span class="muted">sign in as owner on another device without waiting for an email · a device stays signed in until you sign out there, or after 30 days away</span></h3>
      <div class="odv-g"><div>${add}${devMsg ? `<p class="meta2 odv-msg" role="status">${esc(devMsg)}</p>` : ""}</div>
        <div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Signed in as owner</th><th>Last seen</th><th>Since</th></tr></thead><tbody>${rows}</tbody></table></div>
          ${others ? `<div class="wc-actions" style="margin-top:8px"><button class="btn sm ghost" type="button" data-dev-out>Sign out my other devices (${others})</button><span class="meta2">Use this if a phone is lost.</span></div>` : ""}</div></div></div>`;
  }
  function swapOwnDev() { const el = document.querySelector("[data-own-dev]"); if (el) el.outerHTML = ownerDevices(); }
  async function loadOwnDevices() {
    if (STATIC_MODE || !user || user.role !== "admin") return;
    try { const res = await api("/api/auth/devices", { cache: "no-store" }); if (res.ok) { ownDev = await res.json(); swapOwnDev(); } } catch (e) {}
  }
  function devStop() { devLink = null; if (devTimer) { clearInterval(devTimer); devTimer = null; } }
  document.addEventListener("click", async (e) => {
    const t = e.target.closest ? e.target.closest("[data-dev-new],[data-dev-copy],[data-dev-hide],[data-dev-out]") : null; if (!t) return;
    if (t.hasAttribute("data-dev-new")) {
      t.disabled = true; devMsg = "";
      try {
        const res = await api("/api/auth/device-link", { method: "POST" }); const j = await res.json().catch(() => ({}));
        if (!res.ok) devMsg = j.detail || "Could not make a sign-in code. Try again.";
        else {
          devLink = { link: j.link, qr: j.qr || "", until: Date.now() + (j.expires_in_s || 300) * 1000 };
          if (devTimer) clearInterval(devTimer);
          devTimer = setInterval(() => {
            if (!devLink || Date.now() >= devLink.until) { devStop(); devMsg = "That code ran out. Make a new one when you are ready."; swapOwnDev(); loadOwnDevices(); return; }
            const el = document.querySelector("[data-dev-left]"); if (el) el.textContent = devLeft();
          }, 1000);
        }
      } catch (err) { devMsg = "Could not reach the server. Try again."; }
      swapOwnDev();
    } else if (t.hasAttribute("data-dev-copy")) {
      try { await navigator.clipboard.writeText(devLink.link); devMsg = "Link copied. It works once."; } catch (err) { devMsg = "Copying is blocked in this browser. Use the code instead."; }
      swapOwnDev();
    } else if (t.hasAttribute("data-dev-hide")) { devStop(); devMsg = ""; swapOwnDev(); loadOwnDevices(); }
    else if (t.hasAttribute("data-dev-out")) {
      t.disabled = true;
      try { const res = await api("/api/auth/devices/signout-others", { method: "POST" }); const j = await res.json().catch(() => ({})); devMsg = res.ok ? `Signed out ${j.closed || 0} other ${j.closed === 1 ? "browser" : "browsers"}.` : (j.detail || "That did not work. Try again."); } catch (err) { devMsg = "Could not reach the server. Try again."; }
      await loadOwnDevices(); swapOwnDev();
    }
  });
  const ago = (t) => { if (!t) return "n/a"; const s = Math.max(0, (Date.now() / 1000) - t); return s < 60 ? `${Math.round(s)}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${(s / 3600).toFixed(1)} h ago` : `${Math.round(s / 86400)} d ago`; };
  let deskData = null, deskOpen = null, deskScope = "mine", deskScan = null, deskScanTimer = null, deskScanFilter = "all";
  async function loadDeskScan(start) {
    if (STATIC_MODE) return;
    try {
      const res = await api("/api/desk/scan", start ? { method: "POST" } : { cache: "no-store" });
      const j = await res.json();
      deskScan = j;
      if (j.status === "running") { if (!deskScanTimer) deskScanTimer = setInterval(() => loadDeskScan(false), 5000); }
      else if (deskScanTimer) { clearInterval(deskScanTimer); deskScanTimer = null; }
      if (currentView === "desk") renderAll();
    } catch (e) {}
  }
  const GAUGE_NAMES = { "RSP/SPY": "Breadth: equal vs cap weight", "10Y-2Y": "Yield curve", "HYG/LQD": "Credit: junk vs safe bonds", "IWM/SPY": "Small caps vs large", "SPY/TLT": "Stocks vs bonds", "XLY/XLP": "Cyclicals vs staples" };
  function gaugeDetail(t) {
    const x = String(t || "");
    const m = x.match(/ratio (above|below) SMA(\d+), SMA\d+ (rising|falling)/);
    if (m) return `${m[1]} its ${m[2]}-day average, which is ${m[3]}`;
    const sp = x.match(/spread ([+-]?[\d.]+),? ?(steepening|flattening)?/);
    if (sp) return `${sp[1]} points${sp[2] ? ", " + sp[2] : ""}${/level only/.test(x) ? " (level only)" : ""}`;
    return x;
  }
  function skelRows(n, cols) { return Array.from({ length: n }, (_, i) => `<tr class="skel-row" style="--i:${i}"><td colspan="${cols}"><div class="skel"></div></td></tr>`).join(""); }
  function deskRow(c, opts) {
    const o = opts || {}; const held = !!deskHold[c.ticker]; const dec = o.flatOnly ? c.flat : held ? c.holding : c.flat;
    const key = (o.prefix || "") + c.ticker; const open = deskOpen === key; const fl = c.flags || {}; const ind = c.indicators || {};
    const flagList = [...(fl.rebound || []).map((x) => ["ok", "Bounce", x]), ...(fl.exhaustion || []).map((x) => ["warn2", "Tiring", x]), ...(fl.bearish || []).map((x) => ["warn", "Weak", x])];
    const bucketWord = { mega: "Mega cap", large: "Large cap", mid: "Mid cap" };
    const capTxt = isNum(c.market_cap) ? (c.market_cap >= 1e12 ? "$" + (c.market_cap / 1e12).toFixed(1) + "T" : "$" + (c.market_cap / 1e9).toFixed(0) + "B") : "";
    const extra = o.scan ? `<td class="col-size small">${esc(bucketWord[c.bucket] || c.bucket || "")}${capTxt ? `<div class="meta2">${capTxt}</div>` : ""}</td><td class="col-sector small">${esc(c.sector || "")}</td>` : "";
    const cols = (o.scan ? 9 : 8) + (o.pro ? 6 : 0);
    const kv = [["Price", fnum(c.price)], ["20-day line", fnum(ind.ema20)], ["50-day line", fnum(ind.ema50)], ["200-day line", fnum(ind.ema200)], ["RSI (14)", isNum(ind.rsi14) ? ind.rsi14.toFixed(0) : "n/a"], ["MACD histogram", isNum(ind.macd_hist) ? ind.macd_hist.toFixed(2) : "n/a"], ["Stretch vs 20-day", fpct(fl.stretch_pct, 1)], ["Bollinger %B", isNum(ind.percent_b) ? ind.percent_b.toFixed(2) : "n/a"], ["Daily bars", c.n_bars || "n/a"]];
    return `<tr class="desk-row ${open ? "open" : ""}" data-desk-open="${esc(key)}" data-sym="${esc(c.ticker)}"><td class="sym">${tlogo(c.ticker)}<b>${esc(c.ticker)}</b><div class="meta2">${esc(c.name || "")}</div></td>${extra}
        <td class="num mono col-price">${fnum(c.price)}</td>
        <td class="col-meter" data-l="Trend">${pillarMeter(c.trend.score)}</td><td class="col-meter" data-l="Momentum">${pillarMeter(c.momentum.score)}</td><td class="col-meter col-macro" data-l="Macro">${pillarMeter(c.macro)}</td>
        <td class="num col-total"><span class="tot ${c.total > 0 ? "up" : c.total < 0 ? "down" : ""}">${c.total > 0 ? "+" : ""}${c.total}</span>${o.max != null ? `<span class="tot-max">/ ${o.max > 0 ? "+" : ""}${o.max}</span>` : ""}</td>
        ${o.pro ? proCells(c) : ""}
        <td class="col-read"><span class="pill ${dec.cls}">${esc(dec.word)}</span>${c.source === "tradingview" ? ' <span class="src-badge tv" title="Scored on daily bars read from TradingView Desktop">TV</span>' : ""}${fl.death_cross ? ' <span class="tag warn" title="50-day line below the 200-day line and price below the 50-day">downtrend</span>' : ""}</td>
        ${o.flatOnly ? "" : `<td class="col-you"><button class="hold-btn ${held ? "on" : ""}" type="button" data-desk-hold="${esc(c.ticker)}" title="Tell the desk which side you are on. The read changes between 'should I get in' and 'should I stay in'."><span class="hold-dot"></span>${held ? "I hold it" : "I'm flat"}</button></td>`}</tr>
        ${open ? `<tr class="desk-detail"><td colspan="${cols}"><div class="dd-grid">
          <div class="dd-main"><div class="dd-head"><span class="pill ${dec.cls}">${esc(dec.word)}</span><span class="muted">${o.flatOnly || !held ? "read for someone who is flat" : "read for someone who holds it"}</span></div>
            <p class="dd-plain">${esc(dec.plain)}</p><p class="dd-frame">${esc(dec.rationale)} ${esc(dec.framing)}</p>
            <div class="dd-flags">${flagList.length ? flagList.map(([k, l, x]) => `<span class="flag ${k}"><b>${l}</b> ${esc(x)}</span>`).join("") : '<span class="muted">No bounce, tiring or weakness signals right now.</span>'}</div>
            <div class="dd-detail muted">Trend: ${esc(c.trend.detail)} · Momentum: ${esc(c.momentum.detail)}</div></div>
          <dl class="dd-ind">${kv.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
        </div></td></tr>` : ""}`;
  }
  function secDeskScan(d) {
    const S = deskScan; const running = S && S.status === "running";
    const btn = `<button class="btn primary" type="button" data-desk-scan ${running ? "disabled" : ""}>${running ? "Scanning…" : S && S.status === "ok" ? "Scan again" : "Scan mid to mega caps"}</button>`;
    let body = "";
    if (!S || S.status === "none") body = `<p class="lede">Runs the rulebook over every S&amp;P 500 and S&amp;P 400 name, about 900 stocks from mid cap to mega cap, and keeps the ones where trend and momentum are both positive. About a minute.</p>`;
    else if (S.status === "loading") body = `<table class="tbl"><tbody>${skelRows(3, 9)}</tbody></table>`;
    else if (running) body = `<p class="lede">Downloading two years of daily bars for about 900 names and scoring them${S.started ? ` · ${Math.round(Date.now() / 1000 - S.started)} s` : ""}</p><table class="tbl"><tbody>${skelRows(4, 9)}</tbody></table>`;
    else if (S.status === "error") body = `<p class="lede down">The scan failed: ${esc(S.detail || "")}. Press the button to try again.</p>`;
    else if (S.status === "warming") body = `<p class="lede">The first report is still building; try again in a minute.</p>`;
    else if (S.status === "ok") {
      const R = S.by_read || {}, B = S.by_bucket || {};
      const filters = [["all", "All strong", S.strong_total || 0], ["re_entry", "Fresh entry", R.re_entry || 0], ["tactical_rebound", "Quick bounce", R.tactical_rebound || 0], ["wait", "Healthy, wait", R.wait || 0], ["mega", "Mega cap", B.mega || 0], ["mid", "Mid cap", B.mid || 0]];
      let rows = S.strong || [];
      if (["re_entry", "tactical_rebound", "wait"].includes(deskScanFilter)) rows = rows.filter((c) => c.flat.code === deskScanFilter);
      else if (["mega", "mid"].includes(deskScanFilter)) rows = rows.filter((c) => c.bucket === deskScanFilter);
      const dist = Object.entries(S.distribution || {}).map(([k, v]) => [Number(k), v]).sort((a, b) => a[0] - b[0]);
      const total = dist.reduce((a, [, v]) => a + v, 0) || 1;
      const bar = dist.map(([k, v]) => `<span class="dseg ${k >= 3 ? "up" : k <= -3 ? "down" : k > 0 ? "up2" : k < 0 ? "down2" : ""}" style="flex:${v}" title="${k > 0 ? "+" : ""}${k}: ${v} names"></span>`).join("");
      const labels = dist.map(([k, v]) => `<span style="flex:${v}"><b>${k > 0 ? "+" : ""}${k}</b><i>${v}</i></span>`).join("");
      body = `<div class="scan-result">
        <div class="scan-hero"><div class="scan-n"><b>${S.strong_total}</b><span>strong of ${S.usable} scored</span></div><ul class="scan-meaning">${(S.meaning || []).map((m) => `<li>${esc(m)}</li>`).join("")}</ul></div>
        <div class="dist"><div class="dist-bar">${bar}</div><div class="dist-labels">${labels}</div><div class="meta2">How all ${S.usable} names score, from −4 on the left to +4 on the right. Strong names are the two right-hand groups.</div></div>
        <div class="seg">${filters.map(([k, l, n]) => `<button class="seg-btn ${deskScanFilter === k ? "active" : ""}" type="button" data-desk-scan-filter="${k}">${l}<em>${n}</em></button>`).join("")}</div>
        <div class="tbl-wrap"><table class="tbl desk-tbl"><thead><tr><th>Name</th><th class="col-size">Size</th><th class="col-sector">Sector</th><th class="num">Price</th><th class="col-meter">Trend</th><th class="col-meter">Momentum</th><th class="col-meter col-macro">Macro</th><th class="num">Total</th>${deskPro ? proHead() : ""}<th>Read</th></tr></thead><tbody>${rows.map((c) => deskRow(c, { scan: true, flatOnly: true, prefix: "scan:", max: S.max_total, pro: deskPro })).join("") || '<tr><td colspan="9" class="muted empty">Nothing in this group right now.</td></tr>'}</tbody></table></div>
        <div class="meta2">Universe: ${esc(S.universe || "")}. Kept: ${esc(S.criteria || "")}. Scanned ${esc((S.generated_at || "").slice(11, 16))} ET; a result is reused for 30 minutes. Click a row for the reasons.</div></div>`;
    }
    const tv = "";
    return `<section class="panel scan"><div class="scan-head"><div><h3>Mid cap to mega cap scan</h3><div class="kicker">Which big names score high on all three, out of how many, and what it means</div></div>${btn}</div>${body}${tv}</section>`;
  }
  let deskHold = {}; try { deskHold = JSON.parse(localStorage.getItem("mu-desk-hold") || "{}") || {}; } catch (e) { deskHold = {}; }
  function toggleHold(t) { deskHold[t] = !deskHold[t]; try { localStorage.setItem("mu-desk-hold", JSON.stringify(deskHold)); } catch (e) {} rerenderDesk(); }
  async function loadDesk() {
    if (STATIC_MODE) return;
    try { const res = await api("/api/desk", { cache: "no-store" }); if (res.ok) { deskData = await res.json(); if (currentView === "desk") rerenderDesk(); } } catch (e) {}
  }
  function pillarMeter(v) {
    const n = isNum(v) ? Math.max(-2, Math.min(2, Math.round(v))) : null;
    const cells = [-2, -1, 0, 1, 2].map((k) => { let cls = ""; if (n != null) { if (n > 0 && k > 0 && k <= n) cls = "up"; else if (n < 0 && k < 0 && k >= n) cls = "down"; else if (n === 0 && k === 0) cls = "zero"; } return `<i class="${cls}"></i>`; }).join("");
    return `<span class="meter" title="${n == null ? "no data" : (n > 0 ? "+" : "") + n + " on a scale from −2 to +2"}"><span class="meter-cells">${cells}</span><span class="meter-n ${n > 0 ? "up" : n < 0 ? "down" : ""}">${n == null ? "n/a" : n > 0 ? "+" + n : n}</span></span>`;
  }
  function wireDesk() {
    document.querySelectorAll("[data-desk-hold]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); toggleHold(b.getAttribute("data-desk-hold")); }));
    document.querySelectorAll("[data-desk-open]").forEach((b) => b.addEventListener("click", () => { const t = b.getAttribute("data-desk-open"); deskOpen = deskOpen === t ? null : t; rerenderDesk(); }));
    const pt = $("[data-desk-pro]"); if (pt) pt.addEventListener("click", () => { deskPro = !deskPro; try { localStorage.setItem("mu-desk-pro", deskPro ? "1" : "0"); } catch (e) {} rerenderDesk(); });
    document.querySelectorAll("[data-desk-jump]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); const t = b.getAttribute("data-desk-jump"); deskScope = "mine"; deskOpen = t; rerenderDesk(); const row = document.querySelector(`.desk-main tr[data-sym="${t}"]`); if (row) row.scrollIntoView({ block: "center", behavior: "smooth" }); }));
    const fb = $("[data-desk-find]"); if (fb) { fb.addEventListener("input", () => { deskFind = fb.value; applyDeskFind(); }); if (deskFind) applyDeskFind(); }
    const scb = $("[data-desk-scan]"); if (scb) scb.addEventListener("click", () => { deskScan = { status: "running", started: Date.now() / 1000 }; rerenderDesk(); loadDeskScan(true); });
    document.querySelectorAll("[data-desk-scan-filter]").forEach((b) => b.addEventListener("click", () => { deskScanFilter = b.getAttribute("data-desk-scan-filter"); rerenderDesk(); }));
    const tvb = $("[data-desk-tv]"); if (tvb) tvb.addEventListener("click", async () => {
      const d = deskData || {}; const mine = new Set(((lists && lists.lists && lists.lists[lists.active]) || []).map((x) => (typeof x === "string" ? x : x.ticker || "").toUpperCase()));
      let syms = (d.cards || []).filter((c) => deskScope === "mine" ? mine.has(c.ticker) : deskScope === "index" ? (d.index || []).includes(c.ticker) || (d.sectors || []).includes(c.ticker) : true).map((c) => c.ticker);
      if (deskScope === "mine") syms = [...new Set([...syms, ...mine])];
      syms = syms.slice(0, d.tv_max || 12);
      const msg = $("#desk-tv-msg"); tvb.disabled = true; if (msg) msg.textContent = `Reading ${syms.length} names from your TradingView chart… about ${Math.ceil(syms.length * 12 / 60)} min.`;
      try {
        const res = await api("/api/desk/tv", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ symbols: syms }) });
        const j = await res.json();
        if (j.status === "ok") { (j.cards || []).forEach((c) => { const i = (deskData.cards || []).findIndex((x) => x.ticker === c.ticker); if (i >= 0) deskData.cards[i] = c; else deskData.cards.push(c); }); rerenderDesk(); const m2 = $("#desk-tv-msg"); if (m2) m2.textContent = `Done: ${(j.pulled || []).length} re-scored from TradingView${(j.missing || []).length ? ", not found: " + j.missing.join(", ") : ""}.`; }
        else if (msg) msg.textContent = j.detail || j.status;
      } catch (e) { if (msg) msg.textContent = "The pull failed."; }
      tvb.disabled = false;
    });
    document.querySelectorAll("[data-desk-scope]").forEach((b) => b.addEventListener("click", () => { deskScope = b.getAttribute("data-desk-scope"); rerenderDesk(); }));
  }
  let deskFind = "";
  // Re-draw only the desk section. The view pane (the scroller) stays put, so nothing jumps.
  function rerenderDesk() {
    const sec = $("#app .desk");
    if (!sec) { renderAll(); return; }
    sec.outerHTML = secDesk();
    wireDesk();
  }
  let deskPro = false; try { deskPro = localStorage.getItem("mu-desk-pro") === "1"; } catch (e) {}
  function proHead() { return `<th class="col-pro num" title="One-month return minus the S&amp;P 500's">vs S&amp;P 1m</th><th class="col-pro num" title="Three-month return minus the S&amp;P 500's">vs S&amp;P 3m</th><th class="col-pro num" title="Today's volume against the 20-day average">Vol ×</th><th class="col-pro num" title="Average money traded per day, last 20 days">$/day</th><th class="col-pro num" title="Distance below the 52-week high">52w</th><th class="col-pro num" title="Days to the next earnings report, when known">Earn</th>`; }
  function proCells(c) {
    const st = c.stats || {}; const rel = (x) => (isNum(x) ? `<span class="${x > 0 ? "up" : x < 0 ? "down" : ""}">${fpct(x, 1)}</span>` : "n/a");
    const money = isNum(st.dollar_vol) ? (st.dollar_vol >= 1e9 ? "$" + (st.dollar_vol / 1e9).toFixed(1) + "B" : "$" + (st.dollar_vol / 1e6).toFixed(0) + "M") : "n/a";
    const vr = isNum(st.vol_ratio) ? `<span class="${st.vol_ratio >= 1.5 ? "up" : st.vol_ratio < 0.7 ? "muted" : ""}">${st.vol_ratio.toFixed(1)}×</span>` : "n/a";
    const earn = isNum(st.days_to_earnings) ? `<span class="${st.days_to_earnings <= 5 ? "down" : ""}">${st.days_to_earnings}d</span>` : "n/a";
    return `<td class="col-pro num mono">${rel(st.rel_1m)}</td><td class="col-pro num mono">${rel(st.rel_3m)}</td><td class="col-pro num mono">${vr}</td><td class="col-pro num mono">${money}</td><td class="col-pro num mono">${isNum(st.pct_from_hi52) ? fpct(st.pct_from_hi52, 1) : "n/a"}</td><td class="col-pro num mono">${earn}</td>`;
  }
  function applyDeskFind() { const q = deskFind.trim().toUpperCase(); document.querySelectorAll(".desk-main tr[data-sym]").forEach((tr) => { const hit = !q || tr.getAttribute("data-sym").includes(q) || (tr.querySelector(".meta2") || {}).textContent.toUpperCase().includes(q); tr.hidden = !hit; const det = tr.nextElementSibling; if (det && det.classList.contains("desk-detail")) det.hidden = !hit; }); }
  function secDesk() {
    if (STATIC_MODE) return `<section class="desk"><div class="panel empty-state"><h3>Trading desk</h3><p>The desk runs on the app server. Open the app link rather than the static copy.</p></div></section>`;
    const d = deskData;
    const isAdmin = user && user.role === "admin";
    const head = (meta) => `<div class="desk-head"><div><div class="kicker">Three scores per name · one fixed rulebook</div><p class="lede">Trend, momentum and the market backdrop, each from −2 to +2, turned into one read per name by a published rulebook. Information, not advice.</p></div><div class="desk-meta">${meta}</div></div>`;
    if (!d) { loadDesk(); return `<section class="desk">${head('<span class="muted">Loading…</span>')}<div class="panel"><table class="tbl"><tbody>${skelRows(6, 8)}</tbody></table></div></section>`; }
    if (d.status !== "ok") return `<section class="desk">${head('<span class="muted">Warming up</span>')}<div class="panel empty-state"><h3>First scorecards on the way</h3><p>They arrive about a minute after the first report build. This page refreshes on its own.</p></div></section>`;
    if (isAdmin && deskScan === null) { deskScan = { status: "loading" }; loadDeskScan(false); }
    const m = d.macro || {}; const mc = m.pillar > 0 ? "up" : m.pillar < 0 ? "down" : "flat";
    const mine = new Set(((lists && lists.lists && lists.lists[lists.active]) || []).map((x) => (typeof x === "string" ? x : x.ticker || "").toUpperCase()));
    const byT = {}; (d.cards || []).forEach((c) => { byT[c.ticker] = c; });
    const scopes = [["mine", lists && lists.active ? lists.active : "My list", [...mine].filter((t) => byT[t]).length], ["index", "Indexes & sectors", (d.cards || []).filter((c) => (d.index || []).includes(c.ticker) || (d.sectors || []).includes(c.ticker)).length], ["all", "Everything", (d.cards || []).length]];
    let cards = d.cards || [];
    if (deskScope === "mine") cards = cards.filter((c) => mine.has(c.ticker));
    else if (deskScope === "index") cards = cards.filter((c) => (d.index || []).includes(c.ticker) || (d.sectors || []).includes(c.ticker));
    const missing = deskScope === "mine" ? [...mine].filter((t) => !byT[t]) : [];
    const gauges = (m.components || []).map((c) => `<li class="gauge ${!c.available ? "na" : c.signal > 0 ? "up" : c.signal < 0 ? "down" : "flat"}" title="${esc(c.ratio)}: ${esc(c.available ? gaugeDetail(c.detail) : "no data")}"><span class="g-arrow" aria-hidden="true">${!c.available ? "·" : c.signal > 0 ? "▲" : c.signal < 0 ? "▼" : "▬"}</span><span class="g-text"><span class="g-name">${esc(GAUGE_NAMES[c.ratio] || c.name)}</span><span class="g-detail">${esc(c.plain || (c.available ? gaugeDetail(c.detail) : "no data"))}</span></span></li>`).join("");
    const counts = Object.entries(d.counts || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => { const w = (DESK_WORDS[k] || pretty(k)); return `<span class="cnt-chip"><b>${v}</b>${esc(w)}</span>`; }).join("");
    const maxTotal = isNum(m.pillar) ? 4 + m.pillar : null;
    const rows = cards.map((c) => deskRow(c, { max: maxTotal, pro: deskPro })).join("");
    // your run today: what the rulebook says about the active list, grouped by what to do
    const mineCards = (d.cards || []).filter((c) => mine.has(c.ticker));
    const side = (c) => (deskHold[c.ticker] ? c.holding : c.flat);
    const grp = (codes) => mineCards.filter((c) => codes.includes(side(c).code));
    const runGroups = [["Act on", grp(["re_entry"]), "up", "bounce with healthy structure: confirm with a strong day and heavy trading"], ["Protect", grp(["exit_trim", "exit"]), "down", "you hold it and the rulebook says take profit or leave"], ["Careful", grp(["tactical_rebound", "hold_review"]), "caution", "quick bounce or weakening hold: small size, tight leash"], ["Sit tight", grp(["wait", "hold_ride"]), "flat", "healthy but no fresh trigger: wait for a pullback, or hold and watch"], ["Leave alone", grp(["stay_out", "observe"]), "flat", "nothing to do"]];
    const weakening = mineCards.filter((c) => ((c.flags || {}).bearish || []).length >= 2 && !["stay_out", "exit", "exit_trim"].includes(side(c).code));
    const runHtml = mineCards.length ? `<ol class="run-list">${runGroups.filter(([, xs]) => xs.length).map(([l, xs, cls, why]) => `<li><span class="pill ${cls}">${l}</span><span class="run-names">${xs.map((c) => `<b data-desk-jump="${esc(c.ticker)}">${esc(c.ticker)}</b>`).join(" ")}</span><span class="run-why">${why}</span></li>`).join("")}${weakening.length ? `<li><span class="pill caution">Watch</span><span class="run-names">${weakening.map((c) => `<b data-desk-jump="${esc(c.ticker)}">${esc(c.ticker)}</b>`).join(" ")}</span><span class="run-why">two or more weakness signals showing</span></li>` : ""}</ol>` : `<p class="muted">Add names to ${esc(lists && lists.active ? lists.active : "your list")} and this becomes your daily run: what to act on, protect, and leave alone.</p>`;
    const strongMine = mineCards.filter((c) => c.trend.score >= 1 && c.momentum.score >= 1).length;
    const fresh = (d.counts || {}).re_entry || 0;
    const readout = `<div class="readout" aria-label="desk readout">
      <div class="ro"><span class="ro-l">Backdrop</span><span class="ro-v word ${(m.verdict || {}).cls || mc}">${esc((m.headline || m.regime || "n/a").toUpperCase())}</span></div>
      <div class="ro"><span class="ro-l">Macro</span><span class="ro-v digit ${mc}">${m.pillar == null ? "--" : (m.pillar > 0 ? "+" : m.pillar < 0 ? "" : " ") + m.pillar}</span></div>
      <div class="ro"><span class="ro-l">${esc(lists && lists.active ? lists.active : "My list")} strong</span><span class="ro-v digit">${String(strongMine).padStart(2, "0")}<i>/${String(mineCards.length).padStart(2, "0")}</i></span></div>
      <div class="ro"><span class="ro-l">Fresh entries</span><span class="ro-v digit up">${String(fresh).padStart(3, "0")}</span></div>
      <div class="ro"><span class="ro-l">Names scored</span><span class="ro-v digit">${String((d.cards || []).length).padStart(3, "0")}</span></div>
      <div class="ro"><span class="ro-l">Updated</span><span class="ro-v digit">${esc((d.generated_at || "").slice(11, 16) || "--:--")}</span></div>
    </div>`;
    const empty = deskScope === "mine"
      ? `<tr><td colspan="8"><div class="empty-state inline"><h3>Nothing from ${esc(lists && lists.active ? lists.active : "your list")} is scored yet</h3><p>Add names on the Watchlist page; the desk picks them up on its next pass (every 30 minutes in market hours).</p><a class="btn sm ghost" href="#view=watch" data-view-link="watch">Open the watchlist</a></div></td></tr>`
      : `<tr><td colspan="8" class="muted empty">No names in this group.</td></tr>`;
    return `<section class="desk">
      ${head(`<span class="st-dot up"></span>Updated ${esc((d.generated_at || "").slice(11, 16))} ET · every 30 min in market hours · daily bars, today included`)}
      ${readout}
      <div class="desk-top">
        <div class="panel backdrop">
          <h3>Market backdrop <span class="muted">what the whole market is doing, in plain words</span></h3>
          <div class="bd-hero"><span class="mood-tone ${mc}">${esc(m.headline || m.regime || "n/a")}</span><div class="bd-side"><span class="pill ${(m.verdict || {}).cls || mc}">${esc((m.verdict || {}).word || "")} · macro ${m.pillar > 0 ? "+" : ""}${m.pillar == null ? "n/a" : m.pillar}</span><span class="bd-label">${esc(m.summary || "")}</span></div></div>
          <p class="bd-plain">${esc((m.verdict || {}).text || m.regime_plain || "")}${m.inflationary ? " Stocks and bonds are falling together, which is the inflation flag." : ""}</p>
          <ul class="gauges">${gauges}</ul>
        </div>
        <div class="right-col">
        <div class="panel run"><h3>Your run today <span class="muted">${esc(lists && lists.active ? lists.active : "my list")}</span></h3>${runHtml}</div>
        <details class="panel howto"><summary><h3>How to read it</h3></summary>
          <dl class="legend-list">
            <div><dt>Trend</dt><dd>Price against its 20-, 50- and 200-day lines, and which way the 200-day is sloping.</dd></div>
            <div><dt>Momentum</dt><dd>RSI, the MACD histogram and TRIX: is the move still gaining or fading.</dd></div>
            <div><dt>Macro</dt><dd>The backdrop score on the left, the same for every name today.</dd></div>
          </dl>
          <div class="legend-scale">${pillarMeter(-2)}<span>negative</span>${pillarMeter(0)}<span>neutral</span>${pillarMeter(2)}<span>strong</span></div>
          <div class="legend-reads">${[["re_entry", "up"], ["hold_ride", "up"], ["wait", "flat"], ["tactical_rebound", "caution"], ["exit_trim", "down"], ["stay_out", "down"]].map(([k, cls]) => `<span class="pill ${cls}">${esc(DESK_WORDS[k])}</span>`).join("")}</div>
          <p class="meta2">Total runs from −6 to +6; today's best possible is ${maxTotal == null ? "n/a" : (maxTotal > 0 ? "+" : "") + maxTotal} because the macro score is ${m.pillar > 0 ? "+" : ""}${m.pillar == null ? "n/a" : m.pillar}. Switch "I'm flat / I hold it" on a row to see the read from your side of the trade.</p>
        </details>
        </div>
      </div>
      ${isAdmin ? secDeskScan(d) : ""}
      <div class="desk-tools">
        <div class="seg">${scopes.map(([k, l, n]) => `<button class="seg-btn ${deskScope === k ? "active" : ""}" type="button" data-desk-scope="${k}">${esc(l)}<em>${n}</em></button>`).join("")}</div>
        <label class="find"><input type="search" placeholder="Find a name" value="${esc(deskFind)}" data-desk-find autocomplete="off"></label>
        <button class="pro-toggle ${deskPro ? "on" : ""}" type="button" data-desk-pro title="Adds what a desk checks beside the score: strength against the S&P 500, volume against normal, money traded per day, distance from the 52-week high, days to earnings">${deskPro ? "Institution view on" : "Institution view"}</button>
        <div class="counts">${counts}</div>
      </div>
      ${missing.length ? `<div class="meta2 missing">Not scored yet (fewer than 60 daily bars, or not in this pass): ${missing.map(esc).join(", ")}</div>` : ""}
      <div class="panel desk-main"><div class="tbl-wrap"><table class="tbl desk-tbl"><thead><tr><th>Name</th><th class="num">Price</th><th class="col-meter">Trend</th><th class="col-meter">Momentum</th><th class="col-meter col-macro">Macro</th><th class="num">Total</th>${deskPro ? proHead() : ""}<th>Read</th><th class="col-you">Your side</th></tr></thead><tbody>${rows || empty}</tbody></table></div></div>
      <p class="desk-foot muted">Framework and maths: <a href="${esc((d.source || {}).url || "#")}" target="_blank" rel="noopener">Agentic Trading Desk</a> by ${esc((d.source || {}).author || "")}, open source (MIT), run on OneView data and shown as information. OneView never places orders. Every read here is logged and scored in the Track record.</p>
    </section>`;
  }
  const DESK_WORDS = { re_entry: "Fresh entry", tactical_rebound: "Quick bounce only", hold_ride: "Hold", hold_review: "Hold, watch closely", wait: "Wait, do not chase", exit_trim: "Take profit", exit: "Exit", stay_out: "Stay out", observe: "No action" };
  let checkData = null, checkDay = "";
  async function loadCheck(day) {
    if (STATIC_MODE) return;
    if (day !== undefined) checkDay = day;
    try { const res = await api("/api/direction/check" + (checkDay ? `?day=${encodeURIComponent(checkDay)}` : ""), { cache: "no-store" }); if (res.ok) { checkData = await res.json(); if (currentView === "check") renderAll(); } } catch (e) {}
  }
  const CHECK_STATUS = { on_track: ["On track", "up"], against: ["Against us", "down"], hit: ["Right", "up"], miss: ["Wrong", "down"], pending: ["Waiting", "flat"], flat: ["Flat so far", "flat"], no_read: ["No read (service down)", "flat"] };
  function secCheck() {
    if (STATIC_MODE) return `<section><h2>Intraday check</h2><div class="muted">The live check runs on the app server: open the app link, not the static copy.</div></section>`;
    const j = checkData; if (!j) { loadCheck(); return `<section><h2>Intraday check</h2><div class="muted">Loading today's reads…</div></section>`; }
    const S = j.summary || {}, st = j.stats || {}, T = st.totals || {};
    const rate = (h, n) => (n ? Math.round(h / n * 100) + "%" : "n/a");
    const mv = (x) => (isNum(x) ? `<span class="${x > 0.05 ? "up" : x < -0.05 ? "down" : ""}">${x > 0 ? "+" : ""}${x.toFixed(2)}%</span>` : "n/a");
    const tile = (l, v, sub) => `<div class="tile"><div class="tile-label">${l}</div><div class="tile-value">${v}</div><div class="tile-sub">${sub || ""}</div></div>`;
    const tm = (ts) => new Date(ts * 1000).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false });
    const spy = j.spy || {}, m = j.morning || {};
    const mst = CHECK_STATUS[m.status] || ["n/a", "flat"];
    const rows = (j.reads || []).map((r) => {
      const c = CHECK_STATUS[r.status] || ["n/a", "flat"]; const d = DIR[r.expected];
      return `<tr class="${r.status === "no_read" ? "dim" : ""}"><td class="num">${tm(r.ts)}</td><td>${d ? `<span class="pill ${d[1]}">${pretty(r.expected)}</span>` : '<span class="muted">none</span>'}</td><td>${r.expected ? convTag(r.confidence) : ""}</td><td class="small">${r.driver ? (DIR_DRIVER[r.driver] ? pretty(r.driver) : pretty(r.driver)) : "n/a"}</td><td class="small">${r.source === "rules" ? '<span class="src-badge">backup</span>' : r.expected ? "model" : "n/a"}</td><td class="num">${fnum(r.spy)}</td><td class="num">${mv(r.move_15)}</td><td class="num">${mv(r.move_30)}</td><td class="num">${mv(r.move_60)}${r.hit_60 === 1 ? ` <span class="up">${ICO.check}</span>` : r.hit_60 === 0 ? ` <span class="down">${ICO.x}</span>` : ""}</td><td class="num">${mv(r.move_now)}</td><td><span class="tag ${c[1] === "up" ? "ok" : c[1] === "down" ? "warn" : ""}">${c[0]}</span></td></tr>`;
    }).join("") || '<tr><td colspan="11" class="muted">No reads for this day. Reads run every 15 minutes while the market is open.</td></tr>';
    const brk = (label, rows, key, fmt) => `<div class="card"><h3>${label}</h3><table class="tbl"><thead><tr><th>${label.split(" ")[1] || ""}</th><th class="num">Reads</th><th class="num">Right at close</th><th class="num">Right at +1 h</th><th class="num">Avg move to close</th></tr></thead><tbody>${(rows || []).map((x) => `<tr><td>${fmt ? fmt(x[key]) : pretty(String(x[key]))}</td><td class="num">${x.n}</td><td class="num"><b>${rate(x.hits, x.scored)}</b> <span class="muted">${x.scored ? "of " + x.scored : ""}</span></td><td class="num">${rate(x.hits_60, x.scored_60)}</td><td class="num">${isNum(x.avg_move) ? fpct(x.avg_move, 2) : "n/a"}</td></tr>`).join("") || '<tr><td colspan="5" class="muted">Nothing scored yet.</td></tr>'}</tbody></table></div>`;
    const lessons = (j.lessons || []).map((l) => `<li>${esc(l)}</li>`).join("");
    const dayNav = `<div class="wc-actions"><button class="btn sm" type="button" data-check-day="${prevDay(j.day)}">← ${prevDay(j.day)}</button><b>${esc(j.day)}</b>${j.day < todayET() ? `<button class="btn sm" type="button" data-check-day="${nextDay(j.day)}">${nextDay(j.day)} →</button><button class="btn sm" type="button" data-check-day="">Today</button>` : ""}</div>`;
    return `<section class="check">
      <h2>Intraday check <span class="muted">what we said every 15 minutes, and what the market did next · ${j.market_state === "open" ? "live, refreshes every minute" : "market closed"}</span></h2>
      ${dayNav}
      <div class="grid c6" style="margin:12px 0">
        ${tile("SPY now", isNum(spy.last) ? fnum(spy.last) : "n/a", isNum(spy.chg_pct) ? fpct(spy.chg_pct, 2) + " today" : "")}
        ${tile("Morning call", m.call && m.call.SPY ? pretty(m.call.SPY) : "none", m.call && m.call.SPY ? `<span class="${mst[1]}">${mst[0]}</span>${m.source === "rules" ? " · backup" : ""}` : "")}
        ${tile("Reads today", S.reads || 0, S.no_read ? `${S.no_read} with no read` : "every 15 min")}
        ${tile(j.market_state === "open" ? "On track now" : "Right at the close", `${S.on_track || 0} / ${S.judged || 0}`, rate(S.on_track || 0, S.judged || 0))}
        ${tile("30-day record", rate(T.hits, T.scored), `${T.scored || 0} reads scored`)}
        ${tile("Right at +1 h", rate(T.hits_60, T.scored_60), `${T.scored_60 || 0} reads`)}
      </div>
      <div class="card" style="margin-bottom:12px"><h3>Today's reads <span class="muted">${esc(j.how || "")}</span></h3>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Time ET</th><th>Call</th><th>Conviction</th><th>Reason</th><th>Engine</th><th class="num">SPY at read</th><th class="num">+15 m</th><th class="num">+30 m</th><th class="num">+1 h</th><th class="num">${j.market_state === "open" && j.day === todayET() ? "Now" : "Close"}</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <div class="card" style="margin-bottom:12px"><h3>What works, what does not <span class="muted">last ${st.days || 30} days, scored reads only</span></h3><ul class="lessons">${lessons || "<li>Nothing scored yet.</li>"}</ul></div>
      <div class="admin-grid">
        ${brk("By reason", st.by_driver, "driver")}
        ${brk("By call", st.by_expected, "expected")}
        ${brk("By hour", st.by_hour, "hour", (h) => h + ":00 ET")}
        ${brk("By conviction", st.by_conviction, "conviction", (c) => String(c).toUpperCase())}
        ${brk("By engine", st.by_source, "source", (x) => (x === "rules" ? "Backup rules" : "Model"))}
        ${brk("By day", st.by_day, "day")}
      </div>
      <p class="muted small" style="margin-top:10px">Information, not advice. Every read is stored with its inputs; the close briefing scores the day and the model is shown its own hit rates on the next read.</p>
    </section>`;
  }
  function todayET() { return new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }); }
  function prevDay(d) { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); }
  function nextDay(d) { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); }
  function secAdmin() {
    const A = adminData; if (!A) return `<section><h2>Admin</h2><div class="muted">Loading the overview…</div></section>`;
    const T = A.traffic, mx = Math.max(1, ...T.series.map((x) => x.requests));
    const bars = T.series.map((x, i) => `<rect x="${i * 6}" y="${60 - (x.requests / mx) * 58}" width="5" height="${(x.requests / mx) * 58}" class="${x.pages ? "pg" : ""}"><title>${new Date(x.minute * 60000).toTimeString().slice(0, 5)}: ${x.requests} requests, ${x.pages} page loads</title></rect>`).join("");
    const tile = (l, v, sub) => `<div class="tile"><div class="tile-label">${l}</div><div class="tile-value">${v}</div><div class="tile-sub">${sub || ""}</div></div>`;
    const online = A.online.map((u) => `<tr><td class="sym"><b>${esc(u.name || u.email.split("@")[0])}</b>${u.unverified ? ' <span class="tag warn" title="Signed in by typing the email, without a link">email not verified</span>' : ""}<div class="meta2">${esc(u.email)}</div></td><td>${ago(u.last_seen)}</td><td>${ago(u.since)}</td><td class="num">${u.sessions}</td><td class="hl small">${esc((u.user_agent || "").slice(0, 70))}</td></tr>`).join("") || '<tr><td colspan="5" class="muted">Nobody is signed in right now.</td></tr>';
    const users = A.users.map((u) => `<tr><td class="sym"><span class="st-dot ${u.online ? "up" : "none"}"></span> <b>${esc(u.name || u.email.split("@")[0])}</b><div class="meta2">${esc(u.email)}</div></td><td>${u.online ? '<span class="up">online</span>' : "offline"}</td><td>${ago(u.last_login)}</td><td class="num">${u.tickers}</td><td>${u.accepted_disclaimer_at ? "yes" : "no"}</td><td>${ago(u.created)}</td><td>${u.has_password ? "set" : u.unconfirmed ? "waiting for email confirmation" : '<span class="muted">none</span>'}</td><td><button type="button" class="btn sm" data-adm-pw="${esc(u.email)}">${u.has_password ? "Email reset link" : "Email set-password link"}</button></td></tr>`).join("");
    const recent = A.recent.map((x) => `<tr><td class="num">${new Date(x.at * 1000).toTimeString().slice(0, 8)}</td><td>${esc(x.email || "n/a")}</td><td><span class="tag ${{ login: "ok", logout: "", link_requested: "acc", watchlist: "acc", analyzed: "warn" }[x.action] || ""}">${pretty(x.action)}</span></td><td class="hl small">${esc(x.detail || "")}</td></tr>`).join("") || '<tr><td colspan="4" class="muted">No activity yet.</td></tr>';
    return `<section class="admin"><h2>Admin dashboard <span class="muted">${esc(A.admin)} · refreshed ${new Date(A.as_of * 1000).toTimeString().slice(0, 8)} · sessions table in market_update.db</span></h2>
      ${ownerDevices()}
      <div class="grid c6" style="margin-bottom:12px">${tile("Signed in now", A.online.length, "distinct users")}${tile("Active sessions", A.active_sessions, "browsers with a live login")}${tile("Requests, last hour", T.requests_last_hour, `${T.requests_24h} in 24 h`)}${tile("Page loads, 24 h", T.pages_24h, "")}${tile("Logins, 24 h", T.logins_24h, "")}${tile("Accounts", A.users_total, `build ${A.build.build_id || "n/a"}${A.build.building ? " · building" : ""}`)}</div>
      ${(() => { const I = A.instant_logins || []; if (!I.length) return ""; const who = new Set(I.map((x) => x.email));
        const rows = I.slice(0, 80).map((x) => { const m = String(x.detail || "").match(/^ip (\S+) · (.*)$/) || []; const ua = m[2] || ""; const dev = /iPhone|iPad/.test(ua) ? "iPhone / iPad" : /Android/.test(ua) ? "Android" : /Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : ua ? "other" : "n/a";
          return `<tr><td class="num">${new Date(x.at * 1000).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}</td><td><b>${esc(x.email || "n/a")}</b></td><td class="mono">${esc(m[1] || "n/a")}</td><td>${esc(dev)}</td></tr>`; }).join("");
        return `<div class="card" style="margin-bottom:12px"><h3>Email-only sign-ins <span class="muted">while mail is blocked, typing an email signs people in without a link · ${I.length} sign-ins by ${who.size} addresses · these sessions never get admin rights</span></h3>
          <table class="tbl"><thead><tr><th>When (ET)</th><th>Email typed</th><th>Network address</th><th>Device</th></tr></thead><tbody>${rows}</tbody></table></div>`; })()}
      <div class="card" style="margin-bottom:12px"><h3>Intraday check <span class="muted">what we said every 15 minutes vs what the market did; scored at the close and one hour on</span></h3>
        <div class="wc-actions" style="margin-top:8px"><a class="btn sm" href="#view=check" data-view-link="check">Open the intraday check</a><span class="meta2">App link for the group: ${esc(location.origin)}/#view=check (sign-in required)</span></div></div>
      <div class="card" style="margin-bottom:12px"><h3>StockTwits connector <span class="muted">reads crowd sentiment through StockTwits' official connector; sign in once as the owner</span></h3>
        <div id="st-status" class="meta2">Checking…</div>
        <div class="wc-actions" style="margin-top:8px"><button class="btn sm" type="button" data-st-connect>Connect StockTwits</button><span class="meta2" id="st-connect-msg"></span></div></div>
      <div class="card" style="margin-bottom:12px"><h3>Traffic flow <span class="muted">requests per minute, last two hours · lighter bars include page loads</span></h3><svg class="traffic" viewBox="0 0 ${T.series.length * 6} 62" preserveAspectRatio="none">${bars}</svg></div>
      <div class="admin-grid">
        <div class="card"><h3>Logged-in users</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>User</th><th>Last seen</th><th>Signed in</th><th>Sessions</th><th>Browser</th></tr></thead><tbody>${online}</tbody></table></div></div>
        <div class="card"><h3>Recent activity</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Time</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead><tbody>${recent}</tbody></table></div></div>
        <div class="card wide"><h3>All accounts</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>User</th><th>Status</th><th>Last login</th><th>Tickers</th><th>Disclaimer</th><th>Created</th><th>Password</th><th>Reset</th></tr></thead><tbody>${users}</tbody></table></div></div>
      </div></section>`;
  }
  function subTabs(v) { return `<div class="tabs subtabs">${SUBTABS[v].map(([k, l]) => `<button class="tab ${subTab[v] === k ? "active" : ""}" data-sub="${v}:${k}">${l}</button>`).join("")}</div>`; }
  function sizeCry() {                             // the crypto frame fills what is left of the screen under the header, above the phone tab bar
    const f = $("#cry-frame"); if (!f) return; const nav = $("#nav"), nb = nav ? nav.getBoundingClientRect() : null;
    const tabBar = nb && nb.top > innerHeight / 2 && nb.width >= innerWidth - 2 ? innerHeight - nb.top : 0;
    f.style.height = Math.max(320, Math.floor(innerHeight - f.getBoundingClientRect().top - tabBar)) + "px";
  }
  addEventListener("resize", sizeCry);
  function switchView(k) {
    if (!VIEWS.some((v) => v[0] === k)) return;
    if (ADMIN_VIEWS.includes(k) && !(user && user.role === "admin")) return;
    if (k === "dayzone" && !dzOpen()) return;
    if (k === "record") loadRecord();
    if (k === "check") loadCheck();
    if (k === "desk") { loadDesk(); if (!deskScan && user && user.role === "admin") loadDeskScan(false); }
    currentView = k; try { history.replaceState(null, "", "#view=" + k); } catch (e) {}
    if (k !== "crypto" && cryAn) cryAnClose();
    if (report) renderAll();
  }

  function mountCharts() {
    const r = report;
    document.querySelectorAll("[data-chart-weekly-idx]").forEach((el) => {
      if (el.childElementCount > 0) return;
      const i = r.indices.find((x) => x.symbol === el.getAttribute("data-chart-weekly-idx")); if (!i) return;
      const L = i.weekly_levels || {};
      weeklyChart(el, i.weekly, [{ price: L.resistance, title: "R", color: cssVar("--down"), style: 0, width: 2 }, { price: L.support, title: "S", color: cssVar("--up"), style: 0, width: 2 },
        { price: L.hi52, title: "52w H", color: cssVar("--muted") }, { price: L.lo52, title: "52w L", color: cssVar("--muted") }], 250);
    });
    document.querySelectorAll("[data-chart]").forEach((el) => {
      if (el.childElementCount > 0) return;            // already mounted (partial re-render)
      const sym = el.getAttribute("data-chart");
      const idx = r.indices.find((i) => i.symbol === sym);
      const st = r.stocks.find((s) => s.ticker === sym);
      const src = idx || st; if (!src) return;
      const t = src.technicals, pv = t.pivots || {};
      const levels = [{ price: t.prev_high, title: "PDH" }, { price: t.prev_low, title: "PDL" }, { price: pv.p, title: "P", color: cssVar("--accent") }];
      if (st) levels.push({ price: t.hi20, title: "20dH", color: cssVar("--s3") }, { price: t.lo20, title: "20dL", color: cssVar("--s3") });
      const pa = src.price_action || {};
      if (isNum(pa.nearest_resistance)) levels.push({ price: pa.nearest_resistance, title: "R", color: cssVar("--down") });
      if (isNum(pa.nearest_support)) levels.push({ price: pa.nearest_support, title: "S", color: cssVar("--up") });
      candleChart(el, src.ohlc, levels, el.classList.contains("tall"));
    });
  }

  function openDetail(ticker) {
    selectedTicker = ticker;
    if (currentView !== "stock") { switchView("stock"); return; }
    rerenderStocks();
    const el = $("#stock-detail"); if (el) el.scrollTop = 0;
  }

  function wireStocks() {
    document.querySelectorAll("[data-stop]").forEach((b) => b.addEventListener("click", (e) => e.stopPropagation()));
    document.querySelectorAll("#app .nav-btn").forEach((b) => b.addEventListener("click", () => switchView(b.getAttribute("data-view"))));
    document.querySelectorAll("[data-theme-group]").forEach((b) => b.addEventListener("click", () => {
      themeGroup = b.getAttribute("data-theme-group");
      const sec = document.querySelector(".th-section"); const tmp = document.createElement("div"); tmp.innerHTML = secTheme(report); sec.replaceWith(tmp.firstElementChild); wireStocks();
    }));
    document.querySelectorAll("tr.hz-row").forEach((tr) => tr.addEventListener("click", () => {
      const sym = tr.getAttribute("data-hz"); const row = document.querySelector(`tr[data-hz-chart="${CSS.escape(sym)}"]`); if (!row) return;
      row.hidden = !row.hidden;
      if (!row.hidden) { const el = row.querySelector("[data-chart-weekly]"); if (el && el.childElementCount === 0) { const a = report.horizons.assets.find((x) => x.symbol === sym); weeklyChart(el, a.weekly); } }
    }));
    document.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => openDetail(b.getAttribute("data-open"))));
    const ag = $("[data-agree]"); if (ag) ag.addEventListener("click", () => { try { localStorage.setItem("mu-disc", "1"); } catch (e) {} if (user && !STATIC_MODE) api("/api/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accepted: true, tickers: activeList() }) }).catch(() => {}); renderAll(); });
    wireSearch();
    document.querySelectorAll("#app [data-list]").forEach((b) => b.addEventListener("click", () => { lists.active = b.getAttribute("data-list"); saveLists(); renderAll(); }));
    const nl = $("#app [data-newlist]"); if (nl) nl.addEventListener("click", newList);
    const ni = $("#list-new input"); if (ni) { ni.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); createList(ni.value); } if (e.key === "Escape") $("#list-new").hidden = true; }); }
    const nc = $("[data-newcancel]"); if (nc) nc.addEventListener("click", () => { $("#list-new").hidden = true; });
    const rl = $("#app [data-renamelist]"); if (rl) rl.addEventListener("click", () => { const n = prompt("Rename this list:", lists.active); if (n) renameList(n); });
    const dl = $("#app [data-deletelist]"); if (dl) dl.addEventListener("click", deleteList);
    document.querySelectorAll("#app [data-ticker-page]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); openTicker(b.getAttribute("data-ticker-page")); }));
    document.querySelectorAll("[data-back-home]").forEach((b) => b.addEventListener("click", () => switchView("home")));
    const sa = $("[data-social-all]"); if (sa) sa.addEventListener("click", () => { socialAll = !socialAll; const el = $(".voices"); if (el) { const tmp = document.createElement("div"); tmp.innerHTML = secVoices(report); el.replaceWith(tmp.firstElementChild); wireStocks(); } });
    const stc = $("[data-st-connect]"); if (stc) stc.addEventListener("click", async () => { const m = $("#st-connect-msg"); m.textContent = "Opening StockTwits…"; try { const res = await api("/api/stocktwits/connect?json_out=1"); if (res.status === 403) { m.textContent = "Sign in with an admin account first."; return; } const j = await res.json(); if (j.url) location.href = j.url; else m.textContent = j.detail || "Could not start the connection."; } catch (e) { m.textContent = "The server is not reachable right now."; } });
    document.querySelectorAll("tr[data-day]").forEach((tr) => tr.addEventListener("click", async () => { const day = tr.getAttribute("data-day"); const row = document.querySelector(`tr[data-day-detail="${CSS.escape(day)}"]`); if (!row) return; row.hidden = !row.hidden; if (row.hidden) return;
      try { const res = await api(`/api/direction/day?day=${encodeURIComponent(day)}`, { cache: "no-store" }); const j = await res.json();
        const t = (ts) => new Date(ts * 1000).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false });
        const morning = (j.morning || []).map((m) => `<li><b>${esc(m.symbol)}</b> morning call: ${esc(pretty(m.read || "n/a"))} at ${fnum(m.price)} → ${isNum(m.outcome_pct) ? fpct(m.outcome_pct, 2) + " by the close" : "open"} ${m.hit === 1 ? '<span class="up">hit</span>' : m.hit === 0 ? '<span class="down">miss</span>' : ""}</li>`).join("");
        const reads = (j.reads || []).map((r) => `<li><samp>${t(r.ts)}</samp> <span class="pill ${DIR[r.expected] ? DIR[r.expected][1] : "flat"}">${esc(r.expected || "n/a")}</span> ${convTag(r.confidence)} <span class="muted">${r.driver ? (DIR_DRIVER[r.driver] || pretty(r.driver)) : ""}${r.facts && r.facts.spy ? ` · SPY ${r.facts.spy.above_vwap ? "above" : "below"} the day's average price` : ""}${r.facts && r.facts.sentiment ? ` · Reddit ${esc(r.facts.sentiment.reddit_spy || "none")}` : ""}</span> → SPY ${isNum(r.move_spy_pct) ? fpct(r.move_spy_pct, 2) + " to the close" : "open"} ${r.hit === 1 ? '<span class="up">hit</span>' : r.hit === 0 ? '<span class="down">miss</span>' : ""}</li>`).join("");
        row.querySelector("td").innerHTML = `<ul class="bf-list">${morning}${reads || '<li class="muted">no intraday reads that day</li>'}</ul>`; } catch (e) { row.querySelector("td").innerHTML = '<div class="muted">Could not load that day.</div>'; } }));
    document.querySelectorAll("tr[data-vday]").forEach((tr) => tr.addEventListener("click", async () => { const day = tr.getAttribute("data-vday"); const row = document.querySelector(`tr[data-vday-detail="${CSS.escape(day)}"]`); if (!row) return; row.hidden = !row.hidden; if (row.hidden) return;
      try { const res = await api(`/api/track-record/day?day=${encodeURIComponent(day)}`, { cache: "no-store" }); const j = await res.json();
        const t = (ts) => new Date(ts * 1000).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false });
        const calls = (j.calls || []).map((c) => { const r = recResult(c); const mv = isNum(c.eval_price) && c.price ? (c.eval_price / c.price - 1) * 100 : null;
          return `<tr><td class="mono">${t(c.ts)}</td><td><b>${esc(c.ticker)}</b></td><td>${esc(c.kind)}</td><td>${esc(pretty(c.verdict))}</td><td class="num">${fnum(c.price)}</td><td class="num">${fnum(c.eval_price)}</td><td class="num ${cls(mv)}">${isNum(mv) ? fpct(mv, 1) : "n/a"}</td><td class="${r === "hit" ? "up" : r === "miss" ? "down" : "muted"}">${r}${r === "open" ? ` · checked after ${c.horizon_days}d` : ""}</td></tr>`; }).join("");
        row.querySelector("td").innerHTML = calls ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>ET</th><th>Name</th><th>Window</th><th>Call</th><th>Price then</th><th>Price after</th><th>Move</th><th>Result</th></tr></thead><tbody>${calls}</tbody></table></div>` : '<div class="muted">No calls that day.</div>'; } catch (e) { row.querySelector("td").innerHTML = '<div class="muted">Could not load that day.</div>'; } }));
    document.querySelectorAll("[data-brief-toggle]").forEach((b) => b.addEventListener("click", () => { const slot = b.getAttribute("data-brief-toggle"); briefOpen = briefOpen === slot ? null : slot; const el = $(".briefs"); if (el) { const tmp = document.createElement("div"); tmp.innerHTML = secBrief(report); el.replaceWith(tmp.firstElementChild); wireStocks(); } }));
    document.querySelectorAll("[data-view-link]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); switchView(b.getAttribute("data-view-link")); }));
    wireDesk();
    document.querySelectorAll("[data-check-day]").forEach((b) => b.addEventListener("click", () => { checkData = null; loadCheck(b.getAttribute("data-check-day")); renderAll(); }));
    document.querySelectorAll("[data-add-ticker]").forEach((b) => b.addEventListener("click", () => addTicker(b.getAttribute("data-add-ticker"))));
    document.querySelectorAll("#app [data-remove]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); removeTicker(b.getAttribute("data-remove")); }));
    document.querySelectorAll("[data-analyze]").forEach((b) => b.addEventListener("click", () => { requestAnalysis(b.getAttribute("data-analyze")); renderAll(); }));
    document.querySelectorAll("[data-list]").forEach((b) => b.addEventListener("click", () => { lists.active = b.getAttribute("data-list"); saveLists(); renderAll(); }));
    document.querySelectorAll("#app [data-sub]").forEach((b) => b.addEventListener("click", () => { const [v, k] = b.getAttribute("data-sub").split(":"); subTab[v] = k; renderAll(); }));
    document.querySelectorAll("[data-scan-tf]").forEach((b) => b.addEventListener("click", () => { scanTf = b.getAttribute("data-scan-tf"); renderAll(); }));

    document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => { stockTab = b.getAttribute("data-tab"); rerenderStocks(); }));
    document.querySelectorAll("th.sortable").forEach((h) => h.addEventListener("click", () => { sortKey = h.getAttribute("data-sort"); rerenderStocks(); }));
    document.querySelectorAll("tr.clickable").forEach((tr) => tr.addEventListener("click", () => {
      selectedTicker = tr.getAttribute("data-ticker"); rerenderStocks();
      const d = $("#stock-detail"); if (d) d.scrollIntoView({ behavior: "smooth", block: "start" });
    }));
  }

  function rerenderStocks() {
    const sec = $("#stocks-tbl") && $("#stocks-tbl").closest("section");
    if (!sec) return;
    charts = charts.filter((c) => { const keep = document.body.contains(c.chart.chartElement && c.chart.chartElement()) ; return true; });
    const tmp = document.createElement("div"); tmp.innerHTML = secStocks(report);
    sec.replaceWith(tmp.firstElementChild);
    mountCharts(); wireStocks();
  }

  // ---------------------------------------------------------------- refresh / polling
  const notice = (msg, show = true, actionLabel, action) => {
    const n = $("#notice"); n.textContent = msg; n.hidden = !show;
    if (show && actionLabel) { const b = document.createElement("button"); b.className = "btn"; b.style.marginLeft = "8px"; b.textContent = actionLabel; b.addEventListener("click", action); n.appendChild(b); }
  };
  function applyPending() {
    if (!pendingReport) return;
    const y = window.scrollY;
    const keep = report ? report.stocks.filter((s) => s.adhoc) : [];
    report = pendingReport; pendingReport = null;
    keep.forEach((s) => { if (!stockFor(s.ticker)) report.stocks.push(s); });
    renderAll(); notice("", false); refreshAdhoc();
    window.scrollTo(0, y);
  }

  async function fetchReport() {
    const res = await api("/api/report", { cache: "no-store" });
    if (!res.ok) throw new Error("report " + res.status);
    return res.json();
  }

  // A page that is older than the server's copy reloads itself with a cache-busting URL: at most once every
  // ten minutes per version, so a deploy that is still publishing cannot cause a loop.
  function checkVersion(v) {
    try {
      if (!v || !window.MU_VERSION || v === window.MU_VERSION) return;
      const last = JSON.parse(sessionStorage.getItem("mu-reloaded") || "null");
      if (last && last.v === v && Date.now() - last.at < 600000) return;
      sessionStorage.setItem("mu-reloaded", JSON.stringify({ v, at: Date.now() }));
      const u = new URL(location.href); u.searchParams.set("v", v); location.replace(u.toString());
    } catch (e) {}
  }
  addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !STATIC_MODE) poll(); });
  async function poll() {
    try {
      const st = await (await api("/api/status", { cache: "no-store" })).json();
      mkBuilding = !!st.building; if (isNum(st.next_scheduled_in_s)) mkNextAt = Date.now() + st.next_scheduled_in_s * 1000;
      const btn = $("#refresh-btn");
      if (st.building) { btn.disabled = true; setLabel(btn, "Building…"); }
      else if (st.refresh_available_in_s > 0) { btn.disabled = true; setLabel(btn, `Refresh (${st.refresh_available_in_s}s)`); }
      else { btn.disabled = false; setLabel(btn, "Refresh"); }
      if (st.last_error) notice("Last build failed: " + st.last_error);
      checkVersion(st.app_version);
      if (st.build_id && report && st.build_id !== report.build_id && (!pendingReport || pendingReport.build_id !== st.build_id)) {
        pendingReport = await fetchReport();
      }
      if (pendingReport) {
        const idle = Date.now() - lastInteraction > 45000;
        if (idle || document.hidden || window.scrollY < 80) { applyPending(); }
        else { notice(`New data from ${pendingReport.generated_at.slice(11, 16)} ET is ready. `, true, "Update now", applyPending); }
      }
      if (!report && st.build_id) { report = await fetchReport(); renderAll(); refreshAdhoc(); }
    } catch (e) { /* server may be restarting */ }
  }

  async function onRefresh() {
    if (STATIC_MODE) return;
    const btn = $("#refresh-btn"); btn.disabled = true; setLabel(btn, "Building…");
    try {
      const res = await api("/api/refresh", { method: "POST" });
      const j = await res.json();
      if (res.status === 429) notice(`Refresh is rate-limited; try again in ${j.retry_in_s}s.`);
      else notice("Rebuilding: fresh quotes, news and model judgments. This takes about a minute.");
    } catch (e) { notice("Refresh failed: " + e.message); }
  }

  function initTheme() {                        // one mode only: the navy desk
    document.documentElement.removeAttribute("data-theme");
    try { localStorage.removeItem("mu-theme"); } catch (e) {}
  }

  async function init() {
    initTheme();
    addEventListener("keydown", (e) => { if (e.target && /input|textarea/i.test(e.target.tagName)) return; const gt = $("#gate"); if (gt && !gt.hidden) return; if (e.key === "/") { e.preventDefault(); const i = $("#search"); if (i) i.focus(); return; } const v = VIEWS.find((x) => x[2] === e.key); if (v) switchView(v[0]); });
    wireSearch(); initSide(); scheduleHourly(); setInterval(hourlyTick, 1000); hourlyTick();
    setInterval(liveTick, 1000); setInterval(idleCheck, 60000);
    lastMarketState = marketStateNow(); setInterval(marketWatch, 5000); setInterval(liveCountdown, 1000);
    if (lastMarketState === "open") { const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false, hour: "2-digit", minute: "2-digit" }).formatToParts(new Date()); const m = parseInt((p.find((x) => x.type === "hour") || {}).value, 10) * 60 + parseInt((p.find((x) => x.type === "minute") || {}).value, 10); if (m - 570 < 3) setTimeout(() => flash("MARKET OPEN", "9:30 ET · regular session under way"), 800); }
    const lb = $("#logout-btn"); if (lb) lb.addEventListener("click", signOut);
    const acb = $("#account-btn"); if (acb) acb.addEventListener("click", openAccount);
    const ab = $("#alerts-btn"); if (ab) ab.addEventListener("click", openAlerts);
    if (/[?&]signin=1/.test(location.search)) { gateOpen = true; }
    if (/signed_in=1/.test(location.search)) { try { history.replaceState(null, "", location.pathname + location.hash); } catch (e) {} }
    try { if (/brief=1/.test(location.hash)) sessionStorage.setItem("mu-open-brief", "1"); } catch (e) {}
    addEventListener("hashchange", () => { const v = (location.hash.match(/view=([a-z]+)/) || [])[1]; const t = (location.hash.match(/[&#]t=([A-Za-z0-9.\-^=]+)/) || [])[1];
      if (v === "ticker" && t) { if (currentView !== "ticker" || tickerSel !== t.toUpperCase()) { tickerSel = t.toUpperCase(); currentView = "ticker"; if (report) renderAll(); } return; }
      const u = (location.hash.match(/[&#]u=([A-Za-z0-9_.\-]+)/) || [])[1]; if (v === "xray" && u && u !== xrUser) { xrUser = u; if (currentView === "xray" && report) renderAll(); }
      if (v && v !== currentView && VIEWS.some((x) => x[0] === v)) { currentView = v; if (report) renderAll(); } });
    $("#refresh-btn").addEventListener("click", onRefresh);
    if (EMBEDDED && API) {
      try { report = JSON.parse(EMBEDDED.textContent); } catch (e) { report = null; }   // seed the first paint from the export; the API takes over below
    }
    if (STATIC_MODE) {
      report = JSON.parse(EMBEDDED.textContent);
      const rb = $("#refresh-btn"); rb.hidden = false; setLabel(rb, "Refresh");
      rb.onclick = async () => { rb.disabled = true; setLabel(rb, "Checking…"); try { const res = await fetch("./report.json", { cache: "no-store" }); if (res.ok) { const fresh = await res.json(); if (fresh.build_id !== report.build_id) { pendingReport = fresh; applyPending(); notice(`Updated to the ${fresh.generated_at.slice(11, 16)} ET build.`); } else notice("You already have the latest build. Forced rebuilds run from the project's Actions page.", true); } } catch (e) { notice("Static snapshot: nothing newer is reachable from here.", true); } rb.disabled = false; setLabel(rb, "Refresh"); };
      await loadUser(); renderAll(); renderGate(); disclaimerBanner();
      // Hosted statically (e.g. GitHub Pages): a scheduled job republishes report.json; pick it up without a reload.
      setInterval(async () => {
        try {
          const res = await fetch("./report.json", { cache: "no-store" });
          if (!res.ok) return;
          const fresh = await res.json();
          if (fresh.build_id && fresh.build_id !== report.build_id && (!pendingReport || pendingReport.build_id !== fresh.build_id)) pendingReport = fresh;
          if (pendingReport) {
            const idle = Date.now() - lastInteraction > 45000;
            if (idle || document.hidden || window.scrollY < 80) applyPending();
            else notice(`New data from ${pendingReport.generated_at.slice(11, 16)} ET is ready. `, true, "Update now", applyPending);
          }
        } catch (e) { /* offline or file:// */ }
      }, 120000);
      return;
    }
    await loadUser(); await idleCheck();
    try { report = await fetchReport(); (report.headlines || []).forEach((h) => newsSeen.add(h.id)); renderAll(); refreshAdhoc(); }
    catch (e) { console.error("render failed", e); $("#app").innerHTML = `<div class="loading">${report ? "Render error: " + esc(e && e.message) : "First build in progress… this page will fill in automatically."}</div>`; }
    renderGate(); disclaimerBanner();
    setInterval(poll, 15000);
    poll();
    setInterval(pollNews, 60000);
    setTimeout(pollNews, 1500);
    setInterval(pollSocial, 300000);
    setTimeout(pollSocial, 4000);
    setInterval(pollBrief, 300000);
    setTimeout(pollBrief, 2000);
    setInterval(pollDirection, 60000);
    setInterval(() => { if (currentView === "check") loadCheck(); }, 60000);
    setInterval(() => { if (currentView === "desk") loadDesk(); }, 300000);
    setInterval(dzTick, 20000);
    setTimeout(pollDirection, 3000);
    setInterval(pollCrowd, 300000);
    setInterval(pollOdds, 600000);
    setInterval(pollPros, 600000);
    setTimeout(pollPros, 5000);
    setTimeout(pollOdds, 4500);
    setTimeout(pollGamma, 3000); setInterval(pollGamma, 60000);
    setTimeout(pollCrowd, 3500);
    setInterval(pollLiveScan, 60000);
    setTimeout(pollLiveScan, 2500);
    setInterval(pollAdmin, 30000);
    setTimeout(pollAdmin, 3000);
  }

  document.addEventListener("DOMContentLoaded", init);
})();

// ---- seasonal looks -------------------------------------------------------------------------------------------
// A light tint at the top of the screen and a few drifting flakes, petals, motes or leaves. Off by default; the
// choice is kept in this browser. Prices keep their own green and red, and nothing here covers or blocks the page.
(function () {
  const KEY = "ov-season", NAMES = [["off", "Standard"], ["auto", "Follow the season"], ["winter", "Winter snow"], ["spring", "Spring blossom"], ["summer", "Summer sun"], ["autumn", "Autumn leaves"]];
  const IC = { off: '<circle cx="12" cy="12" r="8"/><path d="M6.5 17.5l11-11"/>', auto: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>', winter: '<path d="M12 2v20M4 6l16 12M20 6L4 18"/>', spring: '<circle cx="12" cy="12" r="2.2"/><path d="M12 9.8c-2-4-2-6 0-7 2 1 2 3 0 7zM14.2 12c4-2 6-2 7 0-1 2-3 2-7 0zM12 14.2c2 4 2 6 0 7-2-1-2-3 0-7zM9.8 12c-4 2-6 2-7 0 1-2 3-2 7 0z"/>', summer: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>', autumn: '<path d="M5 19c0-8 5-14 15-15-1 10-7 15-15 15z"/><path d="M5 19L14 10"/>' };
  const svg = (k) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + IC[k] + "</svg>";
  const byDate = () => { const m = new Date().getMonth(); return m === 11 || m < 2 ? "winter" : m < 5 ? "spring" : m < 8 ? "summer" : "autumn"; };   // northern-hemisphere seasons
  let choice = "off"; try { choice = localStorage.getItem(KEY) || "off"; } catch (e) {}
  if (!NAMES.some((n) => n[0] === choice)) choice = "off";
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  let cv = null, ctx = null, parts = [], raf = 0, last = 0, season = "";
  const KIND = { winter: { n: 46, col: ["255,255,255", "214,236,255"], size: [1.2, 3.2], vy: [18, 46], sway: 14 }, spring: { n: 26, col: ["255,170,205", "255,214,230"], size: [3, 5.5], vy: [16, 34], sway: 26 },
    summer: { n: 22, col: ["255,214,120", "255,236,170"], size: [1, 2.4], vy: [-10, -3], sway: 10 }, autumn: { n: 24, col: ["255,138,61", "226,92,52", "247,200,90"], size: [4, 7], vy: [22, 48], sway: 34 } };
  const rnd = (a, b) => a + Math.random() * (b - a);
  function seed(k, anyY) { const K = KIND[k]; return { x: Math.random() * innerWidth, y: anyY ? Math.random() * innerHeight : (K.vy[0] < 0 ? innerHeight + 10 : -10), r: rnd(K.size[0], K.size[1]), vy: rnd(K.vy[0], K.vy[1]), ph: Math.random() * 6.28, sp: rnd(.4, 1.1), rot: Math.random() * 6.28, vr: rnd(-1.2, 1.2), c: K.col[Math.floor(Math.random() * K.col.length)], a: rnd(.35, .8) }; }
  function size() { if (!cv) return; const d = Math.min(devicePixelRatio || 1, 2); cv.width = innerWidth * d; cv.height = innerHeight * d; ctx.setTransform(d, 0, 0, d, 0, 0); }
  function frame(t) { raf = requestAnimationFrame(frame); const dt = Math.min(.05, (t - last) / 1000 || 0); last = t; const K = KIND[season]; if (!K) return; ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (let i = 0; i < parts.length; i++) { const p = parts[i]; p.y += p.vy * dt; p.ph += p.sp * dt; p.x += Math.sin(p.ph) * K.sway * dt; p.rot += p.vr * dt;
      if (p.y > innerHeight + 12 || p.y < -14 || p.x < -20 || p.x > innerWidth + 20) { parts[i] = seed(season, false); continue; }
      const fade = season === "summer" ? .5 + .5 * Math.sin(p.ph * 2) : 1; ctx.fillStyle = "rgba(" + p.c + "," + (p.a * fade).toFixed(3) + ")";
      if (season === "winter" || season === "summer") { ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.2832); ctx.fill(); }
      else { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r * (season === "autumn" ? .5 : .62), 0, 0, 6.2832); ctx.fill(); ctx.restore(); } } }
  function stop() { cancelAnimationFrame(raf); raf = 0; if (cv) { cv.remove(); cv = null; ctx = null; } parts = []; }
  function apply() { const s = choice === "auto" ? byDate() : choice === "off" ? "" : choice; season = s;
    if (s) document.documentElement.setAttribute("data-season", s); else document.documentElement.removeAttribute("data-season");
    stop(); if (!s || still()) return;
    cv = document.createElement("canvas"); cv.id = "season-fx"; cv.setAttribute("aria-hidden", "true"); document.body.appendChild(cv); ctx = cv.getContext("2d"); size();
    const n = Math.round(KIND[s].n * Math.min(1, innerWidth / 1100 + .35)); parts = Array.from({ length: n }, () => seed(s, true)); last = performance.now(); raf = requestAnimationFrame(frame); }
  addEventListener("resize", size);
  document.addEventListener("visibilitychange", () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else if (cv && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); } });
  function menu(btn) { let p = document.getElementById("season-pop"); if (p && !p.hidden) { p.hidden = true; btn.setAttribute("aria-expanded", "false"); return; }
    if (!p) { p = document.createElement("div"); p.id = "season-pop"; p.className = "season-pop"; p.setAttribute("role", "menu"); p.setAttribute("aria-label", "Seasonal look"); document.body.appendChild(p);
      p.addEventListener("click", (e) => { const b = e.target.closest("[data-season-pick]"); if (!b) return; choice = b.getAttribute("data-season-pick"); try { localStorage.setItem(KEY, choice); } catch (x) {} apply(); p.hidden = true; btn.setAttribute("aria-expanded", "false"); btn.focus(); });
      document.addEventListener("click", (e) => { if (!p.hidden && !e.target.closest("#season-pop") && !e.target.closest("#season-btn")) { p.hidden = true; btn.setAttribute("aria-expanded", "false"); } });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !p.hidden) { p.hidden = true; btn.setAttribute("aria-expanded", "false"); btn.focus(); } }); }
    p.innerHTML = "<b>Seasonal look</b>" + NAMES.map(([k, l]) => '<button type="button" role="menuitemradio" aria-checked="' + (k === choice) + '" data-season-pick="' + k + '">' + svg(k) + "<span>" + l + "</span></button>").join("");
    const r = btn.getBoundingClientRect(); p.style.top = Math.round(r.bottom + 8) + "px"; p.style.left = Math.max(8, Math.min(innerWidth - 228, Math.round(r.right - 220))) + "px"; p.hidden = false; btn.setAttribute("aria-expanded", "true"); const cur = p.querySelector('[aria-checked="true"]') || p.querySelector("button"); cur.focus(); }
  document.addEventListener("DOMContentLoaded", () => { apply(); const btn = document.getElementById("season-btn"); if (btn) btn.addEventListener("click", (e) => { e.stopPropagation(); menu(btn); }); });
})();
