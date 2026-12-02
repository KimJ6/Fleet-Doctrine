# Fleet Doctrine — 1차 구조 정비 및 최적화 선행 작업 상세 명세

- 작성일: 2026-12-02 (KST)
- 기준 저장소: [KimJ6/Fleet-Doctrine @ 8d278423e13edd4cfeb70b0ef9aefaf52f369019](https://github.com/KimJ6/Fleet-Doctrine/commit/8d278423e13edd4cfeb70b0ef9aefaf52f369019)
- 상태: 구현 지시용 설계. 실제 구현 및 실행 검증 전.
- 동반 자료: `Fleet-Doctrine-Optimization-Design(2).md`, `Fleet-Doctrine-Codex-Optimization-Prompt(2).md` (기준 e82e5f44; 아직 착수 전), `Fleet-Doctrine-Phase1-Codex-Prompt.md`.
- 적용 순위: 사용자의 최신 결정 및 최신 로컬 코드의 승인된 규칙 > 본 1차 작업 명세 > 이전 최적화 설계의 선행 구조 예시. 이후 최적화에서 허용한 근사화는 1차에 적용하지 않는다.

## 1. 목적 및 범위

1차 작업은 현재 게임의 유지보수성과 2차 최적화의 구현 용이성을 높이는 선행 작업이다. 완성된 아키텍처 설계, 기능 개발, 성능 목표 달성 또는 검증 체계 구축이 목적이 아니다. 구현을 먼저 완료하고 검증은 관련 대표 동작에 한정한다.

| 영역 | 1차 필수 범위 | 보류/제외 |
|---|---|---|
| 개발 기반 | 표준 ESM, 고정 의존성, 로컬 개발 서버, 기존 테스트 import 정리 | 완성 배포 및 Pages workflow |
| 정리 | 실제 참조 확인, 레거시 격리, 포매팅, 최소 린트 | 에셋 무조건 삭제, 문서 정리 |
| 모듈화 | 주요 역할 중심, 기존 파일의 책임 조정, 내부 함수/클래스 | 함수별 스크립트 분할, 범용 프레임워크 |
| 리팩토링 | 상태 판단, 배치 기하, 상태 변경/캐시, 기존 roster 조회 | 새 게임 정책, 전역 상태 관리자 |
| 최적화 | 의미가 동일한 조회 재사용 및 명백한 중복 제거 | 근사 리깅, 조준, 인스턴싱, 대규모 데이터 변환 |
| AI | 현행 `enemy-ai.js` 내부 모듈화만 | 알고리즘/예측 규칙/성능/Worker 개선, 발전형 AI 구현 |
| 리깅 | 기존 런타임 및 검증 도구 기능 보존 | 원본 FBX, 검수 정책, 리깅 도구 내부 변경 |
| 문서 | 이 명세를 작업 지시로 참조 | 기존 README/설계 문서 정리·작성·이동. 경로 변경에 따른 문서 수정 필요 사항은 보고만 함 |

### 1.1 원칙

- 기능을 변경하지 않는 구조 개선을 기본으로 한다. 잘못된 동작을 우연히 발견하더라도 별도 결함으로 기록하고, 명백한 이행 차단 오류가 아닌 기능 수정은 보류한다. 모듈 중복 로딩 해소가 승인된 최신 설정을 일관되게 적용하도록 바꾸는 경우, 그 영향은 명시한다.
- 소스 파일의 길이는 분리의 근거가 아니다. 주요 시스템, 데이터 생명주기, 실행 환경, 공통 재사용 경계에서만 파일을 분리한다. 내부 순수 함수, 비공개 헬퍼, 기존 팩토리, 필요한 경우 상태를 소유하는 클래스를 활용한다. 상태 없는 함수에 클래스 강제 금지.
- 기존 fleet/ship 객체가 권위 상태다. 조회 Map, 캐시, 슬롯, 표현 객체는 파생 정보다. 두 번째 권위 상태, 전역 이벤트 버스, DI 컨테이너, ECS, 전체 TypeScript 전환, 대형 프레임워크, 새로운 물리 엔진은 도입하지 않는다.
- 기존 호출 순서, 안정적 ID tie-break, seed 및 난수 소비 순서, 경계 및 충돌 허용 오차를 유지한다. 구조 변경 중 계산량을 줄일 수 있더라도 기존 결과가 달라지는 후보 순서 변경은 보류한다.
- 사용자 로컬 변경을 보존한다. 별도 지시 없이 commit/push/PR/배포를 하지 않는다. 파일명/함수명은 예시이며 기존 이름과 계약을 우선한다.

## 2. 현행 코드 및 사례에 의한 계획 검토

### 2.1 코드 근거 (기준 커밋에서 확인)

아래 링크의 경로와 줄 번호는 기준 커밋에 고정되어 있다. 최신 로컬에서 줄 번호가 달라지면 함수명으로 확인한다.

| 코드 | 관찰 | 1차 결정 |
|---|---|---|
| [simulation.js 1–28](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/simulation.js#L1-L28), [ship-view.js 1–7](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/ship-view.js#L1-L7) | 모듈 URL에 서로 다른 수동 버전. `ship-view`가 포구 함수 때문에 `simulation`을 import | 표준 ESM으로 동일 모듈 식별. 포구 데이터는 원래 `muzzle-pose`에서 참조 가능하면 직접 참조 |
| [test-runtime.mjs 1–18](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/test-runtime.mjs#L1-L18), [simulation.test.mjs 13–26](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/simulation.test.mjs#L13-L26) | 소스 URL 재작성, CDN, 테스트에서 특정 문자열 치환. 일부는 모듈 인스턴스 분리를 사용 | 포매팅·이동 전에 직접 import로 전환; 테스트 격리 유지 |
| [ship-view.js 9–33](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/ship-view.js#L9-L33) | 외부 FBX/텍스처, rig-analysis 및 collider JSON, LC01 기준 2.2, 구축함 2배 | 개발 서버 경로 보존. FBX/프록시 개편은 2차. 이전 1.5배로 회귀 금지 |
| [simulation.js 96–128](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/simulation.js#L96-L128), [hyperspace.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/hyperspace.js) | 시간/연출과 실제 도약 제어가 분산됨. advanceFleetJumps에 복수 상태 전환 집중 | 기존 hyperspace.js 확장, 상세 상태 전환을 내부 함수로 분리 |
| [economy.js 22–60](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/economy.js#L22-L60) | 증원·신규 함대 배치가 구형 충돌 및 경계 검사 사용, 원자적 신규 배치 | 저수준 기하 및 안전 검사만 공유; 각 배치 정책 보존 |
| [roster.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/roster.js), [simulation.js 234–279](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/simulation.js#L234-L279) | 활성/등록 목록 분리와 revision이 이미 존재. 위치 스냅샷, 슬롯 및 우선순위 관리가 틱에 결합 | 기존 조회/무효화 활용. 상태 판단 의미 정리, 데이터 구조 전면 변경 금지 |
| [formation.js 28–64, 114–135](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/formation.js#L28-L135) | 가변 간격, 사상 및 배정 캐시 도입 | 캐시 책임 명확화. 형상 재사용/계산 제거 자체는 2차 |
| [enemy-ai.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/enemy-ai.js), [simulation.js 148–165](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/simulation.js#L148-L165) | 관측 복제, 근사 전망, 작전/투자 평가와 실제 적용이 구분되어 있으나 내부 함수가 밀집 | AI 파일 유지 및 내부 모듈화만. 관측/예산/난수/평가 결과 및 적용 인터페이스 유지 |
| [scoring.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/scoring.js), [income-ui.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/income-ui.js) | 현행 수입 계산 공유, 일부 얇은 재노출 모듈 존재 | 의미 동일한 재노출 제거 가능; 점령/회복 계산량 변경은 2차 |
| [README 85–107](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/README.md#L85-L107) | 스타터 코드와 현행 게임 구별, 외부 모델 필요 | 초기 파일은 보존 후 격리; 모델 로컬 전용 |

확인된 구조적 위험은 중복 모듈 식별, 테스트의 문자열 의존, 중앙 책임 집중, 상태 검사/배치 기하 중복이다. 현재 성능 병목 순위를 측정한 것은 아니다. 이전 분석의 모든 제안을 그대로 수행하는 대신, 후속 최적화와 중복될 작업은 명시적으로 축소한다.

### 2.2 유사 사례와 외부 근거 (2026-12-02 조회)

| 사례/자료 | 확인한 접근 | 적용 판단 및 한계 |
|---|---|---|
| [Three.js 공식 설치 가이드](https://threejs.org/manual/pages/installation.html) | npm + Vite를 이용한 라이브러리 및 addon import 또는 CDN 방식 지원 | 현재 CDN에서 npm으로 전환할 근거. Three.js 교체나 버전 업그레이드의 근거는 아님 |
| [Node.js ESM](https://nodejs.org/api/esm.html) | URL로 모듈을 해석하며 서로 다른 query/fragment는 별도 로딩; data URL 상대 import 제약 | `?v=` 제거와 직접 import 전환. 독립 테스트 인스턴스는 명시적인 입력/프로세스 격리로 유지 |
| [Vite 개발 서버 옵션](https://vite.dev/config/server-options.html#server-fs-allow), [에셋 처리](https://vite.dev/guide/assets.html), [빌드](https://vite.dev/guide/build.html) | 개발 서버의 파일 시스템 접근 범위, public 복사 및 base 경로/해시 처리 | 프로젝트/필요 에셋만 접근, 원본을 public에 넣지 않음. 외부 raw fetch 경로는 별도로 연결해야 함 |
| [Fowler, Preparatory Refactoring](https://martinfowler.com/articles/preparatory-refactoring-example.html), [Refactoring](https://refactoring.com/) | 향후 기능 변경을 쉽게 만드는 선행 구조 변환, 관찰 가능한 동작 보존 | 2차에 대체될 코드는 정교화하지 않고 필요한 경계만 정리. 일괄 재작성 금지 |
| [0 A.D. Simulation2 공개 API](https://github.com/0ad/0ad/blob/master/source/simulation2/Simulation2.h) | 게임 시뮬레이션의 외부 접근을 중앙 API로 제한하는 실제 RTS 사례 | `simulation.js`를 실행 조정/공개 API로 활용. 해당 게임의 컴포넌트 시스템이나 직렬화 구조를 이식하지 않음 |
| [Phaser Arcade Physics 구조](https://github.com/phaserjs/phaser/blob/master/skills/physics-arcade/SKILL.md), [World postUpdate 변경 사례](https://github.com/phaserjs/phaser/blob/master/changelog/v3/3.18/CHANGELOG-v3.18.md) | 브라우저 게임의 월드/바디 등 주요 책임 구분, 프레임과 물리 갱신의 별도 경계 | 현재 게임 루프 및 틱 실행 순서 유지, 주요 기능 중심 구성. 2D 물리 엔진 이식 아님 |
| [Game Programming Patterns: Dirty Flag](https://github.com/munificent/game-programming-patterns/blob/master/book/dirty-flag.markdown) | 원본 데이터 변경 시 파생 데이터 무효화, 필요할 때 갱신 | 현행 revision 및 rosterDirty 활용. 모든 캐시를 하나의 dirty flag로 통합하지 않음 |
| [Prettier ignore](https://prettier.io/docs/ignore.html), [ESLint rules](https://eslint.org/docs/latest/rules/), [Node test runner](https://nodejs.org/api/test.html) | 포매팅 범위 제외, 기본 결함 검사, 표준 테스트 실행 | 현행 assert 테스트 유지. 신규 프레임워크·전체 린트 규칙 강제 적용 금지 |

사례는 책임 분리 및 도구 선택의 타당성을 보여준다. 다른 프로젝트의 규모나 성능을 Fleet Doctrine에 그대로 대입하지 않는다. 도구 버전은 실제 Node 환경에 호환되는 안정 버전을 lockfile로 고정한다. 인터넷 자료에 맞추어 기존 게임 의존성 버전을 올리지 않는다.

## 3. 불변 게임 및 런타임 계약

- `CONFIG.dt = 1/60`, 전투 30초, 진영별 최대 64척, 준비/전투/결과, 전투 중 일반 명령 금지, 수동 일시정지/재개와 턴 시작의 차이. 고정 틱 순서, 시간 증가와 승리 판정 보존.
- `COMMAND_GRID.spacing=2`, `displaySpacing=8`; 명령 전장 BATTLEFIELD X/Z ±120, Y ±50, 실제 MOVEMENT_BOUNDS X/Z ±160, Y ±90. 기존 호출에서 사용하던 경계를 유지한다.
- 현행 함종/무장 CSV와 정규화(LC01 기준 최대 길이 2.2, D 계열 2배, Y축 90도). collider profile 해시/스케일 검증, 현행 무장 조준 및 차폐, D01 특수 동기화 유지.
- 가변 진형 간격, 배정 유지, 격침에 따른 단종진 간격 유지, 일자진 작전 범위 및 전술별 기존 기동/안전/교착 정책 보존.
- 거점 일반 10초, 강화 30초, 시작 60초 점령, 시작 거점 점령 승리, 점수 승리, 자기 귀속 강화/시작 거점 전투 중 실드 정비, 시작 거점 비전투 실드 15/s 등 최신 CSV 및 실제 규칙. 하드코딩된 이전 설계값을 복원하지 않음.
- 도약 선언 공개·응답·명령 잠금, 준비 20초, 다음 턴 5초 출현, 7.6초 활성화, 생존 및 유효한 자세/좌표를 기준으로 출발. 준비 완료 여부는 진행 표시이지 출발 필수 조건이 아님. 도착 우선 ±2 표시 그리드 전체 기준점 탐색 및 개별 위치 보정 최대 ±4그리드(각 기존 상대 위치 기준), 전체 배치 일괄 확정, 실패/복귀 대기, 시작 거점 수입 제한 및 카메라 추적 보존. 최신 코드의 구체적인 예외·후보 순서를 우선.
- AI의 공개 관측, BASE/RISK 비교, 예측 기간/갱신, 평가 예산, 구매/증원, 도약 공개 전후 및 예외 fallback 보존. 발전형 AI 별도 작업.
- 전장 참여와 표현은 별개. 도약 준비 함선은 물리 참여 및 피격 가능, 교전 계획/사격/실드 피해 흡수/점령 기여/정비 제한; 거점 존재·경합 유지. 전장 비활성 함선은 출현/추적 대상이 될 수 있으나 실제 전투에 참여하지 않음.

## 4. 1-A: 개발 및 정리 기반

### BASE-01 — 실행 경로 확인 (필수, 짧게)

1. `git status`와 현재 HEAD/로컬 변경 확인. 변경 사항을 되돌리지 않는다. 기준보다 최신의 승인된 코드가 있으면 그것을 사용한다.
2. `web/index.html`, `web/main.js`, `rigging-test/index.html`, `rigging-test/analyze-rigs.mjs`, `web/*.test.mjs`, `web/combat-benchmark.mjs`, `web/compound-browser-check.mjs`, `web/generate-colliders.mjs`, `게임 실행.cmd`, `tools/audio/generate.py`, Python 스타터의 실제 진입 경로를 확인한다.
3. 정적·동적 import, HTML import map, fetch, 텍스처 URL modifier, JSON/CSV/audio 경로, 테스트 source rewrite, 명령 파일 및 생성 도구의 상대 경로를 확인한다. 코드가 아닌 과거 문서의 참조와 실행 참조는 구분한다.
4. 결과는 구현에 필요한 짧은 메모로만 유지. 새로운 의존성 분석 산출물/도구를 만들지 않는다.

완료: 변경 범위와 보존할 진입점이 식별됨. 외부 모델이 없어도 이후 작업을 진행할 수 있으며, 모델 관련 미검증 사실은 보고한다.

### BUILD-01 — 표준 ESM과 로컬 개발 환경 (필수)

**구조:** 저장소 루트에 최소 package.json(`private`, `type: module`, 실행 스크립트), lockfile, 경량 Vite 설정, 필요한 ignore를 둔다. Three.js 0.170.0 및 three-mesh-bvh 0.9.1을 유지한다. 개발 도구는 현지 Node에 호환되는 버전으로 고정하고 필요한 Node/npm 요구 버전을 명시한다(설정 또는 실행 안내 메시지; 기존 문서는 수정하지 않음). 기존 `web/` 진입 경로를 우선 유지한다. 루트 전체를 production public으로 사용하지 않는다.

- 브라우저와 Node의 게임 모듈에서 표준 상대 `.js` import 및 package bare import를 사용한다. 모든 실제 import/re-export/dynamic import의 `?v=` 수동 버전 문자열을 정리한다. 같은 모듈이 동일한 URL/패키지 경로로 로드되게 한다. `simulation.js`의 기존 공개 export를 유지하되 내부 모듈은 원래 소유자의 API를 직접 쓸 수 있다. 예: `ship-view.js`의 포구 함수 import를 `muzzle-pose.js`로 변경하는 것은 타당하다.
- main 게임 진입점에서 기존 CDN import map이 npm 번들링과 중복되지 않도록 정리한다. `rigging-test`는 독립 개발 도구로 남긴다. 해당 도구의 독립 CDN 실행/Node 환경을 이번에 교체하지 않는다. 게임이 import하는 rig-control/rig-safety가 npm Three와 동일 인스턴스를 참조하도록 개발 서버 해석을 확인하되 리깅 알고리즘은 건드리지 않는다.
- 기존 CSV, collider JSON, rig-analysis JSON, 오디오 및 텍스처 경로를 보존한다. HTML의 entry나 static URL을 바꾸더라도 데이터 fetch와 relative path를 명확히 처리한다. `publicDir`에는 원본이나 저장소 전체를 매핑하지 않는다. 아직 완성 배포 산출물을 만들지 않는다.
- 외부 원본 모델은 기존 `../ship assets/rigged/`(실제 경로는 현지 확인)를 기본으로 개발 실행에서만 접근한다. Vite의 제한된 파일 접근 및 필요한 경우 소규모 dev-only middleware로 기존 요청 경로를 해석한다. 경로를 정규화하고 지정 모델/텍스처 디렉터리 내부만 허용하며 traversal, 임의 절대 경로, 잘못된 encoding을 막는다. 심볼릭 링크 등으로 범위 밖을 공개하지 않는다. localhost(127.0.0.1) 바인딩, 부모 폴더 전체 노출 금지. `server.fs.strict` 전면 해제 금지. 존재하지 않는 모델은 분명한 오류로 표시한다. 원본 FBX/텍스처를 복사하거나 Git/public/dist에 넣지 않는다.
- `게임 실행.cmd`: 파일 위치를 기준으로 실행하고 폴더 이름/공백/한글을 처리한다. Node/npm 및 설치 여부 확인, `npm run dev`에 해당하는 경로로 실행하고 기본 브라우저를 연다. 고정 폴더명 `Fleet Doctrine`에 의존하지 않게 한다. 이미 점유된 포트와 설치 실패를 명확히 알린다. 자동 전역 설치/관리자 권한 요청/외부 네트워크 서버 시작 금지. uv-only 실행 정책을 더 이상 지원할 수 없는 경우 명시한다. 원본 FBX 없이 실제 실행 가능하다고 주장하지 않는다.
- `.gitignore`에 node_modules, 개발 캐시, dist, generated assets, 로컬 설정/원본 파일 등 필요한 제외를 추가한다. 기존 공개 CSV·정상 JSON은 유지한다. 추적 중인 파일을 무조건 untrack하지 않는다.

완료: 기본 게임의 dev 경로와 npm 기반 모듈이 실제 연결되어 있고, 버전 문자열 불일치가 없어야 한다. 모델 미확보 시 모듈/서버 기동과 자산 로딩 오류 경로까지만 확인해도 되며 이후 구현을 중단하지 않는다. 최종 Pages/GLB 빌드 및 Worker 도입은 후속.

### BUILD-02 — 기존 테스트의 소스 치환 의존 제거 (필수, 포매팅 전)

`web/test-runtime.mjs` 및 이를 사용하는 tests/benchmark의 `readFile -> replace -> data URL` 흐름을 실제 모듈 import로 전환한다. 현재 `simulation.test.mjs`는 sphere 테스트 모드, 밸런스와 모듈 격리를 위해 소스 치환에 의존한다. 단순 문자열 삭제로 테스트 의미를 잃지 않게 한다.

- 게임 코드가 `state.hitShape` 등 이미 지원하는 옵션을 사용하여 테스트 입력을 직접 설정한다. 설정/초기 상태 준비는 기존 테스트 fixture 또는 작은 테스트 전용 함수로 처리한다. production 소스 텍스트를 수정하여 import하지 않는다.
- `configureBalance`/SCORE_CONFIG/ECONOMY_CONFIG/팩토리 캐시 등 공유 가변 상태에 주의한다. 동일 process에서 기존에 분리됐던 테스트가 서로 영향을 주는 경우 명시적 fixture 재설정, 독립 프로세스 또는 기존 함수의 작은 주입 지점 중 가장 간단한 방식을 선택한다. 게임 전체를 다중 세션 엔진으로 개편하지 않는다. 실제 게임 규칙의 default를 테스트용 값으로 바꾸지 않는다.
- `node:assert/strict`와 기존 `.test.mjs` 실행 방식을 유지한다. 필요한 package scripts(예: `test`, `test:smoke`, `lint`, `format`)는 실제 경로에 맞춘다. 대표 smoke 명령은 기존 `FLEET_SPACING_ONLY`, `FLEET_JUMP_ONLY`, `FLEET_LINE_SCOPE_ONLY` 등 사용 가능한 기존 부분 실행 경로를 재사용한다. OS에 맞게 환경 변수를 전달하고 필요시 Node 자체로 child process 실행; 새 테스트 프레임워크/테스트 대규모 분해 금지.
- benchmark/generate-colliders 및 다른 개발 도구가 기존 helper에 의존하는 경우 직접 import 가능한 부분만 갱신한다. `rigging-test/node-runtime.mjs`의 독립적인 FBX headless 분석 환경은 유지한다. 테스트와 게임의 Three 객체가 섞이는 경로는 실제로 필요한 경우에만 같은 npm 인스턴스로 맞추고 도구 내부 수정은 피한다.
- `test-runtime.mjs`는 더 이상 소비자가 없음을 확인한 후 제거하거나 남은 개발 도구에 한정한다. 실패한 테스트를 삭제/skip/기대값 완화하여 통과시키지 않는다. 이전 규칙의 stale fixture가 발견되면 현행 승인된 규칙에 근거해 수정하고 변경 사유를 보고한다.

완료: 주력 게임 테스트는 실제 소스를 직접 import하고 포매팅/경로 변경에 독립적이다. 불필요한 CDN 네트워크 호출 제거. 모든 테스트를 통과시키기 위한 별도 장기 작업을 강제하지 않는다.

### CLEAN-01 — 레거시 격리 (필수, 보존 우선)

- 후보: `python/`, `web/actors.js`, `web/physics.js`, `web/minimap.js`, `web/sound.js`, `scene.json`, 스타터 `assets/`, `docs/demo.json`(문서 영역은 이동하지 않음). `web/battle-minimap.js`, 현재 audio manifest/생성 음원, current data, rigging-test 등 실제 게임 자산은 보존한다.
- BASE-01에 근거하여 현재 게임 및 유지 대상 도구에 쓰이지 않는 스타터 파일만 `legacy/` 등 명료한 영역으로 이동한다. 가능한 기존 상대 구조를 유지해 스타터 자체 실행을 깨지 않는다. 다른 파일 경로를 변경할 필요가 생기면 코드/스크립트 참조만 수정한다.
- 과제 제공 자료의 보존과 기존 문서 링크가 중요하므로 의미가 불확실하거나 문서 수정 없이 이동하기 어려운 파일은 그대로 남겨도 된다. 별도 문서 정리 금지. 이동하지 못한 후보 및 사용자 문서에서 필요한 링크 변경을 마지막에 짧게 보고한다. 원본/라이선스/생성 자산을 일괄 삭제하지 않는다.
- 사용 여부가 불확실한 함수를 자동 삭제하지 않는다. 폐기 예정인 2차 FBX 경로는 1차에서 제거하지 않는다.

완료: 현행과 스타터가 혼동되지 않고 현재 진입점과 데이터 경로는 유지된다. 완벽한 레거시 청소보다 실제 실행 보존을 우선한다.

### CLEAN-02 — 포매팅 및 기본 린트 (필수)

- BUILD-02 이후 적용. Prettier 등 표준 도구를 사용하고 저장소 수준 설정과 ignore를 최소 구성한다. 현재 게임의 `web` JS/MJS 및 변경된 테스트/빌드 도구를 중심으로 포매팅한다. HTML의 압축 CSS/마크업은 의미 변화 없이 정리 가능한 범위에서만 적용(레이아웃 변경 금지).
- `rigging-test/`, legacy, 기존 문서, 원본/생성 JSON·CSV·에셋, node_modules/dist는 대량 포매팅에서 제외한다. 기존 테스트가 함수 소스 문자열에 의존하는 곳을 먼저 제거한다.
- ESLint는 브라우저/Node 환경 globals를 구분하고 `no-undef`, `no-unreachable`, 중복 선언 등 명백한 결함 중심. 미사용 변수는 참조 관계를 확인해 정리하고, 기존 대규모 경고를 해결하는 작업으로 확대하지 않는다. 별도 style lint/엄격한 타입 전환 금지.
- 지나치게 압축된 함수는 읽기 좋게 작성한다. 포매팅 변경과 의미 변경을 작업 기록에서 구분한다. 별도 승인 없는 커밋 금지.

완료: 주요 게임 코드의 제어 흐름을 읽을 수 있고 import/기능 의미가 유지된다.

## 5. 1-B: 주요 시스템과 공통 기능 정비

### REF-01 — 상태 판단 및 참여 권한 (필수)

**문제:** `alive`, `fieldActive`, `jumpState`, `fleet.jump.phase`, `emptyDraft`, reserve status가 서로 다른 의미인데 동일 여부로 간주하거나 상태 배열을 반복 작성한다. 현재 `roster.js`의 `liveShips`는 생존한 전장 활성 함선 목록이다. 전체 생존 목록이나 편성/재고 목록이 아니다.

**목표:** 기존 상태 필드를 유지하며 필요한 곳에서만 소수의 공통 판단을 사용한다. 이름은 기존 코드에 맞춘다. 생존/전장 참여, 기본 교전 참여, 점령 기여, 기본 정비 참여, 도약/편성 잠금 등 명확한 의미를 구분한다. 독립 스크립트 신설보다 `roster.js`의 생존/활성 판단 및 `hyperspace.js`의 도약 단계/잠금 판단을 우선한다. 양쪽이 서로 import하는 순환 관계는 만들지 않는다. 필요한 공통 순수 판단은 하나의 얇은 책임 경계로 둔다.

| 상태 | 등록/생존 | 물리 전장 및 피격 | 자체 교전 계획/공격 | 점령 존재/경합 | 점령 기여/정비 |
|---|---|---|---|---|---|
| 일반 활성 | 예 | 예 | 상태상 허용 | 예 | 기존 거점 조건에 따라 허용 |
| CHARGING | 예 | 예 | 금지 | 예 | 금지 |
| IN_TRANSIT/ARRIVING 등 비활성 | 예 | 아니오 | 금지 | 아니오 | 금지 |
| 편성 초안/staged/예비 | 종류별 기존 등록 계약 | 아니오 | 금지 | 아니오 | 금지 |
| 격침 | 제거 전까지 등록 가능, 생존 아님 | 아니오 | 금지 | 아니오 | 금지 |

- `fieldActive !== false`의 기존 기본값 의미를 유지한다. `undefined`를 거짓으로 해석하여 초기 함선을 전장에서 제외하지 않는다.
- 함대 단위 도약 상태, 개별 함선 상태와 실제 활성 플래그의 책임을 구분한다. `DECLARED`는 곧바로 전장 비활성 상태가 아니다. `FAILED`/`COMPLETE`의 기록은 잠금 여부와 구분한다. `DEPARTURE_PENDING`, `ARRIVAL_PENDING`, `ACTIVATION_PENDING`, `RETURN_PENDING`, `RETURN_WAIT` 등 중간 상태의 실제 전환 경계를 점검한다. 모든 상태 배열을 무조건 하나로 통일하지 말고 의도가 동일한 경우만 공유한다.
- 상태에 따른 `canAttack` 개념은 사거리/조준/차폐/쿨다운의 실제 사격 판정을 대체하지 않는다. 점령 및 정비도 위치/소유/교전 상태 조건을 유지한다. 준비 중 실드 무효화, 적의 표적 가능 여부, 양보·교착 복구를 그대로 유지한다.
- UI의 명령 잠금 판단은 준비 단계, 선택 여부, 도약 공개 여부, 소유 진영 및 최소 편성 등 기존 명령별 조건과 함께 사용한다. 공통 잠금 함수가 모든 명령을 동일하게 금지하지 않게 한다.
- 전장 비활성 함선을 렌더/카메라에서 삭제하지 않는다. 도약 출현 전후의 시각 정보는 별개 책임이다.

적용 대상: `roster.js`, `hyperspace.js`, `simulation.js`, `economy.js`, `command-draft.js`, `command-editor.js`, `scoring.js`, `tactics.js`, `combat-maneuver.js`, `weapon-combat.js`, UI의 동일 의미 조건. AI 내부 판단의 근사 상태는 이번 공통화 대상으로 삼지 않는다.

완료: 동일 의미의 참여/잠금 판단을 공통으로 사용하고 예외 정책은 소유 모듈에 남긴다. 변경 전후 참여 가능 상태가 달라지지 않는다. 새 상태 머신 도입 금지.

### REF-02 — 공통 공간 배치 계산 (필수)

**현행:** `economy.js::spawnLocation`, `planFormation` 및 `simulation.js::chooseJumpPreparationAnchor`, `safeJumpPlacement`에 유사한 충돌 반경, 경계, 공간 후보 검사 존재. 그러나 각 기능의 탐색 순서, epsilon, 예약 상태 범위는 동일하지 않다. 예를 들어 신규 함대는 ARRIVING 예약을 고려하고 도약 배치는 다른 유효 placement와 활성 함선을 고려한다. 이를 동일 정책으로 합치면 실제 배치 결과가 달라질 수 있다.

**권장:** `placement.js` 하나를 추가하거나 기존 저수준 공간 모듈에 자연스럽게 배치한다. 순수 계산과 후보 검사만 공유한다. 신규 함대/증원 및 도약의 정책 및 commit은 기존 소유자가 유지한다. 새로운 배치 관리자 객체/전역 예약 서비스는 만들지 않는다.

| 공유 책임 | 입력과 출력 | 보존 조건 |
|---|---|---|
| 구형 경계 검사 | point, radius, bounds → boolean | 각 축 중심±반경, 기존 경계 포함 의미 |
| 구형 중첩 | pointA/rA, pointB/rB, 필요시 epsilon → boolean | `<`/`>=` 의미, 기존 허용 오차 그대로 |
| 장애물 후보 검사 | point, radius, caller 제공 index 또는 후보, 제외 조건 → boolean | 자기 함대 제외·활성/예약 선택은 호출자 책임. 후보 누락 금지 |
| 계획 내부 중첩 | 임시 위치/반경 목록 → boolean | 안정적 후보 순서, 전체 배치 원자성 |
| 기준점 가능 범위 | 로컬 offsets, 실제 radii, bounds → 하한/상한 | 현행 신규 함대 계산과 동일 |
| 배치 계획 | 기존 정책이 구성하는 origin/placed 또는 center/points | 모든 결과가 유효할 때만 commit |

- 신규 함대: 실제 함종별 반경과 현재 진형 형상 사용. 최소 4척, HOME 기준점과 현행 depth/ring 후보, 기존 순서, 자산/편성 commit 및 view rollback 유지. `planFormation`의 ghost가 실제 진형 cache/ship 위치를 변경하지 않도록 기존 복사 책임 보존.
- 증원: 시작 면 및 현행 ring 후보, 기존 비용·투입 실패/대기 정책 유지. `prepareView`의 commit/rollback 경계를 변경하지 않는다. 에셋 사전 빌드 이후에 개선될 계약은 현재 억지로 추상화하지 않는다.
- 도약 준비: 준비 기준점의 후보 순서 및 슬롯 판단 그대로. 현재 anchor의 일시 변경이 필요한 기존 계산은 실패/예외 시 원래 상태를 보존하도록 책임을 명확히 하되, 기준점 탐색 방식이나 이동 연출 변경 금지.
- 도약 도착 및 복귀: 기존 `preferred` 계획 재사용, 전체 기준점 우선, 개별 함선 보정, 반경 내 후보/정렬, 출발 위치 복귀/HOME fallback, return wait 유지. 예약의 소유 및 확정은 도약 시스템 책임. 일부 함선만 활성화 금지.
- `BATTLEFIELD`와 `MOVEMENT_BOUNDS`는 호출자의 의미에 따라 전달한다. 충돌 반경 기본값 및 epsilon을 공통화한다는 이유로 통일하지 않는다. 현행 `safeJumpPlacement`의 주변 후보 reach 계산에는 대각선 이동과 반경 여유가 명시적으로 결합되지 않는 잠재 결함이 있다. 이는 1차에서 별도의 정책 변경으로 확장하지 않는다. 저수준 검사에서 누락을 새로 만들지 않고, 개선 후보로 후속 보고한다.
- 가능한 기존 `ShipSpatialIndex` 사용. 새로운 공간 알고리즘, 추가 격자 정밀도, 전역 탐색, 배치 성공률 개선, 대규모 캐싱은 후속/별도 작업이다.

완료: 최소 공통 기하 검사와 안전한 배치 판단이 중복되지 않으며, 경제/도약의 정책이 코드상 독립적으로 남아 있다. 실제 위치/자산 변경은 성공 계획 확정 시 수행된다. 기존 후보 결과를 보존한다.

### MOD-01 — 시뮬레이션과 도약 책임 재배치 (필수)

`simulation.js`에서 도약의 독립적인 생명주기를 기존 `hyperspace.js`로 이전한다. `hyperspace.js`는 현재 시간/시각 스케줄 API를 유지하면서 선언/취소/준비/출발/배치/복귀/활성화를 담당한다. 기존 `createFormation`, `createTactics`처럼 필요한 의존성을 명시적으로 전달하는 팩토리 구조를 우선 고려한다. 클래스는 꼭 필요한 경우만 사용한다.

| 현재 함수/경로 | 목표 소유권 및 책임 |
|---|---|
| `declareHyperspace`, `cancelHyperspace` | 도약 선언 검증, 공개 잠금, 이전 명령 저장 및 취소 |
| `chooseJumpPreparationAnchor`, `startJump` | 준비 진형 및 기준점, 경제 제한, 교전 캐시 초기화 |
| `jumpFacing`, `jumpReadiness` | 방향/준비 상태 계산, 진행 표시. 출발 필수 조건으로 사용하지 않음 |
| `safeJumpPlacement` | 기존 도착·복귀 배치 계획 및 우선순위(공통 기하 사용) |
| `advanceFleetJumps` | 결정적인 함대 순서 및 단계별 dispatch. 내부 함수로 departure/arrival/activation/return 분리 |
| `changeJumpField` | 도약 상태 전환에 따른 활성 및 캐시 변경; 공통 roster mutation 연계 |
| `start` 내부 도착 예정 위치 준비 | 도약 모듈의 턴 시작 hook에 위임 |
| `advanceJumpClock`, `createArrivalSchedule`, `jumpVisualState` | 기존 독립 함수와 표시에 필요한 결과 유지 |

- 내부 의존성은 `gridToWorld`, 경계, `setCombatPolicy`, `setDestination`, `slots/rawSlots`, `resetLineOperation`, `invalidateRoster`, 필요한 vec/facing 등 실제 사용 함수/상수만 전달한다. `hyperspace.js`에서 다시 `simulation.js`를 import하는 순환 의존 금지. 모든 state/config를 담는 거대한 context/service locator를 새로 만들지 않는다.
- `simulation.js`는 도약 시스템 인스턴스를 구성하고 기존 시점에 호출한다. 기존 공개 API를 유지해 UI/test가 불필요하게 대량 수정되지 않도록 한다. 외부 API는 직접 export 또는 간결한 re-export 가능하나 의미 없는 wrapper 체인을 만들지 않는다.
- `main.js`의 `followPosition`, `updateJumpFollow` 등은 승인된 도착 계획을 읽어야 한다. 실제 카메라 입력/렌더 처리는 브라우저 모듈에 남긴다. `hyperspace.js`가 카메라·DOM·GPU 객체를 소유하지 않는다.
- 실패/복귀의 이전 명령 복원, 경제 제한, 난수 seed, 발표 순서, 캐시 초기화, 도착 예정 위치, 개별 보정 후 실제 카메라 추적을 보존한다.
- 동일한 준비/도착/활성화 시간이 반복적으로 다른 상수로 작성되어 있다면 현재 값을 유지하며 기존 도약 시간 정책 소유자에 정리할 수 있다. 새로운 시간 정책을 정하지 않는다.

완료: 실제 도약의 상세 로직이 하나의 주요 시스템에서 읽히고 `simulation.js`는 조정 역할을 담당한다. 전체 단계마다 스크립트를 신설하지 않는다. 기존 게임 경로와 공개 인터페이스가 연결됨.

### MOD-02 — 기존 주요 스크립트 내부 역할 정리 (필수, 선별적)

아래 표는 목표 책임이지 모든 함수의 재작성/강제 클래스화를 의미하지 않는다. 이미 잘 나뉘어 있다면 그대로 둔다. 새로운 하위 스크립트로 분해하는 것보다 같은 파일에서 읽히는 함수 경계를 우선한다.

| 모듈 | 내부 책임 및 변경 방향 |
|---|---|
| `simulation.js` | 초기 상태/함대·함선 생성, 명령 적용, 함대 이동, 턴 진행, 고정 틱 조정. 도약 상세 구현 이전 후 `step`/`start`의 연속된 처리 단계 명료화. 설정의 소유권과 기존 export 유지 |
| `formation.js` | 기본 로컬 형상, 가변 반경 간격, 슬롯 배정, 월드 좌표, 단종진 항적, 캐시. 이미 독립된 함수 활용. 가변 간격 및 기존 슬롯 identity 보존 |
| `tactics.js` | 공통 조우, 단종진/일자진/어린진/원형진의 정책, 전술적 안전. 전술별 기존 로직 및 조우 임계값 유지 |
| `scoring.js` | 거점 배치/점령, 수입, 정비, 승패. 기존 `calculateIncome` 공통 함수 유지. 거점 관계 일괄 계산 및 알고리즘 변경은 2차 |
| `roster.js` | 등록/활성 조회, 편성 및 invalidation. 단일 원본 객체 참조를 유지 |
| `economy.js` | 구매/배정/투입, 신규 함대와 증원 계획 및 commit/rollback. 저수준 공간 계산만 공유 |
| `navigation.js`, `movement-control.js`, `cooperation.js`, `combat-maneuver.js`, `movement-collision.js` | 현재 주요 경계 보존, 필요한 명확한 함수 정리/공통 판단 사용. 기동 알고리즘 전면 수정 금지 |
| `main.js` | 초기화 및 로딩, 입력/선택/카메라·UI 연결, 시작 요청, 프레임 및 GPU 계측. 초기화/조정 책임만 명확히. 후속 렌더링 구조를 미리 재작성하지 않음 |
| `ship-view.js`, `ship-rig-adapter.js`, `weapon-combat.js`, `effects.js`, `impact-effects.js` | import/공통 조회 및 상태 판단에 필요한 최소 수정. 현재 FBX/rig/view/포구/효과 구조 정교화는 보류 |

`simulation.js::step()`의 현행 흐름은 다음 의미와 순서를 유지한다(기준 234–279줄). 실제 함수 추출 시 지역 상태/참조를 그대로 이어 전달한다.

1. 도약 단계 전환 → 활성 roster 확보 → 이동 위치 snapshot 및 movement index 갱신.
2. 어린진 준비 상태 → 슬롯 읽기 단계 → 조우, 회피, 조준 후보 → 안전 판단(기존 beginSlotRead 위치/횟수에 유의).
3. 함대 anchor 이동, 진형/라인 오프셋 및 슬롯 속도 → 개별 기본 기동 의도.
4. 양보, 복구, 교전 기동 계획 → 개별 실제 항법/위치 적분.
5. 실제 충돌 해결 → 교전 기동 진행 갱신 → 항적/정착/준비 상태 갱신 및 슬롯 읽기 종료.
6. 전투(현재 위치 index/무장/최초 접촉/피해 적용/점령·정비/수입) → 회복 가능성 → 턴 tick/time/remaining 및 다음 준비 단계.

위 실행 단계는 기존 코드의 의존관계를 설명한다. 별도 새 파이프라인/스케줄러를 만들거나 틱 순서를 바꾸지 않는다. 특히 같은 피해 스냅샷에 의한 동시 판정, 격침 후 참조 일관성, 점령 승리 우선순위를 보존한다.

### MOD-03 — 현행 적 AI 내부 모듈화만 (필수)

`enemy-ai.js` 파일을 유지한다. 다음 기능은 내부 함수 묶음으로 구분한다: (1) 불변 프로필 및 공개 관측 복제, (2) 이동·진형 전망, (3) 전투/조준/차폐 전망, (4) 점령/정비/수입 및 전망 평가, (5) 작전 후보와 BASE/RISK 비교, (6) 구매/증원 판단. 기존 함수(`createProfiles`, `capturePublicFleets`, `collectObservation`, `forecast`, `planEnemy`, `planInvestment`)와 호출 의미 유지. 이미 잘 나뉜 내부 함수는 유지하고, 과도하게 압축된 전망/계획 함수의 실질적인 하위 단계만 명명한다.

- 외부 `prepareEnemyAI`, `finalizeEnemyAI`, `applyEnemyCommand`의 실제 상태 변경 책임을 순수 전망과 구분하되, 기존 API와 턴 실행 순서를 유지한다. 공개 → 사용자 대응 → 재평가 → 구매/배치 → 명령 확정 흐름을 보존한다. 별도의 AI 실행 스크립트는 반드시 필요하지 않다. 기존 `simulation.js` 내부에서 명료하게 구성하는 것으로 충분하다.
- 동일 입력과 난수/후보 순서/공유 budget 및 캐시를 유지한다. 현재 예측 규칙과 실제 도약 규칙이 다르더라도 현행 AI를 수정하지 않는다. 차이는 발전형 AI 설계에 넘긴다. 무장 검사 예산/최근접 후보/차폐 알고리즘/비용 함수/예측 시간/위험 평가/구매 계획을 변경하지 않는다.
- AI Worker, async 전환, 새로운 AI 데이터 모델, AI와 실제 게임 공통 규칙 통합, 전망 알고리즘 개선, AI 성능 최적화 제외. 첨부 최적화 설계의 D1은 별도 발전형 AI 작업으로 이관. D2도 이번에는 구현하지 않는다.

완료: 기존 AI가 동일한 외부 계약을 사용하고 내부 주요 역할을 쉽게 식별할 수 있다. AI 성능 개선이나 전술 개선은 완료 조건이 아니다.

## 6. 1-C: 상태 및 조회 정합성, 최종 정리

### REF-03 — 상태 변경 및 캐시 무효화 (필수)

**기준:** 현재 `rosterVersion`, `rosterRevision`, `formationRevision`, `tactics.revision`, `movement.revision` 및 slot read cache는 서로 다른 범위의 변화에 대응한다. 하나의 전역 revision으로 합치지 않는다. 기존 변경 시점과 변경 번호의 의미를 먼저 확인하고 같은 의미의 변경을 기존 소유 함수에 모은다. `invalidateRoster`, `invalidateAliveChange`, `setFleetSpacing`, 이동/전술 setter, 도약 상태 전환을 우선 활용한다.

| 변경 원인 | 책임자 | 점검할 파생 데이터 |
|---|---|---|
| 편성 변경/증원/함대 생성·삭제 | roster/economy | roster maps, active lists, formation assignment, maneuver limits, range/cache, slot history |
| 격침 | combat resolution + roster | live lists, target validity, roster revision, 기존 casualty slot 유지 의미 |
| 간격 변경 | roster/formation | local formation template/assignment 및 slot velocities |
| 전술 변경 | 명령 setter | encounter, 전술 revision, column route, assembly/settle 및 필요한 슬롯 데이터 |
| 이동/순찰 명령 변경 | 명령 setter | 이동 revision, 실제 목적지/순찰 endpoint, LINE 작전 기준, settle |
| 도약 준비 진입 | hyperspace | 교전 후보, 활성 RAY 및 aim 계획, 이전 명령, 안전/복구 의도 |
| 도약 출발/실패/활성화 | hyperspace + roster | active lists, 위치 snapshot, slot/column/formation history, 관련 계획 재개 |
| 거점 상태 변화 | scoring | 수입/표시 등 해당 데이터만. roster 전부 무효화 금지 |

- 격침에 `formationRevision`까지 무조건 증가시켜 기존 단종진 간격 및 배정 안정성이 깨지지 않도록 한다. 활성 변경과 편성 변경을 구분한다. 현재 `invalidateRoster(state)`의 fleet 인자 생략 사용 의도도 확인한다.
- 캐시 무효화 helper를 필요한 소유 모듈에만 둔다. 새 범용 cache manager/event bus, Proxy, getter로 전체 상태 감싸기, 매 틱 전역 invalidate 금지.
- `positionSnapshot`은 현재 실제 이동 계산의 기준 위치다. 활성 목록만 유지하는 방식으로 변경하기 전 모든 소비자(양보/교착/충돌/교전 및 도약)를 확인한다. 도약 연출/복귀는 현재 `jump.origin/members/placement`를 사용하도록 역할을 구분한다. 비활성 함선 위치가 필요 없다는 점이 명확하면 정리하고, 불확실할 때는 제거를 보류한다.
- 상태 변경 및 cache reset을 한 책임에 모으더라도 초기화 순서와 실제 유효성에 영향이 없어야 한다. 2차 캐시/버퍼 최적화를 위한 데이터 계약만 확보한다. 새 typed arrays, snapshot 프로토콜, 다중 권위 상태는 도입하지 않는다.

완료: 주요 상태 변경의 소유자가 분명하며 직접적인 중복 reset과 명백한 누락 위험을 정리한다. 현재 revision 의미와 진형/교전 상태를 보존한다. 새롭게 발견된 불확실한 결함은 별도로 보고한다.

### REF-04 — 공통 조회 책임 (필수)

기존 `getRoster(state)`가 최신 파생 목록을 확보하고 `fleetById`, `shipById`, `liveShipById`, `liveShips`, `orderedLiveShips`, `teamByFleet`를 제공한다. 기존 ship/fleet 객체에 대한 참조를 유지한다.

- `weapon-combat.js`의 팀/함대 조회, `combat-resolution.js`의 팀 Map 재생성, `tactics.js` 및 `simulation.js`의 동일 의미 lookup 등을 확인한다. roster의 동일 정보를 이미 사용할 수 있는 경로만 변경한다. `getRoster`로 최신 상태를 보장하고, 특정 틱의 고정 스냅샷을 사용해야 하는 곳에서 갱신 시점을 임의로 바꾸지 않는다.
- `liveShips`는 활성 생존 함선, `shipById`는 현재 등록 fleet.ships 조회이며, staged/reserve 전부를 포함하는 재고 인덱스가 아니다. 준비 단계의 함선 배정/경제/추적에서 비활성 생존 함선을 찾는 경로를 무조건 `liveShipById`로 변경하지 않는다.
- 현재 collision priority Map은 단종진 레이아웃 및 실제 배정에 의존한다. 단순 roster 조회와 동일하지 않으므로 revision-based 캐시 최적화를 이번에 강제하지 않는다. 안정적 순서가 필요한 곳의 ID sort를 제거하지 않는다.
- 기존 배열 순회가 더 단순하고 호출 빈도 낮은 경우 유지할 수 있다. 별도 일반 조회 모듈/저장소 프레임워크 추가 금지. 의도적 저주기화, 공간 후보/거리 알고리즘 및 반복 할당 최적화는 2차.

완료: 의미가 같은 정보의 명백한 이중 조회만 줄이고 조회 계약 및 갱신 타이밍을 보존한다.

### REF-05 — 모듈 수 및 공개 인터페이스 정리 (권장)

- 단순 재노출만 하는 `income-ui.js`는 `scoring.js`의 기존 `incomeForDisplay`를 직접 참조하도록 통합 가능하다. 실제 소비자/테스트가 없을 때만 삭제한다.
- `command-draft.js`, `movement-control.js`, `spatial-index.js`, `muzzle-pose.js`, `collider-profile.js`처럼 작은 파일도 명확한 책임/재사용 이유가 있으면 유지한다. 후속 A/B에서 필요한 포구/충돌 데이터 소유권을 중앙 simulation으로 합치지 않는다.
- import graph의 순환 의존과 불필요한 re-export를 정리한다. 기존 public API와 테스트 경로는 가능한 유지하고 실제 소비자 없는 wrapper만 제거한다. 공개 API를 줄인다는 이유로 사용자가 사용할 수 있는 기능을 제거하지 않는다.
- 모듈 수, 파일 줄 수, 클래스 수를 KPI로 사용하지 않는다. 신규 스크립트는 공통 배치 등 필요한 주요 책임 및 빌드 설정에 제한한다. `ai-observation.js`, `ai-forecast.js`, 전술별 4개 스크립트 등 이전 분할 제안을 적용하지 않는다.

## 7. 실행 순서와 묶음

| 순서 | 묶음 | 패키지 | 의존성과 목적 |
|---:|---|---|---|
| 1 | 1-A | BASE-01 | 현지 최신 코드/실행 참조 확인 |
| 2 | 1-A | BUILD-01 | 표준 ESM 및 dev 환경 |
| 3 | 1-A | BUILD-02 | 테스트 소스 치환 제거 후 모듈 이동/포매팅 가능 |
| 4 | 1-A | CLEAN-01 | 레거시 보존/격리, 활성 경로 축소 |
| 5 | 1-A | CLEAN-02 | 실제 함수/제어 흐름을 읽기 좋게 변경 |
| 6 | 1-B | REF-01 | 참여/잠금 의미 명료화 |
| 7 | 1-B | REF-02 | 배치 기하 공유, 개별 정책 유지 |
| 8 | 1-B | MOD-01 | 도약 주요 책임을 hyperspace로 이동 |
| 9 | 1-B | MOD-02 | 기존 주요 모듈 내부 역할/틱 흐름 정리 |
| 10 | 1-B | MOD-03 | 기존 AI 내부 모듈화만 |
| 11 | 1-C | REF-03 | 변경 경계에 맞춘 상태/캐시 책임 정리 |
| 12 | 1-C | REF-04 | 기존 roster 조회 재사용 |
| 13 | 1-C | REF-05 | 의미 없는 wrapper/과밀 모듈 정리 |
| 14 | 1-C | CHECK-01 | 구현 완료 후 대표 검사 및 결과 보고 |

코드 의존상 REF-01/02와 MOD-01, REF-03/04를 함께 처리할 수 있다. 모든 하위 작업마다 전체 테스트를 반복하거나 승인 대기하도록 요구하지 않는다. 중간 단계는 import/구문과 직접 관련 기능 확인 정도면 충분하다. 환경이 제약되면 완료 가능한 코드부터 구현하고 검증 상태를 정확히 보고한다.

## 8. 2차/3차 작업과의 경계 (1차에서 착수하지 않음)

| 후속 최적화 작업 | 1차에서 확보할 기반 | 후속 구현 |
|---|---|---|
| A: 에셋 사전 빌드 | 표준 모듈, dev 경로, 포구/충돌 데이터 소유권 | GLB/JSON/manifest, 불변 함종 데이터, FBX 런타임 제거 |
| B: CPU/근사 | 공통 참여/배치/조회, 기존 cache 책임 | 자기 차폐 proxy, 근사 조준, 거리/후보 최적화, 거점 포함 관계 공유, 가변 진형 로컬 형상 재사용, 비활성 함대 잔여 연산 제거 |
| C: 표현 | `main` 연결 책임, 기존 view 계약 유지 | instancing, trail/RAY 공유 버퍼, 표현 데이터 분리 및 풀링 |
| D1: AI Worker | 기존 순수 AI/실제 적용 인터페이스 유지 | 발전형 AI 작업에 이관 |
| D2: Simulation Worker/Pool | 기존 권위 상태 및 주요 모듈 경계 명료화 | 2차 이후 병목 확인 시에만 구현 |
| E: 완성 웹 빌드 | npm/lockfile/dev base 경로 | generated asset 및 dist, Pages subpath/workflow |

1차는 현재 FBX를 사용하여 기존 게임을 개발할 수 있는 상태를 유지하는 것이 목표다. production GLB loader, 프록시/근사 알고리즘, GPU instancing, Worker/메시지 프로토콜, GPU Compute, 전체 상태 데이터 변환, 완성 빌드/배포를 선행 구현하지 않는다. 최신 구축함 스케일 2배, 가변 진형, 최신 거점/도약 규칙을 2차에도 보존해야 한다는 사항을 최종 보고에 명시한다. 사용자의 기존 최적화 문서는 수정하지 않는다.

## 9. CHECK-01 — 최소 확인 및 완료 기준

**구현 최우선:** 검증 계획을 별도 대형 프로젝트로 만들지 않는다. 기존 테스트와 대표 실행을 활용한다. 테스트의 import 전환은 BUILD-02의 실제 구현이지 새 테스트 체계 구축이 아니다.

| 확인 대상 | 권장 최소 방법 |
|---|---|
| 개발 환경 | npm 의존성/lockfile 일치, dev 실행, 모듈 resolution, CSV/JSON/오디오 경로, 원본 접근 오류가 명확한지 |
| 명령·경제·진형 | 기존 balance/command/roster 관련 소수 테스트, 가변 간격 대표 혼합 편성 |
| 도약·활성화 | 기존 jump-only 테스트 또는 기본 출발/도착/복귀 대표 사례, 추적 유지의 경로 확인 |
| 전투·거점 | 기존 대표 simulation/피격 및 income 테스트 중 직접 관련된 경로, 전투 종료/점령·정비 흐름 |
| AI | 기존 enemy-ai.test 또는 대표 공개→대응→계획 적용, 동일 동작 유지 확인 |
| 레거시/도구 | 옮긴 경로의 실제 소비자 유무, rigging-test 독립 실행 경로 보존 |

- 필요한 기존 테스트를 한 번씩 또는 대표 부분만 수행한다. 기존 전체 테스트가 빠르고 바로 실행 가능하면 수행해도 되지만, 매 단계 반복, 모든 seed/함종/전술 조합, 픽셀 비교, 대규모 새 회귀 테스트, 성능 벤치마크, 장시간 수동 검증, 전수 에셋 검증은 요구하지 않는다.
- 실제 FBX/GPU/브라우저가 없는 환경에서는 해당 확인을 미검증으로 기록한다. 새 모델/라이선스 우회, 가짜 통과 기록 금지. 실패 테스트를 삭제하지 않고 신규 문제와 기존 실패/환경 제한을 분리한다. 직접적인 구조 변경으로 깨진 실행 경로는 우선 수정한다.
- 1차 완료 기준은 정상 실행 경로, 표준 모듈, 주요 책임 분리, 공통 배치/상태/조회 정합성, 현행 AI 동작 보존이다. FPS 수치, 128척 성공, 메모리 감소율, 모든 테스트 통과, 완성 배포를 필수 기준으로 삼지 않는다.
- 최종 플레이 체감 및 전체 성능 평가는 사용자가 이후 직접 수행한다.

## 10. 완료 보고 및 금지 사항

최종 응답은 다음을 간결하게 포함한다.

1. BASE/BUILD/CLEAN/MOD/REF/CHECK의 구현 상태(완료·부분 완료·보류), 핵심 변경 파일, 실제로 옮기거나 통합한 책임.
2. 신규/삭제/이동 스크립트 및 레거시 파일, 보존한 진입점, 사용자 문서에서 나중에 수정할 경로 목록.
3. npm/dev 실행 방법과 원본 에셋 경로/의존성, 기존 테스트 실행 방법.
4. 기존 규칙/AI를 보존했는지, 모듈 식별 통일에 따른 실제 의미 변화 또는 발견된 기존 결함.
5. 실제 수행한 최소 검증 및 결과, 미검증·미구현·환경 제약. 성능 개선율을 측정 없이 주장하지 않는다.
6. 2차 최적화에 필요한 후속 경계(특히 구축함 2배 및 AI D1 이관)와 추가 확인 사항.

기존 문서의 수정/통합/이동, 발전형 AI 구현, 현행 AI 최적화, 전체 런타임 아키텍처 재작성, 별도 commit/push/PR, Pages 설정/배포를 하지 않는다. 변경된 파일이나 남은 작업을 보고할 뿐 문서 자체를 갱신하지 않는다.

## 11. 설계상의 선택과 한계

- npm/Vite, 기존 hyperspace 확장, 공통 배치 모듈 최대 한 개의 신설, 레거시 보존, 테스트 직접 import를 권장했다. 실제 이름과 구현 형태는 최신 로컬 코드에서 가장 간단한 형태를 선택한다.
- 원본 파일 접근/라이선스 및 현지 Node 환경을 직접 확인하지 못했다. 외부 모델 파일이 없는 경우 작업은 가능한 부분부터 수행하고 실제 빌드/플레이 확인을 구분한다.
- 소스와 기존 첨부 설계를 정적으로 검토했으며 실행 성능을 측정하지 않았다. 2차의 근사화 및 성능 평가와 1차의 동작 보존을 구분한다. 이 명세는 기존 저장소와 설계 파일을 직접 수정하지 않는다.
