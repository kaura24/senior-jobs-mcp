# v0.3.0 전국 모집공고 검수용

공식 노인일자리여기에서 검색할 수 있는 사업 유형 A·C·B·E의 모집 목록을 대상으로 합니다. 시작 시와 한국시간 매일 05시에 지역 목록을 새로 확인한 뒤 각 지역의 끝까지 읽습니다. 실행 환경의 기존 기업 등록 공고 일부는 별도 출처로 매시간 갱신합니다. 두 출처의 건수는 분리해서 확인하세요.

- 277곳보다 적은 지역, 불연속 행 번호, 합계 불일치, 중복 페이지, 응답 오류가 발생하면 새 목록을 완료로 표시하지 않습니다. 최대 36시간까지 직전 성공 목록을 사용하고 다음 정각에 재시도합니다.
- 공고·유형·기관이 같은 행을 하나로 합치며 근무지 코드가 동일한 시와 구, 서구와 강서구 등의 중복은 더 구체적인 이름을 사용합니다. 다른 필드의 충돌은 실패로 처리합니다.
- 상세는 목록 확정 후 비동기로 보강합니다. 공고·유형·기관 일치 확인 후 공개 임금·시간·기관 문의만 표시하고 담당자명은 저장하지 않습니다. 일과 월 합계가 모순되면 확인 안내를 표시합니다. 미수집 시 원문으로 연결합니다.
- 메모리 기반이며 재기동 시 재수집합니다. ‘수집 현황’으로 완료 건수와 오류 상태를 확인합니다. 사이트 응답 시간에 따라 최초 수집이 몇 분 이상 걸릴 수 있습니다.
- `npm ci --ignore-scripts` 후 `npm test` 실행. 검수용 이미지 생성과 운영 전환은 독립 절차입니다. Git에는 개별 수집 공고나 원천 응답을 포함하지 않습니다.

## 이전 버전 기록

# Builder v0.2.1 · 시니어 일자리 길잡이

현재 공식 모드는 매시 정각과 시작할 때에만 목록과 상세를 미리 수집하며, MCP 검색에는 외부 요청이 없습니다. 정각 갱신과 6시간 만료, 고용24 원문 대조, 데이터 범위, 사용법은 [웹 및 운영 안내](../web/README.md)를 참조하세요. 아래의 실시간 호출 및 고정 응답 설명은 구 버전의 기록입니다.

# Builder MCP review candidate

The container defaults to `MODE=official`. Supply the decoded public data portal key as the Builder server secret `SENIOR_JOBS_API_KEY`. Official mode uses bounded read-only HTTPS requests to the Korean public data portal with redirects disabled. It does not use a container snapshot, cache or local scheduler. A fresh MCP connection can query the source independently. The earlier fixture mode and its local commands remain available with `MODE=fixture`.

The public API covers company-registered senior job listings. This is partial coverage. The API catalog URL is identified separately from a posting URL. The API schema does not document an original posting URL or structured salary/work-hours fields. They remain missing. The description is returned as source text. There is no verified alternative source mapping for those fields in this archive.

From the archive root run `docker build -t senior-jobs-builder builder/internal-mcp`. Set the secret in the shell and start with `docker run --rm -p 127.0.0.1:8000:8000 -e SENIOR_JOBS_API_KEY senior-jobs-builder`. In Builder use the Dockerfile directory as the build context, port 8000, and MCP path /mcp. Keep verification traffic within the approved team environment. Real API credentials, Builder egress, the actual container image, vulnerability scanning and Builder UI verification must be checked in that environment.

Below is the original local fixture documentation.

# Local fixture-only auto-refresh candidate

**Not a deployed integration. No official live source, platform-team storage, platform scheduling, egress authorization or zero-cost assurance is verified.** This directory is an isolated, dependency-free Node candidate. Nothing outside it is changed. No actual credential is needed or consumed. A `fixtureOnly` marker is a contract flag, not independently verified provenance.

## Data flow and boundaries

`injected complete fixture -> one-shot writer / local scheduler -> atomic filesystem snapshot -> separate read-only HTTP MCP process :8000`

- Fixture is synthetic, intentionally contains no original posting URL or recruiter number. Never treat its listed 접수중 status as verified current recruitment.
- Reader imports only read-store, schema, service and the vendored detail contract. It does not import the writer, scheduler or source. Query handling makes no upstream requests and does not write snapshots, logs, caches or refresh state.
- Filesystem persistence is local only. Deployment durability and shared-volume semantics are not proven. In a container mount the SAME snapshot volume read-write for writer and read-only for reader. Reader never silently falls back to the repository's real bundled dataset.
- Writer defaults to fixture. Every non-fixture mode fails before source invocation. There is NO approved authenticated official adapter. `SENIOR_JOBS_API_KEY` is never accessed by runtime code. Future access may be implemented only inside a separately approved, explicitly authenticated official adapter path, not at module import, query handling or fixture initialization. No endpoint/auth scheme is guessed.
- Separate approvals still required: official endpoint/schema and authentication; storage ownership/persistence; scheduler service/permissions; network/egress; request quotas, hosting/storage/scheduling/all-cost checks. Environment flags cannot bypass these gates in this candidate.

## Run locally (Node 22+, tested with Node 26.5.0)

From repository root:

```sh
node --test builder/internal-mcp/test/*.test.js
node builder/internal-mcp/refresh-cli.js
node builder/internal-mcp/server.js
```

The writer creates `builder/internal-mcp/state/snapshot.json`; the separate server reads it at `http://127.0.0.1:8000/mcp`. It can start before a snapshot exists, but tool calls fail closed with `SNAPSHOT_UNAVAILABLE`. Stop with SIGINT/SIGTERM. Restarting the reader reloads the durable file, not previous process memory.

Optional independent scheduler process:

```sh
INTERVAL_MS=60000 node builder/internal-mcp/scheduler-cli.js
```

Scheduler runs immediately, then waits the interval **after** each settled run. SIGINT/SIGTERM waits for the active operation and cancels future scheduling. An injected source that never settles can prevent graceful stop: there is no preemptive cancellation. This loop is not evidence of a platform scheduler.

Configuration: `MODE` (only `fixture` accepted), `SNAPSHOT_PATH`, writer-only `FIXTURE_PATH`, scheduler-only `INTERVAL_MS` (integer >=10), reader binds to fixed `0.0.0.0:8000` and ignores `PORT`/`HOST`. No dotenv or dependency installation. No secrets printed. Source exceptions become generic errors without payloads.

## Fixture / persistence contract

See `fixtures/jobs.json`. A source must return `{fixtureOnly:true, complete:true, expectedCount, snapshot}`. Count must exactly match jobs. Empty complete fixtures are accepted. Missing pages, partial batches, malformed fields, orphan details and duplicate IDs (including identical duplicates) are rejected, never merged into the current snapshot. The assertion of completeness is only as trustworthy as the injected fixture source; this does not validate any remote paging protocol.

Canonical sorted-object JSON plus SHA-256 enables changed-only writes. Array ordering and observation timestamps are significant: changing them is a new snapshot. Byte-identical logical objects with reordered keys are unchanged. No-op refresh does not rewrite snapshot or mtime (a transient exclusive lock is still used). Snapshot limits: 10,000 jobs, 8 MiB canonical payload, depth 16, per-string bounds. Credential-shaped object keys are rejected, but arbitrary textual secrets are NOT generally detectable: inject only controlled synthetic fixtures.

Writer holds an exclusive `.lock` while checking/publishing. One writer per volume; competing writers fail closed. Crash-left locks require operator review/removal while no writer is running. It writes a unique same-directory temp file mode 0600, fsyncs it, atomically renames, then fsyncs the directory. Invalid/partial source preserves existing bytes. Corrupt existing disk snapshots are not overwritten automatically. Post-rename directory fsync failure raises `SNAPSHOT_PUBLISHED_DURABILITY_UNCONFIRMED` with `published:true`: publication may already be visible but crash durability is unconfirmed; the CLI reports only generic failure. POSIX local filesystem semantics assumed; network filesystems and sudden power-loss behavior unverified. Temp files left by a process kill require operator cleanup.

Reader validates checksum/schema every query. An already-running reader can retain its last good snapshot **in memory** if disk becomes corrupt; `storageState:last_known_good_memory` discloses this. A restarted reader with corrupt disk fails closed. There is no automatic disk-backup recovery or retention archive. SHA-256 detects accidental modification, not malicious modification by a writer with filesystem access. Mounting state read-only for reader is recommended enforcement beyond code separation.

## MCP transport and tool compatibility

Stateless Streamable HTTP JSON response transport, `POST /mcp`; no SSE stream, sessions, batching or resumability. GET/DELETE return 405. POST requires `Content-Type: application/json` and `Accept: application/json, text/event-stream`. Optional `MCP-Protocol-Version` must be `2025-06-18`. Initialize negotiates that version. Supported methods: initialize, notifications/initialized (202 empty), ping, tools/list, tools/call. Unknown notifications are rejected. JSON-RPC IDs must be bounded strings or safe integers; null is rejected. Body max 64 KiB; header/request/socket timeouts configured. Origins denied by default; in-process explicit allowlist available, no permissive CORS. Standalone and container host binding is fixed at 0.0.0.0; use an isolated local environment and publish containers to loopback only. No authentication is implemented: do not expose to an untrusted network.

Canonical tool names and argument schemas retained: `describe_search_options`, `search_jobs`, `get_job_details`. Unknown arguments and invalid types/ranges rejected. Detail `requestedFields` must be distinct known fields. Results include MCP text and structuredContent, fixture/coverage/storage/observedAt fields and `liveNowVerified:false`.

**Incomplete production compatibility:** this deliberately small fixture search does simple substring matching and paging, not the existing curation, Korean region normalization, current-date eligibility or distribution/conversation-guide engines. It lists stored rows, NOT verified currently recruiting jobs. employmentCode has no fixture evidence and yields no matches; anyRegion/anyWork are accepted schema flags but do not override supplied keyword/region. Empty results are only within the fixture. Do not replace production MCP with this service unchanged.

`lib/detail-contract.js` is an unchanged copy of repository `lib/detail-contract.js` (v2.0.0) to retain the evidence, unknown/conflicting fields, mandatory recruiting contact, general-help distinction, fallback and client-investigation contract without importing real bundled jobs. Existing `api/mcp.js`, `lib/protocol.js` and `lib/jobs.js` were reviewed; requested root `lib/service.js` did not exist at the starting commit. Detail fixture observations remain synthetic even if the inherited contract labels their internal evidence state verified. No real official verification is implied.

## Container (Dockerfile-directory context)

```sh
docker build -f builder/internal-mcp/Dockerfile -t senior-jobs-fixture builder/internal-mcp
```

Image runs as UID/GID 1000:1000, no npm install. Supply a mounted `/state` directory writable by node (uid 1000) for writer, and read-only for reader. Run writer command `node refresh-cli.js`, then the default reader command with `-p 127.0.0.1:8000:8000`. Container build/run has NOT been verified here because Docker is unavailable. Building fetches the base image unless cached; no image build or external request was made during local implementation.

## Tests and limits of evidence

`node:test` covers fixture refresh/restart read, idempotence and mtime, changed-only writes, malformed/partial/conflicting IDs preserving bytes, corrupt snapshot handling, checksums, writer lock, fail-closed production mode, isolated fake-secret non-leakage, detail evidence, actual loopback HTTP MCP/error handling, query no-write bytes/mtime/directory checks, periodic refresh/no-overlap/stop. Only loopback test requests; no live official calls. These are local contract tests, not proof of approved official access, production compatibility, power-loss durability, platform integration or total cost.

