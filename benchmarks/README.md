# LMS-E Verification & Benchmark Suite

Reproducible verification checks and load-benchmark outputs for `Nasir499/Learning-Management-System-LMS`.

## Environment

| Property | Value |
| :--- | :--- |
| **OS** | Windows |
| **Node.js** | `v22.20.0` |
| **npm** | `11.1.0` |
| **Base Commit** | `492958b` |
| **Date** | `2026-12-31` |

## Commands Executed

```powershell
# Run the full verification & benchmark suite (from repo root)
node benchmarks/run-all.mjs

# Or run individual steps:
# 1. Backend essential API verification tests (from repo root)
node --test benchmarks/backend-api.test.mjs

# 2. Frontend lint & production build (from LMS(frontend)/)
npm run lint
npm run build

# 3. Local Express API load benchmark (from repo root)
node benchmarks/load-bench.mjs --concurrency 25 --duration 5 --warmup 1
```

## Summary Results

### 1. Backend API Tests (`benchmarks/backend-test-summary.json`)
| Check | Status | Duration | Details |
| :--- | :--- | :--- | :--- |
| Backend essential API tests (`node --test benchmarks/backend-api.test.mjs`) | **Passed** | `2468 ms` | `8/8` passed (`100%`) against in-process Express app with in-memory Mongoose/Razorpay mocks and real JWT/RBAC middleware. |

### 2. Frontend Lint, Build & Smoke (`benchmarks/frontend-smoke-summary.json`)
| Check | Status | Duration | Details |
| :--- | :--- | :--- | :--- |
| ESLint (`npm run lint`) | **Passed** | `5254 ms` | `0` errors, `1` pre-existing `react-hooks/exhaustive-deps` warning in `src/Pages/Payment/CheckOut.jsx`. |
| Vite build (`npm run build`) | **Passed** | `7532 ms` | `32` asset files in `dist/assets/` (`610,936 B` total JS, `60,110 B` CSS; entry chunk `index-BPavak9h.js` = `307,723 B`). |
| Typecheck | **Skipped** | — | JavaScript/JSX project without TypeScript. |
| Smoke / E2E tests | **Skipped** | — | No frontend test runner or smoke script configured in `LMS(frontend)/package.json`. |

### 3. Local API Load Benchmark (`benchmarks/load-summary.json`)
Target: in-process Express app (`server/app.js` on `127.0.0.1`, `in-memory-mongoose-mock` persistence, concurrency `25`, duration `5s`, warmup `1s`).

| Endpoint | Requests | Throughput (RPS) | p50 (ms) | p95 (ms) | p99 (ms) | Error Rate |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Aggregate (8 essential APIs)** | `7,180` | `1,432.85` | `16.7` | `22.85` | `30.14` | `0%` |
| `GET /api/v1/course` | `898` | `179.21` | `16.7` | `22.94` | `30.66` | `0%` |
| `GET /api/v1/course/:id` | `898` | `179.21` | `16.7` | `23.02` | `29.57` | `0%` |
| `GET /api/v1/user/me` | `898` | `179.21` | `16.68` | `22.94` | `30.54` | `0%` |
| `GET /api/v1/admin/stats/users` | `898` | `179.21` | `16.66` | `22.92` | `30.14` | `0%` |
| `GET /api/v1/payments` | `897` | `179.01` | `16.69` | `22.71` | `30.04` | `0%` |
| `GET /api/v1/payments/admin/payouts` | `897` | `179.01` | `16.7` | `22.69` | `30.78` | `0%` |
| `POST /api/v1/payments/course-order/:courseId` | `897` | `179.01` | `16.69` | `22.88` | `31.81` | `0%` |
| `POST /api/v1/cloudinary/sign` | `897` | `179.01` | `16.72` | `22.72` | `32.14` | `0%` |

- **Excluded Endpoints** (ping and basic/unessential APIs intentionally skipped):
  - `GET /ping`, `GET /api/v1/ping`, `GET /api/v1/health`, `POST /api/v1/contact`, `GET /api/v1/payments/razorpay-key`
