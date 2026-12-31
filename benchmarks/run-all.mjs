import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const serverDir = path.join(rootDir, 'server');
const frontendDir = path.join(rootDir, 'LMS(frontend)');

function runCmd(command, cwd) {
  const start = performance.now();
  const res = spawnSync(command, {
    cwd,
    shell: true,
    encoding: 'utf8',
    stdio: 'pipe',
  });
  const durationMs = Math.round(performance.now() - start);
  return {
    exitCode: res.status ?? 1,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    durationMs,
  };
}

function checkBackendTests() {
  const pkgPath = path.join(serverDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const testScript = pkg?.scripts?.test || '';
  const isPlaceholder = !testScript || testScript.includes('no test specified');

  const command = isPlaceholder ? 'node --test benchmarks/backend-api.test.mjs' : 'npm test';
  const cwd = isPlaceholder ? rootDir : serverDir;
  const res = runCmd(command, cwd);
  const output = `${res.stdout}\n${res.stderr}`;

  const totalMatch = output.match(/#\s*tests\s+(\d+)/i);
  const passMatch = output.match(/#\s*pass\s+(\d+)/i);
  const failMatch = output.match(/#\s*fail\s+(\d+)/i);
  const skipMatch = output.match(/#\s*skipped\s+(\d+)/i);

  const total = totalMatch ? Number.parseInt(totalMatch[1], 10) : 0;
  const passed = passMatch ? Number.parseInt(passMatch[1], 10) : 0;
  const failed = failMatch ? Number.parseInt(failMatch[1], 10) : 0;
  const skipped = skipMatch ? Number.parseInt(skipMatch[1], 10) : 0;

  const summary = {
    status: res.exitCode === 0 ? 'passed' : 'failed',
    timestamp: new Date().toISOString(),
    runner: isPlaceholder ? 'node --test (in-memory harness)' : 'npm test',
    script: command,
    exitCode: res.exitCode,
    total,
    passed,
    failed,
    skipped,
    passRatePercent: total > 0 ? Math.round((passed / total) * 10000) / 100 : null,
    durationMs: res.durationMs,
  };

  fs.writeFileSync(
    path.join(__dirname, 'backend-test-summary.json'),
    `${JSON.stringify(summary, null, 2)}\n`,
    'utf8'
  );
  return summary;
}

function checkFrontend() {
  const lintRes = runCmd('npm run lint', frontendDir);
  const lintOutput = `${lintRes.stdout}\n${lintRes.stderr}`;
  const problemMatch = lintOutput.match(/(\d+)\s+problems?\s+\((\d+)\s+errors?,\s+(\d+)\s+warnings?\)/i);
  const lintErrors = problemMatch ? Number.parseInt(problemMatch[2], 10) : lintRes.exitCode === 0 ? 0 : null;
  const lintWarnings = problemMatch ? Number.parseInt(problemMatch[3], 10) : 0;

  const buildRes = runCmd('npm run build', frontendDir);
  const distAssetsDir = path.join(frontendDir, 'dist', 'assets');
  let bundle = null;
  if (fs.existsSync(distAssetsDir)) {
    const files = fs.readdirSync(distAssetsDir).map((name) => {
      const stat = fs.statSync(path.join(distAssetsDir, name));
      return { name, size: stat.size };
    });
    const jsFiles = files.filter((f) => f.name.endsWith('.js'));
    const cssFiles = files.filter((f) => f.name.endsWith('.css'));
    const entryJs = jsFiles.find((f) => f.name.startsWith('index-')) || null;
    bundle = {
      distAssetFiles: files.length,
      totalJsBytes: jsFiles.reduce((a, b) => a + b.size, 0),
      totalCssBytes: cssFiles.reduce((a, b) => a + b.size, 0),
      entryJsFile: entryJs ? entryJs.name : null,
      entryJsBytes: entryJs ? entryJs.size : null,
    };
  }

  const summary = {
    status: lintRes.exitCode === 0 && buildRes.exitCode === 0 ? 'passed' : 'failed',
    timestamp: new Date().toISOString(),
    cwd: 'LMS(frontend)',
    checks: {
      lint: {
        command: 'npm run lint',
        status: lintRes.exitCode === 0 ? 'passed' : 'failed',
        exitCode: lintRes.exitCode,
        errors: lintErrors,
        warnings: lintWarnings,
        durationMs: lintRes.durationMs,
      },
      build: {
        command: 'npm run build',
        status: buildRes.exitCode === 0 ? 'passed' : 'failed',
        exitCode: buildRes.exitCode,
        durationMs: buildRes.durationMs,
      },
      typecheck: {
        status: 'skipped',
        reason: 'JavaScript/JSX project without TypeScript (no tsconfig.json or typecheck script)',
      },
      smokeTest: {
        status: 'skipped',
        reason: 'No frontend unit/E2E test runner or smoke test script configured in LMS(frontend)/package.json',
      },
    },
    bundle,
  };

  fs.writeFileSync(
    path.join(__dirname, 'frontend-smoke-summary.json'),
    `${JSON.stringify(summary, null, 2)}\n`,
    'utf8'
  );
  return summary;
}

function runLoadBench() {
  execSync('node benchmarks/load-bench.mjs --concurrency 25 --duration 5 --warmup 1', {
    cwd: rootDir,
    stdio: 'pipe',
  });
  return JSON.parse(fs.readFileSync(path.join(__dirname, 'load-summary.json'), 'utf8'));
}

const backend = checkBackendTests();
const frontend = checkFrontend();
const load = runLoadBench();

console.log(
  JSON.stringify(
    {
      backendStatus: backend.status,
      frontendStatus: frontend.status,
      lintDurationMs: frontend.checks.lint.durationMs,
      buildDurationMs: frontend.checks.build.durationMs,
      loadRequests: load.totalRequests,
      loadThroughputRps: load.throughputRps,
      loadP50Ms: load.latencyMs.p50,
      loadP95Ms: load.latencyMs.p95,
      loadP99Ms: load.latencyMs.p99,
      loadErrorRatePercent: load.errorRatePercent,
    },
    null,
    2
  )
);
