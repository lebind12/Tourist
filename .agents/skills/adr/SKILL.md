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
   4. **시각화** — 다음 절차대로 선택지의 구조나 흐름을 D2와 Excalidraw 스타일로 그린다. Mermaid는 쓰지 않는다.
   5. **결정** — 고른 선택지와 근거.
   6. **결과** — 결정의 영향과 후속 작업.

쉬운 설명, 비교 표, 시각화 중 하나라도 빠지면 ADR은 미완성이다. 기존 ADR을 대체할 때는 새 ADR을 쓰고 기존 ADR의 `status`를 `superseded`로 바꾼다. 기존 본문에 `대체됨 → NNNN`을 추가하고 새 ADR을 링크한다.

## 시각화 절차

1. 원본은 `docs/diagrams/adr-NNNN-<이름>.d2`, 출력은 `docs/assets/adr/NNNN/<이름>.svg`와 `.png`에 둔다. 원본의 첫 두 줄을 다음과 같이 쓴다. 원본이 하위 폴더에 있으면 테마를 상대 경로로 가져온다(`...@../theme` 등).

   ```d2
   ...@theme
   (** -> **)[*].style: {italic: false; font-size: 20; font-color: "#1e1e1e"}
   ```

2. 라벨은 한 줄로 쓰고 네모 상자마다 그림 작성 규칙에 맞는 테마 클래스를 붙인다.
3. 그림 작성 규칙의 명령으로 SVG와 PNG를 모두 렌더한다. `<이름>`과 `<출력>`은 위 경로로 바꿔 실행한다. `--font-italic`은 쓰지 않는다.

   ```bash
   F=docs/diagrams/fonts/GamjaFlower-Regular.ttf
   d2 --font-regular $F --font-bold $F docs/diagrams/<이름>.d2 <출력>.svg
   d2 --font-regular $F --font-bold $F docs/diagrams/<이름>.d2 <출력>.png
   ```

4. 렌더 결과를 열어 글씨 잘림·겹침이 없는지 눈으로 확인한다. ADR에 PNG를 삽입하고 원본 D2를 링크해야 시각화가 완성된다.
