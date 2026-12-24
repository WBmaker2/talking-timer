# 말하는 교실 타이머 v2 구현 계획

- 작성일: 2026-12-24
- 현재 배포: https://wbmaker2.github.io/talking-timer/
- 저장소: https://github.com/WBmaker2/talking-timer
- 목표 버전: 2.0.0
- 진행 상태: 2026-12-24 구현·자동 테스트 완료. 실제 기기 점검은 `docs/qa/classroom-device-checklist.md` 참고
- 문서 위치: `docs/plans/talking-timer-v2.md` (임시 계획 파일 `~/.opencode/plan/talking-timer-v2.md`에서 이동 후 삭제)

---

## 1. 목표와 범위

### 1.1 한 줄 목표
“한 번의 타이머”를 넘어 **수업 흐름 전체(모둠 → 발표 → 정리)를 음성·차임·큰 숫자로 진행하고, 교사가 문구·리듬을 맞춤화해 파일로 공유할 수 있는 오프라인 교실 타이머**로 확장한다.

### 1.2 포함 범위 (백엔드 제외)

1. **신뢰도·접근성·PWA 개선**
   - 음성·차임·집중 소리 미리 듣기
   - 한국어 음성 직접 선택(여러 음성일 때)
   - 서비스 워커 빌드 버전 관리와 “새 버전 준비됨” 안내·새로고침
   - `T` / 버튼으로 남은 시간 듣기
   - `?` 키보드 단축키 도움말 모달
   - 앱 정보/진단 섹션(버전, 배포 주소, 지원 기능, 설치 형태)
   - PWA 매니페스트 바로가기·설치 안내·설치 화면용 스크린샷
2. **수업 리듬 시퀀스**
   - 기본 제공 시퀀스 2종
   - 내 시퀀스 만들기·편집·삭제·복제(최대 8단계, 최대 20개)
   - 단계 종료 뒤 3초 자동 이어하기, 바로 시작, 건너뛰기, 이전 단계, 전체 그만두기
   - 일시정지·계속, `+1분`은 현재 단계에만 적용
   - 새로고침·탭 숨김·복귀 시 복구 규칙
   - 마지막 단계 뒤 “수업 리듬을 마쳤어요” 요약과 전체 다시 하기
3. **교사 맞춤과 공유**
   - 기본 프리셋 5종의 시작·종료 문구 편집(각 60자, `{분}` 변수, 기본값 복원)
   - 문구·사용자 시퀀스 JSON 내보내기/가져오기(파일만 사용, 서버 없음)
   - 가져오기 검증·병합·확인 모달·오류 안내
4. **수업 모드 확장**
   - **시험 모드**: 음성·차임·집중 소리를 완전히 차단하고 큰 숫자·진행 막대·자막만으로 진행. 음소거 버튼 숨김, 불필요한 정보(원장·단축키 안내) 숨김
   - **칠판 테마** 추가(밝게/어둡게/고대비/칠판)
   - **차임 패턴** 선택(두 번/세 번)과 미리 듣기
   - 시작 시 자동 전체 화면 옵션
   - 종료 후 자동 홈 복귀(사용 안 함/10초/30초)
   - 종료 시 “다시 하기/바로 시작” 버튼으로 자연스러운 포커스 이동
5. **검증·운영**
   - 저장소 스키마 v2 및 v1 자동 마이그레이션
   - Playwright Chromium/Firefox/WebKit 3엔진 테스트와 CI 워크플로
   - axe 접근성 검사 확대(4개 테마, 시퀀스, 시험 모드, 새 대화상자·설정)
   - 실제 기기 수동 점검 체크리스트 문서
   - README·UPDATELOG 갱신, 커밋·푸시·GitHub Pages 배포·실서비스 확인

### 1.3 명시적 제외

- **백엔드 일체**: 서버, 계정, 로그인, 클라우드 동기화, 원격 제어, 실시간 QR 공유, 분석/텔레메트리
- **시간 조절 확장**: `−1분`, `+5분`은 이번 범위에서 제외하고 기존 `+1분`만 유지
- **물리적 교실 기기 실측**: 에이전트가 실제 기기를 만질 수 없으므로 자동화(3엔진 + axe)와 수동 체크리스트로 대체
- 외부 폰트·CDN·외부 요청·서버 기반 음성

### 1.4 불변 원칙

- 한 번 누르면 바로 시작(로그인·긴 설정 강요 없음)
- 소리 없이도 완전 사용(모든 안내는 화면에도 표시)
- `endsAt - Date.now()` 기기 시계 기준, 백그라운드에서도 종료 시각 정확
- 외부 요청 0건, 엄격한 CSP 유지, 런타임 데이터는 이 기기에만 저장
- 타이머 화면은 단순하게 유지하고, 편집·관리는 별도 화면/모달로 분리
- 초기 전송량 gzip 80KB 이하 유지(외부 폰트·오디오 에셋 없음)

---

## 2. 최종 기능 명세

### 2.1 소리 미리 듣기

설정 화면에서 명시적으로 버튼을 눌렀을 때만 재생한다. 타이머 상태나 저장 설정을 바꾸지 않는다.

| 버튼 | 동작 |
| --- | --- |
| 음성 미리 듣기 | 현재 음성 속도·선택 음성으로 고정 문구를 1회 발화. 한국어 음성이 없으면 “한국어 음성이 없어 미리 들을 수 없어요.” 토스트 |
| 차임 미리 듣기 | 현재 차임 패턴으로 차임 1회 재생 |
| 집중 소리 미리 듣기 | 현재 집중 소리·볼륨으로 4초 재생 후 0.3초 페이드 아웃. 무음이면 “무음은 미리 들을 소리가 없어요.” 토스트 |

- 미리 듣기는 **시험 모드·음소거·음성 꺼짐과 무관하게** 명시적 클릭 시 재생한다(교사가 소리를 확인하는 용도).
- 집중 소리 미리 듣기는 현재 타이머 집중 소리 레이어와 분리된 `previewLayer`를 사용한다. 새 미리 듣기 시작·화면 이동·타이머 시작·일반 안내 발화 시 이전 미리 듣기를 정지한다.
- 음성 미리 듣기 문구(고정): `음성 안내 미리 듣기입니다. 3분 발표를 시작합니다. 1분 남았습니다.`
- 접근성: 각 버튼은 56px 이상, `aria-label` 불필요(보이는 텍스트 사용).

### 2.2 한국어 음성 선택

- 설정 `preferredVoiceURI: string | null` 추가(기본 `null` = 자동).
- 음성 선택 우선순위:
  1. `preferredVoiceURI`와 일치하는 한국어 음성
  2. `lang`이 `ko`로 시작하고 `localService === true`인 음성
  3. 그 밖의 한국어 음성
  4. 없으면 TTS 비활성
- 설정의 “한국어 음성” 선택 상자:
  - 한국어 음성이 1개 이상일 때 표시. 옵션은 `기기에 저장됨`을 먼저, 그다음 `온라인` 순, 이름 오름차순.
  - 첫 옵션은 “자동 (기기에 저장된 음성 우선)”(`value=""` → `null`).
  - 음성 목록이 바뀌면(`voiceschanged`) 설정 화면 옵션을 다시 그린다.
  - 선택한 음성이 사라지면 자동 선택으로 폴백하고, 설정값은 유지한다.
- 한국어 음성이 없으면 선택 상자 대신 안내 문구(기존 상단 안내와 동일)를 보여 준다.

### 2.3 서비스 워커 업데이트·앱 버전

- `package.json` 버전 `2.0.0`, 빌드 시 상수 주입:
  - `__APP_VERSION__` = `2.0.0`
  - `__APP_URL__` = `https://wbmaker2.github.io/talking-timer/`
  - `__BUILD_ID__` = 빌드마다 달라지는 값(예: UTC 타임스탬프 기반 짧은 문자열, CI에서는 `GITHUB_SHA` 앞 7자 포함)
- 서비스 워커:
  - `public/sw.js`의 캐시 이름을 `talking-timer-shell-${BUILD_ID}`로 빌드 후 치환(Vite `closeBundle` 플러그인). 치환 누락 시 빌드 실패 처리.
  - `install`: 프리캐시만 수행하고 자동 `skipWaiting()` 제거.
  - `message`: `{ type: "SKIP_WAITING" }` 수신 시 `self.skipWaiting()`.
  - `activate`: 같은 접두사의 이전 캐시 삭제 + `clients.claim()`.
  - `fetch` 전략은 기존처럼 같은 출처만 네트워크 우선 + 캐시 대체.
- 첫 설치:
  - 페이지 로드 시 컨트롤러가 없으면 새 워커가 `installed`가 되는 즉시 `SKIP_WAITING`을 보내 활성화·클레임한다. 업데이트 배너는 띄우지 않는다.
- 업데이트:
  - 로드 시 이미 컨트롤러가 있으면 새 워커가 `installed`(= waiting)가 될 때 업데이트 배너를 띄운다.
  - 배너 문구: `새 버전이 준비됐어요.` + 버튼 `새로고침` + 닫기 버튼(이번 페이지 세션 동안만 숨김).
  - `새로고침` 클릭 → waiting 워커에 `SKIP_WAITING` 전송 → `controllerchange` 1회에만 `location.reload()`. 3초 안에 컨트롤러가 바뀌지 않으면 오류 토스트.
  - 탭이 다시 보일 때 30분에 1회 제한으로 `registration.update()` 호출.
- 단위 테스트를 위해 업데이트 판단 로직(첫 설치/업데이트/중복 배너 방지)은 순수 함수 또는 작은 컨트롤러로 분리한다.

### 2.4 남은 시간 듣기

- 타이머 화면 상단(상태 배지 옆)에 버튼 `남은 시간 듣기` 추가, 단축키 `T`.
- 동작:
  - 현재 상태를 문장으로 만들어 자막 배너에 5초 표시하고, 음성 가능·음성 켜짐·음소거 아님·시험 모드 아님일 때만 TTS로 읽는다.
  - 발화·표시는 마일스톤 `fired` 상태를 바꾸지 않는다.
  - 진행 중: `{프리셋 이름}, 3분 42초 남았습니다.`
  - 일시정지: `일시정지됨. {프리셋 이름}, 3분 42초 남았습니다.`
  - 종료(일반): 해당 프리셋 종료 안내 문구(예: `모둠 활동 시간이 끝났습니다.`)
  - 시퀀스 종료 대기: `다음 단계는 {다음 단계 이름}입니다. 3초 뒤 자동으로 시작합니다.`
  - 시퀀스 최종 종료: `수업 리듬을 마쳤습니다.`
- 남은 시간 문장 변환은 순수 함수 `formatRemainingForSpeech(ms)`로 구현(1시간 이상 `1시간 5분`, 1분 미만 `45초`, 0 `0초`).
- 단축키 `T`는 입력칸·대화상자 열림·수식키 조합에서는 동작하지 않는다.

### 2.5 키보드 단축키 도움말 `?`

- 전역 `?`(Shift + `/`)로 “키보드 단축키” 모달을 연다. 홈·타이머·설정 모두에서 동작하며, 입력칸 포커스·다른 대화상자 열림 상태에서는 무시한다.
- 홈 hero footer와 설정 “앱 정보”에 `키보드 단축키` 버튼을 두어 마우스·터치로도 열 수 있게 한다.
- 모달 내용(표):
  - `Space`: 홈에서 빠른 시작 / 타이머 일시정지·계속 / 종료·다음 단계 시작
  - `T`: 남은 시간 듣기(타이머)
  - `R`: 그만두기 확인(타이머) / 홈으로(종료 후)
  - `+` 또는 `=`: 1분 연장(타이머)
  - `N`: 다음 프리셋으로 포커스 이동(홈)
  - `F`: 전체 화면
  - `M`: 음소거(시험 모드에서는 안내 토스트만)
  - `?`: 이 도움말 열기
  - `Esc`: 대화상자 닫기
- native `<dialog>` 사용, 포커스 트랩·Esc 닫기·이전 포커스 복귀·배경 클릭 닫기.

### 2.6 앱 정보/진단

설정 화면 마지막 섹션 `05 앱 정보`:

- 버전: `v2.0.0`
- 배포 주소 링크: `https://wbmaker2.github.io/talking-timer/` (`target="_blank" rel="noopener noreferrer"`)
- 실행 형태: `브라우저 탭` / `설치된 앱` (`display-mode: standalone`, iOS `navigator.standalone`)
- 기능 지원 현황(행 단위, O/X만이 아니라 텍스트로):
  - 음성 안내: 사용 가능(한국어 음성 N개) / 사용 불가
  - 화면 자동 꺼짐 방지: 지원됨 / 지원되지 않음
  - 전체 화면: 지원됨 / 지원되지 않음
  - 오프라인 저장: 지원됨 / 지원되지 않음(개발 모드 등)
  - 설치: `앱으로 설치` 버튼(가능할 때) / 브라우저 메뉴 안내 문구
- `키보드 단축키` 버튼, `업데이트 내역` 버튼(설정에서도 열 수 있게 콜백 전달).

### 2.7 PWA 설치·바로가기·스크린샷

- `beforeinstallprompt`를 잡아 두는 `InstallManager` 추가. `설치` 버튼 클릭 시 `prompt()` 호출 후 결과에 따라 토스트.
- 설치 불가 환경에서는 “브라우저 메뉴에서 ‘앱 설치’ 또는 ‘홈 화면에 추가’를 선택하세요.” 정적 안내.
- 매니페스트 `shortcuts` 추가:
  - `발표 3분` → `./index.html?preset=presentation3#/home`
  - `모둠 5분` → `./index.html?preset=group5#/home`
  - `지필 20분` → `./index.html?preset=exam20#/home`
  - `수업 리듬` → `./index.html?view=sequences#/home`
- 앱 부팅 시 쿼리 처리:
  - `preset`이 유효한 기본 프리셋이면 홈에서 해당 타일로 포커스 이동(타이머 자동 시작은 하지 않음)
  - `view=sequences`이면 홈의 수업 리듬 패널을 연 상태로 표시
  - 처리 후 쿼리 문자열 제거(`history.replaceState`)
- 매니페스트 `screenshots` 3장(실제 빌드 렌더링 캡처, `public/screenshots/`):
  - 데스크톱 홈 1280×720 (`form_factor: "wide"`)
  - 데스크톱 타이머 1280×720 (`form_factor: "wide"`)
  - 모바일 홈 540×960 (`form_factor: "narrow"`)
- 스크린샷은 초기 번들·서비스 워커 프리캐시에는 포함하지 않는다.

### 2.8 수업 리듬 시퀀스

#### 기본 제공 시퀀스

| ID | 이름 | 단계 |
| --- | --- | --- |
| `builtin-group-present-cleanup` | 모둠 → 발표 → 정리 | 모둠 5분 → 발표 3분 → 정리 2분 |
| `builtin-exam-cleanup` | 지필 → 정리 | 지필 20분 → 정리 2분 |

#### 홈 화면

- 홈 게시판 헤더에 `타이머` / `수업 리듬` 전환 버튼(`aria-pressed` 토글 그룹) 추가. 기본은 `타이머`.
- `수업 리듬` 패널:
  - 기본 시퀀스 카드 2개 + 사용자 시퀀스 카드
  - 카드 내용: 이름, 단계 요약(`모둠 5분 → 발표 3분 → 정리 2분`), `N단계 · 총 M분`
  - 카드 버튼: `시작`(크게), 사용자 시퀀스에는 `편집`·`삭제`, 기본 시퀀스에는 `복제`
  - 맨 아래/앞에 `새 수업 리듬 만들기` 버튼
  - 시퀀스가 없거나 사용자 시퀀스가 없어도 기본 2개는 항상 표시
- 타이머 탭의 기존 1366×768 한 화면 맞춤은 그대로 유지한다.

#### 시퀀스 편집 모달 (`SequenceEditorDialog`)

- native `<dialog>`, 폼 검증, 열기 전 포커스 복귀.
- 필드:
  - 리듬 이름: 필수, 앞뒤 공백 제거 후 1~30자
  - 단계 목록: 1~8단계, 각 행에 순서 번호·이름·시간·종류·`위로`·`아래로`·`삭제` 버튼(접근 가능한 이름에 단계명 포함)
  - 단계 추가:
    - 프리셋 선택: 기본 프리셋 5종 또는 `직접 입력`
    - `직접 입력` 선택 시: 단계 이름(1~20자), 분(1~180 정수), 종류(집중/휴식)
    - `단계 추가` 버튼
  - 검증 오류는 폼 안 `role="alert"` + `aria-invalid` + 해당 입력으로 포커스. 저장 시 첫 오류 위치로 포커스.
  - 최대 8단계에서 추가 시 “수업 리듬은 최대 8단계까지 만들 수 있어요.”
  - 버튼: `취소`, `저장`
- 기본 시퀀스 복제: 이름은 원래 이름(가능하면) 또는 `{이름} 복사본`(30자 제한), 단계 복사, 사용자 시퀀스로 저장.
- 삭제: 기존 `ConfirmDialog`로 “수업 리듬을 삭제할까요?” 확인.

#### 실행 화면(시퀀스 모드)

- 상단 brand-kicker: `수업 리듬 · {시퀀스 이름} · {현재}/{전체} 단계`
- h1: 현재 단계 이름(기본 프리셋 이름 또는 직접 입력 단계 이름)
- 상태 상세: `집중 타이머`/`휴식 타이머` + (`다음: {다음 단계 이름}` 또는 `마지막 단계`)
- 보조 도구 줄(`.sequence-toolbar`, 진행/일시정지 중에만):
  - `이전 단계`(첫 단계에서는 숨김): 확인 모달 “이전 단계를 처음부터 다시 시작할까요?” 후 `stepIndex - 1` 단계를 새로 시작
  - `건너뛰기`: 다음 단계가 있으면 종료 안내·차임 없이 다음 단계를 즉시 시작. 마지막 단계면 시퀀스 종료 요약으로 이동(차임 없음, 자막 “수업 리듬을 마쳤습니다.”)
- 기본 조작(일시정지/계속, `+1분`, `그만두기`)은 기존과 동일:
  - `+1분`은 현재 단계에만 적용(최대 180분, 현재 단계 안내 재발화 규칙 유지)
  - 일시정지하면 현재 단계만 멈춤(시퀀스 문맥 유지), 계속 시 새 `endsAt`
  - `그만두기`/`R`: “수업 리듬을 그만둘까요?” 확인 후 홈으로(활성 상태·시퀀스 모두 삭제)

#### 단계 종료와 3초 자동 이어하기

- 현재 단계가 자연 종료되면 기존처럼 종료 안내·차임을 재생하고, 다음 단계가 있으면 **종료 대기(interstitial)** 상태가 된다.
- 대기 상태:
  - `active.status = "finished"`, `sequence.pendingNextAt = now + 3000`
  - 화면: 상태 배지 `다음 단계`(accent), 헤드라인 `다음: {다음 단계 이름}`, 카운트다운 `3초 뒤 자동으로 시작합니다.`(1초마다 갱신), 숫자 `00:00`, 진행 막대 0%
  - 버튼: `바로 시작`(primary), `시퀀스 그만두기`(outline, 확인 모달)
  - `Space`는 `바로 시작`, `R`은 `시퀀스 그만두기` 확인
  - 타이머 틱은 대기 중에도 돌며 카운트다운 갱신과 3초 경과 시 다음 단계 시작을 처리
  - 대기 중에는 집중 소리·Wake Lock 해제, 전체 화면은 유지
- `pendingNextAt`이 되면 다음 단계를 **현재 시각 기준 새 `endsAt = now + 단계 시간`**으로 시작한다.
  - 새 단계의 `startedAt = now`, `fired = []`, 상태 `running`, 새 시작 안내를 즉시 발화·자막 표시, 집중 소리·Wake Lock 재요청
  - 단계 시간은 원래 템플릿 값(이전 단계의 `+1분` 연장은 다음 단계에 영향 없음)
- **탭 숨김 규칙**
  - 탭이 숨겨진 동안 단계가 끝나면 자동 이어하기를 하지 않고 대기 상태로 둔다(종료 안내는 기존 30초 규칙에 따라 복귀 시 처리).
  - 화면으로 돌아오면 종료 안내(지연 30초 규칙 유지) 후 `pendingNextAt = now + 3000`으로 다시 무장하고 카운트다운을 시작한다.
  - 숨김 상태에서 `pendingNextAt`이 지나도 자동 시작하지 않는다.
- **새로고침 복구**
  - 단계 진행/일시정지 중: 기존처럼 `endsAt`/`remainingMs` 기준 복구, 시퀀스 문맥 유지
  - 종료 대기 중: 복구 시점부터 3초 카운트다운을 다시 무장(`pendingNextAt = now + 3000`), 과거 시각 기준으로 연쇄 시작하지 않음
  - 최종 종료 후 1시간 이내: 완료 요약 화면 유지, 1시간 초과: 홈으로
  - `바로 시작`은 대기 시간을 기다리지 않고 즉시 다음 단계 시작
- **최종 종료**
  - 마지막 단계 종료 시 헤드라인 `수업 리듬을 마쳤어요!`, 상태 `종료`
  - 버튼: `다시 하기`(같은 시퀀스 처음부터 새 세션), `홈으로`
  - `Space`: 다시 하기, `R`: 홈으로
- 시퀀스 시작은 `최근 사용` 프리셋에 추가하지 않는다.
- 시퀀스 시작도 `전체 화면 자동 시작`·`시험 모드`·`종료 후 자동 홈 복귀` 설정을 동일하게 따른다.

### 2.9 프리셋 문구 편집

- 대상: 기본 프리셋 5종의 **시작 문구·종료 문구**(각 1~60자). 1분 전·5분 전·10초 전 문구는 기본값 유지.
- 설정 `04 문구와 공유` 섹션:
  - `편집할 프리셋` 선택(5종)
  - `시작 문구` 입력(최대 60자, 현재 적용값 또는 기본값 표시)
  - `종료 문구` 입력(최대 60자)
  - 각 입력 아래 실시간 미리보기: `{분}`을 해당 프리셋 분으로 `numberToKorean` 치환한 문장
  - 글자 수 표시(`12/60`)
  - `이 프리셋 기본 문구로` 버튼(해당 프리셋 덮어쓰기 삭제)
  - 저장: 입력값이 바뀌면 `change` 시점(blur/Enter)에 검증 후 즉시 저장. 공백만 있거나 60자 초과면 오류 표시·저장 안 함. 기본값과 같아지면 덮어쓰기 삭제.
  - 도움말: “`{분}`을 넣으면 프리셋 시간이 한국어 수사로 바뀌어요. 예: `{분}분 뒤에 시작합니다.` → `오분 뒤에 시작합니다.`”
- 저장 위치: `talking-timer:v2:announcements`
- 적용 범위: 기본 타이머 시작·종료 안내, 시퀀스의 기본 프리셋 단계, 실행 중인 타이머의 다음 안내(이미 발화한 과거 안내는 소급하지 않음). `restart`에도 적용.
- `resolveAnnouncements(presetId, plannedMs, overrides?)`에 오버라이드 반영, `dueAnnouncements(timer, settings, now, overrides?)`로 전달(기존 호출 호환을 위해 선택 인자).
- 자막 배너·TTS 모두 동일한 치환 문장 사용.

### 2.10 JSON 내보내기/가져오기

- 내보내기 형식:
```json
{
  "format": "talking-timer-library",
  "version": 2,
  "exportedAt": "2026-12-24T00:00:00.000Z",
  "announcements": {
    "group5": { "start": "...", "finish": "..." }
  },
  "sequences": [
    {
      "id": "seq-...",
      "label": "나의 수업 리듬",
      "builtIn": false,
      "steps": [
        { "id": "step-...", "presetId": "group5", "label": "모둠 5분", "minutes": 5, "kind": "focus" }
      ]
    }
  ]
}
```
- 내보내기에는 **사용자 시퀀스만** 포함(기본 시퀀스 제외), 문구는 덮어쓴 항목만 포함.
- 파일명: `talking-timer-library-YYYYMMDD.json`, `Blob` + `<a download>`로 저장(서버 전송 없음).
- 가져오기:
  - `<input type="file" accept=".json,application/json">`로 선택(버튼 `JSON 가져오기`가 input을 연다).
  - 최대 256KB, UTF-8 JSON 파싱.
  - 검증 실패 메시지:
    - 손상된 JSON: `JSON 파일을 읽을 수 없어요.`
    - 형식 불일치: `말하는 교실 타이머에서 내보낸 파일이 아니에요.`
    - 버전 불일치: `지원하지 않는 파일 버전이에요. (v2만 지원)`
    - 가져올 항목 없음: `가져올 수 있는 문구나 수업 리듬이 없어요.`
    - 최대 개수 초과: `수업 리듬은 최대 20개까지 저장할 수 있어요.`
  - 모든 항목은 저장소 검증 함수(문구 1~60자, 시퀀스 이름/단계 수/단계 값, id 형식)를 통과해야 하며, 잘못된 항목은 제외하고 유효 항목만 사용한다.
  - 가져오기 전 `ConfirmDialog` 요약: `문구 N개, 수업 리듬 M개를 가져옵니다. 같은 문구는 덮어쓰고, 같은 ID의 수업 리듬은 바꿔요.` / 확인 `가져오기`.
  - 병합 규칙: 문구 덮어쓰기는 프리셋 단위로 교체, 사용자 시퀀스는 같은 `id`면 교체·없으면 추가. 결과가 20개 초과면 반영하지 않음.
  - 성공 시 저장·설정 화면의 문구 입력 갱신·홈 시퀀스 목록 갱신·토스트 `가져왔어요.`
- 같은 파일을 다시 선택할 수 있도록 가져오기 후 input value 초기화.

### 2.11 시험 모드

- 설정 `examMode: boolean`(기본 `false`), 라벨 `시험 모드`.
- 켜져 있는 동안 타이머·시퀀스의 모든 소리(TTS·차임·집중 소리)를 차단한다.
  - 시작·마일스톤·종료 문구는 **자막 배너와 화면 상태로는 그대로 표시**한다.
  - `deliverAnnouncements`: 음성·차임 재생 조건에 `!settings.examMode` 추가.
  - `syncFocusSound`: `examMode`면 정지.
  - 타이머 중 시험 모드로 전환하면 진행 중 발화 `speech.cancel()`, 집중 소리 중지.
- 타이머 화면:
  - 음소거 버튼 숨김(대신 상태 상세에 `시험 모드 · 소리 없이 진행`)
  - 원장(`.timer-ledger`)과 단축키 안내(`.shortcut-strip`) 숨김
  - 남은 시간 글자 확대: `font-size: clamp(6rem, 34vmin, 24rem)` (1시간 이상 `is-long`은 화면에 맞게 별도 조정)
  - 시험 모드 표시 텍스트/아이콘을 상태 배지 옆에 명확히 표시(색만으로 구분하지 않음)
  - 컨트롤(일시정지/계속, +1분, 그만두기 등)과 자막 배너는 유지
- 이 상태에서 `M` 단축키 → 토스트 `시험 모드에서는 소리가 꺼져 있어요. 설정에서 시험 모드를 끄세요.`
- 설정의 미리 듣기 버튼은 시험 모드에서도 명시적 클릭 시 재생된다.
- 시험 모드를 끄면 실행 중 타이머의 집중 소리(설정에 있고 음소거 아님)가 다시 시작되고, 이후 안내부터 음성이 재개된다.
- 홈의 음성 상태 표시는 시험 모드일 때 `시험 모드 (무음)`으로 표시.
- 시퀀스 모드에서도 동일하게 소리 없이 자동 이어하기·자막·종료 요약이 동작한다.

### 2.12 테마·차임·자동화 옵션

#### 테마
- `Theme = "light" | "dark" | "contrast" | "chalkboard"`
- `칠판` 테마 토큰(예정, 구현 시 대비 검증 후 확정):
  - paper `#0C2A20`, panel `#11362A`, ink `#F5F2E8`, muted `#C7D3CB`, line `#355E50`, line-strong `#F5F2E8`
  - accent `#FFD166`, on-accent `#10241B`, accent-text `#FFD166`, danger-bg `#FFD166`, danger-ink `#10241B`
  - hero-bg `#071C15`, hero-ink `#FFFDF5`, hero-muted `#C7D3CB`, hero-line `#6A9284`, hero-accent `#FFD166`, hero-focus `#FFFFFF`
  - paused-bg `#081F18`, input-bg `#0F3025`, scrim `rgba(0,0,0,.78)`
  - 핵심 텍스트 7:1 이상, 기본 4.5:1 이상을 대비 계산·axe로 확인
- 설정 선택 옵션: 밝게 / 어둡게 / 고대비 / 칠판.

#### 차임 패턴
- `ChimePattern = "double" | "triple"` (기본 `double`).
- `double`: 기존 880→1320Hz 쌍 2회(0.18초 × 4음, 오실레이터 4개).
- `triple`: 같은 쌍 3회(오실레이터 6개).
- 설정: `차임 패턴` 선택(`두 번 (기본)` / `세 번`) + `차임 미리 듣기`. 종료 차임 토글이 꺼져 있어도 미리 듣기는 재생.

#### 시작 시 전체 화면
- `fullscreenOnStart: boolean`(기본 `false`), 설정 라벨 `시작할 때 전체 화면`.
- 타이머/시퀀스 시작 함수 안에서(사용자 제스처 안) 지원 시 `enterFullscreen` 호출. 실패해도 타이머 시작은 계속, 조용히 무시(버튼 지원 상태를 불필요하게 숨기지 않음).

#### 종료 후 자동 홈 복귀
- `autoReturnSeconds: 0 | 10 | 30`(기본 `0`), 설정 라벨 `종료 후 자동 홈 복귀` 옵션 `사용 안 함` / `10초` / `30초`.
- 최종 종료(단일 타이머 종료 또는 시퀀스 마지막 단계 종료) 시:
  - 종료 화면에 `10초 뒤 홈으로 돌아갑니다` 정적 안내 표시
  - `setTimeout` 예약. `다시 하기`·바로 시작·초기화 시 예약 취소
  - 시간이 되면 `resetToHome`과 동일하게 정리 후 홈 이동(음성·차임 없음)
- 새로고침으로 종료 상태 복구 시: `finishedAt + autoReturnSeconds`가 미래면 남은 시간만큼 예약, 이미 지났으면 즉시 홈으로.
- 대기(interstitial) 상태에서는 자동 복귀하지 않는다.

#### 종료 시 포커스 이동
- 타이머가 종료(또는 대기 상태로 전환)되는 순간, 현재 포커스가 `body`이거나 종료로 숨겨진 컨트롤(일시정지/+1분/그만두기) 안에 있으면 새 기본 버튼으로 포커스 이동:
  - 대기: `바로 시작`
  - 최종/단일 종료: `다시 하기`
- 사용자가 설정 버튼 등 다른 곳에 포커스를 두고 있으면 뺏지 않는다.

---

## 3. 데이터 모델·저장소·마이그레이션

### 3.1 저장 키 (v2)

```text
talking-timer:v2:settings       Settings
talking-timer:v2:active         ActiveTimer (sequence?: SequenceRun | null)
talking-timer:v2:recent         RecentPreset[] (최대 5)
talking-timer:v2:announcements  AnnouncementOverrides
talking-timer:v2:sequences      SequenceTemplate[] (사용자 시퀀스, 최대 20)
```

### 3.2 타입 변경 요약

```ts
type Theme = "light" | "dark" | "contrast" | "chalkboard";
type ChimePattern = "double" | "triple";
type AutoReturnSeconds = 0 | 10 | 30;

interface Settings {
  // 기존 v1 필드 유지
  preferredVoiceURI: string | null;
  chimePattern: ChimePattern;
  examMode: boolean;
  fullscreenOnStart: boolean;
  autoReturnSeconds: AutoReturnSeconds;
}

interface SequenceStep {
  id: string;
  presetId: BuiltInPresetId | "custom";
  label: string;
  minutes: number;
  kind: TimerKind;
}

interface SequenceTemplate {
  id: string;
  label: string;
  builtIn: boolean;
  steps: SequenceStep[];
}

interface SequenceRun {
  runId: string;
  templateId: string;
  templateLabel: string;
  steps: SequenceStep[];
  stepIndex: number;
  pendingNextAt: number | null;
}

interface ActiveTimer {
  // 기존 필드 유지
  sequence?: SequenceRun | null;
}

type AnnouncementOverrides = Partial<
  Record<BuiltInPresetId, { start?: string; finish?: string }>
>;
```

### 3.3 검증 규칙

- Settings: 기존 + 새 필드별 기본값 폴백
  - `preferredVoiceURI`: 문자열 1~200자 또는 `null`
  - `chimePattern`: `double | triple`
  - `examMode`, `fullscreenOnStart`: boolean
  - `autoReturnSeconds`: `0 | 10 | 30`만 허용
- SequenceStep
  - `presetId`가 기본 프리셋이면 `label/minutes/kind`는 해당 프리셋 기준으로 정규화
  - `presetId === "custom"`이면 `label` 1~20자, `minutes` 1~180 정수, `kind` focus/break
  - `id` 문자열 1~64자
- SequenceTemplate(사용자)
  - `builtIn: false`, `id`는 `builtin-`으로 시작하지 않음, 1~64자
  - `label` 1~30자, `steps` 1~8개, 단계 id 중복 불가
- ActiveTimer.sequence
  - 있으면 `steps[stepIndex]`가 현재 `label/kind/plannedMs`와 일치해야 함
  - `pendingNextAt`은 `null` 또는 양의 유한 수
  - `status === "running"`/`"paused"`일 때 `pendingNextAt`은 `null`
  - `pendingNextAt != null`이면 `status === "finished"`이고 `stepIndex < steps.length - 1`
  - 위반 시 active 전체를 무효 처리(홈으로)
- AnnouncementOverrides
  - 각 프리셋 start/finish는 trim 후 1~60자, 아니면 해당 필드 제거

### 3.4 v1 → v2 마이그레이션

- 부팅 시 v2 settings가 없고 v1 settings가 있으면: v1을 `sanitizeSettings`(새 필드는 기본값)로 변환해 v2에 저장
- v2 recent가 없고 v1 recent가 있으면 변환 저장
- v2 active가 없고 v1 active가 있으면 변환·1시간 보존 규칙 적용 후 저장(시퀀스 없음)
- v1 키는 삭제하지 않음(롤백 안전). v2 키가 이미 있으면 마이그레이션하지 않음
- 단위 테스트: v1만 있는 저장소 → v2 로드 시 값 유지·새 기본값 적용, 두 번 부팅해도 덮어쓰지 않음, v1 만료 active는 제외.

### 3.5 시퀀스 순수 도메인 함수 (`src/domain/sequences.ts`)

- `BUILT_IN_SEQUENCES`
- `getSequenceTemplateById(id, userSequences)`
- `sanitizeSequenceTemplate(raw): SequenceTemplate | null`
- `sanitizeUserSequences(raw): SequenceTemplate[]`
- `sequenceTotalMs(template)`
- `createSequenceRun(template)` 및 `startSequenceStep(run, stepIndex, now): ActiveTimer`
- `buildSequenceStepFromPreset(presetId)` / `buildCustomSequenceStep(...)`
- `formatRemainingForSpeech(ms): string` (또는 `domain/time-speech.ts`)
- 순수 함수로 작성하고 단위 테스트에서 시각 고정.

### 3.6 도서관(문구·시퀀스) 저장·이전 (`src/storage/library.ts`)

- `loadAnnouncementOverrides/save…`, `loadUserSequences/save…`
- `buildLibraryExport(overrides, sequences, now): LibraryExport`
- `parseLibraryImport(raw: unknown, existingSequences): { overrides, sequences } | { error: LibraryImportError }`
- `mergeImportedLibrary(...)`
- 위 함수들은 DOM 없이 테스트 가능하게 작성.

---

## 4. 화면·흐름 요약

```text
[홈]
 ├─ 타이머 탭: 프리셋 5 + 사용자 지정 + 최근 사용
 └─ 수업 리듬 탭
      ├─ 기본/사용자 시퀀스 카드 → [시퀀스 실행]
      ├─ 새 수업 리듬 / 편집 → [시퀀스 편집 모달]
      └─ 복제/삭제

[시퀀스 실행]
 1단계 running/paused
   ├─ 일시정지/계속, +1분, 이전 단계, 건너뛰기, 그만두기
   └─ 단계 종료 → 종료 안내·차임 → [대기 3초]
                         ├─ 바로 시작 / Space → 다음 단계
                         ├─ 시퀀스 그만두기 / R → 확인 → 홈
                         └─ 3초 경과(가시 상태) → 다음 단계 시작
 마지막 단계 종료 → [완료 요약] → 다시 하기(전체) / 홈으로

[설정]
 01 음성 안내: 음성 토글, 속도, 한국어 음성, 안내 토글, [음성 미리 듣기]
 02 소리: 종료 차임, 차임 패턴, [차임 미리 듣기], 집중 소리, [집중 소리 미리 듣기], 볼륨
 03 화면과 접근성: 테마(4종), 모션 줄이기, 시험 모드, 시작 시 전체 화면,
                   종료 후 자동 홈 복귀, 화면 자동 꺼짐 방지
 04 문구와 공유: 프리셋 문구 편집 + 미리보기 + 기본값 복원, JSON 내보내기/가져오기
 05 앱 정보: 버전, 배포 주소, 실행 형태, 기능 지원 현황, 설치, 단축키 도움말, 업데이트 내역

[전역]
 - ? 단축키 도움말 모달
 - T 남은 시간 듣기
 - 새 버전 준비됨 배너
 - 자막 배너(5초), 토스트
```

---

## 5. 파일별 변경 계획

### 새 파일
- `docs/plans/talking-timer-v2.md` (이 문서를 이동)
- `docs/qa/classroom-device-checklist.md`
- `.github/workflows/ci.yml` (3엔진 E2E CI)
- `src/env.d.ts` (빌드 상수 타입)
- `src/domain/sequences.ts`
- `src/domain/time-speech.ts` (`formatRemainingForSpeech`)
- `src/domain/library.ts`
- `src/storage/library.ts`
- `src/platform/install.ts`
- `src/platform/service-worker.ts` (등록·업데이트 감지·재로드)
- `src/ui/sequence-editor.ts`
- `src/ui/sequences-panel.ts` (홈 수업 리듬 패널 렌더·이벤트)
- `src/ui/shortcut-help.ts`
- `src/ui/update-notice.ts`
- `public/screenshots/home-wide.png`, `timer-wide.png`, `home-narrow.png`
- 테스트: `tests/unit/sequences.test.ts`, `tests/unit/library.test.ts`, `tests/unit/time-speech.test.ts`, `tests/unit/update.test.ts`(또는 서비스 워커 로직 테스트), `tests/e2e/sequences.spec.ts`, `tests/e2e/customization.spec.ts`, `tests/e2e/reliability.spec.ts`, `tests/e2e/modes.spec.ts`

### 주요 수정 파일
- `src/domain/types.ts`: 타입 확장
- `src/domain/presets.ts`: `resolveAnnouncements(..., overrides?)`, 문구 60자 상수
- `src/domain/timer.ts`: `dueAnnouncements(..., overrides?)`
- `src/audio/speech.ts`: 한국어 음성 목록·선택 음성·미리 듣기·voiceschanged 구독
- `src/audio/engine.ts`: 차임 패턴, 집중 소리 미리 듣기 레이어
- `src/storage/local.ts`: v2 키·검증·마이그레이션
- `src/app/store.ts`: 새 설정 반영, 미리 듣기, 시퀀스 조율, 시험 모드, 자동 홈 복귀, 남은 시간 듣기, 빌드/앱 정보 스냅샷
- `src/ui/home.ts`: 타이머/수업 리듬 전환, 쿼리 파라미터 포커스, 단축키 도움말 버튼
- `src/ui/timer-view.ts`: 시퀀스 상단/보조 도구/대기/완료 요약, 남은 시간 듣기 버튼, 시험 모드, 종료 포커스, 자동 복귀 안내
- `src/ui/settings.ts`: 01~05 섹션 확장, 음성 선택 동적 갱신, 문구 편집·미리보기, JSON, 앱 정보·설치
- `src/ui/shortcuts.ts`: `?`, `T`, 대기 상태 Space/R, 시험 모드 M 처리
- `src/ui/icons.ts`: help, download, upload, edit, trash, arrowUp, arrowDown, skip, lock/volumeX, install 등
- `src/main.ts`: SW 등록·업데이트 배너, InstallManager, 쿼리 처리, 설정 화면에 업데이트 내역/도움말 콜백, 라우트 이동 시 미리 듣기 중지
- `src/styles/main.css`: 칠판 테마, 시험 모드, 수업 리듬 탭/카드/편집 모달/도구 줄/대기, 업데이트 배너, 앱 정보, 새 컨트롤, 반응형 보정
- `public/sw.js`: 빌드 ID 캐시, SKIP_WAITING 메시지 처리
- `public/manifest.webmanifest`: shortcuts, screenshots
- `vite.config.ts`: `__APP_VERSION__`·`__APP_URL__`·`__BUILD_ID__` 정의, SW 빌드 ID 치환
- `package.json`: version 2.0.0, 필요 시 보조 스크립트(`test:e2e:chromium` 등)
- `playwright.config.ts`: chromium/firefox/webkit projects
- `README.md`, `docs/UPDATELOG.md`
- 기존 테스트들: 새 UI 이름·기능에 맞춰 갱신

---

## 6. 단계별 구현 순서

### Phase 0 — 문서 정리와 기반
- [ ] 임시 계획 문서를 `docs/plans/talking-timer-v2.md`로 이동하고 `~/.opencode/plan/talking-timer-v2.md` 삭제
- [ ] `docs/UPDATELOG.md`에 계획 문서 이동·삭제 사실 기록(오늘 날짜 섹션)
- [ ] `package.json` 버전 2.0.0, `src/env.d.ts`, Vite 상수 주입
- [ ] v2 저장 키·Settings 타입 확장·v1 마이그레이션 + 단위 테스트
- 검증: `npm run test`

### Phase 1 — 신뢰도·접근성·업데이트
- [ ] SpeechService: 음성 목록·선택·미리 듣기
- [ ] AudioEngine: 차임 패턴·집중 소리 미리 듣기
- [ ] 설정 01/02 섹션 새 컨트롤과 미리 듣기 버튼
- [ ] `formatRemainingForSpeech`, `T`/버튼 남은 시간 듣기
- [ ] `?` 단축키 도움말 모달 + 홈/설정 버튼
- [ ] SW 빌드 ID·SKIP_WAITING·첫 설치/업데이트 흐름, 업데이트 배너
- [ ] InstallManager, 매니페스트 shortcuts/screenshots, 쿼리 파라미터 처리
- [ ] 설정 05 앱 정보/진단 섹션
- 검증: 단위 테스트 + Chromium E2E(미리 듣기·음성 선택·듣기·도움말·설치 안내·오프라인 첫 설치)

### Phase 2 — 수업 리듬 시퀀스
- [ ] `domain/sequences.ts` 기본 시퀀스·검증·순수 함수 + 단위 테스트
- [ ] `storage/library.ts` 사용자 시퀀스 저장
- [ ] 홈 타이머/수업 리듬 전환, 카드, `SequenceEditorDialog`(생성·편집·삭제·복제)
- [ ] store 시퀀스 시작·대기·자동 이어하기·건너뛰기·이전 단계·그만두기·복구·완료 요약
- [ ] TimerView 시퀀스 표시·보조 도구·대기 카운트다운·완료 요약·종료 포커스
- [ ] shortcuts: Space 대기 시작, R 대기 그만두기
- [ ] 숨김/복귀/새로고침/1시간 보존 규칙 + E2E
- 검증: `tests/unit/sequences.test.ts`, `tests/e2e/sequences.spec.ts`

### Phase 3 — 문구 맞춤·공유·모드
- [ ] AnnouncementOverrides 저장·`resolveAnnouncements` 반영·설정 편집 UI·미리보기·기본값 복원
- [ ] Library export/import 파서·검증·병합·다운로드/파일 선택·요약 확인 모달
- [ ] 칠판 테마 토큰·CSS·대비 검증
- [ ] 시험 모드(동작·UI·설정·홈 상태·시험 모드에서 미리 듣기 허용)
- [ ] 차임 패턴 설정·재생
- [ ] 시작 시 자동 전체 화면, 종료 후 자동 홈 복귀, 종료 포커스 이동
- 검증: 단위 테스트 + E2E(customization, modes) + axe 4개 테마

### Phase 4 — 교차 브라우저·CI·문서·배포
- [ ] `playwright.config.ts`에 firefox/webkit 추가, 브라우저별 조건(Chromium 전용 SW 테스트, 전체 화면 지원 감지) 정리
- [ ] Linux 한글 글꼴(`Noto Sans CJK KR`) 스택 추가 및 레이아웃 테스트 통과 확인
- [ ] `.github/workflows/ci.yml`: unit + 3엔진 E2E
- [ ] 실제 빌드로 `public/screenshots/*` 캡처 후 매니페스트 반영
- [ ] axe 검사 확대(홈/설정/타이머 4테마, 시퀀스 대기·완료, 편집 모달, 시험 모드, 도움말)
- [ ] `docs/qa/classroom-device-checklist.md` 작성
- [ ] README 전면 갱신(v2 기능, 단축키, 시퀀스, 모드, 저장 키·마이그레이션, JSON 스키마, CI, 배포)
- [ ] `docs/UPDATELOG.md`에 v2 구현·테스트·문서 이동 기록
- [ ] `npm run test`, `npm run test:e2e`(3엔진), `npm run build`, 번들 크기 확인
- [ ] 커밋(업데이트 내역 포함) → 푸시 → GitHub Actions 확인 → 배포 URL 실브라우저 확인
- [ ] 최종 보고에 배포 URL 포함

---

## 7. 테스트 계획

### 7.1 단위 테스트 (Vitest) 추가·확장
- Settings v2 검증(새 필드 허용값·폴백), v1→v2 마이그레이션
- ActiveTimer 시퀀스 문맥 검증(불일치·잘못된 pendingNextAt 등)
- AnnouncementOverrides 검증·문구 적용·`{분}` 치환·기본값 폴백·60자 경계
- 시퀀스 도메인: 기본 2종, 사용자 검증(이름/단계 수/단계 값/id), 단계 시작·다음 단계·총 시간
- `formatRemainingForSpeech`: 0, 45초, 60초, 3분 42초, 1시간 5분
- 도서관 export/import: 정상 왕복, 손상 JSON, 형식/버전 불일치, 잘못된 항목 제외, 20개 초과, 문구·시퀀스 병합
- SpeechService 한국어 음성 정렬·선택 URI 우선·사라진 URI 폴백
- AudioEngine 차임 패턴별 오실레이터 수(미리 듣기 포함 로직은 가능한 범위에서 순수 부분 테스트)
- SW 업데이트 판단 로직(첫 설치 vs 업데이트 vs 중복)

### 7.2 E2E (Playwright)
- **reliability.spec.ts**
  - 음성 미리 듣기: 선택 음성·속도 반영, 미지원 시 토스트, 시험 모드에서도 재생
  - 음성 선택: 가짜 음성 2개(로컬/온라인) 제공 → 선택 변경 후 시작 안내가 선택 음성으로 발화
  - 차임 패턴 세 번 미리 듣기 → 오실레이터 6개, 종료 시 6개
  - 집중 소리 미리 듣기 → 버퍼 소스 시작/자동 종료, 무음 토스트
  - `T`/버튼 남은 시간 듣기(진행·일시정지·종료)
  - `?` 도움말 모달 열기/포커스 트랩/Esc 복귀, 입력칸에서는 무시
  - 앱 정보 버전·기능 상태·업데이트 내역 버튼
  - 쿼리 파라미터 `?preset=group5` → 홈 모둠 타일 포커스, `?view=sequences` → 수업 리듬 패널
  - 오프라인 첫 설치·재방문(SW 빌드 ID 포함 빌드 산출물 확인, Chromium 전용)
- **sequences.spec.ts**
  - 홈 수업 리듬 전환, 기본 2종 카드 표시
  - 기본 시퀀스 시작 → 1단계 → 종료 → 3초 카운트다운 → 2단계 자동 시작 → … → 완료 요약 → 다시 하기(전체)
  - 바로 시작(Space/버튼)으로 대기 단축
  - 건너뛰기(중간/마지막), 이전 단계 확인 후 재시작, 그만두기 확인
  - 일시정지·+1분이 현재 단계에만 적용
  - 탭 숨김 중 종료 → 복귀 시 3초 재무장·자동 시작 안 함
  - 새로고침: 진행 중 복구, 대기 중 3초 재무장, 최종 종료 1시간 보존
  - 사용자 시퀀스 생성·검증 오류·수정·복제·삭제, 홈 반영, 새로고침 유지
  - 시험 모드 시퀀스: 소리 없이 자동 진행·자막 표시
- **customization.spec.ts**
  - 문구 편집 → 시작·종료 안내와 자막에 반영, 새로고침 유지, 시퀀스 기본 프리셋 단계에도 반영, 기본값 복원
  - 60자 제한·공백 오류
  - JSON 내보내기 다운로드 내용 검증 → 가져오기로 복원, 확인 모달, 손상/타 버전 파일 오류
- **modes.spec.ts**
  - 칠판 테마 선택·저장·새로고침 유지
  - 시험 모드: 음성·차임·집중 소리 0회, 자막 표시, 음소거 버튼 숨김, 원장·단축키 숨김, 큰 글자, M 토스트, 해제 후 음성 재개
  - 시작 시 전체 화면 옵션
  - 종료 후 자동 홈 복귀(10초) 및 다시 하기 시 예약 취소
  - 종료 시 포커스 이동(숨겨진 버튼에 있던 경우)
  - PWA 설치 버튼(`beforeinstallprompt` 합성 이벤트)과 `prompt()` 호출
- **기존 테스트 갱신**
  - 새 접근성 이름·UI 변경(설정 섹션, 시험 모드 등) 반영
  - Chromium/Firefox/WebKit 3엔진 실행, Chromium 전용은 `browserName`으로 skip
  - 전체 화면 테스트는 브라우저 지원 감지에 따라 분기(미지원이면 버튼 숨김 검증)
- **axe 검사**
  - 홈·설정·타이머: light/dark/contrast/chalkboard 4테마
  - 추가 상태: 수업 리듬 패널, 시퀀스 편집 모달, 시퀀스 대기/완료, 시험 모드, 단축키 도움말, 업데이트 내역, 확인 모달, 문구 편집·가져오기 오류
  - WCAG 2.0/2.1/2.2 A·AA 태그

### 7.3 수동 체크리스트 (`docs/qa/classroom-device-checklist.md`)
- 실제 교실 PC(Chrome/Edge), iPad Safari, Android Chrome, 프로젝터 5m 가독성
- 실제 TTS 음질·속도·첫 발화 지연, 음성 미지원 기기
- 차임 패턴·집중 소리 4종·볼륨·블루투스 스피커
- Wake Lock·전체 화면·홈 화면 앱 설치·업데이트 배너(두 빌드 연속 배포)
- VoiceOver/TalkBack/NVDA로 시작·종료·자막·시퀀스 대기 안내 확인

---

## 8. 완료 기준 (Definition of Done)

- [ ] 위 포함 범위의 모든 기능이 배포된 앱에서 동작
- [ ] `npm run test` 전체 통과
- [ ] `npm run test:e2e` Chromium·Firefox·WebKit 통과(브라우저별 정당한 skip 외 실패 0)
- [ ] axe 검사 4개 테마·주요 상태 위반 0
- [ ] v1→v2 마이그레이션 단위/E2E 통과, 기존 사용자 데이터 보존
- [ ] 1366×768 타이머 탭 한 화면 맞춤, 320px·683×384 리플로우 테스트 통과
- [ ] 프로덕션 빌드 CSP 유지, 외부 요청 0건, gzip 초기 전송량 80KB 이하
- [ ] 오프라인 첫 설치·재로드·시퀀스·문구 편집 동작
- [ ] `docs/plans/talking-timer-v2.md`, `docs/qa/classroom-device-checklist.md`, README, UPDATELOG 최신화
- [ ] 커밋에 UPDATELOG 변경 포함, 푸시 후 배포 성공, 배포 URL에서 핵심 기능 실브라우저 확인
- [ ] 최종 보고에 배포 URL 포함, 실제 기기 수동 점검은 미완료 항목으로 명시

---

## 9. 주요 결정 사항·리스크

### 결정
1. 저장소는 v2 네임스페이스로 분리하고 v1은 삭제하지 않는다. 마이그레이션은 부팅 시 1회·멱등.
2. 시퀀스 자동 이어하기는 **화면이 보일 때만** 진행한다. 숨김 중 종료된 단계는 복귀 후 3초 카운트다운을 다시 시작한다.
3. 새로고침 후 대기 상태가 이미 지났더라도 과거 시각으로 연쇄 시작하지 않고 3초 뒤 한 단계만 시작한다.
4. 시퀀스의 `+1분`은 현재 단계에만 적용하고 다음 단계 길이에는 영향을 주지 않는다.
5. 문구 편집은 기본 프리셋의 시작·종료 문구만 허용한다(1분 전·5분 전·10초 전은 고정).
6. JSON 가져오기는 “같은 문구 덮어쓰기 + 같은 ID 시퀀스 교체, 새 ID 추가” 병합 방식이며, 반영 전 확인 모달을 거친다.
7. 미리 듣기는 시험 모드·음소거와 무관하게 명시적 클릭 시 재생하고, 화면 이동·타이머 시작 시 정리한다.
8. 업데이트는 첫 설치만 자동 활성화하고, 기존 사용자에게는 배너로 새로고침을 선택하게 한다.
9. PWA 설치 버튼은 `beforeinstallprompt`가 있을 때만 활성화하고, 없으면 브라우저 메뉴 안내를 보여 준다.

### 리스크와 대응
- **서비스 워커 업데이트 흐름 복잡도**: 첫 설치와 업데이트를 분리하고, Chromium 오프라인 E2E + 단위 테스트 + 실제 2회 배포 수동 점검으로 확인.
- **3엔진 E2E 차이**: WebKit/Firefox는 전체 화면·서비스 워커·오디오 스파이 동작이 다를 수 있어 기능 감지·Chromium 전용 태그를 사용하고, CI에서 실제로 통과할 때까지 조정.
- **Linux 한글 글꼴 차이**: `Noto Sans CJK KR`을 글꼴 스택과 CI에 추가하고 1366×768 테스트로 회귀 방지.
- **기능 증가로 인한 화면 과밀**: 타이머 화면은 시퀀스 보조 도구 줄·대기 상태만 추가하고, 편집·공유·앱 정보는 설정/모달로 분리. 홈은 `타이머/수업 리듬` 전환으로 기본 화면 밀도 유지.
- **시험 모드와 오디오 상태 충돌**: 소리 억제 조건을 `muted || examMode`로 일관되게 계산하고 모든 오디오 경로(음성·차임·집중 소리)와 단축키·UI를 함께 테스트.
- **번들 크기 증가**: 신규 기능은 외부 라이브러리 없이 Vanilla TS/CSS로 구현, 빌드 후 gzip 80KB 이하 확인. 스크린샷은 번들·프리캐시 제외.

---

## 10. 실행 모드 전환 후 첫 작업

1. 이 파일을 `docs/plans/talking-timer-v2.md`로 이동하고 `~/.opencode/plan/talking-timer-v2.md` 삭제
2. `docs/UPDATELOG.md`에 문서 이동·삭제 기록
3. Phase 0부터 순서대로 구현
4. 최종 커밋·푸시·배포 후 배포 URL과 테스트 결과 보고
