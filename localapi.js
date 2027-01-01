/* Browser-side stand-in for the Flask API, so the exact same UI runs with no server.
   Data lives in localStorage; every rule stays in ENGINE (identical numbers to
   the Python build). Endpoint shapes mirror app/api.py. */
(function (global) {
  "use strict";
  const E = global.ENGINE;
  const KEY = "ccc-state-v2";
  let S = null;

  const clone = (x) => JSON.parse(JSON.stringify(x));
  const num = (x) => Number(x || 0);
  const today = () => E.iso(E.today());

  function boot() {
    if (S) return S;
    const saved = localStorage.getItem(KEY);
    if (saved) { try { S = JSON.parse(saved); } catch (e) { S = null; } }
    if (!S) { S = clone(global.SEED); S._seq = 100000; save(); }
    S.activity = S.activity || [];
    S.directors = S.directors || [];
    S.consents = S.consents || [];
    S.tds_credits = S.tds_credits || [];
    (S.obligations || []).forEach((o) => {
      if (typeof o.penalty_spec === "string") { try { o.penalty_spec = JSON.parse(o.penalty_spec); } catch (e) { o.penalty_spec = { type: "none" }; } }
    });
    (S.clients || []).forEach((c) => { if (typeof c.overrides === "string") { try { c.overrides = JSON.parse(c.overrides || "[]"); } catch (e) { c.overrides = []; } } });
    return S;
  }
  const save = () => localStorage.setItem(KEY, JSON.stringify(S));
  const nextId = () => ++S._seq;
  const clientOf = (id) => S.clients.find((c) => String(c.id) === String(id));
  const logRow = (kind, message) => {
    S.activity = S.activity || [];
    S.activity.unshift({ id: nextId(), ts: new Date().toISOString().slice(0, 19), kind, message });
    S.activity = S.activity.slice(0, 40);
  };

  // ------------------------------------------------------------ obligation view
  function obView(o, asOf, clientName) {
    const c = clientOf(o.client_id);
    const name = clientName || (c ? c.name : "?");
    const pen = E.computePenalty(o, asOf);
    return {
      id: o.id, client_id: o.client_id, client_name: name, fy: o.fy, form: o.form, title: o.title,
      act: o.act, period: o.period, trigger_ref: o.trigger_ref, due_date: o.due_date,
      status: o.status, filed_on: o.filed_on, waiver_until: o.waiver_until, waiver_ref: o.waiver_ref,
      penalty: pen.amount, days_late: pen.days_late, basis: pen.basis,
      days_to_waiver: pen.days_to_waiver != null ? pen.days_to_waiver : null,
      days_left: E.daysBetween(asOf, E.parse(o.due_date)),
      rag: E.rag(o, pen, asOf),
      cost_in_30d: E.exposureProjection(o, asOf, 30),
      notes: o.notes || "",
      srn: o.srn || "",
      blocking: String(o.notes || "").startsWith("DIN DEACTIVATED"),
    };
  }

  function syncClient(clientId, fys) {
    const c = clientOf(clientId);
    c.directors = (S.directors || []).filter((d) => d.client_id === Number(clientId));
    let n = 0;
    const generated = {};
    for (const fy of fys) {
      const rowsForFy = E.generateObligations(c, fy);
      generated[fy] = new Set(rowsForFy.map((r) => `${r.form}|${r.period || ""}`));
      for (const row of rowsForFy) {
        const found = S.obligations.find((o) => o.client_id === Number(clientId) && o.fy === fy &&
          o.form === row.form && (o.period || null) === (row.period || null));
        if (found) {
          Object.assign(found, {
            title: row.title, act: row.act, trigger_ref: row.trigger_ref, due_date: row.due_date,
            penalty_spec: row.penalty_spec, waiver_until: row.waiver_until, waiver_ref: row.waiver_ref,
            notes: row.notes || "",
          });
        } else {
          S.obligations.push({ id: nextId(), client_id: Number(clientId), ...row });
        }
        n++;
      }
    }
    S.obligations = S.obligations.filter((o) => {
      if (o.client_id !== Number(clientId) || o.form !== "DIR-3 KYC" || o.status !== "pending") return true;
      return generated[o.fy] && generated[o.fy].has(`${o.form}|${o.period || ""}`);
    });
    return n;
  }

  // ------------------------------------------------------------------- summary
  function summary(asOf) {
    const views = S.obligations.map((o) => obView(o, asOf));
    const open = views.filter((v) => v.status === "pending");
    const exposure = open.reduce((a, v) => a + v.penalty, 0);
    const proj = open.reduce((a, v) => a + v.cost_in_30d, 0);
    const byForm = {};
    open.forEach((v) => {
      byForm[v.form] = byForm[v.form] || { form: v.form, count: 0, exposure: 0 };
      byForm[v.form].count++;
      byForm[v.form].exposure += v.penalty;
    });
    const cd = {};
    open.forEach((v) => {
      if (!v.waiver_until) return;
      const left = E.daysBetween(asOf, E.parse(v.waiver_until));
      if (left < 0) return;
      const key = v.waiver_ref || v.waiver_until;
      cd[key] = Math.min(cd[key] == null ? 9999 : cd[key], left);
    });
    const docs = S.documents;
    const notices = S.notices;
    return {
      fys: [...new Set((window.SEED.obligations || []).map((o) => o.fy))].sort().reverse(),
      as_of: E.iso(asOf),
      exposure, exposure_if_ignored_30d: proj, exposure_growth_30d: proj - exposure,
      clients: S.clients.length,
      open_obligations: open.length,
      red: open.filter((v) => v.rag === "red").length,
      green_rag: open.filter((v) => v.rag === "green").length,
      filed_on_time: views.filter((v) => v.status === "filed" && (v.days_late || 0) <= 0).length,
      filed_late: views.filter((v) => v.status === "filed" && (v.days_late || 0) > 0).length,
      waived_in_window: open.filter((v) => v.waiver_until && v.penalty === 0).length,
      waiver_countdown: cd,
      top_risks: open.filter((v) => v.penalty > 0).sort((a, b) => b.penalty - a.penalty).slice(0, 8),
      by_form: Object.values(byForm).sort((a, b) => b.exposure - a.exposure),
      documents_pending: docs.filter((d) => d.status !== "received").length,
      documents_overdue: docs.filter((d) => d.status !== "received" && d.due_on && E.parse(d.due_on) < asOf).length,
      notices_open: notices.filter((n) => n.status !== "replied").length,
      notices_reply_overdue: notices.filter((n) => n.status !== "replied" && n.reply_due && E.parse(n.reply_due) < asOf).length,
      activity: S.activity.slice(0, 12),
    };
  }

  function forecast(asOf) {
    const curves = [];
    for (let off = 0; off <= 60; off += 5) {
      const day = E.addDays(asOf, off);
      const total = S.obligations.filter((o) => o.status === "pending")
        .reduce((a, o) => a + E.computePenalty(o, day).amount, 0);
      curves.push({ date: E.iso(day), exposure: total });
    }
    return { as_of: E.iso(asOf), curves };
  }

  // ----------------------------------------------------------- notice drafting
  const NT = {
    "ASMT-10": {
      salutation: "To,\nThe Proper Officer,\n{tax_authority}",
      subject: "Sub: Response to notice in Form GST ASMT-10 bearing reference {ref} dated {received} - reg.",
      body: [
        "We refer to the notice issued under section 61 of the CGST Act, 2017 read with rule 99 of the CGST Rules, 2017, pointing out discrepancies in the return(s) furnished by {client}, GSTIN {gstin}.",
        "At the outset, the difference between the auto-populated statement in Form GSTR-2B and the input tax credit availed in Form GSTR-3B is on account of timing, and not of eligibility.",
        "1. Invoices on which credit has been availed are duly accounted in the books, and the corresponding supplies are reflected in the supplier's statement of outward supplies. Invoice-wise reconciliation is enclosed as Annexure-1.",
        "2. Credit of {itc_gap} is proposed to be dealt with as under: (a) credit where the supplier has since furnished the statement of outward supplies - retained with documentary support; (b) credit where the supplier has not furnished it - reversed voluntarily under rule 37A with interest at 18% p.a.",
        "3. In respect of the balance, section 16(4) allows availment up to the thirtieth day of November following the end of the financial year, and the credit in question falls within that window.",
        "4. The Invoice Management System actions in respect of these invoices are recorded on the common portal; extract enclosed as Annexure-2.",
        "It is respectfully submitted that no demand is sustainable. Any further document required will be furnished within seven days of a request.",
      ],
      closing: "For {client}\n\nAuthorised Signatory\n(Prepared by: {firm})",
      enclosures: ["Annexure-1: Invoice-wise 2B vs 3B reconciliation", "Annexure-2: IMS action extract", "Annexure-3: Electronic credit ledger extract"],
      law: "s.61 r/w r.99 CGST Rules; s.16(4); r.37A; N/N 19/2021-CT",
    },
    "s.143(1)(a)": {
      salutation: "To,\nThe Assistant Commissioner of Income-tax,\nCPC, Bengaluru",
      subject: "Sub: Response to intimation under section 143(1)(a) bearing reference {ref} dated {received} - request for rectification - {client}, PAN {pan}.",
      body: [
        "The assessee has received the intimation under section 143(1)(a) proposing adjustments on two grounds: disallowance of interest under section 234C, and mismatch of tax credits with Form 26AS / AIS.",
        "1. As regards interest under section 234C, the adjustment is not permissible in a summary processing under section 143(1)(a), being a debatable issue and not an 'incorrect claim' apparent from the return.",
        "2. As regards the tax credit mismatch, the credit claimed is duly reflected in Form 26AS / AIS for the year, and the assessee has relied on the same in computing the tax payable.",
        "3. A rectification request under section 154 is being filed simultaneously; recovery proceedings may be kept in abeyance till disposal.",
        "The assessee reserves the right to seek the reasons recorded for the adjustment and to file an appeal under section 246A if not rectified.",
      ],
      closing: "For {client}\n\nAuthorised Signatory\n(Prepared by: {firm})",
      enclosures: ["Annexure-1: Form 26AS / AIS extract", "Annexure-2: Computation of tax and interest", "Annexure-3: Rectification acknowledgement"],
      law: "s.143(1)(a); s.154; s.234C; s.246A",
    },
    "s.454": {
      salutation: "To,\nThe Registrar of Companies,\n{state}",
      subject: "Sub: Reply to adjudication notice under section 454 bearing reference {ref} dated {received} - {client} - reg.",
      body: [
        "The company has received the notice proposing adjudication of penalty under section 454 of the Companies Act, 2013 for the alleged default under section 137(3) in relation to filing of the financial statements in Form AOC-4.",
        "1. The delay, insofar as it occurred, was unintentional and has since been made good. The additional fee under section 403 has been paid and the form filed, as evidenced by the SRN and challan enclosed.",
        "2. The default is procedural and resulted in no wrongful gain to the company or loss to any person - a relevant factor under the proviso to section 454.",
        "3. The company has since put in place a compliance calendar with board-level review.",
        "4. Without prejudice, the additional fee paid under section 403 is not in the nature of penalty and cannot be counted while determining penalty under section 137(3).",
        "The company therefore prays that the proceedings be dropped, or the penalty compounded to the minimum admissible.",
      ],
      closing: "For {client}\n\nDirector\n(Prepared by: {firm})",
      enclosures: ["Annexure-1: Filed AOC-4 with SRN", "Annexure-2: Additional fee challan", "Annexure-3: Board minute recording corrective action"],
      law: "s.454; s.137(3); s.403; proviso to s.454(3)",
    },
    DEFAULT: {
      salutation: "To,\nThe Authority concerned",
      subject: "Sub: Reply to notice {ref} dated {received} - {client} - reg.",
      body: ["We refer to the notice under reference. Without prejudice to the rights of the assessee/company, the following is submitted:",
        "1. The facts stated in the notice are being verified and a complete reply will be filed within the time granted.",
        "2. No coercive action may be taken during the pendency of this reply."],
      closing: "For {client}\n\nAuthorised Signatory\n(Prepared by: {firm})",
      enclosures: ["Annexure-1: Notice copy", "Annexure-2: Ledger and return extracts"],
      law: "As per the notice",
    },
  };

  function draftReply(n) {
    const c = clientOf(n.client_id) || {};
    const key = Object.keys(NT).find((k) => k !== "DEFAULT" && String(n.notice_type || "").toLowerCase().includes(k.toLowerCase())) || "DEFAULT";
    const t = NT[key];
    const fmt = {
      ref: n.ref, received: n.received_on, client: c.name || "the assessee",
      gstin: c.gstin || "<GSTIN>", pan: c.pan || "<PAN>", state: c.state || "<State>",
      tax_authority: n.authority || "The Proper Officer",
      firm: "M/s Shah & Associates, Chartered Accountants", itc_gap: "Rs 4,12,000",
    };
    const fill = (s) => String(s).replace(/\{(\w+)\}/g, (m, k) => (fmt[k] != null ? fmt[k] : m));
    const out = [fill(t.salutation), "", fill(t.subject), ""];
    t.body.forEach((p) => { out.push(fill(p)); out.push(""); });
    out.push("Enclosures:");
    t.enclosures.forEach((e, i) => out.push(`  ${i + 1}. ${e}`));
    out.push("", fill(t.closing), "");
    out.push(`[Draft prepared ${today()} | Provision: ${t.law}]`);
    return out.join("\n");
  }

  // -------------------------------------------------------------------- router
  function localApiBase(path, opts) {
    opts = opts || {};
    const [rawPath, qs] = path.split("?");
    const q = new URLSearchParams(qs || "");
    const asOf = q.get("as_of") ? E.parse(q.get("as_of")) : E.today();
    const body = opts.body ? (typeof opts.body === "string" ? JSON.parse(opts.body) : opts.body) : {};
    boot();
    const p = rawPath.replace(/^\/api/, "");
    let m;

    // ---- read endpoints
    if (p === "/health") return Promise.resolve({ ok: true, today: today(), clients: S.clients.length, obligations: S.obligations.length, mode: "static" });
    if (p === "/summary") return Promise.resolve(summary(asOf));
    if (p === "/forecast") return Promise.resolve(forecast(asOf));
    if (p === "/rules") return Promise.resolve({ basis: E.BASIS, circulars: E.CIRCULARS, rates: { mca_per_day: E.RULES.MCA_PER_DAY, multiplier_slabs: E.RULES.MULTIPLIER_SLABS.map(([b, m2]) => [b === Infinity ? "no limit" : b, m2]), gst_caps: E.RULES.GST_CAP_BY_TURNOVER.map(([c2, cap]) => [c2 === Infinity ? "above" : c2, cap]) } });

    if (p === "/clients" && (!opts.method || opts.method === "GET")) {
      return Promise.resolve(S.clients.filter((c) => c.active !== 0).map((c) => {
        const v = S.obligations.filter((o) => o.client_id === c.id).map((o) => obView(o, asOf, c.name));
        const open = v.filter((x) => x.status === "pending");
        return {
          id: c.id, name: c.name, entity_type: c.entity_type, city: c.city, state: c.state, pan: c.pan,
          gstin: c.gstin, gst_scheme: c.gst_scheme, turnover_cr: c.turnover_cr,
          audit_required: c.audit_required, fee_monthly: c.fee_monthly,
          contact_person: c.contact_person, contact_phone: c.contact_phone, agm_date: c.agm_date,
          exposure: open.reduce((a, x) => a + x.penalty, 0),
          open: open.length, red: open.filter((x) => x.rag === "red").length,
          next_due: open.length ? open.map((x) => x.due_date).sort()[0] : null,
          directors: (S.directors || []).filter((d) => d.client_id === c.id).length,
          blocking: open.filter((x) => x.blocking).length,
        };
      }).sort((a, b) => a.name.localeCompare(b.name)));
    }

    if (p === "/obligations") {
      let rows = S.obligations.slice();
      ["client_id", "fy", "form", "status"].forEach((k) => {
        if (q.get(k)) rows = rows.filter((o) => String(o[k]) === q.get(k));
      });
      let views = rows.map((o) => obView(o, asOf)).sort((a, b) => a.due_date.localeCompare(b.due_date));
      if (q.get("overdue_only") === "1") views = views.filter((v) => v.penalty > 0 || (v.status === "pending" && v.days_left < 0));
      return Promise.resolve(views);
    }

    if (p === "/documents" && (!opts.method || opts.method === "GET")) {
      return Promise.resolve(S.documents.map((d) => {
        const c = clientOf(d.client_id) || {};
        const daysLeft = d.due_on ? E.daysBetween(asOf, E.parse(d.due_on)) : null;
        const overdue = d.status !== "received" && daysLeft != null && daysLeft < 0;
        return {
          ...d, client_name: c.name, contact_person: c.contact_person, contact_phone: c.contact_phone,
          days_left: daysLeft, overdue,
          reminder_text: `Dear ${c.contact_person || "Sir/Madam"}, ${d.title} (${d.period}) is still pending - ${overdue ? "the due date has passed, please send it today" : "please send it today"}. - CA Office`,
        };
      }).sort((a, b) => String(a.due_on).localeCompare(String(b.due_on))));
    }

    if (p === "/notices") return Promise.resolve(S.notices.map((n) => {
      const c = clientOf(n.client_id) || {};
      const daysLeft = n.reply_due ? E.daysBetween(asOf, E.parse(n.reply_due)) : null;
      return {
        ...n, client_name: c.name, days_left: daysLeft,
        rag: daysLeft != null && daysLeft < 0 ? "red" : daysLeft != null && daysLeft <= 7 ? "amber" : "green",
      };
    }).sort((a, b) => String(a.reply_due).localeCompare(String(b.reply_due))));

    if (p === "/recon") {
      const period = q.get("period") || "2026-02";
      const cid = q.get("client_id");
      const rows = S.gst_entries.filter((r) => r.period === period && (!cid || String(r.client_id) === String(cid)));
      const A = {}, B = {};
      rows.forEach((r) => {
        const k = `${r.client_id}|${r.invoice_no}`;
        (r.source === "2A" ? A : B)[k] = r;
      });
      const buckets = { matched: [], value_mismatch: [], only_2a: [], only_books: [] };
      new Set([...Object.keys(A), ...Object.keys(B)]).forEach((k) => {
        const [cidk, inv] = k.split("|");
        const cName = (clientOf(cidk) || {}).name || "?";
        const a = A[k], b = B[k];
        if (!b) buckets.only_2a.push({ client: cName, invoice_no: inv, supplier: a.supplier, tax: a.tax, itc_at_risk: a.tax, why: "Supplier filed it, your books do not have it - claim the ITC" });
        else if (!a) buckets.only_books.push({ client: cName, invoice_no: inv, supplier: b.supplier, tax: b.tax, itc_at_risk: b.tax, why: "In your books but not in 2A - ITC reversal risk" });
        else if (Math.abs(a.tax - b.tax) > 1) buckets.value_mismatch.push({ client: cName, invoice_no: inv, supplier: a.supplier, tax: a.tax, books_tax: b.tax, itc_at_risk: Math.abs(a.tax - b.tax), why: "Value mismatch - keep it pending in the IMS and get a correction from the supplier" });
        else buckets.matched.push({ client: cName, invoice_no: inv, supplier: a.supplier, tax: a.tax });
      });
      return Promise.resolve({
        period, ...buckets,
        summary: {
          matched: buckets.matched.length,
          mismatches: buckets.only_2a.length + buckets.only_books.length + buckets.value_mismatch.length,
          itc_at_risk: [...buckets.only_books, ...buckets.value_mismatch].reduce((s2, x) => s2 + x.itc_at_risk, 0),
          itc_unclaimed: buckets.only_2a.reduce((s2, x) => s2 + x.itc_at_risk, 0),
          ims_actions_pending: rows.filter((r) => r.action === "pending").length,
        },
        note: "IMS actions (Accept/Reject/Pending) must be completed before the GSTR-3B - Phase 3 becomes mandatory from October 2026.",
      });
    }

    if (p === "/profitability") {
      const rows = S.invoices.map((i) => {
        const c = clientOf(i.client_id) || {};
        const eff = i.hours_spent ? i.amount / i.hours_spent : 0;
        return {
          invoice_id: i.id, client_id: i.client_id, client: c.name, period: i.period, amount: i.amount,
          hours: i.hours_spent, effective_rate: Math.round(eff), status: i.status,
          flag: eff < 700 ? "undercharged" : eff < 1000 ? "watch" : "healthy",
          suggested_raise: eff < 1000 ? Math.round((i.amount * 0.25) / 500) * 500 : 0,
        };
      });
      const billed = rows.reduce((a, r) => a + r.amount, 0);
      const hours = rows.reduce((a, r) => a + r.hours, 0);
      return Promise.resolve({
        rows,
        summary: { billed, hours: Math.round(hours * 10) / 10, blended_rate: hours ? Math.round(billed / hours) : 0, undercharged: rows.filter((r) => r.flag === "undercharged").length },
      });
    }

    // ---- signed portal links (parity with app/tokens.py; demo build has no secret) ----
    if ((m = p.match(/^\/clients\/(\d+)\/portal-link$/))) {
      const cid = Number(m[1]);
      const c = clientOf(cid);
      if (!c) return Promise.reject(new Error("not found"));
      return Promise.resolve({
        token: `${cid}.demo`,
        path: `#portal/${cid}.demo?client=1`,
        url: `${location.origin}${location.pathname}#portal/${cid}.demo?client=1`,
        note: "Demo build: the token is not a real secret in the browser. The server build signs it with APP_PORTAL_SECRET.",
      });
    }
    if ((m = p.match(/^\/portal\/(\d+)\.[A-Za-z0-9_-]+$/))) {
      // token form -> same payload as the id form, so shared links work in the demo too
      const cid = Number(m[1]);
      return localApiBase(`/api/portal/${cid}`, opts).then((r) => ({ ...r, portal: { client_id: cid } }));
    }
    if ((m = p.match(/^\/portal\/(\d+)$/))) {
      const c = clientOf(m[1]);
      if (!c) return Promise.reject(new Error("not found"));
      const open = S.obligations.filter((o) => o.client_id === c.id && o.status === "pending")
        .map((o) => obView(o, asOf, c.name)).sort((a, b) => a.due_date.localeCompare(b.due_date));
      const docs = S.documents.filter((d) => d.client_id === c.id && d.status !== "received");
      const exposure = open.reduce((a, o) => a + o.penalty, 0);
      return Promise.resolve({
        client: { name: c.name, entity_type: c.entity_type, pan: c.pan, gstin: c.gstin, contact_person: c.contact_person },
        pending: open, exposure, documents_wanted: docs,
        message: `All your compliances are being tracked. ${open.length} filings are pending, with a total penalty exposure of Rs ${exposure.toLocaleString("en-IN")}. Documents pending: ${docs.length}.`,
      });
    }

    // ---- write endpoints
    if (p === "/clients" && opts.method === "POST") {
      if (!body.name || !body.entity_type) return Promise.reject(new Error("name and entity_type required"));
      const c = {
        id: nextId(), name: body.name, entity_type: body.entity_type, state: body.state || "Gujarat",
        city: body.city, pan: body.pan, gstin: body.gstin, gst_scheme: body.gst_scheme || "none",
        turnover_cr: num(body.turnover_cr), prev_turnover_cr: num(body.prev_turnover_cr || body.turnover_cr),
        audit_required: body.audit_required ? 1 : 0, tds_applicable: body.tds_applicable ? 1 : 0,
        tds_amount: num(body.tds_amount), has_loans: body.has_loans ? 1 : 0,
        msme_applicable: body.msme_applicable ? 1 : 0, auth_capital: num(body.auth_capital) || 1000000,
        advance_tax_applicable: body.advance_tax_applicable ? 1 : 0,
        tds_monthly_challan: body.tds_monthly_challan ? 1 : 0,
        nil_gst: body.nil_gst ? 1 : 0,
        agm_date: body.agm_date || null, last_kyc_fy: body.last_kyc_fy, fee_monthly: num(body.fee_monthly),
        contact_person: body.contact_person, contact_phone: body.contact_phone,
        onboarded_on: today(), overrides: [], active: 1,
      };
      S.clients.push(c);
      const n = syncClient(c.id, ["2025-26", "2024-25"]);
      logRow("client", `Client onboarded: ${c.name} - ${n} obligations generated by rule engine`);
      save();
      return Promise.resolve({ id: c.id, obligations_generated: n });
    }

    if ((m = p.match(/^\/clients\/(\d+)$/)) && (opts.method === "PATCH" || opts.method === "DELETE")) {
      const c = clientOf(m[1]);
      if (!c) return Promise.reject(new Error("not found"));
      if (opts.method === "DELETE") {
        S.clients = S.clients.filter((x) => x.id !== c.id);
        S.obligations = S.obligations.filter((x) => x.client_id !== c.id);
        save();
        return Promise.resolve({ deleted: Number(m[1]) });
      }
      const fields = ["name", "entity_type", "agm_date", "gst_scheme", "turnover_cr", "prev_turnover_cr",
        "audit_required", "tds_applicable", "tds_amount", "has_loans", "msme_applicable",
        "auth_capital", "last_kyc_fy", "fee_monthly"].filter((f) => f in body);
      fields.forEach((f) => { c[f] = body[f]; });
      const n = syncClient(c.id, ["2025-26", "2024-25"]);
      logRow("trigger", `${c.name} updated (${fields.join(", ")}) - ${n} due dates recomputed`);
      save();
      return Promise.resolve({ id: c.id, recomputed: n, changed: fields });
    }

    if ((m = p.match(/^\/obligations\/(\d+)\/file$/))) {
      const o = S.obligations.find((x) => x.id === Number(m[1]));
      if (!o) return Promise.reject(new Error("not found"));
      const filedOn = body.filed_on || today();
      const srn = String(body.srn || "").trim();
      const before = E.computePenalty(o, E.parse(filedOn));
      o.status = "filed"; o.filed_on = filedOn; o.srn = srn;
      const c = clientOf(o.client_id) || {};
      logRow("filed", `${c.name}: ${o.form} ${o.period || o.fy} filed on ${filedOn}` +
        (srn ? ` (SRN ${srn})` : "") +
        (before.amount ? ` - Rs ${before.amount.toLocaleString("en-IN")} penalty crystallised` : " - on/within time"));
      save();
      return Promise.resolve({ id: o.id, status: "filed", filed_on: filedOn, srn, penalty_crystallised: before.amount, basis: before.basis });
    }

    if ((m = p.match(/^\/obligations\/(\d+)\/status$/))) {
      const o = S.obligations.find((x) => x.id === Number(m[1]));
      if (!o) return Promise.reject(new Error("not found"));
      o.status = body.status; o.filed_on = body.filed_on || null;
      save();
      return Promise.resolve({ id: o.id, status: o.status });
    }

    if (p === "/documents" && opts.method === "POST") {
      const d = {
        id: nextId(), client_id: Number(body.client_id), title: body.title, period: body.period,
        requested_on: today(), due_on: body.due_on, status: "requested",
        channel: body.channel || "whatsapp", notes: body.notes || "",
      };
      S.documents.push(d); save();
      return Promise.resolve({ id: d.id });
    }

    if ((m = p.match(/^\/documents\/(\d+)$/)) && opts.method === "PATCH") {
      const d = S.documents.find((x) => x.id === Number(m[1]));
      if (!d) return Promise.reject(new Error("not found"));
      d.status = body.status;
      const c = clientOf(d.client_id) || {};
      logRow("document", `${c.name}: ${d.title} -> ${body.status}`);
      save();
      return Promise.resolve({ id: d.id, status: d.status });
    }

    if ((m = p.match(/^\/notices\/(\d+)\/draft$/))) {
      const n = S.notices.find((x) => x.id === Number(m[1]));
      if (!n) return Promise.reject(new Error("not found"));
      n.draft = draftReply(n);
      if (n.status === "open") n.status = "drafted";
      const c = clientOf(n.client_id) || {};
      logRow("notice", `${c.name}: draft reply generated for ${n.ref}`);
      save();
      return Promise.resolve({ id: n.id, draft: n.draft });
    }

    if (p === "/invoices" && opts.method === "POST") {
      const inv = {
        id: nextId(), client_id: Number(body.client_id), period: body.period || "2026-12",
        amount: Number(body.amount), status: "raised", raised_on: today(),
        hours_spent: Number(body.hours_spent || 0), scope_note: body.scope_note || "",
      };
      S.invoices.push(inv);
      const c = clientOf(inv.client_id) || {};
      logRow("billing", `${c.name}: revised invoice Rs ${inv.amount.toLocaleString("en-IN")} raised`);
      save();
      return Promise.resolve({ id: inv.id });
    }

    return Promise.reject(new Error("no local route for " + path));
  }

  // ---- parity endpoints so the static demo shows the same screens ----
  // Thin wrapper: same signature as localApiBase, adds the v1.1 parity routes.
  function localApi(path, opts) {
    const [p0, qs0] = String(path).split("?");
    const q0 = new URLSearchParams(qs0 || "");
    boot();
    const pp = p0.replace(/^\/api/, "");
    if (pp === "/me") return Promise.resolve({ user: null, auth_required: false,
      capabilities: { imports: false, auth: false, dpdp: false, watcher: false, static: true } });
    if (pp === "/capabilities") return Promise.resolve({ imports: false, auth: false, static: true, version: "1.1.0-static" });
    if (pp === "/grace-windows") {
      const asOf = q0.get("as_of") ? E.parse(q0.get("as_of")) : E.today();
      const out = [];
      E.CIRCULARS.forEach((c) => {
        if (c.status !== "live") { out.push({ ...c, kind: "note", days_left: null }); return; }
        Object.keys(c.until || {}).forEach((form) => {
          const d = E.parse(c.until[form]);
          out.push({ ref: c.ref, effect: c.effect, form, until: c.until[form],
            days_left: E.daysBetween(asOf, d), kind: "window", status: c.status });
        });
      });
      out.sort((a, b) => (a.days_left == null) - (b.days_left == null) || (a.days_left || 9999) - (b.days_left || 9999));
      return Promise.resolve({ as_of: E.iso(asOf), windows: out });
    }
    if (pp === "/tds/variance") {
      const fy = q0.get("fy") || "2025-26";
      const rows = S.clients.map((c) => {
        const credits = (S.tds_credits || []).filter((t) => t.client_id === c.id && t.fy === fy)
          .reduce((a, t) => a + t.amount, 0);
        const books = Number(c.tds_amount || 0);
        const diff = credits - books;
        return { client_id: c.id, client: c.name, fy, form_26as: Math.round(credits), books,
          variance: Math.round(diff), entries: (S.tds_credits || []).filter((t) => t.client_id === c.id && t.fy === fy).length,
          flag: Math.abs(diff) < 1 ? "match" : diff > 0 ? "credit_not_booked" : "booked_not_credited" };
      });
      return Promise.resolve({ rows, fy, summary: {
        clients: rows.length,
        at_risk: rows.filter((r) => r.variance < 0).reduce((a, r) => a + r.variance, 0),
        unclaimed: rows.filter((r) => r.variance > 0).reduce((a, r) => a + r.variance, 0) } });
    }
    let m;
    if ((m = pp.match(/^\/portal\/([^/]+)\/simulate\/(\d+)$/))) {
      const cid = m[1].split(".")[0];
      const o = S.obligations.find((x) => x.id === Number(m[2]) && String(x.client_id) === String(cid));
      if (!o) return Promise.reject(new Error("not found"));
      const start = E.parse(q0.get("from") || E.iso(E.today()));
      const points = [];
      for (let i = 0; i <= 90; i += 5) {
        const day = E.addDays(start, i);
        const pen = E.computePenalty(o, day);
        points.push({ date: E.iso(day), penalty: pen.amount, basis: pen.basis });
      }
      return Promise.resolve({ id: o.id, form: o.form, due_date: o.due_date, points });
    }
    if ((m = pp.match(/^\/portal\/([^/]+)\/documents\/(\d+)\/submit$/))) {
      const cid = m[1].split(".")[0];
      const doc = S.documents.find((x) => x.id === Number(m[2]) && String(x.client_id) === String(cid));
      if (!doc) return Promise.reject(new Error("not found"));
      const body = opts.body ? JSON.parse(opts.body) : {};
      doc.status = "received";
      doc.uploaded_filename = body.filename || "portal-submitted";
      doc.uploaded_at = today();
      const c = clientOf(cid) || {};
      logRow("document", `${c.name}: ${doc.title} submitted via portal (${doc.uploaded_filename})`);
      save();
      return Promise.resolve({ id: doc.id, status: "received", uploaded_filename: doc.uploaded_filename });
    }
    if ((m = pp.match(/^\/obligations\/(\d+)\/simulate$/))) {
      const o = S.obligations.find((x) => x.id === Number(m[1]));
      if (!o) return Promise.reject(new Error("not found"));
      const start = E.parse(q0.get("from") || E.iso(E.today()));
      const points = [];
      for (let i = 0; i <= 90; i += 5) {
        const day = E.addDays(start, i);
        const pen = E.computePenalty(o, day);
        points.push({ date: E.iso(day), penalty: pen.amount, basis: pen.basis });
      }
      return Promise.resolve({ id: o.id, form: o.form, due_date: o.due_date, points });
    }
    if (pp === "/obligations/bulk-file") {
      const body = JSON.parse(opts.body || "{}");
      let crystallised = 0, filed = 0;
      const filedOn = body.filed_on || E.iso(E.today());
      (body.ids || []).forEach((id) => {
        const o = S.obligations.find((x) => x.id === Number(id));
        if (!o) return;
        const pen = E.computePenalty(o, E.parse(filedOn));
        crystallised += pen.amount;
        o.status = "filed"; o.filed_on = filedOn;
        filed++;
      });
      logRow("filed", `Bulk filing: ${filed} filings marked on ${filedOn} - Rs ${crystallised.toLocaleString("en-IN")} penalty crystallised`);
      save();
      return Promise.resolve({ filed, penalty_crystallised: crystallised, results: [] });
    }
    if (pp === "/notices" && opts.method === "POST") {
      const body = JSON.parse(opts.body || "{}");
      if (!body.client_id || !body.ref) return Promise.reject(new Error("client_id and ref required"));
      const n = { id: nextId(), client_id: Number(body.client_id), ref: body.ref, authority: body.authority || "",
        notice_type: body.notice_type || "", received_on: body.received_on || today(),
        reply_due: body.reply_due || null, status: "open", risk_amount: Number(body.risk_amount || 0) };
      S.notices.push(n);
      const c = clientOf(n.client_id) || {};
      logRow("notice", `Notice logged: ${n.ref} (${c.name || n.client_id}) - reply due ${n.reply_due || "unset"}`);
      save();
      return Promise.resolve({ id: n.id });
    }
    if (pp === "/circulars/tasks") return Promise.resolve([]);
    if ((m = pp.match(/^\/clients\/(\d+)\/directors$/)) && (!opts.method || opts.method === "GET")) {
      return Promise.resolve((S.directors || []).filter((d) => d.client_id === Number(m[1])));
    }
    if ((m = pp.match(/^\/clients\/(\d+)\/directors$/)) && opts.method === "POST") {
      const cid = Number(m[1]);
      const body = JSON.parse(opts.body || "{}");
      if (!body.name) return Promise.reject(new Error("name required"));
      S.directors = S.directors || [];
      const dr = { id: nextId(), client_id: cid, name: body.name, din: body.din || "",
        last_kyc_fy: body.last_kyc_fy || "", din_active: body.din_active === 0 ? 0 : 1 };
      S.directors.push(dr);
      const n = syncClient(cid, ["2025-26", "2024-25"]);
      logRow("director", `Director added: ${dr.name} (${dr.din}) - ${n} due dates recomputed`);
      save();
      return Promise.resolve({ id: dr.id, recomputed: n });
    }
    if ((m = pp.match(/^\/directors\/(\d+)$/)) && opts.method === "PATCH") {
      const did = Number(m[1]);
      const dr = (S.directors || []).find((d) => d.id === did);
      if (!dr) return Promise.reject(new Error("not found"));
      const body = JSON.parse(opts.body || "{}");
      ["name", "din", "last_kyc_fy", "din_active"].forEach((f) => { if (f in body) dr[f] = body[f]; });
      const n = syncClient(dr.client_id, ["2025-26", "2024-25"]);
      logRow("director", `Director #${did} updated - ${n} recomputed`);
      save();
      return Promise.resolve({ id: did, recomputed: n });
    }
    if ((m = pp.match(/^\/clients\/(\d+)\/history$/))) {
      const cid = m[1];
      const c = clientOf(cid);
      return Promise.resolve(S.activity.filter((a) => String(a.message || "").includes(c ? c.name : cid)));
    }
    if ((m = pp.match(/^\/clients\/(\d+)\/export$/))) {
      const cid = Number(m[1]);
      const c = clientOf(cid);
      if (!c) return Promise.reject(new Error("not found"));
      return Promise.resolve({
        exported_at: new Date().toISOString().slice(0, 19),
        notice_version: "DPDP-1.0",
        client: c,
        obligations: S.obligations.filter((o) => o.client_id === cid),
        documents: S.documents.filter((d) => d.client_id === cid),
        notices: S.notices.filter((n) => n.client_id === cid),
        invoices: S.invoices.filter((i) => i.client_id === cid),
        directors: (S.directors || []).filter((d) => d.client_id === cid),
      });
    }
    if ((m = pp.match(/^\/clients\/(\d+)\/consent$/))) {
      const cid = Number(m[1]);
      S.consents = S.consents || [];
      if (opts.method === "POST") {
        const body = JSON.parse(opts.body || "{}");
        const row = { id: nextId(), client_id: cid, notice_version: body.notice_version || "DPDP-1.0",
          purpose: body.purpose || "compliance services", accepted_at: today(), accepted_by: body.accepted_by || "client" };
        S.consents.unshift(row);
        logRow("dpdp", `Consent recorded for client #${cid} (${row.notice_version})`);
        save();
        return Promise.resolve({ id: row.id });
      }
      return Promise.resolve(S.consents.filter((x) => x.client_id === cid));
    }
    return localApiBase(path, opts);
  }
  localApi.resetLocal = () => { localStorage.removeItem(KEY); S = null; boot(); };
  global.localApi = localApi;
})(window);
