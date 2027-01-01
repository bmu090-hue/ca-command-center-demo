/* Trigger-based compliance engine - browser port of app/engine.py + app/rules.py.
   Same rules, same numbers as the server build. Pure functions, `asOf` driven. */
(function (global) {
  "use strict";

  // ---------------------------------------------------------------- date utils
  const DAY = 86400000;
  const D = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
  const parse = (s) => {
    if (!s) return null;
    if (s instanceof Date) return s;
    const [y, m, d] = String(s).slice(0, 10).split("-").map(Number);
    return D(y, m, d);
  };
  const iso = (d) => (d ? d.toISOString().slice(0, 10) : null);
  const addDays = (d, n) => new Date(d.getTime() + n * DAY);
  const daysBetween = (a, b) => Math.round((b.getTime() - a.getTime()) / DAY);
  const addMonths = (base, months) => {
    const m0 = base.getUTCMonth() + months;
    const y = base.getUTCFullYear() + Math.floor(m0 / 12);
    const m = ((m0 % 12) + 12) % 12;
    const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return D(y, m + 1, Math.min(base.getUTCDate(), lastDay));
  };
  const today = () => {
    const n = new Date();
    return D(n.getFullYear(), n.getMonth() + 1, n.getDate());
  };
  const fyEndDate = (fy) => {
    const start = Number(String(fy).split("-")[0]);
    return D(start + 1, 3, 31);
  };
  const fyStartDate = (fy) => {
    const start = Number(String(fy).split("-")[0]);
    return D(start, 4, 1);
  };
  const fyForDate = (d) => {
    const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
    return `${y}-${String(y + 1).slice(2)}`;
  };
  const monthKey = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

  // ------------------------------------------------------------- rules (rates)
  const RULES = {
    AGM_MONTHS_AFTER_FY_END: 6,
    FIRST_AGM_MONTHS_AFTER_FY_END: 9,
    AOC4_DAYS_AFTER_AGM: 30,
    OPC_AOC4_DAYS_AFTER_FY_END: 180,
    MGT7_DAYS_AFTER_AGM: 60,
    ADT1_DAYS_AFTER_AGM: 15,
    MCA_PER_DAY: 100,
    MULTIPLIER_SLABS: [[15, 1], [30, 2], [60, 4], [90, 6], [180, 10], [Infinity, 12]],
    NORMAL_FEE_BY_AUTH_CAPITAL: [[100000, 200], [500000, 300], [2500000, 400], [10000000, 500], [Infinity, 600]],
    DIR3_KYC_FLAT_FEE: 5000,
    DIR3_KYC_CHANGE_FEE: 500,   // rule 12A(2): per change intimation
    DIR3_KYC_TRIENNIAL: 3,
    SEC_271B_RATE: 0.005,
    SEC_271B_CAP: 150000,
    SEC_234F_LOW: 1000,
    SEC_234F_HIGH: 5000,
    GST_LATE_FEE_PER_DAY: 50,
    GST_NIL_CAP: 500,
    GST_CAP_BY_TURNOVER: [[1.5, 2000], [5, 5000], [Infinity, 10000]],
    GSTR9_BANDS: [[2, null, null], [5, 50, 0.0004], [20, 100, 0.0004], [Infinity, 200, 0.005]],
    TDS_LATE_FEE_PER_DAY: 200,
    GST_QRMP_DUE: { "GSTR-1": 13, "GSTR-3B": 22 },
    // Dual-Act: the Income-tax Act, 2025 governs tax years from FY 2026-27 (s.536 savings
    // keep FY 2025-26 and earlier on the 1961 Act).
    ITA_2025_FROM_FY: 2026,
    ITA_SECTIONS: { "44AB": "63", "271B": "428(c)", "234F": "428", "234A": "423",
      "234B": "424", "234C": "425", "211": "408", "403": "403", "200": "397(3)",
      "201": "398", "234E": "427", "192": "392", "194": "393", "206C": "394", "263": "263" },
    SEC_428C_SHORT: 75000,
    SEC_428C_LONG: 150000,
    TDS_FORMS_2025: { "24Q": "138", "26Q": "140", "27Q": "144", "27EQ": "143" },
  };

  // ---------------------------------------------------------------- states (QRMP split)
  // GSTR-3B for a quarter is due on the 22nd in group X and the 24th in group Y: a closed,
  // published list, so it lives here as data. Asserted by tests/test_rules_fiscal.py and
  // tools/parity_check.py (both engines, every state).
  const QRMP_GROUP_22 = ["Chhattisgarh", "Madhya Pradesh", "Gujarat", "Maharashtra", "Karnataka",
    "Goa", "Kerala", "Tamil Nadu", "Telangana", "Andhra Pradesh", "Puducherry",
    "Andaman and Nicobar Islands", "Lakshadweep", "Dadra and Nagar Haveli and Daman and Diu"];
  const QRMP_GROUP_24 = ["Himachal Pradesh", "Punjab", "Uttarakhand", "Haryana", "Rajasthan",
    "Uttar Pradesh", "Bihar", "Sikkim", "Arunachal Pradesh", "Nagaland", "Manipur", "Mizoram",
    "Tripura", "Meghalaya", "Assam", "West Bengal", "Jharkhand", "Odisha", "Jammu and Kashmir",
    "Ladakh", "Chandigarh", "Delhi"];
  const STATE_ALIASES = { CG: "Chhattisgarh", CT: "Chhattisgarh", MP: "Madhya Pradesh", GJ: "Gujarat",
    MH: "Maharashtra", KA: "Karnataka", GA: "Goa", KL: "Kerala", TN: "Tamil Nadu", TS: "Telangana",
    TG: "Telangana", AP: "Andhra Pradesh", PY: "Puducherry", AN: "Andaman and Nicobar Islands",
    LD: "Lakshadweep", DD: "Dadra and Nagar Haveli and Daman and Diu",
    DN: "Dadra and Nagar Haveli and Daman and Diu", DNH: "Dadra and Nagar Haveli and Daman and Diu",
    HP: "Himachal Pradesh", PB: "Punjab", UK: "Uttarakhand", UA: "Uttarakhand", HR: "Haryana",
    RJ: "Rajasthan", UP: "Uttar Pradesh", BR: "Bihar", SK: "Sikkim", AR: "Arunachal Pradesh",
    NL: "Nagaland", MN: "Manipur", MZ: "Mizoram", TR: "Tripura", ML: "Meghalaya", AS: "Assam",
    WB: "West Bengal", JH: "Jharkhand", OD: "Odisha", OR: "Odisha", JK: "Jammu and Kashmir",
    LA: "Ladakh", CH: "Chandigarh", DL: "Delhi", "DELHI (NCT)": "Delhi", "NCT OF DELHI": "Delhi",
    ORISSA: "Odisha", PONDICHERRY: "Puducherry", UTTARANCHAL: "Uttarakhand" };
  const GROUP_24 = {};
  QRMP_GROUP_24.forEach((x) => { GROUP_24[x.toLowerCase()] = 1; });
  const normaliseState = (state) => {
    const s = String(state == null ? "" : state).trim().replace(/\s+/g, " ").toUpperCase();
    if (!s) return "";
    if (STATE_ALIASES[s]) return STATE_ALIASES[s];
    return s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
  };
  const qrmpGstr3bDay = (state) =>
    GROUP_24[normaliseState(state).toLowerCase()] ? 24 : RULES.GST_QRMP_DUE["GSTR-3B"];

  // ------------------------------------------------------------ Dual-Act (1961 vs 2025)
  const isIta2025 = (fy) => Number(String(fy).split("-")[0]) >= RULES.ITA_2025_FROM_FY;
  const itAct = (fy) => (isIta2025(fy) ? "Income-tax Act, 2025" : "Income-tax Act, 1961");
  const itSection = (old, fy, prefix = "s.") => {
    if (!isIta2025(fy)) return `${prefix}${old}`;
    const nw = RULES.ITA_SECTIONS[old];
    if (!nw) return `${prefix}${old} (1961 numbering - 2025 mapping pending CA sign-off)`;
    if (nw === old) return `${prefix}${nw}`;
    return `${prefix}${nw} (${old} in the 1961 Act)`;
  };
  const tdsForm = (oldForm, fy) =>
    isIta2025(fy) ? (RULES.TDS_FORMS_2025[oldForm] || oldForm) : oldForm;

  const CIRCULARS = [
    { ref: "General Circular 05/2026 dt 24-Oct-2026", status: "live",
      effect: "AOC-4 for FY 2025-26 filable up to 31-Dec-2026 without additional fee; MGT-7 / MGT-7A up to 31-Jan-2027. Does NOT extend the AGM date.",
      forms: ["AOC-4", "MGT-7"], fy: "2025-26",
      until: { "AOC-4": "2026-12-31", "MGT-7": "2027-01-31" } },
    { ref: "Companies Compliance Facilitation Scheme 2026 (GC 01/2026)", status: "expired",
      effect: "Overdue AOC-4 / MGT-7 / ADT-1 of earlier years at 10% of the additional fee. Window closed 15-Sep-2026.",
      forms: ["AOC-4", "MGT-7", "ADT-1"], fy: "*", until: {} },
    { ref: "57th GST Council (8-Oct-2026) - recommendation only", status: "proposed",
      effect: "Late-fee waiver for s.39(1) returns up to Rs 5 cr turnover if filed within the month of the due date. NOT yet notified.",
      forms: ["GSTR-3B"], fy: "*", until: {} },
    { ref: "Notification 15/2025-CT dt 17-Sep-2025", status: "live",
      effect: "GSTR-9 not required where aggregate turnover is up to Rs 2 crore (FY 2024-25 onwards).",
      forms: ["GSTR-9"], fy: "*", until: {} },
    { ref: "IMS mandatory - Phase 3 (Oct-2026)", status: "live",
      effect: "Invoice Management System actions (Accept / Reject / Pending) must be completed before GSTR-3B.",
      forms: ["GSTR-3B"], fy: "*", until: {} },
  ];

  const BASIS = {
    "AOC-4": { act: "Companies Act, 2013", trigger: "AGM date (board fixes it; outer limit 30 Sep)",
      due: "AGM + 30 days (s.137(1)); OPC: 180 days from FY end",
      penalty: "Rs 100/day, no upper limit (first proviso to s.403)",
      note: "Runs per form from the day after the due date until the SRN is generated. s.137(3) adjudication is a separate liability." },
    "MGT-7": { act: "Companies Act, 2013", trigger: "AGM date", due: "AGM + 60 days (s.92(4))",
      penalty: "Rs 100/day, no upper limit",
      note: "Small company / OPC files MGT-7A, same timeline. s.92(5) penalty is separate." },
    "ADT-1": { act: "Companies Act, 2013", trigger: "AGM (or board meeting) appointing the auditor",
      due: "Appointment + 15 days (s.139(1))",
      penalty: "Multiple of normal fee: 1x up to 15 days, then 2x / 4x / 6x / 10x / 12x - NOT per day",
      note: "Most mis-quoted penalty in practice: a 20-day delay costs the same as a 29-day delay." },
    "DPT-3": { act: "Companies Act, 2013", trigger: "Loans / deposits outstanding", due: "30 June",
      penalty: "Multiple of normal fee (slab table)",
      note: "One-time return for FY + director's report annexure." },
    "DIR-3 KYC": { act: "Companies (Appointment and Qualification of Directors) Rules, 2014",
      trigger: "Triennial cycle per director (rule 12A, w.e.f. 31 Mar 2026)", due: "30 June of the third financial year",
      penalty: "Rs 5,000 flat per DIN", note: "DIN is deactivated until paid - blocks every other filing." },
    "MSME-1": { act: "Companies Act, 2013", trigger: "Payments outstanding to MSME suppliers > 45 days",
      due: "30 April and 31 October", penalty: "No filing fee; s.405(4) penalty on default",
      note: "No fee, so treated as a non-event - and then missed." },
    "MGT-14": { act: "Companies Act, 2013", trigger: "Board / general meeting resolution", due: "Resolution + 30 days",
      penalty: "Multiple of normal fee", note: "Auditor appointment is exempt under s.179(3) proviso." },
    "ITR": { act: "Income-tax Act, 1961", trigger: "Year end / audit status",
      due: "31 October (audit), 31 July (non-audit), 30 November (TP)",
      penalty: "s.234F Rs 1,000 / Rs 5,000 + s.234A interest 1%/month",
      note: "CBDT extensions are circular-driven - the due date is data, not a constant." },
    "TAX AUDIT": { act: "Income-tax Act, 1961", trigger: "Turnover threshold (s.44AB)", due: "30 September",
      penalty: "s.271B: 0.5% of turnover, capped Rs 1,50,000",
      note: "Turnover-based, so exposure scales with the client." },
    "GSTR-1": { act: "CGST Act, 2017", trigger: "Tax period", due: "11th of next month (13th QRMP)",
      penalty: "Rs 50/day (Rs 20 nil), cap Rs 2,000 / 5,000 / 10,000 by turnover",
      note: "Late GSTR-1 blocks the customer's ITC - the fee is the smaller cost." },
    "GSTR-3B": { act: "CGST Act, 2017", trigger: "Tax period", due: "20th of next month (22nd/24th QRMP)",
      penalty: "Rs 50/day (Rs 20 nil), turnover cap, + 18% p.a. interest on cash-paid tax",
      note: "Interest is the real exposure - late fee is capped, interest is not." },
    "GSTR-9": { act: "CGST Act, 2017", trigger: "Financial year (turnover > Rs 2 crore)", due: "31 December after FY end",
      penalty: "Rs 50 / 100 / 200 per day, cap 0.04% (0.5% above Rs 20 cr) of state turnover",
      note: "Not required at all up to Rs 2 crore (N/N 15/2025-CT)." },
    "TDS": { act: "Income-tax Act, 1961", trigger: "Quarter end", due: "24Q / 26Q: 31 Jul, 31 Oct, 31 Jan, 31 May",
      penalty: "s.234E Rs 200/day, capped at the TDS amount; plus s.271H",
      note: "The cap means the fee equals the tax." },
    "Form 11": { act: "Limited Liability Partnership Act, 2008", trigger: "Financial year end (31 March)",
      due: "30 May (60 days from FY end, s.35)", penalty: "Rs 100/day, no upper limit (Rule 24, LLP Rules)",
      note: "Mandatory annual return for all LLPs regardless of turnover." },
    "Form 8": { act: "Limited Liability Partnership Act, 2008", trigger: "Financial year end (31 March)",
      due: "30 October (30 days from 6 months of FY end, s.34)", penalty: "Rs 100/day, no upper limit (Rule 24, LLP Rules)",
      note: "Statement of Account & Solvency. Audit required if turnover > Rs 40 lakh or contribution > Rs 25 lakh." },
  };

  const normalFeeFor = (authCapital) => {
    for (const [cap, fee] of RULES.NORMAL_FEE_BY_AUTH_CAPITAL) if (authCapital <= cap) return fee;
    return 600;
  };
  const multiplierForDelay = (days) => {
    for (const [bound, mult] of RULES.MULTIPLIER_SLABS) if (days <= bound) return mult;
    return 12;
  };
  const gstCapForTurnover = (cr, nilReturn) => {
    if (nilReturn) return RULES.GST_NIL_CAP;
    for (const [bound, cap] of RULES.GST_CAP_BY_TURNOVER) if (cr <= bound) return cap;
    return 10000;
  };
  const gstr9Band = (cr) => {
    for (const [bound, perDay, capFrac] of RULES.GSTR9_BANDS) if (cr <= bound) return [perDay, capFrac];
    return [200, 0.005];
  };
  const waiverFor = (form, fy) => {
    for (const c of CIRCULARS) {
      if (c.status !== "live" || !c.until[form]) continue;
      if (c.fy !== fy && c.fy !== "*") continue;
      if (parse(c.until[form]) >= D(2026, 1, 1)) return [c.until[form], c.ref];
    }
    return null;
  };

  // ------------------------------------------------------- obligation creation
  function generateObligations(client, fy) {
    const rows = [];
    const etype = client.entity_type;
    const fye = fyEndDate(fy);
    const turnoverCr = Number(client.turnover_cr || 0);
    const prevCr = Number(client.prev_turnover_cr || turnoverCr);
    const auditRequired = !!client.audit_required;
    let agm = client.agm_date ? parse(client.agm_date) : addMonths(fye, RULES.AGM_MONTHS_AFTER_FY_END);
    if (client.first_fy === fy) agm = addMonths(fye, RULES.FIRST_AGM_MONTHS_AFTER_FY_END);
    const agmTrigger = client.agm_date ? "AGM held (logged)" : "AGM statutory outer limit";

    const push = (form, title, act, period, trigger, due, spec, waiver, notes) => rows.push({
      form, title, act, period, trigger_ref: trigger, due_date: iso(due),
      penalty_spec: spec, waiver_until: waiver ? waiver[0] : null,
      waiver_ref: waiver ? waiver[1] : null, status: "pending", filed_on: null, notes: notes || "",
    });

    if (["pvt_ltd", "opc"].includes(etype)) {
      if (etype === "opc") {
        push("AOC-4", "Financial statements", "Companies Act, 2013", fy,
          "FY end + 180 days (OPC, s.137(1) proviso)",
          addDays(fye, RULES.OPC_AOC4_DAYS_AFTER_FY_END),
          { type: "per_day", rate: RULES.MCA_PER_DAY, cap: null }, waiverFor("AOC-4", fy));
      } else {
        push("AOC-4", "Financial statements", "Companies Act, 2013", fy,
          `${agmTrigger} ${iso(agm)} + 30 days`, addDays(agm, RULES.AOC4_DAYS_AFTER_AGM),
          { type: "per_day", rate: RULES.MCA_PER_DAY, cap: null }, waiverFor("AOC-4", fy));
      }
      const mgtForm = etype === "opc" || prevCr <= 4 ? "MGT-7A" : "MGT-7";
      push(mgtForm, "Annual return", "Companies Act, 2013", fy,
        `${agmTrigger} ${iso(agm)} + 60 days`, addDays(agm, RULES.MGT7_DAYS_AFTER_AGM),
        { type: "per_day", rate: RULES.MCA_PER_DAY, cap: null }, waiverFor("MGT-7", fy));
      push("ADT-1", "Auditor appointment (ADT-1)", "Companies Act, 2013", fy,
        `${agmTrigger} ${iso(agm)} + 15 days`, addDays(agm, RULES.ADT1_DAYS_AFTER_AGM),
        { type: "multiplier", normal_fee: normalFeeFor(Number(client.auth_capital || 1000000)) });

      if (client.has_loans) {
        push("DPT-3", "Return of deposits / exempt loans", "Companies Act, 2013", fy,
          "Loans outstanding as at FY end", D(fye.getUTCFullYear(), 6, 30),
          { type: "multiplier", normal_fee: 300 });
      }
      if (client.msme_applicable) {
        push("MSME-1", "Half-yearly return (Apr-Sep)", "Companies Act, 2013", `${fy} (Apr-Sep)`, "MSME dues > 45 days",
          D(fye.getUTCFullYear() - 1, 10, 31), { type: "none" });
        push("MSME-1", "Half-yearly return (Oct-Mar)", "Companies Act, 2013", `${fy} (Oct-Mar)`, "MSME dues > 45 days",
          D(fye.getUTCFullYear(), 4, 30), { type: "none" });
      }
    } else if (etype === "llp") {
      push("Form 11", "LLP Annual Return", "LLP Act, 2008", fy,
        `FY end ${iso(fye)} + 60 days (s.35)`, D(fye.getUTCFullYear(), 5, 30),
        { type: "per_day", rate: RULES.MCA_PER_DAY, cap: null });
      push("Form 8", "Statement of Account & Solvency", "LLP Act, 2008", fy,
        `FY end ${iso(fye)} + 7 months (s.34)`, D(fye.getUTCFullYear(), 10, 30),
        { type: "per_day", rate: RULES.MCA_PER_DAY, cap: null });
    }

    if (["pvt_ltd", "opc", "llp"].includes(etype)) {
      // ---- DIR-3 KYC (rule 12A, substituted w.e.f. 31-Mar-2026) ----
      // File by 30 June after every THIRD consecutive financial year: a director who filed
      // for FY 2025-26 is next due 30-Jun-2028 (not 2029) and must not reappear every year
      // after that. No KYC on record, or a deactivated DIN, is due NOW.
      const fyStart = Number(String(fy).split("-")[0]);
      const directors = client.directors || [];
      if (directors.length) {
        for (const dr of directors) {
          const lastKyc = dr.last_kyc_fy;
          const dinActive = (dr.din_active === 0 || dr.din_active === false) ? 0 : 1;
          const who = `Director KYC - ${dr.name || "Director"}`;
          const period = `DIN ${dr.din || dr.id}`;
          if (!dinActive) {
            push("DIR-3 KYC", who, "Companies Act, 2013", period,
              "Rule 12A - DIN deactivated (no KYC on record)", D(fyStart, 4, 1),
              { type: "flat", amount: RULES.DIR3_KYC_FLAT_FEE }, null,
              "DIN DEACTIVATED - no e-form of this company can be signed until KYC is filed with the Rs 5,000 fee");
          } else if (lastKyc) {
            const dueYear = Number(String(lastKyc).split("-")[0]) + RULES.DIR3_KYC_TRIENNIAL;
            if (fyStart === dueYear) {
              push("DIR-3 KYC", who, "Companies Act, 2013", period,
                `Triennial cycle - last filed ${lastKyc} (rule 12A(1))`, D(dueYear, 6, 30),
                { type: "flat", amount: RULES.DIR3_KYC_FLAT_FEE }, null,
                "Nil fee if filed by 30-Jun; Rs 5,000 is the late fee (G.S.R. 300(E)). Cycle base year is not named in rule 12A(1) - verify this DIN's date on the MCA portal");
            } else if (dueYear < fyStart) {
              push("DIR-3 KYC", who, "Companies Act, 2013", period,
                `Triennial cycle lapsed in FY ${dueYear}-${String(dueYear + 1).slice(2)} - last filed ${lastKyc} (rule 12A(1))`,
                D(fyStart, 4, 1), { type: "flat", amount: RULES.DIR3_KYC_FLAT_FEE }, null,
                "Already overdue - file DIR-3 KYC Web now; the DIN may be deactivated");
            }
          } else {
            push("DIR-3 KYC", who, "Companies Act, 2013", period,
              "Rule 12A - no KYC filing on record", D(fyStart, 4, 1),
              { type: "flat", amount: RULES.DIR3_KYC_FLAT_FEE }, null,
              "No DIR-3 KYC on record - file now; the DIN is treated as deactivated");
          }
          // rule 12A(2): 30-day intimation on a change of mobile / email / address, Rs 500
          if (dr.details_changed_on) {
            const ch = parse(dr.details_changed_on);
            if (ch && ch >= fyStartDate(fy) && ch <= fyEndDate(fy)) {
              push("DIR-3 KYC", `Director KYC - change intimation (${dr.name || "Director"})`,
                "Companies Act, 2013", period,
                "Rule 12A(2) - 30 days from change of mobile / email / address",
                addDays(ch, 30), { type: "flat", amount: RULES.DIR3_KYC_CHANGE_FEE }, null,
                `Particulars changed on ${iso(ch)}; Rs 500 per intimation`);
            }
          }
        }
      } else {
        const lastKyc = client.last_kyc_fy;
        const dueYear = lastKyc ? Number(String(lastKyc).split("-")[0]) + RULES.DIR3_KYC_TRIENNIAL : null;
        if (dueYear === null || fyStart === dueYear) {
          push("DIR-3 KYC", "Director KYC (triennial)", "Companies Act, 2013", fy,
            `Triennial cycle (last filed ${lastKyc || "unknown"}), rule 12A(1)`,
            dueYear ? D(dueYear, 6, 30) : D(fyStart, 4, 1),
            { type: "flat", amount: RULES.DIR3_KYC_FLAT_FEE });
        }
      }
    }

    const itActName = itAct(fy);
    const ita = isIta2025(fy);
    if (auditRequired) {
      push("ITR", "Income tax return (audit case)", itActName, fy,
        `${itSection("263", fy)}: FY end + audit applicability`,
        D(fye.getUTCFullYear(), 10, 31),
        { type: "flat", amount: RULES.SEC_234F_HIGH, secondary: { type: "interest_234a" } }, null,
        `${itSection("234A", fy)} interest on unpaid tax. ` +
        (ita ? "File Form 26 (audit report) a month earlier - 30-09-2027."
             : "CBDT extension is circular-driven; verify before relying."));
      push("TAX AUDIT",
        ita ? "Tax audit report (Form 26)" : "Tax audit report 3CA/3CB-3CD",
        itActName, fy, `${itSection("44AB", fy)}: turnover threshold`,
        D(fye.getUTCFullYear(), 9, 30),
        ita ? { type: "flat", amount: RULES.SEC_428C_LONG }
            : { type: "percent_turnover", rate: RULES.SEC_271B_RATE, cap: RULES.SEC_271B_CAP,
                turnover: turnoverCr * 1e7 },
        null,
        ita ? "Rule 47 / Form 26 replaces 3CA-3CB-3CD for tax year 2026-27. " +
              "s.428(c): Rs 75,000 if late up to one month, Rs 1,50,000 if longer."
            : "");
    } else {
      push("ITR", "Income tax return", itActName, fy, `${itSection("263", fy)}: FY end`,
        D(fye.getUTCFullYear(), 7, 31),
        { type: "flat", amount: RULES.SEC_234F_LOW }, null,
        ita ? "Non-audit business/professional income moves to 31-08-2027 " +
              "under s.263(1) of the 2025 Act - confirm the head before filing."
            : "");
    }

    if (client.tds_applicable) {
      const tdsCap = client.tds_amount == null ? null : Number(client.tds_amount);
      const forms = `${tdsForm("24Q", fy)}/${tdsForm("26Q", fy)}`;
      [["Q1", D(fye.getUTCFullYear() - 1, 7, 31)], ["Q2", D(fye.getUTCFullYear() - 1, 10, 31)],
       ["Q3", D(fye.getUTCFullYear(), 1, 31)], ["Q4", D(fye.getUTCFullYear(), 5, 31)]]
        .forEach(([q, due]) => push("TDS", `TDS statement ${forms} (${q})`, itActName, `${fy} ${q}`,
          `Quarter end - ${itSection("200", fy)}`, due,
          { type: "per_day", rate: RULES.TDS_LATE_FEE_PER_DAY, cap: tdsCap }, null,
          `Late fee ${itSection("234E", fy)}`));
      if (client.tds_monthly_challan) {
        for (let i = 0; i < 12; i++) {
          const m = addMonths(fyStartDate(fy), i);
          const due = m.getUTCMonth() === 2 ? D(m.getUTCFullYear(), 4, 30) : (() => { const nm = addMonths(m, 1); return D(nm.getUTCFullYear(), nm.getUTCMonth() + 1, RULES.TDS_CHALLAN_DUE_DAY); })();
          push("TDS CHALLAN", "TDS deposit challan (Form 281)", itActName, monthKey(m),
            `Monthly deduction - ${itSection("200", fy)}`, due, { type: "none" }, null,
            `${itSection("201", fy)}: 1.5% per month interest on late deposit`);
        }
      }
    }

    if (client.advance_tax_applicable) {
      const fyStartYear = Number(String(fy).split("-")[0]);
      for (const [q, mon, day, pct] of RULES.ADVANCE_TAX_INSTALMENTS) {
        const yr = mon >= 4 ? fyStartYear : fyStartYear + 1;
        push("ADVANCE TAX", `Advance tax ${q} (${pct}% cumulative)`, itActName, `${fy} ${q}`,
          `${itSection("211", fy)} instalment (${pct}%)`, D(yr, mon, day), { type: "none" }, null,
          `${itSection("234C", fy)} interest 1%/month on deferment`);
      }
    }

    const scheme = client.gst_scheme || "none";
    if (scheme === "monthly" || scheme === "qrmp") {
      const nilGst = !!client.nil_gst;
      const gstRate = nilGst ? RULES.GST_NIL_LATE_FEE_PER_DAY : RULES.GST_LATE_FEE_PER_DAY;
      const cap = gstCapForTurnover(prevCr, nilGst);
      const g3bQrmpDay = qrmpGstr3bDay(client.state);
      const months = [];
      for (let i = 0; i < 12; i++) months.push(addMonths(fyStartDate(fy), i));
      const targets = scheme === "qrmp" ? months.filter((_, i) => i % 3 === 2) : months;
      for (const m of targets) {
        const nm = addMonths(m, 1);
        const d1 = scheme === "qrmp" ? D(nm.getUTCFullYear(), nm.getUTCMonth() + 1, RULES.GST_QRMP_DUE["GSTR-1"]) : D(nm.getUTCFullYear(), nm.getUTCMonth() + 1, 11);
        const d3 = scheme === "qrmp" ? D(nm.getUTCFullYear(), nm.getUTCMonth() + 1, g3bQrmpDay) : D(nm.getUTCFullYear(), nm.getUTCMonth() + 1, 20);
        const period = scheme === "qrmp" ? `${monthKey(m)} (Q)` : monthKey(m);
        push("GSTR-1", "Outward supplies", "CGST Act, 2017", period, "Tax period end", d1,
          { type: "per_day", rate: gstRate, cap });
        push("GSTR-3B", "Monthly return + payment", "CGST Act, 2017", period, "Tax period end", d3,
          { type: "per_day", rate: gstRate, cap });
      }
      const [perDay, capFrac] = gstr9Band(turnoverCr);
      if (perDay) {
        push("GSTR-9", "Annual return", "CGST Act, 2017", fy, "Financial year",
          D(fye.getUTCFullYear(), 12, 31),
          { type: "per_day", rate: perDay, cap: capFrac ? Math.round(capFrac * turnoverCr * 1e7) : null });
      }
    }
    // manual overrides win over the rule engine
    (client.overrides || []).forEach((ov) => rows.forEach((r) => {
      if (r.form === ov.form && (!ov.period || ov.period === r.period)) {
        if (ov.due_date) r.due_date = ov.due_date;
        if (ov.status === "na") r.status = "na";
      }
    }));
    return rows;
  }

  // ------------------------------------------------------------- penalty engine
  function computePenalty(ob, asOf) {
    const due = parse(ob.due_date);
    const filed = ob.filed_on ? parse(ob.filed_on) : null;
    if (ob.status === "na") return { amount: 0, days_late: 0, status: "na", basis: "Marked not applicable" };
    if (filed && filed <= due) return { amount: 0, days_late: 0, status: "filed_ontime", basis: "Filed on time" };

    if (ob.waiver_until) {
      const wu = parse(ob.waiver_until);
      if ((filed || asOf) <= wu) {
        return { amount: 0, days_late: Math.max(0, daysBetween(due, filed || asOf)), status: "waived",
          basis: `Additional fee waived till ${iso(wu)} - ${ob.waiver_ref}`,
          waiver_until: iso(wu), days_to_waiver: daysBetween(asOf, wu) };
      }
    }
    const ref = filed || asOf;
    const days = daysBetween(due, ref);
    if (days <= 0) {
      if (filed) return { amount: 0, days_late: 0, status: "filed_ontime", basis: "Filed on time" };
      return { amount: 0, days_late: 0, status: "upcoming",
        basis: days < 0 ? `Not due yet (${-days}d remaining)` : "Due today" };
    }

    const spec = ob.penalty_spec || {};
    switch (spec.type) {
      case "none":
        return { amount: 0, days_late: days, status: "overdue", basis: ob.notes || "No filing fee" };
      case "per_day": {
        const gross = days * spec.rate;
        const cap = (spec.cap === undefined) ? null : spec.cap;
        // `cap === 0` is a REAL cap (fee cannot exceed zero); only null/undefined means "no limit"
        const amount = cap === null ? gross : Math.min(gross, cap);
        let basis = `${days} days x Rs ${spec.rate}/day`;
        if (cap === null) basis += ", no upper limit";
        else basis += gross > cap ? `, capped at Rs ${cap.toLocaleString("en-IN")}` : `, cap Rs ${cap.toLocaleString("en-IN")}`;
        return { amount, days_late: days, status: "overdue", basis };
      }
      case "multiplier": {
        const mult = multiplierForDelay(days);
        const nfee = spec.normal_fee;
        const bound = RULES.MULTIPLIER_SLABS.find(([, m]) => m === mult)[0];
        return { amount: mult * nfee, days_late: days, status: "overdue",
          basis: `${mult}x normal fee Rs ${nfee} (slab up to ${bound === Infinity ? "infinity" : bound} days)` };
      }
      case "flat":
        return { amount: spec.amount, days_late: days, status: "overdue",
          basis: `Flat Rs ${spec.amount.toLocaleString("en-IN")}` + (spec.secondary ? " + s.234A interest 1%/month on unpaid tax" : "") };
      case "percent_turnover": {
        const amount = Math.min(spec.rate * spec.turnover, spec.cap);
        return { amount: Math.round(amount), days_late: days, status: "overdue",
          basis: `0.5% of turnover Rs ${Math.round(spec.turnover).toLocaleString("en-IN")}, capped Rs ${spec.cap.toLocaleString("en-IN")}` };
      }
      default:
        return { amount: 0, days_late: days, status: "overdue", basis: "unknown rule" };
    }
  }

  const exposureProjection = (ob, asOf, horizon) =>
    ob.status === "filed" || ob.filed_on ? 0 : computePenalty(ob, addDays(asOf, horizon)).amount;

  function rag(ob, pen, asOf) {
    if (ob.status === "filed" || ob.status === "na") return "green";
    if (pen.amount > 0) return "red";
    const daysLeft = daysBetween(asOf, parse(ob.due_date));
    return daysLeft <= 15 ? "amber" : "green";
  }

  global.ENGINE = {
    D, parse, iso, addDays, addMonths, daysBetween, today, fyEndDate, fyStartDate, fyForDate, monthKey,
    RULES, CIRCULARS, BASIS, normalFeeFor, multiplierForDelay, gstCapForTurnover, gstr9Band,
    QRMP_GROUP_22, QRMP_GROUP_24, normaliseState, qrmpGstr3bDay,
    generateObligations, computePenalty, exposureProjection, rag,
  };
})(window);
