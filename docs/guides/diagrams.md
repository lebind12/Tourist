---
title: 그림 작성 규칙
date: 2026-11-27
type: guide
area: [docs, diagrams]
status: accepted
related: [docs/adr/0001-diagram-tool.md, docs/diagrams/theme.d2]
---

# 그림 작성 규칙

모든 시각화는 D2로 그리고 Excalidraw처럼 보이게 한다([ADR 0001](../adr/0001-diagram-tool.md)). Mermaid는 쓰지 않는다.

## 위치

- 원본: `docs/diagrams/<이름>.d2`
- 결과: 그림을 쓰는 문서 옆 `docs/assets/.../<이름>.svg`와 `.png`를 함께 커밋한다. 문서에는 PNG를 넣고 원본 경로를 같이 적는다.

## 파일 머리

모든 그림 파일은 이 두 줄로 시작한다. 두 번째 줄은 선 라벨을 손글씨로 만들기 위해 각 파일에 있어야 한다(테마 파일에 두면 적용되지 않는다).

```d2
...@theme
(** -> **)[*].style: {italic: false; font-size: 20; font-color: "#1e1e1e"}
```

`docs/diagrams/` 아래 하위 폴더에 있으면 `...@../theme`처럼 상대 경로로 가져온다.

## 클래스

| 클래스 | 쓰임 | 색 |
|---|---|---|
| `person` | 사람(사용자, 면접관) | 노랑 |
| `ui` | 화면 | 하늘 |
| `server` / `module` | 서버 / 서버 안 모듈 | 초록 / 연초록 |
| `hot` | 부하가 몰리는 곳(대기열 등) | 주황 |
| `store` | 저장소(DB, Redis) | 보라 |
| `external` | 외부 서비스 | 회색 구름 |
| `note` | 문서·파일 | 연노랑 |
| `area` / `area-warm` | 묶음(컨테이너) | 연초록 / 연주황 |

- 상자 안에 다른 상자를 넣을 때는 `area`·`area-warm`을 쓴다. `ui`·`module`·`hot`은 높이가 고정이라 컨테이너가 될 수 없다.

## 지켜야 할 것

- 라벨은 **한 줄**로 쓴다. 손글씨 글꼴이 글자 높이를 작게 재서 여러 줄 라벨은 줄이 겹친다.
- 네모 상자에는 테마 클래스를 붙인다(높이가 지정돼 글씨가 잘리지 않는다).
- 렌더 결과를 열어 글씨 잘림·겹침이 없는지 눈으로 확인한 뒤 커밋한다.

## 렌더

```bash
F=docs/diagrams/fonts/GamjaFlower-Regular.ttf
d2 --font-regular $F --font-bold $F docs/diagrams/<이름>.d2 <출력>.svg
d2 --font-regular $F --font-bold $F docs/diagrams/<이름>.d2 <출력>.png
```

- `--font-italic`은 주지 않는다(이 글꼴로 주면 선 라벨 높이가 0으로 계산돼 렌더가 실패한다).
- sketch 모드와 여백은 테마의 `d2-config`가 켠다.
- 글꼴: 감자꽃체(Gamja Flower), SIL Open Font License(`docs/diagrams/fonts/OFL.txt`).
