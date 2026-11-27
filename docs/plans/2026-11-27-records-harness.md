---
title: 개발 기록 하네스 구현 계획
date: 2026-11-27
type: plan
area: [records, harness]
status: draft
related: [docs/specs/2026-11-27-records-harness-design.md]
---

# 개발 기록 하네스 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 대화 한 번마다 프롬프트·응답 원문, 결정 이유(일지), 전후 캡처를 `docs/`에 자동으로 남기는 Claude Code 훅·스크립트·스킬을 만든다.

**Architecture:** `UserPromptSubmit` 훅이 대화 번호를 발급하고 프롬프트 원문과 작업 트리 스냅숏, before 캡처를 남긴다. `Stop` 훅이 transcript에서 응답 원문을 꺼내 기록하고, 스냅숏을 비교해 코드 변경이 있으면 after 캡처·전후 비교 문서를 만들고 일지 누락 시 한 번 막는다. "왜"는 CLAUDE.md 규칙과 스킬로 Claude가 쓴다.

**Tech Stack:** Node.js 22(ESM, `node:test`), `yaml`(대상 정의 파싱), `playwright`(페이지 캡처, Chromium).

**Spec:** `docs/specs/2026-11-27-records-harness-design.md`

## Global Constraints

- 기록 정본은 레포의 `docs/`다. 외부 동기화 없음.
- 대화 번호 형식: `YYYY-MM-DD-T###` (예: `2026-11-28-T014`), 날짜별 001부터, 날짜는 로컬 시간대(Asia/Seoul) 기준이며 프롬프트 제출 시각의 날짜를 쓴다.
- 경로: `docs/conversations/YYYY-MM-DD.md`, `docs/devlog/YYYY-MM-DD.md`, `docs/changes/YYYY-MM-DD-T###.md`, `docs/assets/captures/YYYY-MM-DD/T###/{before,after}/`, 캡처 대상 정의 `scripts/capture/targets.yaml`.
- 모든 문서 맨 위 공통 머리말: `title`, `date`, `type`(conversation|devlog|adr|troubleshooting|experiment|spec|change|planning|plan), `area`, `status`, `related`.
- 결정 주체 표기([직접 결정] 등)를 어떤 문서에도 넣지 않는다.
- 훅은 "왜"를 지어내지 않는다. 훅이 쓰는 것은 원문, 캡처, 파일 목록, 링크뿐이다.
- "코드 변경" = `docs/`와 `.claude/state/` 밖 파일(추적·미추적, `.gitignore` 제외)의 내용 변화.
- 일지 누락 시 Stop을 한 번만 막는다. `stop_hook_active`가 true면 막지 않는다.
- 커밋 전 확인 훅은 이번 범위에서 만들지 않는다(설계 문서 최종본에 없음).
- `UserPromptSubmit` 훅은 표준 출력에 아무것도 쓰지 않는다(대화 맥락 오염 방지).
- 훅은 어떤 오류에도 종료 코드 0으로 끝나고, 오류는 `.claude/state/records/errors.log`에 남긴다.
- 화면 아닌 결과(테스트, curl 등)는 텍스트로 저장한다. 이미지로 바꾸지 않는다.

## Review Focus

- 프롬프트나 응답에 API 키·토큰·비밀번호가 섞임 → 원문 기록에서 `[REDACTED]`로 가려져야 한다. (Task 1)
- 훅 내부 오류(git 없음, docs 쓰기 실패, transcript 없음) → 사용자 세션은 아무 영향 없이 계속되고 errors.log에만 남아야 한다. (Task 3)
- 대응하는 UserPromptSubmit 상태 없이 Stop이 실행됨(훅 설치 직후, 상태 파일 유실) → 새 대화 번호로 응답만 기록하고 변경 판정·차단은 건너뛴다. (Task 3)
- 프롬프트·응답 본문에 ``` 나 `## 2026-...-T001` 같은 줄이 포함됨 → 대화·일지 문서 구조가 깨지지 않고, 일지 항목 판정이 본문 인용에 속지 않아야 한다. (Task 2, Task 3)
- 두 세션이 같은 레포에서 동시에 프롬프트를 제출 → 대화 번호가 중복되지 않는다. (Task 1)

---

## File Structure

```
package.json                         devDependencies(yaml, playwright), "test" 스크립트
.gitignore                           node_modules/, .claude/state/
.claude/settings.json                훅 등록
AGENTS.md, CLAUDE.md                 docs/guides/ 목차(조율 세션이 작성)
scripts/records/lib/redact.mjs       비밀값 가림
scripts/records/lib/turn.mjs         대화 번호 발급, 세션별 대화 상태 저장·로드
scripts/records/lib/snapshot.mjs     작업 트리 스냅숏·비교
scripts/records/lib/transcript.mjs   transcript JSONL에서 마지막 대화 응답 추출
scripts/records/lib/markdown.mjs     안전한 펜스 감싸기, 머리말 생성
scripts/records/lib/conversation.mjs 대화 원문 문서 추가
scripts/records/lib/devlog.mjs       일지 항목 존재 판정
scripts/records/lib/changes.mjs      전후 비교 문서 생성
scripts/records/lib/paths.mjs        루트·날짜·경로 계산
scripts/records/hooks/user-prompt-submit.mjs
scripts/records/hooks/stop.mjs
scripts/records/backfill.mjs         기존 transcript → 대화 원문 문서
scripts/capture/targets.yaml         캡처 대상 정의(초기 빈 목록)
scripts/capture/capture.mjs          캡처 실행기(CLI + 함수)
scripts/records/test/*.test.mjs      테스트
.agents/skills/{adr,troubleshoot,experiment,capture}/SKILL.md (.claude/skills에 링크)
scripts/records/lib/flow.mjs          공용 기록 흐름(시작·편집 기록·종료)
scripts/records/record.mjs           공용 기록 명령(모든 에이전트)
scripts/records/hooks/post-tool-use.mjs
```

---

### Task 1: 기반 — 패키지, 비밀값 가림, 대화 번호·상태

**Files:**
- Create: `package.json`, `.gitignore`, `scripts/records/lib/paths.mjs`, `scripts/records/lib/redact.mjs`, `scripts/records/lib/turn.mjs`
- Test: `scripts/records/test/redact.test.mjs`, `scripts/records/test/turn.test.mjs`

**Interfaces:**
- Produces:
  - `paths.mjs`: `repoRoot(): string` (`RECORDS_ROOT` 환경변수 우선, 없으면 `CLAUDE_PROJECT_DIR`, 없으면 `process.cwd()`), `localDate(d: Date): string` (`YYYY-MM-DD`, Asia/Seoul), `localTime(d: Date): string` (`HH:MM`), `stateDir(root): string` (`<root>/.claude/state/records`)
  - `redact.mjs`: `redact(text: string): string`
  - `turn.mjs`: `allocateTurnId(root: string, date: string): string` → `"2026-11-28-T001"`; `saveTurn(root, sessionId, state: TurnState): void`; `loadTurn(root, sessionId): TurnState | null`; `clearTurn(root, sessionId): void`
  - `TurnState = { turnId: string, date: string, startedAt: string, snapshot: Record<string,string> | null, captureDir: string | null }`

- [ ] **Step 0: 브랜치와 초기 커밋**

```bash
git checkout -b records-harness
git add docs/
git commit -m "docs: 서비스 기획과 기록 하네스 설계 추가"
```

- [ ] **Step 1: package.json, .gitignore 작성**

`package.json`: `"type": "module"`, `"private": true`, `"scripts": {"test": "node --test scripts/"}`, devDependencies `yaml`, `playwright` (설치 시점 최신 안정판, lock 파일로 고정). `.gitignore`: `node_modules/`, `.claude/state/`.
Run: `npm install && npx playwright install chromium`
Expected: 오류 없이 완료.

- [ ] **Step 2: 실패하는 테스트 작성**

```js
// redact.test.mjs
test('API 키와 토큰을 가린다', () => {
  assert.equal(redact('key sk-ant-api03-abcdefghijklmnopqrstuv'), 'key [REDACTED]');
  assert.equal(redact('ghp_0123456789abcdefghijklmnopqrstuvwxyz'), '[REDACTED]');
  assert.equal(redact('AKIAABCDEFGHIJKLMNOP'), '[REDACTED]');
  assert.equal(redact('Authorization: Bearer eyJhbGciOi.abc.def'), 'Authorization: Bearer [REDACTED]');
  assert.equal(redact('password=hunter2 다음'), 'password=[REDACTED] 다음');
  assert.equal(redact('TOSS_SECRET_KEY: test_sk_abc123'), 'TOSS_SECRET_KEY: [REDACTED]');
});
test('일반 문장은 그대로 둔다', () => {
  assert.equal(redact('비관적 락으로 성공 1건 고정'), '비관적 락으로 성공 1건 고정');
});
// turn.test.mjs (임시 디렉터리를 root로)
test('날짜별로 001부터 증가한다', () => {
  assert.equal(allocateTurnId(root, '2026-11-28'), '2026-11-28-T001');
  assert.equal(allocateTurnId(root, '2026-11-28'), '2026-11-28-T002');
  assert.equal(allocateTurnId(root, '2026-11-29'), '2026-11-29-T001');
});
test('동시에 20번 발급해도 중복이 없다', async () => {
  // 자식 프로세스 20개가 같은 root·날짜로 allocateTurnId 호출
  assert.equal(new Set(ids).size, 20);
});
test('세션별 상태를 저장·로드·삭제한다', () => {
  saveTurn(root, 's1', st); assert.deepEqual(loadTurn(root, 's1'), st);
  assert.equal(loadTurn(root, 's2'), null);
  clearTurn(root, 's1'); assert.equal(loadTurn(root, 's1'), null);
});
test('localDate는 Asia/Seoul 기준이다', () => {
  assert.equal(localDate(new Date('2026-11-27T15:30:00Z')), '2026-11-28');
});
```

- [ ] **Step 3: 실패 확인** — Run: `npm test` / Expected: FAIL (모듈 없음)

- [ ] **Step 4: 구현**

`redact`: 패턴 목록 — `sk-[A-Za-z0-9_-]{20,}`, `gh[pousr]_[A-Za-z0-9]{30,}`, `AKIA[0-9A-Z]{16}`, `Bearer\s+\S+`의 토큰 부분, `(password|passwd|secret|token|api[_-]?key|[A-Z_]*SECRET[A-Z_]*|[A-Z_]*KEY)\s*[:=]\s*\S+`의 값 부분. `allocateTurnId`: `stateDir/counters/<date>` 파일을 `mkdir` 기반 잠금(`stateDir/lock`, 최대 2초 재시도)으로 보호해 읽고·증가·쓰기. 상태 파일은 `stateDir/turns/<sessionId>.json`.

- [ ] **Step 5: 통과 확인** — Run: `npm test` / Expected: PASS

- [ ] **Step 6: Commit** — `git commit -m "feat(records): 비밀값 가림과 대화 번호 발급"`

---

### Task 2: 스냅숏, transcript 추출, 마크다운 안전 처리

**Files:**
- Create: `scripts/records/lib/snapshot.mjs`, `scripts/records/lib/transcript.mjs`, `scripts/records/lib/markdown.mjs`
- Test: `scripts/records/test/snapshot.test.mjs`, `scripts/records/test/transcript.test.mjs`, `scripts/records/test/markdown.test.mjs`

**Interfaces:**
- Produces:
  - `snapshot(root: string): Record<string,string>` — `git ls-files -co --exclude-standard` 결과 중 `docs/`, `.claude/state/` 밖 파일의 경로→sha1
  - `diffSnapshots(a, b): string[]` — 추가·삭제·변경 경로, 정렬
  - `lastTurnResponse(transcriptPath: string): string` — 마지막 실제 사용자 프롬프트 이후 메인 스레드 assistant `text` 블록을 빈 줄로 이어 붙임
  - `fence(text: string, info?: string): string` — 본문의 가장 긴 백틱 연속보다 1개 긴 펜스로 감쌈(최소 3)
  - `frontmatter(fields: object): string` — `---\n...yaml...\n---\n`

- [ ] **Step 1: 실패하는 테스트 작성**

```js
// snapshot.test.mjs (임시 git 레포)
test('docs/와 .claude/state/ 변경은 무시한다', () => {
  const a = snapshot(repo); write('docs/x.md'); write('.claude/state/y');
  assert.deepEqual(diffSnapshots(a, snapshot(repo)), []);
});
test('코드 추가·수정·삭제를 잡는다', () => {
  const a = snapshot(repo); write('src/A.java'); modify('README.md'); remove('old.txt');
  assert.deepEqual(diffSnapshots(a, snapshot(repo)), ['README.md', 'old.txt', 'src/A.java']);
});
test('.gitignore 대상은 무시한다', () => { /* node_modules/x 생성 → [] */ });

// transcript.test.mjs (fixture JSONL)
test('마지막 프롬프트 이후 메인 스레드 텍스트만 모은다', () => {
  // fixture: user(text "첫 질문") → assistant(text "A1") → user(text "둘째") →
  //          assistant(thinking) → assistant(tool_use) → user(tool_result) →
  //          assistant(text "B1", isSidechain:true) → assistant(text "B2") → assistant(text "B3")
  assert.equal(lastTurnResponse(fx), 'B2\n\nB3');
});
test('isMeta 사용자 항목은 프롬프트로 보지 않는다', () => { /* isMeta user 뒤 text도 포함 */ });
test('파일이 없으면 빈 문자열', () => assert.equal(lastTurnResponse('/nope.jsonl'), ''));

// markdown.test.mjs
test('본문에 ``` 가 있으면 더 긴 펜스를 쓴다', () => {
  assert.ok(fence('a\n```js\nx\n```').startsWith('````'));
});
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` / Expected: FAIL

- [ ] **Step 3: 구현** — "실제 사용자 프롬프트" = `type:"user"`, `isSidechain` 아님, `isMeta` 아님, content가 문자열이거나 `tool_result`가 없는 배열. transcript가 아직 쓰이는 중일 수 있으므로 마지막 줄 JSON 파싱 실패는 무시.

- [ ] **Step 4: 통과 확인** — Run: `npm test` / Expected: PASS

- [ ] **Step 5: Commit** — `git commit -m "feat(records): 스냅숏 비교와 transcript 응답 추출"`

---

### Task 3: 대화 원문·일지 판정과 두 훅(캡처 제외)

**Files:**
- Create: `scripts/records/lib/conversation.mjs`, `scripts/records/lib/devlog.mjs`, `scripts/records/hooks/user-prompt-submit.mjs`, `scripts/records/hooks/stop.mjs`, `.claude/settings.json`
- Test: `scripts/records/test/hooks.test.mjs`

**Interfaces:**
- Consumes: Task 1·2 전부
- Produces:
  - `appendPrompt(root, date, turnId, time, prompt): void` — 파일이 없으면 머리말(`type: conversation`, `title: "<date> 대화 원문"`)부터 생성. 추가 형식: `## <turnId> · <time>` / `### 사용자` / `fence(redact(prompt), "text")`
  - `appendResponse(root, date, turnId, response, note?: string): void` — `### 응답` / `fence(redact(response), "markdown")`; `note`가 있으면 그 앞에 `> <note>`
  - `hasDevlogEntry(root, date, turnId): boolean` — `docs/devlog/<date>.md`에서 펜스 밖에 정확히 `## <turnId>`로 시작하는 줄이 있는지
  - 훅 공통: stdin JSON(`session_id`, `transcript_path`, `prompt`, `stop_hook_active`)을 읽고, 전체를 try/catch로 감싸 오류는 `errors.log`에 쓰고 종료 코드 0
  - Stop 차단 출력: `{"decision":"block","reason":"이번 대화(<turnId>)에서 코드가 바뀌었습니다(<파일 목록 최대 10개>). docs/devlog/<date>.md에 '## <turnId>' 항목으로 요청 요약, 한 일, 결정과 이유, 결과를 쓰고 끝내세요."}`

- [ ] **Step 1: 실패하는 테스트 작성** (임시 git 레포를 `RECORDS_ROOT`로, 훅을 자식 프로세스로 실행해 stdin 주입)

```js
test('프롬프트 → 응답이 같은 대화 번호로 기록된다', () => {
  runHook('user-prompt-submit', { session_id: 's', prompt: '좌석 락 넣어줘' });
  runHook('stop', { session_id: 's', transcript_path: fx('B2'), stop_hook_active: false });
  const doc = read('docs/conversations/<today>.md');
  assert.match(doc, /## \d{4}-\d{2}-\d{2}-T001 · \d{2}:\d{2}/);
  assert.match(doc, /### 사용자\n```text\n좌석 락 넣어줘\n```/);
  assert.match(doc, /### 응답\n```markdown\nB2\n```/);
});
test('UserPromptSubmit은 표준 출력이 비어 있다', () => assert.equal(out.stdout, ''));
test('코드 변경 + 일지 없음 → 한 번 막는다', () => {
  // prompt 후 src/A.java 생성 → stop
  assert.equal(JSON.parse(out.stdout).decision, 'block');
  assert.match(JSON.parse(out.stdout).reason, /src\/A\.java/);
});
test('stop_hook_active면 막지 않는다', () => assert.equal(out.stdout.trim(), ''));
test('일지에 항목이 있으면 막지 않는다', () => { /* devlog에 "## <turnId>" 작성 후 stop → stdout 비어 있음 */ });
test('응답 본문 펜스 안의 "## <turnId>"는 일지 항목으로 치지 않는다', () => {
  // devlog: "```\n## 2026-11-28-T001\n```" 만 있음 → hasDevlogEntry false
});
test('코드 변경 없으면 막지 않고 상태를 지운다', () => { /* loadTurn === null */ });
test('상태 없이 Stop만 오면 새 번호로 응답만 기록한다', () => {
  // prompt 훅 없이 stop → 문서에 "## ...-T001" + "> 프롬프트 기록 없음", stdout 비어 있음
});
test('훅 내부 오류는 종료 코드 0, errors.log에 남는다', () => {
  // RECORDS_ROOT를 git 레포가 아닌 디렉터리로 → exit 0, errors.log 존재
});
test('비밀값이 원문에서 가려진다', () => { /* prompt에 sk-... 포함 → 문서에 [REDACTED] */ });
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` / Expected: FAIL

- [ ] **Step 3: 구현** — `user-prompt-submit.mjs`: 날짜·번호 발급 → `appendPrompt` → `saveTurn({snapshot: snapshot(root), captureDir: null, ...})`. `stop.mjs`: `loadTurn`; 없으면 새 번호 발급 후 `appendResponse(..., note: "프롬프트 기록 없음")`만 하고 끝. 있으면 `appendResponse` → `diffSnapshots` → 변경 없으면 `clearTurn`; 변경 있고 `!stop_hook_active && !hasDevlogEntry`면 차단 JSON 출력(상태 유지, 다음 Stop에서 응답을 다시 기록하지 않도록 `responseLogged: true`를 상태에 저장); 그 외 `clearTurn`. 응답 추출 전 transcript 마지막 항목이 assistant `text`가 아니면 200ms 간격 최대 3회 재시도.

`.claude/settings.json`:
```json
{"hooks":{
  "UserPromptSubmit":[{"hooks":[{"type":"command","command":"node \"$CLAUDE_PROJECT_DIR/scripts/records/hooks/user-prompt-submit.mjs\"","timeout":60}]}],
  "Stop":[{"hooks":[{"type":"command","command":"node \"$CLAUDE_PROJECT_DIR/scripts/records/hooks/stop.mjs\"","timeout":180}]}]
}}
```

- [ ] **Step 4: 통과 확인** — Run: `npm test` / Expected: PASS

- [ ] **Step 5: Commit** — `git commit -m "feat(records): 대화 원문 기록과 일지 누락 차단 훅"`

---

### Task 4: 캡처 실행기

**Files:**
- Create: `scripts/capture/capture.mjs`, `scripts/capture/targets.yaml`
- Test: `scripts/records/test/capture.test.mjs`

**Interfaces:**
- Produces:
  - `runCapture({ root, targetsPath, outDir, autoOnly: boolean, names?: string[], deadlineMs?: number }): Promise<CaptureMeta>` — `deadlineMs`가 지나면 남은 대상은 `skipped`("전체 시간 초과")
  - CLI: `node scripts/capture/capture.mjs <outDir> [--auto] [name...]`
  - `CaptureMeta = { capturedAt, commit: string|null, dirty: boolean|null, targets: [{ name, type, status: "ok"|"skipped"|"failed", file?, reason?, httpStatus?: number, definition: object }] }` — `outDir/meta.json`에도 저장. `dirty`는 `docs/`·`.claude/state/`를 뺀 작업 트리 변경 여부이고 git을 쓸 수 없으면 null. `definition`은 그 대상의 원래 정의(전후 조건 비교용). 명령 출력은 `redact()`를 거쳐 저장(2026-11-27 Task 4 검토 반영).
  - 대상 스키마: `{ name, type: "page"|"command", auto?: boolean, url?, viewport?: {width,height}, waitFor?: string(CSS 선택자), run?: string, timeout?: number(초, 기본 page 30 / command 120) }`
  - 출력 파일: page → `<name>.png`(전체 페이지), command → `<name>.txt`(`$ <run>` / stdout / stderr / `exit <code>`)
- `targets.yaml` 초기값: `targets: []`와 page·command 예시를 주석으로.

- [ ] **Step 1: 실패하는 테스트 작성**

```js
test('command 대상은 출력과 종료 코드를 텍스트로 남긴다', async () => {
  // targets: [{name:'echo', type:'command', run:'echo 안녕', auto:true}]
  const m = await runCapture({ ..., autoOnly: true });
  assert.equal(m.targets[0].status, 'ok');
  assert.match(read(out + '/echo.txt'), /\$ echo 안녕\n안녕\n[\s\S]*exit 0/);
});
test('autoOnly면 auto가 아닌 대상은 건너뛴다', async () => { /* targets 길이 1, auto 대상만 */ });
test('서버가 안 떠 있으면 page는 skipped', async () => {
  // url http://127.0.0.1:59999/ → status 'skipped', reason에 '응답 없음'
});
test('page 대상은 PNG를 남긴다', async () => {
  // node:http 로 임시 서버 → status 'ok', png 시그니처 확인
});
test('command 시간 초과는 failed', async () => { /* run:'sleep 5', timeout:1 */ });
test('meta.json에 commit·dirty가 기록된다', async () => {});
test('대상이 없으면 빈 targets로 meta만 남긴다', async () => {});
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` / Expected: FAIL

- [ ] **Step 3: 구현** — page는 먼저 `fetch(url, {signal: AbortSignal.timeout(1500)})`로 확인, 실패 시 skipped. 브라우저는 대상이 하나라도 있을 때만 한 번 띄워 재사용.

- [ ] **Step 4: 통과 확인** — Run: `npm test` / Expected: PASS

- [ ] **Step 5: Commit** — `git commit -m "feat(capture): 화면·명령 캡처 실행기"`

---

### Task 5: 훅에 전후 캡처와 비교 문서 연결

**Files:**
- Create: `scripts/records/lib/changes.mjs`
- Modify: `scripts/records/hooks/user-prompt-submit.mjs`, `scripts/records/hooks/stop.mjs`
- Test: `scripts/records/test/changes.test.mjs`, `scripts/records/test/hooks.test.mjs`(추가)

**Interfaces:**
- Consumes: `runCapture` (Task 4), `TurnState.captureDir`
- Produces: `writeChangeDoc(root, { date, turnId, prompt, changedFiles: string[], before: CaptureMeta, after: CaptureMeta }): string|null` — 경로 반환, 양쪽 모두 `ok`인 대상이 하나도 없으면 문서를 만들지 않고 `null`
  - 문서: 머리말(`type: change`, `title: "<turnId> 전후 비교"`, `related`: 대화 원문·일지 경로) → `## 요청`(redact된 프롬프트 첫 300자) → `## 바뀐 파일` → 대상별 `## <name>`: page는 전/후 이미지 표(`| 전 | 후 |`), command는 전/후 텍스트 펜스 → `## 이유` 한 줄: `docs/devlog/<date>.md#<turnId>` 링크

- [ ] **Step 1: 실패하는 테스트 작성**

```js
test('변경 없는 대화는 before 디렉터리를 지운다', () => {
  // targets에 auto command 1개, prompt → stop(변경 없음) → captures/<date>/T001 없음
});
test('변경 있는 대화는 after를 찍고 비교 문서를 만든다', () => {
  // prompt → src/A.java → devlog 항목 작성 → stop
  // captures/<date>/T001/{before,after}/meta.json 존재, docs/changes/<date>-T001.md 존재
  // 문서에 '## 바뀐 파일', 'src/A.java', '| 전 | 후 |' 또는 텍스트 펜스
});
test('막혔다가 다시 Stop될 때 after를 두 번 찍지 않는다', () => {});
test('캡처 대상이 없으면 비교 문서를 만들지 않는다', () => { /* writeChangeDoc → null */ });
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` / Expected: FAIL

- [ ] **Step 3: 구현** — 훅에서 부를 때 `runCapture`에 `deadlineMs`를 넘기고, 그 값은 훅 timeout(UserPromptSubmit 60초, Stop 180초)보다 충분히 작게(각 40초, 120초) 잡는다. 전후 `definition`이 다르면 비교 문서에 "조건 다름"을 표시한다. UserPromptSubmit: `targets.yaml`에 auto 대상이 있을 때만 `before` 캡처, `captureDir` 저장. Stop: 변경 있으면 일지 판정 전에 `after` 캡처(상태에 `afterCaptured: true`), 비교 문서 생성. 변경 없으면 `captureDir` 삭제.

- [ ] **Step 4: 통과 확인** — Run: `npm test` / Expected: PASS

- [ ] **Step 5: Commit** — `git commit -m "feat(records): 대화별 전후 캡처와 비교 문서"`

---

> **2026-11-27 계획 변경:** 설계 문서 "다중 에이전트 기록" 절 승인에 따라 Task 6·7을 새로 넣고, 원래 Task 6(스킬·백필)을 Task 8로, 원래 Task 7(실제 세션 검증)을 Task 9로 옮겼다. `CLAUDE.md`·`AGENTS.md`는 조율 세션이 `docs/guides/` 목차로 이미 작성했으므로 구현 Task에서 만들지 않는다. Task 3 검토 반영(응답 도중 재프롬프트 → `### 사용자 (추가)`, 차단 뒤 응답 → `### 응답 (이어서)`)은 Task 3 수정으로 끝났다고 전제한다.

### Task 6: 공용 기록 흐름, 세션별 편집 판정, Orca 메시지 표시

**Files:**
- Create: `scripts/records/lib/flow.mjs`, `scripts/records/record.mjs`, `scripts/records/hooks/post-tool-use.mjs`
- Modify: `scripts/records/hooks/user-prompt-submit.mjs`, `scripts/records/hooks/stop.mjs`, `scripts/records/lib/conversation.mjs`, `.claude/settings.json`
- Test: `scripts/records/test/flow.test.mjs`, `scripts/records/test/record-cli.test.mjs`, `scripts/records/test/hooks.test.mjs`(갱신)

**Interfaces:**
- Consumes: Task 1~5 전부, Task 3 수정으로 생긴 진행 중 대화 상태
- Produces (`flow.mjs`):
  - `beginTurn({ root, sessionId, agent: string, model?: string, prompt: string|null, tracksEdits: boolean, now?: Date }): { turnId: string, continued: boolean }` — 진행 중 대화가 있으면 `continued: true`로 같은 대화에 덧붙인다. 새 대화 제목은 `## <turnId> · HH:MM · <agent>` (model이 있으면 `<agent>(<model>)`). `prompt`가 null이면 본문에 `> 프롬프트: Orca 작업 사양(훅에서 받지 못함)`.
  - `touchFiles({ root, sessionId, paths: string[] }): void` — 레포 상대 경로로 정규화해 상태의 `touched`에 합친다. 진행 중 대화가 없으면 아무것도 하지 않는다.
  - `finishTurn({ root, sessionId, response: string|null, stopActive: boolean, now?: Date }): { turnId: string|null, block: boolean, reason?: string, changedFiles: string[] }` — 응답 기록, 변경 판정, 캡처·비교 문서, 일지 판정, 상태 정리. Task 3·5의 Stop 로직을 이 함수로 옮긴다.
  - `currentTurn({ root, sessionId }): string|null`
  - 변경 판정: `tracksEdits`가 true면 `diffSnapshots(시작, 현재) ∩ touched`, false면 `diffSnapshots` 전체.
  - Orca 메시지 표시: 프롬프트가 `──── From:`으로 시작하면 `### 사용자` 대신 `### Orca 메시지`(추가 시 `### Orca 메시지 (추가)`).
- Produces (`record.mjs` CLI, 모든 하위 명령은 어떤 오류에도 종료 코드 0, 오류는 `errors.log`):
  - `start --agent <a> [--model <m>] [--session <id>] [--tracks-edits] [--prompt-file <p> | --prompt-stdin]` → 표준 출력에 대화 번호
  - `touch [--session <id>] <path...>`
  - `end [--session <id>] [--response-file <p>] [--stop-active] [--format text|block-json]` → 막아야 하면 `text`는 이유 한 줄, `block-json`은 `{"decision":"block","reason":"..."}`. 막을 필요가 없으면 출력 없음.
  - `current [--session <id>]` → 대화 번호 또는 빈 줄
  - `hook <agent> <event>` → 표준 입력의 훅 JSON을 읽어 해당 에이전트·이벤트에 맞게 위 동작으로 연결(Task 7이 에이전트별 매핑을 채운다; 이 Task에서는 `claude`만)
  - `--session` 생략 시 `ORCA_AGENT_SESSION_ID` 환경변수, 그것도 없으면 오류 기록 후 종료 0
- **셸 편집 정책(2026-11-27 검토 반영, 설계 '셸로 바꾼 파일' 참고):** PreToolUse(Bash) 스냅숏을 `tool_use_id`별 저장 → PostToolUse(Bash) 차이를 `touchFiles`. Stop에서 열린 다른 세션이 없으면 `diff − 다른 세션 touched`도 이 세션 변경으로 포함. 귀속되지 않은 차이는 errors.log와 대화 원문에 알림(차단 안 함). 경로는 realpath 정규화.
- Claude 훅: 세 진입점은 `flow.mjs`를 부르는 얇은 래퍼가 된다. `post-tool-use.mjs`는 `tool_name`이 `Edit|Write|MultiEdit|NotebookEdit`일 때 `tool_input.file_path`(NotebookEdit은 `notebook_path`)를 `touchFiles`. Claude는 `tracksEdits: true`.
- `.claude/settings.json`에 `PostToolUse` 등록: matcher `Edit|Write|MultiEdit|NotebookEdit`, timeout 10.

- [ ] **Step 1: 실패하는 테스트 작성**

```js
// flow.test.mjs (임시 git 레포)
test('다른 세션이 바꾼 파일로는 막히지 않는다', () => {
  beginTurn({ root, sessionId: 'a', agent: 'claude', prompt: 'x', tracksEdits: true });
  beginTurn({ root, sessionId: 'b', agent: 'codex', prompt: 'y', tracksEdits: true });
  write('src/B.java'); touchFiles({ root, sessionId: 'b', paths: ['src/B.java'] });
  assert.equal(finishTurn({ root, sessionId: 'a', response: 'ok', stopActive: false }).block, false);
  assert.equal(finishTurn({ root, sessionId: 'b', response: 'ok', stopActive: false }).block, true);
});
test('tracksEdits가 false면 작업 트리 전체 변경으로 판정한다', () => {});
test('Orca 메시지는 별도 제목으로 남는다', () => {
  beginTurn({ ..., prompt: '──── From: X (worker_done) ────\n본문' });
  assert.match(doc, /### Orca 메시지\n/);
});
test('프롬프트가 null이면 안내 문구를 남긴다', () => {});
test('제목에 에이전트와 모델이 들어간다', () => {
  // agent 'codex', model 'gpt-6.2-sol' → /## \S+-T001 · \d{2}:\d{2} · codex\(gpt-6\.2-sol\)/
});
test('touchFiles는 절대 경로를 레포 상대 경로로 바꾼다', () => {});
// record-cli.test.mjs
test('start → current → end가 같은 번호를 쓴다', () => {});
test('end --format block-json은 막을 때만 JSON을 낸다', () => {});
test('세션 ID가 없으면 종료 코드 0과 errors.log', () => {});
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` / Expected: FAIL
- [ ] **Step 3: 구현** — 기존 훅 로직을 `flow.mjs`로 옮기고 훅은 래퍼로 만든다. 기존 `hooks.test.mjs`의 모든 시나리오가 그대로 통과해야 한다.
- [ ] **Step 4: 통과 확인** — Run: `npm test` / Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "feat(records): 공용 기록 명령과 세션별 편집 판정"`

---

### Task 7: Codex·Antigravity·DeepSeek 훅 연결

**Files:**
- Create: 각 에이전트의 프로젝트 단위 훅 설정(위치는 Step 1에서 확인; 예상: `.codex/hooks.json`, `.agents/hooks.json`, dsh는 확인 필요), `scripts/records/test/fixtures/hooks/<agent>-<event>.json`
- Modify: `scripts/records/record.mjs`(`hook` 매핑), `docs/guides/records.md`("아직 구현 중" 절 갱신)
- Test: `scripts/records/test/agent-hooks.test.mjs`

**Interfaces:**
- Consumes: `record.mjs hook <agent> <event>` (Task 6)
- Produces: 에이전트별 이벤트 매핑
  - 모든 에이전트에 Task 6의 셸 편집 정책을 적용한다(셸 도구의 Pre/PostToolUse 스냅숏 차이를 touch).
  - `codex`: `UserPromptSubmit`→start(prompt), `PostToolUse`→touch(편집 도구의 경로, `apply_patch`는 패치 본문의 `*** Add/Update/Delete File:` 경로를 직접 추출하고 셸만 스냅숏 차이 — 2026-11-27 Task 7 검토 반영), `Stop`→end(`block-json` 지원 시)
  - `antigravity`: `PreInvocation`→start(진행 중 대화가 있으면 무시, prompt는 payload에 있으면 사용), `PostToolUse`→touch, `Stop`→end
  - `dsh`: `UserPromptSubmit`→start, `PostToolUse`→touch, `Stop`→end

- [ ] **Step 1: 실제 훅 입력 확인** — 각 CLI 문서(`~/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/hooks.md`, Codex·dsh 도움말)를 읽고, 임시 디렉터리에서 입력을 파일에 그대로 저장하는 기록용 훅으로 각 에이전트를 한 번씩 실행해 실제 payload를 `fixtures/hooks/`에 저장한다(비밀값 제거). 확인할 것: 프로젝트 단위 설정 위치, 세션 ID 필드, 프롬프트 필드, 편집 도구 이름과 경로 필드, Stop의 막기 출력 형식, 훅 신뢰(trust) 절차. **전역 설정(`~/.codex`, `~/.gemini`, `~/.dsh`)은 바꾸지 않는다.** 프로젝트 단위 설정이 없는 에이전트는 그 사실과 근거를 보고하고 그 에이전트는 규칙 기반(AGENTS.md)으로 남긴다.
- [ ] **Step 2: 실패하는 테스트 작성**

```js
// agent-hooks.test.mjs — 저장한 실제 payload fixture를 record.mjs hook에 넣어 검증
for (const agent of ['codex', 'antigravity', 'dsh']) {
  test(`${agent}: 시작 → 편집 → 종료가 한 대화로 기록되고 제목에 에이전트가 들어간다`, () => {});
  test(`${agent}: 편집 후 일지가 없으면 막거나(지원 시) 이유를 남긴다`, () => {});
}
test('antigravity: PreInvocation이 한 대화에서 여러 번 와도 대화는 하나다', () => {});
```

- [ ] **Step 3: 실패 확인 → 매핑 구현 → 통과 확인** — Run: `npm test` / Expected: PASS
- [ ] **Step 4: 프로젝트 훅 설정 파일 작성** — 명령은 `node "<레포 경로 변수>/scripts/records/record.mjs" hook <agent> <event>` 형태. 레포 경로 변수가 없는 에이전트는 `git rev-parse --show-toplevel`로 구한다.
- [ ] **Step 5: `docs/guides/records.md` 갱신** — "아직 구현 중" 절을 에이전트별 연결 상태(자동 / 규칙 기반)와 훅 신뢰 절차로 바꾼다.
- [ ] **Step 6: Commit** — `git commit -m "feat(records): Codex·Antigravity·DeepSeek 훅 연결"`

---

### Task 8: 기록 스킬, 기존 문서 정리, 하네스 이전 대화 백필

**Files:**
- Create: `.claude/skills/adr/SKILL.md`, `.claude/skills/troubleshoot/SKILL.md`, `.claude/skills/experiment/SKILL.md`, `.claude/skills/capture/SKILL.md`, `scripts/records/backfill.mjs`, `docs/conversations/2026-11-27-before-harness.md`(생성 결과)
- Modify: `docs/planning/2026-11-27-service-planning.md`(머리말 추가)
- Test: `scripts/records/test/backfill.test.mjs`

**Interfaces:**
- Consumes: `fence`, `frontmatter`, `redact`, `lastTurnResponse`의 프롬프트 판정 규칙
- Produces: CLI `node scripts/records/backfill.mjs <transcript.jsonl> <date> <out.md> [--until <ISO 시각>]` — `--until` 이전의 실제 사용자 프롬프트마다 `<date>-B###` 번호(001부터, 공용 대화 번호 카운터를 쓰지 않음)로 프롬프트·응답을 대화 원문 형식으로 `<out.md>`에 쓴다.

- [ ] **Step 1: 실패하는 테스트 작성**

```js
test('프롬프트 3개짜리 transcript는 B001~B003으로 기록된다', () => {
  // 각 섹션에 사용자/응답 펜스, tool_result·thinking·sidechain 제외, 공용 카운터 파일 생성 안 됨
});
test('--until 이후 프롬프트는 제외한다', () => {});
```

- [ ] **Step 2: 실패 확인 → 구현 → 통과 확인** — Run: `npm test` / Expected: PASS
- [ ] **Step 3: 스킬 작성** — 각 SKILL.md는 언제 쓰는지(`docs/guides/records.md` 기준), 경로·이름 규칙, 공통 머리말, 본문 섹션 순서, 현재 대화 번호는 `node scripts/records/record.mjs current`로 얻어 `related`에 넣는다는 것을 담는다. Claude 전용이 아니라 모든 에이전트가 읽을 수 있게 `.agents/skills/`에 두고 `.claude/skills/`에서 심볼릭 링크한다.
  - `adr`: `docs/adr/`의 다음 4자리 번호, 섹션 순서 배경 / 다섯 살도 이해할 설명 / 선택지 장단점 비교 표(장점·단점·비용·되돌리기 난이도) / 시각화(`docs/guides/diagrams.md` 규칙의 D2 그림, Mermaid 금지) / 결정 / 결과, 대체 시 기존 ADR `status: superseded`와 "대체됨 → NNNN". 세 요건(쉬운 설명, 비교 표, 시각화)이 빠지면 ADR을 완성으로 보지 않는다는 점을 스킬에 명시.
  - `troubleshoot`: 증상/원인/시도(실패 포함)/해결/재발 방지.
  - `experiment`: 목적/조건(환경, 데이터, 명령)/결과 수치/해석, 원시 출력은 `capture`로 남기고 링크.
  - `capture`: `node scripts/capture/capture.mjs "docs/assets/captures/<date>/<T###>/manual/<이름>/<before|after>" "<이름>"`. 대상 이름을 검사한 뒤 실행하고, 양쪽 캡처에 before의 대화 번호를 쓴다. 대상 추가는 `targets.yaml`에서 하고, after 뒤 대상별 비교 문서는 `docs/changes/<date>-<T###>-<이름>.md`에 직접 쓴다.
- [ ] **Step 4: 서비스 기획 문서 머리말 추가** — `title: Tourist 서비스 기획`, `date: 2026-11-27`, `type: planning`, `area: [service]`, `status: accepted`, `related: [docs/specs/2026-11-27-records-harness-design.md]`. 기존 본문 상단 줄은 유지.
- [ ] **Step 5: 하네스 이전 대화 백필**

Run: `node scripts/records/backfill.mjs "/Users/woolee/Library/Application Support/orca/claude-profiles/47c13f04-98a9-4fd8-8910-4c3c22a4b847/home/projects/-Users-woolee-Tourist/10ceaa76-5d3d-474c-9a30-398e4140622a.jsonl" 2026-11-27 docs/conversations/2026-11-27-before-harness.md --until 2026-11-26T21:58:00Z`
Expected: 첫 기획 대화부터 하네스가 켜지기 직전까지의 프롬프트·응답이 순서대로 있고, thinking·도구 출력이 없다. `docs/conversations/2026-11-27.md`(훅이 쓰는 살아 있는 문서)는 바뀌지 않는다.

- [ ] **Step 6: Commit** — `git commit -m "feat(records): 기록 스킬과 하네스 이전 대화 백필"`

---

### Task 9: 실제 세션 검증 (조율 세션 담당)

**Files:** 없음(검증만). 발견한 문제는 트러블슈팅 문서로.

- [ ] **Step 1:** 새 Claude Code 세션에서 질문만 하는 프롬프트 1개 → 대화 원문에 프롬프트·응답이 같은 번호로 기록, 차단 없음, 캡처 디렉터리 없음.
- [ ] **Step 2:** `targets.yaml`에 `{name: tree, type: command, run: "ls scripts", auto: true}` 추가 후, 파일 하나를 만드는 프롬프트(Edit 도구로 한 번, Bash heredoc으로 한 번) → 차단 1회, 일지 작성 후 종료, `docs/changes/`와 before/after `tree.txt` 차이 확인.
- [ ] **Step 3:** Codex·Antigravity·DeepSeek 워커에게 각각 파일 하나를 만드는 작은 Task를 주어 대화 원문 제목의 에이전트 표기, 편집 판정, 일지 누락 처리 확인.
- [ ] **Step 4:** 같은 작업 공간에서 두 세션이 동시에 작업할 때 한쪽 변경으로 다른 쪽이 막히지 않는지 확인.
- [ ] **Step 5:** 예시 대상 제거, 검증 과정을 일지에 기록.
- [ ] **Step 6: Commit** — `git commit -m "chore(records): 실제 세션 검증"`
