---
title: 상담 Job 미기동 재개에서 이벤트 충돌 확인
date: 2026-11-29
type: troubleshooting
area: [support, deploy]
status: resolved
related: [2026-11-29-T002, docs/guides/deploy.md]
---

# 상담 Job 미기동 재개에서 이벤트 충돌 확인

## 증상

상담 마이그레이션 Job의 소유 Pod가 사라진 뒤 같은 Job UID에 `FailedCreate`와 `SuccessfulCreate`가 남아 있어도 다음 시도가 생성됐다. 소유 Pod가 `ImagePullBackOff` 상태여도 같은 Pod UID에 `support`가 시작됐다는 `Started` 이벤트가 있으면 재개를 중단해야 한다. 기존 배포 안내 명령은 이 경우에도 다음 시도를 생성했다.

## 원인

명시적 재개는 Job 상태와 남은 Pod 상태를 확인했다. Pod가 없으면 `FailedCreate`를 찾았고, 나머지 이벤트는 JSON에 저장했다. 일반 릴리스는 그 JSON 파일이 있으면 내용을 읽지 않고 다음 시도를 만들었다.

## 시도

고정 커밋 `c5d179e`에서 검토의 재현 스크립트로 두 명령 모두 종료 코드 0과 새 Job 생성을 확인했다. 새 회귀 시험은 사라진 Pod, 남은 Pod와 별개로 생성된 뒤 사라진 Pod, 메시지나 컨테이너 경로에 시작 증거가 있는 Pod, 이전 버전의 보관 파일 경로에서 실패했다.

## 해결

Job의 `SuccessfulCreate`마다 소유 Pod의 이름과 상태를 확인한다. 같은 Pod UID의 `Started`가 `support` 시작을 가리키거나 컨테이너를 식별할 수 없으면 중단한다. 모순은 오류로 출력한다. 검증을 통과한 스냅샷만 `*.unstarted.json`에 기록하고, 일반 실행은 이 파일을 다시 검증한다.

## 재발 방지

`python3 -B deploy/k8s/test-deploy-runbook.py`로 배포 안내의 쉘 명령을 실행한다. 충돌 시 종료 코드 1, 새 Job과 재개 증거 미생성, 후속 일반 실행의 중단을 확인한다. 같은 시험에서 정상 `FailedCreate`, `ImagePullBackOff`, 유효한 기존 파일의 재개를 확인한다. Kubernetes API 응답은 로컬 대역을 사용한다.
