# 말하는 교실 타이머 (Talking Classroom Timer) 설계 문서

| 항목 | 내용 |
| --- | --- |
| 문서 버전 | 0.1 (초안) |
| 작성일 | 2026-12-24 |
| 앱 유형 | 정적 웹 앱(PWA), 서버·API 없음, Web Speech·Web Audio·Screen Wake Lock 사용 |
| 대상 사용자 | 초·중·고 교사 및 학생(발표·모둠·시험·쉬는 시간 진행) |
| 한 줄 소개 | "3분 뒤 발표 시작합니다"를 한국어 음성과 큰 화면으로 알려주는 교실용 타이머 |

---

## 1. 개요

### 1.1 목적

- 교사가 매 수업 반복하는 **시간 안내**를 소리와 큰 숫자로 대신한다.
- 발표·모둠 활동·지필 평가·쉬는 시간·정리 시간을 프리셋 하나로 시작하고, 남은 시간을 뒷줄 학생도 읽게 한다.
- 네트워크·계정·설치 없이 프로젝터 PC, 태블릿, 교실 노트북에서 바로 쓴다.
- 와플의 `말하는 알람`, `핑크모도로`(남은 시간이 눈에 보이는 뽀모도로), `수면 PC 통신`(핑크 노이즈) 같은 시간·소리 도구의 수요를 교실 진행에 맞게 구체화한다.
- vibehong.shop의 224개 앱에는 `교실 자리 바꾸기 도우미`에 곁들인 타이머가 있지만, **한국어 음성 안내 + 프리셋 + 집중 소리**를 갖춘 수업 전용 타이머는 없다.

### 1.2 핵심 원칙

1. **한 번 누르면 바로**: 프리셋 버튼 하나 → 1초 안에 카운트다운 시작. 로그인·설정 강요 없음.
2. **소리 없이도 완전 사용**: 음소거·음성 미지원·시끄러운 교실에서도 큰 숫자·진행 링·문장 배너로 상태를 알 수 있다.
3. **시간은 기기 시계 기준**: `endsAt - Date.now()`로 남은 시간을 계산해 탭 전환·백그라운드에서도 흔들리지 않는다.
4. **음성은 기기 안에서만**: Web Speech API의 설치된 한국어 음성을 사용한다. 문장을 서버로 보내지 않는다.
5. **수업을 방해하지 않는 소리**: 기본은 음성 켜짐 + 종료 차임만. 배경 소리는 기본 꺼짐이며 교사가 직접 켠다.
6. **실패해도 수업은 계속**: TTS 음성이 없거나 음성이 늦으면 차임과 화면으로 대체하고, 화면에 안내 문구를 표시한다.

### 1.3 대상 사용자 시나리오

- **초등 4학년 담임 A (모둠 활동)**: `모둠 5분` 프리셋을 누른다. 시작 음성 "모둠 활동을 시작합니다. 5분 있습니다."가 나오고, 1분 전·종료를 차례로 알려준다.
- **중학 국어 교사 B (발표)**: `발표 3분`을 프로젝터 전체 화면으로 띄운다. 뒷줄에서도 보이는 큰 숫자와 1분 전 안내로 발표 시간을 지킨다.
- **고등 담임 C (지필 평가)**: `지필 20분`을 시작하고, 5분 전·1분 전 안내로 답안 정리 시간을 준다. 화면 꺼짐 방지를 위해 Wake Lock을 켠다.
- **학생 D (자습)**: 집중 소리 `빗소리`를 켜고 `25분` 사용자 프리셋을 저장해 쓴다.

### 1.4 용어

- **프리셋**: 이름·시간·시작/종료 문구가 정해진 타이머 묶음.
- **마일스톤**: 시작, 5분 전, 1분 전, 10초 전, 종료처럼 안내가 나가는 시점.
- **집중 소리**: 타이머가 진행되는 동안만 재생되는 합성 배경음(화이트·핑크·브라운·빗소리).
- **Wake Lock**: 타이머 진행 중 화면이 자동으로 꺼지지 않게 잡는 브라우저 잠금.

---

## 2. 목표

| 영역 | 목표 | 확인 방법 |
| --- | --- | --- |
| 시작 | 프리셋을 누르고 1초 안에 남은 시간과 시작 안내가 나온다 | 버튼 클릭 → 큰 숫자·시작 TTS |
| 정확 | 탭을 바꿔도 종료 시각이 흔들리지 않는다 | 백그라운드 전환 후 남은 시간 오차 1초 이내 |
| 인지 | 소리를 끄거나 음성이 없어도 상태를 화면으로 안다 | 음소거·TTS 미지원 테스트에서 배너·차임 확인 |
| 진행 | 교사가 수업 중 1분 추가·일시정지·초기화를 한 번에 한다 | 스페이스·`+1분`·초기화 버튼 동작 |
| 접근성 | 키보드만으로 시작·정지·설정 가능, 스크린리더가 주요 시점 안내 | E2E·수동 점검 |

**비목표(만들지 않음)**

- 계정·수업 기록 저장·학생 평가·출석
- 교사용 원격 제어 서버, 여러 교실 동기화
- 마이크 녹음·음성 명령·녹음 파일 저장
- 알림 권한·백그라운드 푸시(브라우저 탭이 닫히면 타이머 종료)

---

## 3. 기능 요구사항

### 3.1 MVP (Phase 1 — 정적 웹 앱)

- [ ] **홈**: 앱 제목, 큰 프리셋 버튼 5개(발표 3분, 모둠 5분, 지필 20분, 쉬는 시간 10분, 정리 2분), 사용자 지정 분(1~180) 입력, 최근 사용 프리셋 칩 최대 3개, `설정` 버튼
- [ ] **타이머 실행 화면**: 매우 큰 남은 시간(`MM:SS`, 1시간 이상 `H:MM:SS`), 진행 링, 상태 문구(집중/휴식/종료), 현재 프리셋 이름, `일시정지/계속` `초기화` `+1분` `전체 화면` `음소거` 버튼
- [ ] **프리셋 5종**: 아래 표의 이름·기본 시간·음성 문구 사용. 프리셋은 시작 시각 기준으로 마일스톤 안내
- [ ] **사용자 지정 시간**: 1~180분 정수 입력(기본 25분 저장). 마지막 사용자 지정 시간 `최근 사용`에 추가
- [ ] **음성 안내(TTS)**: 시작, 5분 전(총 8분 초과 시), 1분 전(총 90초 초과 시), 10초 전(켜진 경우), 종료. 문장은 프리셋 표 + `numberToKorean()` 변환
- [ ] **차임**: 종료 시 Web Audio 오실레이터 차임(음소거가 아니면). 시작·중간에는 차임 없음
- [ ] **일시정지/계속**: 남은 시간 고정, 음성·배경음·Wake Lock 해제. 계속 시 새 `endsAt` 계산. 일시정지 중에는 마일스톤 안내 없음
- [ ] **+1분**: 실행 중·일시정지 중에만 1분 연장(최대 180분). 연장 후 남은 시간이 60초를 넘고 1분 전 안내를 이미 보냈다면 1분 전 안내를 다시 한 번 보낼 수 있게 마일스톤 초기화
- [ ] **초기화**: 2차 확인 없이 즉시 중지·홈 이동(실수 방지를 위해 버튼은 길게 0.6초 또는 한 번 더 확인 모달). 실행 중 실수 초기화를 막기 위해 "정말 그만둘까요?" 확인
- [ ] **집중 소리**: `무음` `화이트` `핑크` `브라운` `빗소리`(필터 변조 노이즈) 5종. 기본 무음, 볼륨 0~100 저장, 실행 중에만 재생, 일시정지·종료 시 정지. Web Audio로 합성해 오디오 파일 없음
- [ ] **전체 화면**: Fullscreen API 토글, 실패 시 숨김
- [ ] **화면 켜짐 유지**: 실행 중 Screen Wake Lock 요청, 일시정지·종료·탭 숨김 해제, 탭 복귀 시 재요청. 미지원 시 설정에 "이 브라우저는 화면 자동 꺼짐 방지를 지원하지 않아요" 안내
- [ ] **설정 저장**: 음성 켜기/끄기, 음성 속도(0.8~1.2), 5분·1분·10초 안내 각각 켜기/끄기, 차임 켜기/끄기, 집중 소리·볼륨, 테마(밝게/어둡게/고대비), 모션 줄이기, 화면 켜짐 유지
- [ ] **키보드 단축키**: `Space` 시작/일시정지, `R` 초기화(확인), `+` 1분 추가, `N` 다음 프리셋, `F` 전체 화면, `M` 음소거. 입력칸에 포커스가 있을 때는 단축키 비활성
- [ ] **상태 복구**: 새로고침 시 실행 중이던 타이머의 `endsAt`을 복원. 이미 끝났으면 종료 화면(1시간 이내만) 표시
- [ ] **오프라인/PWA**: 첫 방문 후 네트워크 없이 전체 동작

### 3.2 확장 (Phase 4 — 선택)

- [ ] **수업 리듬 시퀀스**: "모둠 5분 → 발표 3분 → 정리 2분"처럼 프리셋을 이어서 자동 시작(각 단계 종료 음성 뒤 3초 뒤 다음 단계)
- [ ] **문구 사용자 지정**: 프리셋별 시작·종료 문구를 교사가 로컬에서 수정(각 60자, 변수 `{분}` 지원)
- [ ] **프리셋 가져오기/내보내기**: JSON 파일로 교사 간 공유(서버 없음)
- [ ] **화면 테마 추가**: 칠판(짙은 초록)·시험 모드(집중 숫자만 크게)
- [ ] **TTS 없는 기기용 차임 패턴**: 종료를 세 번 울리는 패턴 등

### 3.3 비기능 요구사항

| 항목 | 목표 |
| --- | --- |
| 첫 화면 로드 | 3G 기준 1.5초 이내, 초기 전송량(gzip) 80KB 이하(오디오 에셋 0개) |
| 시작 지연 | 프리셋 클릭 → 화면·소리 시작 300ms 이내(음성 합성 시작은 기기 TTS에 의존) |
| 시간 정확도 | 종료 시각 오차 ±1초 이내(기기 시계 기준, 백그라운드 포함) |
| 오프라인 | 100% 동작(PWA 캐시). 런타임 외부 요청 0건 |
| 브라우저 | 최신 Chrome/Edge/Safari/Firefox, iOS/Android. Web Speech 미지원 시 차임·화면 대체 |
| 접근성 | WCAG 2.1 AA 목표, §8 참고 |
| 개인정보 | 계정·이름·수업 정보 수집 없음. 입력한 분·설정만 기기에 저장 |

---

## 4. 서비스 설계

### 4.1 핵심 흐름

```
[홈: 프리셋/사용자 지정] → [실행: 카운트다운·음성·집중 소리]
          ▲                                │
          │                    ┌───────────┼────────────┐
          │                    ▼           ▼            ▼
          │               [일시정지]    [+1분]      [종료: 차임·종료 음성]
          │                    │                        │
          └──── [초기화 확인] ◀─┴──────── [다시 하기 / 홈] ◀┘
```

### 4.2 프리셋과 안내 문구

| 프리셋 | 기본 시간 | 시작 안내 | 1분 전 안내 | 종료 안내 |
| --- | --- | --- | --- | --- |
| 발표 3분 | 3분 | 3분 발표를 시작합니다. | 1분 남았습니다. | 시간이 끝났습니다. 발표를 마쳐 주세요. |
| 모둠 5분 | 5분 | 모둠 활동을 시작합니다. 5분 있습니다. | 1분 남았습니다. 정리할 준비를 해 주세요. | 모둠 활동 시간이 끝났습니다. |
| 지필 20분 | 20분 | 평가를 시작합니다. 20분 있습니다. | 1분 남았습니다. 답안을 확인해 주세요. | 평가 시간이 끝났습니다. 필기도구를 내려놓아 주세요. |
| 쉬는 시간 10분 | 10분 | 쉬는 시간입니다. 10분 뒤에 시작합니다. | 1분 남았습니다. 자리로 돌아올 준비를 해 주세요. | 쉬는 시간이 끝났습니다. 자리로 돌아와 주세요. |
| 정리 2분 | 2분 | 정리 시간을 시작합니다. 2분 있습니다. | 1분 남았습니다. | 정리 시간이 끝났습니다. |
| 사용자 지정 | N분(1~180) | N분 타이머를 시작합니다. | 1분 남았습니다. | 시간이 끝났습니다. |

- 5분 전 안내는 총 시간이 8분을 초과할 때만 나간다(지필 20분, 쉬는 시간 10분, 9분 이상 사용자 지정). 문구: `5분 남았습니다.`
- 10초 전 안내는 설정에서 켠 경우에만 나가며 총 시간이 20초를 초과할 때만 나간다(모든 프리셋 1분 이상이므로 항상 조건 충족). 문구: `10초 남았습니다.`
- 각 안내는 설정에서 개별 끄기가 가능하다. 시작·종료 안내는 끌 수 없고, 전체 음성 끄기(`음성 켜기/끄기`)로만 끈다.
- 사용자 지정 시작 문구의 N은 `numberToKorean(N)`으로 변환한 한국어 수사(예: 25 → "이십오")를 넣는다.

### 4.3 마일스톤 발화 규칙

```
총 시간 plannedMs = plannedMin × 60,000
남은 시간 remainingMs = max(0, endsAt - Date.now())
경과 시간 elapsedMs = plannedMs - remainingMs

발화 시점(남은 시간 기준):
- start   : 시작 즉시 (1회)
- min5    : remainingMs <= 300,000 && 설정 켬 && plannedMs > 8 * 60,000
- min1    : remainingMs <= 60,000  && 설정 켬 && plannedMs > 90,000
- sec10   : remainingMs <= 10,000  && 설정 켬 && plannedMs > 20,000
- finish  : remainingMs === 0 (1회)
```

- 각 마일스톤은 `fired: Set<Milestone>`에 기록해 같은 세션에서 한 번만 발화한다.
- 타이머 틱은 250ms 간격이지만, 탭이 잠들었다 깨어나 여러 마일스톤을 지나쳤을 때는 **가장 최근의 미발화 마일스톤 1개만** 발화하고 지나간 것들은 `fired`에 넣는다(예: 3분 자리를 비웠다 돌아오면 "1분 남았습니다"를 건너뛰고 종료 상태만).
- `finish` 시각이 지났는데 탭이 백그라운드였다면, 화면에 돌아왔을 때 종료 상태를 즉시 표시하고 30초 이내라면 종료 음성을 1회 시도한다. 30초를 넘겼으면 화면 표시만 한다.

### 4.4 타이머 상태 기계

```
idle ──시작──▶ running ──일시정지──▶ paused
  ▲               │  ▲                │
  │               │  └────계속────────┘
  │               ▼
  │            finished ──다시 하기──▶ running (새 세션)
  │               │
  └──초기화 확인───┴──▶ idle
```

- `idle`: 홈 화면. `startedAt`, `endsAt` 없음.
- `running`: `endsAt` 기준. 일시정지 시 `remainingMs = endsAt - now`, `endsAt = null`.
- `paused`: 계속 시 `endsAt = now + remainingMs`.
- `finished`: 종료 시각 `finishedAt` 기록. 같은 프리셋 `다시 하기` 또는 홈.
- **+1분**: `plannedMs += 60_000`, `endsAt += 60_000`(일시정지 중이면 `remainingMs += 60_000`), 총 시간 180분 초과 불가. 새 남은 시간이 60초를 넘으면 `fired.delete("min1")`, 300초를 넘으면 `fired.delete("min5")`로 재안내를 허용한다.
- **탭 닫기**: 진행 중 상태는 `localStorage`에 `ActiveTimer`로 남는다. 다시 열면 `endsAt` 기준으로 복구하며, `finishedAt`이 1시간을 넘었으면 홈으로 보낸다.
- **초기화**: 실행 중이면 "타이머를 그만둘까요?" 모달에서 확인 후 `idle`로. 종료 후에는 즉시 홈.

### 4.5 음성 안내 규칙 (TTS)

- `speechSynthesis` 지원 여부와 한국어 음성 목록을 확인한다. 음성 목록은 비동기(`voiceschanged`)로도 갱신된다.
- 선택 우선순위: `lang`이 `ko`로 시작하고 `localService === true`인 음성 → `ko` 음성 아무거나 → 없으면 TTS 비활성.
- 발화 전 `speechSynthesis.cancel()`로 이전 문장을 지우고 한 문장만 말한다. 겹침·밀림 방지.
- 발화 옵션: `lang="ko-KR"`, `rate=설정값(기본 1.0)`, `pitch=1.0`, `volume=1`.
- iOS·일부 브라우저는 **사용자 제스처 이후에만** 음성이 허용되므로, 프리셋 버튼 클릭(제스처) 안에서 시작 안내를 즉시 호출한다.
- 한국어 음성이 없으면 상단에 "이 기기에는 한국어 음성이 없어 차임과 화면으로 알려드려요."를 표시하고 TTS를 호출하지 않는다.
- 음소거 상태에서는 TTS·차임·집중 소리를 모두 멈추고 `speechSynthesis.cancel()`을 호출한다. 음소거 중에도 화면 배너로 문구를 보여준다.
- TTS는 기기 시스템 음성을 쓰며 앱은 문장을 네트워크로 보내지 않는다. 다만 일부 OS의 온라인 음성은 기기 설정에 따라 네트워크를 쓸 수 있으므로, 완전 오프라인이 필요하면 "기기에 저장된 음성"을 안내한다.

### 4.6 집중 소리 규칙

- Web Audio API로 **노이즈를 합성**한다(오디오 파일 없음).
  - 화이트: 백색 소음(모든 주파수 균일)
  - 핑크: 1/f 소음(부드러운 느낌)
  - 브라운: 저주파 중심 소음(낮고 웅장함)
  - 빗소리: 핑크 노이즈 + 밴드패스 필터 + 느린 LFO로 빗소리 느낌
- 실행 중에만 재생한다. 일시정지·종료·초기화·탭 숨김에서 정지(또는 suspend)하고, 다시 실행하면 재개한다.
- 볼륨은 `GainNode`로 0~100% 조절, 기본 40%. 시작·종료에 페이드 인/아웃 0.3초(모션 줄이기와 무관).
- 오디오는 첫 사용자 제스처 이후에만 시작한다(AudioContext resume).
- 차임은 종료 시 오실레이터(880Hz→1320Hz 0.18초 × 2)로 재생하며 음소거·설정 꺼짐이면 재생하지 않는다.

### 4.7 화면 꺼짐 방지·백그라운드

- 실행 중 `navigator.wakeLock.request("screen")`을 요청하고 `WakeLockSentinel`을 보관한다.
- 일시정지·종료·초기화 시 `release()`. `visibilitychange`에서 화면이 보이면 running일 때 다시 요청한다.
- 미지원이거나 요청 실패 시 토스트 "화면이 자동으로 꺼질 수 있어요. 기기 설정에서 화면 꺼짐 시간을 늘려 주세요."를 한 번 표시한다.
- 브라우저가 백그라운드에서 타이머 틱을 늦춰도 `endsAt` 기준 계산으로 종료 시각은 보정된다. 다만 **백그라운드 TTS·차임은 브라우저가 막을 수 있음**을 설정 도움말에 적는다.

---

## 5. 화면 설계

### 5.1 홈

```
┌──────────────────────────────────────────────┐
│  말하는 교실 타이머                  [설정]   │
│                                              │
│  ┌──────────────┐  ┌──────────────┐          │
│  │  발표 3분     │  │  모둠 5분     │          │
│  └──────────────┘  └──────────────┘          │
│  ┌──────────────┐  ┌──────────────┐          │
│  │  지필 20분    │  │  쉬는 시간 10분│          │
│  └──────────────┘  └──────────────┘          │
│  ┌──────────────┐  ┌──────────────┐          │
│  │  정리 2분     │  │ 사용자 지정    │          │
│  └──────────────┘  │ [ 25 ]분 시작 │          │
│                    └──────────────┘          │
│  최근: [25분] [모둠 5분] [발표 3분]            │
│  🔊 음성 켜짐   ♪ 집중 소리: 무음              │
└──────────────────────────────────────────────┘
```

### 5.2 실행 화면

```
┌──────────────────────────────────────────────┐
│  모둠 5분                         [설정] [⛶] │
│                                              │
│               ╭─────────╮                    │
│              │   03:42   │                   │
│               ╰─────────╯                    │
│                모둠 활동 중                    │
│         ▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░               │
│                                              │
│  [ 일시정지 ]  [ +1분 ]  [ 그만두기 ]  [🔇]    │
│                                              │
│  🔊 "1분 남았습니다. 정리할 준비를 해 주세요."  │
│  (하단 배너 · 5초간 표시 · aria-live)          │
└──────────────────────────────────────────────┘
```

- 숫자는 화면 높이의 35~45% 크기(`clamp(96px, 28vmin, 320px)`), 고정폭 숫자(tabular-nums)로 흔들림 없음.
- 진행 링은 SVG 원형 또는 상단 가로 막대(설정에서 선택하지 않고 가로 막대로 단순화). 막대는 남은 비율.
- 일시정지 시 숫자 위에 `일시정지됨` 배지, 배경을 살짝 어둡게. 계속 버튼은 "계속하기".
- 종료 시 `시간이 끝났어요!` 배너, 화면 테두리 깜빡임은 넣지 않는다(광과민 주의). `다시 하기` `홈으로`.
- 자막 배너: 모든 TTS 문구를 같은 내용으로 화면 하단에 5초 표시(청각장애·음소거 대응).

### 5.3 설정

```
┌──────────────────────────────────────────────┐
│ ← 설정                                         │
│ 음성 안내           [켜짐 ▾]                   │
│ 음성 속도           [1.0x ▾]                   │
│ 5분 전 안내         [켜짐]                     │
│ 1분 전 안내         [켜짐]                     │
│ 10초 전 안내        [꺼짐]                     │
│ 종료 차임           [켜짐]                     │
│ 집중 소리           [무음 ▾]                   │
│ 집중 소리 볼륨      [━━━━●━━━] 40%             │
│ 화면 테마           [밝게 ▾]                   │
│ 모션 줄이기         [꺼짐]                     │
│ 화면 자동 꺼짐 방지 [켜짐] (지원됨)             │
│ [설정 초기화]                                  │
└──────────────────────────────────────────────┘
```

---

## 6. 데이터 모델

### 6.1 프리셋 (`src/data/presets.ts` 또는 JSON)

```ts
type Milestone = "start" | "min5" | "min1" | "sec10" | "finish";

type TimerPreset = {
  id: "presentation3" | "group5" | "exam20" | "break10" | "cleanup2" | "custom";
  label: string;            // "발표 3분"
  minutes: number;          // 1~180 (custom은 사용자 입력)
  kind: "focus" | "break";
  announcements: {
    start: string;          // "{분}" 치환 가능
    min5?: string;
    min1?: string;
    sec10?: string;
    finish: string;
  };
};

type CustomPreset = { minutes: number; kind: "focus" | "break" };
```

### 6.2 런타임 상태

```ts
type TimerStatus = "idle" | "running" | "paused" | "finished";

type ActiveTimer = {
  presetId: TimerPreset["id"];
  label: string;
  kind: "focus" | "break";
  status: Exclude<TimerStatus, "idle">;
  plannedMs: number;       // 전체 시간
  startedAt: number;       // 최초 시작 시각
  endsAt: number | null;   // running일 때만
  remainingMs: number | null; // paused일 때만
  finishedAt: number | null;
  fired: Milestone[];      // 이미 발화한 마일스톤
};
```

### 6.3 저장 (`localStorage`, 네임스페이스 `talking-timer:v1`)

```ts
type Settings = {
  voiceEnabled: boolean;
  voiceRate: 0.8 | 0.9 | 1.0 | 1.1 | 1.2;
  announce5: boolean;
  announce1: boolean;
  announce10: boolean;
  chimeEnabled: boolean;
  focusSound: "none" | "white" | "pink" | "brown" | "rain";
  focusVolume: number;      // 0~100
  theme: "light" | "dark" | "contrast";
  reducedMotion: boolean;
  wakeLock: boolean;
  customMinutes: number;    // 1~180, 기본 25
};

type RecentPreset = { presetId: string; minutes: number; usedAt: number };
```

| 키 | 값 | 최대 |
| --- | --- | --- |
| `:settings` | `Settings` | 1개 |
| `:active` | `ActiveTimer` | 1개(완료 1시간 후 삭제) |
| `:recent` | `RecentPreset[]` | 5개(중복은 최근 시각으로 갱신) |

- 모든 값은 JSON 직렬화, 읽을 때 스키마 검증(허용 범위 밖 숫자·알 수 없는 enum은 기본값으로 대체).

### 6.4 시간 계산 유틸

```ts
export function remainingMs(timer: ActiveTimer, now: number): number {
  if (timer.status === "paused") return Math.max(0, timer.remainingMs ?? 0);
  if (timer.status === "running" && timer.endsAt != null) return Math.max(0, timer.endsAt - now);
  return 0;
}

export function formatRemaining(ms: number): string {
  const totalSec = Math.ceil(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function numberToKorean(n: number): string; // 1~180, "이십오" 등
```

`numberToKorean` 규칙: 1~10(일~십), 11~19(십일~십구), 20~99(이십·삼십… + 일~구), 100~180(백·백일~백팔십). 앞의 "일"은 생략(예: 10=십, 11=십일, 100=백). 단위는 `분`.

### 6.5 타이머 도메인 함수

```ts
export function startTimer(preset: TimerPreset | CustomPreset, now: number): ActiveTimer;
export function pauseTimer(t: ActiveTimer, now: number): ActiveTimer;
export function resumeTimer(t: ActiveTimer, now: number): ActiveTimer;
export function addOneMinute(t: ActiveTimer, now: number): ActiveTimer;
export function resetTimer(): null;
export function dueAnnouncements(t: ActiveTimer, settings: Settings, now: number): {
  next: ActiveTimer;
  speak: string[];
  chime: boolean;
};
```

- `dueAnnouncements`는 순수 함수로, 현재 상태·설정·시각을 받아 "이번 틱에 말할 문장"과 갱신된 `fired`를 돌려준다. DOM·Web Speech는 호출하지 않는다(단위 테스트 용이).
- 종료 판정: running이고 `now >= endsAt`이며 `finish` 미발화 → `status="finished"`, `finishedAt=endsAt`, `endsAt=null`, `speak=[finish 문구]`, `chime=true`.
- 시작 안내는 `startTimer` 직후 첫 `dueAnnouncements` 호출에서 `start`를 발화한다.

---

## 7. 기술 아키텍처

### 7.1 스택

- **Vite + TypeScript**, Vanilla TS + CSS(외부 UI 프레임워크 없음)
- **Web Speech API**(`speechSynthesis`, `SpeechSynthesisUtterance`): 음성 안내
- **Web Audio API**: 차임·노이즈 합성(오디오 파일 없음)
- **Screen Wake Lock API**, **Fullscreen API**: 선택적 기능, 미지원 시 기능 감지 후 숨김/안내
- **Vitest** 단위 테스트, **Playwright** E2E(가짜 시계, `speechSynthesis` 스텁)
- **PWA**: 앱 셸 오프라인 캐시, 외부 폰트·CDN·분석 도구 없음

### 7.2 파일 구조

```
talking-timer/
├── index.html
├── package.json
├── vite.config.ts
├── public/
│   ├── icons/
│   └── manifest.webmanifest
├── src/
│   ├── main.ts
│   ├── app/
│   │   ├── store.ts            # 상태·구독·틱 스케줄러
│   │   └── router.ts           # #/home, #/timer, #/settings (또는 단일 화면 전환)
│   ├── domain/
│   │   ├── timer.ts            # 상태 기계, 마일스톤, formatRemaining
│   │   ├── korean-number.ts    # numberToKorean(1~180)
│   │   ├── presets.ts          # 프리셋 5종 + custom
│   │   └── types.ts
│   ├── audio/
│   │   ├── engine.ts           # AudioContext, 차임, 노이즈 생성·페이드
│   │   └── speech.ts           # 음성 선택, speak/cancel, 미지원 감지
│   ├── platform/
│   │   ├── wake-lock.ts
│   │   └── fullscreen.ts
│   ├── ui/
│   │   ├── home.ts
│   │   ├── timer-view.ts
│   │   ├── settings.ts
│   │   ├── banner.ts           # 자막 배너(aria-live)
│   │   └── confirm-dialog.ts
│   ├── storage/local.ts
│   └── styles/main.css
├── tests/
│   ├── unit/timer.test.ts
│   ├── unit/korean-number.test.ts
│   ├── unit/presets.test.ts
│   └── e2e/talking-timer.spec.ts
└── docs/
    ├── design/talking-timer.md
    └── UPDATELOG.md
```

### 7.3 마일스톤 계산 예시

```ts
// domain/timer.ts (개념 코드)
const MIN5_MS = 5 * 60_000;
const MIN1_MS = 60_000;
const SEC10_MS = 10_000;

function dueMilestones(t: ActiveTimer, s: Settings, now: number): Milestone[] {
  if (t.status !== "running" || t.endsAt == null) return [];
  const rem = Math.max(0, t.endsAt - now);
  const out: Milestone[] = [];
  const add = (m: Milestone) => { if (!t.fired.includes(m)) out.push(m); };
  if (rem <= MIN5_MS && s.announce5 && t.plannedMs > 8 * 60_000) add("min5");
  if (rem <= MIN1_MS && s.announce1 && t.plannedMs > 90_000) add("min1");
  if (rem <= SEC10_MS && s.announce10 && t.plannedMs > 20_000) add("sec10");
  if (rem === 0) add("finish");
  // 한 틱에 여러 개가 걸리면 가장 늦은(가장 뒤) 하나만 남기고 나머지는 fired 처리
  return out;
}
```

- 틱은 `setInterval(250)` + `visibilitychange` + `focus`에서 즉시 호출.
- 화면 렌더는 250ms마다 남은 초가 바뀔 때만 갱신해 불필요한 레이아웃을 줄인다.

### 7.4 오디오 그래프

```
AudioContext
 ├─ chimeGain ── destination           (종료 차임: OscillatorNode 2회)
 └─ noiseSource (AudioBufferSourceNode, 2초 루프 버퍼)
      └─ filter (BiquadFilter, 빗소리만)
           └─ gain (focusVolume, 페이드)
                └─ destination
```

- 노이즈 버퍼는 2초 분량을 `AudioContext.sampleRate`로 한 번 생성해 루프한다(메모리 절약).
- 화이트·핑크·브라운은 각각 다른 노이즈 생성 함수(간단한 필터/누적 알고리즘)로 버퍼를 채운다.
- `AudioContext`는 첫 사용자 제스처에서 `resume()`하고, 탭 숨김 시 `suspend()`·복귀 시 running이면 `resume()`.

### 7.5 보안·개인정보

- 외부 요청 0건, CSP `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'`.
- 입력값(사용자 지정 분, 음성 속도 등)은 숫자·허용 enum만 사용하고 `textContent`로 렌더. TTS 문구는 고정 템플릿+검증된 숫자만 조합한다.
- 마이크·카메라·위치 권한을 요청하지 않는다. 수업 이름·학생 이름·교사 이름을 저장하지 않는다.
- TTS 문장은 앱이 네트워크로 보내지 않지만, OS 음성 엔진에 따라 온라인 음성을 쓸 수 있음을 설정 도움말에 안내한다.

### 7.6 배포

- 정적 빌드(`npm run build`)를 GitHub Pages 등 정적 호스팅에 배포.
- PWA 서비스 워커는 앱 셸·아이콘만 캐시하고 외부 요청은 가로채지 않는다.
- 배포 URL을 문서/앱 정보에 표기. (배포는 별도 작업)

---

## 8. 접근성

- [ ] 프리셋·주요 제어 버튼은 최소 56×56px, 포커스 링 명확, 키보드 `Tab`/`Shift+Tab` 순서가 시각 순서와 일치.
- [ ] 남은 시간은 화면에 크게 표시하되 `role="timer"`에 `aria-live="off"`(매초 읽지 않음). 주요 마일스톤과 종료는 별도 `aria-live="polite"` 배너로 알린다.
- [ ] 시작·5분 전·1분 전·10초 전·종료 음성 문구는 화면 자막 배너로도 표시한다(청각장애·음소거 대응).
- [ ] 상태를 색만으로 구분하지 않는다: 아이콘 + "집중 중/일시정지됨/종료" 텍스트 병행.
- [ ] 고대비 테마에서 숫자·버튼·배너 대비 7:1 이상, 기본 테마 4.5:1 이상.
- [ ] `prefers-reduced-motion` 또는 설정에서 링 애니메이션·숫자 전환 효과·페이드를 최소화(깜빡임 없음). 종료 배너는 정적 표시.
- [ ] 200% 브라우저 확대·320px 폭에서도 시작 버튼과 남은 시간이 겹치지 않는다.
- [ ] 설정 컨트롤은 모두 레이블과 연결되고, 슬라이더는 현재 값(%)을 텍스트로 표시.
- [ ] 모션·소리 없이도 모든 기능을 사용할 수 있고, 음소거 버튼은 실행 화면에서 항상 보인다.
- [ ] `확인` 모달은 포커스 트랩, `Esc` 닫기, 열기 전 버튼으로 포커스 복귀.

---

## 9. 테스트 계획

### 9.1 단위 테스트 (`vitest`)

| 대상 | 케이스 |
| --- | --- |
| `formatRemaining` | 0→`00:00`, 59.2초→`01:00`(올림), 3599초→`59:59`, 3600초→`1:00:00`, 음수→`00:00` |
| `numberToKorean` | 1→일, 10→십, 11→십일, 20→이십, 25→이십오, 99→구십구, 100→백, 101→백일, 120→백이십, 180→백팔십 |
| `startTimer` | `plannedMs=분×60000`, `endsAt=now+plannedMs`, `fired=[]`, 시작 안내 준비 |
| `pauseTimer`/`resumeTimer` | 일시정지 시 남은 시간 고정, 계속 시 새 `endsAt` 계산, 두 번 호출 멱등 |
| `dueAnnouncements` | 3분: 시작→1분 전→종료(5분 전 없음), 20분: 5분 전·1분 전·종료, 10초 안내 설정 켜짐/꺼짐 |
| 마일스톤 중복 | 같은 마일스톤은 한 번만 발화, 백그라운드로 3개 지나치면 최신 1개만, 종료 후 추가 발화 없음 |
| `addOneMinute` | 실행 중 `endsAt` +60초, 일시정지 중 `remainingMs` +60초, 180분 상한, 1분 전 재안내 조건 |
| 복구 | `endsAt`이 미래면 남은 시간 계산, 과거면 finished, 1시간 초과 finished는 홈으로 |
| 설정 검증 | 알 수 없는 enum·범위 밖 숫자·손상 JSON은 기본값으로 대체 |
| 음소거 | 음소거 시 speak/chime 호출 안 함, 화면 배너 문구는 남음 |
| 프리셋 문구 | 5개 프리셋 문구 비어 있지 않음, `{분}` 치환 결과 확인 |

### 9.2 E2E (`playwright`)

- [ ] 홈 → `발표 3분` 클릭 → 실행 화면, 남은 시간 `03:00` 표시, `speechSynthesis.speak` 기록에 시작 문구
- [ ] 가짜 시계 진행: 2분 00초 시점(남은 1분)에 "1분 남았습니다.", 0초에 종료 문구·차임 1회·종료 화면
- [ ] 일시정지 후 30초 기다려도 남은 시간이 줄지 않고 음성·차임이 없음. 계속 후 정상 종료
- [ ] `+1분` → 남은 시간 60초 증가. 1분 전 안내가 다시 발화 가능
- [ ] `지필 20분`에서 5분 전·1분 전·종료 3회 안내 확인
- [ ] 음소거 → 시작·종료 음성 기록 없음, 화면 자막 배너·종료 상태는 표시
- [ ] `speechSynthesis` 제거/`getVoices()=[]` 환경 → 한국어 음성 없음 배너, 차임·화면 동작
- [ ] 새로고침 후 진행 중 타이머 복구, 백그라운드 전환 후 남은 시간 정확
- [ ] 키보드 `Space` 시작/정지, `R` 확인 모달, `+` 1분 추가, `M` 음소거
- [ ] 오프라인 새로고침 후 전체 동작, 외부 네트워크 요청 0건
- [ ] `prefers-reduced-motion`에서 링·숫자 애니메이션 클래스 미적용

### 9.3 수동 점검

- [ ] 실제 교실 PC(Chrome/Edge)·태블릿(iPad Safari/Android Chrome)에서 음성 지연·볼륨·TTS 문장 자연스러움 확인
- [ ] Wake Lock: 실행 중 화면 꺼짐 방지, 일시정지·종료 시 해제, 미지원 브라우저 안내
- [ ] 프로젝터 전체 화면에서 5m 거리 가독성, 고대비 테마, 다크 테마
- [ ] 집중 소리 4종이 실제로 구분되는지, 볼륨 0~100, 페이드·일시정지 동작
- [ ] 스크린리더(VoiceOver/NVDA)로 시작·일시정지·마일스톤 배너·종료 읽기

---

## 10. 마일스톤

| Phase | 내용 | 완료 기준 |
| --- | --- | --- |
| 1 (1일) | 프리셋·홈, 타이머 상태 기계, 큰 숫자·진행 막대, 시작/종료 음성·차임, 일시정지·+1분·초기화 | 3분·20분 시나리오 단위 테스트, 실행 화면 동작 |
| 2 (0.5~1일) | 설정, 마일스톤 토글, 집중 소리 합성·볼륨, Wake Lock, 전체 화면, 상태 복구, PWA | E2E·오프라인 통과, 소리 4종 구분 |
| 3 (0.5일) | 접근성·문구·고대비·모션 점검, 실제 기기 음성 QA, 성능, GitHub Pages 배포 | Lighthouse 접근성 90+, 교실 프로젝터·태블릿 확인 |
| 4 (선택, 1일) | 수업 리듬 시퀀스, 사용자 문구, 프리셋 가져오기/내보내기 | 시퀀스 자동 진행, JSON 왕복 |

### 예상 공수

- Phase 1~3: 약 2~2.5일
- Phase 4 확장(선택): 약 1일

---

## 11. 향후 확장

- **수업 리듬 시퀀스**: "모둠 5분 → 발표 3분 → 정리 2분"처럼 프리셋을 자동으로 이어 실행
- **프리셋 문구 편집**: 학급 상황에 맞는 시작·종료 문구(로컬 저장, 변수 `{분}`)
- **프리셋 JSON 가져오기/내보내기**: 교사 간 공유, 서버 없음
- **"조용한 타이머" 모드**: 음성·차임 없이 화면 숫자와 배너만. 시험 중 방해 최소화
- **TTS 음성 선택**: 기기에 한국어 음성이 여러 개일 때 교사가 직접 고르기
- **큰 화면 QR 링크**: 타이머 상태를 다른 기기에서 볼 수 있는 방법은 서버가 필요하므로 범위 외. 대신 같은 기기 전체 화면·화면 복제 사용 안내
- **집중 소리 추가**: 카페·도서관 등 합성 노이즈 변형(오디오 에셋 없이)
- 만들지 않을 것: 녹음·음성 명령, 계정, 수업 로그, 원격 제어 서버

---

## 12. 참고

- 와플 생활 도구 `말하는 알람`, 수험 모음 `핑크모도로`, 건강 카테고리 `수면 PC 통신`(핑크 노이즈) — 2026-12-23/24 확인
- vibehong.shop 224개 앱 점검: `교실 자리 바꾸기 도우미`에 타이머가 곁들여 있을 뿐, TTS·프리셋·집중 소리를 갖춘 수업 타이머 없음
- 관련 설계 문서: `docs/vibe-coding-app-ideas-2026-12-23.md` 5번 아이디어

## 13. v3 반영 메모

v3(3.0.0)에서 아래 내용이 추가·변경되었다. 자세한 계획과 구현 메모는 [`docs/plans/talking-timer-v3.md`](../plans/talking-timer-v3.md)를 따른다.

- **비목표 유지**: 계정·서버·원격 제어·분석 도구·마이크 녹음은 여전히 넣지 않는다. 공유는 JSON 파일과 주소에만 내용을 담는 `?share=` 링크로 해결한다.
- **타이머**: `−1분`(총 시간 유지)·`+5분`·종료 후 `1분 더`/`5분 더`(단일 타이머) 추가. `ActiveTimer.fired`는 기본 마일스톤 외에 `extra:<id>`를 허용한다.
- **문구·마일스톤**: `AnnouncementField`가 `start·min5·min1·sec10·finish`로 확장되고 `custom` 오버라이드를 포함한다. `ExtraMilestone { id, secondsBeforeEnd(5~3600), text }`를 최대 8개 저장하며 `plannedMs > secondsBeforeEnd*1000 + 30초`일 때만 발화한다.
- **나만의 프리셋**: `UserPreset { id("user-…"), label(1~20), minutes(1~180), kind }` 최대 12개. `ActiveTimer.presetId = "custom"`, `label = 프리셋 이름`, `userPresetId`로 참조하며 문구는 custom 오버라이드를 공유한다.
- **수업 리듬**: `SequenceStep.repeat`(1~12, 1은 생략), `SequenceRun.repeatIndex`(0은 생략), `SequenceRun.completedSteps`(StepRecord[]) 추가. `sequenceRemainingMs()`로 전체 남은 시간을 계산하고, 다음 단계 대기는 설정 `sequenceTransitionSeconds(0|3|5|10)`을 따른다. 0이면 수동 모드로 자동 이어하기·재무장을 하지 않는다.
- **설정 추가**: `speechVolume(100)`, `chimeVolume(70)`, `followSystemTheme(false)`, `displaySize("normal"|"large")`, `sequenceTransitionSeconds(3)`, `notifyOnFinish(false)`.
- **오디오**: 차임은 음성 `onEnd`(또는 폴백) 뒤 재생, 음성 중 집중 소리 30% 더킹, `SpeechService`가 `onstart/onend/onerror`·폴백 타이머·1회 재시도 처리.
- **멀티탭**: `ActiveTimer.owner`(탭 id)로 소유 탭만 소리·진행을 담당하고 나머지는 조용히 따라간다. `storage` 이벤트로 모든 저장 키를 동기화한다.
- **저장 키**: 네임스페이스는 `talking-timer:v2` 유지, `presets`·`milestones` 키 추가. 내보내기 형식은 v3(설정 포함 전체 백업)이며 v2 가져오기를 호환한다.
- **운영**: `scripts/check-bundle-size.mjs`(gzip 80KB 예산), `scripts/lighthouse-audit.mjs`(성능 90·접근성 100·권장사항 90), 배포 워크플로의 3브라우저 E2E 게이트.
