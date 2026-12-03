# Fleet Doctrine — 적 지휘 AI v2.0 누적 상세 설계

- 작성: 2026-12-02 / 갱신: 2026-12-03 (KST)
- 문서 리비전: 1.1 / 최신 main 기준 5단계 재검토 완료
- 기준 저장소: `KimJ6/Fleet-Doctrine`, 최신 main `30a734e1dca1c00a7bc189aa222b64aca3f5c932` (기존 §1~14의 기준은 당시 커밋)
- 목적: 전체 설계 이력 및 결정 보존. 실제 구현은 별도 최종 v2.1 명세 및 Codex 프롬프트를 사용한다.
- 범위: 설계만 수행. 코드·저장소 수정 및 실행 검증은 하지 않았다.

## 0. 문서 운영 계약 및 설계 결정 기록

후속 단계는 이 문서의 최신본 전체를 먼저 읽고, 변경된 저장소의 기준 커밋과 관련 코드·규칙을 확인한 뒤 작업한다. 사용자의 신규 결정이 우선하며, 코드가 달라졌다고 기존 설계 의도를 묵시적으로 폐기하지 않는다. 기존 내용을 수정할 때 결정 ID와 수정 이유를 변경 기록에 남긴다. 같은 파일명으로 누적 갱신하고 문서 리비전을 올린다. 각 단계의 최종 산출물은 독립적으로 읽을 수 있어야 하며, 최종 구현 명세에서는 잠정값·대안을 제거하거나 명확히 구분한다. 채팅 간 파일 접근이 불가능하면 최신본을 다시 확보해야 한다. 저장소에 자동 반영된 문서로 간주하지 않는다.

| 단계 | 책임 | 상태 |
|---|---|---|
| 1 | 설계 기반 및 전체 평가 구조 | 완료(설계 기준선) |
| 2 | 전략·경제·전력 성장 모델 | 완료(설계 기준선) |
| 3 | 통합 작전 및 투자 계획 | 완료(설계 기준선) |
| 4 | 결과 예측 및 전체 알고리즘 통합 | 완료(초기 구현 기준선) |
| 5 | 최종 검토·독립 구현 명세·Codex 프롬프트 | 완료(최종 설계) |

1.1 읽기 우선순위: §15 및 독립 v2.1 최종 명세가 현재 유효한 규범이다. §1~14의 역사적 기준은 보존하되 최신 점령/재생/실행 경계에 상충하는 내용은 §15로 대체한다. 아래는 1.0 당시 읽기 우선순위: §14 및 독립 최종 구현 명세가 현재 유효한 규범이다. §1~13은 이전 설계 기록으로 보존. 이전 0.4 기준: 사용자 확정 U01~U04 유지. §13이 §6/11/12의 시간·평가·탐색·실행 및 P01~P06 미확정 계약을 개정/확정한다. 이전 단계의 기록은 설계 근거 보존용으로 남겼으므로 상충 시 §13을 적용한다. F15의 신규 draft 제약은 §13.8 참조.

결정 상태: U=사용자가 명시적으로 확정한 방향/규칙, D=이번 설계에서 채택한 기준선(충돌 시 후속 단계에서 근거를 남겨 수정 가능), P=잠정 시험값 또는 세부 설계 미확정, F=기준 코드에서 확인한 사실. U는 사용자 승인 없이 바꾸지 않는다. D는 사용자 확정으로 가장하지 않는다.

| ID | 상태 | 결정 |
|---|---|---|
| U01 | U | 실제 구현은 Codex, 이 채팅은 상세 설계 및 누적 문서 유지. 구현 우선, 과밀한 검증 제외. |
| U02 | U | 실제 전투 턴마다 판단, 합리적 승리 추구, 단일 난이도, 전략적 필요가 있는 도약, 동일 규칙·공개 정보 제약. |
| U03 | U | 실제 게임의 맵 크기, 최대 함선 수 등 명시 데이터 참조. 함선 수 우위의 전투·전략적 가치를 고려. |
| U04 | U | 당시 거점 규칙 10/30/60초 및 강화/시작 거점 교전 중 실드 회복. 최신 main 적용 요청에 따라 현재 점령 시간은 F16/D31(§15)로 갱신; 당시 결정 기록 보존. |
| D01 | D | 기존 엔진 및 Utility/BASE/RISK의 핵심을 재사용하고 상위 성장 계획 및 통합 투자·작전 탐색을 도입. |
| D02 | D | 권위 규칙의 단일 원천, 순수 규칙 함수, 공개 관측 투영 및 불변 스냅샷 계약. |
| D03 | D | 구매 전 공통 기준 상태, 점수·자산 ID별 보존, 동일 계획 평가 기간. 전투력/수적 우위/성장 효과는 결과를 발생시키는 입력이지 독립 가산 보너스가 아님. |
| D04 | D | 단기 상세 전망과 장기 집계 전망을 시간상 연결. 빠른 후보 선별용 장기 근사와 최종 평가를 합산하지 않음. |
| D05 | D | 전장 전체의 3D 거점·함대 관계를 분석하되 고정된 전선 구획·고정 목표 병력 금지. |
| D06 | D | 구매·배정·명령·도약은 권위 API만 사용. 가상 계획과 실제 효과를 분리. |
| P01 | P | 단기 3턴, 장기 4~8턴 시작안, 자산 가중치 .6 및 위험 .4는 잠정. 2~4단계에서 최종 확정. |
| D07 | D | 작전 수요·시간별 고유 전력 배정. 안전 확장과 국지적 집중을 실제 결과로 비교. |
| D08 | D | 국지 유효 전력 Q는 선별만; 공유 coarse 피해·격침·회복·점령 상태로 장기 전망. |
| D09 | D | 양측의 합법적 미래 턴 대표 정책, 후속 점령/구매, 단기→장기 단일 시간축. |
| D10 | D | StrategicNeeds 및 ForceRequirement로 통합 작전·투자 후보 생성, 별도 전략 효용 가산 금지. |
| P02 | P | Coarse 간격 min(5초,T/6), 국지 선별 최대 2턴. |
| P03 | P | Ht=3턴, Hs=4~8턴(현재 약 6턴); 미래 정책 lookahead 최대 3턴 및 최대 2회 투자 수락. 4단계 재검토. |
| P04 | P | λ=.6, ρ=.4, 첫 3턴 할인 없음·이후 .9의 거듭제곱, Ψ=0 시작안. 4단계 확정. |
| D11 | D | 증원 배치 즉시 실제 fieldActive와 주력 교전 합류를 구분; 출현면·이동 중 기여는 실제 위치 기준. §12.1/12.7이 이전 합류 표현을 명확히 개정. |
| D12 | D | 모든 구매·배치·작전·도약을 B0에서 하나의 통합 계획으로 비교. 기존 자동 배치 및 고유 ID 회계 포함. |
| D13 | D | 전체 실제 거점·공개 적 저비용 분석, 역할별 대표 목표와 전술/공간 대안 생성. |
| D14 | D | 동시 참여 시간창과 기회비용을 반영한 공동 작전, 복수 함대 상한을 2개로 고정하지 않음. |
| D15 | D | 활성 전 함종 선별, 역할별 실제 패키지와 비지배 후보, 필요량·비용·슬롯·배치 기반 대표 수량, 복수 투자 및 예비 활용. |
| D16 | D | 도약은 일반 기동 대비 전략적으로 유효한 이동 대안, 잠금과 공정 공개 세션 보존. |
| P05 | P | 현재 턴 폭 3·최대 4라운드, 목표 대표 4·전술 2·함종 3, 신규 혼합 2종, 필요량 1.25배 대표 후보. 전체 예산 및 세부 선별은 4단계 재검토. |
| P06 | P | v1 작전 전환 15/도약 30점 시작안, 2턴 정체 판정, 최종 margin 및 탐색 예산은 4단계 확정. |
| D17 | D | 권위 틱/정산/도약 이벤트와 상세→집계 시간·상태 전달 계약 확정(§13.2~3). |
| D18 | D | 기존 상세 예측 재사용 및 공유 피해·격침·회복 집계, 해상도별 동일 규칙. |
| D19 | D | 미래 정책 후보 3개/두 투자 번들, 이벤트 기반 대표 근사, 양측 독립 공개 관측. 중첩 rollout 대체. |
| D20 | D | B0 공통 평가·할인·제한 잔존 및 종결 가치, 직접 승패와 장기 예측의 차등 비교, 공통 안정성 margin. |
| D21 | D | Screen→COARSE 제한 폭 탐색→DETAIL 재평가. 해상도 혼합 비교 금지. |
| D22 | D | 평가쌍 및 단계/후보별 결정론적 work budget, 미래 정책 포함, 안전 fallback. |
| F15 | F | 현재 플레이어 createEmptyFleet는 최초 배치 전 draft 1개로 제한. 복수 신규 동시 생성의 공정성 제약 확인. |
| D23 | D | 공정 공개/잠금 및 복수 투자·배치·명령 적용/부분 실패; 공통 draft 생성 제약 유지. 다수 신규는 공통 정책 허용 시에만. |
| D24 | D | 제한된 실제 턴 진단/적용 및 최소 대표 확인. P01~P06의 초기 구현값은 §13에서 확정(실측 최적값 아님). |

| D25 | D | 후보별 고정 work 상한을 soft target+stage 1/3 hard cap으로 개정; 전체 stage/pair quota 유지. |
| D26 | D | 미래 대표 정책과 승패 불확실성/시간 bin 및 margin의 최종 계약. |
| D27 | D | 공통 draft 제한, 실제 활성/합류 구분, 공개 적 정보와 세션 유지. |
| D28 | D | 모든 턴에 유효한 합법 fallback과 반복 실패 진단. |
| D29 | D | 독립 최종 명세에 v1 무장·기동 공식 및 현재 유효 계약 통합. |
| D30 | D | 구현 우선 및 필수 연결 책임, 최소 확인/실패 보고. |

> 최신 추가 결정 F16~F18 및 D31~D36은 §15.2에 기록. 이 기록이 이전 잠정·상충 내용을 대체한다.

## 1. 목표와 범위

v1.0은 주어진 전력의 가까운 미래 운용을 평가한다. v2.0은 경제 성장 → 전력 획득 → 추가 작전 가능성 → 수입·승리로 이어지는 인과 관계까지 비교한다. 사용자의 초기 거점 집중 플레이에서 점수·전력 차이로 쉽게 승리했다는 관찰은 개선 동기이며 통계적 성능 판정이 아니다. LC05 구매 편중은 구매 후보 압축 및 가상 함선 방향 누락과 관련될 수 있으나 실제 경기 로그 없이 패배 원인 비중을 단정하지 않는다.

승리 조건은 점수 잔고가 승리 기준에 도달하거나 상대 HOME 점령 완료. 함선 수, 보유율, 수입, 지출은 그 수단이다. 고정된 오프닝, 함종 구매 비율, 무조건 최대 보유, 무조건 본진 방어, AI 전용 자원/성능 보너스는 도입하지 않는다. 전투 중 플레이어 개입/수동 일시정지 복원, 전투 엔진 복제, 학습 AI, 전수 탐색, 기존 룰 재개편은 범위 밖. 이전에 제외한 현역 함선 자동 분할·재편성도 1차 v2 범위 밖으로 유지한다(기존 플레이어 기능은 보존). 필요한 병력 집중은 기존 함대 증원 및 복수 함대 협동으로 수행한다. 후속 필요성이 확인되면 별도 결정으로 재검토한다.

## 2. 기준 구현과 변경 책임

### 2.1 확인된 규칙과 최근 변경(F)

`game_rules.csv` 최신값: score_interval_sec=1, zone_income=1, home_base_income=2, home_owned_factor=.5, home_maximum_factor=.5, capture_normal_sec=10, capture_enhanced_sec=30, capture_home_sec=60, shield_regen_per_sec=5, enhanced_shield_multiplier=2, home_shield_multiplier=3, enhanced_combat_shield_efficiency=.5, home_combat_shield_efficiency=.5, home_hull_regen_per_sec=10, repair_delay_sec=5, max_owned=64, victory_score=10000. `CONFIG.dt=1/60`, `duration=30`, `COMMAND_GRID.spacing=2`, 명령 영역 x/z ±120, y ±50, 기동 영역 x/z ±160, y ±90. 현재 맵은 HOME 2, ENHANCED 4, NORMAL 5, 30³ AABB, 매 경기 생성. 시작 병력은 진영별 4척 LC01 함대 2개. 이 수치는 사례 설명/회귀 입력이지 AI 내 상수가 아니다.

최신 함종 CSV(D01/D02/D03/D04/D05/LC01~05)는 이미 이전 평가 당시와 달라졌다. 예를 들어 D04 가격 85, D05 실드 1000, 구축함 시각 배율은 최신 `ship-view.js`에서 2. 기존 1.5 배율 및 이전 가격·HP를 재사용하지 않는다. 가변 진형 간격도 반영됨(`formation.js`: `requiredFormationSpacing`). 실제 충돌 반경·포구 로컬 변환을 이용하며 배율을 다시 곱하지 않는다.

### 2.2 유지·개선·대체 범위(D01)

| 모듈/경로 | 유지할 책임 | v2 변경 책임 |
|---|---|---|
| `balance.js`, CSV | 검증·함종 제원·기동 파생값 | AI에 검증된 규칙 스냅샷 공급 |
| `scoring.js` | 실제 점령·수입·정비·승리 | 순수 공통 규칙의 단일 원천 및 공개 투영 |
| `simulation.js`, `main.js` | 턴 게이트, 선언/공개/잠금, 실제 명령 적용 | 복수 투자·작전 적용, 규칙 전달, 기억/진단 연결 |
| `economy.js`, `formation.js`, `navigation.js`, `tactics.js`, `hyperspace.js` | 권위 배치·기동·전술·도약 | 읽기 전용 설정 및 안전한 가상 배치/기동 자료 제공 |
| `ship-view.js`/무장 프로필 | 실제 모델 샘플 및 콜라이더 | 누락 처리·자세 일관성, 변경 데이터 캐시 갱신 |
| `enemy-ai.js:createProfiles` | 명목 화력/포각/기동 프로필 | 범위·공통 규칙·유효 데이터 보완 |
| `collectObservation`, `capturePublicFleets` | 공개 관측/기억 격리 | 공개 HUD 수입 및 소유 최대치, 실제 경과시간, 예비·대기·도약 구분 |
| `forecast` | 함선별 가상 피해·점령·정비·득점·도약 | 시간·규칙 동기화, 합류·전술·후속 행동, 종료 상태 출력 |
| `planEnemy` | 제한 탐색 및 작전 유형 | 상위 요구·복수 목표·전술·공동 배정에 의한 후보 생성, 공통 평가 |
| `planInvestment` | 구매하지 않기/예비/신규/증원 대안 | 단일 투자에서 전체 Plan의 복수 투자로 교체 |
| `compare` | 승패 우선 | 공통 기간과 성장 전망, 명시된 결과 유형 및 동률 처리 |
| 개발 진단 | 최근 턴 판단 기록 | 예측/실제 수입·병력·작전 차이, 단계별 탐색 예산 및 기각 이유 |

### 2.3 우선 해결할 코드상 문제

아래는 기준 커밋 정적 확인 결과(F)와 설계 해결 계약(D)이다. 실제 경기 영향은 미측정.

| ID | 관측된 문제 | 설계 계약 |
|---|---|---|
| B01 | `planInvestment` 가상 함선 객체에 rotation 없음. `aimFraction`은 누락 시 고정포 0, 포탑 대체값. `orientForTravel`도 누락 시 반환. | 실제 대상 함대의 초기 quaternion 및 위치를 읽기 전용 가상 배치에 적용. 신규 함대는 실제 생성 방향을 동일한 팩토리 계약에서 얻음. 이동/합류 중 자세 갱신. 모델 미확보와 자세 누락을 구분. |
| B02 | 투자 후보를 speed/price, 명목 DPS/price 등 1위 중심으로 제한, 상위 후보 일부만 평가. | 역할 기반 복수 후보, 현재 보유 상한·예산·필요 수·국지 전투력 및 기동 제약 반영. 3단계에서 정확한 생성/축소 규칙. |
| B03 | 단일 투자 결과, 신규 목표 한 곳, 후보 평가 최대 7개, 앞쪽 순서 의존. | 하나의 통합 계획에 복수 투자/작전, 각 행동의 누적 잔고·보유·배치·작전 상태 갱신, 전체 계획 비교. |
| B04 | 구매 후 가상 점수/자산을 forecast의 시작으로 다시 설정하고 `-cost*(1-assetWeight)` 별도 보정. 새 구매만의 단순 상황에서는 대수적으로 일치 가능하나 기존 예비의 자산 누락 및 후보별 기준 차이 문제. | 구매 이전 공통 B0로부터 모든 현금 흐름과 ID별 자산을 추적. 별도 비용 보정 제거. |
| B05 | 가까운 거점 2개, 위협 분류에 따라 전술 사전 결정. 경쟁 거점과 안전한 연속 확장 기회 누락 가능. | 전장 분석에서 전체 거점을 값싼 평가로 훑고 관련 후보만 정밀 평가. 동일 목표의 대표 전술 대안 비교. |
| B06 | 90초 동안 목표/구매 대체로 고정. | 턴 경계에서 양측 후속 정책의 가상 적용, 상세→집계 시간 분할. 구매/확장의 효과를 해당 시점 이후 반영. |
| B07 | 상대 RISK는 방어/본진 공략 중심, BASE도 거점 중복 배정 가능. | 공개 상태에 기반한 경쟁적 확장·성장 및 국지 전력 대응 정책. 실제 숨은 명령을 읽지 않음. |
| B08 | `zoneAnalysis` 중심점 ETA+45초 위협 기준. 이미 점령 범위 안인 함선과 도달/전투/점령 완료를 혼동. | AABB·함선 위치·가용 시점 기반 역할별 ETA, 조건부 마감시간. |
| B09 | 고정 30/90/37.6, 1초 득점 가정, 가상 배치 4/8 등 실제와 중복. | 공통 규칙 및 시간 이벤트, 실제 반경·진형 참조. AI 근사값은 별도 이름/의미/오차를 명시. |
| B10 | 상대 점수 변화로 수입·최대 거점 보유량 역산. 실제 HUD에는 활성/현재/최대 소유 및 수입 공개. | HUD와 같은 공개 투영을 읽고, 공개되지 않는 값은 추정·범위로 구분. 잔고 차이=수입이 아님. |
| B11 | `collectObservation`의 공개 스냅샷 누락 시 `state.fleets` fallback. 공개 적 포착 누락과 사망을 구분하지 않음. | 반드시 공개 필터/기억 경유, 누락시 UNKNOWN, 비공개 정보로 대체 금지. |
| B12 | 실제 진형 가변 간격과 가상 신규 배치 고정 2열·간격 계산 불일치. 증원 합류 ETA도 현재 위치에만 의존. | 실제 배치 기하를 분리 재사용; 이동하는 대상 함대의 합류 위치/시간 근사, 합류 전 화력 불인정. |
| B13 | 가상 승패 판정 시 1초 단위 동시점 이벤트, 점수·회복 순서/터미널 시간 근사. | 권위 이벤트 순서 공유, 정확한 룰과 근사 시점의 차이를 명시. 결과 발생 후 미래 행동 금지. |
| B14 | 작전 후보 `KEEP`의 이전 작전 ID/목표 정보 손실 및 완료/정체 판단이 새 명령과 섞일 가능성. | 이전 실제 적용 작전과 실제 관측 결과를 먼저 비교하고, 새 계획과 분리 기록. |

## 3. 공통 규칙 및 입력 계약(D02)

### 3.1 권위 원천

`RulesSnapshot`은 AI가 직접 CSV를 다시 로딩하지 않고, 게임 초기화 후 검증된 설정과 실제 맵/모델 정보를 어댑터에서 주입받는 읽기 전용 값 객체다. 실제 engine에서 값이 변경되면 동일한 값이 AI에 들어간다. 코드 이름은 책임 계약이며 최종 구현의 기존 함수명은 보존 가능. 명시된 규칙이 현재 여러 파일의 리터럴로 존재한다면 하나의 공통 export/순수 정책으로 추출하는 것이 구현 작업이다. AI 전용 복제 상수 추가 금지. 단순 설정 변경을 위한 엔진 전면 개편은 요구하지 않음.

| 그룹 | 현재 권위 원천 | 필수 필드/공통 동작 |
|---|---|---|
| clock | `simulation.CONFIG`, 실제 점수 틱/도약 시계 | fixedDt, turnSeconds, ticksPerTurn, scoreIntervalSec, scoreTickPhase, 절대/턴 기준 시간 |
| map | `BATTLEFIELD`, `MOVEMENT_BOUNDS`, `COMMAND_GRID`, `state.zones` | commandBounds, movementBounds, grid origin/spacing, 실제 AABB 목록·HOME/affinity, mapRevision/seed |
| economy | `SCORE_CONFIG`, `ECONOMY_CONFIG`, 검증된 balance | victoryScore, maxOwned, minNewFleetSize, purchasePrices, 활성 함종, 수입 계수, spawnSpacing/depth/radii 및 실제 배치 제약 |
| capture | `scoring.zoneCaptureSeconds` | 종류별 captureSec, 점령 자격/경합/감소/소유권/종료 판정 |
| recovery | `scoring.updateZones`의 회복 규칙 | shieldPerSec, enhanced/home multiplier, combat efficiencies, hullPerSec, repairDelay, 회복 자격 |
| movement | `balance.deriveManeuver`, `fleetManeuverLimits`, `directionalCruise`, `NAVIGATION_CONFIG` | 각 함종 속도/가감속/축·각속도 한계, 함대 제한 계수, 실제 이동/정착 정책 |
| formations | `FORMATION_SPACING_POLICY`, `FORMATION_CONFIG`, `SPACING_LEVELS`, `requiredFormationSpacing`, 슬롯 계산 | 함종별 반경, 간격 단계, 실제 진형의 형태·최소 간격·유효 공간 |
| tactics | `ENCOUNTER_CONFIG`, `COLUMN_STOP_CONFIG`, `tactics.js` | 전술별 교전 진입/이탈, 작전 회랑·정지·복귀·돌파 제약. 실제 규칙과 근사 안전 여유 구분 |
| jump | `advanceJumpClock`, `declareHyperspace`, 배치/귀환 정책 | 준비·출발·시각 도착·전장 활성화 이벤트, 허용 전술, 소유권/잠금, 팩션 수입 패널티 |
| weapons | balance.shipSpecs/mountsByShip, 모델 프로필/콜라이더 | 활성 ID, 가격, HP/실드, 무장 피해·주기·사거리·muzzle 수·고정/회전·포각/위치 |
| roster | `economy`, `roster`, 명령 검증 | 고유 ID 보유량 계산, 배정/최초 배치 가능 조건, 잠금/활성 자격 |

최초 배치 최소 4척은 현재 `economy.js`와 `command-draft.js`의 실제 검증과 동일해야 한다. 전투 손실로 1~3척이 된 기존 함대는 신규 배치 요건 적용 대상이 아니다. 기존 함대 단독 증원 가능. 대기/예비를 보유량에 포함하되 중복 ID 제거. 구매 가격·모델 사용 가능 여부·합류/배치 실패는 권위 API의 판정이 최종이다.

게임의 맵 생성기 자체가 모든 임의 맵 크기에서 유효하다는 보장은 없다. AI의 적응 범위는 유효하게 생성된 실제 전장과 설정이다. AI는 11개 거점·중심 대칭·초기 8척·64척·좌표 ±96을 전제로 하지 않는다.

### 3.2 순수 공통 계산 계약

다음 동작은 엔진과 AI가 동일한 정의/설정으로 호출할 수 있도록 분리한다. 실제 엔진의 상태 변이/공간 탐색 자체를 AI가 수행하는 것은 금지한다.

- captureDuration(zoneType,rules), captureStep(owner, claimant, progress, occupancy, eligibleContributors, dt,rules): 조건부 점령·감소·완료만 산출. 점령 속도는 함선 수에 무관. 단일 진영의 비충전 기여 함선이 존재하고 타 진영이 없을 때 새 소유권을 진행. 양쪽 존재 시 정지. 그 외 감소 dt/captureDuration. 다른 진영이 새로 점령을 시작하면 이전 claimant 진행도 초기화. 기존 소유권 유지. 결과는 [0,1]과 새 소유권. HOME 양측 동일 틱 완료 시 DRAW. 권위 점령 완료 허용오차 유지.
- incomeBreakdown(zones,team,peak,homeDisabled,rules): 활성 비HOME 수 N, 현재 소유 C, 최대 소유 M>=C. 한 정산의 점수 G = zoneIncome*N + (homeDisabled?0:homeBase+ownedFactor*C+peakFactor*M). 소유 비HOME에 적이 존재하면 해당 직접 수입만 중단. HOME 수입은 적 진입만으로 중단되지 않으며 도약 준비 턴 전체 중단. 현재 코드의 정산은 scoreInterval마다 G를 가산한다. 현재 interval=1이므로 G=초당 수입. interval 변경 시 AI는 실제 정산 이벤트를 따른다(실효 rate=G/interval); 게임이 초당 단가로 재정의되는 경우 권위 함수·HUD도 함께 변경해야 함. AI만 자의적으로 스케일하지 않는다.
- repairRates(shipTeam,zoneOwner,zoneAffinity,zoneType,enemyPresent,recentlyHit,active,charging,rules): 자기 소유 AABB 내 생존·활성·비충전 함선만. combat=enemyPresent OR elapsedSinceHit<repairDelay. 자기 강화 multiplier, 자기 HOME multiplier; 다른 귀속 강화는 일반. 전투 시 자기 강화/HOME만 지정 효율, 나머지 0. HOME 비전투만 hull. 잔여 HP/실드 상한 및 단일 거점 적용은 호출 측에서 수행. 거점 경합 중에도 방어 실드 회복. 실제와 동일한 소유권·시간 조건.
- jumpSchedule(turnSeconds,fixedDt,...)는 현재 출발 turnSeconds-10, 다음 턴 시각도착 5, 활성 7.6을 반환한다. 실제 값 변경 시 따라가며, 활성 시간은 시각적 도착과 구분. 현재 새 도약의 최초 활성 ETA=37.6초. 예측 1초 격자에서 필요한 경우 이벤트 시점 분할(예: 37.6~38), 최종 4단계에서 순서를 구체화한다.
- geometry/formation/placement: 현재 슬롯/반경에 근거한 부작용 없는 detached 계산 또는 동일 정책을 사용하는 기하 근사. Three.js 상태나 렌더링 생성/커밋을 계획 평가 중 실행하지 않는다. 불가능 판정 근거와 실제 배치 불확실성을 구분한다.

### 3.3 시간, 단위, 검증 및 버전

거리=월드 단위, 속도=거리/전투초, 시간=전투초(준비 UI 시간 제외), 점령=0~1, 통화=점수. 명령 격자는 실제 snapping API와 일치. HP/실드는 물리적 상태량, 자산 가치는 점수 환산. 피해는 발사 빈도 및 포구 수로 계산하되 발사 격자 양자화는 실제 프로필로 가능한 범위에서 고려. 전투초와 턴 인덱스, 예측 스텝·실제 틱을 혼동하지 않는다.

필수 규칙 누락/비유효 값은 오류로 기록하고 합법적 기존 명령 유지 또는 HOLD. 테스트 fixture도 명시 규칙을 제공. 프로덕션에서 누락한 규칙을 64,30,4,10000 등의 임의 기본값으로 가리지 않는다. 선택적 모델 샘플 누락은 명시적인 불확실성 및 보수적 근사로 처리할 수 있다. 규칙/맵/함종/모델 변경 시 profile, zone graph, route/forecast 캐시 무효화. 스냅샷 revision과 규칙 signature를 캐시 키에 포함. 엔진/AI 설정의 일치가 성능 검증의 선행 조건이 되지는 않지만, 불일치 자체는 수정할 구현 결함이다.

## 4. 정보 접근 및 전략 관측 계약

### 4.1 관측의 층위

| 분류 | 확정적으로 관측 가능 | 제한/추정 |
|---|---|---|
| 공통 규칙/맵 | 실제 맵, 거점 AABB/소유/귀속/점령 진행, 공개 점수 및 HUD 수입 | 숨은 미래 난수·명령 불가 |
| 자기 진영 | 생존/HP/실드/최근 피해/위치/자세/속도/편성·명령/대기·예비/도약·잔고 | 실제 배치 결과는 적용 전 확정 아님 |
| 상대 진영 | 공개 전장 함선 ID/함종/위치/자세, 공개 거점·점수·수입·최대 소유, 공개 도약 | HP·실드·최근 피해·명령·예비/대기·구매 계획 비공개. 실제 상대 보유량의 상한만 규칙에서 알 수 있음 |
| 미래 | 없음(확정 정보 아님) | BASE/RISK 가상 정책 및 결과, 신뢰도와 근거 기록 |

HUD `status-ui.js:updateStatus`가 양측 점수, `incomeForDisplay`의 활성/현재/최대 소유 및 수입 구성 값을 공개한다. 따라서 공개된 수입·최대 보유량을 점수 변화로 역산할 필요가 없다. 단, `incomeForDisplay`의 도약 공개 조건은 플레이어의 미공개 선언을 AI에 알려서는 안 된다. 공통 공개 투영에서 선언 전에는 이미 공개된 과거/정상 수입만, 선언·공개 후에는 공개 notice에 따른 패널티를 적용한다. HUD가 적 선언 공개 상태를 실제로 제대로 표시하는지도 별도 통합 시 확인한다(`public`과 `publicLocked` 플래그 차이를 무시하지 않음). 상대 점수 변화는 지출 포함 순변화로만 기록하고 실제 총수입과 혼동하지 않는다. 현재 보유량은 관측값과 추정값 분리. 상대 HP/실드는 초기 보수적으로 최대치 가정 유지, 2단계 이후 공개 근거만으로 개선 가능. 관측 누락은 격침 확인이 아니다. 공개 도약 기억은 타임스탬프와 신뢰도 포함.

### 4.2 TurnObservation 계약(논리적 구조)

```
TurnObservation
  turnId, simulationTime, phase, ruleRevision, observationRevision
  rules: RulesSnapshot
  map: commandBounds, movementBounds, grid, zones[]
  own: cash, publicIncome, peakOwned, fleets[], staged[], reserves[]
  opponent: publicCash, publicIncome, publicPeakOwned, visibleFleets[], knownJumpNotices[], unknowns[]
  history: previousPublicObservations, ownAppliedOperations, previousActualOutcomes
```

ZoneObservation: id/type/affinity/owner/min/max/center/captureFaction/progress/captureActive/occupancy/publicIncomeActive. 점령 조건의 증거를 제공하되 공개 범위를 넘지 않는다. FleetObservation: id/team, anchor 또는 관측 중심, active·charging·locked·draft 구분, 자기 명령·진형(상대는 공개되지 않으면 UNKNOWN), shipIds, 자기 속도/자세, 공개 위치 변화 기반 추정 속도. ShipObservation: id/type/team/position/rotation, own exact hp/shield/lastDamageTime, 공개 적은 추정치 및 unknown 표시. ReserveObservation: 고유 ID, type, assigned fleet/status; staged의 손상 상태는 보존. 공개 적 미관측 자산은 사실상 0으로 확정하지 않는다.

계획 기준 상태 B0는 해당 평가 세션에서 어떤 AI 구매도 적용하기 전의 공통 스냅샷이다. 한 평가 패스에서 후보마다 B0를 변경하지 않는다. 실제 턴 경계의 공개 함대 스냅샷을 사용하고, 플레이어의 현재 준비 단계 비공개 명령/편성을 읽지 않는다. 도약 공개 대응 패스는 새 공개 notice와 허용된 공개 값만 갱신할 수 있다. 이 경우 모든 대응 후보를 동일한 새 B0에서 비교하고 이전 패스 점수와 직접 비교하지 않는다. 자기 확정 도약은 잠금된 조건으로 포함. 구매는 최종 커밋에서만 실행. 동일 턴 재실행·중복 차감 금지. 수동 일시정지 제거 유지.

## 5. 전장 및 전략 상태 인식 모델(D05)

1단계에서는 계산에 필요한 사실 및 관계를 확정한다. 국지 전력비의 구체 산정, 목표 병력 수, 전략 후보 점수와 성장 정책은 2단계에서 이 계약을 기반으로 정의한다.

### 5.1 전장 기하와 기준 시간

AABB z의 최근접점 `q=clamp(p,z.min,z.max)`(축별). `dPointBox=|p-q|`. 두 AABB 간 축별 gap `g_k=max(0,minA_k-maxB_k,minB_k-maxA_k)`, 거리 `sqrt(sum g_k²)`. 점령에는 함선 중심이 포함되는 것이 기준(반경 포함 판정으로 대체 금지). 배치 및 이동 경계 검증에는 반경을 사용한다. 지휘 좌표는 commandBounds와 grid, 실제 함선 위치는 movementBounds를 사용. 경계 밖 현재 함선이 있다고 명령 목표도 그 위치로 설정하지 않는다.

각 함대에 대해 현재 구성의 방향별 속도, 가감속 및 자세/진형 전개를 고려해 travelETA 산출. 기존 v1.0 이동 근사를 재사용하되 실제 설정 참조. `ETA_entry`는 접근 경로에서 최초 적격 함선이 AABB에 진입하는 시간(각 함선 위치·가용 시간·경로 오프셋 반영). `ETA_presence`는 충전 함선도 물리적으로 점유 가능, `ETA_captureEntry`는 비충전 기여 함선만. `ETA_fire`는 예상 사거리/포각 충족 및 합류 후, `ETA_support`는 작전이 요구한 유효 참여 병력의 도달, `ETA_settle`은 진형 구축·정착, `ETA_repair`는 소유권/회복 자격 및 효율 조건. 전술별 접근 중단과 충돌의 세부 예측은 forecast가 수행. 계산된 ETA는 개입 없는 조건부 근사, 확정 보장 아님. 도달 불가=Infinity, 미관측=UNKNOWN 구분. `ETA_captureEntry=0`이어도 실제 경합 상태면 점령 완료 보장 아님.

규모 요약: dimensions=bounds.max-bounds.min, dHome=두 HOME 중심 거리(유효 HOME 쌍 없으면 오류/특수 맵 처리), vRef=활성 함종 순항 속도의 중앙값×권위 함대 순항 계수(기준 척도, 실제 함대 속도 아님), `mapTravelTurns=dHome/(vRef*turnSeconds)`. 거점 그래프의 모든 쌍에 3D 거리/대표 ETA를 제공. 노드는 현재 실제 거점, 엣지는 이동·지원 가능성 분석이지 통행 제한이 아니다. 거점 수가 늘어날 경우 근거리/후속 후보를 희소화하되 전체 노드에 대한 저비용 선별은 유지. 전장 크기를 확대했다고 목표 함대 수를 비례 증가시키지 않는다. 실제 거점 밀도 및 지원 시간을 통해 반영한다.

### 5.2 ZoneAnalysis

각 거점마다 아래 정보를 한 번 생성하고 이후 후보 생성에 제공한다.

| 필드 | 정의/책임 |
|---|---|
| owner/affinity/type | 현재 소유와 강화 귀속을 독립적으로 저장 |
| captureSec/remaining[team] | claimant=team이면 `(1-p)*captureSec`, 그 외 full. 이미 소유한 경우 재점령 필요 없음. contested이면 현재 진행 정지 표시 |
| presence[team], contributors[team] | 공개·자기 실제 위치에 근거. 충전은 점유만, off-field 제외 |
| earliestEntry[team] | 가용 병력의 ETA_entry/ETA_captureEntry 최솟값(현존하는 적격 함선 포함) |
| conditionalCaptureFinish[team] | earliestCaptureEntry + remaining(경합/방어가 없다는 가정, 이미 진행 중인 진영은 현재 progress 유지 가정). 상대가 점령 중이면 긴급 방어 마감의 하한 근사. 미래 감소/교전은 forecast에서 처리 |
| contestETA[team] | 진입해 점령을 중단시킬 수 있는 시점(격퇴와 구분) |
| localForceWindow[team] | 시간 구간별 도달/교전 가능 고유 함선·함대 집합. 구체 전력 산정 2단계 |
| supportRelations | 다른 거점/함대에서 지원할 시간·필요 전술 |
| economicDelta | 현 보유/활성/peak를 변경한 조건부 수입 차이. 실제 소유 완료와 단순 차단 구분 |
| repairProfile[team] | 소유·귀속 조건별 평시/교전 회복 가능률 |
| candidateTags | 안전 확장 후보, 경쟁, 소유 유지, 차단, 정비, HOME 위협 등(서로 배타적이지 않음) |

거점별 경제 차이는 순수 수입 함수 호출로 계산한다. 정상 중립 거점 점령 예시 `ΔG=zoneIncome+ownedFactor+peakFactor*ΔM`, 현재값으로 새로운 최대치 갱신이면 2/초. 상대의 소유 거점을 빼앗으면 상대 직접 수입/현재 보유 보너스도 감소하지만 과거 최대치는 유지. 적이 진입만 하면 직접 수입 차단(소유 보너스 유지). HOME의 점령은 승리 판정이지 일반 거점 수입으로 계산하지 않는다. 각 거점의 독립 delta를 전체 계획에서 합산하면 peak 및 경합 효과를 중복할 수 있으므로 후보 선별용이며, 실제 효용은 공유 가상 상태의 수입 정산만 이용한다.

안전/경쟁 태그는 고정 45초 대신 상대 도달 및 교전 가능 시간과 자기 진입+점령 완료, 지원 시점의 비교로 생성. 예: 자기 조건부 점령 완료가 관측 적의 최소 대응 ETA보다 빠르고 예상 사격/차단 위험이 낮으면 안전 후보. 반대면 경쟁 후보. 적 지원·도약·미확인 전력 때문에 확정 안전이라 부르지 않는다. 위협 마감이 임박하면 수적 열세여도 점령 방해/시간 확보가 유효할 수 있음. 2단계에서 구체 local force 및 위협 점수와 여유를 연결. 전술/선회 상태의 정밀 해석은 기존 전투 예측으로 위임.

### 5.3 FactionSummary 및 FleetSummary

FactionSummary: cash, currentIncomeBreakdown, active/owned/peak zone counts, normalIncome(no new jump), economicWinETA(static), assetCounts, visible/known/estimated force, cap/freeSlots, minAffordableType, cheapest deployable package cost, independentActiveFleetCount, reachableExpansionTargets, incomeGap, current/previous operation results, HOME conditional deadlines. 정적 경제승리 ETA = 남은 점수/(정상 실효 수입), 0 이하 수입이면 Infinity. 실제 구매/점령/도약/상대 승리는 이 정적 값에 포함되지 않음. 잔고만 비교하거나 병력만 비교하지 않는다.

보유 수=생존 현역(활성·도약 등)+staged+OWNED/ASSIGNED 예비의 고유 ID 합. ACTIVE reserve 레코드는 현역 ID와 중복 집계하지 않음. 상대 보유 수는 관측 하한+미확인 영역으로 표시; 실제 maxOwned는 상한. 군사력 집합은 `owned`, `fieldActive`, `captureEligible`, `fireEligible`, `availableBy(t,location)`으로 구분. CHARGING은 물리 점유/HP 피격 가능하지만 실드·공격·점령 기여·회복 불가. 비활성 도약/대기/예비는 현재 교전 및 점령 전력 아님. 각 시간·작전의 가용 집합은 고유 ID로 산출하고 같은 함선이 동시에 여러 전장에 배정되지 않는다.

FleetSummary: actual/estimated 구성, active/fire/capture 수, HP·실드 상태, 이동 한계/가용 시점, 유효 사거리·방향 프로필, 현 명령·작전, 진형/공간 요구, 대상별 ETA, 정비 필요, 지원 관계. 현재 전체 함대 수나 함선 수를 고정 목표로 설정하지 않으며, 2단계에서 확장과 집중의 균형을 산정. 같은 함선이 수리·방어·점령 등 여러 역할을 순차적으로 수행할 수 있으나 동시 중복 배정은 금지.

## 6. 공통 계획/예측/평가 구조(D03~D04)

### 6.1 계층 및 정보 책임

```
RulesSnapshot + TurnObservation(B0)
  -> BattlefieldAnalysis (기하/관계/전략 상태)
  -> StrategicNeeds + GrowthPolicies (2단계)
  -> IntegratedPlan candidates (3단계: 구매/예비/배정/작전/도약)
  -> cheap screening (거점/전력/장기 근사: 후보 축소만)
  -> BASE and RISK forecast (4단계: 같은 시간축 상세 + 집계 tail)
  -> terminal comparison + common utility
  -> legal commit / actual result memory
```

상위 전략은 하위 계획 후보를 생성할 요구·우선순위 및 미래 가상 정책을 제공한다. 별도의 전략 점수를 최종 전투 점수에 가산하지 않는다. 단기 전투 결과는 장기 상태의 초기조건이다. 최종 선택은 완전한 전체 계획 비교. 단기 예측이 불리한 모든 계획을 자동 탈락시키지 않으며 임박한 패배 및 불법 행동을 우선 차단. 경제·병력의 장기 효과를 평가할 후보 다양성 확보. 탐색 비용 상한에서 마지막 완전 평가된 유효 후보를 선택. 단계 4에서 예산 분배/결정론적 tie 확정.

IntegratedPlan 논리 구조: `baseRevision`, `currentOrders[fleetId]`, `investments[]`(purchase type/count/unique virtual IDs, assign reserve IDs, fleet creation/target), `jumpDeclarations[]`, `futurePolicy`(양측 가상 대응/확장/투자 정책의 버전), `constraints`(잠금/예산/가용 시간), `reasons`. 후보 안에서 신규 함대/함선 고유 virtual ID를 이용하며 같은 예비를 중복 사용하지 않음. 한 턴의 실제 적용 대상과 미래 가상 행동은 별도 자료 구조. 미래 구매를 현재 잔고로 미리 지출하거나 실제 명령으로 커밋하지 않는다.

### 6.2 시간 경계 및 전망 계약

공통 단기 기간 Ht=3*turnSeconds (현재 90초). 공통 전략 기간 Hs=K*turnSeconds. 단계 1 잠정 `K=clamp(ceil(mapTravelTurns+maxCaptureSec/turnSeconds+2),4,8)`; 현재 값에서 맵 기준 속도에 따라 약 6턴 전후. maxCaptureSec는 실제 맵 존재 거점 종류 중 최대값. 이는 전망 예산 및 전장 규모 대응의 시작안이며 2·4단계에서 시간/비용을 검토해 수정한다. 모든 후보는 같은 B0에서 같은 Ht,Hs를 사용하고, 후보의 유리한 기간을 개별 선택하지 않는다. 큰 맵의 장기 작전을 기간 초과라는 이유만으로 불가능 처리하지 않으며 종료 시 남은 목표 ETA/점령 상태를 보존한다.

[0,Ht]: 기존 함선별 경량 예측기, 현재 첫 턴 명령과 구매 반영. 다음 준비 단계(t=T,2T...)부터 양측 대표 가상 정책을 적용해 후속 점령/증원/구매를 전망. 모든 미래 주문을 중첩 탐색하지 않는다. 현재 선택한 명령은 실제로 해당 턴 동안만 유지되며 미래 정책은 재평가의 근사.

(Ht,Hs]: 상세 예측 종료 상태를 받아 집계 성장 모델로 이어서 계산. t=Ht 경계의 구매/정산/상태는 한쪽에서만 소유; 4단계에서 `[start,end)` 구간/경계 이벤트 순서 확정. 같은 구간의 수입·피해·구매를 두 모델에서 중복 합산하지 않는다. 최종 선택에 사용하는 것은 상세+tail의 연결 결과이며 전체 기간을 별도로 근사한 screening 점수와 합하지 않는다. 예측된 승패 발생 즉시 상태·시간 정지, tail/추가 구매/수입 없음.

BASE: 공개 관측과 대표적인 경쟁 확장·생산 및 전투 행동. RISK: 경제 확장에 적극적인 상대, 합리적인 위협 대응 및 보수적인 자기 교전 성과. 두 전망은 확률적 표본이나 상대의 실제 명령이 아님. 한 전망에서 같은 적 함대/자원을 여러 대응에 동시 사용하지 않음. 상대 미래 구매도 그 전망의 잔고·보유 상한·배치 및 합류 규칙 준수. RISK의 상대 유리함은 합법적인 정책 및 오차 보정으로 표현하고 AI/상대 특권은 부여하지 않는다. 구체 정책은 2·4단계.

ForecastResult: terminalStatus(WIN/LOSS/DRAW/ONGOING), terminalReason(HOME/SCORE/none), terminalTime, earlyStatus, checkpoints[] at turn boundaries, scores and income components, peak and zone state, asset state by ID/type/group, own/opponent active/available counts, pending arrival/reserve/deployment state, remaining objectives/ETA, expected losses, diagnostics and uncertainty. 기존 forecast의 `E,A,T,L`만 반환하는 방식에서 상태 전달 가능하도록 확장. terminalStatus와 ongoing을 내부 저장에서 구분한다. 집계 tail은 상세 상태와 자산/현금이 연속되도록 변환하고 불변 ID 또는 고유 그룹의 중복 없는 수량·가치를 유지한다.

### 6.3 통합 경제·자산 회계

공통 시작 B0의 진영별 cash S 및 자산 V, 모든 행동은 현재/미래의 실제 점수/자산 변화로 기록한다. 점수는 구매 가능 재화이자 승리 기준이므로 지출은 정확히 한 번 차감, 수입은 정산당 정확히 한 번 증가. 예비·도약·대기는 자산이지만 현재 화력은 아님. reserve 배정/배치는 소유 ID의 위치/상태 변경이지 구매 또는 신규 자산 창출이 아님. 실제 staged 함선의 HP/실드 손상을 초기화하지 않는다. 구매 후 배치 실패 시 구매한 예비 유지, 환불/유실 가정 금지. 예측 전용 새 ID와 실제 ID 대응은 최종 적용 단계에만 생성.

초기 자산 평가 함수(v1.0 유지 후보): `V_i = price_i*(.35+.50*h+.15*s)` for alive, `h=hp/maxHp`, `s=shield/maxShield` 제한 [0,1]. maxShield=0이면 .15를 hull 비중에 합산. destroyed=0. 완전한 예비=price, 손상 staged 실제 값. 가격은 자산 대체 비용의 근사이지 전투력의 직접 척도가 아니다. 자산 가중치 λ=.6은 P01. 구매하지 않는 경우와 구매하는 경우를 같은 기준으로 비교. 예: 120점 구매 후 생존한 4척이 모두 완전하면 초기 변화 E=-120,A=+120, λ=.6에서 U=-48(수입/작전 효과 제외). 이미 보유 예비 4척의 배정은 E=0,A=0; 전장 가용성 개선은 미래 결과로만 반영. 배치 실패한 완전 예비는 자산에 남지만 전장 전력으로 계산하지 않음.

### 6.4 평가식의 기본 계약(세부 계수는 2·4단계)

각 전망 s의 전투 턴별 현금 및 자산 격차 변화를 사용한다. `D_S=S_AI-S_player`, `D_V=V_AI-V_player`. `ΔD_{*,k}`는 공통 B0부터 이어진 구간 k의 종료-시작 차이. 구매는 해당 구간 시작 이벤트에 귀속하며 종료 이후 구매는 없음.

`U_s = sum_k d_k*(ΔD_S,k + λ*ΔD_V,k) + d_end*Ψ_s`

- `d_k`는 동일한 기간의 미래 할인(초기 D 계약: 단기=1, 장기 0<d≤1 단조 비증가; 구체 함수는 4단계, 할인 없음도 비교 가능). 단계 경계 중복 금지. λ 및 할인은 전투력/승패 자체의 보정이 아니라 일반 효용 단위 변환.
- `Ψ_s`는 Hs 이후 잔존 기회 가치가 필요할 때만 사용하는 제한된 보정. 예: 종료 시점 남은 실제 점령·도달 시간과 지원 가능성에 근거한 단기 continuation value. Hs 내부의 수입·자산·회복·후속 구매를 다시 가산하지 않는다. terminal이면 0. 2·4단계에서 정의되지 않거나 중복 가능하면 0. 이전 v1.0 고정 T=15초/±60, L=진척 가산은 자동 승계하지 않는다. 같은 기간의 장기 전망으로 대체. 작전 접근 진척이 과소평가될 위험은 추후 검토.
- `U = U_BASE - ρ*max(0,U_BASE-U_RISK)` (초기 ρ=.4, 잠정). 위험 전망을 실제 발생 확률로 해석하지 않음.
- 수적 우위, 국지 DPS/EHP, 목표 필요 수, 보유율, 잠재 수입, 점령 태그, 투자 회수 기간은 후보 생성 및 가상 결과의 입력. 결과로 이미 반영된 값을 또 보너스로 가산하지 않는다. 함선 수의 비선형 가치는 먼저 상대를 격침해 이후 유효 화력을 줄이고 독립 작전 기회를 늘리는 인과 관계로 반영. 란체스터형 모델은 2단계의 저비용 선별/필요 전력 근사 후보이며 실제 전투 결과의 대체물이 아니다.

승패 비교는 일반 효용보다 우선. 1) 합법성/완전한 평가 2) 첫 실제 턴의 두 전망 중 최악 결과 개선 3) 공통 Hs까지의 두 전망 중 최악 결과 개선 4) BASE 결과 개선 5) 양 전망 패배가 불가피하면 가장 이른 패배 지연, 양 전망 승리가 예상되면 늦은 승리 시점 단축 6) 일반 효용 7) 작전 유지/낮은 지출/안정 ID 동률. 결과 순위 기본 +1/0/-1은 유지하되 DRAW와 ONGOING은 자료상 구분하고 실제 비교에서의 추가 처리(안전한 무승부 vs 미종료, terminal 간 서로 다른 기간의 U 비교)는 4단계 확정. 임박한 승패 개선에서는 작전 전환 여유 면제. 변경 비용은 실제 이동/재정렬 시간에 반영, 별도 안정성 기준을 사용하더라도 동일 기동 비용 재차감 금지. 예측 결과는 실제 승리 보장 아님.

## 7. 예외 처리, 성능 및 진단의 공통 계약

- 관측/규칙이 불완전하면 원인 기록, 허용 가능한 최신 공통 스냅샷 또는 합법적 기존 명령 유지. 이미 잠금된 도약을 임의 취소하지 않음. 새로운 구매는 필수 규칙 및 합법성 확인 전 실행 금지.
- 보유 상한에 도달했다면 신규 구매 후보 제외, 기존 예비 배정·기동·정비 등 합법적 행동은 가능. 현역 전멸과 배치 대기 상태 구분, 최소 편성분의 적법한 축적/재건 대안 유지. 잔고 부족에서 음수 잔고나 미래 소득 선지출 금지.
- 후보 평가의 부작용 금지: 실제 객체·Three.js scene·무장·로스터·점수 변이 없음. 공유 프로필 불변. 예측 중 탐색 예산 소진시 완전한 BASE/RISK 쌍만 비교, 마지막 완전 평가된 합법 계획 사용. 대규모 함대에서도 모든 함대가 최소 후보 검토 기회를 갖게 하며 구매/공동/도약/일반 작전에 예산 예약. 구체 상한은 4단계.
- 진단: 기준 커밋/룰 signature, 관측·추정 구분, 계획별 구매/수입/자산 차이, 전력 요구 및 도달 시간, 선택/기각 근거, 실제 명령·배치 결과, 예측 대비 실제 다음 턴 수입/자산/점령, 계산량. 최근 턴 제한 저장 유지. 검증은 대표 경로만, 실측 품질은 사용자 플레이 이후 개선.

## 8. 1단계 설계 검산 및 후속 작업 계약

아래는 계산 계약의 논리 확인 예시이며 코드 테스트가 아니다.

| 예시 | 기대 |
|---|---|
| maxOwned 64→128 | 상한 참조값/가용 슬롯 변경. 무조건 128척 구매하지 않음 |
| 일반 점령 10→20 | 진행/감소, 점령 ETA, 경제 발생 시점 함께 변화 |
| HOME 60초 중 30초 진행 | p=.5, 단독 점령 유지 시 30초 남음; 양측 존재 정지; 기여 없는 비경합 30초면 0 |
| 자기 강화 소유, 실드 손상, 적 거점 진입 | 현재 규칙 5/s 회복, 일반/타귀속 강화 0/s, 소유권 유지·직접 수입 중단 |
| 동일 거점에 1척과 8척 | 점령 속도 동일. 교전/점유 유지 능력만 달라짐 |
| 배치 전 4척 예비 배정 | 소유 수/자산/잔고 동일. 실제 배치 후 가용 전력 증가 |
| 실제 격침 vs 공개 적 누락 | 자기 확정 손실과 상대 미관측을 구분 |
| 유효 맵 이동거리 2배 | 기준 전략 시간/지원·확장 ETA 변동. 명령 범위와 기동 범위는 실제 값 사용 |
| 미래 구매 120점 | 준비 단계에 지출 1회, 해당 자산 1회, 배치/합류 이후 전력 |
| 상세 종료→장기 시작 | 점수·자산·거점 소유 및 pending 이벤트 보존. 같은 수입 기간 재계산 금지 |

2단계 필수 산출물(§11에서 구체화 완료): (a) 국지적 유효 병력/화력과 수적 우위의 값싼 선별 모델, (b) 작전별 필요 병력 및 함대 수 산정(중복 없는 시간별 할당), (c) 경제·병력 성장의 집계 상태와 미래 정책, (d) 전략 horizon 및 불확실성/상대 경쟁 확장·재투자 방식, (e) 상위 전략 요구 출력 자료와 유효 목표/수요 도출식. 이 모델이 통합 평가의 입력 및 tail이 되는 방식을 정의. 새 독립 효용 보너스 금지. 3단계는 이에 따른 역할별 구매·복수 투자·작전/도약 후보/검색을 구체화. 4단계에서 이벤트 순서·전체 효용·탐색 예산 및 실행 계약을 확정. 5단계에서 독립 구현 명세와 최소 검증 프롬프트 작성.

미확정 사항(P, 0.1 기록): §11에서 전략 horizon·집계 소모·필요 병력·미래 구매 정책·할인 초기안을 구체화했다. 최종 terminal 비교, 평가 예산, 실제 구매 후보 및 종료 조건, 공개 HUD 도약 동기화는 3~4단계 책임으로 남는다.

## 9. 근거 및 한계

기준 SHA `8d278423e13edd4cfeb70b0ef9aefaf52f369019`. 다음 링크는 동일 커밋의 자료이며, 본 설계에서 코드 및 문서의 관련 부분을 직접 확인했다.

- [game_rules.csv](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/data/balance/game_rules.csv), [ships.csv](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/data/balance/ships.csv)
- [enemy-ai.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/enemy-ai.js): 관측 14~20, 이동/거점 22~28, forecast 43~59, compare 61, planEnemy 62~84, planInvestment 87~103.
- [simulation.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/simulation.js): 24~45 전장/시간, 84 밸런스, 95~105 도약, 143~165 경제/AI 적용, 178~188 이동 제한.
- [scoring.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/scoring.js) 9~26, [status-ui.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/status-ui.js) 35~37 공개 수입.
- [economy.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/economy.js), [formation.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/formation.js), [balance.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/balance.js), [hyperspace.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/hyperspace.js), [tactics.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/tactics.js), [ship-view.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/ship-view.js).
- [v1.0 구현 명세](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/docs/design/fleet-doctrine-enemy-ai-implementation-spec-v1.0.md) §7 등, [구현 추적](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/docs/design/fleet-doctrine-enemy-ai-progress.md).

기존 유사 사례 조사에서 도출한 경제 확장/생산 계획, 규모 적응, 수적 우위 선별 원칙을 사용했으나 이 단계에서 새로운 외부 연구 검증은 하지 않았다. 실제 플레이 로그, 예측 정확도, 성능, 배치 실패 빈도, 승률 미측정. 기준 커밋 추적 문서에 기존 회귀 실패 및 AI 구매/도약 실행 미검증이 기재되어 있다. 이를 전체 기능 미구현으로 단정하지 않는다. 본 문서의 신규 데이터 계약과 함수 이름은 구현 지시를 위한 논리 설계이며 실제 코드에 존재한다고 주장하지 않는다.

## 10. 변경 기록

- 1.0 (2026-12-02): 5단계 완료. §14 및 D25~D30 추가, 전체 설계 충돌 정리. 독립 구현 명세 및 Codex 프롬프트 생성. 실제 코드 구현/검증 없음.

- 0.4 (2026-12-02): 4단계 완료. §13 및 D17~D24/F15 추가. 실제 엔진 이벤트·공개·배치 경로 재검토, 미래 정책의 중첩 전망 제거, 승패 비교/잔존 가치/공통 회계 및 계산 예산 확정. 실제 플레이어 draft 제한 발견에 따라 동시 복수 신규는 공통 허용 조건부(현행 유지). 기존 단계 기록 보존, §13 우선. 구현·실측 없음.

- 0.3 (2026-12-02): 3단계 완료. 기준 커밋 유지 확인, 공식 사례 재검토. D11~D16/P05~P06, §12 추가. 기존 증원은 실제 배치 즉시 전장 활성이나 국지 합류와 구분한다는 계약 보완. 자동 배치·복수 투자/작전/전술·공동 배정·함종/수량·가상 배치·탐색·도약·기억의 계약 정의. 구현 및 성능 검증 없음.

- 0.2 (2026-12-02): 2단계 완료. 최신 커밋 유지 확인, 유사 사례 재검토. D07~D10 및 P02~P04 추가. §11에서 국지 교전/수요/경제 및 성장 정책 상세화. §8의 미확정 사항 갱신. 기존 공통 평가 계약은 유지. 구현하지 않음.
- 0.1 (2026-12-02): 1단계 완료. 최신 거점 룰 적용 확인, 공통 권위 규칙/공개 관측/전장 관계/평가 기준/시간 분할/공통 회계 확정 기준선. 신규 결정 및 잠정값 기록. 2단계 이후 내용 미설계.

## 11. 2단계 — 전략·경제·전력 성장 모델 (revision 0.2)

### 11.1 재검토 결과 및 설계 방향

기준 커밋 재조회 결과 `8d278423e13edd4cfeb70b0ef9aefaf52f369019` 유지. §2~8의 게임 규칙, 공개 관측, 공통 회계 및 계층 책임을 유지한다. 이 절은 §8의 2단계 미확정 사항을 구체화하며 충돌 시 §11과 변경 기록의 명시적 개정이 우선한다. 사용자 확정 U01~U04 변경 없음.

| 사례 및 확인한 근거 | 채택 | 채택하지 않는 것 |
|---|---|---|
| Wesnoth Experimental AI: 모집 시 맵 크기·마을 점령에 따른 미래 수입, 현재/잠재 상대 병종 고려; 지나친 마을 선호의 한계도 기술. 기본 AI 모집 문서는 맵의 주요 교전 위치와 병종별 상대 전투 효율 분석을 설명. | 역할별 모집, 확장 수입 및 교전 위치, 현재/미래 병력 균형 | 고정 모집 비율, 마을 점령 우선 강제, 임의 랜덤성 |
| Churchill & Buro (2011): 자원·선행조건을 만족하는 목표 병력 생산 순서 계획. 목표 자체는 연구의 입력임. | 필요한 병력을 먼저 추정하고 제약 아래 생산 대안 생성 | StarCraft 생산시설/일꾼/기술 트리, 목표 자체의 최적화까지 논문이 입증했다고 주장 |
| Petra AttackManager: 현재 인구와 최대 인구를 공격 계획 생성 제한에 사용(소스 338~342행). | 실제 maxOwned·현재 가용 전력·작전 수의 관계 | Petra의 인구 수치, 고정 공격 유형/성향 직접 복제 |
| Stanescu, Barriga & Buro (2015): 란체스터 기반의 빠른 소모 예측, 손상 병력 및 이종 병력, 경험 데이터에 의한 계수 학습. | 수적 우위의 비선형적 효과를 값싼 후보 선별에서 고려하고 잔존 병력 추정 | 논문의 학습 계수, StarCraft에 맞춘 소모 지수, 제곱 전력 보너스, 실제 승률로 해석 |

참고 자료(직접 다시 확인): [Wesnoth Experimental AI](https://wiki.wesnoth.org/Experimental_AI) Recruitment/Villages, [AI Recruitment](https://wiki.wesnoth.org/AI_Recruitment) Map/Combat Analysis, [Churchill & Buro 2011](https://ojs.aaai.org/index.php/AIIDE/article/download/12435/12294/15963), [Petra attackManager.js](https://docs.wildfiregames.com/javascript/petra/attackManager.js.html), [Stanescu et al. 2015](https://ojs.aaai.org/index.php/AIIDE/article/download/12780/12628/16297). 연구의 추상적 원리를 차용하며 Fleet Doctrine에 대한 성능 검증 근거는 아님.

**D07:** 상위 전략 모델은 고정 오프닝·단일 전략 상태를 선택하는 것이 아니라 실제 시간·공간의 작전 수요와 자원 부족을 산출한다. 전력은 전장 전체의 숫자와 국지적 동시 참여 능력을 함께 본다. 안전한 거점은 최소 필요 전력으로 확보하고, 교전이 예상되면 충분한 공동 전력을 준비한다. 점령 뒤 주둔 의무를 가정하지 않는다(소유권 지속). 재투자는 미래 점수와 잔존 병력을 함께 평가한다.

### 11.2 전력 모델: 네 가지 수량과 교전 기여

각 진영에 대해 `N_owned`(보유 고유 ID), `N_active`(물리 참여), `N_ready`(공격·점령 가능한 비충전), `N_local(op,t)`(해당 작전에 지정되어 시각 t까지 합류하고 실제 교전에 기여할 수 있는 병력)을 별도 보관한다. `N_fire`, `N_exposed`, `N_capture`, `N_repair`는 같은 ID 집합의 다른 투영이며 합산하지 않는다. 전체 보유량과 현재 가용량, 작전별 최대 가능량 및 실제 할당량을 분리한다. 작전 후보별 최대 가능량을 합산해서 팩션 전력으로 간주하지 않는다. 상대의 보유량은 관측 하한과 상한(maxOwned), 공개 도약 및 추정 상태를 분리한다. 증거 없는 비공개 예비를 실전 전력으로 만들지 않는다.

**국지 교전 문맥 `ContactContext`:** operationId, target (zone/visible fleet), candidate route/formation, engagement start/end, targetable positions or representative locations, each team's arrival schedule, ownership/affinity and enemy presence, scenario. `LocalForce`는 ID별 availableAt, etaFire, etaPresence, etaCapture, etaLeave, current hp/shield, dps profiles, firing eligibility, expected recovery, spatial feasibility를 가진다. `ETA_fire`는 최대 사거리 접근 시점과 다르다. 사거리 안에 실제 유효 무장이 있는 경우에만 사격 가능으로 처리. 상대 방향/포각 불확실성은 명시. 시간이 지나 적이 합류·철수하거나 전력 손실로 전선이 바뀌면 다시 산출. 모든 시간은 시뮬레이션 전투초.

유효 화력 산정은 §2.3 및 v1.0의 무장 모델 재사용. 무장 mount m에서 대상 j에 대한 대략 화력 `D_mj = nominalDPS_m * rangeGate_mj * arcFraction_mj * clearFraction_mj * u_s`. 각 gate/fraction은 실제 포구 위치·사거리·포각·진형/차폐의 근사로 구하고 [0,1] 범위; 고정포는 실제 방향 기반. `u_s`는 남은 명중/가동 불확실성(기존 BASE .65, RISK AI .45/상대 .85 잠정), 이미 반영한 차폐/사거리와 같은 원인을 다시 할인하지 않음. 한 mount는 한 대상에 대해 한 번만 합산. 초기 빠른 선별에서는 대표 목표 방향/거리 및 최대 유효 대상 하나를 선택하고, 상세 예측기는 실제 함선별 후보로 재평가. `D_A→B = sum_m D_m,target`; `E_A = sum_{i∈exposed} (HP_i+usableShield_i)` (charging이면 shield=0). 공격할 수 없는 함선도 실제 표적이 될 경우 E에 포함. 전투 피해로 HP/실드가 낮아져도 생존 중 명목 DPS를 HP비율로 줄이지 않음. 함대 이동 속도는 실제 기동 정책(느린 함선의 제약 포함).

**저비용 국지 전력 비교:** `Q_A = (D_A→B * E_A)/(D_B→A * E_B)` when both sides have positive D,E. 동일 성능의 병력 n_A,n_B가 동시 교전하는 이상화에서는 Q=(n_A/n_B)^2. Q는 란체스터 제곱형 전력 척도에 해당하는 선별 지표이며, 혼합 함종·사거리 차이·회복·차폐·시간 분리에서 정확한 잔존 병력 공식이 아니다. `Tkill_A = E_B/D_A`, `Tkill_B = E_A/D_B`는 현재 화력 유지 시의 대략 소진 시간이며 전투 종료 예측이 아님. 양쪽 D=0이면 NO_CONTACT/NO_FIRE, 한쪽만 0이면 UNANSWERED_FIRE(현재 문맥), 표적 없음은 EMPTY; Infinity/0 분기 명시, 분모 epsilon으로 가짜 전력비를 만들지 않음. Q=1은 충분 전력의 강제 경계가 아님. Q는 후보 순위·필요 병력 탐색 방향을 돕고 실제 작전의 성공 조건은 §11.3~4에서 검토. Q를 최종 효용 U에 더하지 않음.

수적 우위의 효과는 적 조기 격침→이후 D 감소, 합류한 병력의 동시 화력, 자산 보존, 더 많은 독립 작전에서 나타난다. 함선 수 비율 자체로 공격을 승인하지 않으며 `N^2` 가산, 숫자 열세 일괄 금지, 함대 EHP를 모든 곳에 중복 사용 금지. 예: 동일 8척 대 6척의 Q=1.78, 4척씩 순차 교전하면 첫 4 대 6의 Q=.44; 두 번째 4척의 전력은 실제 합류 이후에만 반영. 정비는 함선 단위 실드/체력 변화를 처리하고 전체 총 회복량을 무조건 DPS에서 빼지 않는다.

### 11.3 집계 소모 모델 (저비용 선별 및 전략 tail 공통)

**D08:** 별도 학습된 전력 점수나 정밀 전투 엔진을 만들지 않는다. 상세 forecast의 종료 상태를 그대로 받아, 국지 접촉·함선 손실·점령·회복·합류를 단순화한 `CoarseAdvance`를 공유한다. 후보 선별의 짧은 가상 계산과 장기 tail은 같은 근사 원리를 사용하되 선별값을 최종 U에 합산하지 않는다. 초기 coarse 간격 `δmax=min(5s,T_turn/6)`은 AI 시험값(P02). 경계 이벤트(준비 턴, 정산, 도약 활성/이탈, 알려진 합류, 경로 진입·이탈, 점령 완료)까지의 시간으로 분할한다. 정산만 발생하는 경계는 동일한 전투 화력을 재계산할 필요 없이 현 상태를 진행할 수 있음; 4단계에서 이벤트 스케줄과 예산 확정. 유효 D 재계산은 접촉·합류·격침·대상/자세 변화 또는 coarse 갱신 시점. 현재 1초 정산이더라도 매번 무장 전체를 계산할 필요 없음.

`GrowthState`는 각 함대의 대표 anchor, 유효 이동 경로/목표/진형, 함선 ID/type별 HP·shield·active/charging/pending, local position offset(단순 진형 근사), 속도/방향, own/estimated 구분, availability, 최근 피해 시점, 가상 orders 및 commitments를 보존한다. 장기 tail에서 매 함선의 실제 조향/충돌을 복제하지 않고 함대 위치+대표 오프셋과 접촉 집합으로 이동·점유를 근사. 같은 집계 그룹 안에서 동일 함종을 묶어 계산을 캐시할 수 있지만 ID별 자산·손실·회복·가용 상태 보존. 64/128 등 보유 수가 바뀌어도 같은 모델. 공개 적의 추정 건강 상태는 전망 내부에서만 갱신.

한 coarse 전투 구간 [t,t+δ)의 절차:
1. 이동/가용 이벤트를 반영하고 함대별 대표 경로, 실제 거점 AABB와 함선 중심 또는 대표 오프셋으로 접촉/점유 후보를 계산. 합류 예정 함선은 시각 이전에 화력·회복·점령에 미포함. 예측 위치를 임의 teleport하지 않음. 도약은 기존 규칙 이벤트만 예외.
2. 가능한 적 함대/표적 집합을 공간·사거리로 축소. 동일 함선은 한 순간 한 위치에만 존재. 하나의 함대가 여러 접촉에 걸쳐도 각 mount에 하나의 대상만 배정하고, 방어/공격 그룹 간 중복 피해 금지. 전술적으로 교전 지역이 겹치면 공유 표적/피해 원장을 사용.
3. 발사 가능 mount의 D를 대표 방향/거리·차폐 조건으로 산출. 후보 표적 중 현재 usable EHP가 낮은 적격 대상(동률: 거리, ID)을 우선하되 이미 배정된 피해 예산을 고려하여 초과 피해를 줄인다. 한 mount의 구간 피해 `D*δ`를 한 대상에 배정, 예상 격침을 채우면 다른 mount가 다음 대상에 배정 가능. 최종 피해량을 일괄 적용하여 동일 구간의 상대 화력을 먼저 제거하는 순서 편향 방지. 발사 도중 재조준/피해 초과는 이 근사의 한계; 필요한 경우 다음 갱신에서 재선정. 피해를 초과하여 다른 표적에 자동 전가하지 않는다.
4. 실드 우선 피해, 초과 피해 HP 적용. charging은 HP 직접 피해. HP≤0인 함선 제거(전장 가용 및 보유·자산 감소), 다음 구간 D 재계산. 남은 HP 비례로 화력 자체를 할인하지 않는다. 양측 피해는 동일 snapshot에서 산출. 상세 전투 엔진의 실제 발사/무장 타이밍은 재현하지 않음.
5. §3.2의 공통 captureStep/incomeBreakdown/repairRates로 점령·회복·수입을 계산. 점령 전진에 필요한 조건은 적격 기여 함선 하나 이상 및 적 없음. 적 presence로 경합 정지, 소유권 유지, 직접 수입 차단. 교전 중 자기 강화 5/s, 자기 HOME 7.5/s는 현재 읽은 규칙에서 계산하며 개별 손실 실드만 회복. 피격 후 지연과 HOME 비전투 체력 회복 준수. 점령 완료 및 HOME 승리, 정산 승리 발생 시 즉시 종료; 이벤트 순서 최종 4단계. 한 coarse interval 내 위치/피해 변화 순서에 따른 오차는 기록. 직접 정밀 전투가 필요한 후보는 상세 forecast에서 평가.

선별용 `EstimateEngagement(context,forceSet,window)`는 이 규칙의 제한된 지역·구간 적용으로 결과 `own/opp survivingIds`, `remainingHP/shield`, `fireEligible`, `lossValue`, `firstPresence`, `firstClear`, `captureProgress/finish`, `timeBlocked`, `uncertain` 반환. 최대 윈도우는 해당 작전이 평가 기간 내 필요로 하는 시간(공격/점령이면 진입~완료 및 보유 안정 시점, 방해/방어면 마감까지), 초기 국지 전투 상세화는 최대 2턴의 coarse 계산(P02); 그 이상의 장거리/장기 작전은 UNRESOLVED로 표시하고 배제하지 않는다. 란체스터 Q는 이 함수 호출 후보를 줄이는 지표. 격침 결과를 확정 승률로 변환하지 않음. 가상 작전 선별에서 얻은 손실값은 최종 평가가 아닌 후보 생성 입력; 실제 계획 전체 공유 상태를 다시 예측한다.

### 11.4 작전 수요와 필요 병력 산정

`OperationDemand` = id, kind, targetId, validWindow, deadline, minimumPresence, requiredCapture/clear/hold conditions, existingCommittedFleetIds, eligibleFleetIds/eta, localOpponent(BASE/RISK), expectedCompletion, replacement needs, representativeRequirements[], opportunityClass, uncertainty, priorityReason. 함대/함선 요구량은 임무와 시간 구간을 동반한다. 현역 함대를 AI가 임의 분할하지 않음(§1). 새 함대의 최소 편성 n_min은 RulesSnapshot, 기존 생존 함대는 n_min 미만도 사용 가능.

| 수요 종류 | 완료/충족 조건(선별 근사) | 병력 요구의 원칙 |
|---|---|---|
| SAFE_EXPAND | 접근 후 연속 captureSec 충족, 적 방해 전 완료, 계획된 이후 지원/재배치 가능 | 점령 자체는 1척; 유효 기존 함대 1개 또는 신규 최소 편성. 안전하다고 추가 4/8척을 무조건 요구하지 않음 |
| CONTEST/INTERDICT | 마감까지 적 거점 진입 또는 사격으로 적격 점령 중단, 필요 기간 동안 생존/직접 수입 차단 | 최소 적격/물리 점유 병력; 정면 승리 불필요. 기대 소모와 시간 확보의 가치를 후속 전망에서 계산 |
| FRONT_ATTACK/CAPTURE | 목표 지역의 상대 점유를 제거, 적격 병력 잔존, 점령 완료까지 지속 가능 | 해당 지역에 동시에 사격·점령할 전력 및 적 증원 고려 |
| DEFEND | 적 점령 마감 전에 경합/격퇴, 이후 위협 해소 또는 다음 대응까지 유지 | 소유 강화/HOME 정비 효과와 지원 도착 고려. 단순 소유라는 이유로 상시 주둔 강제 금지 |
| SUPPORT | 기존 작전의 필요 전력·동시 도착 시점을 개선 | 수적 열세 해소, 합류 전 취약한 단독 교전 피하기 |
| REPAIR/RETREAT | 적격 회복 공간에 도달하여 생존, 수리 후 다시 작전 가능 | 손상 병력과 위협에 따라 별도 필요. 기존 병력을 무조건 제거하거나 추가 생산으로 대체하지 않음 |
| HOME_ASSAULT | 상대 HOME에서 장기 점령 시간 동안 적격/무경합 유지, 상대 증원·점수승리 시한 고려 | 최소 1척의 형식 조건과 실제 지속 공략 필요 전력은 구분; 60초 현재 설정은 읽어서 계산 |
| REBUILD | 기존 예비 활용 또는 적법 신규 최소 편성 배치 후 작전 재개 | 무병력/현역 부재에서 배치 가능한 첫 함대 확보, 현금이 부족하면 적법 대기분 축적 |

요구량 계산 순서:
- `timeWindow`는 작전 개시 예상·마감·다음 지원 가능 시점·점령 필요 시간을 포함. 안전 확장 태그는 `ownFinish < opponent earliestContest/Fire`이며 공개 적 접근/도약·경합을 고려. 선별의 안전 여유 `δmax`를 초기 기준으로 사용(P02); 이 태그는 후보 우선순위일 뿐 확정 안전/불가능 판정 아님. 상대 접근시간이 불명확하면 경쟁/불확실 태그 유지.
- 기존 작전 유지/유휴 함대를 ETA와 유효 D/E, 이동/지원/진형 적합성으로 정렬. 가장 빠른 1개부터 추가 함대를 조합하여 `EstimateEngagement` 평가; 조건 충족하는 최소 대표 조합 및 더 안전한 집중 조합을 보존. 위험 전망에서 상대 증원과 지형 회복 반영. 한 지역을 위해 필요한 전력의 정확한 최솟값을 전수 탐색하지 않음.
- 부족하면 신규 편성/증원 대표 패키지를 가상 생성하여 실제 배치·합류·느린 함선 영향 재계산. 빠른 선별은 `Q` 및 순수 생존/시간 조건으로 필요한 수량 범위를 가늠하고, 실제 성공 조건은 coarse 결과. 동질 함선의 예비 추정 `n≈ceil(sqrt(D_B*E_B/(d_ref*e_ref)))` (D/E>0, 동일한 사거리/동시 참가 가정; 상대가 없으면 해당 작전의 형식 최소만). 기존 혼합 전력이 있다면 `D_A+n*d_ref`와 `E_A+n*e_ref`의 곱이 상대 곱 이상이 되는 비음수 n을 시작점으로 사용. 이는 최초 후보 크기 추정이지 안전 비율이나 최소 구매량 확정값이 아니다. 실제 합류 불가/차폐/정비/기동력 저하로 n 증가가 성능 향상을 보장하지 않으므로 이분 탐색의 단조성을 가정하지 않는다. 3단계는 대표 n(최소, 추정 부족량, 더 큰 집중, 가능한 상한)을 생성하고 제한 후보로 검증.
- `sufficient`는 BASE/RISK별 작전 조건 충족 여부; 추정 실패는 `UNRESOLVED` 또는 부족(도달 시간/화력/생존/편성/잔고) 원인 표시. 소모가 큰 충족 계획은 후속 전체 U에서 탈락할 수 있고, 패배가 임박하면 부족한 방해 계획도 유효. 고정 KDR/무손실 조건, 모든 RISK 성공 강제 금지.
- 계획 전체에서 동시에 필요한 요구를 `AssignmentLedger`로 결합. 각 함대 ID의 시간 구간 및 예상 경로/사용 가능한 함선 ID 집합을 예약한다. 겹치는 수요는 같은 전력으로 중복 충족하지 않음. 동일 함대가 점령 완료 뒤 다음 턴 경계에 다른 거점으로 이동하는 경우에만 연속 충족 가능. 경합 지역에서 공동 배정은 하나의 목표와 공유 접촉 원장으로 합친다. 단순 점령 완료 후 반드시 수비병력을 남겨두지 않음; 상대 반격·지원 시간과 경제적 가치로 유지/이탈 비교.

`ForceRequirement` 출력은 작전별 BASE/RISK 필요 전력 범위, existing assigned, availableByDeadline, missingAtDeadline(대표 패키지별 수·능력), newFleetNeed, reinforcementNeed, estimatedStart/Finish, blockedReason. 팩션 `N_target`을 모든 작전의 함선 수 합으로 정의하지 않는다. 선택된 후보 일정에서 시간별 동시 요구 고유 ID 수의 최대와 재건/후속 배치 필요분을 집계하고, `N_target≤maxOwned`; 총수와 현재 보유의 차이는 구매 후보 생성 힌트. 부족함이 있어도 가격·시한·배치·공동 작전·승리 기회에 따라 투자하지 않을 수 있음. 독립 작전 수는 서로 겹치는 시간의 유효 목표 및 실제 지원/이동 제약으로 계산. 보유율은 `owned/maxOwned`를 보고, 자유 슬롯의 한계 비용은 실제 후보 비교에서 자연스럽게 나타남. 상한에 가까운 경우 가격 대비 숫자뿐 아니라 슬롯당 유효 전력 높은 후보를 포함. 상한 자체는 목표치가 아님.

### 11.5 경제 상태와 수입/투자 모델

`EconomyState(team)` = cash, grossIncomeLedger, purchaseLedger, scoreTickPhase, currentOwned C, activeOwned N, peakOwned M, homeIncomeDisabledTurnIds, ownedIds, freeSlots, deployable/staged/pending, known purchase prices, actual capture state, terminal. cash는 승리 조건과 동일 재화. 각 정산 시 §3.2의 권위 G를 가산. 각 구매 시 가격 1회 차감, ID별 자산 생성, 예비 배정/배치/합류는 현금 변화 없음. 턴 경계에서 현재 잔고와 상한만 사용; 미래 수입 선지출 금지. 경기 종료 뒤 구매·정산·회복 없음.

경제 평가의 기본 단위는 `R=G/scoreInterval`(현재 1초 정산). `ΔR`은 해당 거점 점령/차단 후 공유 가상 상태에서 수입 함수를 다시 계산해 얻는다. 일반/강화 거점 수입 단가는 동일. 점령 시간은 실제 10/30/60 규칙 참조. 기존 일반 거점 1개 신규 정상 점령 및 peak 갱신: ΔR=2/s. 기존 peak 내 재점령: 1.5/s. 적 소유 거점 차단은 적 직접 수입 1/s만, 실제 점령은 적 현재 보유 보너스도 감소. peak는 감소하지 않음. HOME 점령은 수입 가치로 대체 불가. 여러 거점의 ΔR은 동일 전역 상태에서 순차적으로 갱신하여 중복 금지. 경합 소유와 강화 귀속을 분리.

`InvestmentOpportunity` 선별용: cost P, earliest deploy/join, earliest safe capture finish τ, target-specific ΔR, remaining effective time W, follow-on target/route, expected surviving assets, alternative existing fleet, competitor arrival. 무손실·지속 정상 수입 가정의 단순 회수 시간 `τ + P/ΔR` (ΔR>0; 그렇지 않으면 ∞). 이는 점수 자체 회수, 잔존 자산·적 수입 감소·후속 목표 미포함. 비교 시 비용은 현금-자산 중복 계산하지 않음. P=0 예비 활용은 재구매 비용 없음. 예: 120점 4척을 편성, 20초 이동 및 일반 10초 점령 → 30초부터 +2/s, 90초에 점수 원금 회수, 180초까지 추가수입 300점·순현금 +180점; 강화는 50초 완료, 110초 회수, 180초까지 +260/순현금 +140점. 실제 정산 phase에 따른 1회 오차와 위험/병력 손실 별도. 강화는 방어/보존 가치가 커질 때 우선될 수 있음.

**현재 행동의 비교에는 §6.3의 공통 B0 사용.** `AffordableShips(type)=min(freeSlots,floor(cash/price))`; 예비/배치 대기는 보유에 이미 포함. 신규 편성 가능성은 `assigned+usableReserve+newPurchases≥minNewFleetSize` 및 실제 배치 가능성을 기준. 중간 예비 축적은 현역 부재 또는 완료 가능한 부족분 계획에 한해 후보로 생성; 즉시 교전으로 간주 금지. 보유 상한의 모든 슬롯을 채울 목적은 없음. 현금 보유의 직접 가치(승리까지 남은 점수)와 전력 증가를 함께 비교한다.

### 11.6 미래 성장 정책과 전략 전망

**D09:** 단기 상세 forecast의 3턴 구간에도 미래 준비 단계에서 대표 정책을 실행한다. 장기 tail은 그 상태를 넘겨받아 같은 정책의 더 거친 결과를 계산. 실제 확정하는 것은 현재 턴 행동뿐. 예측 안에서 미래 전체 탐색을 재귀적으로 수행하지 않으며, 현재 평가 후보의 내부 미래 정책은 결정론적이고 공통이다.

시간 구조: `Ht=3*T`, `K=clamp(ceil(mapTravelTurns+maxCaptureSec/T+2),4,8)`, `Hs=K*T` 유지하되 P01→P03으로 시험 기준 채택. 현재 활성 함종 속도 중앙값 4.75 전후(정확한 값은 실제 CSV에서 계산), 순항 계수 .8 → 약 3.8, HOME 간 거리 192 → 약 1.68턴, 최대 점령 2턴, K=6, Hs=180s. 실제 맵/룰 읽기; min/max horizon은 AI 계산 예산, 게임 규칙 아님. 긴 맵/장기 점령은 Hs 초과 가능, 불가능으로 제거하지 않는다. Ht 경계는 한 번만 상태 및 이벤트 넘김, T/2T의 미래 구매는 상세 구간, Ht의 준비 행동은 tail 소유(4단계 이벤트 계약).

`FuturePolicy` (양 진영 동일한 함수, scenario 및 해당 진영의 공개 관측/자기 가상 상태만 입력):
1. 각 준비 경계에서 확정된 거점/잔고/병력·배치 대기·공개 위험을 갱신. 가상 자기 진영은 그 전망에서 생성된 자신의 병력/구매를 알지만 상대의 동시에 선택할 새 명령/구매를 미리 읽지 않는다. 양측 미래 행동은 같은 시작 상태에서 독립 생성 후 동시에 반영. 이미 공개된 도약과 합류는 관측에 포함. 미래 도약 신규 선언은 기본 성장 정책에서는 생성하지 않음(현재 후보의 도약/알려진 도약은 실행); 미래 전력 확장과 적 도약 위험의 근사 한계 기록.
2. HOME 임박 위험과 정산 승리 임박/상대의 정산 승리 전망을 우선 확인. 기존 유효 목표 유지, 완료된 점령은 재배치 후보. 작전별 ETA·수요·전력 조건으로 현재 가용 함대를 중복 없이 배정. 이전 목표가 완료되었고 안전/경쟁 후속 거점이 있다면 다음 준비 경계에서 이동; 턴 중 새로운 명령 생성 금지. 소유권 유지 때문에 무조건 주둔하지 않음. 적과 경쟁하는 곳은 최소 확장보다 공동 전력 배정 후보 포함.
3. 잔고·보유 상한·배치 제약 내 대표 경제 행동을 생성: SAVE, 이미 보유 예비 활용, 신규 최소 편성, 부족 전력만큼 증원(대표 추정 수 및 실제 가능한 수), 필요 시 복수 작전의 패키지. 미래 정책에서는 3단계 정밀 후보 생성기를 재귀 호출하지 않고, 역할별 대표 활성 함종(확장: 접근/가격, 교전: 해당 상대 D/E/가격 및 슬롯당 성능)에서 최대 2종을 사용. 동일 역할의 후보는 가격/속도/화력/생존/가용 시간에 의해 지배되는 경우 제외. 예비는 실제 유형 그대로 배정, 배치 가능성 및 합류 시간 반영. 가상 적의 알려지지 않은 기존 예비를 임의 생성하지 않음. 상대 현재 잔고에서 앞으로 구매하는 가상 자산만 생성.
4. 미래 후보의 비교는 **제한된 one-step lookahead**로 수행. 남은 Hs 범위 내 `W=min(remaining, max(2*T, representative capture+travel))`, 최대 3T(잠정 P03). 후보의 대표 작전과 구매가 야기하는 공유 현금/자산 변화를 coarse 모델로 계산; W 내 새로운 추가 구매/중첩 후보 탐색 없음. 완료 이후에 이어질 수 있는 후속 점령 1곳은 다음 준비 경계의 단순 ETA 기반 배정만 허용(그 경계에서 새로운 구매는 없음). W 종료 이후 Hs까지의 남은 정상 수입 차이를, 종료 시점 소유/활성/공개 위협 조건에서 한 번의 제한된 continuation proxy로 추정. 유지 가능하다고 선별된 소유권만, 위험 지역·장기 불확실은 0 또는 보수적으로 제한. 이 proxy는 미래 정책의 후보 순위에만 사용하고 최종 U에는 더하지 않음. `Q_policy = ΔD_cash + λ*ΔD_asset + d_future*continuation` (현재 후보 평가 기준은 해당 경계의 공통 시작 상태, 구매 비용/자산 포함, 승패 판정 우선). 현금·전력·점령을 중복 가산하지 않는다. 비용을 회수하기 어렵더라도 병력 손실 감소/승리 전망이 개선되면 유효. SAVE/유지 후보 항상 비교.
5. 가장 유효한 후보를 가상 적용하고 잔고/ID/할당을 갱신. 추가 후보를 한 차례 더 평가하여 복수 투자 가능(미래 정책 초기 상한 2회의 수락, 실제 현재 턴의 3단계 탐색 상한과 다름). 각 행동은 한 척이 아닌 실제 부족분 규모의 패키지가 가능. 동일 승패 순위에서 순위 개선이 없는 경우 종료. 지연으로 안전한 구매를 놓치는 문제를 완화하기 위해 배치 가능한 최초 편성을 형성할 미래 자금 도달 시점도 계산(재건 및 다음 턴 패키지 가능성), 현재 실행 불가능한 구매는 보류. 잔고가 있는 전멸 상태에서는 적법 재건 행동을 SAVE와 별도로 유지하며 종료 규칙상 재건 가능성 상실 방지. 3/4단계에서 현재 턴 실제 탐색·미래 정책 연산 상한 분리 확정.
6. 미래 가상 행동은 해당 시점 이후의 상태에만 반영. 현재 계획의 효과를 평가하기 위한 전망일 뿐 실제 명령 아님. 모든 후보의 미래 정책은 같은 알고리즘과 기간을 사용. 계획의 미래 의도는 실제 관측 변화에 따라 다음 턴에 재평가.

BASE: 양측은 공개 관측 방향, 기존 알려진 이동 추세, 합리적 확장·증원·전선 대응을 사용. 상대 행동은 거점 후보를 중복 배정하지 않고, 가능한 빠른 일반 거점의 경제 가치와 강화 거점의 방어 효과, 경쟁 시 병력 집중을 비교한다. RISK: 동일 합법 정책에서 상대의 확장/전력 확보가 더욱 효율적인 대표 후보를 추가(예: 최저 도달시간의 독립 확장+추가 신규 편성, 가장 위협적인 전선 집중)하고, 상대 관점의 후보 중 자기 승리/효용을 개선하는 계획을 선택. 자기 교전 가동률 낮음/상대 높음은 기존 u_s로 표현. 이 전망은 상대가 실제로 항상 최적 행동을 한다는 보장이 아님. 새 AI 후보의 숨은 명령을 읽어 실제 상대가 즉각 대응한다고 가정하지 않음. 현재 턴 스트레스 대응은 공개 상태에서 추정 가능한 위협/기존 접근 방향 및 공개 도약, 방어 가능성을 활용. 계획 후보를 보고 구성하는 최악 대응을 추가할 경우 명시적인 반사실 스트레스 검사로 구분하며 4단계에서 결정. 두 전망 모두 자기·상대 수입/가격/상한/점령/정비/도약 동일 규칙; 상대 현금 초과 구매, 비공개 HP 사용, 즉시 합류, 미래 확정 명령 가정 금지. 위험 보정 계수는 확률 아님.

### 11.7 상위 전략의 출력과 생성 책임

**D10:** 전력/경제/공간 분석은 전략 후보를 제안할 수요 집합을 반환한다. 하나의 전략 enum을 강제로 선택하지 않는다. `StrategicNeeds`는 실제 상태에서 `economicRace`(양측 현재 정상 수입·정적 승리 ETA·차단/확장 가능한 ΔR), `growth`(가용 슬롯·현재/다음 턴 구매 가능 병력·배치/합류 ETA·최소 패키지), `operations[]`(§11.4), `forceGaps[]`, `safeExpansion/contestedTargets[]`, `homeThreats[]`, `opponentGrowthEnvelope`, `priorityReasons`, `uncertainties`, `policyVersion`을 갖는다. `opponentGrowthEnvelope`는 관측 하한/실제 상한과 대표 미래 구매·확장 전망의 병력/현금/수입 경로, 확정치와 추정치를 구분. 실제 숨은 계획 불참조. 상대 수입 격차와 가용 생산능력이 커질 때 다음 턴의 국지 상대 전력이 늘어날 수 있음을 수요 창에 반영하되 아직 생성되지 않은 함선을 현재 전력에 넣지 않는다.

계획 씨앗은 (a) 유지/SAVE, (b) 분산 안전 확장, (c) 전선 집중 및 증원, (d) 방어/재건, (e) 경제 승리 유지, (f) HOME 공략/점령 방해. 각 seed는 작전 요구·군사력 부족·기대 경제 변화로 구성하고 불필요한 유형은 제외; 위협/경제적 패배 임박 시 대응 seed 유지. seed는 단일 행동 고정이 아니라 복합 작전/투자의 시작점. 최대 몇 개를 정밀 평가할지, 같은 함대를 동시에 여러 지역에 할당하지 않는 교환/재배정, 실제 현재 턴 복수 투자 반복 및 도약 선택은 3단계 책임. 전략 점수는 최종 U에 가산하지 않고 계획 후보의 다양성/탐색 순서에만 사용.

### 11.8 평가 계약의 구체화 및 개정

§6.3~6.4 유지: B0 공통 시작, ID별 현금·자산 회계, 실제 미래 재투자 및 수입은 한 번만 계산. `λ=.6`, `ρ=.4`는 초기 v1.0 시험값 유지(P04). 첫 3턴의 변화는 `d_k=1`, 이후 `d_k=0.9^(k-3)`를 초기 후보로 채택(P04; 4단계에서 평가 함수 전체 검토). 이 할인은 미래 순변화의 불확실성을 나타내며 실제 구매/정산 금액을 바꾸지 않는다. `d_end=d_K`. 동일한 정책으로 양측을 평가. `Ψ`는 우선 0으로 시작(이전 v1의 T/L을 그대로 더하지 않음); Hs 초과 목표가 불합리하게 불리한 사례가 확인되면 4단계에서 종료 이후의 비중복 continuation만 제한적으로 정의. 선별에서 사용한 `Q`, `Q_policy`, 투자회수, 필요 병력 목표는 독립 U 항목이 아님. 장기 전망의 미종료/승리/패배를 실제 결과처럼 단정하지 않음. 4단계에서는 특히 불확실한 장기 승패의 사전식 비교가 과도하게 보수적/낙관적이 되지 않도록 첫 턴 확정성, 이후 전망 구간과 무승부/ongoing 분기를 검토. 전투 손실/회복에 의한 λ 자산 변화는 같은 ID에서 계산, 예상 교전 우위로 추가 보너스를 주지 않음.

### 11.9 대표 논리 검산 (구현 테스트 아님)

| 사례 | 기대 판단/모델 결과 |
|---|---|
| 동일 8 대 6, 유효 사격/생존 동일 | Q=64/36≈1.78. 4+4 순차 투입 첫 구간 Q=16/36≈.44. 합류까지 기다리거나 경합 지연 대안 고려; 승리 확정 아님 |
| 가상 함선 8척 중 4척 합류 지연 | 현재 4척 화력만. 8척 보유/자산은 유지. 합류 이후 D 및 E 재계산 |
| 동일 접근시간 20초, 일반 vs 강화 | 일반 t=30, 강화 t=50; 새 peak 갱신 가정 정상 수입 차이 40점. 강화의 방어 가치는 미래 교전/정비로만 반영 |
| 안전한 2개 미점령 거점, 독립 함대 2개 | 각 하나에 배정 후보 유지. 한 거점 점령에 두 함대를 보내는 것이 항상 유리하지 않음 |
| 소유 거점에 적 없음 | 주둔하지 않아도 소유/수입 유지. 후속 점령 가능, 단 적 접근 및 지원 시간 고려 |
| 본진 진행도 .8, 실제 HOME 60s | 적격 단독 점령 유지 시 12s 남음. 12초 안에 경합하는 병력은 상대 격퇴 못 해도 유효 후보 |
| 교전 중 자기 강화 8척, 실드 손실 충분 | 최대 40/s 회복; 피해가 한 척 집중이면 해당 한 척의 5/s만 직접 상쇄. 합계 전량을 적 D에서 빼지 않음 |
| 120점 투자, 30초 점령완료, 90초 평가 | 추가수입 120점, 순현금 0, 구매한 자산 잔존. 180초에는 추가수입 300점, 순현금 +180. 미래 구매/손실 없다는 단순 예시 |
| 적 수입 12/s, AI 6/s, 30s 턴 | 360 vs 180점 추가 수입. 가격 30 기준 최대 12 vs 6척 구매 가능(잔고·상한·배치 제약 전). 이를 미래 후보 전망에 반영 |
| AI 63/64 보유, 기존 예비 2 포함 | 구매 1척 상한, 예비 배정은 추가 소유 없음. 신규 4척은 예비+구매+기존 draft 등 실제 가능할 때만 |
| 구매 전 공통 cash=300, 120점 구매·무손실 | Δcash=-120, Δasset=+120, λ=.6이면 -48. 실제 배치/교전/수입의 이후 변화만 추가 |
| 상대 관측 누락 또는 위험 전망 | 격침 확정 금지, 공개 도약 기억과 불확실성 표시. 미래 합법적 생산은 전망에만 반영 |

### 11.10 후속 설계 계약 및 남은 불확실성

3단계: `StrategicNeeds/OperationDemand/ForceRequirement/AssignmentLedger/GrowthState`를 이용한 역할별 함종 후보와 대표 구매 크기, 실제 현재 턴 복수 투자, 여러 함대의 배정 및 동시 참여, 기존 명령/정체/완료/도약 대안, 탐색 씨앗 및 국소 개선의 구체 절차. 신규 함대가 생기면 모든 관련 계획의 기동·배치·국지 전력과 수입을 다시 산정. 기존 자동 현역 분할 제외 유지. 4단계: `CoarseAdvance`와 상세 forecast 상태 변환 및 이벤트 순서, 미래 정책 효용/할인·terminal comparator 확정, 연산 예산(미래 policy 내부의 제한 평가 포함), 실제 실행 계약·실패 보정, 진단. 특히 coarse의 포각·집중 공격·정비 오차와 긴 전망의 위험/보수성 검토. 5단계: 전체 검토 및 독립 명세/프롬프트. 구현/검증은 Codex, 실제 플레이의 AI 판단 품질은 사용자 검수 이후 조정.

이번 단계의 새 결정은 학술 사례의 직접 이식이 아닌 프로젝트 설계(D07~D10). coarse 교전 방식/시간, 4~8턴 horizon, λ·ρ·할인 및 미래 정책의 간략한 탐색 상한은 잠정 시험값. 실제 전투 로그 및 성능 검증 없음. 2단계에서 모든 함종·무장 샘플의 실제 전투 결과를 새로 측정하지 않았다. 최종 구현에서는 이 문서의 설계 의사코드/계약을 따르되, 상세 예측과 coarse tail의 정확도/비용 간 타협은 후속 단계에서 명시적으로 확정한다.

## 12. 3단계 — 통합 작전 및 투자 계획 알고리즘 (revision 0.3)

### 12.1 재검토와 설계 범위

기준 커밋 재조회 결과 `8d278423e13edd4cfeb70b0ef9aefaf52f369019` 유지. §11의 StrategicNeeds, ForceRequirement, AssignmentLedger, GrowthState 및 공통 평가 계약을 입력으로 사용한다. 3단계는 현재 준비 단계에서 실행할 **하나의 통합 계획**을 생성하는 알고리즘을 정의한다. 4단계는 완전 평가기, 전체 계산 예산, 이벤트·실제 적용의 세부 순서를 확정한다. 이 절에서 정의하는 후보 상한은 구현 시작안으로 명시하며 실제 게임 규칙이 아니다. U01~U04 유지. 실제 코드나 게임 룰 수정 없음.

유사 사례 재검토: [Wesnoth AI Recruitment](https://wiki.wesnoth.org/AI_Recruitment)는 예상 교전 지역 및 상대 병종을 고려하고 모집 점수를 원하는 구성에 연결한다. [Experimental AI](https://wiki.wesnoth.org/Experimental_AI)는 경제 거점 확보, 모집, 회복·철수를 후보 행동으로 다룬다. 본 설계는 실제 작전 문맥에 따른 병종 평가를 채택하되 고정 목표 비율을 강제하지 않는다. [Churchill & Buro, Build Order Optimization in StarCraft (2011)](https://ai.dmi.unibas.ch/research/reading_group/churchill-buro-aiide2011.pdf)의 자원/목표 생산 계획 개념은 필요 병력 패키지에 대응하며, Fleet Doctrine에는 별도의 생산 시설·기술 트리가 없으므로 생산 순서 탐색을 그대로 옮기지 않는다. [Petra AttackManager](https://docs.wildfiregames.com/javascript/petra/attackManager.js.html)에는 실제 인구 상한을 읽어 동시 공격 계획을 제한하는 코드(338~342행)가 있다. 이를 보유 상한·현재 병력·작전 수의 연계 원칙으로만 사용한다. [Stanescu et al., 2015](https://doi.org/10.1609/aiide.v11i1.12780)의 빠른 소모 예측은 §11의 국지 선별을 뒷받침하는 개념적 근거이지 게임 전용 전력 계수의 실증 근거가 아니다. 이번 외부 재검토는 공식 Wiki·소스와 연구 검색 초록/서지에 한정했으며 논문 전체를 새로 분석하지 않았다. AAAI HTML 원문 페이지 접근 실패. 이전 §11의 연구 해석을 넘어서는 실증 주장은 하지 않는다.

최신 코드에서 확인한 추가 실행 제약(F): `economy.js:deployReserves`는 ASSIGNED와 staged를 고유 ID로 합치고 ID순 그룹으로 처리; 신규 최초 배치 전체 원자적, 기존 함대는 개별 배치. `planFormation`은 실제 슬롯·반경, HOME 중심, 기동 영역 및 점유 공간을 참조; 기존 증원은 HOME 거점 안이 아니라 진영 쪽 기동 경계의 출현면에서 생성되며 초기 quaternion은 target.rotation, 속도 0이다. **증원은 배치 성공 즉시 fieldActive지만 함대 슬롯에 아직 합류하지 않은 상태**이다. §11의 '합류 전 화력 불인정'은 주력 교전 문맥의 가용성에 적용하며, 출현 위치에서 실제로 적과 접촉/거점 진입/정비 가능한 경우를 일괄 비활성 처리해서는 안 된다. 이 구분으로 §5.3/§11.2/§11.3의 availableAt 표현을 명확히 개정한다(D11). 기존 `applyEnemyCommand`는 MOVE/PATROL, 전술 및 방어 기준점 지원; 임의 전투 중 명령·지정 사격·추가 웨이포인트를 제공하지 않는다. `commandReason`은 새 함대 최소 4척 및 최초 배치 전 도약 금지, 잠금/진영/준비 단계 조건. `prepareEnemyAI`와 `finalizeEnemyAI`는 현재 단일 investment를 전제로 하므로 배열형 실행 결과를 처리하도록 변경할 필요가 있다. 현역 자동 분할/재편성은 계속 범위 밖. 참고: [economy.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/economy.js), [command-draft.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/command-draft.js), [simulation.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/simulation.js#L143-L165), [enemy-ai.js](https://github.com/KimJ6/Fleet-Doctrine/blob/8d278423e13edd4cfeb70b0ef9aefaf52f369019/web/enemy-ai.js#L62-L103).

**D12:** 구매와 명령은 별도 목적함수로 순차 확정하지 않는다. 구매 후보에는 배치·합류·작전 명령이 포함되고, 작전 후보에는 그 작전에 필요한 병력과 투자 대안이 연결된다. 현재 선택한 투자를 실제로 구매한 뒤 다시 탐색하지 않고, 모든 탐색은 B0에서 가상으로 수행. 동일 작전의 수행 능력은 병력 구성이 바뀌면 다시 계산. 단계별 후보 선별은 저비용 근사이며 최종 비교는 완전한 BASE/RISK 연결 전망. 전체 계획이 개선되는 경우에만 최종 확정한다. 현재 턴 복수 투자는 실제 보유 슬롯/잔고/배치/탐색 예산이 허용하는 한 가능하며 고정 구매 척수·고정 구매 비율 없음.

### 12.2 계획 자료 계약, 불변 상태와 합법성

아래 형식은 구현 언어 독립적 계약이다. 기존 함수/모듈 이름 유지 가능. `B0`는 §4.2의 공통 기준이며 계획의 부분 평가를 위한 새로운 잔고를 B0로 삼지 않는다.

```
IntegratedPlan {
  baseRevision, ruleRevision, sessionId, turnId, canonicalKey,
  investments: InvestmentBundle[],
  orders: Map<FleetRef, FleetOrder>,
  operations: OperationIntent[],
  jumps: JumpIntent[],
  ledger: AssignmentLedger,
  policyVersion, seedTags[], parentKey, changes[],
  estimatedPlacement, diagnostics
}
InvestmentBundle {
  bundleId, purpose, targetFleetRef, createDraft?,
  assignedExistingIds[], reassignFreeReserveIds[], purchaseLines[{virtualShipId,type,price}],
  expectedFirstDeployment, expectedJoin[], estimatedCost,
  intendedOperationId, placementStatus, failureFallback
}
FleetOrder {
  fleetRef, operationId, action: KEEP|HOLD|MOVE|PATROL|LOCKED,
  targetGrid?, patrolGridPoints?, combatPolicy, defenseAnchorGrid?, spacingLevels?,
  executeAfterDeploy?, fallbackOrder, expectedMilestones
}
OperationIntent {
  operationId, demandId, kind, targetId, roles[{fleetRef,role,entryPoint,firePoint,window}],
  deadline, minimumConditions, predictedMilestones, continuationIntent, uncertainty
}
JumpIntent {fleetRef,targetGrid,arrivalPolicy,operationId,locked,activationETA,reason}
```

`FleetRef`는 기존 실제 fleetId 또는 plan-local 가상 ID. `VirtualRoster`는 고유 함선 ID별 type, actual/virtual source, lifecycle(OWNED/ASSIGNED/STAGED/ACTIVE/CHARGING/IN_TRANSIT/DESTROYED), 실제 또는 가상 HP/실드, fieldActive, position/rotation/velocity, assignedFleet, formationJoinETA, availabilityByContext를 저장. STAGED는 예비처럼 보유 슬롯을 차지하고 기존 손상 보존. 하나의 ID에 하나의 소유·배정만 허용. 신규 가상 ID는 canonicalized action index와 type으로 유일하게 생성, 다른 후보의 가상 ID를 실제 ID로 취급하지 않음. 별도 `InvestmentBundle`이 동일 함대 증원/신규를 반복 수정할 때 최종 normalize로 대상 함대별 구매·배정을 합치고 각 ID는 한 번만 실행. `cashRemaining=B0.own.cash-sum(purchaseLines.price)`, `freeSlots=maxOwned-countUniqueAliveOwned`. 잔고 및 보유 상한은 모든 번들 누적 기준. 예약된 신규 공간 및 준비 단계 자동 배치도 함께 예측. 미래 수입/미래 손실로 현재 보유 슬롯을 빌려오지 않음.

합법성 검사(후보의 생성 후 및 최종 적용 전): (1) 실제 새 턴/결과 없음/자기 팀/유효 revision (2) 활성 함종·검증된 실제 가격·모델 사용 가능·정수 구매량·잔고/고유 보유 수 (3) 기존 도약 잠금, 예비의 출처·배정 자격, 신규 최초 편성 요건 (4) 실제 grid로 양자화한 명령 좌표, 허용 전술·간격·순찰 경로 (5) 동일 함대의 상충 명령·동일 ID 중복 배정·예약 겹침 금지 (6) 도약의 자격/공개 단계와 선언 제약. 새로운 도약 대상은 해당 턴 시작 전 이미 실제 배치된 현역만; 구매/최초 배치 후 같은 턴 도약을 가상 허용하지 않음. 기존 도약이 잠금된 함대 증원/배정/새 명령 금지. 기하 근사의 실패는 `IMPOSSIBLE`(권위 제약에 명백히 위배)과 `UNKNOWN`(제한 탐색·공개 적 불확실) 구분. 후자는 계획의 위험으로 평가하되 실행 전 권위 API 검사. 신규 배치 실패가 확인된 경우 현역 0으로 전망, 구매 자산은 남음.

**준비 단계 자동 배치의 기준 계획:** B0에 이미 ASSIGNED/STAGED인 함선은 새 구매가 없어도 엔진의 `deployReserves`가 투입을 시도한다. SAVE/KEEP는 이 자동 배치를 생략한 빈 계획이 아니다. 모든 후보의 준비 이벤트에서 기존 배정 + 새 배정을 정규화한 뒤 실제 배치 규칙에 따라 가상 실행한다. 완료 가능한 기존 draft는 별도 구매 없이 첫 배치 후보에 포함. 실패로 남은 기존 배정은 기본 유지. 사용 가능한 OWNED 예비를 새로 배정하는 것은 행동 후보. 현재 이미 다른 함대에 배정된 예비를 무단 해제하거나 staged 현역을 재편성하지 않는다(§1의 범위 제한); 기존 draft 및 해당 대상의 예정 배정을 먼저 처리, 새 배정은 OWNED만 사용. B0의 예비 전체 자산은 §6.3에 포함되어 있으므로 배정은 현금/총자산을 증가시키지 않는다.

### 12.3 목표 수요에서 작전 후보 생성

**D13:** 기존 거점 2개 사전 제한을 폐기. 실제 모든 거점과 공개 적 전력을 저비용으로 분석하고, `StrategicNeeds.operations`에서 작전별 후보를 생성. 단순 거리로 순위를 확정하지 않음. 값싼 경제 기회 근사 `cashOpportunity=max(0,Hs-τ)*ΔR`는 안전한 수입 유지 가정, τ는 AABB 진입+실제 남은 점령 시간; 차단은 실제 지속 예상 구간만 계산, 적/자기 변화의 합은 공유 정산에서 재계산. 방어/공격은 §11의 coarse `EstimateEngagement`에서 예상 잔존 자산 및 점유/마감 충족. 정비는 실제 HP/실드 결손과 도달 시간, 회복 이후 남은 기회. HOME은 수입으로 환산하지 않고 승패·마감 별도. 이러한 선별 기준은 최종 U 가산항 아님.

| 수요/작전 | 후보 생성 조건 | 대표 전술/실제 명령 | 완료·유지 기준 |
|---|---|---|---|
| CAPTURE / SAFE_EXPAND | 미소유 비HOME, 진입 및 점령 가능, 실제 10/30 등 시간 참조 | COLUMN 목표 내부; 접촉 예상 시 LINE/BREAKTHROUGH 대안 | 소유권 획득; 위협 없으면 다음 준비 단계 후속 확장 |
| CAPTURE / FRONT_ATTACK | 경쟁 또는 적 소유 거점, 예상 적 전력과 지원 | COLUMN 진입, LINE 교전, BREAKTHROUGH 통과 비교 | 적격 병력 잔존·점령 완료 |
| CONTEST | 상대의 점령 진행·예상 마감 위협 | COLUMN/BREAKTHROUGH로 진입, LINE 사격으로 기여 병력 제거 대안 | 마감 전에 점령 중단, 필요 기간 유지 |
| INTERDICT | 적 소유 비HOME의 수입 차단 기회 | COLUMN 또는 BREAKTHROUGH 진입, LINE 접근 차단 대안 | 실제 적 소유 수입 비활성 또는 점령으로 전환 |
| DEFEND | 소유 거점 또는 HOME 실제 위협, 방어할 경제/군사적 가치 | POINT_DEFENSE 거점 기준점, LINE 요격, COLUMN 긴급 진입 | 위협 해소/마감 방지. 소유하고 있다는 사실만으로 완료 아님 |
| ATTACK | 공개 적 함대와 유리한 접촉/전선 또는 대응 필요 | LINE 유효 사격 위치, BREAKTHROUGH 목적지 관통; COLUMN은 이동 중심 대안 | 국지 위협 해소 또는 목표 상실 후 재평가; 격침 단정 금지 |
| SUPPORT | 기존 작전에 전력·합류·점유 부족 | LINE 측면 사격/동시 접근, COLUMN 합류, POINT_DEFENSE 공동 방어 | 대상 작전의 요구 충족, 합류 후 재평가 |
| REPAIR / RETREAT | 회복 가능한 손상과 도달 가능 거점 또는 안전한 이탈 | COLUMN 또는 상황상 적법한 BREAKTHROUGH; 필요 시 방어 거점 유지 | 회복 목표 충족 또는 다음 턴 회복/철수 지속 여부 재평가 |
| HOME_ASSAULT | 상대 HOME 도달/지속 점령 가능한 후보, 상대 증원 및 점수승리 시한 | COLUMN/LINE/BREAKTHROUGH, 공동 지원; 도약 별도 이동 옵션 | 실제 HOME 점령 완료 즉 승리. 60초 규칙 현재값 참조 |
| PATROL | 두 가치 있는 소유 지점의 반복 접근이 실제 방어/지원 개선 | 실제 2점 PATROL, COLUMN 또는 LINE | 위협·작전 변화 시 재평가; 주둔과 비교 |
| HOLD / KEEP | 기존 명령 유효, 정비/집결 대기 또는 대안 없음 | KEEP setter 재호출 금지; HOLD는 MOVE null, 불필요한 이전 순찰/방어 기준 정리 | KEEP은 동일 실제 명령 보존; HOLD는 필요성 소멸 시 변경 |

명령 목표를 만드는 `RepresentativePoints(demand,fleet,policy)` 계약: 거점은 AABB 중심의 합법 grid, 현재 접근 방향에서 가장 가까운 내부 grid(경계에서 최대 grid 한 칸 안쪽, 가능한 경우), 실제 진형 슬롯의 최소 한 적격 함선 중심이 내부로 들어갈 후보를 최대 2개 보존. 중심이 너무 커다란 진형의 모든 함선을 거점 안에 배치하는 것은 요구하지 않음. 점령은 최소 한 적격 함선, 방어·공동 작전은 실제 사격/점유/회복 조건을 검사. 각 후보는 commandBounds와 실제 grid 교집합 사용; 단순 clamp 후 snap으로 영역 밖이 되면 합법 grid 범위로 다시 검증, 불가 시 후보 제외. 적 함대 공격은 현재 공개 중심/위치 변화로 추정한 다음 접촉 위치를 기준으로 실제 유효 사거리(포구·포각과 대표 방향)에서 접근점 최대 2개 생성. 목표가 지휘 범위 밖인 경우 가능한 가장 가까운 유효 접근점 및 실제 기동/사격 가능 여부 평가. 이동 중에 적 ID를 추적하는 새로운 명령을 만들지 않는다. 공개 위치 변화는 추정이지 상대 숨은 목적지 아님. 순찰은 서로 다른 합법 grid 2점과 실제 COLUMN 경로 정책 사용. 우회 경로는 이번 턴 합법 중간 MOVE와 미래 턴의 continuation intent로만 표현; 엔진이 지원하지 않는 waypoint 명령, 예정 시각 출발, 강제 사격은 만들지 않는다.

전술 선택은 §3 규칙 참조. COLUMN은 전술적 장애/전방 위협으로 멈출 수 있으므로 '항상 목표 도달'로 가정 금지. LINE은 실제 route corridor 및 교전 범위, POINT_DEFENSE는 방어 기준점과 진형 공간, BREAKTHROUGH는 실제 전방 대상/진형 준비/진출 제한. 위험받는 거점이라고 무조건 LINE을 지정하지 않는다. 동일 목표의 접근·교전·돌파 대표 대안을 값싼 ETA/접촉/진형 평가에서 비교하고 2개 이상이 비지배적인 경우 보존. 현재 간격 유지가 기본. 기존 실제 간격 단계에서 좁은/넓은 대안을 각각 한 개까지, 사선 차폐·배치 공간·전개 시간 문제가 있을 때만 생성; 해당 정책의 형상/반경 및 `validateSize` 검사. 기존 코드가 지원하지 않는 AI 전용 전술 효과 금지.

정비 후보는 현 손상량과 소유권/귀속/전투 상태의 실제 회복률로 회복 가능한 자산 변화와 걸리는 시간을 구함. 초기에 안전한 소유 거점 중 도달+유효 회복이 빠른 곳과 회복 효율이 큰 곳 각 1개(중복 제거), 안전한 곳이 없으면 생존을 위한 이탈 위치 1개. 적이 진입한 일반 거점의 회복=0, 자기 강화/HOME 회복은 실제 전투 효율. 개별 HP/실드 결손이 없으면 정비 후보 없음. HP 비율 .7 또는 shield .5 같은 v1 휴리스틱은 후보 우선순위용으로만 사용할 수 있으며 낮은 손상·긴 교전 위험도 상황에 따라 비교. 완전 회복까지 무조건 체류하지 않음; 다음 전투 참여 가치와 비교. 회복 목표는 대표 1턴 회복/완전 회복 두 상태를 미래 정책에서 비교, 현재 실제 명령은 한 턴 동안 유지.

### 12.4 공동 작전, 시간 동기화 및 할당 원장

**D14:** 작전의 요구는 고유 함선 수와 시간창 및 실전 참여 능력을 함께 가진다. 전장 전체 병력 합산은 동시에 교전할 수 있음을 의미하지 않는다. `AssignmentLedger`는 각 fleetRef의 현재 턴 실제 명령 1개, future intent의 비중첩 구간, reserve/virtual IDs 및 예상 join/접촉 시간창을 기록. 다른 지역의 동시 요구를 한 함대로 중복 충족하지 않음. 같은 장소/시간의 공동 공격·방어·지원은 하나의 공유 operationId/contact 원장으로 통합. 기존 명령 변경 시 이전 작전의 필요 전력·수입 공백을 다시 평가.

공동 배정 후보 생성:
1. 수요마다 모든 가용 함대에 대해 ETA_presence, ETA_fire, ETA_settle, 현재/예상 교전 D/E, 기존 작전 해제 비용을 산출. 잠금/도약 중 함대는 실제 미래 가용 시간 이후에만 사용(이번 턴 새 명령 없음). 새 draft는 실제 첫 배치 이후만 사용.
2. 후보 풀은 가장 빠른 접근 2개, 가장 큰 문맥 유효 화력 2개, 가장 큰 문맥 유효 생존력 2개, 이미 배정된 함대 및 이전 동일 작전 함대의 합집합(중복 제거). 모든 함대 저비용 검토; ID 앞 순서만 잘라내지 않음. Q 및 coarse 결과로 가능한 단독과 복수 조합을 선별. 시간상 불가능한 증원은 해당 긴급 요구에서 제외하되 미래 작전 후보에는 유지.
3. 각 대표 시작 함대에서 추가 함대를 순차 선택. 각 추가는 필요한 마감/동시 교전 시간창 내 도달과 현재 다른 작전의 기회비용 비교. 이미 조건을 충족하는 경우 최소 충족 조합과 더 안전한 집중 조합 1개씩 보존. 후보 풀 제한으로 필요 전력 미충족이면 아직 미검토 전체 가용 함대 중 부족을 가장 줄이는 함대를 추가하는 긴급/대규모 집중 후보도 생성. 2함대 고정 상한 없음. 단일 작전의 모든 함대 부분집합을 전수 탐색하지 않음.
4. 공동 작전의 동기화: `t_sync=max(ETA_fire 또는 해당 역할 진입 시점)`를 공통 예상 참여 시점으로 사용. 선발 함대가 그 전 구간에 치명적 열세로 접촉할 경우 (a) 선발 함대가 현재 안전한 위치에서 HOLD/KEEP, (b) 접근 과정의 안전한 집결 지점 MOVE, (c) 즉시 진입하여 점령 방해하는 소모성 대안 비교. 지연 명령이나 전투 중 출격 예약은 실제 기능이 아니므로 금지. 집결 후 실제 다음 준비 단계에 재판단; 현재 턴 중 늦게 지원 병력이 합류할 경우 기존 명령의 계속 이동/대기를 통해 자연스럽게 합류하는 경우만 예측. 모든 함대가 한 좌표로 몰려 포각/차폐가 악화되지 않도록 주력은 거점 진입점, 지원은 별도의 합법 측면 사격 지점/방어 지점 선택. 대표 방향은 접근 벡터에 수직인 좌우/상하 축 및 현재 위치에서 생성, 실제 반경·유효 사거리·bounds로 검사; 지원 위치가 형식상 겹치지 않아도 실제 슬롯이 겹치면 재선별.
5. 역할별 충족(경합·점령·사격·정비)은 별도. `CONTEST`의 마감 전 한 적격 또는 실제 점유 함선 진입이 승패 지연에 유효하다면 Q<1이어도 보존. `HOME_ASSAULT`는 단순 도달뿐 아니라 방어 병력 제압·실제 captureHome 시간 지속·상대 증원 및 정산 승리 위험을 포함. `FRONT_ATTACK`에서 예상 격침으로 수적 열세를 해소할 수 없다면 정비/집결/다른 거점 확장 대안 제공. 소모가 많은 충족 조합은 최종 U에서 탈락 가능.

다중 작전 배정은 해당 순간의 필요 병력을 최우선 목표 하나에 무조건 몰지 않는다. 수요의 기회비용을 비교할 수 있도록 (i) 안전한 비중복 확장 분산, (ii) 주요 전선 집중+최소 다른 대응, (iii) 방어/정비 기반의 유지 등 복수 seed를 생성. 현재 한 함대가 이미 점령 완료한 거점에 있다면 실제 소유/지원 위험을 보고 다른 수요로 재배치. 미래 intent의 목표 재배치는 다음 준비 경계에서만 실제 적용. 전투 중 소유권 완료를 이유로 즉시 새 이동 명령을 내리지 않는다.

### 12.5 역할별 함종 후보 평가 (전 함종 저비용 비교)

**D15:** 모든 활성 함종은 최소 1회 역할별 선별 대상. LC05/구축함 등 특정 ID, 함급, 고정 구매 비율을 하드코딩하지 않는다. 역할별 능력은 단일 함종의 명목 DPS/가격 1위가 아니라 실제 작전 문맥의 **패키지 결과**로 비교. 후보 생성 단계에서만 경제/시간/국지 전력 벡터를 사용하고 최종 U에 더하지 않는다.

`PackageProfile` = {types and counts, actual price, newOwnedSlots, existingReserveIds, eligibleAt, projectedSlotPositions, actualInitialRotation, ETA_entry, ETA_fire, ETA_join, ETA_settle, speedLimits, D_eff(BASE/RISK), exposedEHP, survivingAssets from local coarse, feasibility, costPerContribution, role}. 최초 배치용 대표 동종 패키지(최소 n_min)를 각 활성 함종에 대해 검토; 기존 증원은 대표 1척과 추정 부족 수량의 후보. 실제 가격/전장/함대 구성의 느린 병력 영향 반영. 가상 초기 자세는 §2.3 B01 계약대로 실제 팩토리·대상 rotation 복제, 정규화된 quaternion을 사용. 모델 샘플 누락은 보수적 fallback 및 진단; 신규 가상 함선의 rotation 누락을 포각이 없는 함종으로 취급 금지. 실제 무장 사거리·포구 수·반경·회전 가능 범위 사용. 신규 함선의 최고 HP/실드와 staged 실제 손상 구분.

| 역할 | 후보 순위 축 (모두 실제 값/문맥에서 계산) | 보존할 대안 |
|---|---|---|
| 확장 | 점령 완료 ETA, 총비용, 안전하게 가능한 후속 점령, 방해 시 최소 잔존 | 가장 빠른 안전 패키지, 비용 낮은 안전 패키지, 경쟁 대비 전력 패키지 |
| 경쟁/공격 | 합류 창에서 실제 유효 D/E 및 Q, coarse 잔존 전력/충족, 비용, 소요 슬롯 | 필요한 전력의 최소 비용 충족, 높은 국지 전력/슬롯, 대량 저비용 병력 |
| 방어/정비 | 실제 도달 마감, 유효 화력·생존, 소유/귀속 회복과 잔존 가치, 비용 | 빠른 경합 방해, 지속 방어, 최소 비용 충족 |
| 지원/돌파 | 요구 시점 사격 참여 수, 상대 포각과 접근 방향, 실제 이동/진형 제약, 합류 시간 | 빠른 합류, 유효 방향 화력, 충분한 수적 우위 |
| 재건 | 합법적인 첫 편성까지 비용/시간, 생존 가능한 목표, 기존 예비 호환 | 최소 비용 재건, 더 빠른 첫 확장, 충분한 방어력 |

선별의 구체적 절차: 각 역할/수요에서 (a) 모든 활성 함종의 대표 동종 패키지 계산, (b) 실제 현재 함대의 주 구성 함종 및 적법 예비 조합도 동일하게 계산, (c) feasibility/마감/작전 충족 상태를 구분하여 같은 문맥에서 비용·슬롯·ETA는 낮을수록, 유효 D/E/참여 수 및 잔존 자산은 클수록 유리한 Pareto 우열 평가. 역할에 필요한 축만 사용(안전 확장에 불필요한 명목 화력 최댓값으로 빠른 함종 제거 금지). UNKNOWN은 실패 확정과 구분. 엄격 지배가 발생해도 혼합 편성이나 다른 방향/사거리에서 유리한 별도 역할이 있으면 다른 문맥의 후보 유지. 각 역할에서 비지배 후보 중 대표 축의 최선 3종까지 선택(P05); 속력/가격 한 축 1위만으로 전체 목록 자르지 않음. 동률은 더 낮은 비용, 더 이른 합류, 안정 ID. 자기 진영 보유율이 높아지면 구매 가능한 수량을 `min(freeSlots,floor(cash/price))`로 직접 제한하고 유효 D/E per slot이 높은 패키지 후보를 포함; 보유율 임계치만으로 고가 함종 강제 금지. 비지배 목록이 모두 많으면 비용 최저/ETA 최저/슬롯당 유효 전력 또는 작전별 최소 충족 비용 순으로 선택. 비교할 패키지의 크기가 다르면 총 수량·총비용·필요 슬롯과 실제 충족 상태를 함께 비교; 비율만으로 고가/저가 패키지를 제거하지 않는다.

혼합 후보: 동종 최선과 상이한 장점(예: 방향 화력/생존 또는 접근성)을 가진 두 대표 함종을 선택, 가능한 총 편성 수 n에서 한 번만 `floor(n/2)`/나머지 조합 및 부족 능력을 메우는 최소 교체 1종 후보. 총 2종까지의 신규 구매 조합을 대표로 평가(P05); 기존 함대 자체에는 이미 다양한 함종이 있을 수 있다. 실제 느린 구성원, 포각 차폐, 반경, 전개 시간 재계산. 혼합이라는 사실 자체에 보너스 없음. 혼합이 손해면 동종 편성 허용. 기존 함대 증원에서 동일 구성 유지가 합리적이면 해당 후보를 보존. 모든 10종 조합의 전수 탐색 금지.

예비 활용: 같은 가격/수량의 신규 구매 후보와 별개로 현재 OWNED ID를 실제 유형과 상태 그대로 평가. 필요한 역할에 잘 맞는 예비를 먼저 선별, ID순으로 자르는 것이 기본이 아님. 동일 함종·상태·위치의 완전 예비만 ID 안정 순서로 선택. 이미 assigned/staged는 예정 대상에 속함. '공짜이므로 무조건 느린 예비를 전부 추가' 금지: 함대 순항 저하와 역할 부적합을 비교. 후보는 예비만, 예비+신규 부족분, 신규만(예비가 부적합하거나 다른 작전에 필요할 때) 대표 대안을 생성. 예비 사용을 강제하는 규칙이나 별도 구매 비용 부과 없음. `ownedSlotsDelta`는 새 구매 ID만 포함.

### 12.6 구매 수량, 투자 패키지와 신규 편성

모든 수량은 정수이고 실제 `maxOwned`, `minNewFleetSize`, 현금, 활성 가격 및 배치 기하에서 도출한다. 편성 규모를 4/8/12 등 고정 단위로 제한하지 않는다. 기존 함대 1척 보강부터 대규모 집중까지 동일한 생성 절차로 다룬다. 구매량과 실제 작전 참여 수를 구분한다. 패키지 하나의 크기는 여러 척일 수 있다.

**수량 추정:** 문맥에서 기존 투입 가능한 D_A,E_A와 상대 D_B,E_B, 대표 추가 함종의 d,e(동시 합류·실제 사격/노출 가정)를 이용해 `a=d*e`, `b=D_A*e+E_A*d`, `c=D_A*E_A-D_B*E_B`라 둔다. c>=0이면 부족량 0, c<0이고 a>0이면 `n_eq=ceil((-b+sqrt(b²-4ac))/(2a))`; a=0,b>0이면 `ceil(-c/b)`; a=b=0이면 그 능력으로 충족 불가 또는 UNRESOLVED. 실제 상황에서 D/E가 0인 경우 §11.2의 별도 상태 분기를 먼저 사용. 이 식은 선별용 초기 수량일 뿐, 사거리/합류/정비/상대 증원/진형 변화 때문에 성공 보장이 없다. 필요 전력 범위는 BASE/RISK 각각 추정한 뒤 둘 다 대표값 후보로 사용한다. 신규 함대는 기존 작전의 D/E에 더하는 계산을 사용하더라도 독립 함대의 배치/합류에 성공해야 한다. 긴급 방해처럼 화력 균형이 목표가 아닌 수요는 최소 점유/기여 조건에서 수량을 산정한다. 추가 함선이 많아지면 실전 능력이 단조롭게 증가한다고 가정하지 않는다.

`n`은 새 구매만이 아니라 해당 투자로 해당 함대에 추가 배정/배치할 총 함선 수. 다음 집합을 생성하고 중복 제거한다(P05):

- 기존 증원 최소 n=1; 신규/기존 draft 완료 최소 n=`max(0,minNewFleetSize-alreadyEligibleAssigned)`; 기존 배치로 이미 충족이면 n=0 배치+명령 후보. assigned의 중복 ID 제거 및 잠금/생존 상태 검사.
- `n_req_BASE`, `n_req_RISK` 및 그 중 최대 유효 추정의 `ceil(1.25*n_req)` (25% 추가는 선별 후보 다양성용 시험값; 실제 안전 마진이나 보장된 수적 비율 아님). 필요량 0이어도 최소/더 큰 패키지 후보는 보존.
- 해당 후보 함종 구성에서 실제 현금+예비+가용 구매 슬롯을 만족하는 최대 n. 거점 확장의 경우 거점 점령 자체의 크기 이점이 없으므로 최대 규모 단독 신규 대신 최소 편성을 복수 독립 수요에 배정하는 대안을 반드시 함께 생성. 경쟁/공격/방어는 큰 집중 패키지 보존.

각 n은 최소 규모와 실제 가능한 상한 사이로 제한하되, 최소 이하밖에 불가능한 신규 함대는 실제 최초 배치 후보로 생성하지 않는다. 특정 함종 단가 p에 대한 신규 구매 가능 `buyMax=min(freeSlots,floor(cashRemaining/p))`; 이미 보유한 사용할 수 있는 예비는 이 한도와 별도. 혼합 구성은 각 실제 단가 합과 실제 신규 슬롯 합으로 확인. 실제 `n`에 해당하는 예비 ID와 구매 lines를 구성한 다음 전체 가상 배치/슬롯/합류 시간을 다시 계산. 초기 추정이 예상과 달라도 모든 수량 재탐색 금지. 부족량 근처의 유효 후보 1개와 큰 집중 후보 1개, 최소 비용/수량 후보 1개를 우선 보존하고 동일한 후보는 합친다. 장거리로 현재 수요에 늦은 병력은 미래 수요와 결합해 별도 후보로만 평가.

구매·배정의 목적 유형:

| 유형 | 생성 및 적용 조건 |
|---|---|
| SAVE | 새 구매 없음. 이미 ASSIGNED/STAGED인 자동 배치는 공통 처리. 기존 함대로 가능한 개선 작전을 포함할 수 있음. |
| DEPLOY_EXISTING | 구매 없이 draft 완료/OWNED 예비 투입. 새로운 자산 창출 아님. |
| REINFORCE | 실제 생존·미잠금 함대에 1척 이상 배정. 초기 출현 및 이동, 기동 제한 변화, 기존 작전 재검토. |
| EXPAND | 실제 최초 편성 최소 이상 신규 함대 또는 기존 draft 완성. 신규 함대는 목표/전술 및 배치 공간을 함께 제시. |
| REBUILD | 현역 부재 또는 이용 가능한 전력이 현저히 부족한 경우 첫 합법적 현역 형성. 배치 가능한 경우 실제 명령 동반. |
| STAGE | 현재 신규 최소 편성 미달의 적법한 예비 구매/배정. 현역 부재·재건 필요 또는 구체적인 부족분 완료 계획이 있는 경우만. 현재 전장 기여 0. |
| COMPOUND | 둘 이상의 신규 편성/증원/예비 활용과 그에 맞는 작전 변경을 하나의 후보로 구성. |

STAGE는 자금이 충분해 실제 첫 편성을 만들 수 있는데도 작은 예비로 쪼개서 지연하는 기본 정책이 아니다. `earliestCompleteTurn=ceil(max(0,remainingCost-cashAfterStage)/max(normalIncomePerTurn,0))`의 값은 정상 수입 일정 가정으로만 계산하고 정산/위협/추가 수입에서 다시 확인. 분모 0이면 부족분을 지불할 다른 근거가 없을 때 ∞. 이미 보유 슬롯이 가득 찼다면 실제 배정 가능성부터 확인. 현역 전멸과 실제 패배는 동일하지 않다; 현재 규칙상 전멸 자체는 종료 조건 아님. 재건을 가능한 후보로 유지하되 상위 비교에서 합법적 저축·경제 승리 계획을 강제로 이기게 하지 않는다. 사용자가 원하는 수적 우위는 자원과 전장 조건에 따른 병력 확보를 통해 구현하며, 낭비되는 예비 자산 축적은 금지.

**복수 구매의 필수 비교:** 현재 잔고로 하나의 투자만 가능한 경우 외에는 서로 다른 미충족 수요에 대한 (a) 신규+신규, (b) 신규+증원, (c) 서로 다른 함대 증원+증원, (d) 한 함대 대규모 증원과 분산 신규 편성 사이의 대안을 생성한다. 예비만 투입하는 패키지와 구매의 결합도 허용. 이 유형은 가능한 경우에만, 모든 유형을 강제로 생산하지 않는다. 독립 신규 함대 2개가 함께 들어오는 경우는 합산된 실제 배치 공간과 두 작전의 전체 경제 효과를 계산. 동일 목표에 겹쳐 들어가는 패키지는 점령을 두 번 계산하지 않고 공동 작전으로 묶거나 중복 제거. 조합 대상은 서로 다른 최고 우선 수요의 대표 패키지 1개씩부터 시작; 단일 패키지 효용이 낮아도 공동 행동으로 필요 전력이 충족될 수 있는 경우 반드시 조합 후보를 남긴다. 단일 투자에서 양의 ΔU가 있어야만 복합 후보를 생성하는 방식 금지.

### 12.7 가상 배치 및 증원 합류의 정확한 책임

공통 `PreviewDeployment(B0, normalizedInvestments, preparationOrders, rules, budget)`는 엔진의 실제 배치 정책을 부작용 없이 이용할 수 있는 detached 기하 인터페이스이다. 렌더링/FBX 생성이나 실제 scene 변이는 수행하지 않는다. 실제 슬롯 기하를 추출하기 어렵다면 동일 데이터와 규칙의 제한 근사 + UNKNOWN 반환. 기존 `draftPlacement`의 고정 2열/간격 및 자기 본진 좌표 리터럴은 삭제. 준비 단계에 기존 assigned/staged가 자동 배치되는 순서도 동일하게 적용. 그룹 처리 순서(기존은 ID 정렬), 신규 가상 ID의 실제 생성/배치 순서 일치가 필요하며, 복수 신규는 앞 그룹의 점유 공간을 뒤 그룹이 사용하지 않는다. 공개되지 않은 플레이어의 신규 배치 정보를 예측에 직접 포함할 수 없으므로 실제 겹침 여부는 불확실성으로 기록.

신규 함대: 실제 `fleetFactoryForReserve`의 초기 rotation·전술·간격 및 HOME 중심을 읽어 대표 슬롯을 계산한다. 현 코드에서 초기 앵커가 리터럴 ±96인 점은 공유 HOME 위치 제공으로 정리하되 실제 게임의 다른 동작은 변경하지 않는다. 기본 신규 첫 배치는 현재 엔진 정책대로 실행; 새로운 진형/간격 명령은 실제 배치 적용 가능 시점과 일치하도록 예측. 임의로 최종 작전 진형을 첫 배치 기하로 사용하여 실제보다 유리한 배치 가정 금지. 새 가상 함대의 `fieldActive`는 첫 배치 성공 이후 true. 배치가 완료되지 않으면 현재 턴 전장 기여 0. 실패 시 동일 번들의 자산 및 배정 유지; 가상 환불 없음.

기존 증원: 실제 spawnLocation 정책(현재 team별 movementBounds.z 출현면, 실제 반경 및 spawnDepth/spacing, 공간 검색)을 이용. `t_deploy`에 성공하면 즉시 활성, 위치는 출현 좌표, quaternion은 배정 대상 함대 실제 초기 자세, velocity=0, 손상 staged 보존. 해당 함대의 이후 명령·진형 슬롯을 향해 실제 속도/가감속/방향 제약으로 이동한다고 근사. `joinETA`는 배치 시점의 함대 anchor까지 거리/속도 하나로 결정하지 않는다. 후보 함대의 대표 경로 `A(t)`와 슬롯 `slot(t)`를 계산하고, 시간 격자에서 `ETA_reinforce(spawn,slot(t),type,orientation)<=t-t_deploy`를 만족하는 최초 합리적 합류 시간을 찾는다. 이동 경로·감속·회전 및 변하는 느린 함대 속도 반영. 초기 탐색은 coarse 구간 및 실제 준비 경계 기반, 최초 가능 구간만 필요한 경우 세분화; 시계 Hs까지 없으면 `joinETA=Infinity`(불가) 또는 UNKNOWN(근사 불충분) 구분. 신규 증원에 따라 실제 `fleetManeuverLimits`가 즉시 또는 어떤 시점에 재계산되는지를 엔진 정책과 동일하게 사용한다(현재 함수는 alive 함선을 기준으로 하므로 새로 roster에 포함된 느린 함선이 합류 전에도 영향을 줄 수 있음). 전력 기여는 실제 시각/위치의 유효 D/E, 점유, 회복 자격으로 계산; 주력과 동일한 anchor에 처음부터 배치하거나 합류 시점에 순간이동 금지. 출현면 근처에서 적과 교전할 수 있으며 이동 중에도 유효 무장이 있으면 사격 가능. 장기 집계 tail은 별도 pending reinforcement position/route를 유지하고 합류 후 대표 진형에 편입. §11.2~3의 availableAt은 이 문맥별 ETA로 해석한다.

후보별 배치 결과 `PlacementPreview {confirmedByGeometry[],unknown[],failed[],spawnPoses,plannedSlotPoses,joinForecast,occupancyRevision}`. 결과는 실제 배치 확정이 아니며 엔진이 최종 판정. 배치 실패가 예상되면 해당 자산의 기여를 제외한 결과 및 다른 대상/적법한 대기 계획을 비교. 기하상 명백한 최초 배치 실패인 구매만으로 이익을 주장하지 않는다. 현재 실제 투입 API는 기존 증원 일부만 성공할 수 있으므로 final plan의 동시 전력 수요를 충족하지 못하면 실패의 영향 작전만 보정하고 다른 투자·작전은 그대로 진행 가능.

### 12.8 현재 턴의 제한적 통합 탐색 알고리즘

선정: 다양성 있는 씨앗 + **폭 제한 후보 탐색과 복합 이웃 개선**. v1의 Greedy의 장점(단순/결정론/빠른 기존 계획 비교)을 유지하되, 단일 투자/명령의 개선을 전제로 하지 않도록 다수의 전체 계획과 복합 패키지를 보존한다. 일반적인 Beam Search의 재귀적 다중 턴 트리를 만들지 않는다. 현재 턴 계획 공간만 제한 폭으로 탐색, 각 후보 안의 미래 정책은 §11.6. 모든 완전 평가는 같은 B0/공통 Ht,Hs/BASE-RISK. 별도 전략 선별 점수를 최종 비교에 더하지 않는다.

`Screen(plan,B0,needs)`는 합법성, 실제 ETA/배치/예상 수요 충족, 값싼 국지·공간·경제 선별을 반환. 모든 후보에 6턴 coarse 전체 미래 정책을 재귀 호출하지 않음. 상대 마감 및 경제적 기회 선별에 필요한 국지 계산을 공유 캐시/예산 안에서 호출. 순위는 (1) 법적 불가 제거, (2) 임박한 패배/직접 승리의 조건부 대응 가능성, (3) 해당 수요의 충족 여부 및 도달 시간 (4) 경제 수요면 net cash opportunity, 교전 수요면 예상 잔존 자산 차이 및 확보한 점유, (5) 비용/가용 슬롯/전환 안정성, (6) canonical key. 서로 다른 수요의 선별값을 단일 전역 가중치로 합산하여 잘라내지 않고 유형별 대표 후보를 보존. `Screen`에서 나온 숫자는 후보 우선순위, NO_RESULT/UNRESOLVED도 예산 내 대표 하나를 보존; 시간 초과를 곧 패배로 해석하지 않음. 완전 평가 `Evaluate(plan)`은 §6/§11/4단계의 comparator 및 U를 반환. 평가를 끝내지 못한 경우 INCOMPLETE; 과거 다른 B0의 점수와 비교 금지.

**A. 기준과 씨앗:**

1. `P0=KEEP+SAVE+lockedJumps` (실제 유효 기존 명령, 첫 턴에는 HOLD 포함; 기존 자동 배치 이벤트 포함). 합법화 및 실제 이전 operationId 보존. 명령이 명백히 부적합하면 HOLD. `P0`를 최소 한 번 완전 평가 시도. 실패하면 실제 권위 규칙이 검증된 P0를 보수적 fallback으로 사용하고, 불완전 평가를 완전으로 기록하지 않음.
2. 현재 수요를 모두 훑어 최대 6종 seed 생성: KEEP/SAVE, 분산 확장, 전선 집중, 방어/정비·재건, 경제적 승리 유지, 상대 HOME 공략/긴급 점령 방해. 각 seed는 해당 작전 한 가지를 강요하는 FSM이 아니라 주요 요구를 먼저 채우고 나머지 함대/예비는 KEEP 또는 다른 유망 수요에 배정한 전체 계획. 같은 결과의 seed는 dedup; 필요 없는 유형은 생략. 긴급 HOME 위협은 최소 대응/공동 방어/불가 시 다른 승리 경로를 후보로 유지. 경제 승리 유지 seed는 지출 없는 경우의 도달 시점 및 HOME 위험을 같이 비교. 분산 seed에서 서로 다른 비HOME 목표를 우선 배정하고 목표 부족 시 유지/지원 허용. 집중 seed는 §12.4의 최소 충족·큰 집중을 대표로 구성. 이때 구매가 필요한 수요에는 최소한 하나의 적법 투자 포함 seed도 생성(단일 행동 평가 이후에만 구매 생성 금지). 실제 zero cash 초기 2함대 상황에서는 서로 다른 거점 확보 seed 가능; 자원이 없다는 이유로 계획 실패 금지.
3. seed의 전체 명령은 할당 원장으로 충돌 제거. 초기 1개씩의 역할 대표 후보, 우선 같은 필요에 대한 서로 다른 대응 후보를 준비. `P0` 및 실현 가능한 seed들을 완전 평가하고 최상위 계획과 상이한 목적/배정의 차선 계획 보존. 현 상황에서 후보가 전부 같으면 1개만.

**B. 복합 이웃 생성:** 현재 상위 parent마다 다음 이웃 유형을 생성한다. 매회 투자·작전·배치 변화가 하나의 candidate에 포함된다.

| 이웃 유형 | 변경 원자 단위 |
|---|---|
| ORDER | 한 함대의 목표/전술/방어 위치/간격 대안, 기존 KEEP/HOLD 포함 |
| EXCHANGE | 서로 다른 두 함대의 작전 교환 또는 하나를 이동시키고 다른 하나를 대체 배정; 기존 작전 기회비용 반영 |
| CONCENTRATE | 한 작전의 단독/최소 공동/큰 집중 구성으로 일괄 변경, 집결/경합 대안 |
| INVEST | 기존 예비 활용, 증원, 신규/재건 등 하나의 패키지 + 연결 작전 변경 |
| COMPOUND | §12.6의 두 패키지와 연결 작전 동시 변경(각각 단일 개선이 없어도 가능) |
| REPLACE/REMOVE | 아직 가상인 투자 번들의 제거·수량 감소·함종 교체·대상 변경, 관련 작전 재배정. SAVE로 돌아가는 경로 보존 |
| JUMP | §12.9의 동일 목적 일반 기동 대비 도약 후보, 잠금 전용 |

`ApplyVirtual(parent, edit)`는 실제로 parent를 변이하지 않고 normalized plan과 B0 기준의 가상 준비 상태를 생성. 새 구매 또는 배정으로 변한 함대와 해당 지역의 수요/역할/예비/배치 원장을 재계산; 관련 없는 값은 revision 기반 캐시 재사용. 실제 현재 턴 이미 자동 배치 예정의 함선은 REMOVE로 취소하지 않음. 투자 순서의 중복을 줄이기 위해 서로 교환 가능한 변경은 canonicalize하고, 실제 배치 순서가 결과에 영향을 주는 경우 그 순서를 key에 유지. 같은 parent에서 여러 번의 대안이 유효하면 각기 별도 후보. 한 함대 또는 첫 두 투자 대상만 반복 검토하지 않음.

**C. 탐색 폭과 순서(P05, P06):** 초기값 `parents=3`, `maxRounds=4`, `maxTargetAlternativesPerFleet=4`(기존 KEEP/HOLD 및 긴급 대응 별도), `maxPolicyAlternativesPerTarget=2`, `maxTypesPerRole=3`, `maxMixedNewTypes=2`. 이 수치는 검증된 최적값이 아니며 4단계의 전체 예산에 맞춰 줄이거나 늘릴 수 있다. 각 함대/수요의 모든 목표를 저비용 선별한 후 대표 4개(확장/전투/방어/정비 등 가능한 수요별 최선의 합집합을 우선) 보존. 어떤 유형만 존재하면 해당 유형의 상위 후보로 채움. 긴급 HOME/경제 패배 대응과 기존 유효 명령을 이 상한으로 누락시키지 않음. 각 수요의 후보가 여러 함대에 공유될 수 있으나 실제 평가 목록은 각 변경 유형/수요를 순환(라운드로빈). 긴급/기준을 먼저 시도한 뒤 경제, 일반 작전, 공동/교환, 도약, 복합/제거를 모두 검토할 기회를 예약한다. 새 계획의 단일 점수 순으로 모든 예산을 처음 유형에 소진시키지 않음. 최종 4단계에서 총 평가쌍 및 미래 정책 내부 호출/무장·공간 작업 상한 확정, 이 단계의 후보 수는 총 예산을 넘길 권리가 없음.

각 라운드의 완전 평가 후보는 기존 incumbent/각 parent 대비 비교. 동일 comparator 결과라도 첫 번째와 다른 주요 수요/투자 목적을 가진 상위 후보 1개 이상을 폭 안에 보존. 이를 위해 상위 2개 전체 비교 + 다른 seedTag/실제 목표·투자 구성 중 최선 1개(없는 경우 3위 전체) 사용. 같은 효과의 중복 key 제거. incumbent는 모든 평가가 완료된 합법 계획 중 최선; 부모에 항상 포함할 필요는 없으나 최종까지 보존. 다른 비교 결과가 개선되지 않는다고 복합 패키지 검토 전에 전체 탐색을 종료하지 않는다. 한 라운드에서 새로운 유효 후보가 없거나 평가 가능한 이웃이 모두 중복/불법이거나 실제 전체 예산 소진이면 종료. 이미 모든 유형의 대표와 복합 후보를 검토한 뒤 한 라운드 이상 최선 개선 없음이면 종료 가능. 4라운드는 탐색 확장 횟수 상한이지 구매 패키지/함선 수 상한이 아님. 단일 패키지에 다수 함선, COMPOUND에 두 투자 포함 가능하고 후속 라운드에서 추가 결합 가능. 실제 구매 후 추가 판단/구매를 반복하는 형태 금지. 추가 구매를 무조건 계속해야 하는 것이 아니라 전체 comparator 개선 계획만 최종 선택. 필요하면 더 적은 지출/예비 활용으로 바꾸는 제거 이웃을 반드시 보존.

의사코드(세부 실행/예산은 4단계):

```
planCurrentTurn(B0, needs, options):
    B0 = immutableObservationWithRuleRevision(B0)
    P0 = legalKeepSaveIncludingPendingDeployments(B0)
    best = evaluateCompleteOrFallback(P0)
    seeds = buildDistinctIntegratedSeeds(B0, needs, options)
    parents = selectDiverseCompletePlans(evaluateInFairOrder(seeds), best, width=3)
    for round in 1..maxRounds:
        neighbors = []
        for P in parents:
            state = previewFromCommonB0(B0, P)
            deficits = refreshAffectedNeeds(state, P.ledger)
            neighbors += generateBoundedEdits(P, deficits, options)
        queue = screenAndRoundRobinByEditFamilyAndDemand(neighbors)
        complete = evaluateUntilReservedBudget(queue)
        best = compareAndKeepBestComplete(best, complete)
        parents = diverseTopComplete(parents + complete, best, width=3)
        if stopConditionsMet: break
    return best or legalFallback, reasons, counters
```

`evaluateUntilReservedBudget`는 미래 정책 내부에서 3단계 탐색을 재귀적으로 부르지 않으며, 평가 쌍이 완성되지 않으면 최종 best 갱신 금지. 미래 정책은 §11.6의 소수 대표 행동 및 공유 coarse 상태만 사용하고 현재 후보 생성의 전 함종/복수 seed/4라운드 규칙을 그대로 호출하지 않는다. 이전 문서의 '단기 3턴 + 장기 tail'이 매번 하위 3턴 탐색을 중첩해서 실행하는 해석을 금지한다. 미래 정책의 저비용 후보 비교 작업까지 총 예산에 포함, 부족 시 §4단계에서 확정할 공통 저비용 fallback 수준으로 평가. 후보마다 다른 horizon을 사용해 효용 순위를 왜곡하지 않는다.

### 12.9 제한적 초공간 도약과 선언 공개 대응

**D16:** 이동 방식의 대안이지 독립 전략 유형이 아니다. 현재 턴의 명령·투자와 동일 계획에서 평가. 자격: 실제 배치된 생존 함대, 잠금 아님, 공개 전, 권위 `declareHyperspace` 목적지 및 전술 유효, 이번 턴 해당 함대의 증원/편성 변경과 상충하지 않음. 신규 구매한 함대의 최초 턴 도약 금지. 이미 잠금된 도약은 후보가 아니라 모든 계획의 공통 조건. 실제 시간은 §3.2 jumpSchedule 사용; `37.6`은 현재 예시. 일반 이동 ETA에는 전술적 차단/진형/우회도 고려하므로 단순 거리/속력보다 도약이 느려 보인다는 이유만으로 기계적 제거하지 않음. 일반 이동보다 유리한 활성/접촉 시점 또는 차단을 피하는 명확한 전략적 가치가 있을 경우만 후보. HOME 경제 패널티는 진영 전체에서 한 턴 1회, 여러 함대에 중복 차감하지 않음. 해당 도약 동안 상실한 사격/점유 기여·실드·정비, 이탈 전 피격 위험, 목적지 공간 및 적 대응, 장기 작전 비용을 실제 상태 전환과 정산에 반영.

대상 후보: 장거리 안전 확장, 지원 마감(실제 활성 이후 가능할 때), 상대 거점/본진의 지속 공략, 회피/재배치 등 실제 수요. 각 적법 함대에 대해 일반 MOVE 대비 가장 유망한 도약 목적지 1~2개(실제 목표와 필요한 경우 측면/지원 위치)를 선별. 무조건 적 인접 12 단위 제외 같은 고정 기준 대신 실제 공간/위협·포각 및 출현 직후 생존 근사. BASE/RISK 모두 기하상 불가하면 제거; UNKNOWN/실패 전망은 실제 위험으로 기록. 고위험 도약을 무조건 선택하지 않는다. 복수 도약으로만 가치가 생기는 공동 작전의 조합 하나를 보존, 별도 비용 중복 금지. 비교 기준은 동일 목표·투자 가능성의 가장 유효한 일반 이동 대안(불가 시 다른 실제 대안) 대비 전체 승패 개선 또는 일반 효용 개선 `jumpMargin`(v1=30점 초기 후보, 4단계에서 전체 U 규모에 맞춰 조정). 공개 전에는 플레이어의 비공개 선언을 조회하지 않는다. 최종 후보의 현재 턴 도약만 먼저 선언하고 양측 잠금/공개; 구매/일반 명령은 아직 실행하지 않는다. 공개 notice가 있으면 기존 두 번 시작 흐름 유지. 공개 이후 새 B0(허용 공개정보 + 이미 확정한 자기 도약)에서 일반 명령 및 비잠금 투자만 재평가, 상대의 미공개 대응 명령 불참조. 도약 추가/취소/대상 변경 금지. 공개 전의 미실행 구매가 공개 후 계획에서 바뀌어도 합법적(실제 지출 아직 없음). 실제 대응 패스에서 자기 확정 도약 취소할 수 있다고 평가 금지. 도약 선언 일부 실패하면 성공한 것만 잠금 및 공개하며 실패분 일반 대안으로 국소 보정; 구체 세션 계약은 4단계.

### 12.10 작전 기억과 지속성

이전 턴의 실제 적용 결과에서 `AppliedOperationRecord`(operationId, fleetIds, roles, canonicalOrder, target, actualStart/lastProgress, expectedMilestones, observations, outcome, assignment/purchase/deploy actual results)를 기록. 새로운 plan의 평가값으로 이전 실제 결과를 덮지 않는다. KEEP은 이전 operationId와 실제 경로/순찰 인덱스·전술·방어점·간격·활성 도약 상태를 그대로 유지. 단순 같은 targetId만 같다고 동일 명령으로 판정하지 않음. 실제 적용된 명령의 canonical key가 같으면 setter 재호출 금지. 해당 함대가 배치 또는 투자 실패로 기존 명령을 유지한 경우 실제 record도 유지; 실패한 가상 작전의 진행도를 기록하지 않는다.

| 작전 | 실제 진척 증거 및 완료 |
|---|---|
| CAPTURE/HOME_ASSAULT | 해당 함대의 접근 ETA 감소, 적격 진입, 자기 claimant 진행도 증가, 상대 점유 해소, 실제 소유권 획득. HOME은 승리 종료. 소유권 획득은 완료이나 재방어 수요는 별도. |
| CONTEST/INTERDICT | 상대 진행 정지/감소, 적 직접 수입의 차단 지속, 적 점유 감소. 차단 중 거점 소유권 자체가 아직 적이어도 작전 수행 중일 수 있음. |
| DEFEND | 위협이 실제로 해소되었는지, 방어 대상의 마감과 점유 상태, 재위협까지 지원 ETA. 원래 자기 소유인 것만으로 완료 판정 금지. |
| ATTACK/SUPPORT | 공개 적 전력의 지역 위협 변화, 실제 동시 사격/합류, 예상 접촉 시간 및 방어 조건 변화. 미관측=격침으로 기록 금지. |
| REPAIR/RETREAT | 기존 살아 있는 고유 ID의 HP/실드 회복 및 안전 거점 접근/위험 감소, 전력 재활용 가능. 증원으로 총 HP가 증가했다고 수리 진척으로 오판 금지. |
| PATROL/HOLD/KEEP | 원래 방어/지원/집결 목적의 충족 여부. 정상 대기는 정체가 아님; 순찰 경로 진척과 실제 위협 점검. |

정체 판정: 유효 이전 작전의 목적별 예측 milestone 및 실제 변화가 2회 연속 준비 경계에서 의미 있게 개선되지 않고 합리적 대기/잠금/경합 방해 성공이 아닌 경우 STALLED. 이동·점령 진행 허용 오차는 실제 grid/예측 스텝에 맞춰 초기 `min(gridSpacing/2,referenceSpeed*coarseDt)` 거리 및 `coarseDt/captureSec` 진행량(잔여 진행/완료는 epsilon 별도) 기준, 4단계에서 진단과 함께 조정. 60초 HOME 점령 또는 장거리 집결이 정상 진행 중이면 단순 경과 턴 수로 정체 처리하지 않음. 예상 합류·도약 대기 및 저효율 회복을 정상 milestone과 비교. 고립된 목표의 실패는 실제 조건/자격 상실 또는 명령/배치 실패 근거; 미래 전망이 불확실하다는 이유만으로 실패 확정 금지.

작전 변경 여유: v1 `switchMargin=15` 점수 단위는 잠정 시작값(P06). 완료/실패/정체/긴급 승패 개선/유휴 작전에서는 0. 하나의 기존 유효 작전에서 실제 핵심 배정 해제가 발생할 때 operationId당 한 번. 동일 목표의 단순 전술 보완 및 신규 증원은 기존 작전 유지 가능성 고려(명령 변경과 실제 작전 해제 구분). 이미 계산된 재정렬/이동 시간을 별도 비용으로 차감하지 않는다. 동일 승패 순위라면 `U_new-U_keep > requiredSwitchMargin`를 실제 새 계획 확정에 적용하되, 모든 변경의 개별 ΔU가 양수일 것을 요구하지 않음. KEEP의 기준 계획과 B0가 같아야 하고 완료/유효성에 따라 비교한다. 탐색 도중 부분 패키지/명령 변경을 중간 강제 확정하지 않음. 최종 공통 비교에서 margin의 실제 적용 방식은 4단계(특히 여러 parent의 동일 기준과 도약 margin 중복 방지).

### 12.11 실행 계약과 최소 진단 (4단계 연계)

현재 `prepareEnemyAI/planEnemy/planInvestment/finalizeEnemyAI`를 별개 독립 최적화로 유지하는 대신, 하나의 normalized IntegratedPlan을 최종 적용한다. pre-reveal에는 최종 도약 선언만 적용; reveal 응답이 필요한 경우 일반 투자/명령 적용 보류. 실제 현재 턴 커밋은 규칙과 현재 상태 재검증 후 신규 draft를 생성하고 고유 requestId(`match:team:turn:bundle:line`)로 구매, 실제 reserve ID 매핑, 배정, 기존 `deployReserves` 호출, 실제 성공한 함대에만 적법한 작전/전술 적용. 동일 턴 세션 재호출 시 같은 구매가 중복되지 않도록 한다. 배치 순서 및 명령 설정 시점은 실제 `main.js`/`finalizeEnemyAI` 순서와 일치하도록 4단계에서 확정. 기존 최초 배치/증원/도약 잠금의 의미 변경 금지. 실제 game engine의 수입/HP/전투 명령 집행을 직접 쓰지 않는다.

실패 대응: 각 번들의 구매 성공/실패, 배정 성공/실패, 배치 성공 ID를 기록. 실패한 구매는 가상 화력에서 제거; 이미 구매한 예비는 실제 자산으로 보존; 신규 최초 편성 실패 시 draft 명령은 실행하지 않음. 기존 증원 일부 실패 시 실제 기존+성공 배치 함대로 국지 필요 전력 및 도달 조건을 다시 확인하고, 해당 계획이 최소 조건을 충족하지 않으면 이전 유효 명령/안전 HOLD/긴급 방해 fallback 중 합법 대안. 지원이 실패하면 의존하는 작전의 위험만 재확인하여 필요시 대기/철수. 관련 없는 성공 패키지 및 작전은 유지. 이미 실제 구매한 점수/자산을 가상 환불하지 않으며 실패를 만회할 추가 구매 루프를 만들지 않음. 허용된 공개 상태에서만 국소 보정. 실행 단계에서 전체 복합 탐색을 다시 수행하지 않음. 구체적인 dependency graph/부분 실패 및 잠금 보정은 4단계.

필수 진단: 각 demand의 선택/기각 이유, 실제 맵/규칙 revision, 대표 함종 후보 및 역할·가격·수량·합류 ETA·국지 전력, 후보 종류와 비용, 복수 투자와 단일/저축/집중 대안의 비교, 선별에서 제외한 이유(예: 마감 불가/상한/차폐/미검증 배치), 전략 계획의 예상 수입 및 병력 경로, BASE/RISK 비교, 탐색 예산 및 중단 지점, 실제 구매·배정·배치·명령 및 다음 턴의 예측 대비 결과. 모든 후보 상세 로그 무제한 저장 금지; 최근 10턴 기록과 대표 상위/기각 이유 정도. 4단계에서 counters 및 실제 trace 최소 구조 확정.

### 12.12 설계 검산, 주요 한계 및 후속 단계

아래는 논리적 검산 예시이며 실제 코드 테스트 결과가 아니다. 숫자는 현재 규칙 또는 가정 예시로만 사용.

| 상황 | 요구되는 후보/기대 계약 |
|---|---|
| 시작 2함대, cash=0, 별개의 안전한 일반 거점 2개 | 신규 구매 불가. 분산 CAPTURE seed와 유지/집중을 비교. 최초 점령 이후 다음 준비 경계 후속 점령 전망. |
| cash=240, 빈 슬롯 충분, LC05 가격=30, 최소4 | LC05 4척 신규 1개 및 서로 다른 목표에 신규 2개(총 8척, 240점), 동등 비용 기존 증원 8척 등의 대표 후보. 실제 채택은 전체 평가. |
| cash=400, 서로 다른 신규·증원 수요 | 신규+증원 및 복수 신규 후보; 실제 두 배치 공간/순서 및 총 비용. 자동으로 자금 전액 사용하지 않음. |
| 동일 4척 선발+4척 지원 대 상대 6척 | 4척 선발 Q≈.44, 동시 8척 Q≈1.78(동일 조건). 합류까지 집결/안전 유지와 즉시 방해를 비교; 적보다 늦은 병력을 초기 Q에 합산 금지. |
| 기존 4척이 6척 동질 상대와 정면 접촉 | d/e가 같은 경우 n_eq=2, 1/2/3 및 합법적 큰 패키지 후보. 실제 합류·진형·정비 고려로 2척이 항상 충분하지 않음. |
| 소유 63/64, OWNED 예비 3척(이미 포함) | 최대 1척 새 구매. 3예비+1구매로 적법 신규 4척 가능; 보유 64. 예비 3척은 다시 자산 증가 없음. |
| 동일 투자에서 LC05 vs D02 | 실제 pose/포각 및 슬롯으로 고정포 화력 평가. LC05의 기동/가격 장점, D02의 문맥별 유효 화력 비교. 특정 함종 구매 강제 금지. |
| 자기 강화 거점에서 적과 경합 | 방어 중 5/s, 일반/타귀속 강화 0/s(현재 규칙). 진형 및 잔존 병력 변화로 방어 가치 평가. 단순 보너스 없음. |
| 상대 HOME 점령 80% 진행 | 60초 중 12초 남음. 마감 전 물리적 경합 가능한 기존 함대 후보; 격퇴 못 해도 방해 유효. 경합 진입과 사격 시점 분리. |
| 새 증원 D04가 기존 고속 함대에 배정 | 실제 출현면부터 이동, 합류 이전 주력 화력 제외; 출현 위치에서 실제 교전 가능. 느린 병력이 합류 전 실제 함대 이동 제한을 바꾸는지 동일 정책 참조. |
| 후보 A/B가 같은 신규 구매 후 서로 다른 작전 | 같은 B0, 동일 비용/자산, 실제 수입/손실 차이만. 별도 투자 비용 보정 제거. |
| 두 투자 각각 단일 평가 개선 없음, 합쳐 상대 6척 격퇴 가능 | COMPOUND 직접 생성 및 완전 평가, 단일 ΔU>0 선행 조건 금지. |
| 모든 함대가 잠금/도약 이동 중 | 현재 변경 명령 없음. 자원/예비 활용 및 별도 신규 편성 후보, 실제 미래 활성 시점만 전력 반영. |
| 임박한 점수 승리(또는 상대 HOME 공격으로 패배 위험) | SAVE 유지 및 방어 투자 비교. 최대 보유를 강제하지 않음. |
| 신규 최초 배치 공간 부족 | 실제 draft와 구매 자산 보존, 전장 0, 관련 명령 미적용. 다른 성공한 투자/작전 유지. |
| 규칙의 최대 보유 64→128, 맵/거점/함종 변경 | 실제 입력/가격/시간/상한을 읽고 같은 수량·작전 계산. 예산 상한은 AI 설정으로 분리. |

설계상의 주요 위험: (i) 전체 예측과 미래 정책을 매번 호출하면 기존 64쌍 예산에서도 과중할 수 있음. 4단계에서 cheap/complete 구분 및 내부 계산량까지 포함한 결정론적 총 예산 확정 필요. (ii) 역할별 Pareto 및 폭 제한은 실제 최적 조합을 놓칠 수 있으나 전수 탐색보다 구현/실행 부담 낮음; 복합 seed/대체·제거로 완화. (iii) 가상 배치와 실제 전투 이동의 근사 차이, 상대의 숨은 배치/명령 불확실성은 남는다. (iv) 장기 예측이 불확실한 승패를 절대 우선하면 과보수적일 수 있고, 미래 투자/할인에 의해 수적 우위를 지나치게 할인할 수도 있음. 4단계의 비교 계약 재검토 필수. (v) 현역 분할/재편성 미지원으로 큰 함대의 과잉 전력은 별도 소형 함대로 즉시 전환 불가; 사용자 기존 기능은 유지하고 AI는 협동/증원/신규로만 해결. (vi) 실제 game engine의 증원 참여 및 기동 제약을 권위 코드와 맞추어야 함. 새 공격 타깃/전투 중 지연 명령을 암묵적으로 도입하지 않음.

**4단계 전달 계약:** 3단계의 후보 생성·자료·합법성·복합 탐색 구조를 기본으로, `Screen` 및 `Evaluate`의 계산 비용과 정확한 비교/시간 경계, 미래 정책 one-step 호출 상한, 공통 B0 및 canonical cache, 상세→coarse 상태 전달, `Ψ` 및 승패 비교/할인·작전/도약 margin을 확정한다. P05/P06의 예산/수량 후보 수는 4단계에서 조정 가능. 도약 공개 세션, 실제 배치/명령 순서, 부분 실패 보정 및 trace를 의사코드로 완성. 모든 기능을 구현한 후 최소 대표 확인으로 제한(사용자 U01). 5단계에서 누적 문서의 중복·상충을 제거하고 독립 Codex 명세/프롬프트를 작성한다. 이번 단계에서 코드 구현, 실행 검증, 실제 전투 로그 수집 및 계수 최적화는 하지 않았다.
## 13. 4단계 — 결과 예측 및 전체 알고리즘 통합 (revision 0.4)

### 13.1 검토 기준 및 이번 단계의 변경 결정

기준 SHA 재조회 결과 `8d278423e13edd4cfeb70b0ef9aefaf52f369019` 유지. §1~12 전체를 다시 읽고 실제 `simulation.js:106,127,148,234~281`, `combat-resolution.js:3,13~39`, `main.js:205`, `enemy-ai.js:2,27~61`의 관련 경로를 재확인했다. 현재 실제 순서는 준비 단계의 AI 판단/공개 → 예비 배치 → AI 배치 후 명령 적용 → recovery 확인 → start, 전투 틱 내 도약 이벤트 → 이동/전술/무장 → 동시 피해 적용 → 거점 갱신(점령·HOME 결과·최대 보유·회복) → 정산(결과 없을 때) → 시간 전진. 기존 `forecast`의 정산 후 회복 순서와 고정 1초/90초/30초/도약 리터럴은 공통 이벤트로 수정한다. 기존 `startJump`의 `advanceJumpClock` 기본 인자 및 귀환 `tick>=300` 리터럴 등도 실제 시간 설정의 단일 원천으로 통일한다(게임의 의도된 현재 동작 변경 아님).

참고 사례 재검토: [Wesnoth Experimental AI](https://wiki.wesnoth.org/Experimental_AI), [AI Recruitment](https://wiki.wesnoth.org/AI_Recruitment), [Petra AttackManager](https://docs.wildfiregames.com/javascript/petra/attackManager.js.html), Churchill & Buro (2011) 및 Stanescu, Barriga & Buro (2015)의 §11.1 문헌/서지·초록을 재확인했다. Wesnoth의 경제·모집·교전 문맥과 후보 행동, Petra의 실제 상한/공격 계획, StarCraft의 제약하 생산 탐색과 소모 모델은 서로 다른 문제를 해결한다. 이 사례들은 후보 축소·작전 수요·경량 결과 예측을 분리할 근거이지 본 게임에 특정 가중치/성능/란체스터 지수가 검증되었다는 근거가 아니다. 이번 단계에서 논문 PDF 전문을 새로 분석한 것은 아니며, 이전 조사와 공개 문서 및 검색 가능한 서지·초록을 이용했다. 고정 병종 비율, 특정 오프닝, 정확한 승률, 전수 다중 턴 탐색은 채택하지 않는다.

**D17~D24**는 §6/11/12에 남은 미확정 항목을 아래에서 구체화한다. 충돌 시 본 절이 우선이며 U01~U04는 유지한다. 특히 (a) 미래 정책의 중첩 coarse rollouts를 값싼 이벤트 근사로 대체, (b) 전체 Hs에서 발생할 수 있는 불확실한 승패를 첫 턴의 직접적 승패와 같은 사전식 우선순위로 두지 않음, (c) 실제 작업량 제한을 갖는 coarse→상세 단계적 평가, (d) 실제 배치/부분 실패 및 공개 세션을 명확히 분리한다. 수치들은 구현 가능한 초기 AI 설정이며 실측 최적값이 아니다.

### 13.2 시간축과 예측 상태 계약 (D17)

시간은 준비 UI를 제외한 전투초, epoch=이번 실제 준비 경계, T=RulesSnapshot.turnSeconds. `Ht=3*T`, `K=clamp(ceil(mapTravelTurns+maxCaptureSec/T+2),4,8)`, `Hs=K*T`. P01/P03의 기간 공식을 초기 구현 기준으로 확정한다. 현재 CSV의 속도 중앙값은 (4.7+4.8)/2=4.75, 함대 순항 계수 .8, dHome=192에서 M≈1.684, K=6, Ht=90/Hs=180. 계산은 실제 값에서 수행. K 상한은 게임 제한이 아님. 미래 수요를 다룰 때 모든 ETA를 Hs로 잘라 불가능 처리하지 않는다. 상세 계산 간격 `dtDetailedMax=min(1s,T/30)`; 집계 `dtCoarseMax=min(5s,T/6)`; 무장 가동률 재계산 기본 `min(5s,T/6)`. 이 간격은 AI 시험값, 실제 fixedDt와 별개다. 틱 기반 이벤트는 권위 시계에서 반환한 정수 tick 또는 절대 시각을 사용하며 floating remainder 오차로 누락/두 번 발동하지 않는다. 실제 정산 phase는 B0에서 읽고 턴마다 재설정하지 않는다.

`ForecastState` (상세/집계 공통 논리 계약):

```
ForecastState {
  relativeTime, actualTime, turnIndex, tickPhase, nextScoreAt,
  terminal: {status, reason, at, confidence, eventWindow},
  teams: { cash, peakOwned, assetIds, homeIncomeDisabledTurns,
           grossIncome, expenditure, deploymentLedger },
  zones: {id, owner, claimant, progress, occupancy, contributors, incomeActive},
  fleets: {id, team, anchor, rotation, velocity, actualOrder, intent,
            formation, membershipIds, lock, routeState, nextMilestone},
  ships: {id, type, team, hp, shield, active, charging, position, rotation,
           velocity, lastHitAt, lifecycle, fleetId, joinState, ownOrAssumed},
  pending: {deployment, reinforcement, jump, return, repairDelayEvents},
  policyVersion, ruleRevision, uncertaintyFlags, checkpoints, eventLedger
}
```

모든 생존 자산(OWNED/ASSIGNED/STAGED/ACTIVE/도약 포함)은 ID별 하나의 상태. 실제 사용 가능한 실드와 저장 실드를 구분한다. 도약 충전은 피격 HP 직접 적용, 저장 실드가 자동 0이 되는 것은 아님. 활성·점유·공격·정비 자격 분리. 미래 가상 구매 ID는 scenario+team+turn+bundle ordinal+line; 같은 계획의 t=0 가상 ID를 재사용하지 않음. 현금은 실제 정산 반올림 규칙(현재 소수 2자리)을 이용하며 적법한 가격/상한 검증. 상세→집계 변환에서 ID별 HP/실드/최근 피격 및 위치/편성/합류/도약·귀환을 보존. 그룹 캐시로 계산을 압축해도 함선이 격침·배치될 때 수량/자산을 한 번만 변화시킨다. 상태의 복사/캐시는 실제 엔진 객체와 참조 공유 금지. 예상 경로, 실제 적용 명령, 미래 정책 의도를 구분한다.

**시간 경계의 소유권:** k번째 턴 구간은 `(k-1)T`의 준비 행동 직전 상태에서 시작해 kT의 마지막 전투 틱/정산까지 진행한다. 준비 행동은 그 다음 전투 구간에 귀속. 예: t=30 정산은 1턴 종료의 잔고, t=30 구매는 2턴 시작 지출. 초기 B0는 모든 현재 구매 및 자동 배치 전. Ht=90 체크포인트는 3턴의 모든 정산 종료, 4턴 준비 행동 전. 집계 모델은 정확히 이 상태에서 시작하여 t=90의 다음 준비 행동을 한 번만 적용. Hs에서는 마지막 정산 후 종료, 다음 준비/구매는 없음. 실제 결과 발생 시 이후의 준비·득점·회복·이동·구매 이벤트를 생성하지 않는다. HOME 점령을 발생시킨 동일 실제 틱에서 `updateZones`가 수행하는 회복까지는 엔진 순서대로 반영한 뒤 종료(그 틱의 정산은 생략); 다음 틱으로 넘기지 않는다.

**이벤트 진행기:**

```
advanceCombat(state, end, resolution, meter):
    while state.time < end and not terminal:
        applyDueJumpEventsAtStartOfInterval(state)  # departure/activation/return
        dt = nextInterval(state, end, resolution, knownEvents)
        advanceMovementAndFormation(state, dt, resolution)
        computeOrRefreshFireAssignments(state, meter)
        resolveDamageSimultaneously(state, dt)
        updateCaptureOccupancyAndPeak(state, dt)
        determineHomeCaptureOutcome(state)
        applyQualifiedRepairs(state, dt)  # same updateZones pass
        if scoreTickDue and not terminal: settleIncomeAndDetermineScoreOutcome(state)
        advanceClockAndWriteCheckpoint(state, dt)
        if terminal: freezeResultAndReturn()
```

실제 엔진의 시각 인덱스는 틱 시작 `state.time`이고 예측은 구간 종료 시간으로 결과를 기록하므로 최대 한 실제 틱의 표현 차이를 허용. 경계 분할 대상: 턴 종료, 정산, 충전/이탈/활성화/귀환, 알려진 출현/합류, 추정 AABB 진입/이탈, 점령 진행 완료·감소 0, 피격 후 회복 가능 경계, 접촉/사거리 변화 및 격침 후보. 기하/전투의 연속 해를 정확히 구할 필요는 없다. 선형 segment-AABB intersection으로 진입/이탈 시각을 근사하고, 내부 이벤트가 확인되면 해당 지점에서 짧게 분할한다. 동일 위치/자세가 유지되는 구간의 정산 틱은 무장 재계산 이유가 아님. 경계 이벤트가 연속으로 발생해도 최소 권위 tick 단위로 진행하거나 같은 시각 이벤트를 한 번에 소비한다. 예측 step 비용 상한 준수. 실제로 식별 못한 접촉/격침 시점은 [previousTime,nextTime] 불확실 구간으로 기록. 예측된 HOME 동시 완료는 같은 권위 틱으로 분해 가능한 경우에만 DRAW 확정 전망, 구간 내 선후 불확실은 `uncertainOrder=true`, 별도 아래 결과 신뢰도에 반영한다. 실전 결과 자체는 AI가 판정하지 않음.

### 13.3 상세 및 집계 예측기의 계산 계약 (D17~D18)

기존 `forecast`의 형식에서 전체 계획의 현금·배치·작전·도약과 미래 준비 정책을 받도록 확장하고 §13.2 상태를 반환한다. 단기 3턴은 기존 함선별 예측기의 위치/무장/피해 처리 재사용, 장기 tail은 §11.3 집계 소모 모델. 집계도 ID별 피해·격침·회복은 유지하되 함대 대표 이동/포각/접촉 계산을 공유한다. 동일한 게임 룰 함수는 두 해상도 모두 호출한다. 실제 엔진의 충돌 회복, 사격 타이밍, 복잡한 turret 조향을 재구현하지 않는다.

| 계산 | 상세 DETAIL | 집계 COARSE |
|---|---|---|
| 이동 | 기존 개별 위치/자세, 속도/가감속, 슬롯 및 전술 근사 | 함대 anchor + 대표 슬롯 offset, 미합류 함선 독립 위치/속도 |
| 진형 | 실제 spacing/radius/정책, detached slot geometry | 같은 규칙의 대표 footprint 및 슬롯; 필요 시 재편성 |
| 포각 | 실제 muzzle 위치/회전 샘플, 고정포 dot 및 표적 위치 | 방향/거리 셀과 type·formation 기반 캐시, 대표 접촉별 유효 화력 |
| 표적 | 공간 인덱스 후 유효 후보 최대 3/함선 또는 mount, 약한 표적과 초과 피해 고려 | 접촉당 대표 유효 대상 방향/거리, ID별 공유 피해 원장. 최대 3 대표 유효 표적 방향/공격 그룹 |
| 손실 | 같은 substep의 양측 피해 동시 적용, 즉시 사망 및 다음 화력 갱신 | 동일 원칙; 그룹별 화력 합산 후 표적 ID에 제한 피해 배정, 격침 시 해당 기여 제거 |
| 정비/점령 | 실제 개별 위치/시간 자격 | 대표 위치+offset으로 자격; 같은 공통 규칙 |
| 미래 구매/작전 | FuturePolicy 공통 | FuturePolicy 공통 |

화력은 §11.2의 `D_mj=nominal*range*arc*clear*u` 유지. 포구 위치로 사거리 계산, 포탑 한 개가 여러 포구를 쓸 경우 공통 조준 자세에서 실제 가능 포구만 계산; 한 mount의 명목 화력을 여러 적에게 복제하지 않음. `u_BASE=.65` 양 진영, `u_RISK_AI=.45`, `u_RISK_other=.85` 초기값 유지. 사거리/포각/차폐의 계산 이후 남은 불확실성 계수이며 실제 명중률 아님. 현재 RAY DPS는 실제 pulse 주기·지속/재사용 주기에서 도출. cooldown 격자 반영은 권위값을 얻을 수 있을 때만. 한 번의 피해 refresh 동안 정해진 대상이 죽거나 사거리/포각/차폐 상태가 바뀌면 그 mount의 캐시를 즉시 무효화한다. 격침 후 다른 적을 새로 조준할 수 있는 경우 다음 구간에 반영, 이미 할당한 피해의 초과분이 다른 표적으로 마법처럼 이전되지 않는다. 적 격침과 아군 격침을 동시에 적용하고, 죽은 함선은 다음 구간의 화력 및 점유/회복에서 제외. 위치/가용 상태가 달라지지 않은 비접촉 함대에 대해 무장 쌍을 전수 순회하지 않는다. 사격 대상을 AI가 실제로 지정하는 새로운 명령을 만들지 않으며, 집중 사격은 자동 전투 엔진의 가능성에 대한 근사이다. 기존 약한 표적 집중 모델이 실제 엔진의 표적 분산과 다를 수 있다는 불확실성을 기록한다.

정비는 `repairRates`와 현재 실드 결손/최근 피격으로 각 ID마다 처리. 실드가 가득 찬 함선의 회복량을 다른 함선으로 이전하지 않는다. 실제 소유권 조건 및 같은 거점에 적이 있는지 공통 점유에서 읽음. 현재 HOME 60초, 강화 30초, 일반 10초이나 모든 종류는 실제 captureDuration 호출. `lastHitAt`는 가상 절대 시간에 일관되게 저장. 미래 공개 적 HP/실드 최대 가정은 초기 추정에만 사용하고 예측 중 피해를 받은 적을 다시 최대치로 복원하지 않는다. 이미 알려진 도약 준비·이탈·활성·귀환은 해당 이벤트만 처리. 목적지 보정/귀환과 pending 상태, 귀환 실패 시 다음 준비 경계 이후 재시도, 수입 패널티 한 번(새 선언한 턴의 charging 시작)만 적용. 실제 출현 실패/비공개 적으로 인한 겹침 가능성은 RISK placement에 반영. 편성/도약 타임라인의 시각 애니메이션은 실제 active 시점과 구분.

상세와 집계의 시점별 유효 피해 차이는 예측 품질의 한계이며, 불변 상태·정산·상한·점령 규칙의 차이는 결함이다. 두 해상도에서 같은 규칙을 다른 수치로 구현하지 않는다. 캐시 key는 geometry/profile/rules/pose/target-range/occluder revision을 포함; 방향 셀 근사는 고정포의 실제 좁은 각도 허용을 무시하지 않도록 필요한 경우 exact local dot로 확인. 집계에서는 방향 셀 캐시로 mount/type 총 DPS를 산출하되 선별한 각 표적의 실제 가용성·회복 자격을 보존. 반복되는 coarse 정책 계산에서 모든 포구×모든 적 쌍 계산 금지.

### 13.4 미래 대표 정책 및 상대 모델 확정 (D19)

§11.6의 미래 정책은 '최대 3턴 coarse lookahead를 행동 후보마다 호출'하는 방식에서 **단일 이벤트 기반 근사 정책**으로 개정한다. 이유: 6턴, 양측, BASE/RISK, 2회 투자×3개 후보 및 다수 현재 계획에서 중첩 rollout은 대략 수십~수백 배 작업을 유발할 수 있음. 실제 미래 수입과 배치/피해는 메인 forecast가 한 번 계산한다. 미래 정책의 자체 순위값은 최종 U에 합산하지 않는다. 연구 사례에서 차용한 생산·작전 제약과 결과 예측 분리는 유지.

`FuturePolicy(view,scenario,remaining,meter) -> PreparedIntent`는 현재 턴의 `planCurrentTurn`, `Evaluate`, `CoarseAdvance` 전체 경기/국지 롤아웃을 재귀 호출하지 않는다. 양측 독립 정책을 같은 준비 전 상태에서 생성하고 동시에 가상 적용. 관측 상대의 미래 행동은 같은 권위 규칙에 따라 현금 및 실제 모델 활성/보유 상한/편성/배치 제약 준수. 적의 비공개 예비를 가상 초기 생성하지 않고, 실제 구매를 알 수 없는 상태는 현재 관측 하한/불확실성으로 보존. 모든 horizon과 미래 정책 버전은 평가 세션 공통. 동일 계획에서도 BASE/RISK의 예상 현금 및 자산 상태가 달라져 이후 행동이 달라질 수 있다.

**정책 계산 절차(준비 경계마다 각 진영):**

1. §11.4 수요를 저비용 ETA/Q로 갱신. 이전 진행 중인 capture/defend/repair/join/locked 상태 유지 가능 여부 확인. 당장 HOME 공격 방해/정산 패배 방지, 승리 가능한 목표, 미점령 거점 분산 확장, 전선의 집중 수요 순으로 대표 intent 생성하되 비용/기회 비교 없이 고정 우선 선택하지 않는다. 긴급 마감까지 합법적 대응이 있는 경우 그 대안을 유지. 상대의 다수 거점을 빠르게 확보하는 전략을 반드시 후보로 고려. 배치 직전 가용 함대와 적의 잠재 다음 구매는 별도 집합.
2. 현역 함대는 모든 실제 거점 및 근접 공개 위협을 한 번 훑어, 각 수요의 `ETA_presence/capture/fire`, 필요한 공동 병력, 거점별 조건부 income delta, 이전 배정 해제 손실로 대표 target을 만든다. 전체 할당을 ID별 중복 없이 greedy 갱신(마감 임박 대응, 빠른 안전 점령, 부족 전력 충족 후보 순환). 안전한 점령 완료 뒤 준비 경계에서 후속 거점 이동; 현재 명령이 이미 도달/점령/집결 진행 중이라면 연속성 유지. 순차적으로 시간에 맞춰 다수 함대를 조합하되 중첩 계획 탐색 없음. 각 선택의 실제 지휘 좌표/전술은 §12.3~4의 저비용 대표(목표당 1개), 실제 현재 턴의 복수 대안 생성은 호출하지 않음.
3. 대표 경제 대안 최대 3개(KEEP/SAVE 기준 포함): 미배정 예비를 활용하거나 부족한 부분의 신규 편성/재건, 문맥상 부족한 기존 전투 전력의 증원, 필요시 두 역할을 합친 복합 대안. 역할마다 전체 활성 함종 중 cheap rank 대표 최대 2종. 현금과 가용 슬롯에서 실제 필요한 패키지 수량 계산(§12.6), 고정 4척/가격/함급 사용 금지. 신규+신규 또는 신규+증원은 독립 수요가 존재하고 합법인 경우 포함 가능. 수요·자원에 따라 최대 2개 패키지를 한 대표 대안에 포함시키고, 최종 대표 대안 선택 후 별도의 재탐색 루프 없음. §11.6의 최대 2회 수락을 '한 대표 미래 준비 계획 내 최대 2개 투자 번들'로 구체화. 대규모 수량이 필요한 패키지는 가능. 미래 모델에는 새 도약 선언 없음(기존·공개 도약은 계속 진행).
4. 각 대표 intent에 대해 `W=min(remaining,3*T,max(2*T,대표 목적의 ETA+captureSec))`의 공통 W를 해당 준비 경계의 가장 긴 유효 대표 목적 시간에서 먼저 결정(후보별 W 달리하지 않음). 1회 `PolicyEstimate`로 시간순 예상 점령 완료/차단 시작·종료, 구매/배치/합류, 상대 응답 가능 시점의 사건을 간단한 timeline으로 정렬. 같은 거점은 한 소유 상태, 같은 전력은 한 할당. 안전한 거점의 수입은 예상 completion 이후부터 가능한 시간만, 경쟁 거점은 전력/마감으로 조건부 완료가 설득력 있을 때만 반영(아니면 경합/미완료). 이미 다른 계획으로 확보된 소유권을 다시 수입 증가로 계산하지 않는다. W 이내 구매 한 번만, 후속 점령은 준비 경계에서 다음 목표 ETA로 최대 1곳을 추가 추정할 수 있지만 이 추정으로 추가 구매를 생성하지 않음. 국지 교전의 손실은 Q, 현재 유효 D/E, 실제 접촉 지속시간 및 합류를 이용한 `min(exposedEHP, D_other*contactSec)`의 보수적 동시 손상 상한 근사; 피해를 실제 노출 ID의 usable shield/hp에 배분하고 격침 ID만 제거. 이 값은 후보 선별용이지 메인 forecast의 손실값이 아님. `PolicyEstimate`에서 실제 공통 규칙을 적용한 점령/현금/자산 변화 및 terminal 가능성으로 `Q_policy=ΔD_cash+λΔD_asset` 비교. 명백한 마감 내 방해/안전한 직접 승리 대안을 보존. 수입 후속 효과를 W 이후 또 가산하지 않음. 같은 정책의 미래 예측은 메인 공유 상태를 실제 시간대로 진행하며 더 정확한 손실/소유권을 산출한다.
5. 선택한 대표 intent를 단일 가상 준비 계획으로 반환. 실제 지출/배치/점령 상태는 메인 `PrepareForecastTurn`이 적용. 입수한 예비를 구매 비용 없이 한 번만 투입, 최초 최소 편성 및 기하 제약 검사, 배치 실패 자산 보존. 미래 구매가 합법적이지만 역할 적합성/공간 불명인 경우 사용 가능 시각을 보수적으로 늦춘다. 무병력 시 실제 재건 가능성 계산. 자원 부족이 해소되는 다음 준비 경계에서 재판단(현재 지출 선행 금지). `FuturePolicy` 후보가 모두 실패하면 기존 유효 명령+SAVE/기존 자동 배치 반환. budget 중간 소진은 §13.7의 평가 중단으로 기록; 후보별로 정책을 몰래 단순화하여 다른 정책의 U를 비교하지 않는다.

**BASE/RISK (공개 정보 격리):**

| 항목 | BASE | RISK |
|---|---|---|
| 초기 상대 체력/실드 | 공개 근거 없으면 함종 최대값 | 동일, 숨은 HP·예비 없음 |
| 현재 준비 경계 상대 일반 명령 | 공개 이전 이동 추세와 미완료 목표 추정, 공개 상태 기반 분산 확장/필요 전투 | 같은 관측으로 경쟁 확장/자원 전환/가장 위협적인 국지 집중 후보를 상대 관점에서 선택 |
| 미래 구매 | 합법 대표 정책, SAVE 포함 | 합법 대표 정책 중 더 적극적인 경제/국지전 대안도 보존 |
| 무장 가동률 | .65/.65 | AI .45/상대 .85 |
| 도약 | 공개·기존 이벤트, 현재 AI 후보 적용 | 동일, 공간 및 생존의 보수적 근사 |

현재 상대의 **새 구매 추정도 실제 공개 잔고에서 합법적 대표 정책**으로 생성할 수 있다. 이미 실제 배정했으나 아직 공개되지 않은 적 예비/구매분을 임의로 읽어 추가 전력으로 반영하지 않는다. 점수 변화가 이미 구매를 포함할 수 있으므로 예비 수를 역산해 가상 생성하지 않음. 초기 상대 가상 준비 행동은 후보마다 읽는 상대 정보 및 정책이 같아야 함: 현재 AI 후보의 비공개 목적지나 구매 내용은 상대 정책의 입력이 아니다. 공개된 양측 도약만 입력 가능. 미래 시점에는 실제 그 전망 안에서 이전 전투가 드러낸 위치/소유/점수/공개 도약으로 대응 가능. 상대가 후보별 AI 명령을 전지적으로 읽고 반격하는 `riskAssignments(commands)` 방식은 대체한다. 별도 omniscient stress test를 기본 평가에 넣지 않는다. 상대 정책도 각 시점의 자기 추정 자산 및 상대 공개 투영만 사용(양쪽 내부 true state 직접 참조 금지). RISK가 매번 BASE보다 AI에 불리할 보장은 없으며 위험 보너스는 주지 않는다. 후보의 BASE/RISK 예상 차이는 기록하고 확률·승률로 표시하지 않음.

### 13.5 최종 평가 함수와 승패 비교 (D20)

§6.3, §11.8의 공통 B0 회계 유지. `λ=.6`, `ρ=.4`, `d_k=1 (k<=3), .9^(k-3) (k>3)`. v1 초기값과 단계 2의 할인안을 **초기 구현 설정으로 확정**, 최적화는 사용자의 플레이 검수 이후. `ΔD_S,k`/`ΔD_V,k`는 각 구간 시작의 준비 행동 이전부터 종료 정산 이후까지의 차이. 미래 구매는 그 준비 행동이 속하는 구간에 지출 및 동일 ID의 자산 증가. 승패로 중단된 구간은 실제 종료 시점까지, 이후 delta=0. cash/asset 차이의 할인에는 같은 구간 계수 사용. `V_i=price*(.35+.50*h+.15*s)` 및 shield 0 함종의 hull 비중 이전 계약 유지. `E_k=ΔcashDiff`, `A_k=ΔassetDiff`, `U_flow=sum(d_k*(E_k+λ*A_k))`. 별도 투자 비용 보정, 숫자/Q/자산·회복·거점 점령 자체의 가산 금지. 120점 구입, 완전 생존이면 -48이고 이후 수입·손실만 변화. 가상 구매가 실패해 실제 생성되지 않은 자산을 값에 포함하지 않음. 배치 실패로 남은 예비는 값에 포함하지만 전장 기여 없음.

**유한 horizon 잔존 보정:** 이전 Ψ=0 시작안은 장거리 및 기존 경제 기반의 Hs 경계 편향이 남으므로 다음 제한적 정의로 개정한다. 실제 Hs 종료 후 한 턴의 수입 기회만 반영한다. `B = min(victoryScore, max(minNewFleetSize*minEnabledPrice, T * Rmax))`, `Rmax`는 실제 모든 비HOME을 정상 소유, peak=max 비HOME count, HOME 정상 수입인 한 진영의 권위 실효 수입(정산 주기 반영). 실제 맵/가격으로 계산; 현재 9개 비HOME면 Rmax=20/s, B=600. `stableIncome(team)`은 Hs 종료 시 해당 진영 소유/활성 거점 중 적 점유 및 공개 근사 적의 ETA_presence가 다음 T 안에 있는 거점을 직접 수입에서 제외하고, HOME 정상 수입/현재 보유·peak 보너스는 종료 상태 유지(실제 새 도약은 가정하지 않음). 이 proxy는 미래 재점령/소유 손실을 확정하지 않는 보수적 근사. 이미 계산한 Hs 기간의 수입은 재포함하지 않는다. `Psi=.5*clamp(T*(stableIncome_AI-stableIncome_other),-B,B)` if ONGOING, terminal이면 0. 장거리 목표가 아직 미점령이라면 별도 가짜 점령 수입을 더하지 않음. Hs 초과 목표는 §12의 대표 장기 후보를 보존하되 이 제한된 horizon의 약점을 진단하고 검수에서 확인. 모든 후보의 종료 시간은 공통 Hs; 종결은 해당 시점에서 멈춤.

**승패 계층의 수정:** §6.4의 전체 Hs 최악 승패 사전식 순위를 그대로 사용하면 5~8턴의 부정확한 미래 정책에 의해 안전한 초기 확장 또는 투자 자체를 포기할 수 있다. 실제 게임 결과/직접적인 첫 턴 위협은 엄격 우선, 이후 예측 승패는 신뢰도가 낮아질수록 제한된 효용 영향으로 반영. 결과 `r(WIN)=+1,r(LOSS)=-1,r(DRAW)=0,r(ONGOING)=0`; DRAW/ONGOING는 기록에서 별개. 평가에 쓰는 종결의 직접성: HOME 진행 중·확정 적격 도달/점수 정산 등 룰 이벤트가 현재 가상 상태에서 발생했으며 이벤트 순서가 확정되면 DIRECT; 한 substep 내 양측 HOME 완료/승패 선후 불확실 또는 불명 배치/표적 접촉에 직접 의존한 경우 UNCERTAIN. DIRECT도 실제 승리 보장 아님. 첫 턴의 UNCERTAIN LOSS/WIN을 안전한 0으로 바꿔 숨기지 않고 보수적으로 `LOSS` 유지, `WIN`은 0으로 낮춰 비교; DRAW는 0. 이유/시간 범위 로그. 상세 기간 이후의 결과는 추정값으로만 처리.

`OutcomeAt(s,t)` = 해당 t까지 종결되었다면 r, 아니라면 0; 첫 턴에만 위 불확실성 보정 적용. 비교 키:

1. 실제 합법성과 완전한 동일 해상도 BASE/RISK 쌍. 불법/부분 평가 후보는 순위 밖.
2. `min(OutcomeAt(BASE,T),OutcomeAt(RISK,T))`, 그 다음 `OutcomeAt(BASE,T)` 큰 값. 둘 다 첫 턴 최악 LOSS이면 가장 이른 예측 패배가 늦은 계획, 최악 WIN이면 두 전망 중 늦은 승리가 빠른 계획. 실제 시간 차이가 한 상세 간격 이내면 시간 동률. 직접 손실 방지 또는 공통 즉시 승리의 우선권 유지.
3. `consensusDetailed`: Ht까지 두 전망 모두 WIN → +1, 모두 LOSS → -1, 그 외(혼합, 무승부, 미종료) 0. 두 전망 모두 동일하게 WIN/LOSS이면 시간 비교(늦은 승리 최소화/이른 패배 최대화). Ht의 서로 다른 단일 전망을 전체 확정 승패로 사전식 적용하지 않음. COARSE-only fallback에서도 같은 순위식을 쓰되 결과 해상도 기록, 상세보다 믿을 만하다고 주장하지 않음.
4. `U_adj = U_BASE - ρ*max(0,U_BASE-U_RISK) - stabilityMargin` 큰 값. `U_s=U_flow+d_K*Psi+terminalBonus_s`. `terminalBonus_s=0` if ONGOING/DRAW or terminal<=T(직접 첫 턴은 위 순위), else `B * d_{ceil(t_terminal/T)} * r(status)`; uncertaintyOrder이면 WIN 보너스 절반, LOSS 페널티 유지. Ht 내 합의 승패는 위 계층에서 우선했으므로 해당 두 계획 모두 합의 WIN/LOSS일 때는 terminalBonus를 0으로 두어 동률 시간/일반 평가에서 중복 보상하지 않는다(각 계획의 `consensusDetailed` 값으로 판단). 장기 Hs의 예측 종결은 제한된 값 B 이내에서 효용에 영향, 모든 실제 경제·자산 변화를 무조건 압도하지 않음. DRAW는 보너스 0, 그 자체를 ONGOING보다 무조건 선호하지 않는다. 동률 시 실제 종료 여부·위험 플래그는 진단에 남김. 조기 종료로 이후 경제를 잃는 문제는 첫 턴·상세 합의 승패 우선과 제한된 후속 terminalBonus로 완화. 늦은 승패의 과대/과소평가는 검수 대상.
5. U_adj 차이 0.01점 이하 동률: 기존 유효 작전 핵심 해제 수 적음, 현재 지출 적음, canonicalKey 사전순. 비교 함수는 결정론적이고 전이성을 보존하도록 비교 수치를 0.01점 정밀도에 양자화(쌍별 epsilon 비교 대신 정수 비교), 시간도 동일 step bin으로 비교한다.

**안정성/도약 margin:** 기존 `switchMargin=15` 유지, 유효·정상 진행 중인 기존 operationId에서 핵심 함대가 해제되는 경우 한 번씩. 완료/실패/정체/유휴/합리적 대기 유지에는 0. 현재 기준 B0의 이전 실제 기록으로 계산, 탐색 parent에 따라 달라지지 않음. `stabilityMargin=15*releasedValidOperationCount + jumpMargin`, 새 도약이 있으면 jumpMargin=30 **팩션 계획당 한 번**. 한 도약으로 인한 동일 작전 해제는 `max(15,30)` 관계: 도약을 이유로 해제된 작전의 첫 15는 30에 포함하고 다른 실제 독립 작전 해제 15는 유지. 복수 도약 비용 자체는 실제 패널티로 이미 반영; 추가 도약당 인위적인 30점을 더하지 않음. 이 margin은 현금/자산 회계 비용이 아니라 변경 안정성 기준. 상위 승패 키 차이가 있으면 U보다 우선하므로 margin 면제 효과. 모든 변경에 양의 개별 효용 필요 조건 없음. 일반 MOVE 대비 도약의 전략적 필요/합법성은 §12.9 후보 생성에서 검토하고 실제 일반 이동 대안도 평가 대상으로 보존. 공개 후 확정 도약은 공통 조건이라 margin 0, 재선택 금지. 위 정의는 §12.10의 parent별 `U_new-U_keep` 절차를 대체하여 동일 기준 순위 보장.

### 13.6 평가 계층과 탐색 진행 (D21)

기존 3단계 후보 생성은 유지하되 동일한 해상도의 완전 평가끼리만 비교한다. 다음 세 계층으로 분리:

- `Screen`: 법적 제약 검사/normalized key 생성, §11~12의 전장·수요별 조건부 ETA·Q·투자·국지 소모 추정. 전체 경기 rollout 없음. 안전한 저비용 후보를 우선하되 단일 선별 점수로 HOME/복합 투자/저축/집중/도약을 제거하지 않음. role별 비지배 후보/기한/투자 유형을 보존. 후보 선별 점수는 최종 효용에 포함하지 않는다.
- `EvaluateCoarse`: t=0 준비 계획 + 같은 Hs 전 기간 COARSE + BASE/RISK + 동일 FuturePolicy 및 공통 평가. 저비용으로 완료된 전체 계획 순위, 탐색 parent 선정. Ht의 체크포인트·결과도 기록하되 해상도 낮음. 3단계의 제한 폭 탐색은 여기서 수행, 다양한 seed와 COMPOUND/REMOVE 등의 이웃을 실제 평가. 서로 다른 계획의 예측 난이도에 따라 horizon/정책을 변경하지 않는다.
- `EvaluateDetailed`: 선정한 전체 후보만 [0,Ht] DETAIL, (Ht,Hs] COARSE를 처음부터 공통 B0에서 평가. coarse 결과의 cash/피해를 상세 결과에 더하지 않음. 이미 완전 평가된 coarse 순위는 최종 detail에서의 후보 선별에만 사용한다. 상세 결과가 저비용 순위를 바꿀 수 있음. 마지막 상세 평가 후보에 보존 기준 plan 및 coarse 최고 plan 포함.

부모 폭 3/최대 4라운드, 일반 목표 4/전술 2/역할 함종 3/혼합 2종, 집중 후보 1.25배 유지(P05 초기값 확정). 하나의 seed는 여러 작전·투자 번들을 포함할 수 있다. 초기 후보가 많으면 각 seed family에서 대표 1개부터 평가, 이후 이웃은 round-robin queue. 실제 첫 턴 승패 마감 대응은 가장 먼저 시도하되 모든 함대를 동일 위협에 무조건 투입하지 않음. 다음 연산 종류 순환: ORDER/EXCHANGE, CONCENTRATE, INVEST, COMPOUND, REPLACE/REMOVE, JUMP. 각 family의 합법적 후보 최소 하나는 예산 가능 시 평가한 뒤 재차 같은 family를 평가. 특정 family 없음은 quota 재할당. 전 함대/거점을 한 번 cheap pass로 분석한 후 representative list를 생성, 큰 규모일수록 지역 cache와 role list를 활용. 후보 생성 순서에 따른 인위적인 ID 편향 최소화. 정체/완료/긴급 후보는 목표 일반 4개 상한에 포함하지 않음. 후보 materialization은 지연 생성, 현재 부모당 후보 전체 조합을 한꺼번에 복제 금지. 전체 예산에서 일부 COMPOUND는 단일 이익과 무관하게 직접 보존. §12.8의 best/parents 다양성, 중복 키 제거, 합법성, 라운드 종료 기준 유지.

상세 shortlist 순서: (1) 기준 SAVE/KEEP+정상 자동 배치 또는 공개 후 잠금 공통 기준, (2) coarse 최선, (3) 임박 승패 대응 최선(다를 경우), (4) 비슷한 점수의 서로 다른 확장·집중/투자 유형 및 도약과 일반 이동 대안(도약 선택 시), (5) 나머지 순위. 대표 후보만 평가. 후보 두 개 이상이 DETAIL로 완전 평가되었고 coarse 최선 및 공통 기준이 그 중 포함되면 DETAIL 최고 선택. coarse 최선이 DETAIL 미완료이거나 공통 기준/유의미한 대안 비교가 불완전하면 **모든 최종 선택을 완전 평가된 COARSE 순위로 통일**한다. 단 하나의 상세 완료 후보를 이유로 다른 coarse 후보들을 강제로 탈락시키지 않는다. 새 도약이 포함된 최종 후보는 동일 해상도에서 일반 대안이 완전 평가된 경우에만 선택(그렇지 않으면 최선의 일반 후보). 긴급 방해를 포함한 실제 게임 규칙 유효성 검사는 해상도와 무관하게 커밋 직전에 수행. 해상도가 낮은 fallback을 썼을 때 그 사실과 원인을 로그. 모든 coarse 평가 실패 시 §13.7의 deterministic fallback. 이 절은 'BASE/RISK 상세 쌍만 완전 평가'라는 이전 표현을 해상도별 완전 평가로 명확화한다.

### 13.7 계산 예산 및 캐시 (D21~D22)

기존 `maxForecastPairs=64`, `maxWeaponChecks=1,000,000`은 새 미래 정책과 6턴 전망의 작업량을 직접 나타내지 못한다. **평가 쌍 상한 + 전체 결정론적 work meter + 후보별 제한**을 도입한다. 아래 수치는 초기 구현 설정이며 브라우저 성능 측정 결과가 아니다. 평가 쌍 하나는 BASE/RISK 양쪽 전체 기간(조기 종결 포함) 완료를 뜻하며, 시작 시 슬롯 하나 사용. 캐시 hit는 새 pair를 소모하지 않으나 조회 비용은 계측. 미래 정책, 배치 및 이동/거점 작업까지 같은 meter에 포함. 작업 단위는 시간/CPU cycle이 아님.

| 설정 | 공개 전 기본 패스 | 공개 후 대응 패스 |
|---|---:|---:|
| COARSE 최대 평가쌍 | 24 | 12 |
| DETAIL 최대 평가쌍 | 10 | 5 |
| 후보 생성/선별 work 상한 | 400,000 | 200,000 |
| COARSE 단계 work 상한 | 1,920,000 | 960,000 |
| DETAIL 단계 work 상한 | 2,200,000 | 1,100,000 |
| COARSE 한 쌍 work 상한 | 80,000 | 80,000 |
| DETAIL 한 쌍 work 상한 | 220,000 | 220,000 |
| 패스 합산 상한 | 4,520,000 | 2,260,000 |

실제 큰 맵/64 또는 128척에서도 동일한 후보별 상한 때문에 모든 상세 후보가 완성되지 않을 수 있다. 이때 해상도를 섞어 순위를 조작하지 않고 coarse fallback을 사용. 집계 평가도 실패하면 합법적 fallback. 상한을 실제 프레임 시간으로 해석하거나 4.52M만큼 무조건 계산하지 않음. 실측이 없으므로 성능 보장 없음. 이전 P05/P06의 최종 계산 예산을 이 값으로 대체한다. 첫 실제 적용 이후 profile로 조정할 수 있지만 자동으로 게임 난이도를 바꾸거나 임의로 함종/구매를 제한하지 않음. 단계 work의 미사용량은 다음 단계의 총 한도 내에서만 이월 가능, **후보별 상한 유지**. 공개 후 별도 세션은 동일 턴에 또 구매하는 것이 아니라 잠금 상태에 대한 대응 패스. 공개 전·후 합산 최댓값 6.78M. 후속 단계는 이 숫자를 명세 기본값으로 전달하되 과밀 벤치마크 요구 금지.

`meter`의 charge 정의: (a) 함선/함대 위치·자격·거점 포함·정산/ID 상태 업데이트 한 항목, (b) 함선 또는 그룹-공격 대상/무장-표적/포구 또는 ray 근사 차폐 대상 검사 한 건(내부 후보 순회도 포함), (c) ETA/경로 edge/slot·충돌 배치 검사 한 건, (d) 후보 생성·소유/가격/할당/정규화 ID 항목, (e) 미래 정책의 demand×fleet/type 평가 및 timeline 사건 한 건. 정렬의 각 comparison 또는 정렬 대상 수×ceil(log2(n+1))을 선차감(둘 중 하나 일관 사용), 상태 clone/해시의 방문 노드·ID 수 charge. 자료 구조 작업을 제외한 무장 쌍만 세는 방식 금지. type profile 구축 및 map graph 캐시 준비는 해당 세션의 생성 budget 안에서 수행, 초기 모델 로딩 자체는 실제 엔진 초기화 책임. exact 세부 count 구현은 동일 정의의 결정론적 계수로 설계; 하나의 비용 큰 함수 전체를 1 work로 취급하지 않는다. 실제 loop 내부의 check/iteration 전에 charge하고 한도 초과 시 `BudgetExhausted(stage,reason)`로 중단. 평가 중단 시 임시 forecast state 폐기, 완료된 BASE만으로 RISK 점수 대체 금지. 시간 측정 `performance.now()`는 진단 전용, CPU/브라우저 속도에 따라 결과가 달라지는 wall-clock 중단은 초기 기본 정책에 넣지 않음. 렌더 스레드 장시간 정지 실측 문제가 있으면 추후 coarse-first 작업 분할/worker 검토, 현 단계에서 비동기 엔진 개편은 요구하지 않음.

**예산 분배:** COARSE 첫 6쌍(대응 4쌍)은 기준/긴급/대표 서로 다른 seed(SAVE/확장/집중/방어 또는 실제 존재하는 것). 다음 최대 14쌍(대응 6)은 일반·공동·투자·복합·제거 이웃을 family round-robin, 최대 4라운드. 마지막 4쌍(대응 2)은 도약/일반 대비 또는 부족했던 family/마지막 국소 개선. 공개 후 신규 도약 없음이므로 그 quota는 복합/일반에 할당. 도약 후보가 긴급 대응 seed에 반드시 포함되어야 하면 해당 family 예약을 먼저 사용해도 전체 상한 동일. 한 family의 가능한 후보가 없으면 미사용 쌍을 다른 family에 재배정. DETAIL은 §13.6 shortlist 우선순위; 첫 두 쌍을 기준/최고에 예약, 이후 나머지. 이미 알려진 실제 부적합 후보/동일 canonical key는 쌍 소비 전에 제외. 임박 패배를 해결하는 대표 후보가 존재하면 최소 한 개를 cheap/complete queue의 앞에 두며 예산 소진은 기록. 초기 budget이 후보를 단 하나도 평가 못 하는 상황에서도 맵/현역 상태를 한번 확인해 불법 명령 금지. 맵·병력 증가로 비용이 늘면 새로운 평가를 줄이는 방식, 게임 규칙에 반해 병력 자체를 줄이거나 일부 적을 실제 상태에서 삭제하는 방식 금지.

**계산량 축소:** 모든 가능한 표적을 쌍별 재검토하지 않는다. 공간 인덱스/함대 AABB 및 실제 최대 사거리로 먼저 prune. 함선당 또는 mount당 최대 3개 유효 후보는 가까운 대상·낮은 EHP·실제 포각/차폐 후보를 조합하고 실제 가용한 표적 하나만 배정. COARSE는 함대/접촉별 방향/거리 셀과 동종 프로필 캐시, 무장 기여를 합친 뒤 ID별 피해를 나눠 격침 시 캐시 갱신. 현역 64×2에서 최악의 O(N²) 완전 쌍 반복을 그대로 실행하지 않는다. `FuturePolicy`는 후보 3개, 각 투자 번들 2개 이내 및 role당 2종으로 제한, 위 상한에 내부 work 포함. 위치/정산 계산은 거점 단위 공간 인덱스/진입 이벤트 공유. 불변 type/map profiles 및 동일 `(ruleRevision, mapRevision, type, directionCell, pose)` 기하 캐시 공유; 실제 candidate-specific 피해/점령/cash/계획 상태는 별개. 모든 캐시의 full key에는 session/observationRevision, scenario, resolution, rule/profile/policy revision, horizon 및 canonical plan key. pre/post reveal 관측은 새 session key. 다른 후보의 준비 지출 및 예비/배치 순서를 생략한 key 금지. canonical key는 실제 명령 좌표/전술/간격, 순찰 순서, 목표, 잠금/도약, 정상화된 번들 및 실제 배치 순서에 영향을 주는 요소, 배정 ID 및 policy version 포함. 의도 label만 다른 동등 행동은 한 후보로 취급하되 futurePolicy/작전 완료/재배치에 의미 있는 차이는 별도 key. 캐시 사이즈는 패스 내 평가쌍 상한 및 생성 budget에 맞춰 제한, 다음 실제 턴/관측 변경 시 폐기. 대용량 상태 전체는 최선·부모·shortlist만 보존, 나머지 완전 평가 요약으로 유지.

**안전 fallback:** 완전 DETAIL 및 COARSE가 하나도 없으면 `LegalFallback(B0)`를 사용. 실제 잠금은 유지하고, 기존 유효 명령/배정/자동 배치는 가능한 한 유지하며 새 구매·도약 금지. 이전 명령이 없거나 명백히 유효하지 않은 현역 함대는 HOLD 또는 (공개된 실제 HOME 점령 마감 전 진입 가능한 경우) 가장 빠른 합법 contest MOVE. 첫 턴의 초기 무명령 상태에서는 각각 별개 안전 일반/강화 거점 중 조건부 완료 ETA와 경제 효과가 가장 유리한 곳을 선택해 중복 목표 없이 legal capture fallback 가능(사거리/기한/지원 근거 없으면 HOLD). 적법 명령 후보를 최소 한 번은 생성하고 실제 상태를 직접 변이하지 않음. 무병력 재건의 경우 실제 rules와 자원/배치가 유효하고 즉시 최소 편성 가능한 기존 예비의 배정은 fallback 허용; 신규 구매는 정밀 비교 불가능할 때 금지하고 다음 턴 재평가(지속 fallback이 발생하면 진단의 주요 오류로 보고). fallback은 정상 AI 전략 선택이 아닌 오류/예산 보호 장치이며 항상 HOLD만 하는 AI를 완료로 인정하지 않음. 동일 조건 재실행 시 결과 결정론적.

### 13.8 실제 준비 세션 및 적용 계약 (D23)

**추가로 발견한 실행 제약(F15):** 현재 `simulation.js:135~142:createEmptyFleet`는 플레이어에 대해 이미 `emptyDraft && ships.length===0`인 함대가 하나라도 존재하면 새 draft를 만들지 못하게 한다. 함선 4척을 배정했더라도 `economy.deployReserves` 이전에는 실제 `ships`가 비어 있고 `emptyDraft`가 true이다. 현재 `main.js`의 시작 버튼에서 비로소 배치한다. 따라서 현행 플레이어는 최초 배치 대기 중인 draft를 여러 개 동시에 만들 수 없는 구조다. 기존 AI 내부 `fleetFactoryForReserve`를 직접 호출해 이 제한을 우회하면 동일 규칙 원칙 U02 위반 가능성이 있다. 이 제한이 의도된 게임 규칙인지 UI 작업 흐름의 제약인지는 코드만으로 확정할 수 없다. **기본안은 현행 플레이어 제약 유지**: 공통 `canCreateDraft`/`draftCapacity`를 사용하고 한 준비 세션에서 기존 제한이 허용하는 신규 draft만 생성. 3단계의 신규+신규는 공통 규칙이 허용할 때 생성되는 조건부 후보로 수정. 신규+복수 증원, 복수 기존 함대 증원, 예비 활용, 후속 실제 턴 신규 편성은 여전히 복수 투자로 구현한다. 준비 중에 AI만 배치/재구매 루프를 실행해 제한을 우회하지 않는다. 같은 턴 다수 신규 함대는 사용자 규칙 결정으로 양 진영 모두 '최소 편성 충족 draft는 추가 draft 생성 가능' 등의 대칭 정책을 채택할 때 자연스럽게 활성화 가능. 이를 이번 문서에서 무단으로 게임 규칙 변경하지 않는다. 최소 편성뿐 아니라 draft 생성 가능 조건을 RulesSnapshot/권위 API에 포함. UI의 기존 오류 메시지/동작을 보존. §12.6의 240점 두 신규 예시 및 §12.8 후보도 이 제약 아래 조건부이다. 신규+신규를 아예 설계에서 삭제하지 않고 제약을 입력으로 받도록 한다. 5단계에서 별도 규칙 승인이 없으면 현행 제한 유지로 명세 전달.

**세션 데이터:**

```
PlanningSession {
  matchId, turnId, phase: INIT|REVEALED|COMMITTING|COMMITTED|ABORTED,
  preB0Revision, postB0Revision, committedJumpIds[], publicNotices[],
  prePlan?, finalPlan?, normalizedBundles[], realFleetIdByVirtualRef,
  realShipIdByVirtualId, actionResults[], deploymentResults[],
  orderResults[], appliedOperations[], budgetSummary
}
```

- `isNewCombatTurn`(현재 PREPARATION, !result, turnId===0 || remaining<=0)과 실제 start가 같은 gate를 공유. 새 턴에서만 생성, 현재 실제 진행 턴 도중 추가 판단 없음. 이전에 제거된 수동 일시정지를 복원하지 않는다. session의 `turnId`는 다음 실제 전투 턴 번호. `lastCommittedTurnId`는 모든 준비 행동 및 배치/명령 최종화 이후 실제 세션 커밋 결과 기록. 호출 재진입은 phase/요청 ID를 이용해 중복 실행 금지. 단순 `preparationId`에 의존 금지. 게임 결과 또는 명백한 새 match/revision이면 계획 폐기, 이미 실행한 구매/도약은 소급 취소하지 않는다.
- 공개 전 B0: 해당 실제 턴 경계의 공개 상대 함대 snapshot, 공개 수입/잔고/거점, own actual state, 이전 공개 도약 기억만 전달. 새로운 상대 비공개 선언을 확인하여 pre-plan을 결정하는 행위 금지. 실제 양측 선언 존재 여부는 pre-plan의 자기 도약 선언이 끝난 뒤 공정 공개 오케스트레이터에서만 확인. 도약 수입 HUD의 `public`/`publicLocked` 불일치를 공유 공개 registry로 통일하되 새 숨은 정보 노출 금지. 공개 후 UI의 두 번째 시작은 동일 턴의 대응 확정이고 독립 경제 턴 아님.
- pre-plan은 전체 구매/작전/도약을 비교하지만 실제 도약 선언만 먼저 권위 `declareHyperspace`로 실행. 자기 새 도약 자격, 목적지, 전술, 기존 배정과의 충돌 재검증. 실제로 실패한 선언은 성공 목록에 넣지 않음. 남은 선언의 적법성은 독립적으로 확인. 각 성공 도약을 잠금 상태로 기록. 양쪽 성공 선언을 공개하고 세션 `REVEALED`인 경우 UI 반환하여 플레이어 일반 대응 허용. 구매/배정/일반 명령/배치 및 start 모두 보류. 한쪽 또는 양쪽 선언이 없으면 정상 단일 시작. 선언 공개 뒤 취소·새 선언·목적지 수정 금지.
- REVEALED에서 새 B0는 pre-plan과 같은 실제 턴 경계 공개 병력 및 규칙 + 양측 확정 공개 notice, 허용된 최신 공개 정보(공개 점수 등), 자기 실제 잠금 상태. 자기 pre-plan의 미실행 구매는 반영하지 않음. 상대의 대응 일반 명령/배정/예비/숨은 HP 접근 금지. 이전 패스의 U와 직접 비교하지 않는다. `allowJump=false`, 잠금 공통 조건으로 정상 투자/명령만 재탐색. pre-plan은 비교용 seed로 재정규화 가능하나 새 B0에서 완전 평가 필요. pre-plan의 선언 실패분은 일반 작전 후보로 국소 보정. 보유 상한/규칙이 바뀌는 정상적인 경우가 아니라면 불필요한 snapshot 재획득으로 비공개 정보 우회 금지.

**실제 현재 턴 커밋 순서 (D23):**

```
onStartPressed(state):
    if not isNewCombatTurn(state): return existing result / normal gate
    session = getOrCreatePlanningSession(matchId,nextTurnId)
    if session.phase == INIT:
        B0 = makePublicObservation(preReveal)
        P = planCurrentTurn(B0,allowNewJump=true)
        declareOwnJumpsOnce(P.jumps)
        notices = lockAndPublishBothTeamsSuccessfulDeclarations()
        if notices not empty:
            session.phase = REVEALED
            return awaitResponse  # 실제 구매/배치/명령 없음
        P = reconcileFailedDeclarationOrders(P)
    else if session.phase == REVEALED:
        B1 = makePublicObservation(postReveal,lockedNotices)
        P = planCurrentTurn(B1,allowNewJump=false)
    else if COMMITTING or COMMITTED: return stored result / resume unfinished phase
    validatePlanAgainstCurrentOwnStateAndRules(P)
    session.phase = COMMITTING
    applyInvestmentsOnce(P.normalizedBundles)  # draft, purchase, assign
    deployed = deployReserves(state,prepareUnitView)  # 원래 양 진영 권위 배치
    reconcileActualOwnDeployment(P,deployed)
    applyValidFinalOrdersOnce(P,actualOwnState)  # 성공한 병력/의존 관계 기준
    recordActualAppliedOperationsAndDecision()
    checkRecovery(state)  # 기존 호출 유지
    if not result: start(state,onRemoveShip)  # 실제 전투 턴 시작
    sealSessionCommitted()
```

실제 구현은 기존 `prepareEnemyAI`, `finalizeEnemyAI`, `main.js`의 호출 경계를 유지할 수 있다. `prepareEnemyAI`는 확정 투자 및 세션 결과 반환, 기존 `main`의 단일 `deployReserves`, `finalizeEnemyAI`는 모든 비잠금 최종 일반 명령/실제 결과 기록을 맡는다. 명령을 준비 단계에서 적용한다는 기존 원칙 유지. **가상 첫 배치 및 증원 자세 계약과 맞추기 위해 AI 일반 명령의 변경은 실제 배치 후 적용**한다. 기존 자동 배치에 필요한 진형 기본 상태는 기존 권위 정책 사용. 새로운 최종 전술/간격을 배치 전에 가상으로 적용하지 않는다. 기존 실제 player UI 동작·배치 순서 변경 금지. 만일 엔진이 특정 명령을 반드시 배치 전에 받아야 하는 경우 해당 명령의 공통 계약을 명시적으로 추출하여 양쪽 예측/실행 순서를 동일하게 맞춘다. 기존 engine `setCombatPolicy`, `setDefenseAnchor`, `setMovementPolicy`, `setDestination`, `setPatrolRoute`, `setFleetSpacing` 및 validateSize 등 권위 setter 재사용. 실제 명령은 snap/validate 이후 적용. HOLD는 stale defense anchor/순찰을 지우고 정상 MOVE 대기로 처리, KEEP는 전체 canonical order를 유지하고 setter 재호출하지 않는다. LOCKED에는 일반 명령/편성/간격 변경 금지. 실행에서 새 공격 표적/지연 명령/직접 좌표 변이 금지. 기존 `start`에서 사망 정리·도약 시작·roster 재구축은 유지한다.

**투자 및 배치 실패 보정:** 계획을 commit하기 전 현재 자신의 실제 합법 상태에서 전체 번들의 잔고/보유 슬롯/예비 중복/잠금/공간 제약 재검증. 실제 player 숨은 배치 충돌은 engine이 검증하며, AI는 배치 결과의 성공/실패와 자신의 실제 위치만 사용. `InvestmentBundle`은 targetFleetRef별 합쳐서 최소 draft 크기 및 실제 draft cap 확인. canonical bundle/line 순서로 고유 요청 ID `match:ENEMY:turn:bundle:line`, 성공 구매 결과의 실제 reserve ID 매핑. 엔진 실제 가격 사용, 응답 ok=false면 해당 가상 ID에 실제 매핑을 생성하지 않음. 신규 draft 생성 실패 시 그 번들의 신규 구매는 실행하지 않는다(예비 보유로 독립적인 합법 대안은 기존 계획에 명시된 경우만). 구매 성공/배정 실패는 OWNED 예비로 유지, 구매 전으로 되돌리지 않음. 구매 성공/배치 실패는 ASSIGNED/STAGED 유지, 일부 증원 배치만 성공 가능. 실제 `deployReserves`의 전체 양 진영 결과만으로 AI 성공 ID를 단정하지 않고 own roster/자기 예비 상태 변화와 실제 결과를 대조하여 ID별 `DEPLOYED/WAITING/FAILED` 기록. 두 팀의 비공개 병력 상태를 읽어 보정하면 안 됨.

각 작전은 `requiresFleetRefs, requiresShipIds(optional), minPresence, deadline, requiredLocalForce, acceptableFallbackOrders, dependsOnOperations[]`를 갖는다. 실제 성공한 매핑 및 기존 살아 있는 함선만 이용해 영향받은 작전의 최소 조건을 cheap ETA/Q/실제 진형으로 재확인. 증원 일부 실패해도 요구 충족이면 명령 적용. 부족하면 (1) 이전 유효 명령 유지, (2) 계획에 기록한 안전한 집결/철수/HOLD, (3) 마감 전 적법한 긴급 contest 중 원래 계획의 사전 정의 fallback을 순서대로 검토. 새 구매/새 도약/전체 전략 재탐색 없음. 지원 실패로 다른 작전이 최소 조건을 잃으면 해당 dependency만 재확인; 일반 명령 실패는 이전 실제 명령이 보존되었는지 확인하고 필요한 범위에서 복구/합법 HOLD. 신규 draft 미배치면 일반 명령 실행 금지. 관련 없는 성공 투자/작전은 유지. 실제 주문 기록은 가상 plan이 아니라 engine에서 받아들인 canonical order와 적용 결과만. 준비 중 실제 API 예외가 발생하면 세션의 phase와 ID별 적용 진행을 이용해 이미 처리된 구매/배정을 재실행하지 않음. 되돌릴 수 없는 실제 지출을 환불하거나 자산을 삭제해서 가상 결과에 맞추지 않음. 신규 실제 TURN 시작 이전에 세션이 막힌 경우 합법적인 부분 결과와 기존 유효 명령을 보존하고 오류 로그를 남김. 전투 턴 실제 시작은 한 번만. 중간 실패는 AI가 항상 실행 불가능한 상태를 정상 완료로 보고할 이유가 아님.

### 13.9 턴별 통합 의사코드 (D17~D23)

```
planCurrentTurn(B0, options):
    rules = validateRuleSnapshot(B0.rules)
    if invalid: return LegalFallback(B0, noPurchase=true)
    meter = makeBudget(options.revealed)
    analysis = analyzeAllZonesAndOwnFleets(B0, meter.gen)
    needs = buildStrategicNeeds(analysis, B0, meter.gen)
    initialOpponentIntent = {
        BASE: predictOpponentPreparation(publicProjection(B0), BASE),
        RISK: predictOpponentPreparation(publicProjection(B0), RISK)
    } # candidate-independent, charged once; no own hidden plan access
    base = legalKeepSaveIncludingAutomaticDeployment(B0)
    coarsePool = evaluateCoarseFair([base] + buildSeeds(needs), meter)
    parents = diverseTopComplete(coarsePool, width=3)
    for round in 1..4:
        queue = generateScreenedEditsRoundRobin(parents, needs, meter.gen)
        evaluated = evaluateCoarseFair(queue, meter)
        coarsePool.addComplete(evaluated)
        parents = diverseTopComplete(coarsePool, width=3)
        if stopConditions or budget exhausted: break
    if no complete coarse: return LegalFallback(B0)
    shortlist = reserveBaseBestAndAlternatives(coarsePool)
    detailPool = evaluateDetailed(shortlist, meter)
    selectionPool = consistentResolutionPool(coarsePool, detailPool)
    P = bestLegalPlanWithOrdinaryJumpAlternative(selectionPool)
    return P or LegalFallback(B0), trace

Evaluate(B0,P,resolution,meter):
    key = canonicalSessionPlanKey(B0,P,resolution,policyVersion)
    if cachedComplete: return cachedSummary
    for s in [BASE,RISK]:
        st = makeDetachedState(B0,s)
        applyPreparation(st,P.current,initialOpponentIntent[s])
        for k in 1..K:
            if terminal(st): break
            if k>1:
                ownIntent,oppIntent = independentFuturePolicies(st,k,s,meter)
                applyPreparation(st,ownIntent,oppIntent) # shared deployment and clock
            r = DETAIL if resolution==DETAIL and k<=3 else COARSE
            advanceCombat(st,k*T,r,meter)
            recordCheckpointAndDelta(st,k)
            if k==3 and resolution==DETAIL and not terminal(st):
                st = toCoarsePreservingState(st)
        results[s] = buildResult(st, B0)
    if both complete:
        assessment = commonComparatorKeys(results,P,B0)
        cacheComplete(key,assessment)
        return assessment
    else: discardPartialAndReportBudgetFailure()
```

`initialOpponentIntent`는 pre/post reveal 관측 및 실제 scenario로부터 계산하고 후보 P가 영향을 미치지 않는다. `applyPreparation`은 실제 순서와 legality에 맞는 가상 구매·배정·배치·명령·도약 시작을 실행(양측의 미래 명령 선택은 독립, 공유 가상 배치는 실제 ID/순서의 근사). 실제 score tick phase 및 기존 도약을 초기화하지 않는다. plan normalization, future intents, trace 및 work budget의 예외는 안전하게 처리하되 동일 게임 규칙 위반을 허용하는 fallback은 없음. 모든 forecast 함수는 실제 state를 변이하지 않는다.

### 13.10 진단과 대표 확인 (D24)

최근 10개 실제 턴의 유한 기록 및 현재 세션의 요약. 기존 `?profile=1`의 `AI decision` 로그 확장. 모든 후보의 상세 타임스텝 및 매 무장 쌍을 저장하지 않음. 선택된 계획 및 기준/대표 대안 최대 5개의 summary, 종류별 생성·기각 통계, 단계별 budget·cache hit/abort 원인, 실제 적용 ID만 보존.

| 진단 자료 | 필수 항목 |
|---|---|
| 입력 | match/turn/session, rule/map/profile/policy revision, 실제 T/Ht/Hs, cash, 공개 수입 구성, 소유/peak, visible/known/unknown opponent, own ID별 보유/가용 수 |
| 전략 | 안전/경쟁 확장 수요, 본진/경제 마감, 국지 전력·합류/부족량, 선택·기각 이유 |
| 계획 | 실제 선택 orders/operationId, 구매/예비·신규/증원 ID 및 비용, 각 역할의 대표 함종과 수량, 복합 투자 또는 SAVE 대안, 도약/일반 비교 |
| 평가 | 해상도, BASE/RISK outcome 및 time/uncertainty, k별 cash/asset/소유/가용 병력, U_flow/Psi/terminalBonus/margin/U_adj, first-turn comparator, 예상 현금·병력·거점 경로 |
| 계산량 | 단계별 pairs started/completed/aborted, work 사용/한도, 생성·축소·중복·cache, fallback 원인, 실제 경과 ms |
| 실제 실행 | 선언 잠금/공개, 실제 구매 가격/ID/배정/배치 결과, 명령 성공/실패·실제 적용 canonical order, 국소 보정 및 의존 작전, session phase |
| 다음 턴 | 실제 자기 지출·총수입(가능하면 이벤트 ledger), 순잔고 변화, 실제 소유권·점령·기존 ID 격침/회복/합류, 공개 적 위치/수/수입 변화, 이전 t=T 예측과 오차 |

`actual vs forecast`는 동일 관측 기준과 동일 전투초를 사용. 실제 상대 총 지출/자산은 공개되지 않으면 UNKNOWN, 순잔고 변화만 비교. 준비 중 player 구매가 점수에 섞이면 총수입으로 역산하지 않음. 실제 자기 전투 상태와 예측 초기 상태(B0+실제 구매/배치)의 차이 구분. 이전 턴의 실제 작전의 진행/완료/정체를 먼저 기록한 뒤 새로운 operation record 저장. 정체 2턴, 거리 및 점령 오차 §12.10의 grid/coarseDt 기준을 초기값 확정. 경합으로 점령 방해 성공, 정상 진행 중인 HOME 60초, 정비 및 합류 대기 등은 단순 무이동/무진행으로 정체 처리하지 않는다. 실드가 가득 찬 병력의 정비 가치를 부풀리지 않음. 관측 누락을 격침으로 분류하지 않는다.

대표 확인은 설계 계약을 검산하는 최소 범위이며 각 행마다 독립 테스트를 생성하라는 뜻이 아니다. Codex 작업은 전체 필수 구현과 실제 게임 연결을 우선한다. 다음 수치는 초기 규칙 기준의 손계산 및 논리 예시, 실측 결과 아님.

| ID | 대표 상황 및 기대 계약 |
|---|---|
| I01 | 현행 T=30, Ht=90, Hs=180. t=30 종료 정산 후 t=30의 구매는 k=2, t=90 이후 구매는 tail 소유. 같은 수입/구매를 두 번 계산하지 않음. scoreInterval 변경에도 실제 정산 phase/금액 적용. |
| I02 | 120점 구매: B0 대비 E=-120,A=+120, λ=.6이면 -48. OWNED 예비 배정은 E=A=0. 새 구매 배치 실패 후 reserve 보유 유지. |
| I03 | 일반/강화/HOME 각각 10/30/60초, .8 HOME 진행에서 12초 잔여. 거점 경합 및 충전 점유 자격, 실드 5/7.5/s 교전 회복과 HP 비전투 회복 동일 규칙. HOME 동일 권위 틱 동시 완료는 DRAW, 정산 전 종료. |
| I04 | 4+4 대 6의 동시 참여와 순차 교전 차이: 지원 합류 이전 4척만 해당 교전 D/E; 출현면의 실제 전장 참여는 유지. 격침된 함선의 다음 화력 제거, 동일 구간 동시 피해. |
| I05 | 초기 두 개의 안전 거점과 2함대: 분산 seed, 연속 점령 및 양측 재투자 전망. 가상의 future policy는 실제 게임 명령을 변경하지 않음. |
| I06 | 복수 투자: 기존 함대 두 증원 또는 신규+증원 합법 후보. 현행 단일 대기 draft 제한에서 신규+신규는 제외. 양쪽 공통 draft 정책 허용 시에만 생성. |
| I07 | 초기 배치/증원 자세 누락 없는 평가. 구매·배정·배치의 일부 실패 후 기존 자산 및 성공 독립 작전 유지, 영향 작전만 보정. |
| I08 | 현재 공개 적의 숨은 명령/HP/예비를 바꿔도 공개 상태 동일하면 pre-reveal 선택 동일. 공개 도약 후 대응 패스만 새로운 공통 B0. 같은 실제 턴 구매 1회. 도약 준비 팩션 수입 패널티 1회. |
| I09 | COARSE 최선 DETAIL 미완료 → 동일 COARSE 순위로 선택. 부분 BASE/RISK로 순위 갱신 없음. 모든 평가 실패 fallback 로그. |
| I10 | 64→128 보유 상한 및 유효 맵 크기/함종 제원 변경 시 계산값·후보가 달라지고 예산 한도에서 실행. 고정 병력 목표 금지. |

실제 코드 테스트는 Codex에게 맡긴다. 구현 후 기존 핵심 계산/명령 테스트 및 대표 실제 턴 연결, 경제 투자·배치, 초기 확장 및 도약 공개/실행 중 가능한 경로만 확인. 모든 상태/함종/맵 조합 전수 검사, 장시간 AI 대전, 승률/정밀 벤치마크 및 계수 최적화 제외. 이전 기준 커밋의 `simulation.test.mjs` CDN/회귀 실패를 이번 설계에서 해결했다고 주장하지 않음. 실제 구현에서 외부 검증 실패가 잔여 코드 구현을 가로막지 않으면 독립 작업 계속. 구현 상태와 검증 상태 분리. 이 문서는 실행 가능한 코드나 검증된 성능 수치를 제공하는 것이 아니다.

### 13.11 설계 결정 검토 및 5단계 전달

| 항목 | 4단계 확정 기준 | 기존 설계와의 관계 |
|---|---|---|
| 시간축 | 3턴 DETAIL + 4~8턴 전체 horizon, 경계 이벤트 단일 소유 | P01/P02/P03 구체화 |
| 미래 정책 | 후보 3개/최대 두 투자 번들, 단일 이벤트 추정, 재귀 없음 | §11.6 중첩 coarse lookahead 대체 |
| 평가 | 공통 B0, λ=.6/ρ=.4, 초기 3턴 무할인, 이후 .9, 제한된 1턴 Ψ | P04 확정 및 Ψ=0 수정 |
| 승패 | 첫 턴 최악·BASE 우선, 상세 합의 승패, 나머지 bounded terminalBonus | §6.4 전체 Hs 사전식 비교 수정 |
| 안정성 | 동일 B0에서 operation당 15, 새 도약 계획당 30(중복 방지) | §12.10/P06의 parent-dependent margin 대체 |
| 탐색 | cheap 선별 → COARSE 폭 3×4라운드 → DETAIL 재평가, 동일 해상도 fallback | §12.8 구체화, 전수 탐색 금지 |
| 예산 | pre24/10·post12/5 평가쌍 및 work meter, 미래 정책 포함 | v1 고정 64쌍 및 무장 검사만의 예산 교체 |
| 실제 적용 | 공개 전 선언만, 최종 구매·배치·명령 한 번, 부분 실패 국소 보정 | 기존 main/prepare/finalize 사용 |
| 복수 신규 | 현재 플레이어 단일 대기 draft 제약 보존, 양쪽 공통 허용 시 활성화 | F15에 의해 §12.6 신규+신규 조건부로 개정 |
| 진단 | 실제 applied operations, k별 예측·실제, work/해상도 및 실패 기록 | 기존 10턴 profile 활용 |

4단계에서 확정한 수치/알고리즘은 코덱스에 전달할 초기 구현 기준이다. 최적화·튜닝 여부는 실제 사용자 검수 이후의 별도 작업. 특히 (1) coarse 근사와 자동 교전의 실제 집중 사격 차이, (2) 초기 work cap이 큰 전투에서 너무 작아 coarse fallback이 빈번해질 가능성, (3) 장기 terminalBonus/discount로 인한 경제 승리의 과대·과소평가, (4) 상대 가상 구매 정책의 불확실성, (5) 현행 단일 draft 제한으로 동시 독립 확장이 제약되는 점은 명시적인 한계이다. 현재 단계에서는 직접 코드나 저장소를 수정하지 않았으며 실행/성능 검증을 수행하지 않았다. 기존 명세의 모든 예외 수용 기준을 새 테스트로 추가하는 작업은 요구하지 않는다.

**5단계 전달 계약:** 최신 누적 문서를 다시 읽고, §13의 개정이 우선하는 부분을 중복 없이 정리해 독립 구현 명세를 작성한다. 최신 저장소 및 사용자 추가 결정 확인. D01~D24/U01~U04에 대한 실제 모듈/데이터/알고리즘/권위 API/이벤트·회계·예산·종료 조건 계약을 일관된 형태로 작성. 사용자 승인 없는 기존 룰/UI 권한 변경 금지(F15는 별도 결정 가능). Codex 프롬프트에서는 실제 기능 구현 및 기존 연결을 최우선, 추가 설계 논의와 검증 과밀화 제외. 미구현/부분 구현과 미검증을 구분. 설계 문서/프롬프트가 완성되어도 실제 구현 완료를 의미하지 않는다.

## 14. 5단계 — 최종 설계 검토 및 구현 인계 (revision 1.0)

기준 SHA `8d278423e13edd4cfeb70b0ef9aefaf52f369019` 재조회 결과 변경 없음. 0.4 문서의 모든 절을 읽고, v1.0의 무장·기동 계약 및 이전 단계에서 확인한 실제 `scoring`, `economy`, `simulation`, `main`, `enemy-ai` 경로를 대조했다. U01~U04 유지. 아래 결정은 최종 구현 명세에 반영되며, 역사적 §1~13의 잠정·상충 표현보다 우선한다. 구현 및 플레이 검증은 하지 않았다.

### 14.1 유사 사례 검토와 적용 한계

- [Wesnoth Experimental AI](https://wiki.wesnoth.org/Experimental_AI), [AI Recruitment](https://wiki.wesnoth.org/AI_Recruitment): 실제 경제/회복/모집 후보와 예상 교전 지점의 병종 분석. 거점 우선 강제나 목표 병종 비율은 채택하지 않는다. 점령·생존·후속 확장 결과가 구매를 정당화해야 한다.
- [Petra AttackManager](https://docs.wildfiregames.com/javascript/petra/attackManager.js.html): 실제 병력 및 상한의 공격 계획 연결. 인구 수치나 공격 유형은 이식하지 않는다.
- Churchill & Buro, 2011, [Build Order Optimization in StarCraft](https://ai.dmi.unibas.ch/research/reading_group/churchill-buro-aiide2011.pdf): 주어진 목표 병력의 제약하 생산 계획. 본 게임은 점수가 승리 재화이고 즉시 구매 가능하므로 목표 전력 자체와 SAVE도 함께 비교한다.
- Stanescu, Barriga & Buro, 2015, [Using Lanchester Attrition Laws for Combat Prediction in StarCraft](https://doi.org/10.1609/aiide.v11i1.12780): 빠른 소모 예측과 잔존 병력. 이 게임의 Q는 후보 선별, 실제 화력·피해·격침·정비에 의한 소모를 전망한다. 논문의 계수와 실제 승률을 이식하지 않는다.

이번 재검토는 공개 Wiki·소스 및 연구 검색 초록/서지에 근거하며 논문의 전문 재분석이나 Fleet Doctrine의 실증 연구가 아니다. 세부 AI 계수 및 예산은 프로젝트 설계 결정이다.

### 14.2 최종 정합성 수정 결정

| ID | 검토 결과 | 최종 계약 |
|---|---|---|
| D25 | §13.7의 고정 80k/220k 후보별 work 상한은 많은 함선이 성장하는 6턴 전망에서 모든 후보 중단을 유발할 수 있음. work는 시간 단위가 아니고 실측되지 않았음. | 총 stage 및 패스 상한, 평가쌍 상한은 유지. 80k/220k는 목표값, 한 평가쌍의 실제 hard cap은 해당 stage 기본 예산의 1/3 내림(남은 예산과 min); 기준 및 서로 다른 대표 대안의 평가를 우선 예약. 완료 가능하면 같은 평가를 이어가되 soft 초과 기록. 총량 증액·부분 결과 비교 없음. 아래 상세 계약 참조. |
| D26 | 미래 정책과 평가기의 역할이 겹칠 수 있고, 상세 합의 WIN에서 불확실한 승리가 과대평가될 수 있음. | FuturePolicy는 동일 공개 view의 유한 이벤트 후보 평가만 실행. 승패 시간 bin/uncertainty 및 margin을 명시적으로 단일 comparator로 정의. uncertain WIN은 상세 합의 WIN의 구성에 포함하지 않음. |
| D27 | 기존 single-draft 제약, 예비/가상 출현·합류, 상대 공개 잔고의 해석에서 잘못된 특권 위험. | 양 진영 공통 draft cap을 적용(현재 한 개), 예비 배정과 구매 분리, 실제 배치 직후 활성·합류 별도. 상대 숨은 구매/예비/명령 조회 금지. pre/post 별도 B0, 공개 도약만 추가. 기존 플레이어 기능/권한 유지. |
| D28 | 모든 평가가 중단되면 계속 HOLD·SAVE가 될 수 있고 초기 확장 문제를 반복할 수 있음. | 결정론적 합법 fallback은 모든 실제 턴에서 긴급 HOME 경합, 이전 유효 명령 유지, 완료·유휴 함대의 안전 확장, 기존 예비로 즉시 재건 후보를 사용. 신규 구매/도약 금지. 반복 fallback은 정상 품질로 간주하지 않음. |
| D29 | v2 문서가 v1 무장·기동의 핵심 공식 및 일부 함수 정의에 의존. 단계별 역사 문서를 구현 계약으로 전달하면 충돌. | 독립 명세에 해당 공식과 조건을 포함하고, 이전 문서의 모든 잠정값·후속 단계 참조를 제거/개정. 기존 엔진 구현을 재사용하며 동일 규칙의 복제 상수 금지. |
| D30 | 검증 과밀화 및 기존 v1 완료 보고와 실제 미완료의 혼동 위험. | 필수 구현 범위 전체를 실제 게임 시작/구매/배치/명령에 연결. 대표 확인만 수행. 외부 테스트 차단과 기능 결함 구분; 임의로 필수 범위 축소 금지. |

### 14.3 계산 예산 최종 조정(D25, D28)

§13.7의 stage/work 단위 및 pair quota는 유지. 기존 per-pair 상한 80,000 COARSE / 220,000 DETAIL은 **soft target**으로 바뀐다. stage의 기본 예산을 G라 할 때 `pairHard=min(stageRemainingAtStart,floor(G/3))` (COARSE pre 640k/post 320k, DETAIL pre 733333/post 366666). 두 전망과 future 정책 포함 합계. 동일 평가를 다시 처음부터 시작하지 않는다. 첫 기준과 서로 다른 대표 대안은 각 최대 G/3까지 우선 예약; 실제로 사용하지 않은 여유만 다음 후보에 제공. 대안 자체가 없으면 예약을 해제. stage 사이 이월은 전체 합계 제한 내에서만, per-pair hard cap의 G는 해당 stage의 원래 기본 예산으로 고정. 후보별 중단과 계산량이 달라져도 동일 horizon·정책을 유지. soft 초과는 진단. 남은 stage work가 이전 동일 해상도 완전 평가쌍의 최소 비용에 미달하면 새 후보보다 기존 complete pool로 종료; 미완료 비교 없음. 첫 기준/대안이 실패해도 남은 예산에서 다른 유효 후보 시도. 24/10 및 12/5는 최대 쌍 수이지 보장 횟수 아님.

집계 계산은 정산 1회마다 무장/전체 공간 인덱스를 새로 계산하지 않는다. 변화 없는 구간의 포각/접촉·점유·회복 자격을 캐시하고, 실제 정산 횟수 및 동일한 반올림과 승리 시점을 보존하는 범위에서 사건을 묶을 수 있다. 조건 변화(진입, 이탈, 피해, 격침, 회복 상한, 점령, 합류, 턴 경계) 전후 구간을 분리. work charge는 실제 방문 항목 수, 묶음 안의 ID/정산 이벤트 비용도 숨기지 않는다. 중복 재계산을 피하되 계산 편의를 위해 함선을 삭제하거나 게임 규칙을 바꾸지 않는다.

`LegalFallback`은 no-purchase/no-new-jump, 실제 규칙/관측이 유효할 때만 다음 순서: 잠금 유지; 현재 공개 HOME의 적 점령 마감에 맞는 가장 빠른 적법 contest 1개 이상(다른 긴급 작전과 ID 중복 금지); 기존 유효·미완료 명령 보존; 남은 유휴/완료/무효 함대를 안전 확장 후보에 distinct assignment(실제 entry+capture, 상대 contest/fire ETA, ΔR, 안정 ID로 우선, 안전하지 않으면 HOLD); 실제 OWNED 예비만으로 즉시 최소 편성 완료 가능하고 draft cap/공간을 확인한 재건만 허용. 안전 거점 없음이면 HOLD/기존 정비 대기. 현재 게임에 해당하는 안전 확장의 의미는 §11.4. 필수 규칙이 누락된 경우 새 명령/구매 대신 마지막 적법 명령 및 잠금 유지, 명백한 무효 명령은 권위 HOLD. 후보 생성 work의 10%를 fallback 계산에 예약한다. 기존 분석 캐시를 재사용하며 예약 소진 시 적법 KEEP/HOLD로 종료한다. 실제 권위 커밋 및 필수 합법성 검사는 탐색 work와 분리 기록. fallback 연속 2턴이면 `PERSISTENT_BUDGET_FALLBACK` 진단, 대표 플레이에서 항상 fallback만 하는 것은 정상 연결 완료가 아님. 고정 수치가 충분하다고 보장하지 않는다.

### 14.4 평가 및 실행 명료화(D26~D29)

- 한 후보의 `consensusDetailed`는 Ht까지 두 전망 모두 DIRECT WIN이면 +1, 두 전망 모두 LOSS이면 -1(uncertain loss 포함), 그 외 0. §13.5의 첫 턴 uncertain WIN=0, LOSS=-1 유지. 동시 HOME 완료가 동일 권위 틱으로 판별되면 DRAW; 근사 구간에 선후 불명일 때 양측 완료를 확정 DRAW로 처리하지 않고 가능한 자기 패배를 보수적으로 LOSS/UNCERTAIN으로 기록. 이것은 예측의 위험 분류이지 실제 게임 결과 변경 아님. 종결 보너스는 해당 계획의 consensus가 ±1이면 양쪽 모두 0, 아니면 terminal>T에서 B*d_k*r; UNCERTAIN WIN은 반. 시간 bin은 `ceil(t/dtDetailedMax)` 공통, U는 `round(U*100)` 정수 비교. 면제는 더 높은 사전식 승패 키가 이기는 것으로만 구현한다.
- 안정성 margin `15*countReleased + (newJumps?30:0) - (newJumps && atLeastOneReleasedByJump?15:0)`; 기존 작전 해제 중복 제거. 동일 평가 해상도에서 일반 기동 대안을 평가했으며 도약 계획이 comparator로 그 대안을 실제로 이겨야 선택. 공개 이후는 신규 도약 0, 이미 잠금된 도약에는 추가 margin 없음.
- 미래 정책의 대표 3개: 항상 SAVE(유효 기존 배정과 저비용 작전 개선 포함), 안전 확장/재건/예비 활용 중심 1개, 국지 전력 보강/방어 중심 1개. 유효한 한쪽 수요가 없으면 다른 대안/복합 패키지로 채움; 긴급 승패 대응이 있으면 가장 낮은 비긴급 대안 대체. 각 대표 plan은 현재 준비 단계 한 번, 최대 2번들. RISK의 상대는 같은 공개 상태로 경쟁 확장/집중의 더 위협적인 대안을 우선 생성하되 상대 관점 Q_policy/terminal로 비교. 무조건 최대 소비 또는 후보별 AI 숨은 계획에 반응하지 않는다. 실제 점수 공개값을 초기 cash로 삼고 미공개 예비는 UNKNOWN, 그 가상 상태의 명시 자산만 보유 하한으로 사용. 미래 생산은 그 전망의 현재 가용 잔고와 고유 슬롯으로만 제약. 알려지지 않은 기존 예비가 있을 가능성은 기록하되 추가 자원을 창조하지 않는다.
- 명령 적용은 권위 API. 신규 draft 생성 cap은 이미 존재하는 미배치 draft 포함 1개(현행 플레이어의 조건). AI만 일괄 배치 후 다시 생성하여 우회 금지. 기존 함대 복수 증원과 신규+증원은 필수 구현. 실제 배치 실패·권위 API 예외는 해당 실행 단계 기록과 실제 결과로 복구. COMMITTING 재진입은 완료된 ID/단계 skip, 미실행만 안전 재개, 불가능하면 합법 부분 결과 기록 후 턴 시작 여부 결정. 한쪽이라도 성공한 도약 선언이 있으면 공개 및 대응 패스를 진행하며, 양쪽 모두 없을 때만 단일 시작한다. COMMITTED는 새 턴 시작 성공 또는 정상 RESULT 이후에만 기록. 게임 시작 중복 금지. 권위 API의 실패가 의도한 기능을 실제로 막는다면 미완료로 보고한다.
- v1의 명목 DPS, 포각, 이동/정착 모델을 독립 명세에 통합하되 옛 함종 CSV 수치는 이식하지 않는다. 선회·기동·전술의 정확한 실행은 엔진에 위임. 기존 10/30/60 점령·정비는 변경하지 않고 공통 규칙으로 추출·재사용.

### 14.5 최종 산출물과 제한

- `fleet-doctrine-enemy-ai-design-v2.0.md`: 전체 설계 기록(본 문서), Revision 1.0.
- `fleet-doctrine-enemy-ai-implementation-spec-v2.0.md`: 현재 유효한 구현 계약만 수록하는 독립 명세. U01~U04 및 D01~D30의 구현 의미 보존.
- `fleet-doctrine-enemy-ai-codex-prompt-v2.0.md`: 실제 구현 범위와 적용 순서, 최소 확인, 종료 및 보고 계약. 누적 이력 문서를 동시에 구현 규범으로 사용할 필요 없음.

이번 작업은 정적 코드와 누적 설계 검토, 문서 작성이다. 실제 저장소 변경, 실행·승률·성능 검증 없음. 이전 v1 추적 문서의 CDN/회귀 실패 및 AI 구매/도약 실제 실행 미확인을 해결했다고 주장하지 않는다. 명세의 수치와 근사 모델은 초기 구현 기준이며, 사용자 플레이에서 개선 효과를 확인해야 한다. 신규 함대 생성 제한은 이번에 변경하지 않았다. 실제 코드와 후속 사용자 결정이 달라지면 구현 전 확인하고, 근거 없는 설계 폐기나 다른 게임 규칙 변경 없이 필요한 연결만 조정한다.


## 15. 5단계 재진행 — 최신 main 적용 및 AI v2.1 인계 (revision 1.1)

### 15.1 검토 범위와 근거

2026-12-03 기준 main 재조회: `30a734e1dca1c00a7bc189aa222b64aca3f5c932`, 검수 당시 main과 identical(ahead 0). 1.0 누적 설계, 독립 833행 명세, 41행 프롬프트를 읽고 기존 알고리즘·계수·데이터 계약을 유지하면서 현재 런타임과 충돌하는 계약을 직접 개정했다. 과거 §1~14는 역사적 기록이지 최신 실행 지시가 아니다. 신규 구현 책임은 D31~D36이며 별도 사용자 규칙 재설계가 아니다.

| 확인 근거 | 변경 내용 및 영향 |
|---|---|
| [`be3bd0ad`](https://github.com/KimJ6/Fleet-Doctrine/commit/be3bd0adc6a71edf86e2f38eefd4f1664bd88778) | Vite/npm, ESM, 배치 기하/도약/참여 권한 정비, 강화 귀속에 따른 점령 시간, 일시정지/배속 |
| [`30a734e1`](https://github.com/KimJ6/Fleet-Doctrine/commit/30a734e1dca1c00a7bc189aa222b64aca3f5c932) | GLB 사전 빌드 및 메타데이터, proxy 안전·근사 조준, 표적 공유, 인스턴싱/풀링, Pages 빌드 |
| [`scoring.js:153`](https://github.com/KimJ6/Fleet-Doctrine/blob/30a734e1dca1c00a7bc189aa222b64aca3f5c932/web/scoring.js#L153) | ENHANCED의 자기 affinity 점령은 captureNormal, 상대 affinity는 captureEnhanced; 감소는 현재 claimant 기준 |
| [`main.js`](https://github.com/KimJ6/Fleet-Doctrine/blob/30a734e1dca1c00a7bc189aa222b64aca3f5c932/web/main.js) | Start 이벤트에서 여전히 동기 prepareEnemyAI→deployReserves→finalizeEnemyAI→start; RUNNING pause/speed UI |
| [`ship-view.js:135–151`](https://github.com/KimJ6/Fleet-Doctrine/blob/30a734e1dca1c00a7bc189aa222b64aca3f5c932/web/ship-view.js#L135-L151) | 생성된 metadata.spawnRadius와 metadata.weapons[].aiProfile을 state.shipSpawnRadii/aiWeaponProfiles에 공급 |
| [`최적화 설계 §9`](https://github.com/KimJ6/Fleet-Doctrine/blob/30a734e1dca1c00a7bc189aa222b64aca3f5c932/docs/design/Fleet-Doctrine-Optimization-Design.md) | D1은 발전형 AI에서 단일 Worker, 순차 평가, 공개 관측과 권위 커밋 분리. D2 전체 시뮬레이션/Pool은 별도 조건부 |
| [`구조 정비 명세`](https://github.com/KimJ6/Fleet-Doctrine/blob/30a734e1dca1c00a7bc189aa222b64aca3f5c932/docs/design/Fleet-Doctrine-Phase1-Structural-Preparation-Spec.md) | 길이가 아니라 시스템·생명주기·실행 환경·공통 재사용에 따른 모듈화. 현재 Worker 실행은 당시 제외되어 D1로 이관 |

Wesnoth의 맵·교전별 모집과 거점 경제, StarCraft 생산계획의 제약하 목표 병력, Petra의 실제 보유 상한·공세, 란체스터 기반의 국지 소모 추정은 §14.1의 채택 원리를 유지한다. 이번 변경은 사례를 새로 검증한 실증 연구가 아니며 해당 접근을 현재 시스템에 연결하는 검수다. 공개된 최신 main만 확인했다. 미커밋 또는 다른 브랜치의 Worker 구현이 존재할 가능성을 배제하지 않는다. Codex는 현지 최신 작업트리를 확인하여 있으면 재사용한다.

### 15.2 결정 및 우선순위 변경 기록

| ID | 상태 | 결정 및 기존 설계 개정 |
|---|---|---|
| F16 | F | 현재 일반/자기 귀속 강화/상대 귀속 강화/HOME 점령 시간 10/10/30/60초. §1~14의 단일 강화 30초 기록은 당시 값으로만 보존. |
| F17 | F | 최신 RUNNING 일시정지·재생·0.5/1/2배속. 정지 중에도 명령 변경 제한 유지. |
| F18 | F | 최신 GLB metadata 및 Vite 배포; 기존 동기 AI 실행 경로 확인. D1은 설계상 이관되었지만 main에는 정상 AI Worker 경로가 연결되지 않은 상태. |
| D31 | D | 실제 main의 진영별 captureDuration(type,affinity,faction,rules)과 claimant 기준 감소를 공통 함수에서 읽고 모든 ETA/미래 정책/회계 예시를 개정. U04의 회복 규칙은 유지. |
| D32 | D | D1 단일 module AI Worker를 필수 구현 범위로 이동. BASE/RISK 및 shared meter는 내부 순차, 기존 COARSE/DETAIL·U·예산 유지. D2/Pool/SAB/GPU/권위 이전 제외. |
| D33 | D | 공개 DTO 및 revision별 immutable GLB 수치 프로필, Vite statically resolved Worker entry, main 권위/순수 계획 분리. 공통 모듈 재사용, 자산·렌더링 최적화 보존. |
| D34 | D | 비동기 세션 PRE_PLANNING/POST_PLANNING, 요청 stamp와 준비 권위 잠금, 공정 공개 후 일반 대응만 허용, stale/중복 무효화, 실제 한 번 커밋. D23/27의 동기 의사코드 대체. |
| D35 | D | Worker 오류 시 유효 세션에서만 기존 bounded LegalFallback, main 고비용 동기 재시도 금지, watchdog 초기 60초(장애 복구 전용, 정상 결과 시간순위 변경 금지), separate timing diagnostics. |
| D36 | D | 기존 V01~V09 유지·연결 개정, V10 Worker/V11 최신 최적화 통합 추가. 기존 대표 확인에 Worker/최신 빌드 확인만 결합; 실행 및 구현 우선, 전수 검증 불필요. |

### 15.3 게임 규칙 정합성 및 전략 영향

`captureSec[team]`를 현재 `zoneCaptureSeconds(zone,team)`에서 얻고, 점령 진행에 실제 점령 진영을 전달한다. 비경합 감소 시 저장된 claimant의 점령 시간을 이용한다. 상대 진영이 새로 기여하는 경우 진행도를 초기화하고 새로운 claimant 시간으로 증가. 경합은 정지, 기존 소유는 유지, 충전 함선은 물리 점유만 가능. 공통 회복률·승리·정산 순서 불변. 예: 진행률 .5인 ENHANCED는 claimant가 affinity이면 5초, 상대이면 15초 남음. 이전 120점/이동 20초/추가 수입 +2/s 예시에서 자기 귀속 강화는 일반 거점과 같은 30초 완료·90초 회수·180초 순현금 +180점, 상대 귀속 강화만 50초 완료·110초 회수·순현금 +140점. 정산 경계/교전 손실/적 수입 차단은 별도. 자기 귀속 강화 거점은 기존에 예상한 점령 지연이 없어지고 교전 회복 가치는 여전히 존재한다. 별도 가중치를 더하지 않고 실제 전망이 선택하게 한다. `maxCaptureSec`는 실제 모든 zone×team의 최대. 그 밖의 평가 기간·계수·탐색 예산은 재선정하지 않는다.

일시정지 및 배속은 렌더/실시간 대 전투초 진행 제어다. 전투가 정지되었다고 PREPARATION으로 바뀌거나 AI 새 턴이 생성되면 안 된다. 새 실제 턴 준비에서만 PRE 요청과 필요한 POST 요청. 최신 재생 제어 및 오디오, 입력 정책을 변경하지 않는다.

### 15.4 모듈 및 Worker 상세 결정

최종 v2.1 명세 §10.5와 §11이 완전한 실행 계약이다. main은 실제 상태, 렌더/GLB, 공개 관측 및 커밋을 소유한다. Worker는 공통 순수 규칙과 detached DTO만으로 분석/후보/전망/탐색 전체를 수행한다. 불변 프로필은 초기화/변경 revision에 한해 공급; 매 후보나 매 턴의 재로딩 금지. Vite module Worker entry와 상대 base 유지, DOM/renderer/권위 engine import 금지. 단일 장수명 Worker와 structured clone 기본, 필요할 때 전용 숫자 배열 Transferable; 원본 버퍼 detach 금지. Worker 내부 순차이므로 실제 AI wall time 단축은 보장하지 않는다. 기존 총 work 4.52M/2.26M, COARSE 24/12, DETAIL 10/5 유지. 정상 결과의 결정론적 예산과 장애 watchdog을 분리한다.

Main의 비동기 session은 INIT→PRE_PLANNING→(REVEALED→POST_PLANNING 또는 바로)COMMITTING→COMMITTED. match/turn/preparation/request/pass/observation/rule/map/profile/policy revision 및 Worker generation을 검증하고 stale/중복 결과는 아무 실제 효과 없이 폐기. 요청 시작과 commit 중 준비 상태 변경을 권위 gateway에서도 잠그고 카메라/UI 읽기는 계속. 공개 후 두 번째 Start만 POST 실행. 이미 공개된 도약은 오류·재초기화로 취소하지 않는다. 오류/timeout이면 아직 유효한 요청만 기존 제한 fallback, 새 구매/도약 없이 합법적 유지/경합/안전 확장 및 기존 예비 재건. 실패 결과를 메인 고비용 전체 탐색으로 대체하지 않는다. 초기 60초 watchdog은 예외 복구를 위해 독자 선정한 미실측 값. 실제 구매 ID는 Worker 요청과 별도로 match:team:turn:bundle:line; 실제 배치 및 start 한 번. 기존 partial failure 보정 및 단일 대기 draft 공정 제한 유지. 최근 10턴에 snapshot/roundtrip/workerCompute/mainCommit 및 stale/error/fallback 기록.

### 15.5 최종 전달 및 한계

- 누적 설계: `fleet-doctrine-enemy-ai-design-v2.0.md` 동일 파일명, Revision 1.1(이전 설계 이력 보존용).
- 독립 명세: `fleet-doctrine-enemy-ai-implementation-spec-v2.1.md` (기존 v2.0 대체, §0~13 유지 및 §10.5 신설/§11 개정, V01~V11/I01~I12).
- Codex 프롬프트: `fleet-doctrine-enemy-ai-codex-prompt-v2.1.md` (독립 v2.1 명세와 함께 전달).

5단계 재검토 완료. 기존 전략/성장/국지 전력/복수 투자/COARSE·DETAIL/평가의 핵심은 보존했고 변경된 런타임과 규칙에 맞춰 실행 계약을 변경했다. Codex는 실제 현재 작업트리의 새 변경을 우선 보존하고 불필요한 전면 리팩터링 금지. 실제 Worker 구현, 게임 실행, 빌드, 성능 및 AI 승률 검증은 수행하지 않았다. 신규 대기 draft 제한, 기존 경제/전술/도약 규칙과 AI의 공개정보 공정성을 임의 변경하지 않았다. 최종 명세는 설계상의 구현 가능 계약이지 실측 검증 결과가 아니다.
