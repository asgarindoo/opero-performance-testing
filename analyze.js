// @ts-nocheck
"use strict";

const fs = require("fs");
const path = require("path");

const RESULTS_DIR = "./results";
const REPORT_DIR = "./report";
const GRAPHS_DIR = path.join(REPORT_DIR, "graphs");

[REPORT_DIR, GRAPHS_DIR].forEach(d => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

// math helpers
const safeAvg = arr => arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 0;
const safeMin = arr => arr.length ? Math.min(...arr) : 0;
const safeMax = arr => arr.length ? Math.max(...arr) : 0;
const safePct = (sorted, p) => {
  if (!sorted.length) return 0;
  return sorted[Math.min(Math.floor(sorted.length * p / 100), sorted.length - 1)];
};
const fmt = (v, dp = 3) => isFinite(v) ? +v.toFixed(dp) : 0;

// parse k6 ndjson
function parseK6NDJSON(file) {
  const rows = [];
  for (const line of fs.readFileSync(file, "utf-8").split("\n")) {
    const l = line.trim();
    if (!l) continue;
    try { rows.push(JSON.parse(l)); } catch { /* skip */ }
  }
  return rows;
}

function collectValues(rows, metric) {
  return rows
    .filter(r => r.type === "Point" && r.metric === metric && typeof r.data?.value === "number")
    .map(r => r.data.value);
}

function collectTimes(rows, metric) {
  return rows
    .filter(r => r.type === "Point" && r.metric === metric && r.data?.time)
    .map(r => new Date(r.data.time).getTime())
    .filter(t => isFinite(t));
}

// metrics
function calcThroughput(rows) {
  const reqPts = rows.filter(r => r.type === "Point" && r.metric === "http_reqs");
  const times = collectTimes(rows, "http_req_duration");
  if (!reqPts.length || times.length < 2) return 0;
  const dur = Math.max((Math.max(...times) - Math.min(...times)) / 1000, 1);
  return fmt(reqPts.length / dur, 4);
}

function calcErrorRate(rows) {
  const pts = rows.filter(r => r.type === "Point" && r.metric === "http_req_failed");
  if (!pts.length) return 0;
  return fmt((pts.filter(r => r.data?.value === true || r.data?.value === 1).length / pts.length) * 100, 4);
}

function subAvg(rows, metric) {
  return fmt(safeAvg(collectValues(rows, metric)), 3);
}

function extractAll(rows) {
  const dur = collectValues(rows, "http_req_duration").sort((a, b) => a - b);
  const iter = collectValues(rows, "iteration_duration").sort((a, b) => a - b);
  const vus = collectValues(rows, "vus");

  const dataRecv = collectValues(rows, "data_received").reduce((s, v) => s + v, 0);
  const dataSent = collectValues(rows, "data_sent").reduce((s, v) => s + v, 0);

  return {
    req_avg: fmt(safeAvg(dur)),
    req_min: fmt(safeMin(dur)),
    req_med: fmt(safePct(dur, 50)),
    req_max: fmt(safeMax(dur)),
    req_p90: fmt(safePct(dur, 90)),
    req_p95: fmt(safePct(dur, 95)),

    iter_avg: fmt(safeAvg(iter)),
    iter_min: fmt(safeMin(iter)),
    iter_med: fmt(safePct(iter, 50)),
    iter_max: fmt(safeMax(iter)),
    iter_p90: fmt(safePct(iter, 90)),
    iter_p95: fmt(safePct(iter, 95)),

    waiting_avg: subAvg(rows, "http_req_waiting"),
    sending_avg: subAvg(rows, "http_req_sending"),
    receiving_avg: subAvg(rows, "http_req_receiving"),
    blocked_avg: subAvg(rows, "http_req_blocked"),
    connecting_avg: subAvg(rows, "http_req_connecting"),
    tls_hs_avg: subAvg(rows, "http_req_tls_handshaking"),

    total_requests: collectValues(rows, "http_reqs").length,
    error_rate_pct: calcErrorRate(rows),
    throughput_rps: calcThroughput(rows),
    data_received_b: fmt(dataRecv, 0),
    data_sent_b: fmt(dataSent, 0),
    vus_avg: fmt(safeAvg(vus), 2),
    vus_max: vus.length ? safeMax(vus) : 0,
  };
}

// label display per skenario
const DATA_LABELS = {
  D1: "10",
  D2: "100",
  D3: "1000",
};

function getPairs() {
  const files = fs.readdirSync(RESULTS_DIR).filter(f => f.endsWith(".ndjson"));
  const map = {};

  for (const f of files) {
    const parts = f.replace(".ndjson", "").split("_").map(p => p.trim());
    if (parts.length < 3) continue;

    const ver = parts[0].toUpperCase();  // V1 / V2
    const scen = parts[1].toUpperCase();  // D1 / D2 / D3
    const limit = parseInt(parts[2], 10);  // 10 / 100 / 1000
    const key = `${scen}_${limit}`;

    if (!map[key]) map[key] = { scen, limit };
    map[key][ver] = f;
  }

  return map;
}

// csv
function toCSV(rows) {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  const esc = v => { const s = String(v ?? ""); return s.includes(",") ? `"${s}"` : s; };
  return [headers.join(","), ...rows.map(r => headers.map(h => esc(r[h])).join(","))].join("\n");
}

// markdown table
function buildMarkdownTable(records) {
  const scenarios = [...new Set(records.map(r => r.scenario))].sort();

  const lines = [
    "# Perbandingan Performa: Baseline vs Tenant-Level Encryption\n",
    "| Versi | Jumlah Data | Avg (ms) | P95 (ms) | Throughput (req/s) | Error (%) |",
    "|:------|------------:|---------:|---------:|-------------------:|----------:|",
  ];

  for (const scen of scenarios) {
    for (const ver of ["V1", "V2"]) {
      const r = records.find(x => x.version === ver && x.scenario === scen);
      if (!r) continue;
      const dataLabel = DATA_LABELS[scen] || r.limit;
      lines.push(
        `| ${ver} | ${dataLabel} | ${r.req_avg} | ${r.req_p95} | ${r.throughput_rps} | ${r.error_rate_pct} |`
      );
    }
  }

  return lines.join("\n");
}

// charts
async function generateCharts(records) {
  let ChartJSNodeCanvas;
  try {
    ChartJSNodeCanvas = require("chartjs-node-canvas").ChartJSNodeCanvas;
  } catch {
    console.warn("chartjs-node-canvas not found, skipping charts. run: npm install");
    return;
  }

  const renderer = new ChartJSNodeCanvas({ width: 960, height: 520, backgroundColour: "#ffffff" });
  const scenarios = [...new Set(records.map(r => r.scenario))].sort();
  const dataLabels = scenarios.map(s => DATA_LABELS[s] || s);

  const C = {
    baseline: "rgba(30, 100, 210, 0.88)",
    tle: "rgba(210, 45, 45, 0.88)",
  };

  const baseOpts = (title, yLabel) => ({
    responsive: false,
    animation: { duration: 0 },
    plugins: {
      legend: {
        position: "top",
        labels: {
          color: "#111111",
          font: { size: 13, weight: "bold" },
          padding: 20,
          usePointStyle: false,
          boxWidth: 16,
          boxHeight: 16,
        },
      },
      title: {
        display: true,
        text: title,
        color: "#111111",
        font: { size: 16, weight: "bold" },
        padding: { top: 10, bottom: 20 },
      },
    },
    scales: {
      x: {
        ticks: { color: "#222222", font: { size: 12, weight: "600" } },
        grid: { display: false },
        border: { color: "#bbbbbb" },
      },
      y: {
        ticks: { color: "#333333", font: { size: 12 } },
        grid: { color: "rgba(0,0,0,0.08)" },
        border: { color: "#bbbbbb" },
        beginAtZero: true,
        title: {
          display: true,
          text: yLabel,
          color: "#444444",
          font: { size: 12, weight: "bold" },
        },
      },
    },
  });

  const render = async (filename, config) => {
    const img = await renderer.renderToBuffer(config);
    fs.writeFileSync(path.join(GRAPHS_DIR, filename), img);
    console.log(`saved: ${filename}`);
  };

  fs.readdirSync(GRAPHS_DIR)
    .filter(f => f.endsWith(".png"))
    .forEach(f => fs.unlinkSync(path.join(GRAPHS_DIR, f)));

  console.log("\ngenerating charts...\n");

  // chart 1: latency avg + p95
  const latLabels = scenarios.flatMap(s => {
    const lbl = DATA_LABELS[s] || s;
    return [`${lbl} (Avg)`, `${lbl} (P95)`];
  });

  const v1LatData = scenarios.flatMap(s => {
    const r = records.find(x => x.version === "V1" && x.scenario === s);
    return [r ? r.req_avg : 0, r ? r.req_p95 : 0];
  });

  const v2LatData = scenarios.flatMap(s => {
    const r = records.find(x => x.version === "V2" && x.scenario === s);
    return [r ? r.req_avg : 0, r ? r.req_p95 : 0];
  });

  await render("01_latency.png", {
    type: "bar",
    data: {
      labels: latLabels,
      datasets: [
        {
          label: "Baseline (V1)",
          data: v1LatData,
          backgroundColor: C.baseline,
          borderWidth: 0,
          borderRadius: 4,
          barPercentage: 0.65,
          categoryPercentage: 0.8,
        },
        {
          label: "Tenant-Level Encryption (V2)",
          data: v2LatData,
          backgroundColor: C.tle,
          borderWidth: 0,
          borderRadius: 4,
          barPercentage: 0.65,
          categoryPercentage: 0.8,
        },
      ],
    },
    options: baseOpts("Response Time: Baseline vs Tenant-Level Encryption", "Response Time (ms)"),
  });

  // chart 2: throughput
  await render("02_throughput.png", {
    type: "bar",
    data: {
      labels: dataLabels.map(l => `${l} Data`),
      datasets: [
        {
          label: "Baseline (V1)",
          data: scenarios.map(s => { const r = records.find(x => x.version === "V1" && x.scenario === s); return r ? r.throughput_rps : 0; }),
          backgroundColor: C.baseline,
          borderWidth: 0,
          borderRadius: 4,
          barPercentage: 0.55,
          categoryPercentage: 0.7,
        },
        {
          label: "Tenant-Level Encryption (V2)",
          data: scenarios.map(s => { const r = records.find(x => x.version === "V2" && x.scenario === s); return r ? r.throughput_rps : 0; }),
          backgroundColor: C.tle,
          borderWidth: 0,
          borderRadius: 4,
          barPercentage: 0.55,
          categoryPercentage: 0.7,
        },
      ],
    },
    options: baseOpts("Throughput: Baseline vs Tenant-Level Encryption", "Throughput (req/s)"),
  });

  // chart 3: request phase breakdown (stacked bar) — waiting / receiving
  // Tujuan: Membuktikan di fase mana enkripsi menambah beban.
  // Jika V2 naik di "waiting" (waktu tunggu respons server), artinya overhead ada di sisi server (proses enkripsi/dekripsi).
  // "receiving" = waktu terima bytes response — bergantung ukuran data.
  const phaseColors = {
    waiting:   { v1: "rgba(30,100,210,0.88)", v2: "rgba(210,45,45,0.88)" },
    receiving: { v1: "rgba(30,100,210,0.38)", v2: "rgba(210,45,45,0.38)" },
  };

  const phaseDatasets = [];
  for (const [phase, colors] of Object.entries(phaseColors)) {
    const key = `${phase}_avg`;
    phaseDatasets.push({
      label: `V1 – ${phase}`,
      data: scenarios.map(s => { const r = records.find(x => x.version === "V1" && x.scenario === s); return r ? (r[key] || 0) : 0; }),
      backgroundColor: colors.v1,
      borderWidth: 0,
      borderRadius: phase === "receiving" ? 4 : 0,
      stack: "V1",
      barPercentage: 0.55,
      categoryPercentage: 0.7,
    });
    phaseDatasets.push({
      label: `V2 – ${phase}`,
      data: scenarios.map(s => { const r = records.find(x => x.version === "V2" && x.scenario === s); return r ? (r[key] || 0) : 0; }),
      backgroundColor: colors.v2,
      borderWidth: 0,
      borderRadius: phase === "receiving" ? 4 : 0,
      stack: "V2",
      barPercentage: 0.55,
      categoryPercentage: 0.7,
    });
  }

  const phaseOpts = baseOpts("Request Phase Breakdown: Waiting vs Receiving", "Time (ms)");
  phaseOpts.scales.x.stacked = true;
  phaseOpts.scales.y.stacked = true;

  await render("03_request_phases.png", {
    type: "bar",
    data: { labels: dataLabels.map(l => `${l} Data`), datasets: phaseDatasets },
    options: phaseOpts,
  });

  // chart 4: error rate comparison
  await render("04_error_rate.png", {
    type: "bar",
    data: {
      labels: dataLabels.map(l => `${l} Data`),
      datasets: [
        {
          label: "Baseline (V1)",
          data: scenarios.map(s => { const r = records.find(x => x.version === "V1" && x.scenario === s); return r ? r.error_rate_pct : 0; }),
          backgroundColor: C.baseline,
          borderWidth: 0,
          borderRadius: 4,
          barPercentage: 0.55,
          categoryPercentage: 0.7,
        },
        {
          label: "Tenant-Level Encryption (V2)",
          data: scenarios.map(s => { const r = records.find(x => x.version === "V2" && x.scenario === s); return r ? r.error_rate_pct : 0; }),
          backgroundColor: C.tle,
          borderWidth: 0,
          borderRadius: 4,
          barPercentage: 0.55,
          categoryPercentage: 0.7,
        },
      ],
    },
    options: baseOpts("Error Rate: Baseline vs Tenant-Level Encryption", "Error Rate (%)"),
  });

  console.log(`\n4 charts saved to ${GRAPHS_DIR}\n`);
}

// main
async function main() {
  const pairs = getPairs();
  const keys = Object.keys(pairs).sort();

  if (!keys.length) {
    console.error("no result files found in ./results, run the test first");
    process.exit(1);
  }

  console.log("\nparsing results...\n");

  const records = [];

  for (const key of keys) {
    const pair = pairs[key];

    for (const ver of ["V1", "V2"]) {
      if (!pair[ver]) { console.warn(`missing ${ver} file for ${key}`); continue; }

      const file = path.join(RESULTS_DIR, pair[ver]);
      console.log(`reading ${pair[ver]}`);
      const rows = parseK6NDJSON(file);
      const m = extractAll(rows);
      const actualIter = collectValues(rows, "iterations").length || pair.limit;

      records.push({
        version: ver,
        scenario: pair.scen,
        limit: pair.limit,
        data_label: DATA_LABELS[pair.scen] || String(pair.limit),
        iterations: actualIter,
        req_avg: m.req_avg,
        req_min: m.req_min,
        req_med: m.req_med,
        req_max: m.req_max,
        req_p90: m.req_p90,
        req_p95: m.req_p95,
        iter_avg: m.iter_avg,
        iter_min: m.iter_min,
        iter_med: m.iter_med,
        iter_max: m.iter_max,
        iter_p90: m.iter_p90,
        iter_p95: m.iter_p95,
        waiting_avg: m.waiting_avg,
        sending_avg: m.sending_avg,
        receiving_avg: m.receiving_avg,
        blocked_avg: m.blocked_avg,
        connecting_avg: m.connecting_avg,
        tls_hs_avg: m.tls_hs_avg,
        total_requests: m.total_requests,
        error_rate_pct: m.error_rate_pct,
        throughput_rps: m.throughput_rps,
        data_received_b: m.data_received_b,
        data_sent_b: m.data_sent_b,
        vus_avg: m.vus_avg,
        vus_max: m.vus_max,
      });
    }
  }

  // write csv
  const csvPath = path.join(REPORT_DIR, "performance_report.csv");
  fs.writeFileSync(csvPath, toCSV(records));
  console.log(`\ncsv saved: ${csvPath}`);

  // write markdown
  const mdPath = path.join(REPORT_DIR, "tabel_perbandingan.md");
  fs.writeFileSync(mdPath, buildMarkdownTable(records));
  console.log(`markdown saved: ${mdPath}`);

  // console table
  const c = (v, w) => String(v ?? "-").padStart(w);
  const L = "-".repeat(140);
  console.log(`\n${L}`);
  console.log("  PERFORMANCE COMPARISON TABLE — Tenant-Level Encryption Impact (VU=1, Iter=10)");
  console.log(L);
  console.log(
    "  " + "Ver".padEnd(6) + "Scenario".padEnd(10) + "Data".padEnd(14) +
    c("Avg(ms)", 10) + c("Min(ms)", 10) + c("Med(ms)", 10) +
    c("P90(ms)", 10) + c("P95(ms)", 10) + c("Max(ms)", 10) +
    c("RPS", 10) + c("Err%", 8)
  );
  console.log(L);
  for (const r of records) {
    console.log(
      "  " + r.version.padEnd(6) + r.scenario.padEnd(10) + (r.data_label || String(r.limit)).padEnd(14) +
      c(r.req_avg, 10) + c(r.req_min, 10) + c(r.req_med, 10) +
      c(r.req_p90, 10) + c(r.req_p95, 10) + c(r.req_max, 10) +
      c(r.throughput_rps, 10) + c(r.error_rate_pct, 8)
    );
  }
  console.log(`${L}\n`);

  await generateCharts(records);

  console.log("done.");
  console.log(`  csv:      ${csvPath}`);
  console.log(`  markdown: ${mdPath}`);
  console.log(`  charts:   ${GRAPHS_DIR}\n`);
}

main().catch(err => { console.error("error:", err.message); process.exit(1); });
