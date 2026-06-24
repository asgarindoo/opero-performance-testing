# OPERO — Performance Testing Suite

> **Skripsi**: Overhead Cryptographic Isolation pada Arsitektur Serverless Multi-Tenant

---

## 🏗️ Desain Pengujian (2 ENV = Separation of Systems)

```
ENV 1 (V1) → .env.v1 → https://myotic.oppero.tech  (Baseline)
ENV 2 (V2) → .env.v2 → https://psbb.oppero.app     (Crypto Isolation)

Script SAMA → dijalankan 2x → ENV berbeda → Tidak ada interference
```

### Kenapa ini benar secara penelitian?
- ✔ **Separation of systems** — V1 & V2 di environment berbeda
- ✔ **No interference** — tidak saling ganggu hasil
- ✔ **Reproducible** — bisa ulang per environment
- ✔ **Sesuai CI/CD benchmarking model**

---

## 📁 Struktur File

```
opero-performance-testing/
├── .env.v1                   ← BASE_URL + SESSION_TOKEN untuk V1
├── .env.v2                   ← BASE_URL + SESSION_TOKEN untuk V2
├── k6-tests/
│   └── script.js             ← K6 script (1 VU, ENV-based, single version)
├── run-all.js                ← 🔥 Auto-run SEMUA kombinasi (V1 + V2)
├── run-comparison.js         ← Legacy orchestrator (rate-based R1/R2/R3)
├── analyze-results.js        ← Python-style analysis → tabel + grafik
├── results/                  ← Output CSV per run
│   ├── v1_D1_10.csv
│   ├── v1_D2_100.csv
│   ├── v1_D3_500.csv
│   ├── v2_D1_10.csv
│   └── ...
└── report/                   ← Output analisis BAB 4
    ├── bab4_summary.csv
    ├── bab4_table.md
    └── graphs/
        ├── avg_latency.png
        ├── p95_latency.png
        ├── max_latency.png
        ├── overhead_avg.png
        └── overhead_p95.png
```

---

## ⚙️ Variabel Environment

| Variabel | Keterangan | Contoh |
|---|---|---|
| `BASE_URL` | URL deployment yang diuji | `https://myotic.oppero.tech` |
| `SESSION_TOKEN` | Token autentikasi better-auth | `GPlac...` |
| `VERSION` | Label versi | `V1` atau `V2` |
| `SCENARIO` | Label skenario dataset | `D1`, `D2`, `D3` |
| `DATASET` | Jumlah iterasi (1 VU) | `10`, `100`, `500` |

---

## 🚀 Cara Run

### 1. Setup ENV

Edit `.env.v1` dan `.env.v2`:
```env
BASE_URL=https://your-app.com
SESSION_TOKEN=your-session-token-here
```

### 2. Auto-Run Semua Kombinasi (Rekomendasi)

```bash
# Jalankan V1 + V2 semua kombinasi (D1×10, D2×100, D3×500)
npm run run:all

# Hanya V1
npm run run:v1

# Hanya V2
npm run run:v2

# Preview tanpa eksekusi nyata
npm run run:dry
```

### 3. Manual Run (untuk debug / satu kombinasi)

```powershell
# V1 — D1 (10 iterasi)
k6 run k6-tests/script.js `
  -e BASE_URL=https://myotic.oppero.tech `
  -e SESSION_TOKEN=xxx `
  -e VERSION=V1 `
  -e SCENARIO=D1 `
  -e DATASET=10 `
  --out csv=results/v1_D1_10.csv

# V2 — D1 (10 iterasi)
k6 run k6-tests/script.js `
  -e BASE_URL=https://psbb.oppero.app `
  -e SESSION_TOKEN=xxx `
  -e VERSION=V2 `
  -e SCENARIO=D1 `
  -e DATASET=10 `
  --out csv=results/v2_D1_10.csv
```

### 4. Generate Laporan BAB 4

```bash
npm run analyze
```

Output:
- `report/bab4_summary.csv` — tabel lengkap semua metrik
- `report/bab4_table.md` — tabel siap Markdown
- `report/graphs/*.png` — grafik V1 vs V2

---

## 📊 Desain Skenario

| Label | Iterasi | Keterangan |
|---|---|---|
| `D1` | 10 | Dataset kecil |
| `D2` | 100 | Dataset sedang |
| `D3` | 500 | Dataset besar |

> **VU Model**: Fixed 1 VU, `iterations = DATASET` — controlled experiment, tidak ada concurrent load

---

## 📋 Format Tabel BAB 4

| Version | Scenario | Dataset | Avg (ms) | P95 (ms) | Max (ms) | Overhead Avg | Status |
|---------|----------|---------|----------|----------|----------|--------------|--------|
| V1 | D1 | 10 | ... | ... | ... | — | VALID |
| V2 | D1 | 10 | ... | ... | ... | +X% | VALID |
| V1 | D2 | 100 | ... | ... | ... | — | VALID |
| V2 | D2 | 100 | ... | ... | ... | +X% | VALID |

---

## 🔄 Flow Lengkap

```
.env.v1  ──┐
           ├─► run-all.js ──► k6 script.js (V1, D1×10)  → results/v1_D1_10.csv
           │                  k6 script.js (V1, D2×100) → results/v1_D2_100.csv
           │                  k6 script.js (V1, D3×500) → results/v1_D3_500.csv
.env.v2  ──┤
           └─► k6 script.js (V2, D1×10)  → results/v2_D1_10.csv
               k6 script.js (V2, D2×100) → results/v2_D2_100.csv
               k6 script.js (V2, D3×500) → results/v2_D3_500.csv
                    ↓
           analyze-results.js
                    ↓
           report/bab4_summary.csv
           report/bab4_table.md
           report/graphs/*.png
```
