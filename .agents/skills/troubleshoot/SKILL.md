---
name: troubleshoot
description: Tourist에서 버그나 장애를 해결하고 원인, 실패한 시도, 재발 방지책을 트러블슈팅 문서로 남길 때 사용한다.
---

# 트러블슈팅 기록

1. `docs/guides/records.md`를 읽고 `docs/troubleshooting/YYYY-MM-DD-<slug>.md`를 만든다. 날짜는 현지 날짜, 슬러그는 겪은 문제를 식별할 수 있는 짧은 이름을 쓴다.
2. 저장소 루트에서 `node scripts/records/record.mjs current`로 대화 번호를 확인한다. YAML 머리말에 `title`, `date`, `type: troubleshooting`, `area`, `status`, `related`를 채운다. `related`에는 대화 번호와 연결 문서 경로를 넣는다.
3. 본문을 다음 순서로 쓴다.

   1. **증상** — 재현 조건, 관찰된 동작과 기대 동작.
   2. **원인** — 증상이 생긴 이유와 그 근거.
   3. **시도** — 실제로 시험한 방법과 각각의 결과. 실패한 방법과 실패 이유도 기록한다.
   4. **해결** — 적용한 수정과 해결을 확인한 결과.
   5. **재발 방지** — 같은 문제를 막거나 발견하는 방법.

로그, 테스트, API 응답은 텍스트로 기록하거나 원시 출력 경로를 링크한다.
