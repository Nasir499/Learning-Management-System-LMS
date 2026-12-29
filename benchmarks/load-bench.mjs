import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import mongoose from '../server/node_modules/mongoose/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Provide non-secret placeholders if env vars are absent so importing server.js
// (via payment.controller.js) does not throw at module load time.
process.env.RAZORPAY_KEY_ID ||= 'rzp_test_local_benchmark';
process.env.RAZORPAY_SECRET ||= 'rzp_secret_local_benchmark';
process.env.PORT ||= '0';

// server/server.js starts app.listen() and calls connectionToDb() on import,
// which calls process.exit(1) if MongoDB is unavailable. Guard against that
// only during in-process benchmark startup.
const originalExit = process.exit.bind(process);
let suppressDbExit = true;
process.exit = (code = 0) => {
  if (suppressDbExit && code === 1) {
    return undefined;
  }
  return originalExit(code);
};

await import('../server/server.js');
const { default: app } = await import('../server/app.js');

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

function requestOnce(url) {
  return new Promise((resolve) => {
    const start = performance.now();
    const req = http.get(url, (res) => {
      res.resume();
      res.on('end', () => {
        const latencyMs = performance.now() - start;
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, statusCode: res.statusCode, latencyMs });
      });
    });
    req.on('error', () => {
      const latencyMs = performance.now() - start;
      resolve({ ok: false, statusCode: 0, latencyMs });
    });
  });
}

async function runLoadPhase(baseUrl, endpoints, concurrency, durationSec) {
  const latencies = [];
  const perEndpoint = Object.fromEntries(
    endpoints.map((ep) => [ep, { requests: 0, ok: 0, errors: 0, latencies: [] }])
  );
  const deadline = performance.now() + durationSec * 1000;
  let seq = 0;

  const phaseStart = performance.now();
  async function worker() {
    while (performance.now() < deadline) {
      const ep = endpoints[seq % endpoints.length];
      seq += 1;
      const res = await requestOnce(`${baseUrl}${ep}`);
      latencies.push(res.latencyMs);
      const bucket = perEndpoint[ep];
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
  for (const [ep, b] of Object.entries(perEndpoint)) {
    byEndpoint[ep] = summarize(b.latencies, b.requests, b.ok, b.errors, elapsedSec);
  }

  return {
    elapsedSeconds: round2(elapsedSec),
    aggregate: summarize(latencies, latencies.length, totalOk, totalErr, elapsedSec),
    byEndpoint,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let server = null;
  let baseUrl = opts.baseUrl;

  if (!baseUrl) {
    server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  try {
    const endpoints = ['/ping', '/api/v1/ping'];
    const dbConnected = mongoose.connection.readyState === 1;
    const healthProbe = await requestOnce(`${baseUrl}/api/v1/health`);

    if (opts.warmupSec > 0) {
      await runLoadPhase(baseUrl, endpoints, Math.min(5, opts.concurrency), opts.warmupSec);
    }

    const measured = await runLoadPhase(baseUrl, endpoints, opts.concurrency, opts.durationSec);

    const summary = {
      status: 'completed',
      timestamp: new Date().toISOString(),
      target: opts.baseUrl ? 'external' : 'in-process-express-app',
      baseUrl,
      config: {
        concurrency: opts.concurrency,
        durationSeconds: opts.durationSec,
        warmupSeconds: opts.warmupSec,
        endpoints,
      },
      elapsedSeconds: measured.elapsedSeconds,
      ...measured.aggregate,
      byEndpoint: measured.byEndpoint,
      skippedOrDegradedEndpoints: {
        '/api/v1/health': {
          status: dbConnected ? 'healthy' : 'degraded',
          httpStatus: healthProbe.statusCode,
          reason: dbConnected
            ? 'MongoDB connected'
            : 'MongoDB not connected locally (mongoose.connection.readyState !== 1); returns HTTP 500 DEGRADED',
        },
        '/api/v1/course': {
          status: dbConnected ? 'available' : 'skipped',
          reason: dbConnected
            ? 'MongoDB connected'
            : 'Skipped because MongoDB is not connected locally',
        },
      },
    };

    fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });
    fs.writeFileSync(opts.outPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    console.log(`Load benchmark complete: ${summary.totalRequests} reqs, ${summary.throughputRps} RPS, p50=${summary.latencyMs.p50}ms, p95=${summary.latencyMs.p95}ms, p99=${summary.latencyMs.p99}ms, errors=${summary.errorRatePercent}%`);
  } finally {
    suppressDbExit = false;
    process.exit = originalExit;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    originalExit(0);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
