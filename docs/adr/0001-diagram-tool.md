---
title: 시각화 도구로 D2를 Excalidraw 스타일로 쓴다
date: 2026-11-27
type: adr
area: [docs, diagrams]
status: accepted
related: [docs/guides/diagrams.md, docs/guides/records.md, docs/diagrams/theme.d2]
---

# ADR 0001: 시각화 도구로 D2를 Excalidraw 스타일로 쓴다

## 배경

중요한 결정(ADR)과 사용자에게 묻는 선택에는 시각화를 반드시 넣기로 했다. Mermaid는 쓰지 않는다. 그림은 포트폴리오에서 면접관이 보고, 원본은 3번 프로젝트의 RAG 챗봇이 읽으며, 구현 워커(Codex 등)도 고칠 수 있어야 한다.

## 다섯 살도 이해할 설명

집 설계도를 그리는 방법을 고르는 일이다. 글로 "거실 옆에 부엌"이라고 쓰면 컴퓨터가 알아서 그려 주는 방법(D2)은 고치기 쉽고 챗봇도 글을 읽을 수 있다. 연필로 직접 그리는 방법(Excalidraw)은 예쁘지만, 고칠 때마다 다시 그려야 하고 챗봇은 그림 속 글을 잘 못 읽는다. 그래서 **글로 쓰는 D2를 쓰되, 결과물은 연필 손그림처럼 보이게** 꾸미기로 했다.

## 선택지 비교

같은 그림(Tourist 전체 구조 시안)을 다섯 도구로 실제로 그려 비교했다.

| 도구 | 장점 | 단점 | 비용 | 되돌리기 |
|---|---|---|---|---|
| **D2** | 글로 쓰면 자동 배치, sketch 모드로 손그림 느낌, 라벨 겹침 없음 | 사용자층이 작다. 손글씨 한글 글꼴은 글자 높이를 작게 재서 높이 지정·한 줄 라벨이 필요 | 무료 CLI | 쉬움(원본이 텍스트) |
| mingrammer diagrams | Azure 공식 아이콘으로 배포도가 한눈에 보임 | 배포도 전용, 흐름·비교 그림 불가, 배치 제어가 어려움 | 무료 | 쉬움 |
| Structurizr (C4) | 모델 하나에서 여러 수준 그림, 정보량이 많음 | 모양이 딱딱함, 문법 학습 필요 | 무료 | 보통 |
| PlantUML | 그림 종류가 가장 많음 | 라벨이 선·상자와 겹침, 모양이 예스러움 | 무료 | 쉬움 |
| Excalidraw | 손그림 느낌이 가장 좋음 | 원본이 좌표 JSON이라 챗봇이 못 읽고, 좌표를 사람이 맞춰야 해 수정 비용이 큼 | 무료 | 어려움 |

비교 그림: [D2](../assets/adr/0001/compare-d2.jpg) · [diagrams](../assets/adr/0001/compare-diagrams.jpg) · [Structurizr](../assets/adr/0001/compare-structurizr.jpg) · [PlantUML](../assets/adr/0001/compare-plantuml.jpg) · [Excalidraw](../assets/adr/0001/compare-excalidraw.jpg)

## 시각화

원본: [`docs/diagrams/adr-0001-why.d2`](../diagrams/adr-0001-why.d2)

![글로 쓴 그림과 손으로 놓는 그림의 차이](../assets/adr/0001/why.png)

## 결정

- 모든 시각화는 **D2**로 그린다. Azure 배포도도 D2로 그린다.
- **Excalidraw처럼 보이게** 한다: 공용 테마 [`docs/diagrams/theme.d2`](../diagrams/theme.d2)(sketch 모드, Excalidraw 기본 팔레트, 검은 선)와 손글씨 글꼴 감자꽃체(Gamja Flower, OFL)를 쓴다.
- 결과 예시: [Tourist 구조 시안](../assets/adr/0001/d2-excalidraw-style.png) (원본 [`architecture-draft.d2`](../diagrams/samples/architecture-draft.d2))

## 결과

- 그림 원본은 텍스트라 RAG가 읽고, 워커가 몇 줄로 고칠 수 있다. 결과물은 SVG·PNG로 함께 커밋한다.
- 잃는 것: Excalidraw만큼 자유로운 배치는 못 한다. Azure 공식 아이콘은 기본으로 들어가지 않는다(필요하면 아이콘 이미지를 노드에 붙인다).
- 손글씨 글꼴의 글자 높이 측정 문제 때문에 작성 규칙을 지킨다: 상자는 테마 클래스(높이 지정)를 쓰고, 라벨은 한 줄로, 기울임 글꼴 옵션(`--font-italic`)은 쓰지 않는다. 자세한 규칙은 [그림 작성 규칙](../guides/diagrams.md).
- 그림을 그리기 위해 이 개발 환경에 `d2`를 설치했다(Homebrew).
