---
name: adr
description: Tourist에서 선택지가 둘 이상이고 되돌리기 비싼 결정을 ADR로 기록하거나 기존 ADR을 대체할 때 사용한다.
---

# ADR 작성

1. `docs/guides/records.md`와 `docs/guides/diagrams.md`를 읽는다. `docs/adr/`에서 사용 중인 가장 큰 번호의 다음 번호를 네 자리로 채워 `docs/adr/NNNN-<slug>.md`를 만든다.
2. 저장소 루트에서 `node scripts/records/record.mjs current`로 대화 번호를 확인한다. YAML 머리말에 `title`, `date`, `type: adr`, `area`, `status`, `related`를 채운다. `related`에는 대화 번호와 연결 문서 경로를 넣는다.
3. 본문을 다음 순서로 쓴다.

   1. **배경** — 결정이 필요한 상황과 제약.
   2. **다섯 살도 이해할 설명** — 무엇을 고르고 왜 중요한지 쉬운 말과 짧은 비유로 설명.
   3. **선택지 장단점 비교** — 선택지마다 장점, 단점, 비용, 되돌리기 난이도를 표로 비교.
   4. **시각화** — 선택지의 구조나 흐름을 D2와 Excalidraw 스타일로 그려 원본을 링크하고 PNG를 삽입. 렌더와 파일 배치는 그림 작성 규칙을 따른다. Mermaid는 쓰지 않는다.
   5. **결정** — 고른 선택지와 근거.
   6. **결과** — 결정의 영향과 후속 작업.

쉬운 설명, 비교 표, 시각화가 모두 있어야 ADR이 완성된다. 기존 ADR을 대체할 때는 새 ADR을 쓰고 기존 ADR의 `status`를 `superseded`로 바꾼다. 기존 본문에 `대체됨 → NNNN`을 추가하고 새 ADR을 링크한다.
