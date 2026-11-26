# Tourist — 에이전트 지침 목차

이 파일은 목차다. 작업 전에 해당 문서를 읽는다.

1. [프로젝트 개요와 문서 지도](docs/guides/project.md) — 무엇을 만드는지, 문서가 어디 있는지
2. [세션 역할과 에이전트 순서](docs/guides/roles.md) — 조율·구현·검토 담당과 넘기는 기준
3. [개발 규칙](docs/guides/development.md) — TDD, 계획 따르기, Git, 금지 사항
4. [독립 검토 절차](docs/guides/review.md) — 검토 요청·반영 방법
5. [기록 규칙](docs/guides/records.md) — 대화 번호, 일지 항목, ADR·트러블슈팅·실험

## 반드시 지킬 것

- 결정이나 코드 변경이 있는 대화는 끝내기 전에 `docs/devlog/<날짜>.md`에 일지 항목을 쓴다.
- 문서에 결정 주체 표기([직접 결정], [제안] 등)를 넣지 않는다.
- 커밋할 파일은 경로로 지정한다. `git add -A`를 쓰지 않는다.
