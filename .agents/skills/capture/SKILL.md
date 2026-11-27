---
name: capture
description: Tourist에서 k6 부하 시험처럼 자동 대상에 포함되지 않은 명령 출력이나 화면을 수동 캡처하고 전후를 비교할 때 사용한다.
---

# 수동 캡처

1. `docs/guides/records.md`를 읽고 저장소 루트에서 `node scripts/records/record.mjs current`로 대화 번호를 확인한다. `YYYY-MM-DD-T###`를 날짜와 `T###`로 나눈다.
2. `scripts/capture/targets.yaml`에서 대상 이름을 고른다. 이름을 경로에 넣기 전에 빈 이름, `.`과 `..`, 슬래시·역슬래시·NUL을 포함한 이름을 제외한다. `--auto`는 CLI 옵션이므로 대상 이름에서 제외한다. CLI는 명시한 이름을 출력 디렉터리 생성 전에 검사한다. 새 대상이 필요하면 이 파일에 이름과 `page` 또는 `command` 정의를 추가한다. 수동 전용 대상에는 `auto: false`를 쓴다.
3. 변경 전에 `before`, 변경 후에 `after`를 지정하고 대상마다 같은 이름과 조건으로 실행한다. `after`가 나중 대화에서 실행돼도 `before`의 대화 번호를 쓴다.

   ```sh
   node scripts/capture/capture.mjs "docs/assets/captures/<date>/<T###>/manual/<이름>/<before|after>" "<이름>"
   ```

4. 양쪽 `meta.json`에서 실행 결과와 대상 정의를 확인한다. 화면은 PNG를 링크하고, 테스트·API 응답·로그는 텍스트로 남긴다.
5. `after`를 찍은 뒤 `docs/changes/<date>-<T###>-<이름>.md`에 대상별 비교를 직접 쓴다. YAML 머리말에 `title`, `date`, `type: change`, `area`, `status`, `related`를 채운다. `related`에는 `before`의 대화 번호와 연결 문서 경로를 넣는다.
6. 본문에 **대화 번호와 요청**, **전후 캡처**, **달라진 점**을 순서대로 쓴다. 캡처를 나란히 놓고 조건 차이 또는 누락이 있으면 해당 대상에 표시한다.
