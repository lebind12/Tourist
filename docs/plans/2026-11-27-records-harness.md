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
CLAUDE.md                            프로젝트 기록 규칙(일지 항목 작성 의무)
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
.claude/skills/{adr,troubleshoot,experiment,capture}/SKILL.md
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
  - `runCapture({ root, targetsPath, outDir, autoOnly: boolean, names?: string[] }): Promise<CaptureMeta>`
  - CLI: `node scripts/capture/capture.mjs <outDir> [--auto] [name...]`
  - `CaptureMeta = { capturedAt, commit: string|null, dirty: boolean, targets: [{ name, type, status: "ok"|"skipped"|"failed", file?, reason? }] }` — `outDir/meta.json`에도 저장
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

- [ ] **Step 3: 구현** — UserPromptSubmit: `targets.yaml`에 auto 대상이 있을 때만 `before` 캡처, `captureDir` 저장. Stop: 변경 있으면 일지 판정 전에 `after` 캡처(상태에 `afterCaptured: true`), 비교 문서 생성. 변경 없으면 `captureDir` 삭제.

- [ ] **Step 4: 통과 확인** — Run: `npm test` / Expected: PASS

- [ ] **Step 5: Commit** — `git commit -m "feat(records): 대화별 전후 캡처와 비교 문서"`

---

### Task 6: 스킬, CLAUDE.md 규칙, 기존 문서 정리, 오늘 대화 백필

**Files:**
- Create: `.claude/skills/adr/SKILL.md`, `.claude/skills/troubleshoot/SKILL.md`, `.claude/skills/experiment/SKILL.md`, `.claude/skills/capture/SKILL.md`, `CLAUDE.md`, `scripts/records/backfill.mjs`, `docs/conversations/2026-11-27.md`(생성 결과)
- Modify: `docs/planning/2026-11-27-service-planning.md`(머리말 추가)
- Test: `scripts/records/test/backfill.test.mjs`

**Interfaces:**
- Consumes: `fence`, `frontmatter`, `redact`, `allocateTurnId`
- Produces: CLI `node scripts/records/backfill.mjs <transcript.jsonl> <date>` — transcript의 실제 사용자 프롬프트마다 대화 번호를 발급하고 프롬프트·응답을 대화 원문 문서 형식으로 추가

- [ ] **Step 1: 실패하는 테스트 작성**

```js
test('프롬프트 3개짜리 transcript는 T001~T003으로 기록된다', () => {
  // 각 섹션에 사용자/응답 펜스, tool_result·thinking·sidechain 제외
});
```

- [ ] **Step 2: 실패 확인 → 구현 → 통과 확인** — Run: `npm test` / Expected: PASS

- [ ] **Step 3: 스킬 작성** — 각 SKILL.md는 언제 쓰는지(설계 문서 "문서별 본문"의 기준), 파일 경로·이름 규칙, 공통 머리말, 본문 섹션 순서를 담는다.
  - `adr`: `docs/adr/`의 다음 4자리 번호, 섹션 배경/선택지와 장단점/결정/결과, 대체 시 기존 ADR `status: superseded`와 "대체됨 → NNNN".
  - `troubleshoot`: 증상/원인/시도(실패 포함)/해결/재발 방지, 현재 대화 번호를 `related`에.
  - `experiment`: 목적/조건(환경, 데이터, 명령)/결과 수치/해석, 원시 출력은 `capture`로 남기고 링크.
  - `capture`: `node scripts/capture/capture.mjs docs/assets/captures/<date>/<turnId>/<before|after> <name...>`로 수동 캡처, 대상 추가는 `targets.yaml` 편집, after 뒤 비교 문서는 `docs/changes/`에 직접 작성.

- [ ] **Step 4: CLAUDE.md 작성** — 규칙: 결정이나 코드 변경이 있는 대화는 응답을 끝내기 전에 `docs/devlog/<date>.md`에 `## <turnId>` 항목(요청 요약/한 일/결정과 이유/결과·다음 할 일/관련 문서·캡처)을 쓴다. 현재 대화 번호는 `.claude/state/records/turns/<session>.json` 또는 대화 원문 문서 마지막 `##` 제목에서 확인한다. ADR·트러블슈팅·실험 기준과 스킬 이름. 결정 주체 표기 금지. 화면 기능을 추가하면 `targets.yaml`에 auto 대상을 추가한다.

- [ ] **Step 5: 서비스 기획 문서 머리말 추가** — `title: Tourist 서비스 기획`, `date: 2026-11-27`, `type: planning`, `area: [service]`, `status: accepted`, `related: [docs/specs/2026-11-27-records-harness-design.md]`. 기존 본문 상단의 작성일·상태 줄은 유지.

- [ ] **Step 6: 오늘 대화 백필**

Run: `node scripts/records/backfill.mjs "$CLAUDE_CONFIG_DIR/projects/-Users-woolee-Tourist/10ceaa76-5d3d-474c-9a30-398e4140622a.jsonl" 2026-11-27`
Expected: `docs/conversations/2026-11-27.md`에 이 기획 대화의 프롬프트·응답이 순서대로 들어 있고 thinking·도구 출력이 없다. 비밀값 없음을 `grep -n REDACTED`로 확인.

- [ ] **Step 7: Commit** — `git commit -m "feat(records): 기록 스킬·규칙과 기획 대화 백필"`

---

### Task 7: 실제 세션 검증

**Files:** 없음(검증만). 발견한 문제는 트러블슈팅 문서로.

- [ ] **Step 1:** 새 Claude Code 세션에서 질문만 하는 프롬프트 1개 → `docs/conversations/<today>.md`에 프롬프트·응답이 같은 번호로 기록, 차단 없음, 캡처 디렉터리 없음.
- [ ] **Step 2:** `targets.yaml`에 `{name: tree, type: command, run: "ls scripts", auto: true}` 추가 후, 파일 하나를 만드는 프롬프트 → Stop 차단 1회, 일지 항목 작성 후 종료, `docs/changes/<date>-T###.md`와 before/after `tree.txt` 차이 확인.
- [ ] **Step 3:** 확인 후 예시 대상 제거, 이 검증 과정을 일지에 기록.
- [ ] **Step 4: Commit** — `git commit -m "chore(records): 실제 세션 검증"`
