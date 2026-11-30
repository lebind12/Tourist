# Tourist — 에이전트 지침 목차

이 파일은 목차다. 작업 전에 해당 문서를 읽는다.

1. [프로젝트 개요와 문서 지도](docs/guides/project.md) — 무엇을 만드는지, 문서가 어디 있는지
2. [세션 역할과 에이전트 순서](docs/guides/roles.md) — 조율·구현·검토 담당과 넘기는 기준
3. [개발 규칙](docs/guides/development.md) — TDD, 계획 따르기, Git, 금지 사항
4. [독립 검토 절차](docs/guides/review.md) — 검토 요청·반영 방법
5. [기록 규칙](docs/guides/records.md) — 대화 번호, 일지 항목, ADR·트러블슈팅·실험
6. [그림 작성 규칙](docs/guides/diagrams.md) — D2 + Excalidraw 스타일 테마

## 반드시 지킬 것

- 일반 Tourist 개발·시연은 운영 Supabase의 읽기 경로를 사용한다. 예약 앱은 `deploy/local/run-booking-app.sh`로 시작한다. 새 로컬 PostgreSQL을 일반 실행의 선행 조건으로 추가하지 않는다. 픽스처·리셋·마이그레이션·부하·쓰기 시험은 운영 실데이터와 분리한다. [DB 실행 정책과 검증 명령](docs/guides/database-runtime.md)

- Orca에서 새 워커·에이전트를 띄울 때마다 [워커 첫 지시문](docs/guides/roles.md#워커-첫-지시문) 규칙으로 `poteto-mode`를 전달한다.

- 서비스 기능은 로컬 페이지에서 사용자가 직접 테스트하고 승인해야 완료다(개발 도구 구축에는 해당 없음). 테스트·검토 통과만으로 완료라고 하지 않는다.
- ADR 같은 중요한 결정에는 다섯 살도 이해할 설명, 장단점 비교 표, 시각화를 넣는다. 그림은 D2(Excalidraw 스타일)로 그린다.
- 결정이나 코드 변경이 있는 대화는 끝내기 전에 `docs/devlog/<날짜>.md`에 일지 항목을 쓴다.
- DeepSeek(dsh)는 [기록 가이드](docs/guides/records.md#deepseek-기록)에 따라 기록 명령을 직접 실행한다.
- 문서에 결정 주체 표기([직접 결정], [제안] 등)를 넣지 않는다.
- 커밋할 파일은 경로로 지정한다. `git add -A`를 쓰지 않는다.
