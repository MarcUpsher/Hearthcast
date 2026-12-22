# Independent Code Review Notes (`hearthcast`)

*Captured: 2026-12-21*

## Summary

`hearthcast` is a well-engineered, local-first household finance platform (.NET 10 + PostgreSQL 18 + Angular 22/Nginx in Docker Compose). The backend, database schema, transaction handling, and automated test suite (738 xUnit tests against real disposable Postgres + 34 Vitest specs) are genuinely production-grade. The main improvement opportunities are on the frontend (breaking up monolith components and typing/cancelling API calls) plus a handful of small backend/ops cleanups.

---

## What's Solid (Keep As-Is)

- **Database-enforced invariants:** `CHECK` constraints for value-origin state machines, ISO currency/country regexes, `< 'Infinity'::numeric` bounds, and composite alternate keys (e.g., `backend/src/Hearthcast.Data/Persistence/Configurations/FinancedAssetSnapshotConfiguration.cs`).
- **Concurrency & transaction discipline:** `SerializableTransaction.ExecuteAsync` retrying only guaranteed-rolled-back Postgres errors (`SerializationFailure`, `DeadlockDetected`, named unique constraints) with a fresh `DbContext` per attempt; `IsolationLevel.RepeatableRead` around split-query reads; optimistic concurrency via `expectedRevision`; client-UUID + request-hash idempotency replay in `BudgetSnapshotService`.
- **Vertical slices & isolated math:** Mirroring feature folders across `Hearthcast.Data` and `Hearthcast.Api`, domain-enforced aggregate invariants, and pure `decimal` projection math in `ProjectionCalculator`.
- **Ops & testing:** Dedicated one-shot `--migrate` container gating API startup (`service_completed_successfully`), `/health` + `/health/live` probes, and `--profile test` running xUnit + `WebApplicationFactory` against real PostgreSQL.

---

## Things to Change / Improve

### 1. Refactor large frontend monolith components
- **Where:**
  - `frontend/src/app/modelling/modelling.ts` (774 lines)
  - `frontend/src/app/setup/setup.ts` (641 lines)
  - `frontend/src/app/snapshots/editor.ts` (562 lines)
  - `frontend/src/app/history/history.ts` (550 lines)
  - `frontend/src/app/spending/capture.ts` (539 lines)
- **Issue:** Each mixes signals with plain mutable fields (`editing`, `tab`, `search`, `assumptions`, `loans`), inline form state, and manual `setTimeout` / `requestVersion` / `generation` guards.
- **Change:** Split into focused container + presentational sub-components and extract feature state/stores where appropriate.

### 2. Replace the untyped string-path API client with typed feature services
- **Where:** `frontend/src/app/core/api.ts` and component callers.
- **Issue:** `Api` is a thin `firstValueFrom` wrapper taking raw URL strings. Components duplicate URL construction and cannot cancel superseded in-flight requests, forcing manual `requestVersion`/`generation` checks.
- **Change:** Introduce typed per-feature API services returning `Observable` (or using Angular `httpResource` / `switchMap`) so stale requests cancel automatically and endpoints live in one place per feature.

### 3. Preserve useful validation messages in `ApiExceptionHandler`
- **Where:** `backend/src/Hearthcast.Api/Errors/ApiExceptionHandler.cs`.
- **Issue:** `InvalidValueException` maps to a generic `"One or more supplied values are invalid."` instead of `exception.Message`, discarding specific, user-actionable messages thrown by `ProjectionCalculator`, `SnapshotService`, `BudgetSnapshotService`, etc.
- **Change:** Return `exception.Message` for `InvalidValueException` (consistent with `BusinessRuleViolationException` and `ResourceNotFoundException`) so the frontend can display exact validation reasons.

### 4. Use injected `TimeProvider` consistently
- **Where:** `backend/src/Hearthcast.Data/Snapshots/SnapshotService.cs` (and any other services calling `DateTime.Today` / `DateTime.UtcNow` directly).
- **Issue:** `TimeProvider.System` is already registered in `Program.cs`, but `SnapshotService` still calls `DateTime.Today` and `DateTime.UtcNow` directly.
- **Change:** Inject `TimeProvider` into services that stamp dates/timestamps so time-dependent behavior is deterministic and testable.

### 5. Decouple external exchange-rate lookup from snapshot creation (optional)
- **Where:** `backend/src/Hearthcast.Api/Snapshots/SnapshotsController.cs` (`EnrichAsync`).
- **Issue:** `POST /snapshots` and `POST /snapshots/next` call `api.frankfurter.dev` (10s timeout) inline after committing the snapshot. Safe against data loss, but adds external-network latency to snapshot creation when the API is slow or down.
- **Change:** Consider making enrichment asynchronous/background (or keeping a shorter timeout on the inline attempt with the existing `/exchange-rates/retry` fallback).

### 6. Nginx & frontend container polish
- **Where:** `frontend/nginx.conf`, `frontend/Dockerfile`.
- **Change:**
  - Add `Cache-Control: no-cache` for `index.html` (and immutable caching for hashed assets) + enable `gzip` in `frontend/nginx.conf`.
  - Forward standard proxy headers (`X-Forwarded-For`, `X-Forwarded-Proto`) on `/api/`.
  - Consider `nginxinc/nginx-unprivileged` (non-root) in `frontend/Dockerfile` and pinning an LTS Node base image instead of `node:26-alpine`.

### 7. Organize `docs/` archive
- **Where:** `docs/` (78 markdown files in one flat directory).
- **Change:** Move superseded `*-slice.md` and `*-handoff.md` notes into `docs/archive/` (updating links in `docs/index.md`) so active architecture/contract docs stay uncluttered for both humans and coding agents.

---

## Progress & Wave 3 Handoff

*Updated: 2026-12-21*

### Completed (Waves 1, 2 & 3)

- **#3 — `ApiExceptionHandler` validation messages:** Updated to return `exception.Message` for `InvalidValueException`, with unit tests in `backend/tests/Hearthcast.Api.Tests/Errors/ApiExceptionHandlerTests.cs`.
- **#4 — `TimeProvider` injection:** Injected optional `TimeProvider? timeProvider = null` (defaulting to `TimeProvider.System`) in `SnapshotService`, `SnapshotExchangeRateService`, and `ProjectionPresetService`, replacing direct `DateTime.Today` / `DateTime.UtcNow` / `DateTimeOffset.UtcNow` calls, plus a persistence test in `SnapshotPersistenceTests.cs`.
- **#6 — Nginx & frontend container polish:** Updated `frontend/nginx.conf` (port `8080`, `gzip`, `X-Forwarded-*` headers, `Cache-Control: no-cache` on `index.html`, immutable caching on static assets), `frontend/Dockerfile` (`node:24-alpine` + `nginxinc/nginx-unprivileged:stable-alpine`), and `compose.yaml` (`web` port `8080`). Verified image build and `nginx -t`.
- **#7 — `docs/` archive:** Moved 30 superseded docs into `docs/archive/` and updated links in `docs/index.md` (106/106 relative `.md` links verified).
- **#2 — Typed per-feature API services:** Added `HouseholdsApi`, `SetupApi`, `SnapshotsApi`, `HistoryApi`, `ModellingApi`, `BudgetsApi`, and `SpendingApi` (`HttpClient` + `Observable`, preserving exact-decimal `responseType: "text"` endpoints), migrated all components with RxJS cancellation, deleted `frontend/src/app/core/api.ts` and `api.spec.ts`, moved the exact-decimal transport test to `budgets/budgets-api.spec.ts`, added `frontend/src/testing/api-mocks.ts`, and fixed the date-sensitive assertion in `spending/summary.spec.ts`.
- **#1 — Decomposed all 5 large frontend monolith components:**
  - `history/` — `history-chart-model.ts`, `history-chart.{ts,html,scss}`
  - `setup/` — `setup-table-model.ts`, `setup-form-model.ts`, `setup-form.{ts,html}`
  - `snapshots/` — `editor-model.ts`
  - `spending/` — `capture-model.ts`
  - `modelling/` — `modelling-model.ts`
- **#5 — Inline exchange-rate enrichment timeout:** Capped `SnapshotsController.EnrichAsync` at 3 seconds via a linked `CancellationTokenSource` so slow/offline lookups return the saved snapshot as `Pending` promptly while explicit `POST /exchange-rates/retry` keeps the full 10-second timeout. Added `SlowProviderTimesOutInlineAndReturnsPendingSnapshot` in `SnapshotExchangeRateApiTests.cs`.

All 7 review items are now addressed.

### Verification command when resuming

```sh
cd frontend && node ./node_modules/@angular/cli/bin/ng.js build && node ./node_modules/@angular/cli/bin/ng.js test --watch=false
```
