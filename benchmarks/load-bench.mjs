import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { FIXTURE_IDS, startHarnessServer } from './mock-harness.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseArgs(argv) {
  const opts = {
    concurrency: 25,
    durationSec: 5,
    warmupSec: 1,
    baseUrl: null,
    outPath: path.join(__dirname, 'load-summary.json'),
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--concurrency' && argv[i + 1]) {
      opts.concurrency = Math.max(1, Number.parseInt(argv[++i], 10));
    } else if (arg === '--duration' && argv[i + 1]) {
      opts.durationSec = Math.max(1, Number.parseInt(argv[++i], 10));
    } else if (arg === '--warmup' && argv[i + 1]) {
      opts.warmupSec = Math.max(0, Number.parseInt(argv[++i], 10));
    } else if (arg === '--base-url' && argv[i + 1]) {
      opts.baseUrl = argv[++i].replace(/\/$/, '');
    } else if (arg === '--out' && argv[i + 1]) {
      opts.outPath = path.resolve(argv[++i]);
    }
  }
  return opts;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, idx))];
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function requestOnce(baseUrl, spec) {
  return new Promise((resolve) => {
    const url = new URL(`${baseUrl}${spec.path}`);
    const payload = spec.body ? JSON.stringify(spec.body) : null;
    const headers = {
      ...(spec.token ? { Authorization: `Bearer ${spec.token}` } : {}),
      ...(payload
        ? {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          }
        : {}),
    };

    const start = performance.now();
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: spec.method || 'GET',
        headers,
      },
      (res) => {
        res.resume();
        res.on('end', () => {
          const latencyMs = performance.now() - start;
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            statusCode: res.statusCode,
            latencyMs,
          });
        });
      }
    );

    req.on('error', () => {
      const latencyMs = performance.now() - start;
      resolve({ ok: false, statusCode: 0, latencyMs });
    });

    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

async function runLoadPhase(baseUrl, endpointSpecs, concurrency, durationSec) {
  const latencies = [];
  const perEndpoint = Object.fromEntries(
    endpointSpecs.map((spec) => [spec.key, { requests: 0, ok: 0, errors: 0, latencies: [] }])
  );
  const deadline = performance.now() + durationSec * 1000;
  let seq = 0;

  const phaseStart = performance.now();
  async function worker() {
    while (performance.now() < deadline) {
      const spec = endpointSpecs[seq % endpointSpecs.length];
      seq += 1;
      const res = await requestOnce(baseUrl, spec);
      latencies.push(res.latencyMs);
      const bucket = perEndpoint[spec.key];
      bucket.requests += 1;
      bucket.latencies.push(res.latencyMs);
      if (res.ok) bucket.ok += 1;
      else bucket.errors += 1;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const elapsedSec = (performance.now() - phaseStart) / 1000;

  const summarize = (lats, total, ok, errors, elapsed) => {
    const sorted = [...lats].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    return {
      totalRequests: total,
      successfulRequests: ok,
      failedRequests: errors,
      errorRatePercent: total > 0 ? round2((errors / total) * 100) : 0,
      throughputRps: elapsed > 0 ? round2(total / elapsed) : 0,
      latencyMs: {
        min: round2(sorted[0] || 0),
        mean: round2(sorted.length > 0 ? sum / sorted.length : 0),
        p50: round2(percentile(sorted, 50)),
        p95: round2(percentile(sorted, 95)),
        p99: round2(percentile(sorted, 99)),
        max: round2(sorted[sorted.length - 1] || 0),
      },
    };
  };

  const totalOk = Object.values(perEndpoint).reduce((a, b) => a + b.ok, 0);
  const totalErr = Object.values(perEndpoint).reduce((a, b) => a + b.errors, 0);

  const byEndpoint = {};
  for (const [key, b] of Object.entries(perEndpoint)) {
    byEndpoint[key] = summarize(b.latencies, b.requests, b.ok, b.errors, elapsedSec);
  }

  return {
    elapsedSeconds: round2(elapsedSec),
    aggregate: summarize(latencies, latencies.length, totalOk, totalErr, elapsedSec),
    byEndpoint,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const harness = opts.baseUrl ? null : await startHarnessServer();
  const baseUrl = opts.baseUrl || harness.baseUrl;
  const tokens = harness ? harness.tokens : {};
  const dbConnected = harness ? harness.dbConnected : true;

  try {
    const endpointSpecs = [
      {
        key: 'GET /api/v1/course',
        method: 'GET',
        path: '/api/v1/course',
      },
      {
        key: 'GET /api/v1/course/:id',
        method: 'GET',
        path: `/api/v1/course/${FIXTURE_IDS.courseId}`,
        token: tokens.subscriberToken,
      },
      {
        key: 'GET /api/v1/user/me',
        method: 'GET',
        path: '/api/v1/user/me',
        token: tokens.subscriberToken,
      },
      {
        key: 'GET /api/v1/admin/stats/users',
        method: 'GET',
        path: '/api/v1/admin/stats/users',
        token: tokens.adminToken,
      },
      {
        key: 'GET /api/v1/payments',
        method: 'GET',
        path: '/api/v1/payments',
        token: tokens.adminToken,
      },
      {
        key: 'GET /api/v1/payments/admin/payouts',
        method: 'GET',
        path: '/api/v1/payments/admin/payouts',
        token: tokens.adminToken,
      },
      {
        key: 'POST /api/v1/payments/course-order/:courseId',
        method: 'POST',
        path: `/api/v1/payments/course-order/${FIXTURE_IDS.courseId}`,
        token: tokens.subscriberToken,
      },
      {
        key: 'POST /api/v1/cloudinary/sign',
        method: 'POST',
        path: '/api/v1/cloudinary/sign',
        token: tokens.adminToken,
        body: { folder: 'lms-bench' },
      },
    ];

    if (opts.warmupSec > 0) {
      await runLoadPhase(baseUrl, endpointSpecs, Math.min(5, opts.concurrency), opts.warmupSec);
    }

    const measured = await runLoadPhase(baseUrl, endpointSpecs, opts.concurrency, opts.durationSec);

    const summary = {
      status: 'completed',
      timestamp: new Date().toISOString(),
      target: opts.baseUrl ? 'external' : 'in-process-express-app',
      persistenceMode: dbConnected ? 'live-mongodb' : 'in-memory-mongoose-mock',
      baseUrl,
      config: {
        concurrency: opts.concurrency,
        durationSeconds: opts.durationSec,
        warmupSeconds: opts.warmupSec,
        endpoints: endpointSpecs.map((e) => e.key),
      },
      elapsedSeconds: measured.elapsedSeconds,
      ...measured.aggregate,
      byEndpoint: measured.byEndpoint,
      excludedEndpoints: [
        '/ping',
        '/api/v1/ping',
        '/api/v1/health',
        '/api/v1/contact',
        '/api/v1/payments/razorpay-key',
      ],
      exclusionReason: 'Ping and basic/unessential endpoints intentionally skipped.',
    };

    fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });
    fs.writeFileSync(opts.outPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    console.log(
      `Load benchmark complete: ${summary.totalRequests} reqs, ${summary.throughputRps} RPS, p50=${summary.latencyMs.p50}ms, p95=${summary.latencyMs.p95}ms, p99=${summary.latencyMs.p99}ms, errors=${summary.errorRatePercent}%`
    );
  } finally {
    if (harness) {
      await harness.close();
    }
    process.exit(0);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
