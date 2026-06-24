import http from 'k6/http';
import { check } from 'k6';
import { Trend, Counter, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL;
const SESSION_TOKEN = __ENV.SESSION_TOKEN;

const VERSION = __ENV.VERSION || 'V1';
const SCENARIO = __ENV.SCENARIO || 'D1';
const ITER = Number(__ENV.ITER || 100);
const LIMIT = Number(__ENV.LIMIT || 10);

// =========================
// METRICS
// =========================
const latency = new Trend('custom_latency');
const errorRate = new Rate('custom_error_rate');
const httpRequests = new Counter('http_requests');

export const options = {
    scenarios: {
        default: {
            executor: 'shared-iterations',
            vus: 1,
            iterations: ITER,
            maxDuration: '24h',
        },
    },
    thresholds: {
        http_req_duration: ['p(95)<6000'],
        http_req_failed: ['rate<0.05'],
        custom_error_rate: ['rate<0.05'],
    },
};

export function setup() {
    if (!BASE_URL) throw new Error('BASE_URL missing');
    if (!SESSION_TOKEN) throw new Error('SESSION_TOKEN missing');
}

export default function () {
    const url = `${BASE_URL}/api/tenant/tasks?limit=${LIMIT}`;

    const res = http.get(url, {
        headers: {
            Cookie: `__Secure-better-auth.session_token=${SESSION_TOKEN}`,
            'Content-Type': 'application/json',
            'X-Version': VERSION,
            'X-Scenario': SCENARIO,
        },
    });

    httpRequests.add(1);
    latency.add(res.timings.duration);

    const ok = res.status === 200;
    errorRate.add(!ok);

    let arr = [];
    try {
        const body = JSON.parse(res.body);
        arr = Array.isArray(body)
            ? body
            : Array.isArray(body?.data)
                ? body.data
                : Array.isArray(body?.items)
                    ? body.items
                    : [];
    } catch {
        arr = [];
    }

    check(res, {
        'status 200': (r) => r.status === 200,
        'response exists': (r) => r.body && r.body.length > 0,
    });

    if (ok) {
        console.log(`[${VERSION}][${SCENARIO}] limit=${LIMIT} → ${arr.length} rows | ${res.timings.duration.toFixed(0)} ms`);
    }
}