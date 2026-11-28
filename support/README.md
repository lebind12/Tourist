# Tourist 상담 서버

Python 3.12와 uv, pgvector가 활성화된 PostgreSQL을 사용한다. Vertex 자격 증명은 서비스 계정 파일의 경로로 설정한다. `SUPPORT_DATABASE_URL`은 상담 서버용 데이터베이스를 가리킨다.

```sh
cd support
export GOOGLE_APPLICATION_CREDENTIALS=/path/to/.service_account.json
uv sync
uv run python -m tourist_support.regulation_cli load
SUPPORT_LOCAL_LAB=1 SUPPORT_TRACE_ORIGINS=http://127.0.0.1:5173 \
  uv run uvicorn tourist_support.app:app --host 127.0.0.1 --port 8082 --no-access-log
```

`regulation_cli generate`는 Vertex에서 기준 규정을 문서로 다시 생성한다. `load`는 기준값과 문서를 대조하고, 이미 적재한 버전이면 임베딩을 다시 요청하지 않는다. 두 명령은 Vertex 요청 건수를 출력한다.

관리 앱 질의 실험실을 실행하려면 별도 터미널에서 작업 트리 루트 기준으로 다음 명령을 실행한다.

```sh
cd frontend
npm ci
VITE_SUPPORT_LOCAL_LAB=true VITE_SUPPORT_TRACE_URL=http://127.0.0.1:8082 \
  npm run dev -- --host 127.0.0.1
```

브라우저에서 `http://127.0.0.1:5173/admin/support-lab`을 연다. 질문을 실행하면 일곱 단계가 순서대로 표시된다. 모델 호출 상자를 열면 해당 응답에 포함된 생각 요약, 토큰 수, 종료 사유를 볼 수 있다. 연속으로 두 번 실행한 뒤 두 결과를 비교하거나 평가 문항 초안을 저장할 수 있다.

- 로컬 실험실은 개발 모드에서만 노출된다. 서버는 루프백 접속과 허용된 브라우저 출처를 확인한다. 실제 운영에서는 운영자 JWT가 필요하다.
- 공개 관리자에게는 상담 추적의 질문·답변·프롬프트·도구 원문을 가린다.
- `OTEL_EXPORTER_OTLP_ENDPOINT` 또는 `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`를 설정하면 추적 ID와 단계 메타데이터를 내보낸다. 프로토콜 기본값은 `http/protobuf`다.
- 테스트는 별도 데이터베이스를 쓴다. `SUPPORT_TEST_DATABASE_URL`을 설정하면 PostgreSQL 통합 시험까지 실행한다. 규정 적재 시험은 시험 데이터베이스의 활성 규정을 바꾼다.

```sh
uv run pytest -q
uv run ruff check
```
