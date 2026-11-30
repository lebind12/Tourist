# Tourist — Claude 지침 목차

공통 지침은 [AGENTS.md](AGENTS.md)와 같다. 작업 전에 해당 문서를 읽는다.

1. [프로젝트 개요와 문서 지도](docs/guides/project.md)
2. [세션 역할과 에이전트 순서](docs/guides/roles.md) — 사용자와 대화 중인 세션은 조율·검증을 맡고 직접 구현하지 않는다
3. [개발 규칙](docs/guides/development.md)
4. [독립 검토 절차](docs/guides/review.md) — `requesting-code-review` 템플릿으로 Orca 검토 워커를 띄운다
5. [기록 규칙](docs/guides/records.md)
6. [그림 작성 규칙](docs/guides/diagrams.md)

## 반드시 지킬 것

- 일반 Tourist 개발은 운영 Supabase 읽기 경로를 사용한다. 픽스처·리셋·마이그레이션·부하·쓰기 시험은 [DB 실행 정책](docs/guides/database-runtime.md)에 따라 분리한다.

- Orca에서 새 워커·에이전트를 띄울 때마다 [워커 첫 지시문](docs/guides/roles.md#워커-첫-지시문) 규칙으로 `poteto-mode`를 전달한다.

- 서비스 기능은 로컬 페이지에서 사용자가 직접 테스트하고 승인해야 완료다(개발 도구 구축에는 해당 없음). 승인 요청에는 실행 방법, 확인할 시나리오, 전후 캡처를 준다.
- 중요한 결정을 사용자에게 물을 때와 ADR에는 다섯 살도 이해할 설명, 장단점 비교 표, 시각화를 넣는다.

## Claude 세션에서 추가로 알아 둘 것

- 이 레포의 Claude Code 훅(`.claude/settings.json`)이 대화 원문을 자동 기록한다. 코드가 바뀐 대화에서 일지 항목이 없으면 응답 종료가 한 번 막힌다.
- 현재 대화 번호는 `node scripts/records/record.mjs current`로 확인한다(구현 전에는 응답 종료가 막힐 때 안내되는 번호를 쓴다). 대화 원문 문서는 여러 세션이 함께 쓰므로 마지막 제목으로 판단하지 않는다.
- Orca 워커 조율은 `orca-workflow`, `orchestration` 스킬을 따른다.
