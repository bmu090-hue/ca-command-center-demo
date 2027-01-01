/* Compliance Command Center - front end. Talks to the real Flask API. */
const $ = (s, r = document) => r.querySelector(s);
const el = (t, cls) => { const n = document.createElement(t); if (cls) n.className = cls; return n; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function money(n) {
  n = Math.round(n || 0);
  const neg = n < 0;
  const str = String(Math.abs(n));
  const last3 = str.slice(-3);
  const rest = str.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return (neg ? "-" : "") + "₹" + (rest ? rest + "," : "") + last3;
}
const shortDate = (d) => d ? d.split("-").reverse().join("-") : "—";

async function api(path, opts = {}) {
  // Static (GitHub Pages) build: the same UI runs against an in-browser API.
  if (window.localApi) return window.localApi(path, opts);
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
  if (!res.ok) throw new Error((await res.text()) || res.status);
  return res.json();
}
// Each render gets its OWN container: a slow screen that resolves late can never
// overwrite the screen the user has since navigated to (this was a real bug:
// dashboard's pending promises clobbered whatever you clicked next).
const VIEW = () => {
  const host = $("#view");
  host.innerHTML = "";                 // exactly one screen can ever be on the page
  const el = document.createElement("div");
  host.appendChild(el);
  return el;                            // a late async render writes into a detached div
};
window.CAP = { imports: false, auth: false, dpdp: false, watcher: false, static: true };
window.ME = null;
const go = (r) => { location.hash = "#" + r; };

/* ------------------------------------------------------------------ router */
/* Assign a handler only if the element exists. Without this, a route that
   re-renders mid-flight (or a modal that replaces its own buttons) throws
   "Cannot set properties of null (setting 'onclick')" and silently kills the rest
   of the screen's wiring - which looks exactly like a dead button to the user. */
function setHandler(sel, prop, fn) {
  const el = typeof sel === "string" ? $(sel) : sel;
  if (!el) { console.warn("[ui] no element for handler:", sel, prop); return null; }
  el[prop] = fn;
  return el;
}

const routes = {};
function route() {
  // tolerate BOTH "#clients" and "#/clients" (deep links written as #/x used to fall
  // back to the dashboard, which made every shared link open the wrong screen)
  const rawHash = (location.hash || "#dashboard").replace(/^#\/?/, "");
  const [pathOnly, queryOnly] = rawHash.split("?");
  const r = pathOnly.split("/")[0] || "dashboard";
  const isClientOnly = r === "portal" && new URLSearchParams(queryOnly || "").get("client") === "1";
  document.body.classList.toggle("client-portal-only", isClientOnly);
  wireNav();
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.route === r));
  window.scrollTo(0, 0);
  (routes[r] || routes.dashboard)();
}
window.addEventListener("hashchange", route);

// Modals must always be escapable: Esc key + clicking the dark overlay.
// (Every screen used to have its own close button id - if one was missing the
// user was stuck with an overlay on top of the whole app, especially on mobile.)
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { const m = document.getElementById("modal"); if (m) m.classList.remove("on"); }
});
document.addEventListener("click", (e) => {
  const m = document.getElementById("modal");
  if (m && e.target === m) m.classList.remove("on");
});

// nav strip: every item must be clickable (this was missing - only the hash worked)
function wireNav() {
  document.querySelectorAll(".nav-item").forEach((n) => {
    if (n._wired) return;
    n._wired = true;
    n.setAttribute("role", "button");
    n.setAttribute("tabindex", "0");
    const go2 = () => { if (location.hash !== "#" + n.dataset.route) location.hash = "#" + n.dataset.route; else route(); };
    n.addEventListener("click", go2);
    n.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go2(); } });
  });
}

// Sidebar: four daily screens stay visible, the rest sit behind "More" so the menu
// does not read as ten equal choices on the first screen. The open state is remembered.
(function groupNav() {
  const btn = document.getElementById("navMore"), extra = document.getElementById("navExtra");
  if (!btn || !extra) return;
  const apply = (open) => {
    extra.hidden = !open;
    btn.textContent = open ? "Less ▴" : "More ▾";
    localStorage.setItem("ccc.navmore", open ? "1" : "0");
  };
  apply(localStorage.getItem("ccc.navmore") === "1");
  const toggle = () => apply(extra.hidden);
  btn.onclick = toggle;
  btn.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
  // a deep link into a hidden screen must not leave the user staring at a closed menu
  const cur = (location.hash || "").replace(/^#\/?/, "").split(/[?/]/)[0] || "dashboard";
  if ([...extra.querySelectorAll(".nav-item")].some((n) => n.dataset.route === cur)) apply(true);
  window.addEventListener("hashchange", () => {
    const r = (location.hash || "").replace(/^#\/?/, "").split(/[?/]/)[0] || "dashboard";
    if ([...extra.querySelectorAll(".nav-item")].some((n) => n.dataset.route === r)) apply(true);
  });
})();

/* --------------------------------------------------------------- dashboard */
/* --------------------------------------------------------------- dashboard */
/* Two view modes, because a first-time user told us the screen "looks hard".
   SIMPLE (default): three numbers, one short list, one button.
   DETAILED: everything that used to be on this page, unchanged.
   The choice is remembered per browser. */
let SIMPLE = (localStorage.getItem("ccc.mode") || "simple") === "simple";
function setMode(simple) {
  SIMPLE = simple;                                   // must update the live variable,
  localStorage.setItem("ccc.mode", simple ? "simple" : "detailed");  // not just storage,
  route();                                           // or the toggle does nothing until reload
}

routes.dashboard = async () => {
  const v = VIEW(); v.innerHTML = '<div class="loader">Loading…</div>';
  const [s, f] = await Promise.all([api("/api/summary"), api("/api/forecast")]);
  const cd = Object.entries(s.waiver_countdown || {});
  const max = Math.max(...f.curves.map((c) => c.exposure), 1);
  const risks = (s.top_risks || []).slice(0, SIMPLE ? 6 : 8);
  v.innerHTML = `
    <div class="head">
      <div>
        <h1>${SIMPLE ? "Today at a glance" : "Practice dashboard"}</h1>
        <p>${SIMPLE
          ? `As on ${shortDate(s.as_of)}: how much money is at risk, and which filings to close first.`
          : `Live penalty exposure, computed from statutory triggers — as on ${shortDate(s.as_of)}`}</p>
      </div>
      <div class="chips">
        <button class="sm" id="modeBtn" title="Switch between the short view and the full view">${SIMPLE ? "Detailed view" : "Simple view"}</button>
        <button class="primary" id="refresh">Recalculate now</button>
        ${window.localApi ? '<button class="sm" id="resetBtn" title="Demo data reset">↺ Reset</button>' : ""}
      </div>
    </div>
    ${window.USING_DEFAULT_PW ? `<div class="warnbox" style="margin-bottom:14px;border-color:#ff5c72;background:rgba(255,92,114,.12);color:#ffb3be">
      <b>Security warning:</b> The default demo password is still active — open <a href="#account" style="color:#fff;text-decoration:underline">Account → Change password</a> and change it now.
    </div>` : ""}
    ${cd.length ? `<div class="warnbox" style="margin-bottom:14px">
      <b>${SIMPLE ? "Free window closing:" : "Zero-fee window closing:"}</b>
      ${cd.map(([ref, days]) => SIMPLE
        ? `<b>${days} day${days === 1 ? "" : "s"}</b> left to file without any extra fee`
        : `${esc(ref)} — <b>${days} day${days === 1 ? "" : "s"}</b> left to file at no extra fee`).join("<br>")}
      <div class="small" style="margin-top:4px">${SIMPLE
        ? "File inside the window and you pay nothing extra. Miss it and ₹100 per day applies, counted back to the original due date."
        : "Filing inside this window costs ₹0; miss it and it is ₹100 per day, back-dated to the original due date."}</div>
    </div>` : ""}
    <div class="grid ${SIMPLE ? "g3" : "g4"}" style="margin-bottom:14px">
      <div class="card kpi risk">
        <h3>Money at risk now</h3>
        <div class="val">${money(s.exposure)}</div>
        <div class="sub">${s.red} filing${s.red === 1 ? "" : "s"} overdue — penalty already due, not yet paid</div>
      </div>
      <div class="card kpi warn">
        <h3>In 30 days, if nothing is filed</h3>
        <div class="val">${money(s.exposure_if_ignored_30d)}</div>
        <div class="sub">+${money(s.exposure_growth_30d)} more in one month of silence</div>
      </div>
      <div class="card kpi ok">
        <h3>Open filings</h3>
        <div class="val">${s.open_obligations}</div>
        <div class="sub">${s.clients} clients · ${s.documents_pending} documents pending</div>
      </div>
      ${SIMPLE ? "" : `<div class="card kpi">
        <h3>Documents · notices</h3>
        <div class="val">${s.documents_overdue} · ${s.notices_open}</div>
        <div class="sub">${s.documents_pending} documents pending · ${s.notices_reply_overdue} replies overdue</div>
      </div>`}
    </div>
    ${SIMPLE ? `
    <div class="card">
      <h3>Do these first</h3>
      <p class="hint">Overdue filings, biggest penalty at the top. One click records a filing.</p>
      <table class="mcards"><thead><tr><th>Client · filing</th><th>Due</th><th class="num">Penalty</th><th></th></tr></thead>
      <tbody>${risks.map((r) => `
        <tr>
          <td><b>${esc(r.client_name)}</b><div class="mono">${esc(r.form)} · ${esc(r.period || r.fy)}</div></td>
          <td>${shortDate(r.due_date)}<div class="mono">${r.days_late} day${r.days_late === 1 ? "" : "s"} late</div></td>
          <td class="num"><b>${money(r.penalty)}</b></td>
          <td class="num actions"><button class="sm" onclick="fileOb(${r.id})">Mark filed</button></td>
        </tr>`).join("") || '<tr><td colspan="4" class="loader">Nothing overdue. Good day.</td></tr>'}
      </tbody></table>
      <div class="hint" style="margin:12px 0 0">Filed in the last ${s.filed_on_time + s.filed_late} filings: ${s.filed_on_time} on time, ${s.filed_late} late, ${s.waived_in_window} inside a zero-fee window.</div>
    </div>` : `
    <div class="grid g2">
      <div class="card">
        <h3>Exposure curve — next 60 days</h3>
        <div class="spark">${f.curves.map((c) => {
          const min = Math.min(...f.curves.map((x) => x.exposure));
          const pct = max === min ? 60 : 18 + ((c.exposure - min) / (max - min)) * 82;
          return `<i style="height:${pct}%" title="${shortDate(c.date)} · ${money(c.exposure)}"></i>`;
        }).join("")}</div>
        <div class="small" style="margin-top:8px">Today ${money(f.curves[0].exposure)} → ${money(f.curves[f.curves.length - 1].exposure)} in 60 days if nothing gets filed.</div>
      </div>
      <div class="card">
        <h3>Where the money is leaking</h3>
        ${s.by_form.filter((x) => x.exposure > 0).slice(0, 6).map((x) => `
          <div style="margin-bottom:9px">
            <div class="list-row" style="border:0;padding:0 0 4px">
              <span>${esc(x.form)} <span class="tag t-dim">${x.count}</span></span>
              <b>${money(x.exposure)}</b>
            </div>
            <div class="bar red"><i style="width:${(x.exposure / Math.max(...s.by_form.map(y => y.exposure), 1)) * 100}%"></i></div>
          </div>`).join("") || '<div class="small">No exposure. Everything is clear.</div>'}
      </div>
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card">
        <h3>Top 8 risks — where to act first</h3>
        <table class="mcards"><thead><tr><th>Client</th><th>Form</th><th class="num">Days</th><th class="num">Penalty</th><th></th></tr></thead>
        <tbody>${risks.map((r) => `
          <tr>
            <td>${esc(r.client_name)}<div class="mono">${esc(r.period || r.fy)} · due ${shortDate(r.due_date)}</div></td>
            <td data-label="Form"><span class="tag t-red">${esc(r.form)}</span></td>
            <td class="num" data-label="Days late">${r.days_late}</td>
            <td class="num" data-label="Penalty"><b>${money(r.penalty)}</b></td>
            <td class="num actions"><button class="sm" onclick="fileOb(${r.id})">Mark filed</button></td>
          </tr>`).join("")}
        </tbody></table>
      </div>
      <div class="card">
        <h3>Activity</h3>
        <div class="feed">${(s.activity || []).map((a) => `
          <div class="it"><span class="k"></span><div><b>${esc(a.kind)}</b> · ${esc(a.message)}<div class="mono">${(a.ts || "").replace("T", " ")}</div></div></div>`).join("") || '<div class="small">No activity yet.</div>'}
        </div>
      </div>
    </div>`}`;
  setHandler("#modeBtn", "onclick", () => setMode(!SIMPLE));
  setHandler("#refresh", "onclick", () => { toast("Recalculated."); route(); });
  const rb = $("#resetBtn");
  if (rb) rb.onclick = () => {
    if (confirm("Reset the demo data to its original state? Your changes will be removed.")) {
      window.localApi.resetLocal(); location.reload();
    }
  };
};

window.fileOb = (id) => {
  const m = $("#modal"), s = $("#sheet");
  const todayStr = new Date().toISOString().slice(0, 10);
  s.innerHTML = `
    <h2>Mark filing as filed</h2>
    <div class="hint">Record the filing date and the optional SRN / ARN / acknowledgement number (evidence vault).</div>
    <div class="form-grid">
      <div><label>Filed on</label><input id="fo_date" type="date" value="${todayStr}"></div>
      <div><label>SRN / ARN / Ack No. (optional)</label><input id="fo_srn" placeholder="AA123456789"></div>
    </div>
    <div style="display:flex;gap:9px;margin-top:16px">
      <button class="primary" id="fo_save">Confirm filed</button>
      <button class="ghost" id="fo_cancel">Cancel</button>
    </div>`;
  m.classList.add("on");
  setHandler("#fo_cancel", "onclick", () => m.classList.remove("on"));
  setHandler("#fo_save", "onclick", async () => {
    const body = { filed_on: $("#fo_date").value || todayStr, srn: $("#fo_srn").value.trim() };
    const r = await api(`/api/obligations/${id}/file`, { method: "POST", body: JSON.stringify(body) });
    m.classList.remove("on");
    toast(r.penalty_crystallised ? `Filed. ${money(r.penalty_crystallised)} penalty crystallised.` : "Filed — on time, zero penalty.");
    route();
  });
};

/* -------------------------------------------------------------- compliance */
// fy starts empty -> filled from /api/summary (rules.FYS); never hardcode a year here,
// that is exactly how the app ended up showing nothing for FY 2026-27.
let obFilter = { status: "pending", fy: "", client_id: "" };
/* A firm with 12 clients already has 129 pending rows. Rendering the whole list
   makes the screen read as a wall; show a short page and let the user ask for more. */
let obLimit = 0;                       // 0 = use the default for the current mode
const obPage = () => obLimit || (SIMPLE ? 25 : 100000);
routes.compliance = async () => {
  const v = VIEW(); v.innerHTML = '<div class="loader">Loading filings…</div>';
  const [clients, summary] = await Promise.all([api("/api/clients"), api("/api/summary")]);
  const FYS = summary.fys && summary.fys.length ? summary.fys : [""];
  if (!obFilter.fy) obFilter.fy = FYS[0];
  const qs = new URLSearchParams(Object.entries(obFilter).filter(([, val]) => val)).toString();
  const rows = await api("/api/obligations?" + qs);
  const total = rows.reduce((a, r) => a + r.penalty, 0);
  // Overdue first, then nearest due date: the first page must be the work to do,
  // never a wall of future dates (that is what made this screen look hard).
  const ordered = [...rows].sort((a, b) => String(a.due_date || "").localeCompare(String(b.due_date || "")));
  const lim = obPage();
  const shown = ordered.slice(0, lim);
  v.innerHTML = `
    <div class="head">
      <div><h1>Filings</h1>
      <p>${SIMPLE
        ? "One row per filing. Red means overdue and penalty is already running."
        : "Due dates are computed from triggers — change the AGM date and AOC‑4 / MGT‑7 / ADT‑1 move by themselves."}</p></div>
      <div class="chips">
        <span class="pill">${rows.length} filing${rows.length === 1 ? "" : "s"} · ${total
          ? `<b>${money(total)}</b> penalty running`
          : `no penalty running${rows.length > shown.length ? "" : " in this view"}`}</span>
        ${SIMPLE ? "" : '<button class="primary" id="bulkFile" disabled>File selected</button>'}
      </div>
    </div>
    <div class="toolbar">
      <div class="chips">
        ${["pending", "filed", "na", ""].map((st) => `<span class="chip ${obFilter.status === st ? "on" : ""}" data-st="${st}">${st || "all"}</span>`).join("")}
      </div>
      <div class="grow"></div>
      <select id="fCl" style="max-width:230px"><option value="">All clients</option>
        ${clients.map((c) => `<option value="${c.id}" ${String(obFilter.client_id) === String(c.id) ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
      </select>
      <button class="sm" id="modeBtn">${SIMPLE ? "Detailed view" : "Simple view"}</button>
      <select id="fFy" style="max-width:130px">
        ${FYS.map((fy) => `<option value="${fy}" ${obFilter.fy === fy ? "selected" : ""}>FY ${fy}${fy === FYS[0] ? " (current)" : ""}</option>`).join("")}
        <option value="" ${!obFilter.fy ? "selected" : ""}>All years</option>
      </select>
    </div>
    <div class="card" style="padding:0;overflow:hidden">
      <table class="stack"><thead><tr>
        ${SIMPLE ? "" : "<th></th>"}<th>Client · filing</th><th>Due</th><th>Status</th>
        <th class="num">Penalty</th>${SIMPLE ? "" : '<th class="num">Days late</th><th class="num">+30d</th><th>Why this date</th><th>Rule applied</th>'}
        <th></th>
      </tr></thead><tbody>
      ${shown.map((r) => `
        <tr>
          ${SIMPLE ? "" : `<td style="width:26px">${r.status === "pending" ? `<input type="checkbox" class="bulk" value="${r.id}">` : ""}</td>`}
          <td><b>${esc(r.client_name)}</b><div class="mono">${esc(r.form)} · ${esc(r.period || r.fy)}</div></td>
          <td>${shortDate(r.due_date)}${r.waiver_until ? `<div class="mono">waiver till ${shortDate(r.waiver_until)}</div>` : ""}</td>
          <td><span class="tag ${r.status === "filed" ? "t-green" : r.rag === "red" ? "t-red" : r.rag === "amber" ? "t-amber" : "t-blue"}">
            ${r.status === "filed" ? "filed " + shortDate(r.filed_on) : r.status === "na" ? "n/a" : r.days_left < 0 ? "overdue" : r.days_left + "d left"}</span>
            ${r.srn ? `<div class="mono">SRN ${esc(r.srn)}</div>` : ""}</td>
          <td class="num"><b style="color:${r.penalty ? "#ff8b9b" : "inherit"}">${r.penalty ? money(r.penalty) : "—"}</b></td>
          ${SIMPLE ? "" : `<td class="num">${r.days_late || "—"}</td>
          <td class="num" style="color:#8b98bd">${r.cost_in_30d && r.status === "pending" ? money(r.cost_in_30d) : "—"}</td>
          <td class="mono" style="max-width:250px">${esc(r.trigger_ref)}</td>
          <td class="small" style="max-width:230px">${esc(r.basis)}</td>`}
          <td class="num">${r.status === "pending" ? `<button class="sm" onclick="fileOb(${r.id})">File</button>` : ""}</td>
        </tr>`).join("") || '<tr><td colspan="${SIMPLE ? 5 : 10}" class="loader">No filings match this filter.</td></tr>'}
      </tbody></table>
      ${rows.length > shown.length ? `<div class="toolbar" style="margin:0;padding:12px 14px">
        <span class="hint" style="margin:0">Showing ${shown.length} of ${rows.length} filings.</span>
        <div class="grow"></div>
        <button class="sm" id="moreRows">Show 25 more</button>
        <button class="sm" id="allRows">Show all ${rows.length}</button>
      </div>` : ""}
    </div>`;
  if ($("#moreRows")) setHandler("#moreRows", "onclick", () => { obLimit = shown.length + 25; route(); });
  if ($("#allRows")) setHandler("#allRows", "onclick", () => { obLimit = 100000; route(); });
  v.querySelectorAll(".chip[data-st]").forEach((c) => c.onclick = () => { obFilter.status = c.dataset.st; obLimit = 0; route(); });
  const bulkBtn = $("#bulkFile");
  if (bulkBtn) {
    const sync = () => {
      const n = v.querySelectorAll(".bulk:checked").length;
      bulkBtn.disabled = !n;
      bulkBtn.textContent = n ? `File ${n} selected` : "File selected";
    };
    v.querySelectorAll(".bulk").forEach((cb) => cb.onchange = sync);
    bulkBtn.onclick = async () => {
      const checked = [...v.querySelectorAll(".bulk:checked")];
      const ids = checked.map((c) => Number(c.value));
      if (!ids.length) return;
      const penSum = rows.filter((x) => ids.includes(x.id)).reduce((a, x) => a + (x.penalty || 0), 0);
      if (penSum > 0 && !confirm(`Mark ${ids.length} filing(s) as filed? ${money(penSum)} of penalty will crystallise.`)) return;
      const r = await api("/api/obligations/bulk-file", { method: "POST", body: JSON.stringify({ ids }) });
      toast(`${r.filed} filings marked filed · ${money(r.penalty_crystallised)} penalty crystallised`, {
        label: "Undo",
        duration: 10000,
        onClick: async () => {
          await Promise.all(ids.map((id) => api(`/api/obligations/${id}/status`, { method: "POST", body: JSON.stringify({ status: "pending", filed_on: null }) })));
          toast("Bulk filing undone.");
          route();
        },
      });
      route();
    };
  }
  setHandler("#modeBtn", "onclick", () => setMode(!SIMPLE));
  setHandler("#fCl", "onchange", (e) => { obFilter.client_id = e.target.value; obLimit = 0; route(); });
  setHandler("#fFy", "onchange", (e) => { obFilter.fy = e.target.value; obLimit = 0; route(); });
};

/* ------------------------------------------------------------------ clients */
routes.clients = async () => {
  const v = VIEW(); v.innerHTML = '<div class="loader">Loading clients…</div>';
  const rows = await api("/api/clients");
  v.innerHTML = `
    <div class="head">
      <div><h1>Clients</h1><p>Add a client → the rule engine generates the full set of obligations immediately. Try changing the AGM date.</p></div>
      <button class="primary" id="addC">+ Onboard client</button>
    </div>
    <div class="grid g3">
      ${rows.map((c) => {
        const isCorp = ["pvt_ltd", "opc", "llp"].includes(c.entity_type);
        const hasAgm = c.entity_type === "pvt_ltd";
        return `
        <div class="card">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
            <div><b>${esc(c.name)}</b><div class="mono">${esc(c.entity_type.replace("_", " "))} · ${esc(c.city || "")} · ${esc(c.gst_scheme)}</div></div>
            <span class="tag ${c.exposure ? "t-red" : "t-green"}">${money(c.exposure)}</span>
          </div>
          <div class="list-row"><span class="small">Open filings</span><b>${c.open}</b></div>
          <div class="list-row"><span class="small">Red items</span><b>${c.red}</b></div>
          <div class="list-row"><span class="small">Turnover</span><b>₹${c.turnover_cr} cr</b></div>
          ${hasAgm ? `<div class="list-row"><span class="small">AGM logged</span><b>${c.agm_date ? shortDate(c.agm_date) : "not logged"}</b></div>` : ""}
          <div class="list-row"><span class="small">Retainer</span><b>${money(c.fee_monthly)}/mo</b></div>
          <div style="display:flex;gap:7px;margin-top:11px;flex-wrap:wrap">
            ${hasAgm ? `<button class="sm" data-agm="${c.id}" data-cur="${esc(c.agm_date || "")}" data-name="${esc(c.name)}">Set AGM date</button>` : ""}
            ${isCorp ? `<button class="sm" data-dirs="${c.id}" data-name="${esc(c.name)}">Directors (${c.directors || 0})</button>` : ""}
            <button class="sm" data-dpdp="${c.id}" data-name="${esc(c.name)}">Audit / DPDP</button>
            <button class="sm ghost" data-filings="${c.id}">View filings</button>
          </div>
        </div>`;
      }).join("")}
    </div>`;
  setHandler("#addC", "onclick", () => modalAddClient());
  v.querySelectorAll("[data-agm]").forEach((b) => b.onclick = () => setAgm(Number(b.dataset.agm), b.dataset.cur, b.dataset.name));
  v.querySelectorAll("[data-dirs]").forEach((b) => b.onclick = () => openDirectors(Number(b.dataset.dirs), b.dataset.name));
  v.querySelectorAll("[data-dpdp]").forEach((b) => b.onclick = () => openClientDpdp(Number(b.dataset.dpdp), b.dataset.name));
  v.querySelectorAll("[data-filings]").forEach((b) => b.onclick = () => { obFilter.client_id = b.dataset.filings; obFilter.status = ""; go("compliance"); });
};

window.setAgm = (id, current, name) => {
  const m = $("#modal"), s = $("#sheet");
  s.innerHTML = `
    <h2>AGM date — ${esc(name)}</h2>
    <div class="hint">Changing the AGM date recomputes the AOC-4, MGT-7 and ADT-1 due dates immediately. Leave it blank to fall back to the statutory outer limit (30 September).</div>
    <div><label>AGM date</label><input type="date" id="agm_val" value="${esc(current || "")}"></div>
    <div style="display:flex;gap:9px;margin-top:14px">
      <button class="primary" id="agm_save">Save & recompute</button>
      <button class="sm ghost" id="agm_clear">Clear to 30 Sep</button>
      <button class="ghost" id="agm_cancel">Cancel</button>
    </div>`;
  m.classList.add("on");
  setHandler("#agm_cancel", "onclick", () => m.classList.remove("on"));
  setHandler("#agm_clear", "onclick", async () => {
    await api(`/api/clients/${id}`, { method: "PATCH", body: JSON.stringify({ agm_date: null }) });
    m.classList.remove("on"); toast("AGM cleared — statutory default applied."); route();
  });
  setHandler("#agm_save", "onclick", async () => {
    const val = $("#agm_val").value.trim() || null;
    await api(`/api/clients/${id}`, { method: "PATCH", body: JSON.stringify({ agm_date: val }) });
    m.classList.remove("on"); toast("AGM date saved — dependent due dates recomputed."); route();
  });
};

window.openClientDpdp = async (cid, name) => {
  const m = $("#modal"), s = $("#sheet");
  s.innerHTML = `<h2>Audit & DPDP — ${esc(name)}</h2><div class="loader">Loading history…</div>`;
  m.classList.add("on");
  const [hist, consents] = await Promise.all([
    api(`/api/clients/${cid}/history`).catch(() => []),
    api(`/api/clients/${cid}/consent`).catch(() => []),
  ]);
  s.innerHTML = `
    <h2>Audit & DPDP — ${esc(name)}</h2>
    <div class="hint">Consent notice DPDP-1.0, a full JSON portability export, and an append-only audit trail.</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
      <button class="sm primary" id="dp_consent">Record DPDP-1.0 consent</button>
      <button class="sm" id="dp_export">Export JSON</button>
      ${!window.CAP.static ? `<button class="sm" style="border-color:#5a2634;color:#ff8b9b" id="dp_erase">Erase client data</button>` : ""}
      <button class="sm ghost" id="dp_close">Close</button>
    </div>
    <h3 style="font-size:11.5px;color:var(--dim);text-transform:uppercase;margin:8px 0">Consents (${consents.length})</h3>
    <div class="small" style="margin-bottom:12px">${consents.length ? consents.map((c) => `✓ ${esc(c.notice_version)} (${esc(c.purpose)}) — ${shortDate(c.accepted_at)}`).join("<br>") : "No consent record yet."}</div>
    <h3 style="font-size:11.5px;color:var(--dim);text-transform:uppercase;margin:8px 0">Audit trail (${hist.length})</h3>
    <div class="feed" style="max-height:220px">${hist.map((h) => `<div class="it"><span class="k"></span><div><b>${esc(h.kind)}</b> · ${esc(h.message)}<div class="mono">${esc((h.ts || "").replace("T", " "))}${h.actor ? " · " + esc(h.actor) : ""}</div></div></div>`).join("") || '<div class="small">No mutation log yet.</div>'}</div>`;
  setHandler("#dp_close", "onclick", () => m.classList.remove("on"));
  setHandler("#dp_consent", "onclick", async () => {
    await api(`/api/clients/${cid}/consent`, { method: "POST", body: JSON.stringify({ notice_version: "DPDP-1.0", purpose: "compliance services" }) });
    toast("DPDP-1.0 consent recorded."); openClientDpdp(cid, name);
  });
  setHandler("#dp_export", "onclick", async () => {
    const data = await api(`/api/clients/${cid}/export`);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `dpdp-export-client-${cid}.json`;
    a.click();
    toast("DPDP JSON export downloaded.");
  });
  const eraseBtn = $("#dp_erase");
  if (eraseBtn) eraseBtn.onclick = async () => {
    if (!confirm(`Confirm DPDP erasure for ${name}? All filings, documents, notices and client data will be deleted (the audit log is kept).`)) return;
    try {
      await api(`/api/clients/${cid}/data`, { method: "DELETE" });
      m.classList.remove("on"); toast("Client data erased (DPDP)."); route();
    } catch (e) { toast("Erasure failed: " + e.message); }
  };
};

function modalAddClient() {
  const m = $("#modal"), s = $("#sheet");
  s.innerHTML = `
    <h2>Onboard a client</h2>
    <div class="hint">The engine builds the whole year's obligations from entity type, turnover and the AGM date.</div>
    <div class="form-grid">
      <div class="full"><label>Client name</label><input id="f_name" placeholder="Surat Textiles Pvt Ltd"></div>
      <div><label>Entity type</label><select id="f_type">
        <option value="pvt_ltd">Private Limited</option><option value="opc">OPC</option>
        <option value="llp">LLP</option><option value="partnership">Partnership</option>
        <option value="proprietorship">Proprietorship</option></select></div>
      <div><label>GST scheme</label><select id="f_gst">
        <option value="monthly">Monthly</option><option value="qrmp">QRMP</option>
        <option value="none">Not registered</option></select></div>
      <div><label>Turnover (₹ cr)</label><input id="f_to" type="number" step="0.1" value="2.5"></div>
      <div><label>Prev year turnover (₹ cr)</label><input id="f_pto" type="number" step="0.1" value="2.2"></div>
      <div><label>AGM date (optional)</label><input id="f_agm" placeholder="2026-09-30"></div>
      <div><label>Last DIR-3 KYC FY</label><input id="f_kyc" value="2024-25"></div>
      <div><label>Monthly fee (₹)</label><input id="f_fee" type="number" value="5000"></div>
      <div><label>City</label><input id="f_city" value="Surat"></div>
      <div><label>State (QRMP 22nd/24th)</label><select id="f_state">
        <option value="Gujarat">Gujarat (22nd)</option><option value="Maharashtra">Maharashtra (22nd)</option>
        <option value="West Bengal">West Bengal (24th)</option><option value="Madhya Pradesh">Madhya Pradesh (24th)</option>
        <option value="Chhattisgarh">Chhattisgarh (24th)</option><option value="Odisha">Odisha (24th)</option>
        <option value="Delhi">Delhi (22nd)</option><option value="Karnataka">Karnataka (22nd)</option></select></div>
      <div><label>Audit required?</label><select id="f_aud"><option value="1">Yes</option><option value="0">No</option></select></div>
      <div><label>TDS applicable?</label><select id="f_tds"><option value="1">Yes</option><option value="0">No</option></select></div>
      <div><label>Monthly TDS Challan (7th)?</label><select id="f_tdsc"><option value="0">No</option><option value="1">Yes</option></select></div>
      <div><label>Advance tax tracking?</label><select id="f_adv"><option value="0">No</option><option value="1">Yes</option></select></div>
      <div><label>Nil GST filer?</label><select id="f_nilg"><option value="0">No</option><option value="1">Yes</option></select></div>
      <div><label>Loans outstanding (DPT-3)?</label><select id="f_ln"><option value="0">No</option><option value="1">Yes</option></select></div>
      <div><label>MSME dues > 45 days?</label><select id="f_msme"><option value="0">No</option><option value="1">Yes</option></select></div>
    </div>
    <div style="display:flex;gap:9px;margin-top:16px">
      <button class="primary" id="f_save">Create + generate filings</button>
      <button class="ghost" id="f_cancel">Cancel</button>
    </div>`;
  m.classList.add("on");
  setHandler("#f_cancel", "onclick", () => m.classList.remove("on"));
  setHandler("#f_save", "onclick", async () => {
    const body = {
      name: $("#f_name").value.trim(), entity_type: $("#f_type").value, state: $("#f_state").value,
      gst_scheme: $("#f_gst").value, turnover_cr: +$("#f_to").value,
      prev_turnover_cr: +$("#f_pto").value, agm_date: $("#f_agm").value.trim() || null,
      last_kyc_fy: $("#f_kyc").value.trim(), fee_monthly: +$("#f_fee").value,
      city: $("#f_city").value, audit_required: +$("#f_aud").value,
      tds_applicable: +$("#f_tds").value, tds_amount: 100000,
      tds_monthly_challan: +$("#f_tdsc").value, advance_tax_applicable: +$("#f_adv").value,
      nil_gst: +$("#f_nilg").value,
      has_loans: +$("#f_ln").value, msme_applicable: +$("#f_msme").value,
    };
    if (!body.name) return toast("Name required");
    const r = await api("/api/clients", { method: "POST", body: JSON.stringify(body) });
    m.classList.remove("on");
    toast(`${r.obligations_generated} filings generated by the rule engine.`);
    route();
  });
}

/* ---------------------------------------------------------------- documents */
routes.documents = async () => {
  const v = VIEW(); v.innerHTML = '<div class="loader">Loading…</div>';
  const rows = await api("/api/documents");
  const overdue = rows.filter((r) => r.overdue).length;
  v.innerHTML = `
    <div class="head">
      <div><h1>Document collection</h1><p>Chasing documents from clients — the reminder text is ready; copy it and send it on WhatsApp.</p></div>
      <span class="pill"><b>${overdue}</b> overdue · <b>${rows.length}</b> total requests</span>
    </div>
    <div class="card" style="padding:0">
      <table class="mcards"><thead><tr><th>Client</th><th>Document</th><th>Period</th><th>Due</th><th>Status</th><th></th></tr></thead>
      <tbody>${rows.map((r) => `
        <tr>
          <td><b>${esc(r.client_name)}</b><div class="mono">${esc(r.contact_person || "")}</div></td>
          <td data-label="Document">${esc(r.title)}</td>
          <td class="mono" data-label="Period">${esc(r.period || "")}</td>
          <td data-label="Due">${shortDate(r.due_on)}${r.overdue ? ` <span class="tag t-red">${Math.abs(r.days_left)}d late</span>` : ""}</td>
          <td data-label="Status"><span class="tag ${r.status === "received" ? "t-green" : r.overdue ? "t-red" : "t-amber"}">${esc(r.status)}</span></td>
          <td class="num actions">
            <button class="sm" onclick="copyReminder(${r.id})">Copy reminder</button>
            ${r.storage_key ? `<button class="sm" onclick="openDoc(${r.id})" title="${esc(r.uploaded_filename || "")} · ${(r.size_bytes || 0).toLocaleString()} bytes">File</button>` : ""}
            ${window.localApi ? "" : `<button class="sm" onclick="pickDoc(${r.id})">Upload</button>`}
            ${r.status !== "received" ? `<button class="sm" onclick="recvDoc(${r.id})">Received</button>` : ""}
          </td>
        </tr>`).join("")}
      </tbody></table>
    </div>`;
  window.__docs = rows;
};

window.copyReminder = (id) => {
  const d = (window.__docs || []).find((x) => x.id === id);
  navigator.clipboard?.writeText(d.reminder_text);
  modalText("WhatsApp reminder — copy & send", d.reminder_text);
};
window.pickDoc = (id) => {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".pdf,.jpg,.jpeg,.png,.webp,.csv,.xls,.xlsx,.doc,.docx,.txt,.zip";
  input.onchange = async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    if (file.size > (window.__storage_max_mb || 15) * 1024 * 1024) return toast("File too large.");
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`/api/documents/${id}/upload`, { method: "POST", body: fd });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return toast(body.error || "Upload failed.");
    toast(`Stored: ${body.uploaded_filename} (${(body.size_bytes || 0).toLocaleString()} bytes, sha ${String(body.sha256 || "").slice(0, 8)})`);
    route();
  };
  input.click();
};

window.openDoc = (id) => {
  // server redirects to a presigned bucket URL when it can sign, streams the bytes otherwise
  window.open(`/api/documents/${id}/file`, "_blank", "noopener");
};

window.recvDoc = async (id) => {
  await api(`/api/documents/${id}`, { method: "PATCH", body: JSON.stringify({ status: "received" }) });
  toast("Marked received."); route();
};

/* -------------------------------------------------------------------- recon */
routes.recon = async () => {
  const v = VIEW(); v.innerHTML = '<div class="loader">Loading reconciliation…</div>';
  const r = await api("/api/recon");
  const s = r.summary;
  const box = (title, items, cls, key) => `
    <div class="card">
      <h3>${title} <span class="tag ${cls}">${items.length}</span></h3>
      ${items.slice(0, 8).map((x) => `
        <div class="list-row">
          <span>${esc(x.supplier)}<div class="mono">${esc(x.invoice_no)} · ${esc(x.client)}</div>
          <div class="small">${esc(x.why)}</div></span>
          <b style="white-space:nowrap">${money(x[key] || x.tax || 0)}</b>
        </div>`).join("") || '<div class="small">Nothing here.</div>'}
    </div>`;
  v.innerHTML = `
    <div class="head">
      <div><h1>GSTR-2B / 2A vs books — ${esc(r.period)}</h1><p>Invoice-level matching with the ITC impact. Items waiting on an IMS action are listed separately.</p></div>
    </div>
    <div class="grid g4" style="margin-bottom:14px">
      <div class="card kpi ok"><h3>Matched</h3><div class="val">${s.matched}</div><div class="sub">clean invoices</div></div>
      <div class="card kpi warn"><h3>Mismatches</h3><div class="val">${s.mismatches}</div><div class="sub">needs an action today</div></div>
      <div class="card kpi risk"><h3>ITC at risk</h3><div class="val">${money(s.itc_at_risk)}</div><div class="sub">claimed but not in 2A / value mismatch</div></div>
      <div class="card kpi"><h3>ITC unclaimed</h3><div class="val">${money(s.itc_unclaimed)}</div><div class="sub">in 2A, missing from books</div></div>
    </div>
    <div class="infobox" style="margin-bottom:14px">${esc(r.note)}</div>
    <div class="grid g3">
      ${box("Only in 2A", r.only_2a, "t-blue", "itc_at_risk")}
      ${box("Only in books", r.only_books, "t-red", "itc_at_risk")}
      ${box("Value mismatch", r.value_mismatch, "t-amber", "itc_at_risk")}
    </div>`;
};

/* ------------------------------------------------------------------ notices */
routes.notices = async () => {
  const v = VIEW(); v.innerHTML = '<div class="loader">Loading notices…</div>';
  const rows = await api("/api/notices");
  v.innerHTML = `
    <div class="head">
      <div><h1>Notices & assessments</h1><p>Deadline first, draft second. The draft engine builds the reply provision by provision.</p></div>
      <div class="chips">
        <span class="pill"><b>${rows.filter((x) => x.status !== "replied").length}</b> open · ${money(rows.reduce((a, x) => a + x.risk_amount, 0))} at stake</span>
        <button class="primary" id="addNoticeBtn">+ Log / Intake notice</button>
      </div>
    </div>
    <div class="grid g2">
      ${rows.map((n) => `
        <div class="card">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
            <div><b>${esc(n.client_name)}</b><div class="mono">${esc(n.ref)}</div></div>
            <span class="tag ${n.rag === "red" ? "t-red" : n.rag === "amber" ? "t-amber" : "t-green"}">
              ${n.days_left < 0 ? Math.abs(n.days_left) + "d overdue" : n.days_left + "d left"}</span>
          </div>
          <div class="list-row"><span class="small">Authority</span><span>${esc(n.authority)}</span></div>
          <div class="list-row"><span class="small">Type</span><span class="small">${esc(n.notice_type)}</span></div>
          <div class="list-row"><span class="small">Exposure</span><b>${money(n.risk_amount)}</b></div>
          <div style="display:flex;gap:7px;margin-top:11px">
            <button class="sm primary" onclick="draftNotice(${n.id})">${n.draft ? "View draft" : "Draft reply"}</button>
            <span class="small" style="align-self:center">${esc(n.status)}</span>
          </div>
        </div>`).join("")}
    </div>`;
  setHandler("#addNoticeBtn", "onclick", () => modalNoticeIntake());
};

async function modalNoticeIntake() {
  const clients = await api("/api/clients");
  const m = $("#modal"), s = $("#sheet");
  s.innerHTML = `
    <h2>Log / Intake Notice (T-11)</h2>
    <div class="hint">${window.CAP.static ? "Enter the notice details." : "Paste the notice text or upload the PDF — the engine extracts the authority, section, reference and reply deadline."}</div>
    ${window.CAP.static ? "" : `
      <div style="margin-bottom:12px">
        <label>Paste notice text (auto-extract)</label>
        <textarea id="ni_text" rows="4" placeholder="Notice No. AST/2026-27/00999 dated 20-12-2026 under section 61. Reply within 7 days..."></textarea>
        <div style="display:flex;gap:8px;margin-top:6px;align-items:center">
          <input type="file" id="ni_pdf" accept=".pdf,application/pdf" style="max-width:240px;font-size:11.5px">
          <button class="sm" id="ni_parse">Extract fields</button>
          <span id="ni_conf" class="small"></span>
        </div>
      </div>`}
    <div class="form-grid">
      <div class="full"><label>Client</label><select id="ni_cid">${clients.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></div>
      <div><label>Reference No.</label><input id="ni_ref" placeholder="AST/2026-27/00999"></div>
      <div><label>Reply due date</label><input id="ni_due" type="date"></div>
      <div><label>Authority</label><input id="ni_auth" placeholder="GST - Assistant Commissioner"></div>
      <div><label>Notice type</label><input id="ni_type" placeholder="ASMT-10 scrutiny (s.61)"></div>
      <div><label>Risk amount (₹)</label><input id="ni_risk" type="number" value="50000"></div>
    </div>
    <div style="display:flex;gap:9px;margin-top:16px">
      <button class="primary" id="ni_save">Save notice</button>
      <button class="ghost" id="ni_cancel">Cancel</button>
    </div>`;
  m.classList.add("on");
  setHandler("#ni_cancel", "onclick", () => m.classList.remove("on"));
  const parseBtn = $("#ni_parse");
  if (parseBtn) parseBtn.onclick = async () => {
    const pdf = $("#ni_pdf").files[0];
    let res;
    try {
      if (pdf) {
        const fd = new FormData(); fd.append("file", pdf);
        const r = await fetch("/api/notices/intake", { method: "POST", body: fd });
        res = await r.json();
        if (!r.ok) return toast(res.error || "PDF extract failed");
      } else {
        res = await api("/api/notices/intake", { method: "POST", body: JSON.stringify({ text: $("#ni_text").value }) });
      }
      if (res.ref) $("#ni_ref").value = res.ref;
      if (res.reply_due) $("#ni_due").value = res.reply_due;
      if (res.authority) $("#ni_auth").value = res.authority;
      if (res.notice_type) $("#ni_type").value = res.notice_type;
      $("#ni_conf").textContent = `Confidence ${Math.round((res.confidence || 0) * 100)}%` +
        (res.warnings?.length ? " · " + res.warnings[0] : "");
    } catch (e) { toast("Extract failed: " + e.message); }
  };
  setHandler("#ni_save", "onclick", async () => {
    const body = {
      client_id: Number($("#ni_cid").value), ref: $("#ni_ref").value.trim(),
      reply_due: $("#ni_due").value || null, authority: $("#ni_auth").value.trim(),
      notice_type: $("#ni_type").value.trim(), risk_amount: Number($("#ni_risk").value || 0),
    };
    if (!body.ref) return toast("Reference No. required");
    await api("/api/notices", { method: "POST", body: JSON.stringify(body) });
    m.classList.remove("on"); toast("Notice saved."); route();
  });
}

window.draftNotice = async (id) => {
  const r = await api(`/api/notices/${id}/draft`, { method: "POST", body: "{}" });
  modalText("Draft reply — provision-wise", r.draft);
};

/* ----------------------------------------------------------------- billing */
routes.billing = async () => {
  const v = VIEW(); v.innerHTML = '<div class="loader">Loading…</div>';
  const p = await api("/api/profitability");
  v.innerHTML = `
    <div class="head">
      <div><h1>Realisation per client</h1><p>Fee ÷ actual hours. Low effective rate = silently subsidising that client.</p></div>
      <span class="pill">Blended <b>${money(p.summary.blended_rate)}/hr</b> · ${p.summary.hours} hrs billed</span>
    </div>
    <div class="grid g3" style="margin-bottom:14px">
      <div class="card kpi"><h3>Billed this cycle</h3><div class="val">${money(p.summary.billed)}</div></div>
      <div class="card kpi warn"><h3>Undercharged clients</h3><div class="val">${p.summary.undercharged}</div><div class="sub">effective rate below ₹700/hr</div></div>
      <div class="card kpi"><h3>Hours</h3><div class="val">${p.summary.hours}</div></div>
    </div>
    <div class="card" style="padding:0">
      <table class="mcards"><thead><tr><th>Client</th><th class="num">Fee</th><th class="num">Hours</th><th class="num">₹/hr</th><th>Flag</th><th></th></tr></thead>
      <tbody>${p.rows.sort((a, b) => a.effective_rate - b.effective_rate).map((r) => `
        <tr>
          <td><b>${esc(r.client)}</b><div class="mono">${esc(r.period)} · ${esc(r.status)}</div></td>
          <td class="num" data-label="Fee">${money(r.amount)}</td>
          <td class="num" data-label="Hours">${r.hours}</td>
          <td class="num" data-label="Rate"><b>${money(r.effective_rate)}/hr</b></td>
          <td data-label="Flag"><span class="tag ${r.flag === "undercharged" ? "t-red" : r.flag === "watch" ? "t-amber" : "t-green"}">${r.flag}</span></td>
          <td class="num actions">${r.suggested_raise ? `<button class="sm" onclick="raiseInv(${r.client_id}, ${r.amount + r.suggested_raise}, ${r.hours})">Raise to ${money(r.amount + r.suggested_raise)}</button>` : ""}</td>
        </tr>`).join("")}
      </tbody></table>
    </div>`;
};

window.raiseInv = async (cid, amount, hours) => {
  await api("/api/invoices", { method: "POST", body: JSON.stringify({ client_id: cid, amount, hours_spent: hours || 10, scope_note: "Revised retainer" }) });
  await api(`/api/clients/${cid}`, { method: "PATCH", body: JSON.stringify({ fee_monthly: amount }) }).catch(() => {});
  toast("Revised invoice raised & retainer updated."); route();
};

/* ------------------------------------------------------------------ portal */
routes.portal = async () => {
  const v = VIEW(); v.innerHTML = '<div class="loader">Loading portal…</div>';
  const rawHash = location.hash.replace(/^#\/?/, "");
  const [pathOnly, queryOnly] = rawHash.split("?");
  const isClientOnly = new URLSearchParams(queryOnly || "").get("client") === "1";
  const fromHash = (pathOnly.split("/")[1] || "").trim();
  const isToken = fromHash.includes(".");
  const clients = (isClientOnly || (window.CAP.auth && !window.ME && isToken))
    ? [] : await api("/api/clients").catch(() => []);
  const cur = fromHash || window.__portalClient || (clients[0] && clients[0].id);
  if (!cur) { v.innerHTML = '<div class="card">No client selected.</div>'; return; }
  window.__portalClient = cur;
  const p = await api(`/api/portal/${cur}`);
  // a shared link carries a signed token, not an id - keep the real id for the switcher
  if (p.portal && p.portal.client_id) window.__portalClient = p.portal.client_id;
  v.innerHTML = `
    <div class="head">
      <div><h1>${isClientOnly ? esc(p.client.name) + " — Compliance Status" : "Client portal"}</h1>
        <p>${isClientOnly ? "Read-only statutory compliance and document status." : "This is exactly the screen your client sees — no login needed, just send the link."}</p></div>
      ${isClientOnly || !clients.length ? "" : `<div style="display:flex;gap:8px;align-items:center">
      <button class="sm" id="pLink">Copy client link</button>
      <select id="pCl" style="max-width:260px">
        ${clients.map((c) => `<option value="${c.id}" ${String(c.id) === String(window.__portalClient) ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
      </select></div>`}
    </div>
    <div class="portal">
      <h2>${esc(p.client.name)}</h2>
      <div class="sm">${esc(p.client.entity_type.replace("_", " "))} · PAN ${esc(p.client.pan || "—")} · GSTIN ${esc(p.client.gstin || "—")}</div>
      <div style="display:flex;gap:10px;margin:16px 0;flex-wrap:wrap">
        <div style="flex:1;min-width:150px;background:#f9fafb;border:1px solid #eaecf0;border-radius:10px;padding:12px">
          <div class="sm">Pending filings</div><div style="font-size:22px;font-weight:700">${p.pending.length}</div></div>
        <div style="flex:1;min-width:150px;background:#fef3f2;border:1px solid #fecdca;border-radius:10px;padding:12px">
          <div class="sm">Penalty exposure</div><div style="font-size:22px;font-weight:700;color:#b42318">${money(p.exposure)}</div></div>
        <div style="flex:1;min-width:150px;background:#fffaeb;border:1px solid #fedf89;border-radius:10px;padding:12px">
          <div class="sm">Documents pending</div><div style="font-size:22px;font-weight:700;color:#b54708">${p.documents_wanted.length}</div></div>
      </div>
      <table><thead><tr><th>Compliance</th><th>Period</th><th>Due</th><th style="text-align:right">Exposure</th></tr></thead>
      <tbody>${p.pending.map((o) => `
        <tr><td>${esc(o.form)} — ${esc(o.title)}</td><td>${esc(o.period || o.fy)}</td>
        <td>${shortDate(o.due_date)}</td><td style="text-align:right">${o.penalty ? money(o.penalty) : "—"}</td></tr>`).join("") ||
        '<tr><td colspan="4">All clear — no pending filings.</td></tr>'}
      </tbody></table>
      ${p.documents_wanted.length ? `
        <div style="margin-top:16px">
          <div class="sm" style="font-weight:600;margin-bottom:6px">Documents requested from you (${p.documents_wanted.length}):</div>
          <table><thead><tr><th>Document</th><th>Period</th><th>Due by</th><th>Status</th>${isToken ? "<th>Submit</th>" : ""}</tr></thead>
          <tbody>${p.documents_wanted.map((d) => `
            <tr><td>${esc(d.title)}</td><td>${esc(d.period || "—")}</td><td>${shortDate(d.due_on)}</td><td>${esc(d.status)}</td>
            ${isToken ? `<td><input type="file" data-doc-file="${d.id}" style="font-size:11px;max-width:170px;background:#fff;color:#101828;border:1px solid #d0d5dd;padding:3px"> <button class="sm" data-doc-send="${d.id}" style="margin-top:4px">Upload</button></td>` : ""}</tr>`).join("")}
          </tbody></table>
        </div>` : ""}
      ${p.pending.length ? `
        <div style="margin-top:18px;border-top:1px solid #eaecf0;padding-top:14px">
          <div class="sm" style="margin-bottom:6px">Penalty simulator — if I file on <b>this date</b>:</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <select id="simOb" style="background:#fff;color:#101828;border:1px solid #d0d5dd;max-width:260px">
              ${[...p.pending].sort((a, b) => b.penalty - a.penalty).map((o) => `<option value="${o.id}">${esc(o.form)} (${esc(o.period || o.fy)}) — due ${shortDate(o.due_date)}</option>`).join("")}
            </select>
            <input type="date" id="simDate" value="${new Date().toISOString().slice(0,10)}" style="background:#fff;color:#101828;border:1px solid #d0d5dd;max-width:190px">
          </div>
          <div id="simOut" class="small" style="margin-top:8px;color:#475467">—</div>
        </div>` : ""}
      <div style="margin-top:16px" class="small">${esc(p.message)}</div>
    </div>`;
  const simDate = $("#simDate"), simOb = $("#simOb");
  if (simDate && simOb && p.pending.length) {
    const runSim = async () => {
      const target = p.pending.find((o) => String(o.id) === String(simOb.value)) || p.pending[0];
      const simUrl = isToken
        ? `/api/portal/${encodeURIComponent(fromHash)}/simulate/${target.id}?from=${simDate.value}`
        : `/api/obligations/${target.id}/simulate?from=${simDate.value}`;
      const sim = await api(simUrl);
      const pt = sim.points[0] || { penalty: 0 };
      $("#simOut").innerHTML = `Agar <b>${esc(target.form)}</b> ${shortDate(simDate.value)} ko file ho to penalty
        <b style="color:#b42318">${money(pt.penalty)}</b> — ${esc(pt.basis || "")}`;
    };
    simDate.onchange = runSim;
    simOb.onchange = runSim;
    runSim();
  }
  const pCl = $("#pCl");
  if (pCl) pCl.onchange = (e) => { window.__portalClient = e.target.value; route(); };
  const pLink = $("#pLink");
  if (pLink) pLink.onclick = async () => {
    const base = location.origin + location.pathname.replace(/index\.html$/, "");
    let link;
    try {
      const res = await api(`/api/clients/${window.__portalClient || cur}/portal-link`);
      link = base + (res.path || `#portal/${cur}?client=1`);
    } catch (e) {
      link = base + `#portal/${cur}?client=1`;   // static demo / offline fallback
    }
    navigator.clipboard?.writeText(link);
    toast("Signed client link copied — no login needed.");
  };
  v.querySelectorAll("[data-doc-send]").forEach((btn) => btn.onclick = async () => {
    const did = btn.dataset.docSend;
    const fInput = v.querySelector(`[data-doc-file="${did}"]`);
    const file = fInput && fInput.files && fInput.files[0];
    if (window.localApi) {
      await api(`/api/portal/${encodeURIComponent(fromHash)}/documents/${did}/submit`, {
        method: "POST", body: JSON.stringify({ filename: file ? file.name : "portal-submitted" }),
      });
    } else {
      const fd = new FormData();
      if (file) fd.append("file", file);
      const res = await fetch(`/api/portal/${encodeURIComponent(fromHash)}/documents/${did}/submit`, { method: "POST", body: fd });
      if (!res.ok) return toast("Upload failed");
    }
    toast("Document submitted to your CA."); route();
  });

};

/* ---------------------------------------------------------------- rulebook */
routes.rulebook = async () => {
  const v = VIEW(); v.innerHTML = '<div class="loader">Loading rulebook…</div>';
  const [r, g] = await Promise.all([api("/api/rules"), api("/api/grace-windows").catch(() => ({ windows: [] }))]);
  const windows = (g.windows || []).filter((w) => w.kind === "window");
  v.innerHTML = `
    <div class="head">
      <div><h1>Rulebook — why the number is the number</h1>
      <p>Every penalty has a provision behind it. A live circular overrides the table — which is why forms are not hardcoded in a calendar.</p></div>
    </div>
    ${windows.length ? `<div class="card" style="margin-bottom:14px">
      <h3>Active grace windows (T-19)</h3>
      ${windows.map((w) => `
        <div class="list-row">
          <div><b>${esc(w.form)}</b> — ${esc(w.ref)}<div class="small">${esc(w.effect)}</div></div>
          <span class="tag ${w.days_left < 0 ? "t-red" : w.days_left <= 10 ? "t-amber" : "t-green"}">${w.days_left < 0 ? "expired" : w.days_left + "d left (till " + shortDate(w.until) + ")"}</span>
        </div>`).join("")}
    </div>` : ""}
    <div class="card" style="margin-bottom:14px">
      <h3>Circular watcher — partner review queue <span id="taskCount" class="tag t-dim">…</span></h3>
      <div class="small" style="margin-bottom:8px">The watcher finds new circulars but never changes a rule by itself —
        a partner approves it, then an engineer lands it in <span class="kbd">rules.py</span> plus a test.</div>
      ${window.CAP.static ? "" : `<button class="sm" id="scanNow" style="margin-bottom:10px">Scan sources now</button>`}
      <div id="taskList" class="small">loading…</div>
    </div>
    <div class="card" style="margin-bottom:14px">
      <h3>Live circulars</h3>
      ${r.circulars.map((c) => `
        <div class="list-row">
          <div><b>${esc(c.ref)}</b> <span class="tag ${c.status === "live" ? "t-green" : c.status === "proposed" ? "t-amber" : "t-dim"}">${c.status}</span>
            <div class="small">${esc(c.effect)}</div></div>
        </div>`).join("")}
    </div>
    <div class="card" style="padding:0">
      <table class="mcards"><thead><tr><th>Form</th><th>Trigger</th><th>Due date</th><th>Penalty</th><th>Detail</th></tr></thead>
      <tbody>${Object.entries(r.basis).map(([form, b]) => `
        <tr>
          <td><b>${esc(form)}</b><div class="mono">${esc(b.act)}</div></td>
          <td class="small" data-label="Trigger">${esc(b.trigger)}</td>
          <td class="small" data-label="Due">${esc(b.due)}</td>
          <td class="small" data-label="Penalty">${esc(b.penalty)}</td>
          <td class="small" data-label="Detail" style="max-width:340px">${esc(b.note)}</td>
        </tr>`).join("")}
      </tbody></table>
    </div>`;

  api("/api/circulars/tasks").then((tasks) => {
    $("#taskCount").textContent = `${tasks.filter((t) => t.status === "review").length} in review`;
    $("#taskList").innerHTML = tasks.length ? tasks.slice(0, 6).map((t) => `
      <div class="list-row">
        <div><b>${esc(t.ref)}</b> <span class="tag ${t.status === "approved" ? "t-green" : t.status === "rejected" ? "t-dim" : "t-amber"}">${esc(t.status)}</span>
          <div class="mono">${esc((t.forms || "—"))} · ${esc(t.fy || "")} · ${esc(t.source || "")}</div>
          <div class="small">${esc((t.title || "").slice(0, 150))}</div></div>
        <div style="white-space:nowrap">
          ${!window.CAP.static && t.status === "review" ? `<button class="sm" onclick="decideTask(${t.id}, 'approved')">Approve</button>
          <button class="sm ghost" onclick="decideTask(${t.id}, 'rejected')">Reject</button>` : ""}
        </div>
      </div>`).join("") : `<div class="small">${window.CAP.static ? "Live scraping is disabled in the static demo (it works in the server build)." : 'No pending tasks. Press "Scan sources now".'}</div>`;
  }).catch(() => { $("#taskList").textContent = "watcher unavailable"; });

  const scanBtn = $("#scanNow");
  if (scanBtn) scanBtn.onclick = async () => {
    scanBtn.disabled = true; scanBtn.textContent = "Scanning MCA / CBIC / CBDT…";
    const r = await api("/api/circulars/scan", { method: "POST", body: "{}" });
    toast(`Scan done: ${r.candidates} candidates, ${r.created} new task(s)` + (r.errors.length ? " · some sources unreachable" : ""));
    route();
  };
};

window.decideTask = async (id, status) => {
  await api(`/api/circulars/tasks/${id}/decision`, { method: "POST", body: JSON.stringify({ status }) });
  toast(`Circular ${status}`);
  route();
};

/* ------------------------------------------------------------------- imports */
routes.imports = async () => {
  const v = VIEW();
  if (window.CAP.static) { v.innerHTML = '<div class="card">Importers run in the server build (private repo), not in the static demo.</div>'; return; }
  const clients = await api("/api/clients");
  v.innerHTML = `
    <div class="head">
      <div><h1>Data in — importers</h1>
      <p>Only the client's own authorised exports. No portal login, no scraping.</p></div>
    </div>
    <div class="toolbar">
      <select id="impClient" style="max-width:280px">
        ${clients.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}
      </select>
      <input id="impPeriod" placeholder="period YYYY-MM" value="2026-02" style="max-width:150px">
      <select id="impFy" style="max-width:130px"><option>2025-26</option><option>2024-25</option></select>
    </div>
    <div class="grid g2">
      ${[["gstr2b", "GSTR-2B JSON", "2A side — what the supplier filed", "application/json,.json"],
         ["books", "Purchase register CSV", "Books side — ITC per your own books", ".csv,text/csv"],
         ["ais", "AIS / 26AS CSV", "TDS credits", ".csv,text/csv"],
         ["bank", "Bank statement CSV", "Missing months detect → document request", ".csv,text/csv"]]
        .map(([k, title, sub, accept]) => `
        <div class="card">
          <h3>${title}</h3>
          <div class="small" style="margin-bottom:8px">${sub}</div>
          <input type="file" id="f_${k}" accept="${accept}" style="font-size:12px">
          <button class="sm" id="up_${k}" style="margin-top:8px">Import</button>
          <div class="small" id="out_${k}" style="margin-top:8px"></div>
        </div>`).join("")}
    </div>
    <div class="card" style="margin-top:14px">
      <h3>TDS credit vs books (26AS)</h3>
      <div id="tdsPanel" class="small">loading…</div>
    </div>`;

  const upload = (kind) => async () => {
    const file = $(`#f_${kind}`).files[0];
    if (!file) return toast("Choose a file first");
    const fd = new FormData();
    fd.append("file", file);
    const cid = $("#impClient").value;
    const qs = `client_id=${cid}&period=${encodeURIComponent($("#impPeriod").value)}&fy=${$("#impFy").value}`;
    $(`#out_${kind}`).textContent = "Uploading…";
    try {
      const res = await fetch(`/api/import/${kind}?${qs}`, { method: "POST", body: fd });
      const j = await res.json();
      if (!res.ok) { $(`#out_${kind}`).innerHTML = `<span style="color:#ff8b9b">${esc(j.error)}</span>`; return; }
      $(`#out_${kind}`).innerHTML = `<span style="color:#57e0ab">✓ ${j.imported || j.requests_created || 0} row(s) processed</span>`
        + (j.periods ? ` · periods ${esc(j.periods.join(", "))}` : "")
        + (j.missing_months ? ` · ${j.missing_months.length} months missing` : "");
      if (kind === "gstr2b" || kind === "books") toast("Imported — see the GST Recon screen");
      loadTds();
    } catch (e) { $(`#out_${kind}`).textContent = String(e); }
  };
  ["gstr2b", "books", "ais", "bank"].forEach((k) => { $(`#up_${k}`).onclick = upload(k); });

  async function loadTds() {
    const t = await api(`/api/tds/variance?fy=${$("#impFy").value}`);
    $("#tdsPanel").innerHTML = `
      <table><thead><tr><th>Client</th><th class="num">26AS</th><th class="num">Books</th><th class="num">Variance</th><th>Flag</th></tr></thead>
      <tbody>${t.rows.map((r) => `<tr>
        <td>${esc(r.client)}<div class="mono">${esc(r.fy)}</div></td>
        <td class="num">${money(r.form_26as)}</td><td class="num">${money(r.books)}</td>
        <td class="num"><b>${money(r.variance)}</b></td>
        <td><span class="tag ${r.flag === "match" ? "t-green" : "t-amber"}">${esc(r.flag)}</span></td>
      </tr>`).join("")}</tbody></table>
      <div class="small" style="margin-top:8px">At risk (books > 26AS): <b>${money(t.summary.at_risk)}</b> ·
        Unclaimed in books: <b>${money(t.summary.unclaimed)}</b></div>`;
  }
  loadTds();
};

/* ------------------------------------------------------------------ directors */
window.openDirectors = async (cid, name) => {
  const list = await api(`/api/clients/${cid}/directors`);
  const m = $("#modal"), s = $("#sheet");
  s.innerHTML = `
    <h2>Directors — ${esc(name)}</h2>
    <div class="hint">DIR-3 KYC is triennial and per director. A deactivated DIN blocks every filing of that company.</div>
    <div id="dirList">
      ${list.map((d) => `
        <div class="list-row">
          <div><b>${esc(d.name)}</b><div class="mono">DIN ${esc(d.din || "—")} · last KYC ${esc(d.last_kyc_fy || "—")}</div></div>
          <div style="white-space:nowrap;display:flex;gap:6px;align-items:center">
            <span class="tag ${d.din_active ? "t-green" : "t-red"}">${d.din_active ? "active" : "DIN deactivated"}</span>
            <button class="sm" data-din-id="${d.id}" data-din-act="${d.din_active ? 0 : 1}">${d.din_active ? "Deactivate" : "Reactivate"}</button>
          </div>
        </div>`).join("") || '<div class="small">No director registered.</div>'}
    </div>
    <div class="form-grid" style="margin-top:14px">
      <div><label>Name</label><input id="dn_name"></div>
      <div><label>DIN</label><input id="dn_din"></div>
      <div><label>Last KYC FY</label><input id="dn_kyc" value="2022-23"></div>
      <div style="display:flex;align-items:flex-end"><button class="primary" id="dn_add">Add director</button></div>
    </div>
    <div style="margin-top:14px"><button class="ghost" id="dn_close">Close</button></div>`;
  m.classList.add("on");
  setHandler("#dn_close", "onclick", () => m.classList.remove("on"));
  s.querySelectorAll("[data-din-id]").forEach((b) => b.onclick = () => toggleDin(Number(b.dataset.dinId), Number(b.dataset.dinAct), cid, name));
  const addBtn = $("#dn_add");
  if (addBtn) addBtn.onclick = async () => {
    const body = { name: $("#dn_name").value.trim(), din: $("#dn_din").value.trim(), last_kyc_fy: $("#dn_kyc").value.trim() };
    if (!body.name) return toast("Name required");
    const r = await api(`/api/clients/${cid}/directors`, { method: "POST", body: JSON.stringify(body) });
    toast(`Director added · ${r.recomputed} due dates recomputed`);
    openDirectors(cid, name);
  };
};
window.toggleDin = async (did, active, cid, name) => {
  await api(`/api/directors/${did}`, { method: "PATCH", body: JSON.stringify({ din_active: active }) });
  toast("DIN status updated — obligations recomputed");
  openDirectors(cid, name);
};

/* ------------------------------------------------------------------- helpers */
function modalText(title, text) {
  const m = $("#modal"), s = $("#sheet");
  s.innerHTML = `<h2>${esc(title)}</h2>
    <div style="display:flex;gap:8px;margin:12px 0">
      <button class="sm" id="cp">Copy</button><button class="sm ghost" id="cl">Close</button>
    </div><div class="draft">${esc(text)}</div>`;
  m.classList.add("on");
  setHandler("#cl", "onclick", () => m.classList.remove("on"));
  setHandler("#cp", "onclick", () => { navigator.clipboard?.writeText(text); toast("Copied."); });
}
let toastT;
function toast(msg, action) {
  let t = $("#toast");
  if (!t) {
    t = el("div"); t.id = "toast";
    Object.assign(t.style, {
      position: "fixed", bottom: "22px", left: "50%", transform: "translateX(-50%)",
      background: "#1d2b52", border: "1px solid #3a4c85", color: "#e8ecf8", padding: "10px 16px",
      borderRadius: "10px", fontSize: "12.5px", zIndex: 99, boxShadow: "0 12px 30px rgba(0,0,0,.5)",
      display: "flex", gap: "10px", alignItems: "center",
    });
    document.body.appendChild(t);
  }
  t.innerHTML = "";
  const sp = el("span"); sp.textContent = msg; t.appendChild(sp);
  if (action && action.label) {
    const btn = el("button", "sm");
    btn.textContent = action.label;
    btn.onclick = () => { t.style.opacity = 0; action.onClick(); };
    t.appendChild(btn);
  }
  t.style.opacity = 1;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.style.opacity = 0; }, (action && action.duration) || 2800);
}
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") e.currentTarget.classList.remove("on"); });

if (window.localApi) {
  const rw = $("#resetWrap");
  if (rw) {
    rw.style.display = "block";
    setHandler("#resetDemo", "onclick", () => {
      if (confirm("Reset the demo data to its original state? Your changes (filed marks, new clients) will be removed.")) {
        window.localApi.resetLocal();
        location.reload();
      }
    });
  }
}

routes.account = async () => {
  if (!window.ME) return renderLogin();
  const v = VIEW();
  const perms = window.ME.permissions || [];
  const canManageUsers = perms.includes("user:manage");
  const isOwner = window.ME.role === "owner";
  const roleLabel = { owner: "Central Admin (Creator)", partner: "Partner / CA", manager: "Manager", article: "Article" };
  let users = [];
  if (canManageUsers) users = await api("/api/users").catch(() => []);
  v.innerHTML = `
    <div class="head"><div><h1>Account & Team</h1><p>Active firm session and Central Admin controls</p></div></div>
    <div class="grid g2" style="margin-bottom:14px">
      <div class="card">
        <h3>My session</h3>
        <div class="list-row"><span class="small">Name</span><b>${esc(window.ME.name)}</b></div>
        <div class="list-row"><span class="small">Email</span><span class="mono">${esc(window.ME.email)}</span></div>
        <div class="list-row"><span class="small">Role</span><span class="tag ${isOwner ? "t-green" : "t-blue"}">${esc(roleLabel[window.ME.role] || window.ME.role)}</span></div>
        <div style="margin-top:14px"><button class="sm" id="logoutBtn">Sign out</button></div>
      </div>
      <div class="card">
        <h3>Change my password</h3>
        <label>Current password</label><input id="cp_cur" type="password">
        <div style="height:8px"></div>
        <label>New password (min 8 chars)</label><input id="cp_new" type="password">
        <div style="height:12px"></div>
        <button class="primary sm" id="cp_go">Update password</button>
        <div id="cp_msg" class="small" style="margin-top:8px"></div>
      </div>
    </div>
    ${canManageUsers ? `
    <div class="card" style="margin-bottom:14px;padding:0">
      <div style="padding:14px 16px 6px"><h3 style="margin:0">Team & Central Admin Users (${users.length})</h3>
        <div class="small">Only the Central Admin (` + "`owner`" + `) can create or change Partner or Owner accounts.</div></div>
      <table class="mcards"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead>
      <tbody>${users.map((u) => {
        const canTouch = isOwner || (u.role !== "owner" && u.role !== "partner");
        const isSelf = u.id === window.ME.id;
        return `<tr>
          <td><b>${esc(u.name)}</b></td>
          <td class="mono" data-label="Email">${esc(u.email)}</td>
          <td data-label="Role"><span class="tag ${u.role === "owner" ? "t-green" : u.role === "partner" ? "t-blue" : "t-dim"}">${esc(roleLabel[u.role] || u.role)}</span></td>
          <td data-label="Status"><span class="tag ${u.active ? "t-green" : "t-red"}">${u.active ? "active" : "disabled"}</span></td>
          <td class="num actions" style="white-space:nowrap">
            ${canTouch ? `<button class="sm" data-ureset="${u.id}" data-uemail="${esc(u.email)}">Reset pw</button>` : ""}
            ${canTouch && isOwner && !isSelf ? `<select class="sm" data-urole="${u.id}" style="width:auto;padding:4px 6px;font-size:11px">
              ${["owner", "partner", "manager", "article"].map((rl) => `<option value="${rl}" ${u.role === rl ? "selected" : ""}>${esc(rl)}</option>`).join("")}
            </select>` : ""}
            ${canTouch && !isSelf ? `<button class="sm ghost" data-uact="${u.id}" data-next="${u.active ? 0 : 1}">${u.active ? "Disable" : "Enable"}</button>` : ""}
          </td>
        </tr>`;
      }).join("")}</tbody></table>
    </div>
    <div class="card" style="max-width:540px">
      <h3>+ Add team user</h3>
      <div class="form-grid">
        <div><label>Name</label><input id="nu_name" placeholder="Kiran Shah"></div>
        <div><label>Email</label><input id="nu_email" placeholder="kiran@firm.local"></div>
        <div><label>Role</label><select id="nu_role">
          ${isOwner ? '<option value="owner">Central Admin (owner)</option><option value="partner">Partner / CA</option>' : ""}
          <option value="manager">Manager</option><option value="article" selected>Article assistant</option>
        </select></div>
        <div><label>Password (min 8 chars)</label><input id="nu_pw" type="password" placeholder="StrongPass@2026"></div>
      </div>
      <div style="margin-top:12px"><button class="primary sm" id="nu_go">Create user</button> <span id="nu_msg" class="small"></span></div>
    </div>` : ""}`;
  setHandler("#logoutBtn", "onclick", async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    location.reload();
  });
  setHandler("#cp_go", "onclick", async () => {
    const res = await fetch("/api/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ current_password: $("#cp_cur").value, new_password: $("#cp_new").value }),
    });
    const j = await res.json();
    if (!res.ok) { $("#cp_msg").innerHTML = `<span style="color:#ff8b9b">${esc(j.error || "failed")}</span>`; return; }
    $("#cp_cur").value = ""; $("#cp_new").value = "";
    window.USING_DEFAULT_PW = false;
    $("#cp_msg").innerHTML = '<span style="color:#57e0ab">✓ Password updated.</span>';
  });
  v.querySelectorAll("[data-ureset]").forEach((b) => b.onclick = () => {
    const uid = Number(b.dataset.ureset), uemail = b.dataset.uemail;
    const m = $("#modal"), s = $("#sheet");
    s.innerHTML = `<h2>Reset password — ${esc(uemail)}</h2>
      <div class="hint">Minimum 8 characters. The user can change this password afterwards.</div>
      <label>New password</label><input id="rp_val" type="password" placeholder="NewStrong@2026">
      <div style="display:flex;gap:8px;margin-top:14px">
        <button class="primary sm" id="rp_go">Set password</button>
        <button class="ghost sm" id="rp_cl">Cancel</button>
      </div>`;
    m.classList.add("on");
    setHandler("#rp_cl", "onclick", () => m.classList.remove("on"));
    setHandler("#rp_go", "onclick", async () => {
      try {
        await api(`/api/users/${uid}/reset-password`, { method: "POST", body: JSON.stringify({ new_password: $("#rp_val").value }) });
        m.classList.remove("on"); toast(`Password reset for ${uemail}.`);
      } catch (e) { toast(e.message); }
    });
  });
  v.querySelectorAll("[data-urole]").forEach((sel) => sel.onchange = async () => {
    try {
      await api(`/api/users/${sel.dataset.urole}`, { method: "PATCH", body: JSON.stringify({ role: sel.value }) });
      toast("Role updated."); route();
    } catch (e) { toast(e.message); route(); }
  });
  v.querySelectorAll("[data-uact]").forEach((b) => b.onclick = async () => {
    try {
      await api(`/api/users/${b.dataset.uact}`, { method: "PATCH", body: JSON.stringify({ active: Number(b.dataset.next) }) });
      toast("User status updated."); route();
    } catch (e) { toast(e.message); }
  });
  const nuGo = $("#nu_go");
  if (nuGo) nuGo.onclick = async () => {
    try {
      await api("/api/users", { method: "POST", body: JSON.stringify({
        name: $("#nu_name").value.trim(), email: $("#nu_email").value.trim(),
        role: $("#nu_role").value, password: $("#nu_pw").value,
      }) });
      toast("Team user created."); route();
    } catch (e) { $("#nu_msg").innerHTML = `<span style="color:#ff8b9b">${esc(e.message)}</span>`; }
  };
};

async function bootstrap() {
  try {
    const me = await api("/api/me");
    window.ME = me.user;
    window.CAP = me.capabilities;
    window.USING_DEFAULT_PW = !!me.using_default_password;
    const rawHash = (location.hash || "").replace(/^#\/?/, "");
    const [pathOnly] = rawHash.split("?");
    const isPortalToken = pathOnly.startsWith("portal/") && (pathOnly.split("/")[1] || "").includes(".");
    if (me.auth_required && !me.user && !isPortalToken) return renderLogin();
    const nav = document.querySelector("[data-route='imports']");
    if (nav) nav.style.display = window.CAP.imports ? "" : "none";
    const acct = document.querySelector("[data-route='account']");
    if (acct) {
      if (me.user) {
        acct.style.display = "";
        acct.textContent = `${me.user.name} · ${me.user.role}`;
      } else if (window.CAP.auth) {
        acct.style.display = "";
        acct.textContent = "Sign in";
      } else {
        acct.style.display = "none";
      }
    }
  } catch (e) { /* static build: /api/me handled by localApi */ }
  route();
}
function renderLogin() {
  const v = VIEW();
  v.innerHTML = `
    <div class="head"><div><h1>Sign in</h1><p>Firm login — central admin (owner) / partner / manager / article</p></div></div>
    <div class="card" style="max-width:420px">
      <label>Email</label><input id="lg_email" placeholder="owner@firm.local" value="owner@firm.local">
      <div style="height:10px"></div>
      <label>Password</label><input id="lg_pass" type="password" placeholder="Owner@2026">
      <div style="height:14px"></div>
      <button class="primary" id="lg_go">Sign in</button>
      <div class="small" style="margin-top:10px">Central Admin: owner@firm.local · Staff: partner@firm.local / manager@firm.local / article@firm.local.</div>
      <div id="lg_err" class="small" style="color:#ff8b9b;margin-top:8px"></div>
    </div>`;
  setHandler("#lg_go", "onclick", async () => {
    try {
      const r = await fetch("/api/auth/login", { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: $("#lg_email").value, password: $("#lg_pass").value }) });
      const j = await r.json();
      if (!r.ok) { $("#lg_err").textContent = j.error || "login failed"; return; }
      location.reload();
    } catch (e) { $("#lg_err").textContent = String(e); }
  });
}

api("/api/health").then((h) => {
  $("#live").textContent = `${h.clients} clients · ${h.obligations} filings · engine live` +
    (h.mode === "static" ? " (in-browser)" : "");
}).catch(() => { $("#live").textContent = "API unreachable"; });

bootstrap();
