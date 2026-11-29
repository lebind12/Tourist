# T10 상담 배포 참고

T10 전용 Job과 장애 복구 절차의 참고 문서다. 상담을 별도 운영할 때는 이미지, DB, 인증, 준비 검사와 Gateway를 다시 검증한다. 당시 Deployment는 [T10 시험 매니페스트](../../deploy/k8s/support-development/apps.yaml)에 보관한다.

## 준비 검사 회귀

준비 경로가 포함된 T10 리비전 `cc5ee9e` 또는 `7c86c4c`를 작업 트리 또는 `git archive`로 준비한다. `SUPPORT_ROOT`는 그 소스의 루트다.

```sh
uv sync --locked --project "$SUPPORT_ROOT/support"
TOURIST_SUPPORT_PYTHON="$SUPPORT_ROOT/support/.venv/bin/python" \
  node deploy/k8s/test-app-contracts.mjs "$SUPPORT_ROOT"
```

## 상담 마이그레이션과 규정 적재

아래 Job은 T10의 `support/README.md` 배포 계약과 상담 DB 역할·스키마, pgvector를 사용한다. 상담 DB 초기화 예시는 [로컬 개발 SQL](../../deploy/local/initdb/01-roles.sql)에 있다.

1. `support-migrator`에 `SUPPORT_MIGRATION_DATABASE_URL`을 넣는다. URL의 역할은 `tourist_migrator.<project-ref>`다. `support-runtime`의 `SUPPORT_DATABASE_URL`은 `support_app.<project-ref>`로 접속한다. Python URL에 `sslmode=verify-full&sslrootcert=/run/ca/supabase/ca.crt`를 쓰고 예약 문자(예: 암호 속 `@`)는 URL 인코딩한다.
2. 승인된 support 이미지의 전체 SHA를 `SUPPORT_IMAGE_SHA`에 넣는다. 첫 배포에는 GitOps가 가리킬 SHA를, 업그레이드에는 태그 PR의 새 SHA를 쓴다. `SUPPORT_JOB_LOG_DIR`은 Git 밖의 접근 제한 디렉터리다. 같은 릴리스의 일반 실행, 재개, 중단 복구에 기존 디렉터리를 그대로 쓰고 `*.unstarted.pods.json`을 포함한 증거를 보존한다. 대상 클러스터 컨텍스트를 확인한 뒤 저장소 루트에서 실행한다. 한 번에 한 릴리스만 진행하고 각 명령은 순서대로 실행한다.

```bash
python3 deploy/k8s/run-support-jobs.py "${SUPPORT_IMAGE_SHA:?}" "${SUPPORT_JOB_LOG_DIR:?}"
```

3. Job 이름에는 단계, 전체 SHA, 시도 번호가 들어간다. 같은 SHA에서 이미지가 일치하는 완료 단계는 건너뛴다. 규정 적재는 해당 SHA의 마이그레이션이 완료돼야 시작한다. 진행 중인 Job에는 이어서 대기한다. 로그 디렉터리의 목록을 읽을 수 없으면 새 Job을 만들기 전에 종료한다. 같은 디렉터리의 접근 권한이나 파일시스템 오류를 해결한 뒤 다시 실행한다.
4. 실패가 보고되면 저장된 로그로 원인을 확인한 뒤 같은 명령을 실행한다. 실패한 단계만 다음 시도 번호로 만든다. 기존 Job과 로그는 보관한다. 규정 적재 성공 로그에서 활성 버전과 조항 수를 확인하고, 관리자 연결에서 초기 스키마의 소유권과 런타임 권한을 확인한다.

컨테이너가 시작되지 않아 로그가 없으면 실패 Job 이름을 `SUPPORT_UNSTARTED_JOB`에 넣고 같은 SHA로 해당 단계만 재개한다. 같은 Job UID의 `SuccessfulCreate` 기록마다 보관된 상태를 검증할 수 있는 소유 Pod가 하나씩 남아 있어야 한다. Pod가 하나도 없다면 같은 Job UID의 `FailedCreate` 이벤트와 실행 이력이 없는 Job 상태가 필요하다. 남아 있는 Pod UID의 `Started` 이벤트가 `support` 시작을 가리키거나 시작된 컨테이너를 확인할 수 없으면 재개를 중단한다.

명시적 재개는 미기동을 확인한 Job·Pod 상태와 이벤트를 `*.unstarted.json`에 보관한 뒤 다음 시도를 실행한다. 두 명령 모두 기존 파일을 사용할 때 저장된 증거와 현재 Job·Pod 상태 및 이벤트를 검증한다. 보관된 Pod가 사라졌으면 해당 UID의 이벤트도 조회한다. 조회가 성공하고 충돌이 없으면 원래의 `FailedCreate` 이벤트가 만료된 뒤에도 기존 증거를 사용할 수 있다.

미기동 판단과 충돌하는 이력을 확인하면 해당 Job UID의 미기동 승인을 무효화한다. 원본 파일을 보존하고, 관측한 상태와 이벤트는 `*.unstarted.conflict.json`에 기록한다. 기록에 실패하면 남아 있는 `.archive-*.unstarted.conflict.json-*` 파일을 보존한다. 디스크 동기화에 실패한 임시 파일은 일부만 남거나 사라질 수 있다. 충돌 파일과 임시 파일을 보관하고 해당 Job의 실행 이력을 확인한다. 조회 오류가 발생하면 접근을 복구한 뒤 재실행한다. 명시적 재개에서 다음 시도의 Job이 이미 생성됐거나 마이그레이션을 마치고 규정 적재를 계속할 때는 일반 릴리스 명령을 실행한다.

```bash
python3 deploy/k8s/run-support-jobs.py "${SUPPORT_IMAGE_SHA:?}" "${SUPPORT_JOB_LOG_DIR:?}" \
  --resume-unstarted "${SUPPORT_UNSTARTED_JOB:?}"
```

Pod 및 이벤트 조회 전 `*.unstarted.pending`과 `*.unstarted.observing` 표식을 디스크에 저장한다. 이전 관측 표식으로 다시 조회할 때도 디렉터리 동기화가 먼저 성공해야 한다. 동기화에 실패하면 Pod나 이벤트를 조회하기 전에 종료한다. 두 실행 명령은 표식이 남은 Job을 재검증하고 발견한 충돌을 보관한다. 이전 실행의 `*.unstarted.observing` 표식이 남으면, 증거 저장이 끝나기 전에 관측이 중단됐을 수 있다. 새 실행에서 충돌 파일이나 이벤트를 찾지 못해도 새 시도 생성과 표식 해제를 거부한다. 실패 Job이 사라진 경우에도 같은 릴리스의 표식은 새 시도 생성을 막는다.

이전 버전에서 남은 표식이나 조회를 시작하기 전에 중단된 실행은 `*.unstarted.pending`만 남을 수 있다. 이 경우 표식의 Job UID를 기준으로 중단 구간 전체를 포함하는 별도의 실행 이력을 조사한다. 예를 들어 보관된 Kubernetes 감사 기록으로 소유 Pod를 모두 식별하고, 보관된 컨테이너 실행 기록으로 각 Pod에서 `support`가 시작되지 않았음을 확인한다. 이전 버전이 파일 저장 오류를 보고했다면 기존 기록이 유실됐을 수 있다. 저장 오류가 보고됐거나, 같은 UID의 실패 Job과 전체 이력을 확보하지 못했거나, 시작 기록을 발견했다면 표식과 관련 파일을 보존하고 데이터베이스 상태를 조사한다. 조회 오류가 있으면 접근을 복구한다. 빈 Pod 목록이나 만료된 이벤트만으로는 중단을 해소할 수 없다.

미기동을 확인했다면 첫 줄이 `Job UID: <UID>`인 텍스트 파일에 확인한 기간, 자료 위치와 확인 결과를 기록한다. 파일 경로를 `SUPPORT_RECOVERY_EVIDENCE`에 넣고 실행한다. 이 명령은 기존 이력을 재검증하고 증거를 `*.unstarted.recovery-*.json`에 저장한 뒤 표식을 해제한다. 이전 실행의 `*.unstarted.observing` 표식이나 충돌 파일 또는 충돌 기록 임시 파일이 있으면 해제를 거부한다. 이 경우 표식과 파일을 보존하고 데이터베이스 상태를 조사한다. 정상 종료 뒤 앞의 일반 실행 또는 명시적 재개 명령으로 돌아간다.

```bash
python3 deploy/k8s/run-support-jobs.py "${SUPPORT_IMAGE_SHA:?}" "${SUPPORT_JOB_LOG_DIR:?}" \
  --resolve-interrupted-observation "${SUPPORT_UNSTARTED_JOB:?}" \
  --recovery-evidence "${SUPPORT_RECOVERY_EVIDENCE:?}"
```

```sql
SELECT nspowner::regrole AS owner,
       has_schema_privilege('support_app', 'support', 'USAGE') AS can_use_schema,
       has_schema_privilege('support_app', 'support', 'CREATE') AS can_create_objects
FROM pg_namespace WHERE nspname = 'support';
```

소유자는 `tourist_migrator`, 결과는 각각 참과 거짓이어야 한다. 이후 릴리스에서 스키마나 규정이 바뀌면 태그 PR을 병합하기 전에 새 SHA 이미지로 해당 Job을 다시 실행한다. 상담 배치는 전용 배포 설정을 준비한 뒤 활성화한다.

`/health`는 생존 상태를 보고한다. kubelet은 HTTP GET `/ready`를 3초 기다린다. 앱은 요청마다 DB 조회 결과를 최대 2초 기다린다. 요청 풀의 상한은 4개이고, 동시에 들어온 준비 확인은 전용 연결 하나에서 실행 중인 조회를 공유한다. [배포 계약 검사](../../deploy/k8s/README.md)는 매니페스트를 읽고 ASGI 앱에서 이 동작을 재현한다.

최종 통합 이미지에 실제 HTTP로 접속한다. 요청 풀의 연결 4개를 점유한 상태에서 200을 확인한다. DB 응답을 막았을 때 2초 이내에 503을 받고 DB 복구 뒤 200으로 돌아오는지 확인한다. 테이블 잠금 중 여러 프로브를 보내 기한 만료와 조기 취소를 반복한다. 별도 관측 연결로 `pg_stat_activity`를 확인해 시험 요청 중과 직후의 Pod 앱 세션이 5개 이내인지 기록한다. 준비 상태가 된 뒤 상담 대화 생성과 정책 질의로 Vertex 연결을 확인한다.
