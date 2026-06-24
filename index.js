const { spawnSync, exec } = require("child_process");
const path = require("path");
const fs = require("fs");

// config
const DATASET = {
  D1: { limit: 10, label: "100 data" },
  D2: { limit: 100, label: "1.000 data" },
  D3: { limit: 1000, label: "10.000 data" },
};

const SCENARIOS = ["D1", "D2", "D3"];
const VERSIONS = ["V1", "V2"];
const ITERATIONS = 30;
const COOLDOWN = 3000;

const ENV_FILE = {
  V1: ".env.v1",
  V2: ".env.v2",
};

function loadEnv(file) {
  const env = {};
  fs.readFileSync(file, "utf-8")
    .split("\n")
    .forEach(line => {
      const l = line.trim();
      if (!l || l.startsWith("#")) return;
      const i = l.indexOf("=");
      if (i === -1) return;
      env[l.slice(0, i)] = l.slice(i + 1);
    });
  return env;
}

function runK6(version, scenario, env, output) {
  const { limit, label } = DATASET[scenario];
  const cmd = `k6 run k6-tests/script.js --out json=${output}`;

  console.log(`\n[${version}] ${scenario} - ${label} | iter=${ITERATIONS} limit=${limit}`);

  return spawnSync(cmd, {
    shell: true,
    stdio: "inherit",
    env: {
      ...process.env,
      BASE_URL: env.BASE_URL,
      SESSION_TOKEN: env.SESSION_TOKEN,
      VERSION: version,
      SCENARIO: scenario,
      ITER: String(ITERATIONS),
      LIMIT: String(limit),
    },
  }).status;
}

async function runVersion(v) {
  const env = loadEnv(ENV_FILE[v]);

  for (const s of SCENARIOS) {
    const { limit } = DATASET[s];
    const out = path.join("results", `${v.toLowerCase()}_${s}_${limit}.ndjson`);
    runK6(v, s, env, out);
    await new Promise(r => setTimeout(r, COOLDOWN));
  }

  console.log(`\n[${v}] selesai`);
}

async function main() {
  if (!fs.existsSync("results")) fs.mkdirSync("results");

  const args = process.argv.slice(2);
  const versionArg = args.find(a => a.startsWith("--v="));

  if (versionArg) {
    const v = versionArg.split("=")[1];
    if (VERSIONS.includes(v)) {
      await runVersion(v);
    } else {
      console.error(`versi tidak dikenal: ${v}`);
      process.exit(1);
    }
  } else {
    console.log("menjalankan V1 dan V2 secara paralel...\n");

    exec(`start "OPERO-V1" cmd /k "node index.js --v=V1"`);
    exec(`start "OPERO-V2" cmd /k "node index.js --v=V2"`);
  }
}

main();
