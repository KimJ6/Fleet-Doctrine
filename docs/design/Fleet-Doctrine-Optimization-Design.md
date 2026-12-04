# Fleet Doctrine — 근사 연산 중심 런타임 최적화 설계

- 작성일: 2026-12-02 (KST)
- 기준: [KimJ6/Fleet-Doctrine main @ e82e5f44e18f06ea591c4da7f525a0348f9f4fa4](https://github.com/KimJ6/Fleet-Doctrine/commit/e82e5f44e18f06ea591c4da7f525a0348f9f4fa4)
- 상태: 구현 전 제안. 기존 런타임 리팩토링 문서의 후속 설계이며, 이번 작업에서 명시적으로 허용하는 근사화 범위만 기존 정밀 검사 유지 조건에 우선한다.
- 권장 저장 위치: `docs/design/Fleet-Doctrine-Scalable-Runtime-Design.md`

## 1. 목적과 제약

진영별 64척, 합산 최대 128척의 실제 전투를 기존 three.js/WebGL 환경에서 원활하게 실행하고, 원본 에셋을 Git에 포함하지 않고 완성 게임을 GitHub Pages로 배포한다. 게임 설계의 재미와 식별 가능한 전술적 결과를 유지하되, 물리·기하학적으로 정밀한 계산이나 픽셀·틱 단위의 결과 일치를 목표로 삼지 않는다. 단순하고 충분히 자연스러운 근사값을 우선한다.

우선순위는 **연산 제거 → 근사·저주기화 → 공유/배치/풀링 → CPU 병렬화 → GPU 계산 분산**이다. 이 순서는 의존성의 원칙이지 모든 기술을 무조건 도입해야 한다는 뜻이 아니다. 병목이 사라지면 후속 고비용 작업은 중단한다.

| 보존 | 허용하는 변화 | 제외 |
|---|---|---|
| 30초 전투, 60Hz 고정 틱, 준비/전투/결과 흐름, 전투 중 명령 불가, 도약 및 경제·점령·회복 규칙, 함종·무장 설정, 진영별 64척, 함대 전술 목적 | 조준 해의 작은 오차, 목표 후보 평가의 근사, 계획 갱신의 약간의 지연, 리깅·차폐의 단순 충돌 형상, 프레임 보간, 효과 샘플링/표현 밀도 | 전체 ECS/엔진 교체, 게임 밸런스 변경, 가시성에 따른 실제 전투 LOD, 정밀한 물리 재현, 독자적인 암호화/포맷, 무조건적인 WebGPU/WASM 도입 |

게임 내 정확성 기준은 정밀 원본과의 비트 단위 일치가 아니라, 명백한 선체 관통·자기 구조 사격·무장 불능·함선 순간이동·전투 규칙 붕괴 없이 일관된 결과를 얻는 것이다. 근사 변경으로 실제 명중이나 포탑 선택이 일부 달라질 수 있음을 명시한다. 카메라 거리, FPS, GPU 성능에 따라 권위 전투 규칙이 달라져서는 안 된다.

## 2. 현행 구조와 우선순위 근거

아래는 기준 커밋의 정적 소스 확인 결과이며 현재 하드웨어에서 측정한 결과가 아니다.

| 위치 | 확인한 사실 | 설계 판단 |
|---|---|---|
| [`web/main.js:29–38,54,205,235–248`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/web/main.js) | WebGLRenderer, stress=64/128, 준비/AI/증원 시작 흐름, 메인 스레드 고정 틱, 카메라 갱신 후 라벨 투영; 프레임/Draw Call/GPU 계측 경로 | 기존 진단 활용; 현재 카메라 순서 보존; AI와 전투 실행의 분리 가능 |
| [`web/ship-view.js:10–54`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/web/ship-view.js) | 외부 FBX 로딩 및 해시, LC01 기준 크기 2.2, 구축함 1.5배, Y축 90도 보정, 함종별 모델/포구 체인/조준 샘플 공유, 생성 시 clone/discoverRig/initializeWeapons/GameRigSafety | 빌드 단계로 옮기고 데이터 정의/표현 분리. 기존 공유 재질을 중복 구현하지 않음 |
| [`rigging-test/rig-safety.js:12–25,79–120,200–247`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/rigging-test/rig-safety.js) | 충돌 Geometry 복제, MeshBVH 생성, 삼각형 교차/포함·포구 선분 검사 | 개발용 참조로 유지; 게임 런타임은 단순 프록시 우선. BVH는 제한된 fallback인 경우만 공유 |
| [`web/ship-rig-adapter.js:89–125,161–225,250–290`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/web/ship-rig-adapter.js) | 이미 모션 후보 축소/캐시와 AABB overlap 근사. 기존 이동 가드는 새 overlap >0.65 및 증가 >0.20 등을 사용하며 특정 승인 접합에서 정밀 확인 | AABB 가드를 단순 로컬 프록시/허용 접합으로 정리; 정밀 삼각형 호출을 기본 경로에서 제거 |
| [`web/weapon-combat.js:36–87`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/web/weapon-combat.js) | 12틱 주기의 함선별 계획 분산(5Hz), 12틱 사격 게이트, 함대 공유 후보, 전체 거리 정렬, 상위 4+회전 24 후보, 이전 표적, 반복 포구 방향 점수 탐색, D01 동기화 및 복귀 | 기존 5Hz/공격 리듬 보존; 정렬·반복 FK를 단순화; 실제 발사에서 현재 자세 차폐 검사 |
| [`web/spatial-index.js:1–30`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/web/spatial-index.js), [`web/tactics.js:95–104,170–185`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/web/tactics.js) | 셀 풀을 가진 3D 공간 해시, query마다 Map+ID 정렬; 조우 최근접 전수 쌍, 안전 후보 캐시 후 매 틱 검사 | 거리 제곱·경계 배제·조기 종료·인덱스 재사용 우선. 이미 있는 공간 구조 유지 |
| [`web/movement-collision.js:1–30`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/web/movement-collision.js) | 연속 구 충돌, 사전 이동 스냅샷, 보수적 후보 halo, 최대 4회 순차 해결 | 이미 저렴한 근사이며 유지. 순차 확정 병렬화 금지 |
| [`web/simulation.js:146–175,232–282`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/web/simulation.js) | 고정 틱 내 도약→조우·전술→안전·협력→기동·충돌→전투 흐름. 적 AI는 준비 중 planEnemy/planInvestment 및 도약 공개·응답과 결합 | 실제 의존성 유지; 전체 상태 소유권 이전 전에 AI 순수 계산부터 Worker화 |
| [`web/enemy-ai.js`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/web/enemy-ai.js) | 90초 전망, dt=1초, 사격 전망 5초, 최대 64 BASE/RISK 쌍/1,000,000 weapon checks, 공개 후 재평가 제한 24쌍, 공유 예산 및 순차 후보 탐색 | 이미 근사 AI. 후보 캐시/공간 후보 개선, Worker 분리; 기존 예산·정보 공개 제약 유지 |
| [`web/effects.js:24–44`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/web/effects.js), [`web/impact-effects.js:14–31,88–143`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/web/impact-effects.js) | 탄환·불꽃·링 및 실드/피격/격침 배치·풀링, 엔진별 trail Line, RAY별 Line | 배치 재사용; 궤적 및 RAY 통합; 시각 표현만 GPU로 이전 |

과거 조사: [`docs/investigations/issue-001-combat-performance.md:278–297`](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/docs/investigations/issue-001-combat-performance.md#L278-L297). 64척 LC01 단일 인앱 실행에서 1,800틱에 32.647초, p95 프레임 264.7ms, 틱 상한 버림 1,712ms. 전투 누적 12.53초(무장 6.62초 및 자기 구조 5.37초 포함), 엔진 효과 6.28초, 이동 충돌 2.08초. 별도 SwiftShader 64척 실험에서는 조우·이동 안전 누적도 컸다. 측정은 구버전, 환경 미확인, 중첩 계측이며 서로 합산하거나 현행 GPU FPS로 외삽하지 않는다. 기존 [런타임 최적화 문서](https://github.com/KimJ6/Fleet-Doctrine/blob/e82e5f44/docs/design/Fleet-Doctrine-Runtime-Refactoring-and-Optimization-Design.md#L504-L526)는 BVH 공유/전체 인스턴싱을 보류한 상태다.

## 3. 유사 사례 및 적용 판단

| 사례·공식 기술 | 확인된 접근 | 본 프로젝트 적용 | 적용하지 않는 것 |
|---|---|---|---|
| [Unity Megacity Metro](https://github.com/Unity-Technologies/megacity-metro), [Unity DOTS Blob assets](https://docs.unity.cn/Packages/com.unity.entities%401.3/manual/blob-assets-concept.html) | 대규모 표현에 ECS 활용, 읽기 전용 blob 데이터 공유, 잡 병렬 처리 | 함종 정의와 동적 상태 분리, 배열·읽기 전용 데이터 및 작업 단위 병렬화 | Unity 이식, 전체 ECS 도입, 다른 엔진의 개체 수를 성능 근거로 사용 |
| [Unity DOTS 실제 RTS 개발 사례: Diplomacy is Not an Option](https://discussions.unity.com/t/unity-dots-case-study-in-production/716170/264) | 개발자 보고에서 baked-to-texture bone 접근을 사용했고 표현의 제한도 언급 | 반복적인 표현 계산의 베이크·배치. 함선은 강체 포탑이므로 단순 행렬로 충분 | 복잡한 스켈레탈 애니메이션/VAT, 개발자의 정성적 보고를 독립 실측으로 간주 |
| [Unreal Animation Budget Allocator](https://dev.epicgames.com/documentation/en-us/unreal-engine/animation-budget-allocator-in-unreal-engine) | 중요도/예산에 따라 표현 갱신 주기 조절 | 시각 효과·UI·장거리 표현 저주기화, 보간 | 카메라 기반으로 AI·사격·충돌 정확도를 바꾸는 방식 |
| [Box2D Collision](https://box2d.org/documentation/md_collision.html) | 단순 충돌 프리미티브와 broad phase 가속 | 3D 구/박스/캡슐, 보수적 broad phase 후 저렴한 검사. 기존 공간 해시/연속 구 유지 | 2D 엔진 도입 또는 모든 충돌에 고비용 정밀 mesh 검사 |
| [DetourCrowd 소스](https://github.com/recastnavigation/recastnavigation/blob/main/DetourCrowd/Include/DetourCrowd.h) | 제한된 인접 에이전트 및 국소 회피 계산 | 조향/전술 후보만 제한, 근거리·현재 표적 우선 | 실제 충돌 후보의 임의 절단, 지상용 navmesh 이식 |
| [three.js InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html), [동적 인스턴싱 예제](https://threejs.org/examples/webgl_instancing_dynamic) | 공유 geometry/material과 개별 행렬로 배치 렌더링 | 선체·포탑·포신 배치, 활성 슬롯 밀집 관리 및 경계 갱신 | 복잡한 GPU pose texture 시스템 선도입 |
| [three-mesh-bvh API](https://github.com/gkjohnson/three-mesh-bvh/blob/master/API.md) | 로컬 공간 질의, BVH 직렬화/역직렬화 | 오프라인 분석, 필요한 fallback에 불변 BVH 공유 | 모든 함선마다 생성, default 삼각형 검사 |
| [Fixed timestep / interpolation](https://www.gafferongames.com/post/fix_your_timestep/) | 고정 틱과 렌더 보간 분리, catch-up spiral 위험 | 60Hz 권위 시뮬레이션과 30~60FPS 표현 분리 | 과부하 시 판정 틱을 조용히 버리거나 dt 변경 |
| [Unity 성능 가이드](https://learn.unity.com/article/c-and-dots-specific-performance-tips) | 간헐적 계산, 배치, 프로파일 기반 최적화 | 비싼 조준/조우 판단의 갱신 빈도 및 후보 제한 | 측정 없이 모든 모듈을 병렬화 |

사례는 접근의 타당성을 보여줄 뿐 Fleet Doctrine의 속도 향상률을 입증하지 않는다. 최신 라이브러리 문서와 현행 고정 버전(three.js 0.170.0, three-mesh-bvh 0.9.1) API 차이는 구현 시 확인한다.

## 4. 목표 구조와 데이터 책임

```mermaid
flowchart TD
    A[로컬 FBX / 텍스처 / 기존 CSV·리깅 자료] --> B[Asset Builder]
    B --> C[GLB: 선체와 가동 부품]
    B --> D[함종 정의: 피벗·포구·프록시·조준 메타데이터]
    C --> E[Main: 렌더 및 UI]
    D --> E
    D --> F[권위 시뮬레이션]
    E -->|턴 명령과 조회 요청| F
    F -->|버전이 있는 스냅샷 및 사건| E
    F -->|준비 단계 공개 관측| G[AI Worker]
    G -->|계획 제안| F
    F -->|조건부: 독립 작업 배치| H[CPU Worker Pool]
    H -->|계산 결과| F
    E --> I[WebGL 인스턴싱 / 셰이더 효과]
    C --> J[완성 웹 빌드]
    D --> J
    J --> K[GitHub Pages]
```

- 게임 상태 확정 주체는 항상 하나. 초기에는 현재 main의 simulation 모듈, 후속 Worker 이전 시 Simulation Worker로 이동한다. UI/렌더 및 AI Worker는 권위 상태를 직접 수정하지 않는다.
- 함종 정의(`ShipTypeDefinition` 개념)는 렌더 부품 ID/피벗, 기준 변환, 무장/포구/엔진, 조준 범위, 이동 구·피격 복합 박스, 자기 구조 프록시와 접합 정보, AI 방향 샘플을 소유한다. 읽기 전용으로 유지한다. 실제 GPU Geometry는 렌더러만 소유한다.
- 함선 상태는 기존 ID, 소속, 위치·회전·속도·체력/실드, 무장 각도·표적·쿨다운·RAY 세션, 도약 상태를 유지한다. 렌더 슬롯은 별도 매핑이며 게임 상태에 포함시킬 필요 없다.
- 고비용 경로에 한해 dense numeric ID/TypedArray를 적용. 기존 객체 상태의 두 번째 권위 사본을 만들지 않는다. 경계 스냅샷과 결과 버퍼는 재사용하며 명령/사건은 작고 명시적인 구조체로 전달한다.

## 5. 에셋 사전 빌드 및 형식

### 5.1. 입력·출력 및 계약

로컬 `ship assets/rigged/` FBX·텍스처, 기존 CSV, `rigging-test/rig-analysis.json`, `data/colliders/ship-colliders.json`을 입력으로 사용한다. 기존 리깅 도구를 수정하지 않고 필요 시 개발용 참조 코드만 재사용한다. 빌드 실패(누락, 모호한 무장 ID, 불일치 해시)는 명시적으로 알린다. 새로 추론한 접합을 검수된 것으로 표시하지 않는다.

| 출력 | 형식 / 내용 |
|---|---|
| `manifest.json` | schema, source hash, 빌더 버전, LC01 기준 해시, 함종별 경로, 좌표계/단위, 설정 해시 |
| `ships/<type>.glb` | 선체·고정부 병합(재질별), 회전 부품 단위 메시와 안정적 partId; 기존 외형/재질/진영 텍스처 보존 |
| `ships/<type>.json` | 부모/로컬 변환, 피벗·축·초기 회전·제약, 무장/포구·엔진 ID, 프록시/접합/후보 관계, 기존 이동 및 히트 프로필, AI 샘플 |
| 선택적 `collision/<type>.*` | 검증된 프록시가 충분하지 않은 소수 함종/부품용 원본 로컬 충돌 Geometry 및 직렬화 BVH; 필요할 때만 |

GLB+JSON 우선. 기존 이미지 포맷을 우선 재사용하고 KTX2/Meshopt은 실제 로딩·VRAM 병목 시 추가한다. 개발용 FBX 및 새 GLB/모델 파생 형상·텍스처·`dist/`는 Git 제외. 메타데이터 중 기존 공개 게임 설정은 유지하되 새 에셋 파생 데이터는 완성 빌드에만 포함한다. 원본 FBX를 배포용 dist에 복사하지 않는다. 전용 암호화 또는 범용 모델을 숨기기 위한 포맷 불필요.

### 5.2. 정규화 및 부품 컴파일

기존 LC01 최대 길이 기준 2.2, 구축함 2배, 중심 및 Y 회전 보정을 재현한다. 보정을 메시 또는 root 중 한 곳에서만 적용한다. static group 병합 시 동일 material/vertex layout 기준으로 UV·normal·winding·색상·텍스처 및 각 진영을 보존. 가동 포탑/포신을 함께 병합하지 않고 같은 피벗과 움직임을 공유하는 부품만 병합한다. 중립 자세와 포구 변환은 기존 `muzzle-pose.js` 및 리깅 규칙을 기반으로 구성한다. 기존 D01 broadside 동기화와 함종별 제한/예외 보존.

정밀 FBX 분석과 AI 무장 방향 샘플 생성은 빌드로 옮긴다. 초기 로딩에서 전체 모델을 반복 복제/탐색하지 않는다. 단순 런타임 검증은 manifest/무장 대응 정도로 제한하고, 해시 불일치에 대해 오래된 캐시를 묵인하지 않는다.

## 6. 근사 리깅 안전 및 조준 (핵심 변경)

### 6.1. 역할 분리와 정확도 계약

이전 계획의 "정밀 메시와 결과를 완전히 보존"을 철회한다. **실제 전투의 기본 경로는 복합 프록시와 간단한 각도 계산**이다. 개발용 rigging-test의 삼각형/BVH 정밀 검사 및 이미 확인된 접합 자료는 빌드·특정 예외 분석에 보존한다. 외부 피격은 이미 복합 박스 기반이므로 임의로 원거리 확률 피해 등으로 대체하지 않는다. 이동 충돌의 swept sphere도 유지한다.

| 항목 | 권장 근사 | 허용 한계 |
|---|---|---|
| 정적 선체/상부 구조 | 주요 불연속 덩어리별 소수 로컬 AABB 또는 OBB (초기 1~4개/부품, 필요시 더 분할) | 함선 전체 단일 거대 박스로 포구 주변 빈 공간을 막지 않음 |
| 포탑/포신 | 작은 로컬 박스, 길쭉한 포신은 capsule 또는 segment+radius | 기존 장착부 정상 접합 허용, 외부 구조 관통 금지 |
| 가동부 간섭 | 미리 계산한 swept bound 후보 쌍 + 현재 자세 AABB/구/캡슐, 필요할 때 간단한 OBB | 눈에 띄는 관통/상시 조준 거부 금지; 연결 그룹에 기존 롤백 규칙 적용 |
| 포구 자기 차폐 | 현재 포구·방향에서 공격 반경을 반영한 segment vs expanded box/sphere/capsule | 정상 포구 및 muzzle clearance 보존; 실제 아군/적군 피격 검사와 분리 |
| 정적 조준 가능 영역 | 선택적 저해상도 yaw/pitch 마스크(초기 5~10° 간격, 효과가 있을 경우) | 샘플 사이가 안전하다고 단정 금지. 마스크는 후보 거부/우선순위 힌트; 현재 pose 검사를 최종 사용 |
| 정밀 fallback | 빌드 검수에서 프록시 표현이 어려운 부품만 명시 등록, 공유 로컬 BVH | 모든 무장·모든 틱의 기본 경로로 복귀 금지. fallback 사용량 계측 |

### 6.2. 프록시 생성 및 검사 순서

1. 이미 존재하는 부품 소유 관계 및 로컬 경계 데이터를 이용해 프록시 생성. 거대한 concave 모델은 포구 주변과 돌출부를 분리하여 공백을 유지한다. 필요하면 소규모 함종별 설정으로 조정. 자동 fitting을 위한 복잡한 convex decomposition은 필수 아님.
2. 기존 장착부 접합 쌍 및 허용 영역을 명시한다. 단순히 전체 부모-자식 쌍을 무조건 무시하지 않는다. 승인 접합 부근의 정상 접촉만 허용하고 과도한 침투는 제한한다. 기존 AABB overlap 임계(0.65/0.20)는 참고값이며 프록시의 크기/공간과 달라 그대로 의미가 같다고 가정하지 않는다. 가능한 경우 초기 중립 및 기존 pose 대비 overlap 가드를 유지한다.
3. 현재 자세가 바뀐 부품과 관련 후보 쌍만 계산. local→ship 변환을 pose revision으로 캐시한다. 함선이 통째로 움직여도 자기 구조 상대 위치는 불변이므로 월드 전체 모델 행렬을 업데이트하지 않는다.
4. 현재 포구를 기준으로 사격마다 로컬 선분/확장 프록시 검사. slab test 또는 점-선분 거리 제곱 등 단순 산술, 첫 차폐에서 종료. 포구 반경·muzzle clearance와 공격 종류의 반경을 기존 의미대로 적용. 비균일 스케일이 있는 경우 빌드에서 좌표를 정규화하고 단순 반경 변환의 유효성 확인.
5. 활성 RAY의 시작/유지 검사와 외부 최초 충돌·실드·선체 피해 규칙을 유지. 실제 사격 판정에 오래된 조준 마스크나 렌더 보간 위치를 사용하지 않는다. 가동부가 pose를 갱신한 경우 자기 차폐 캐시를 갱신한다.

보수적인 프록시는 가짜 차폐(false positive), 작은 내부 프록시는 가짜 통과(false negative)를 만들 수 있다. 단순 확대 AABB만으로 정밀 검사와 동등하다고 주장하지 않는다. 대표 포각과 중립 자세에서 정상 사격이 가능하고 명백한 관통이 없는 정도를 목표로 한다. 실패하면 해당 프록시를 분할하거나 해당 부품만 기존 정밀 fallback을 쓴다. 전체 조합의 정확도 지도나 수치 최적화 탐색은 수행하지 않는다.

### 6.3. 조준 계산

현행 반복 포구 score 탐색(3단계 step, 각 축의 +/- 후보)은 무장별 비용이 반복된다. 기본은 표적 방향을 함선/포탑 로컬 좌표로 한 번 변환하고 dot/cross 또는 atan2로 yaw/pitch의 근사 목표를 구한다. 초기 자세/축/피벗/포구 오프셋 및 다중 포신을 고려하고, 움직임의 최대 각속도·허용 범위·조건부 pitch 제한은 유지. 1회 보정 또는 기존 방식의 소수 coarse 후보(예: 현재 각도+근사 목표 주변 4개)만 비교하며, 특수축/비정상 모델은 기존 조준을 제한된 fallback으로 사용한다. 최종 발사는 기존 정렬/사거리/차폐 조건을 실제 현재 포구 방향으로 재평가한다. 기존 사격 방향 기준을 완화하거나 명중 보정으로 상쇄하지 않는다. 5Hz 계획 분산, 쿨다운, 광선 세션 및 복귀 정책 유지.

## 7. 밀집 전투 연산 감소

| 경로 | 개선 설계 | 보존 조건 |
|---|---|---|
| 조우의 최근접 전수 검사 | 함대 AABB/구의 거리 하한으로 제외. 존재 여부가 필요한 경우 threshold 이하 첫 쌍에서 조기 종료; hysteresis의 실제 최근접 거리 값이 필요한 곳만 좁은 후보에서 계산 | 기존 진입/이탈 기준·grace·재시도 및 함종 범위 의미 유지 |
| 공간 해시 query | 기존 cell pool 유지, dense ship index와 query stamp 또는 재사용 scratch 배열로 중복 제거. 정렬은 의미가 있는 경로만 유지 | 공격/충돌의 first hit, 안정적인 ID tie-break, negative cells 및 경계 포함 |
| 표적 선정 | 함대별 후보 공유 유지, 전체 객체 배열 생성/정렬 대신 거리제곱 및 부분 선택. 상위 4, 기존 표적, 회전 24 fallback 의미 유지; 필요시 전체 배열의 저주기 정렬/결정적 부분 샘플로 대체하고 후보 커버리지 보존 | 이전 표적 선호, 함대 조준 할당 및 과잉 화력 제어, 차폐 대체 표적 기회. 거리/사거리 실제 발사 재검사 |
| 이동 안전/협력 | 현행 5Hz 후보 갱신과 60Hz 가까운 위험 확인을 분리. 멀리 있는 조향 후보는 제한, 불변 경계·상대 이동 계산 재사용. 5Hz 후보 간에는 상대 최대 이동/정지 여유로 halo 확장, 도약/증원/격침/편성·전술 변화 즉시 무효화 | 실제 swept collision pair는 누락 금지. 갑작스러운 도약 및 밀집 구간에서 안전 마진 유지 |
| 진형/경계 | 동일 틱·revision 내 슬롯/함대 경계 재사용, 격침/편성 변경 무효화 | 기존 리더·복귀·도약·대형 동작과 배치 계약 유지 |
| 피격 | 기존 복합 히트박스·공간 후보·최초 충돌 경로 유지; 중복 임시 객체 제거 | 가장 먼저 막는 유효 함선·실드/선체 순서 및 동시 피해 규칙 |

128척 전체 무차별 비교는 8,128개 쌍/틱(60Hz이면 487,680 쌍/초)이다. 이는 규모 설명용 조합 수이며 실제 기존 쿼리 수가 아니다. 전술 후보 축소와 물리/차폐의 완전한 후보 탐색을 구분한다. 스케줄링은 시뮬레이션 틱 기반으로 실행하여 하드웨어에 따른 전술 변화 방지.

## 8. 렌더링, 풀링, GPU 시각 연산

- 선체/포탑/포신의 배치를 동일 geometry와 material(투명/다중 재질 및 진영 구분 포함)별로 묶고 `InstancedMesh` 사용. 동일한 부품 형상은 함종 간 공유 가능한 경우에만 통합. 정적 메시 병합은 draw call 감소용이며 삼각형 수 자체 감소를 보장하지 않는다.
- 안정적인 `shipId → slot` 및 `slot → shipId, generation` 매핑. 배치별 dense active range와 swap-remove 또는 free list+압축 중 하나 사용. 제거 시 기존 매핑과 피킹/카메라/효과를 일치시킨다. `mesh.count`는 활성 인스턴스를 기준으로 설정하고 0 슬롯 및 유령 메시가 렌더되지 않게 한다. 수용량은 점진적으로 증가, 10종 × 128척 선할당 금지. 격침 연출의 일시 용량 별도 확보.
- 선체·포탑·포신 행렬은 `shipWorld * parentLocal * jointPose * partLocal`로 계산. 무장 포즈와 포구 좌표는 권위 데이터 공유. visual-only interpolation으로 5Hz 계획 사이의 외형을 부드럽게 표현하되 실제 물리 판정은 확정된 자세만 사용. 도약·격침·새 슬롯은 보간 끊기(snap). 추적 카메라/라벨/선택은 동일한 표현 스냅샷과 갱신된 카메라 행렬 사용.
- 배치 경계는 동적 위치를 반영해야 한다. 우선 전장 전체를 덮는 보수적 bounding volume 또는 frustum culling 비활성으로 정확성 확보. GPU 병목이 확인되면 공간별 batch 분할/CPU 가시 인스턴스 압축. 선택은 `instanceId` 매핑 또는 간단한 피킹 프록시로 구현. 선택 강조는 기존 효과/별도 저비용 overlay를 활용.
- 기존 effects의 BOLT/링/불꽃/실드/피격/격침 배치 재사용. 엔진별 trail 및 RAY별 Line의 생성·제거를 공유 선분 버퍼로 통합. trail 연결은 엔진 단위로 끊고 고정 샘플 링 버퍼를 사용, 기존 15Hz 샘플/수명 의미 유지. 시각적 끝점 보간 및 시간 기반 alpha/크기/탄환 보간은 셰이더에서 처리할 수 있다. 활성 수/dirty 범위만 갱신. 시각 효과 상한은 표시만 제한하고 사격/피해에는 영향 없음.
- 표현 리소스 및 물리 프록시 경계, picking, death bounds 등 `view` 의존 경로를 점진적으로 교체. 공유 Geometry/material/texture는 Asset Database가 소유하며 개별 격침/풀 반환 시 dispose하지 않는다. 재시작/페이지 종료에서 한 번 해제. 기존 배치 효과의 고정 용량 드롭 수를 진단하고 필요시 bounded grow.

## 9. 멀티스레딩 및 실행 경계

### 9.1. 우선 적용: AI Worker

AI의 BASE/RISK 전망과 투자 후보 평가는 준비 단계 독립 계산이므로 가장 저비용으로 UI 멈춤을 줄일 후보이다. 기존 `prepareEnemyAI` 안의 관측 생성/공개/경제 및 명령 커밋을 순수 계획 호출에서 분리한다. Worker에는 `collectObservation`의 공개 관측, 복제된 작전 기억, 현재 stage 옵션만 전달. `planEnemy`와 `planInvestment`를 동일 요청에서 계산 가능한 경우 함께 처리하되 도약 공개/응답이 필요하면 기존 타이밍을 유지하여 별도 요청. 숨겨진 아군 상태를 보내지 않는다. 공유 예산은 기존 BASE/RISK 순서와 후보 평가의 의존성을 보존하기 위해 초기에는 단일 Worker 내부에서 순차 유지한다. 이중 Start 방지, planning 상태, turn/preparation/request ID 및 관측 revision, stale 결과 폐기, 실패 시 기존 fallback. 적 계획 계산과 결과 커밋 시간은 별도 계측한다.

### 9.2. Simulation Worker 및 선택적 Worker Pool

렌더링/AI 분리 이후에도 실제 틱 처리량 또는 UI 병목이 남는 경우 전체 권위 시뮬레이션을 module Worker로 이전한다. 이는 단순 worker 호출이 아니라 command-draft/편성/경제/도약 UI가 직접 state를 바꾸는 경로와 `rigs`, callbacks, `prepareUnitView.commit/rollback`의 계약을 분리하는 작업이다. 단계적으로 기존 모듈을 재사용한다. UI는 요청/응답 및 표시용 스냅샷만 사용한다. 원본 상태 소유권 전환 전에는 이중 실행 금지.

| 프로토콜 | 내용 |
|---|---|
| command | requestId, turnId, preparationId, operation, payload; 권위 쪽 phase 검증, 실패 사유 응답 |
| snapshot | sessionId, tick/turn/phase, rosterVersion, 시뮬레이션 시간, 활성 ID/pose/무장각, 필요한 HUD/함대 상태. 수치 배열을 Transferable로 전송 |
| event | eventId, tick, 발사/피격/격침/도약 등. 표시 스냅샷을 덮어써도 사건이 누락되지 않게 별도 순서 유지 |
| job | stageId, tick, revision, dense ID range, read-only 입력, 결과 배열; 해당 경계에서만 병합 |

초기 스냅샷 30Hz 후보, 주요 전투 사건 및 턴 경계 즉시 전달. 메인 보간으로 60FPS 표현. ArrayBuffer 이중/삼중 버퍼 소유권 왕복과 bounded latest-snapshot queue; 전송 후 detach된 버퍼 재사용 금지. 오래된 표현 스냅샷은 드롭 가능하나 시뮬레이션 틱/필수 사건은 드롭 금지. 페이지 백그라운드 throttling 이후 무제한 catch-up 금지; 장시간 숨김 중 동작 정책은 기존 의미 보존, 활성 화면 성능만 목표로 한다. 과부하 시 진단에 시간 지연을 명시하고 판정을 건너뛰어 시간만 진행시키지 않는다.

Worker pool은 2~4개로 시작하는 후보이며 논리 코어 수 및 렌더/브라우저 여유를 고려해 조정. 먼저 profiling에서 여전히 큰 자기 차폐/표적 후보/공격 질의 중 독립적인 대량 단계 하나만 병렬화한다. per-weapon/per-ship 메시지 금지. 모든 job이 같은 snapshot을 보되 stage 간 선행 의존성과 기존 순서(특히 loads, active RAY, 피해/격침, broadside 동기화)를 유지한다. 보조 Worker는 자체 불변 타입 정의를 한 번 로드(공유 메모리 미사용 시 Worker별 사본 가능)하고 변경 상태만 받는다. 결과가 늦거나 잘못된 revision이면 authoritative state에 적용하지 않는다. 동일한 순차 경로를 fallback 및 비교용으로 유지하며 전송/대기 포함 이득이 없으면 pool 사용 중단.

기본 통신은 structured clone(작은 명령/AI 관측)과 Transferable ArrayBuffer(숫자 배치). `SharedArrayBuffer`는 COOP/COEP 등 교차 출처 격리가 필요하여 Pages 기본 환경에서 필수로 요구하지 않는다. 문서 import map이 Worker에 자동 적용되지 않으므로 번들러 또는 명시적 모듈 경로를 사용한다. refs: [MDN Transferable](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects), [importmap](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script/type/importmap), [crossOriginIsolated](https://developer.mozilla.org/en-US/docs/Web/API/WorkerGlobalScope/crossOriginIsolated).

## 10. GPU 연산 분산의 범위

WebGL을 기본 유지. GPU에서 바로 소비되는 표현(인스턴싱, trail alpha, 탄환·파티클 진행, 엔진/폭발 셰이더)을 우선한다. 렌더링 GPU 가속은 시뮬레이션의 연산 가속과 별개다. GPU 변환 결과를 CPU로 읽어 실제 발사를 판정하지 않는다.

WebGPU Compute와 WASM/SIMD는 조건부 후속: 전체 128척의 틱 병목이 계속 남고 대량 독립 산술·선분/박스 질의처럼 적합한 커널을 식별한 경우만 대표 microbenchmark와 실제 장면에서 CPU 대비 dispatch/upload/readback/동기화 포함 개선을 확인한다. GPU 읽기 결과의 지연과 WebGL↔WebGPU 리소스 비공유, 브라우저 feature detect, CPU fallback을 고려. 근사 커널이 충분히 저렴하면 도입하지 않는다. [MDN GPUBuffer.mapAsync](https://developer.mozilla.org/en-US/docs/Web/API/GPUBuffer/mapAsync). 그래픽 셰이더 이외의 새 GPU 계산 백엔드는 이번 필수 구현 범위가 아니다.

## 11. 빌드 및 GitHub Pages 배포

- npm 의존성/lockfile을 필요 최소 수준으로 고정하고, 현재 고정 three.js/BVH 버전을 유지한다. Vite 등의 일반적인 정적 빌드 도구는 module Worker 경로/의존성/프로젝트 subpath를 해결하는 데 유용하다. 동일 기능의 자체 번들러 구축 금지. 기존 테스트/리깅 실행 경로는 유지.
- `tools/asset-build/`(원본 → 런타임 에셋), `tools/web-build/` 또는 package script(완성 dist) 개념. 실제 디렉터리/함수명은 기존 구조에 맞춰 최소로 선택. 개발 실행은 생성된 에셋을 사용하고 필요하면 명시적인 local FBX 참조/비교 경로만 둔다. 두 production 경로를 영구 유지하지 않는다.
- `generated/assets/`, `dist/`, 원본 리깅, 원본 텍스처 및 새 파생 모델 데이터 Git 제외. 기존 공개 CSV/문서/정상 설정은 유지. 제한 에셋의 원본 또는 개별 에셋 팩을 Git/Release/CI에 올리지 않는다. 일반적인 게임 배포 허용 전제에 따라 완성 웹 빌드에는 GLB 등 실행에 필요한 런타임 에셋 포함. 별도 모델 다운로드·내보내기 기능 없음. 게임 실행용 파일은 브라우저가 접근 가능하며 완전 추출 방지는 목표가 아니다. [CraftPix 라이선스](https://craftpix.net/file-licenses/).
- Pages는 `/<repo>/` 하위의 상대/base URL 및 Worker/GLB/CSV/텍스처 경로를 지원해야 한다. dist에는 웹 실행에 필요한 파일만 포함. 개발용 리깅 툴/비공개 원본/중간 산출물 제외.
- 로컬에서 사전 빌드 후 신뢰할 수 있는 자체 호스팅 runner 등에서 `upload-pages-artifact` → `deploy-pages`를 실행할 수 있는 승인된 수동 workflow 제공. 공개 PR 또는 미신뢰 코드를 로컬 에셋에 접근시키지 않음. Actions artifact도 다운로드 가능하므로 완성 빌드만 제공. 자동 배포/runner 등록/권한 부여는 별도 사용자 작업. [GitHub Pages custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

## 12. 실행 순서 및 범위

현재 작업 지시의 후속 단계는 다음과 같이 구분한다. 기존 표는 아키텍처의 구현 순서이며 아래 단계 번호와 별개다.

| 후속 단계 | 범위 |
|---|---|
| 8 | 64·128척 성능 진단과 잔여 최적화 구현, 추가 병렬화 필요성 검토 |
| 9 | 게임 기능 및 품질 검수와 수정 |
| 10 | 최종 통합 검증과 성능 확인 |
| 11 | 최종 웹 빌드와 배포 |

8단계는 진단과 최적화에 한정하며 측정을 막는 결함을 제외한 기능 수정, 최종 배포 빌드와 공개 배포는 이후 단계에서 수행한다.

### 8단계 구현 및 측정 기록

- 조우 판단은 이미 식별한 적 함대의 활성 함선을 대상으로 보수적인 공간 범위를 검사해 광범위한 공간 인덱스 조회를 줄인다. 이동 안전 검사는 함대 단위로 공간 후보를 공유하고 주기 및 편성 버전에 따라 갱신한다. 실제 안전 검사와 전투 판정은 유지한다.
- 완전히 인스턴싱된 함선은 논리 모델 계층을 장면의 렌더 순회에서 제외하되 선택 및 포탑 변환에 활용한다. 무장 계획은 표적 후보와 무장 순서 및 계획 주기를 재사용한다. 기존 60Hz 고정 틱과 효과·전투 규칙을 유지한다.
- 진단에 프레임 제한 및 틱 손실 횟수와 최대 지연을 추가했다. 렌더 제출 누적은 함선 인스턴스 갱신과 렌더러 호출을 포함한 CPU 시간이며 GPU 완료 시간과 구분한다. 세부 CPU 계측은 중첩될 수 있으므로 합산하지 않는다.

측정은 활성 인앱 브라우저에서 동일 시드 12345, LC01 단일 함종, 일자진 정상 교전, 아군 함대 추적 카메라, 1배속, 전투 30초 조건으로 변경 전후 각각 1회 수행했다. 변경 전은 직전 조우·이동 안전 최적화가 적용된 상태이며, 다음 표의 변경은 위 렌더 순회 및 무장 계산 개선을 가리킨다. 하드웨어 세부 정보는 별도로 기록하지 않았고 단일 측정이므로 작은 차이는 편차일 수 있다.

| 지표 | 64척 변경 전 | 64척 변경 후 | 128척 변경 전 | 128척 변경 후 |
|---|---:|---:|---:|---:|
| 프레임 p95 | 11.8ms | 6.0ms | 12.0ms | 11.6ms |
| 실제 전투 시간 | 29,999ms | 30,000ms | 30,082ms | 30,135ms |
| 고정 틱 | 1,800 | 1,800 | 1,800 | 1,800 |
| 틱 손실 누적 | 0ms | 0ms | 90.1ms | 125.5ms |
| 렌더 제출 CPU 누적 | 8,975.1ms | 6,601.0ms | 12,122.1ms | 8,533.2ms |
| 무장 처리 CPU 누적 | 2,819.4ms | 2,434.0ms | 3,180.4ms | 3,055.2ms |
| GPU 완료 p95 | 2.66ms | 3.81ms | 2.85ms | 3.76ms |

변경 후 128척은 틱 손실 3회, 단일 손실 최대 57.9ms, 최장 프레임 258.8ms였다. 이는 해당 측정에서 지속적인 처리량 부족보다는 간헐적 지연을 시사하나 원인을 특정하지는 못한다. 64척은 손실이 없었다. 두 장면 모두 권장 p95 목표를 충족했으며, 추가 Simulation Worker, Worker Pool, WebGPU Compute 및 WASM은 도입하지 않았다. 혼합 함종 및 장시간 전투 성능은 이 측정에 포함되지 않는다.

RAY 단위 테스트의 즉시 발사 기대와 충전 동작의 불일치는 8단계 이전 코드에서도 재현되었다. 실제 RAY 함종을 함대 중앙에 배치한 교전 사격각은 이 단위 테스트로 검증하지 않았으며, 해당 확인과 기존 테스트 정리는 9단계로 이관한다.

| 단계 | 구현 책임 | 완료 기준 | 우선순위 |
|---|---|---|---|
| 0 | 기존 `?profile=1&stress=64/128` 활용, 동일 seed/장면/기기 기록 | 짧은 기준 기록; 환경이 없으면 미측정 표시 후 구현 | 필수·최소 |
| 1 | 에셋 빌더 + 함종 정의 + 로더 | 실제 FBX 없이 빌드된 에셋으로 기본 게임 초기화, 모든 활성 함종의 정의 생성/누락 표시 | 필수 |
| 2 | 근사 리깅·자기 차폐·조준 + 밀집 후보 최적화 | 기존 게임 권위 규칙 유지, 대표 함종 정상 사격/관통 방지, 정밀 기본 경로 제거 | 필수 |
| 3 | 부품 GPU 인스턴싱·풀링 + 기존 효과 배치 확장 | 피킹/도약/격침 포함 표현 유지, draw call 감소 및 자원 누수 방지 | 필수 |
| 4 | AI Worker, 현재 준비/공개 흐름의 비동기화 | 턴마다 한 번 커밋, 공개 제한/대응/예산 유지, UI 응답성 확보 | 필수 |
| 5 | Simulation Worker / 고비용 job pool | 1~4 이후 병목이 실제 남는 경우에만 권위 상태 분리 및 순차 경로 비교 | 조건부; UI 지연이면 실행 분리, 틱 처리량 부족이면 배치 병렬화 |
| 6 | GPU 표현 추가 개선, WASM/WebGPU 후보 | 시각 병목은 셰이더 우선. 새 백엔드는 성능 이득이 입증되는 경우만 | 조건부; 기본 작업에서 보류 가능 |
| 7 | 로컬 dist + Pages 배포 경로 | 로컬 또는 subpath 환경 실행, 빌드에 원본·중간 파일 없음 | 필수; 실제 업로드/배포는 지시 전 하지 않음 |

단계 1~4는 목표 아키텍처의 기본 구현 범위이다. 단계 5의 pool과 6의 새 백엔드는 장기 계획이지 현재 작업을 무한히 늘리는 요구가 아니다. 단계 5의 전체 상태 이전이 규모 대비 과한 경우, main에 권위를 유지하고 AI/비싼 독립 batch만 분리하는 접근도 허용한다. 정확한 병목 측정이 불가능하면 정적 근거가 있는 필수 작업을 진행하고 대규모 Worker/GPU 개편은 보류 사유를 남긴다.

## 13. 성능 목표 및 최소 검수

참고 환경: 6코어급 데스크톱 CPU, RTX 3060급 외장 GPU, RAM 16GB, FHD, hardware-accelerated Chromium, 활성 탭. 이는 사용자 기기 확인값이나 성능 보장이 아니다.

| 장면 | 프레임 목표 | 권위 시뮬레이션 목표 |
|---|---|---|
| 16척 기본 | 60FPS 지향 | 60Hz; 기능 기준 |
| 64척 밀집 | 중앙값 약 16.7ms, p95 ≤ 25ms | 30초 전투 ~30초 벽시계, 틱 손실 0 지향 |
| 128척 밀집/혼합 | 중앙값 ≤ 33.3ms, p95 ≤ 50ms | 60Hz, 게임 시간/벽시계 ≥ 99%, 누락 틱 0 지향 |

p95 16.67ms를 60Hz 디스플레이에서 필수로 요구하지 않는다(스케줄링 잡음). FPS가 높아도 틱 진행이 느리면 실패. 위 수치는 설계 목표이고 게임 규칙을 변경해서 맞추지 않는다. 가능한 경우 p50/p95/p99, 30초 벽시계·틱, draw calls, JS heap/renderer.info 리소스 수, 자기 차폐/proxy/fallback 호출 및 누적 시간, AI 시간, Worker 전송/대기 시간을 기존 진단에 최소 추가. GPU 완료 시간은 지원되는 timer query 결과와 CPU submit을 분리. 기존 계측의 포함 관계를 중복 합산하지 않는다.

검증은 구현에 종속한다. ① 대표 LC/D 함종의 초기·최대 포각 및 사격(특수 D01 broadside 포함), ② 기본 전투와 준비 전환/도약 공개 및 증원·격침·피킹, ③ 실제 64 또는 128척 stress 한 번씩(가능하면 동일 seed, 혼합/고무장 128척 포함), ④ 빌드 실행. 이미 있는 직접 관련 테스트를 활용하고 필수 프로토콜/프록시 단위 검증은 소수만 추가. 10종 전체 초기화/무장 매칭은 빌더의 저비용 검사로 확인한다. 모든 포각·전술·함종 조합, 수십 반복 측정, 장시간 정확도 벤치마크, 테스트 프레임워크 추가, pixel comparison은 금지. 제한 환경에서는 실패/미검증 명시 후 구현을 우선. 실제 GPU 실행을 하지 못했으면 128척 안정/성능 향상률을 확정하지 않는다.

## 14. 최종 판단 및 한계

가장 큰 구조 개선은 정밀 리깅/메시 검사를 게임의 기본 경로에서 제거하고, 사전 생성된 단순 프록시 및 변환 정보를 활용하여 렌더·전투 계산을 독립시키는 것이다. 현재 이미 근사 이동과 피격, 5Hz 계획, 시각 효과 인스턴싱을 사용하므로 해당 기능을 대체하는 것이 아니라 확장한다. 인스턴싱은 렌더 CPU submit 및 객체 수에, 프록시는 지속 전투 계산에, Worker는 응답성과 선택적 처리량에 기여한다. 전용 GPU compute 도입만으로 128척이 보장되지는 않는다.

본 문서의 프록시 개수, 샘플 간격, 스냅샷 주기, Worker 수, 성능 예산은 초깃값/제안이다. 실제 FBX 외부 파일 및 최신 하드웨어 성능은 직접 확인하지 못했다. 명시적 게임 근사 변경으로 일부 전투 결과가 달라질 수 있고 기존 문서의 정밀 검사 유지 전제와 충돌하는 부분은 이 설계에서만 우선한다. 실제 배포/코드 수정은 수행하지 않았다.
