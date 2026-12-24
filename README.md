# 말하는 교실 타이머

프리셋 하나로 시작하고, 남은 시간을 **한국어 음성·종료 차임·큰 숫자·자막 배너**로 알려주는 교실용 타이머입니다. 계정도 서버도 없고, 첫 방문 뒤에는 네트워크 없이 오프라인에서도 그대로 동작합니다.

- 배포 주소: **<https://wbmaker2.github.io/talking-timer/>**
- 저장소: <https://github.com/WBmaker2/talking-timer>
- 설계 문서: [`docs/design/talking-timer.md`](docs/design/talking-timer.md)
- 업데이트 내역: [`docs/UPDATELOG.md`](docs/UPDATELOG.md) — 앱 홈 화면의 **업데이트 내역** 버튼에서도 날짜순으로 볼 수 있습니다.

## 주요 기능

| 영역 | 내용 |
| --- | --- |
| 프리셋 | 발표 3분 · 모둠 5분 · 지필 20분 · 쉬는 시간 10분 · 정리 2분 |
| 사용자 지정 | 1~180분 정수 입력, 마지막 입력값 저장, 최근 사용 칩 최대 3개 |
| 실행 화면 | 매우 큰 남은 시간(`MM:SS`, 1시간 이상 `H:MM:SS`), 진행 막대, 상태 배지, 총 시간·종료 예정 시각·남은 비율 |
| 음성 안내 | 시작 · 5분 전(총 8분 초과) · 1분 전(총 90초 초과) · 10초 전(설정 시, 기본 꺼짐) · 종료. 기기의 한국어 음성 사용 |
| 자막 배너 | 모든 음성 문구를 화면 아래에 5초간 표시. 음소거·음성 미지원 기기에서도 동작 |
| 종료 차임 | Web Audio 오실레이터로 880Hz → 1320Hz를 두 번 재생. 오디오 파일 없음 |
| 집중 소리 | 무음 · 화이트 · 핑크 · 브라운 · 빗소리(밴드패스 필터 + 느린 LFO). 실행 중에만 재생, 0~100 볼륨, 0.3초 페이드 |
| 진행 조작 | 일시정지/계속하기 · +1분(최대 180분, 안내 재발화 허용) · 그만두기(확인 모달) · 다시 하기 · 홈으로 |
| 화면 | 전체 화면(미지원·실패 시 숨김), 화면 자동 꺼짐 방지(Wake Lock) |
| 설정 | 음성 켜기/끄기, 속도(0.8~1.2x), 5분·1분·10초 안내 각각, 종료 차임, 집중 소리·볼륨, 테마(밝게/어둡게/고대비), 모션 줄이기, 화면 자동 꺼짐 방지, 설정 초기화 |
| 상태 복구 | 새로고침 후 `endsAt` 기준으로 복구. 끝난 지 1시간이 지난 종료 상태는 홈으로 정리 |
| 백그라운드 | 숨긴 탭에서 끝났다가 30초 안에 돌아오면 종료 음성·차임을 한 번 재생, 30초가 넘으면 화면 표시만 |
| 오프라인/PWA | 앱 셸(HTML·JS·CSS·매니페스트·아이콘) 사전 캐시, 오프라인 새로고침 지원 |
| 접근성 | 시맨틱 HTML, 건너뛰기 링크, 키보드 단축키, 포커스 트랩 모달, `role="timer"`에 `aria-live="off"`, 자막 `aria-live="polite"`, 56px 주요 버튼, 320px 폭·200% 확대 대응 |

## 실행 방법

필요 환경: Node.js 20.19 이상(개발·검증은 Node 24에서 수행)

```bash
npm install
npm run dev        # 개발 서버 http://127.0.0.1:5173
npm run build      # 타입 검사 + 프로덕션 빌드 (dist/)
npm run preview    # 빌드 결과 미리보기 http://127.0.0.1:4173
```

### 테스트

```bash
npm run test       # Vitest 단위 테스트
npm run test:e2e   # 빌드 후 Playwright E2E (Chromium)
npm run test:all   # 단위 + E2E
```

- E2E를 처음 실행할 때 Chromium이 없다면 `npx playwright install chromium`을 한 번 실행합니다.
- E2E는 가짜 시계(`page.clock`), 가짜 음성 합성(`speechSynthesis` 스텁), Web Audio 호출 계수, 가짜 Wake Lock을 사용합니다. 일부 테스트는 `prefers-reduced-motion`, 320px 폭, 683×384(200% 확대 상당), 1366×768 해상도를 검사합니다.
- `@axe-core/playwright`로 홈·설정·타이머의 세 테마와 일시정지·종료·대화상자 상태를 WCAG 2.0/2.1/2.2 A·AA 태그로 자동 검사합니다.

### 번들 크기

프로덕션 빌드 기준 초기 전송량(gzip): HTML 약 0.8KB + CSS 약 7.0KB + JS 약 21.9KB = **약 29.7KB**로, 설계 목표(80KB 이하) 안에 들어옵니다. 오디오 파일과 외부 폰트는 없습니다.

로컬 프로덕션 빌드에서 Lighthouse(홈, 모바일 기본 설정) 점수는 성능 100 · 접근성 100 · 권장사항 100이었습니다. 이는 자동 점검이며 실제 교실 기기에서의 점검은 별도로 확인해야 합니다.

## 키보드 단축키

| 키 | 동작 |
| --- | --- |
| `Space` | 홈: 최근 사용 프리셋(없으면 발표 3분) 바로 시작. 실행 화면: 일시정지/계속하기, 종료 후 다시 하기. 프리셋·버튼에 포커스가 있으면 그 버튼을 그대로 활성화 |
| `R` | 실행 중/일시정지: 그만두기 확인 모달. 종료 후: 홈으로 |
| `+` 또는 `=` | 1분 연장(최대 180분) |
| `N` | 홈에서 다음 프리셋 타일로 포커스 이동(다음 `Space`로 시작) |
| `F` | 전체 화면 켜기/끄기 |
| `M` | 음소거 켜기/끄기 |

입력칸·선택 상자에 포커스가 있거나, 대화상자가 열려 있거나, `Ctrl`/`Cmd`/`Alt`를 누른 상태에서는 단축키가 동작하지 않습니다.

## 저장 데이터

모든 데이터는 이 브라우저의 `localStorage`에만 저장됩니다. 서버로 보내는 정보는 없습니다.

| 키 | 내용 |
| --- | --- |
| `talking-timer:v1:settings` | 설정 값. 읽을 때 허용 범위·enum을 검증하고 잘못된 값은 기본값으로 대체 |
| `talking-timer:v1:active` | 진행 중·일시정지·종료 상태. 종료 후 1시간이 지나면 삭제 |
| `talking-timer:v1:recent` | 최근 사용 프리셋 최대 5개(홈에는 최대 3개 표시) |

- 저장소 접근이 막힌 브라우저에서도 앱은 메모리 상태로 동작합니다.
- 음성 문장은 앱이 네트워크로 보내지 않지만, OS에 따라 온라인 음성을 사용할 수 있습니다. 완전한 오프라인이 필요하면 기기에 저장된 한국어 음성을 사용하세요.

## 보안·개인정보

- 프로덕션 빌드의 `index.html`에 엄격한 CSP를 자동 삽입합니다.
  `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; font-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'`
- 외부 폰트·CDN·분석 도구·외부 요청이 없습니다. 오디오·이미지 에셋도 번들에 포함된 아이콘 외에는 없습니다.
- 사용자 입력은 검증된 숫자와 허용된 선택 값만 사용하며, 화면 문구는 `textContent`와 고정 템플릿으로만 그립니다.
- 마이크·카메라·위치 권한을 요청하지 않고, 교사·학생·수업 이름을 저장하지 않습니다.

## 브라우저 지원과 한계

- 최신 Chrome/Edge/Safari/Firefox, iOS/Android를 대상으로 합니다.
- Web Speech API가 없거나 한국어 음성이 없으면 상단에 안내를 표시하고 차임·화면으로 대체합니다.
- Fullscreen API 미지원·요청 실패 시 전체 화면 버튼을 숨깁니다.
- Wake Lock 미지원 시 설정에 안내를 표시하고, 실행 시작 때 한 번 토스트로 알립니다.
- 백그라운드 탭에서는 브라우저가 타이머 틱·음성·차임 재생을 늦추거나 막을 수 있습니다. 종료 시각 자체는 `endsAt` 기준이라 흔들리지 않으며, 돌아왔을 때 상태를 즉시 맞춥니다.
- 실제 교실 PC·태블릿·스피커에서의 음성 지연·볼륨·기기 TTS 품질과 스크린리더(VoiceOver/NVDA) 낭독은 자동화로 완전히 검증할 수 없으므로 수동 점검이 필요합니다.
- 설계 문서의 Phase 4 확장(수업 리듬 시퀀스, 프리셋 문구 편집, JSON 가져오기/내보내기, 칠판·시험 모드, 추가 차임 패턴)은 이번 구현에 포함하지 않았습니다.

## 폴더 구조

```text
talking-timer/
├── .github/workflows/deploy.yml # main 푸시 시 테스트·빌드 후 GitHub Pages 배포
├── index.html
├── public/
│   ├── favicon.svg
│   ├── manifest.webmanifest
│   ├── sw.js                    # 앱 셸 캐시, 같은 출처만 처리
│   └── icons/                   # 192·512·maskable·apple-touch PNG
├── scripts/generate-icons.mjs   # 의존성 없이 PNG 아이콘 생성
├── src/
│   ├── main.ts                  # 앱 셸, 라우팅, 전역 배너·토스트 연결
│   ├── app/store.ts             # 상태·이벤트·틱·서비스 조율
│   ├── domain/                  # 프리셋, 한국어 수사, 타이머 상태 기계(순수 함수)
│   ├── audio/                   # Web Audio 합성·차임, Web Speech 래퍼
│   ├── platform/                # Wake Lock, Fullscreen 래퍼
│   ├── storage/local.ts         # localStorage 검증·복구
│   ├── ui/                      # 홈·타이머·설정·대화상자·자막·단축키·업데이트 내역
│   └── styles/main.css          # Swiss 스타일 디자인 시스템, 반응형·테마·모션 설정
├── tests/
│   ├── unit/                    # Vitest: 타이머, 프리셋, 수사, 저장소, 오디오, Wake Lock, 로그 파서
│   └── e2e/                     # Playwright: 시나리오, 설정, 오디오·플랫폼, 반응형, axe
└── docs/
    ├── design/talking-timer.md
    └── UPDATELOG.md
```

## 배포

- 배포 주소: **<https://wbmaker2.github.io/talking-timer/>**
- `.github/workflows/deploy.yml`이 `main` 브랜치에 푸시될 때마다 단위 테스트와 빌드를 거쳐 `dist/`를 GitHub Pages에 자동 배포합니다.
- Pages 설정은 GitHub Actions 빌드(`build_type: workflow`)를 사용하며, `npm run build` 결과물 `dist/`는 `base: "./"`라서 도메인 루트든 프로젝트 경로(`/talking-timer/`)든 같은 빌드로 동작합니다.
- `docs/UPDATELOG.md`는 빌드 시 앱 번들에 포함됩니다. 기록을 고친 뒤 푸시하면 다시 빌드되어 홈의 업데이트 내역 모달에 반영됩니다.
- 서비스 워커는 같은 출처의 요청만 처리하고, 네트워크 우선 + 캐시 대체 전략을 씁니다. 온라인에서는 새 배포를 바로 받고, 오프라인에서는 캐시된 앱 셸로 동작합니다.

## 아이콘

`node scripts/generate-icons.mjs`로 `public/icons/`의 PNG를 다시 만들 수 있습니다. 검정 바탕, 흰 사각 시계 판, 빨간 왕관·중심축을 쓴 `public/favicon.svg`와 같은 모티프입니다.
