# 말하는 교실 타이머 v3 구현 계획

- 작성일: 2026-12-24
- 현재 배포: https://wbmaker2.github.io/talking-timer/
- 저장소: https://github.com/WBmaker2/talking-timer
- 목표 버전: 3.0.0
- 진행 상태: 2026-12-24 구현·자동 테스트 완료 (단위 187개, 3브라우저 E2E 273개 중 269 통과·4 skip, axe, Lighthouse 100/100/100)
- 관련 문서: [`docs/design/talking-timer.md`](../design/talking-timer.md), [`docs/plans/talking-timer-v2.md`](talking-timer-v2.md)

---

## 1. 목표

v2의 “오프라인·서버 없음·가벼운 번들·접근성” 원칙을 그대로 지키면서, 교실 현장에서 바로 체감되는 빈틈과 구조적 확장을 한 번에 채운다.

- **현장 체감(v2.1 묶음)**: 종료 후 연장, `−1분`·`+5분`, 수업 리듬 전체 남은 시간, 실제 완료 요약, 문구·마일스톤 편집 확대, 자동 테마, 채널별 볼륨, 차임 순서·집중 소리 더킹, TTS 실패 대응, 탭 숨김 알림, 배포 E2E 게이트, 문서 정합성
- **구조 확장(v3 묶음)**: 나만의 프리셋, 수업 리듬 대기 시간/수동 진행·단계 반복·드래그 정렬, 멀티탭 동기화, 전체 백업(v3)과 v2 가져오기 호환, 서버 없는 공유 링크, 화면 잠금(키오스크) 모드, 숫자·자막 크게 보기, 단축키 확장
- **계속 비권장(구현하지 않음)**: 계정, 서버, 원격 제어, 실시간 QR 동기화, 분석·텔레메트리, 마이크 녹음, 음성 명령. 오프라인·무계정·48KB대 번들(gzip 80KB 이하) 정체성을 유지한다.

## 2. 포함 범위

### 2.1 타이머 조작 확장

| 기능 | 규칙 |
| --- | --- |
| `−1분` | 실행 중·일시정지 중에만. 남은 시간을 최대 60초 줄이고 `plannedMs`(총 시간)는 유지. 줄인 뒤 기준이 지난 5분/1분/10초/추가 알림 시점은 `fired` 처리해 엉뚱한 안내가 나가지 않게 한다. 남은 시간이 0이 되면 즉시 종료한다. |
| `+5분` | `plannedMs`·`endsAt`/`remainingMs`를 5분 늘린다. 총 180분 상한(남은 여유만큼만 부분 연장). `+1분`과 같은 재안내 규칙 적용. |
| 종료 후 `1분 더`·`5분 더` | 단일 타이머(수업 리듬 제외) 종료 화면에서만. 같은 프리셋·이름으로 지금부터 N분 새 실행. 시작 안내 대신 “N분 더 드립니다.”를 안내하고 `start`는 발화 완료로 표시한다. |
| 단축키 | `-`: 1분 줄이기, `]`: 다음 단계 건너뛰기(리듬), `[`: 이전 단계(리듬, 확인 모달) |

### 2.2 수업 리듬 전체 시간과 완료 요약

- 현재 단계 원장은 그대로 두고, 수업 리듬일 때 진행 막대 아래에 **전체 남은 시간 · 전체 종료 예정 시각**(일시정지 중이면 “일시정지 중”)을 표시한다. 값은 `sequenceRemainingMs()` 순수 함수로 계산한다(현재 단계 + 남은 반복 + 이후 단계 + 대기 카운트다운).
- 단계가 끝나거나 건너뛰어질 때마다 `StepRecord`(`stepIndex`, `repeatIndex`, `label`, `plannedMs`, `actualMs`, `extendedMs`, `reducedMs`, `skipped`)를 `sequence.completedSteps`에 쌓는다.
- 최종 종료 화면에 **단계별 기록**(계획 대비 실제 시간, 완료/건너뜀, 연장 분)과 총 실제 시간을 표시한다. 이전 단계로 돌아가면 그 이후 기록은 잘라낸다.

### 2.3 문구·마일스톤 편집 확대

- `AnnouncementField`를 `start | min5 | min1 | sec10 | finish` 5종으로 확장하고, `AnnouncementOverrides`에 `custom`(사용자 지정 타이머·나만의 프리셋 공용)을 포함한다.
- 설정의 문구 편집기에서 5개 문구를 모두 편집·미리보기·기본값 복원한다(기존 `#announcement-start`, `#announcement-finish` ID 유지, `min5`/`min1`/`sec10` 필드 추가).
- **추가 알림 시점**: 최대 8개. 각 항목은 `{ id, secondsBeforeEnd(5~3600), text(1~60자, {분} 지원) }`. 전체 시간이 `secondsBeforeEnd + 30초`보다 길 때만 작동하며, `fired`에는 `extra:<id>`로 기록한다. 설정에서 추가/삭제하고, JSON·공유 링크에도 포함한다.

### 2.4 나만의 프리셋

- `UserPreset = { id("user-…"), label(1~20자), minutes(1~180), kind(focus|break) }`, 최대 12개, localStorage `talking-timer:v2:presets`.
- 문구는 `custom` 오버라이드를 공유한다(`{분}`이 프리셋 시간으로 치환됨).
- 실행 시 `ActiveTimer.presetId = "custom"`, `label = 프리셋 이름`, `userPresetId = 프리셋 id`. 최근 사용 칩에도 `userPresetId`·`label`을 저장해 다시 누르면 같은 프리셋으로 시작한다. `다시 하기`와 홈 `Space` 빠른 시작도 동일.
- 홈 타일: 기본 프리셋 5개 뒤, 사용자 지정 타일 앞에 번호순으로 표시(최대 12개, 기본 상태 레이아웃은 그대로). `N` 키 순환 포커스에 포함.
- 설정의 새 섹션 `04 나만의 프리셋`에서 목록·만들기·편집·삭제·위로/아래로 이동. 편집은 새 대화상자 `PresetEditorDialog`(이름·분·종류 검증, 포커스 복원).

### 2.5 수업 리듬 편집 편의

- **다음 단계 대기 시간**: 설정 `sequenceTransitionSeconds: 0 | 3 | 5 | 10`(기본 3). `0`은 수동 모드로, 단계 종료 후 자동 시작하지 않고 `바로 시작`/`Space`를 기다린다(대기 문구 “준비되면 ‘바로 시작’을 누르세요.”). 새로고침·탭 숨김 재무장 규칙은 자동 모드(>0)에서만 적용.
- **단계 반복**: `SequenceStep.repeat`(선택, 1~12, 기본 1은 생략해 기존 저장 형태 유지). `SequenceRun.repeatIndex`(0이면 생략). `getNextOccurrence()`로 같은 단계 반복 → 다음 단계 순서를 계산하고, 건너뛰기·이전 단계·대기 화면·진행 표시·총 시간이 모두 반복을 반영한다. 편집 모달의 단계 추가 폼에 `반복` 입력 추가, 행 메타에 `N번 반복` 표시.
- **드래그 정렬**: 편집 모달의 단계 행에 `draggable`과 순수 함수 `moveStepTo()`를 연결한다. 기존 위로/아래로 버튼은 키보드·터치용으로 유지한다.

### 2.6 화면·소리 설정

- `followSystemTheme`: `prefers-color-scheme` 변화를 구독해 밝게/어둡게를 자동 선택(고른 테마는 옵션을 끄면 적용).
- `displaySize: "normal" | "large"`: 루트에 `display-large` 클래스, 타이머 숫자·자막·원장 글자를 키운다.
- `speechVolume`(0~100, 기본 100) → `SpeechSynthesisUtterance.volume`.
- `chimeVolume`(0~100, 기본 70) → 차임 게인 `0.46 × volume/100`(기본 70 = 기존 0.32와 동일).
- `notifyOnFinish`: 탭이 숨겨진 동안 최종 종료되면 브라우저 Notification 표시. 설정 스위치를 켤 때만 권한을 요청하고, 거부·미지원이면 토스트로 안내하고 꺼 둔다.

### 2.7 소리·음성 신뢰도

- **차임은 음성 뒤에**: `deliverAnnouncements()`가 음성을 재생할 수 있으면 `SpeechService.speak(..., { onEnd })` 콜백에서 차임을 재생한다. 음성이 없거나 꺼진 경우에는 즉시 재생한다.
- **TTS 수명 주기**: `onstart`/`onend`/`onerror` 처리, 완료 콜백 1회 보장, 예상 발화 시간 기반 폴백 타이머(최소 1.5초~최대 15초), 시작이 확인되지 않고 `speechSynthesis.speaking === false && pending === false`이면 1회 재시도. `cancel()` 시 대기 콜백·타이머 정리.
- **집중 소리 더킹**: 안내 음성이 시작되면 집중 소리 게인을 30%로 낮추고 음성 종료·취소 시 복원한다.

### 2.8 멀티탭 동기화

- `storage` 이벤트로 설정·최근 사용·문구·시퀀스·프리셋·추가 알림 시점·진행 상태를 다시 읽는다.
- `ActiveTimer.owner`(탭 id)를 두어 **소유 탭만** 음성·차임·집중 소리·Wake Lock·틱 상태 변경을 수행한다. 다른 탭은 화면만 따라가는 팔로워가 된다.
- 팔로워가 일시정지·계속·연장 등 조작하면 소유권을 가져오고, 기존 소유 탭은 팔로워로 내려가 소리를 멈춘다. 다른 탭에서 타이머가 시작되면 홈/설정 탭이 타이머 화면으로 따라가고 안내 토스트를 한 번 띄운다.

### 2.9 전체 백업(v3)·v2 호환·공유 링크

- 내보내기 형식 `version: 3`: `announcements`(5필드+custom), `sequences`, `presets`, `milestones`, `settings`(전체 백업). 파일명은 기존 `talking-timer-library-YYYYMMDD.json` 유지.
- 가져오기: `version` 2와 3 모두 허용. v2 파일은 기존 문구(start/finish)와 리듬만 병합. 병합은 같은 id 교체·새 id 추가, 한도(리듬 20·프리셋 12·추가 알림 8) 초과 시 거부. `settings`가 있으면 검증 후 덮어쓴다. 오류 메시지: 버전 `(v2·v3 지원)`, 빈 파일 `가져올 수 있는 내용이 없어요.`.
- **공유 링크**: 설정·최근 사용을 뺀 압축 라이브러리를 UTF-8 JSON → base64url로 인코딩해 `?share=<코드>` 링크를 만든다. 부팅 시 `share` 파라미터가 있으면 검증 후 확인 모달을 띄우고, 확인하면 가져온 뒤 홈을 다시 그린다. 주소창의 쿼리는 즉시 제거한다.

### 2.10 화면 잠금(키오스크) 모드

- 타이머 화면 상단 도구 줄에 `화면 잠금` 버튼. 잠그면 배경 조작을 `inert`로 막고 하단 패널의 `길게 눌러 잠금 해제` 버튼(포인터·Space/Enter 1.5초 유지, 진행 막대 표시)만 동작한다. 잠금 중에는 모든 전역 단축키를 무시한다.
- 타이머 숫자·진행 막대는 가리지 않는다(투명 오버레이 + 하단 패널). 잠금 상태는 저장하지 않으며 홈으로 나가면 자동 해제한다.

### 2.11 테스트·CI·문서

- 단위 테스트: 새 도메인 함수(마일스톤·사용자 프리셋·조정/연장·반복/요약·v3 백업/공유·볼륨/더킹 보조)와 갱신된 검증 규칙.
- E2E: 기존 시나리오 유지·갱신 + v3 기능 시나리오(`v3-features.spec.ts`, `v3-sharing.spec.ts` 등). 음성 스텁은 기본적으로 `onend`를 즉시 호출해 기존 차임 타이밍을 유지하고, 차임 지연 테스트는 수동 종료 모드를 사용한다.
- 배포 게이트: `deploy.yml`이 단위 테스트·빌드에 더해 3개 브라우저 E2E 통과 후에만 배포한다. CI에 번들 예산 검사(`scripts/check-bundle-size.mjs`, gzip 80KB 이하) 추가.
- 문서: README(기능·단축키·저장 키·JSON v3·한계), `docs/qa/classroom-device-checklist.md`(수치 정합성·v3 점검 항목), `docs/UPDATELOG.md`(오늘 날짜 섹션에 추가), `package.json` 3.0.0.

## 3. 데이터 모델·저장소

- 저장 네임스페이스는 `talking-timer:v2` 유지(기존 사용자 데이터 보존). 키 추가: `talking-timer:v2:presets`, `talking-timer:v2:milestones`.
- `Settings` 추가 필드와 기본값: `speechVolume:100`, `chimeVolume:70`, `followSystemTheme:false`, `displaySize:"normal"`, `sequenceTransitionSeconds:3`, `notifyOnFinish:false`.
- `ActiveTimer` 선택 필드: `owner`, `userPresetId`, `stats:{extendedMs,reducedMs}`. `fired`는 기본 마일스톤 + `extra:<id>` 문자열 허용(정규 순서 유지).
- `RecentPreset` 선택 필드: `userPresetId`, `label`.
- `SequenceStep.repeat?`, `SequenceRun.repeatIndex?`, `SequenceRun.completedSteps?`는 값이 기본일 때 키를 생략해 기존 저장 데이터·테스트 형태와 호환한다.
- `AnnouncementOverrides = Partial<Record<PresetId, Partial<Record<AnnouncementField, string>>>>`.

## 4. 파일별 변경

### 새 파일
- `docs/plans/talking-timer-v3.md` (이 문서)
- `src/domain/milestones.ts`, `src/domain/user-presets.ts`
- `src/ui/preset-editor.ts`
- `scripts/check-bundle-size.mjs`
- `tests/unit/milestones.test.ts`, `tests/unit/user-presets.test.ts` (또는 기존 파일 확장)
- `tests/e2e/v3-features.spec.ts`, `tests/e2e/v3-sharing.spec.ts`

### 주요 수정 파일
- `src/domain/types.ts`, `presets.ts`, `timer.ts`, `sequences.ts`, `library.ts`
- `src/storage/local.ts`, `src/storage/library.ts`
- `src/audio/engine.ts`, `src/audio/speech.ts`
- `src/app/store.ts`, `src/app/version.ts`
- `src/ui/home.ts`, `timer-view.ts`, `settings.ts`, `sequence-editor.ts`, `shortcuts.ts`, `shortcut-help.ts`, `icons.ts`, `partials.ts`
- `src/main.ts`, `src/styles/main.css`
- `package.json`(3.0.0), `README.md`, `docs/UPDATELOG.md`, `docs/qa/classroom-device-checklist.md`
- `.github/workflows/ci.yml`, `.github/workflows/deploy.yml`
- 기존 테스트 일부(버전·메시지·기본값 변경 반영)

## 5. 구현 순서

1. **도메인 기반**: 타입 확장 → presets/milestones/user-presets → timer 조정·추가 마일스톤 → sequences 반복·요약·전체 남은 시간 → library v3·공유 인코딩 → storage 검증/로더. 단위 테스트 갱신·추가 후 `npm test`.
2. **오디오**: 엔진 채임 볼륨·더킹, SpeechService 수명 주기·폴백·재시도. 단위 테스트.
3. **스토어**: 설정 필드 반영·시스템 테마·볼륨, 타이머 조정/연장, 시퀀스 대기/반복/기록/요약, 사용자 프리셋·추가 마일스톤 CRUD, 백업/공유, 멀티탭 소유권, 알림, 화면 잠금, 차임 지연·더킹.
4. **UI**: 홈 타일/최근 사용, 타이머 화면(버튼·전체 시간·요약·잠금·대기 문구), 설정(새 컨트롤·섹션·문구 5필드·마일스톤·프리셋·공유), 시퀀스 편집기(반복·드래그), 단축키·도움말, `main.ts` 공유 링크 부팅, CSS.
5. **검증**: `npm run build`, 단위 테스트, 3개 브라우저 E2E, axe 접근성, 번들 크기.
6. **운영·문서**: CI/배포 게이트·번들 예산, README·체크리스트·UPDATELOG·버전.

## 6. 완료 기준

- [x] 위 2장의 모든 기능이 구현되고 기존 테스트가 의도된 변경 외 모두 통과
- [x] 새 도메인 로직 단위 테스트, 새 기능 E2E, axe 검사 통과
- [x] `npm run build` 성공, 초기 전송량 gzip 약 62.9KB(80KB 이하)
- [x] 배포 워크플로가 E2E 통과 후에만 배포, CI 번들 예산·Lighthouse 검사 추가
- [x] README·체크리스트·UPDATELOG 최신화 및 버전 3.0.0

## 7. 구현 메모 (완료 후)

- 저장 네임스페이스는 계획대로 `talking-timer:v2`를 유지하고 `presets`·`milestones` 키만 추가했다. `Settings` 필드는 기본값 폴백으로 기존 저장 데이터와 호환된다.
- 공유 링크는 QR 대신 `?share=` URL 하나로 처리했다(서버·외부 라이브러리 없이 번들 예산 유지). 링크가 4,000자를 넘으면 JSON 내보내기를 권장하는 안내를 띄운다.
- E2E 음성 스텁은 기본적으로 `onend`를 즉시 호출해 기존 차임 타이밍 검사를 유지하고, 차임 지연·TTS 폴백 검사는 수동 종료 모드(`speechAutoEnd: false`)로 확인한다.
- 드래그 정렬 E2E는 HTML5 drag-and-drop을 안정적으로 자동화할 수 있는 Chromium에서만 실행하고, 순수 함수 `moveStepTo`를 단위 테스트로 3개 브라우저 공통 검증한다.
- 화면 잠금은 저장하지 않는다(새로고침·라우트 이동 시 해제). 잠금 해제 후 포커스는 잠금 버튼이 아니라 기본 조작 버튼으로 이동해 Space가 다시 잠그지 않게 했다.
- Lighthouse는 `scripts/lighthouse-audit.mjs`로 로컬·CI에서 실행하며(성능 100·접근성 100·권장사항 100), 번들 예산은 `scripts/check-bundle-size.mjs`가 gzip 80KB 초과 시 실패한다.

