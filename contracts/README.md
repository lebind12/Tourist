# API 계약

- 기능별 파일은 `<기능>.yaml`에 OpenAPI 3.0.3 형식으로 작성한다.
- 경로는 `/api` 접두어 없이 작성하며 응답 본문마다 `example`을 둔다.
- `components.schemas`의 이름은 기능 이름으로 시작한다. 숙소 방 스키마는 `LodgingRoom`으로 쓴다.

## 새 기능 추가 순서

1. `contracts/<기능>.yaml`에 API 계약과 예시를 작성한다.
2. `frontend/`에서 `npm run contracts:lint`와 `npm run contracts:types`를 실행한다. 생성된 타입을 계약과 함께 커밋한다.
3. `frontend/src/mocks/handlers/<기능>.ts`에 계약 예시와 맞는 핸들러를 추가한다.
4. 프론트 테스트에서 `responseValidator`로 목업 응답을 검사한다.
5. 백엔드의 `<기능>ContractTest`에서 MockMvc 응답을 같은 계약으로 검사한다.
