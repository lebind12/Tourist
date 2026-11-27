---
name: experiment
description: Tourist에서 성능 측정이나 구성 비교처럼 수치가 나오는 실험의 조건, 결과와 해석을 기록할 때 사용한다.
---

# 실험 기록

1. `docs/guides/records.md`를 읽고 `docs/experiments/YYYY-MM-DD-<slug>.md`를 만든다. 날짜는 현지 날짜, 슬러그는 실험 대상을 식별할 수 있는 짧은 이름을 쓴다.
2. 저장소 루트에서 `node scripts/records/record.mjs current`로 대화 번호를 확인한다. YAML 머리말에 `title`, `date`, `type: experiment`, `area`, `status`, `related`를 채운다. `related`에는 대화 번호와 연결 문서 경로를 넣는다.
3. 본문을 다음 순서로 쓴다.

   1. **목적** — 확인할 질문과 측정 지표.
   2. **조건** — 재현에 필요한 환경, 데이터, 실행 명령.
   3. **결과 수치** — 조건별 관측값과 단위. 원시 출력은 `capture` 스킬로 텍스트 캡처해 결과에 링크한다.
   4. **해석** — 수치가 뒷받침하는 결론과 해석이 성립하는 조건.
