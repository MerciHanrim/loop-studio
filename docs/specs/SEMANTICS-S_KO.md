> **번역 안내.** 이 문서는 [`SEMANTICS-S.md`](SEMANTICS-S.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-S.md`
> - 번역 기준 커밋: `816188e67be7a1d08f1bfe055f66ab406dc1b0be` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
>
> **읽기 전에.** 이 문서는 상태 연결의 첫 명세 `loop-state/1`입니다. 이후 개정이 일부를 대체합니다. 라벨의 보고 형태는 [`SEMANTICS-S2.md`](SEMANTICS-S2.md)([한국어판](SEMANTICS-S2_KO.md)), 라벨의 적용 시점과 2.5번 페이즈는 [`SEMANTICS-S3.md`](SEMANTICS-S3.md)([한국어판](SEMANTICS-S3_KO.md)), 액티베이터의 비교 문법은 [`SEMANTICS-S4.md`](SEMANTICS-S4.md)([한국어판](SEMANTICS-S4_KO.md))가 정합니다. 이 문서는 그대로 남아 처음 기준을 보여 줍니다. #645(2026-12-02)의 결정은 본문(§S0.1 3번, §S13 5번)에 이미 들어 있습니다. 또 노드가 **작동했는지**(`fired`)는 엔진 리비전 16부터 실제로 옮긴 양이 0보다 큰지로 정하므로([`SEMANTICS-E.md`](SEMANTICS-E.md) §E9, [한국어판](SEMANTICS-E_KO.md)), 이 문서의 "`> epsilon`"은 그 문서와 함께 읽어 주세요.

# 실행 의미론 — 상태 연결

```
Spec ID: loop-state/1
Status:  Frozen
```

**동결** (2026-08-28). §S11의 표가 인수 벡터입니다. 구현은 `feat/state-semantics`에서 §S13의 단계별 순서로, 1번(트리거 + `passive`)부터 진행합니다. 여기의 *동작* 의미를 바꾸는 것은 새 문서의 **`loop-state/2`** 후보이며, 이 파일은 의미 때문에 덮어쓰지 않습니다. 오타 수정과 설명을 분명히 하는 문장은 v1에서 허용합니다.

이 문서는 [`SEMANTICS.md`](./SEMANTICS.md)([한국어판](SEMANTICS_KO.md), 엔진 A, 동결)를 *확장*하며, [`SEMANTICS-B1.md`](./SEMANTICS-B1.md) / [`SEMANTICS-B2.md`](./SEMANTICS-B2.md)와 호환됩니다. 바뀌는 것과 더해지는 것만 적습니다. 절 번호는 `S0…S13`입니다.

나중에 `SEMANTICS.md`에 합칠 때 고칠 곳: §2(상태가 `fired` + `triggerQueue`를 가짐), §4(`passive`가 작동함, `onStart`와의 상호작용), §6(0번 페이즈), §12(I1 예외, 새 불변 조건), §15("상태 연결" 삭제), §16(결정).

---

## S0. 범위

**더해지는 것**

- **상태 연결**이 실행됩니다. 상태 연결은 한 노드의 상태를 읽고 다른 노드를 바꿉니다. 모드는 셋입니다: **`trigger`**(펄스), **`activator`**(수준 게이트), **`label`**(풀에 대한 수치 변경). 이 문서에서는 각각 트리거(`trigger`, 화면 표기: ‘작동’), 액티베이터(`activator`, 화면 표기: ‘조건’), 라벨(`label`, 화면 표기: ‘값 변경’)이라고 부릅니다.
- **`passive` 활성화**(화면 표기: ‘수동’)가 작동합니다. 단, 트리거 펄스가 닿고 그 노드의 액티베이터 게이트(있다면)가 충족될 때만입니다.
- 지연된 트리거를 위해 `state` 안에 담아 가는 실행별 **`triggerQueue`**.
- `report.stateEvents` — 이번 단계에 효과가 있는 상태 연결마다 항목 하나. 상태 연결의 UI 펄스를 움직입니다.
- 새 선택 연결 필드 **`delay`**(0 이상의 정수, 단계 수). `trigger`가 씁니다. `expr`에는 모드별로 작은 문법이 생깁니다(§S6).

**엔진 A / B에서 바뀌지 않는 것**

- 두 페이즈로 된 자원 단계(`SEMANTICS.md` §6), 예약 장부, 역압(back-pressure), `pull any` / `pull all`, 경합 순서, 용량 제한, 수치 관례(0 이상의 유한 실수, `epsilon = 1e-9`).
- RNG / 확률 게이트(Gate) / 몬테카를로. 상태 평가는 **결정론적**이며 `loop-state/1`에서는 난수를 추출하지 않습니다.
- `ended`는 **오직** 엔드(End) 노드가 자원을 받을 때만 정해집니다. 상태 연결은 실행을 끝내지 않습니다(I10-S).
- 불변 조건 **I2–I5, I7**은 그대로 성립합니다. **I1 → I1′**(`label`을 위한 예외). **I6 → I6′**(이제 상태가 `fired` + `triggerQueue`를 가짐). **I8-S, I9-S, I10-S**가 더해집니다.

**아직 미룬 것**

- *별도의* 엔진 동작으로서의 `interactive`(화면 표기: ‘대화형’. 화면 없이 실행할 때는 `passive`와 같음, §S12 D7).
- `activator` / `label`의 **지연**(지금은 `trigger`의 지연만 내놓음).
- **도착 노드**별 `all | any` 액티베이터 정책(v1은 AND만, §S12 D1).
- *자원 연결*의 흐름 비율이나, 풀이 아닌 대상 필드를 겨냥하는 `label` 변경(v1은 풀만 겨냥, §S5).
- 유형이 있는 / 여러 색의 자원, 레지스터(Register) / 트레이더(Trader) 수식 노드.

### S0.1 정해진 결정

1. **신호 = `activated`가 아니라 `fired`.** `trigger`의 출발 노드는 지난 단계에 `> epsilon`을 옮기거나 / 생산하거나 / 소비했을 때 작동한 것입니다(`report.fired`). `activated`에는 평가는 됐지만 아무것도 하지 않은 노드도 들어가므로, 펄스로 쓰기에는 너무 시끄럽습니다.

   > **번역 주 (2026-12-16).** 이 조항의 `> epsilon`은 작성 당시 기준입니다. 엔진 리비전 16부터 노드는 실제로 옮긴 양이 0보다 크면 작동한 것입니다([`SEMANTICS-E.md`](SEMANTICS-E.md) §E9, [한국어판](SEMANTICS-E_KO.md)). 지금 코드(`src/engine/step.ts`)와 테스트(`src/engine/firedSmallMoves.test.ts`: `5e-10`을 옮긴 노드가 `fired`에 들어감)도 그렇게 동작합니다.
2. **효과는 다음 단계에 적용됩니다.** `step()`의 맨 앞에 새 **0번 페이즈(Phase 0)**를 두고, *이전* 단계의 확정된 값 `S`와 `fired` 집합을 읽습니다. *t*단계의 원인은 빨라야 *t+1*단계의 동작을 바꿉니다. 이렇게 하면 단계 안의 순서 의존이 없어지고, 순환 감지 없이도 상태 순환이 안전합니다.
3. **`node` 모드는 실행하지 않고 자동 변환하지도 않습니다.** `mode: 'node'`(그리고 알아보지 못하는 모든 `mode`)는 진단 `"state mode '<x>' is not supported; connection has no effect"`와 함께 **작동하지 않는 상태로** 불러옵니다. 예전 `node` 선택지가 라벨 변경을 뜻했다는 근거는 없으며, 가져오기에서 `node → label`로 조용히 바꾸면 이전에 작동하지 않던 연결이 자원을 만들거나 없애기 시작할 수 있습니다. 자동 변환은 고정 값이 의도한 뜻을 보여 줄 때만 승인되며, 그렇지 않으면 이전은 명시적인 UI 동작입니다(§S13 5번).

   *소유자 결정 (#645, 2026-12-02):* `node`를 쓰는 문서가 더 이상 없으므로, 그 호환성은 엔진이 아니라 **파일 읽기**에서 끝냅니다. 상태 연결의 모드가 `trigger`, `activator`, `label`이 아닌 문서는 읽을 때 거부되며(`deserialize`, `GraphFileError` 코드 `bad-state-mode`), 메시지는 그 연결과 모드를 밝힙니다. 이는 파일, 공유 링크, 보호된 링크, 워크스페이스, 리비전, 자동 저장 기록(읽을 수 없는 기록의 복구로 가며 그대로 보관됨)에 모두 해당합니다. 아무것도 그것을 변환하지 않고, 아무것도 그 위에 저장하지 않습니다. §S13 5번의 명시적 변환 동작도 함께 없앱니다. 위의 엔진 규칙은 바뀌지 않습니다. 알 수 없는 모드를 가진 그래프가 엔진에 닿으면, 진단과 함께 작동하지 않는 상태로 둡니다.
4. **`activator` / `label`의 출발 노드는 풀이어야 합니다.** 읽는 값은 출발 풀의 스냅샷 `S[source]`입니다. 출발 노드가 풀이 아니면 ⇒ 연결은 **작동하지 않음 + 진단**입니다. `trigger`만 어떤 노드든 출발 노드로 받습니다(신호가 "작동했는가"이기 때문입니다).
5. **`label` 변경은 선언된 외부 공급/소멸입니다.** 대응하는 자원 흐름 없이 도착 풀의 단계 시작 수위를 바꿉니다. 보존은 자원의 이동에 대해서만 주장합니다. `label`의 변화량은 명시적인 항(I1′)이며 따로 보고하고, `report.events`에는 절대 넣지 않습니다.
6. **`onStart`는 독립된 한 번짜리입니다**(§S3.2). 0 → 1단계 진행에서 한 번, *그때* 액티베이터 게이트가 충족되면 작동합니다. 나중의 `trigger`는 다시 작동시키지 않으며, 닫힌 게이트가 열리기를 기다리지도 않습니다.

---

## S1. 상태 연결 모델

### S1.1 방향

상태 연결은 `source → target`으로 저장합니다.

- `source` = 상태를 **읽히는** 노드 — 그 노드 **아래쪽**의 마름모 포트(`state-source`).
- `target` = **바뀌거나 / 게이트를 받거나 / 트리거되는** 노드 — 그 노드 **위쪽**의 마름모 포트(`state-target`).

`onConnect`가 이미 이 핸들들을 고정하며, `normalizeGraph`는 절대 다시 쓰지 않습니다.

### S1.2 읽는 값 `v_src`

| 출발 노드 종류 | `v_src` (`activator`, `label`용) |
|---|---|
| 풀(Pool) | `S[source]` — 이전 단계가 끝날 때 확정된 값 |
| 풀 아님 | 연결 **작동하지 않음**, 진단 `"state <mode> needs a Pool source"` |

`trigger`에는 `v_src`가 없습니다. 신호는 `source ∈ fired(previous step)`입니다.

### S1.3 모드 한눈에 보기

| 모드 | 종류 | 읽는 것 | 도착 노드에 미치는 방식 | `expr` |
|---|---|---|---|---|
| `trigger` | 한 단계 펄스(선택적 `delay`) | 출발 노드가 지난 단계에 **작동했는지** | `passive` / `interactive` 도착 노드가 이번 단계에 작동하게 함 | *쓰지 않음* |
| `activator` | 연속 수준 | `v_src` 대 `expr` | 이번 단계에 도착 노드를 켜거나 끔(AND 결합) | 비교, 예: `>= 5` |
| `label` | 수치 변경 | `v_src` | 0번 페이즈에서 도착 **풀**의 단계 시작 수위를 조정 | 대입, 예: `+1`, `-2`, `=S` |

---

## S2. 시점 — 0번 페이즈

`step()`에 보내기 앞의 **0번 페이즈**가 생깁니다.

```
step(nodes, edges, prev, seed):
  curStep      = prev.step + 1
  S            = prev.values                    # snapshot, read-only
  working      = { ...prev.values }
  firedPrev    = prev.fired                     # carried in state
  queue        = prev.triggerQueue              # [{ edgeId, target, deliveryStep }]

  ── Phase 0 — state ────────────────────────────────────────────
  due          = { q ∈ queue : q.deliveryStep == curStep }
  triggered    = { q.target : q ∈ due , the edge q.edgeId still exists
                              and q.target still exists }        # a SET
  queue'       = queue \ due                    # every due entry removed, delivered or not
  enabled(n)   = activatorGate(n, S)            # §S4 — no activator edges ⇒ true
  for each label edge e in ascending e.id:      # §S5 — source & target are Pools
      working[e.target] = applyLabel(working[e.target], e, S)
  clamp every Pool touched by a label edge to [0, capacity]   # ONCE, after all of them

  ── Phase 1 — Push (Sources) ──────────────────────────────────  # unchanged
  ── Phase 2 — Pull (routers) ──────────────────────────────────  # unchanged
      automatic / onStart node n fires iff  baseFiring(n) ∧ enabled(n)
      passive / interactive node n fires iff  (n ∈ triggered) ∧ enabled(n)
      a node with enabled(n) == false is skipped entirely: its inbox (if any)
      is NOT consumed and stays with the upstream (I4 preserved)

  ── Commit ────────────────────────────────────────────────────  # unchanged
  fired  = { nodes that moved > epsilon this step }   # incl. trigger-fired passives

  ── Schedule future triggers ──────────────────────────────────
  for each trigger edge e with e.source ∈ fired:
      queue'' = queue' ++ { edgeId: e.id, target: e.target,
                            deliveryStep: curStep + e.delay + 1 }     # §S6

  return state = { step: curStep, values: working, ended,
                   fired, triggerQueue: sortBy(queue'', (deliveryStep, edgeId)) }
```

> **번역 주 (2026-12-16).** 위 의사 코드의 `fired = { nodes that moved > epsilon this step }`은 작성 당시 기준입니다. 엔진 리비전 16부터 `fired`는 실제로 옮긴 양이 0보다 큰 노드입니다([`SEMANTICS-E.md`](SEMANTICS-E.md) §E9). 코드와 `src/engine/firedSmallMoves.test.ts`에서 확인했습니다.

- `baseFiring(n)`은 예전의 `firing(n)`입니다: `automatic`은 모든 단계, `onStart`는 `curStep == 1`일 때만.
- `label`의 수정은 페이즈 1 *전에* `working`에 들어가므로, 하류의 당기기, 용량 제한, 역압은 그것을 그 단계의 소스 보내기와 똑같이 다룹니다.
- `triggered`와 `enabled`는 노드 id에 대한 **집합 소속**입니다. `nodes` / `edges` 배열의 순서는 그것들에 영향을 주지 않습니다(I8-S).

### S2.1 상태 아래의 활성화 방식

| `activation` | 작동할 때 | 액티베이터 게이트 | 트리거 펄스 |
|---|---|---|---|
| `automatic` | 모든 단계 | 게이트로 막음(`baseFiring ∧ enabled`) | **실행 효과 없음**. 전달은 여전히 보고(`applied:false`) |
| `onStart` | 0 → 1단계에서만, 한 번 | 그 한 번의 시도를 막음. 닫힌 게이트 ⇒ 절대 작동하지 않음(§S3.2) | 실행 효과 없음. 전달은 보고(`applied:false`) |
| `passive` | `triggered`인 단계에서만 | 게이트로 막음(`triggered ∧ enabled`) | **이것이 작동 신호** |
| `interactive` | 화면 없이: `passive`와 같음 | `passive`와 같음 | `passive`와 같음(실시간 UI 클릭은 외부 트리거 펄스로 모델링 — §S12 D7) |

---

## S3. `trigger`

- **한 단계 펄스, 다음 단계, 선택적 정수 `delay ≥ 0`(단계 단위).**
- `expr`은 무시합니다(인스펙터가 이미 숨깁니다).

### S3.1 예약과 전달

**식 (하나 차이 오류를 바로잡음):**

```
source fired at step t ,  edge delay d
deliveryStep = t + d + 1
```

그래서 `delay:0` ⇒ `t+1`단계, `delay:2` ⇒ `t+3`단계입니다.

- ***t*단계의 끝**에서, `e.source ∈ fired(t)`인 모든 트리거 연결 `e`에 대해 `{ edgeId: e.id, target: e.target, deliveryStep: t+d+1 }`을 `triggerQueue`에 붙입니다.
- `NaN` / `Infinity` / 소수 / 음수인 `d` ⇒ `0`으로 다루고 진단 하나.
- ***m*단계의 0번 페이즈**에서: `deliveryStep == m`인 대기 항목은 모두 큐에서 빠지며, 그 연결과 도착 노드가 아직 있으면(§S8) 이번 단계에 그 `target`을 `triggered`로 표시합니다.

### S3.2 도착 노드에 미치는 효과

| 도착 노드 `activation` | 전달된 펄스의 효과 |
|---|---|
| `passive` / `interactive` | `enabled(target)`이면(§S4) 그 노드는 **이번 단계에 작동합니다**. 그 한 단계 동안 `automatic` 노드와 똑같이 평가합니다 — 소스이면 페이즈 1, 중계 노드이면 페이즈 2. |
| `automatic` | **실행 효과 없음**(이미 자기 일정대로 작동하며, 일정 밖의 두 번 작동은 없음). |
| `onStart` | **실행 효과 없음.** `onStart`는 0 → 1단계에서만, 액티베이터 조건으로 한 번 막혀 작동합니다. `trigger`는 다시 작동시키지 않으며, 1단계에 닫힌 게이트는 그냥 절대 작동하지 않는다는 뜻입니다(기다리지 않음). |

`automatic`과 `onStart` 도착 노드에도, UI가 펄스를 보여 주고 실행을 디버깅할 수 있도록 전달은 `applied: false`인 `stateEvent`로 여전히 냅니다(§S9).

### S3.3 한 도착 노드에 동시에 닿는 펄스

여러 트리거 연결이 같은 단계에 같은 도착 노드로 전달될 때:

- 도착 노드는 **많아야 한 번** 실행합니다(집합 소속이기 때문입니다).
- 결합은 **OR**입니다. 전달된 펄스 하나면 충분합니다.
- `report.stateEvents`는 도착한 연결을 **모두** 따로 기록합니다(`{ edgeId, …, effect.applied }`).
- UI는 기여한 상태 연결 **각각**에 펄스를 보여 줍니다.

들어오는 트리거 연결이 **없는** `passive` 노드는 절대 작동하지 않습니다(`SEMANTICS.md` §4, 바뀌지 않음).

---

## S4. `activator`

- **연속 수준 게이트. `loop-state/1`에는 지연이 없습니다.**
- `expr`은 **비교**입니다: `>= N`, `> N`, `<= N`, `< N`, `== N`, `!= N`(공백은 선택, `N`은 유한 실수). 파싱할 수 없는 `expr` ⇒ 연결은 **작동하지 않음 + 진단**이며, 도착 노드를 끄지 **않습니다**.
- 0번 페이즈마다: `satisfied(e) = compare(S[e.source], e.expr)`.
- **결합 (AND, v1):** 액티베이터 연결이 `E_act(t)`인 도착 노드 `t`에 대해,

  ```
  enabled(t) =  E_act(t) is empty                                → true
                otherwise  ∀ e ∈ E_act(t) : satisfied(e)
  ```

  **빈 집합은 `true`**입니다(액티베이터 연결이 없는 노드는 언제나 켜져 있음). 연결별 `all | any`는 범위 밖입니다. 나중에 더한다면 연결별이 아니라 *도착 노드 수준*의 정책 속성입니다(§S12 D1).
- **`trigger`와의 상호작용** — 서로 직교하는 신호:
  - `automatic` / `onStart` 도착 노드: `baseFiring(n) ∧ enabled(n)`이면 작동.
  - `passive` / `interactive` 도착 노드: `(n ∈ triggered) ∧ enabled(n)`이면 작동.
- **꺼진 노드는 페이즈 1 / 2에서 통째로 건너뜁니다.** 중계 노드이면 그 `inbox`(있다면)는 소비되지 **않고** 자원은 상류 노드에 남습니다(역압 — I4). 꺼진 중계 노드는 자원을 버리지 않습니다(I5, I4).

---

## S5. `label` 변경

**v1 범위 — 한정된 목록:**

- **출발 노드: 풀.** 읽는 값 `v_src = S[source]`. 출발 노드가 풀이 아니면 ⇒ 작동하지 않음 + 진단.
- **도착 노드: 풀.** 도착 노드가 풀이 아니면 ⇒ 작동하지 않음 + 진단.
- **바꾸는 것:** 0번 페이즈 동안 `working[target]`, 즉 도착 풀의 **단계 시작 수위**(`S[target]`에서 초기화). 같은 단계의 자원 페이즈 1 / 페이즈 2는 그다음 그 조정된 값 위에서 동작하며, 페이즈 2의 당기기도 그것을 읽습니다. 연결이 도착 노드에서 가져갈 수 있는 것은 `S[target]`이 아니라 조정된 값입니다(엔진 리비전 19부터, SEMANTICS-E.md §E21. 그 전에는 당기기가 `S[target]`을 읽었습니다, 이슈 #582).
- **`expr` 문법** (대입):

  | 형식 | 뜻 |
  |---|---|
  | `+N` | `working[target] += N` |
  | `-N` | `working[target] -= N` |
  | `=N` | `working[target]  = N` |
  | `+S` | `working[target] += S[source]` |
  | `-S` | `working[target] -= S[source]` |
  | `=S` | `working[target]  = S[source]` |

  `N`은 0 이상의 유한 실수입니다. 비었거나 파싱할 수 없는 `expr`, 또는 `NaN` / `Infinity`인 `N` ⇒ **작동하지 않음 + 진단**(부분 적용은 없음).
- **한 도착 노드로 가는 변경이 여럿일 때의 순서:** `edge.id` 오름차순(`SEMANTICS-B1.md` §B4.2의 정규 동률 처리). 진행 중인 `working[target]`에 차례로 적용합니다.
- **제한은 한 번**, **0번 페이즈의 끝**에서, (모든 도착 노드에 걸쳐) *모든* 라벨 연결을 적용한 뒤: `working[P] → [0, capacity]`. **용량이 없는** 풀은 아래 경계 `0`만 받습니다. 두 변경 사이의 범위를 벗어난 중간값은 허용됩니다. 마지막 한 번의 제한이 덜어 낸 초과분은 `label` 소멸이며 보고합니다(`applied ≠ delta`, §S9).
- **설계상 보존하지 않습니다.** 출발 풀에서는 **절대 빼지 않습니다** — `S[source]`는 읽기만 합니다. 도착 노드의 순변화는 I1′의 외부 공급/소멸 항이며 `report.stateEvents`에 나타나고, `report.events`에는 절대 나타나지 않습니다.
- `label` 연결은 게이트도 트리거도 아닙니다. 언제나 적용됩니다(출발 노드와 도착 노드가 모두 풀이고 `expr`이 유효하다는 조건에서).

---

## S6. `delay`와 식 문법

- **`delay`** — 새 선택 `StateEdgeData` 필드 `delay?: number`(그래프 구조 — 실행 설정이 아니라 연결에 있음, §S12 D5).
  - `loop-state/1`에서는 **`trigger`만** 씁니다.
  - 정수, `≥ 0`, **단계 단위**. 전달: `deliveryStep = t + delay + 1`이며, `t`는 출발 노드가 작동한 단계입니다(§S3.1). `delay: 0` ⇒ 다음 단계.
  - `NaN` / `Infinity` / 소수 / 음수 ⇒ `0`으로 바꾸고 진단 하나. 없으면 ⇒ `0`.
- **`expr`** — 모드별:
  - `trigger`: 무시.
  - `activator`: `(>=|>|<=|<|==|!=)\s*<finite real>`, 대소문자/공백 허용.
  - `label`: `[+\-=](N|S)`, `N`은 0 이상의 유한 실수, `S`는 `S[source]`를 뜻하는 문자 그대로의 토큰.
  - 자기 모드로 파싱되지 않는 `expr` ⇒ 연결은 **작동하지 않음**이고 `diagnostics`에 한 줄을 더합니다. 부분 적용은 절대 없습니다.

---

## S7. 결합 규칙, 순서, 순환

| 상황 | 규칙 |
|---|---|
| 한 도착 노드로 가는 `activator` 연결 여럿 | **AND** — 모두 `satisfied`. 빈 집합 ⇒ `true` |
| 한 단계에 한 도착 노드로 기한이 된 `trigger` 펄스 여럿 | **OR**. 노드는 많아야 한 번 실행. 도착한 연결은 모두 보고하고 펄스를 보여 줌(§S3.3) |
| 한 도착 노드로 가는 `activator` + `trigger` | 직교: `fires = (triggered ∧ enabled)`(passive) 또는 `(baseFiring ∧ enabled)`(automatic / onStart) |
| 한 도착 노드로 가는 `label` 연결 여럿 | `edge.id` 오름차순으로 진행 중인 값에 적용, 그다음 0번 페이즈의 끝에서 제한 **한 번** |
| 한 도착 노드로 가는 `label` + `activator` | 서로 독립 — `label`은 언제나 적용. `activator`는 `label`의 수정이 아니라 *작동*을 막음 |
| 같은 두 노드 사이의 상태 연결과 자원 연결 | 독립. `kind`가 다르며 다른 페이즈에서 처리 |
| **상태 순환** (상태 연결로 A→B→…→A) | **허용, 감지하지 않음.** 0번 페이즈는 `prev`의 순수 함수입니다. 효과는 단계마다 한 칸씩 쫓아가며, 자원 루프에 풀이 필요한 것과 꼭 같습니다. 순환은 영원히 진동할 수 있으며, 그것은 오류가 아니라 끝나지 않는 유효한 실행입니다. `ended`에는 영향이 없습니다(I10-S). |

결정론: `triggered` / `enabled`는 집합 소속이고, `label`의 순서와 `stateEvents`의 순서는 `edge.id`를 따르며, 큐는 `(deliveryStep, edgeId)`로 정렬합니다. 어떤 단계 결과도 `nodes` / `edges` 배열의 순서에 달려 있지 않습니다(I8-S).

---

## S8. `state`, 초기화, 큐의 수명, 몬테카를로 격리

`SimState`에 필드 두 개가 생깁니다.

- `fired: string[]` — 이전 단계의 작동 집합(이미 계산하던 것. 이제 0번 페이즈와 예약이 읽을 수 있도록 담아 감).
- `triggerQueue: { edgeId: string; target: string; deliveryStep: number }[]` — 대기 중인 지연 트리거. **정규 순서: `(deliveryStep, edgeId)` 오름차순.** `edgeId`를 담는 것은, 그사이 삭제된 연결에서 온 전달을 버릴 수 있게 하고 순서를 안정시키기 위해서입니다.

수명:

- `initSim(nodes)`는 `fired: []`, `triggerQueue: []`로 정합니다(기존의 `values` / `step: 0` / `ended: false`에 더해).
- **초기화, 그리고 시뮬레이션에 관련된 모든 그래프 편집 / 가져오기**는 `initSim`으로 `state`를 다시 만들므로(시뮬레이션 저장소는 이미 `simulationRev`가 바뀌면 초기화합니다), 큐는 **비워집니다** — 대기 중인 트리거와 지연은 모두 버립니다(I6′).
- **전달 시점의 보호:** 대기 항목의 기한이 되었을 때, 그 `edgeId`가 그래프에 더 이상 없거나 **또는** 그 `target`이 더 이상 없으면, 항목을 빼고 `triggered` 표시도 `stateEvent`도 **만들지 않습니다**(한 줄 진단은 허용). 편집하면 비우는 규칙 위에 겹으로 둔 방어입니다.
- **`ended` 뒤:** 단계 루프가 멈추며, `triggerQueue`는 그냥 다시 읽히지 않습니다. 몬테카를로의 이어 채우기(`SEMANTICS-B2.md`)는 마지막으로 확정된 `values`를 반복하며, 남은 큐의 영향을 받지 **않습니다**.
- **몬테카를로 격리 (I9-S):** `fired`와 `triggerQueue`는 `SimState`에 있고, `simulateRun`(`SEMANTICS-B2.md`. 모든 몬테카를로 경로가 각 실행을 이것으로 돌립니다)은 실행마다 `initSim`으로 새로 만듭니다. **모듈 수준의 상태는 없습니다.** 실행 *i*의 대기 트리거가 실행 *j*로 새어 나갈 수는 없습니다.

---

## S9. `report` 이벤트 ↔ UI 펄스

`StepReport`에 다음이 생깁니다.

```ts
stateEvents: {
  edgeId: string
  from: string          // source node id
  to: string            // target node id
  mode: 'trigger' | 'activator' | 'label'
  effect:
    | { kind: 'trigger';  delivered: true; applied: boolean }
    | { kind: 'activator'; satisfied: boolean }
    | { kind: 'label';     delta: number; applied: number }
}[]
```

- **`edgeId` 오름차순**으로 냅니다.
- **`trigger`** — 펄스가 *전달되는* 단계(기한 단계의 0번 페이즈)에 항목 하나, 기여한 연결마다 하나(§S3.3). `applied` = `(to is passive/interactive) ∧ enabled(to)` — 즉 펄스가 실제로 도착 노드를 작동할 수 있게 했는지. `automatic` / `onStart` 도착 노드나 꺼진 도착 노드에서는 `applied: false`. UI는 `applied`와 관계없이 `delivered`이면 연결에 펄스를 보여 줍니다.
- **`activator`** — 모든 액티베이터 연결마다 모든 단계에 항목 하나, 현재 참/거짓을 담습니다. UI는 `satisfied`인 동안 꾸준한 "켜짐" 색조를, 아니면 흐리게 보여 줍니다 — 움직이는 펄스는 없습니다.
- **`label`** — 적용된 라벨 연결마다 단계마다 항목 하나. `delta` = 요청한 원래 변화, `applied` = 도착 노드의 0번 페이즈 끝 제한 뒤의 변화(`applied ≠ delta` ⇒ 잘린 보내기/당기기이며, 드러냅니다).
- `report.fired`에는 이제 트리거로 작동한 `passive` / `interactive` 노드도 들어갑니다. 노드의 **작동 펄스**는 여전히 `fired`만 씁니다(`SEMANTICS.md` 결정 5). 트리거로 작동한 passive 노드도 다른 작동 노드와 똑같이 펄스를 보여 줍니다.
- `report.events`(자원 이동)는 **바뀌지 않으며**, `label`의 수정은 거기에 절대 나타나지 않습니다.

---

## S10. 불변 조건

| # | 불변 조건 |
|---|---|
| **I1′** | **보존 (자원 흐름).** 단계마다, **자원** 이동에 대해서만: `Σ Pool(after) = Σ Pool(before) + Σ Source push + Σ label applied − Σ Drain/End pull − Σ Converter net loss`. `Σ label applied` 항이 명시적인 외부 공급/소멸이며, 그 밖의 모든 이동은 보존됩니다. |
| **I2–I5** | 바뀌지 않음. `label`은 페이즈 1 전에 `working`을 미리 조정하므로, 하류에서 용량(I3)과 역압 유지(I4)가 여전히 성립합니다. 꺼진 중계 노드는 저장량 0을 유지하고(I5) 아무것도 버리지 않습니다(I4). |
| **I6′** | **결정론.** `step`은 순수하고 `initSim`은 전역 함수입니다. `state` = `{ step, values, ended, fired, triggerQueue }`. 같은 그래프 + 같은 시작 ⇒ 모든 실행과 모든 초기화 뒤에 같은 `state` 순서, `report.events`, `report.stateEvents`. |
| **I7** | 바뀌지 않음(자원 순회 순서에 대한 불변성). |
| **I8-S** | **상태 순회 순서에 대한 불변성.** `nodes` 및/또는 `edges` 배열을 뒤집어도 `values`, `fired`, `events`, `stateEvents`, `triggerQueue`(정규 순서 기준)가 같습니다. `label` / `stateEvents` / 큐는 `edge.id` 순서로, `triggered` / `enabled`는 집합 소속으로 보장합니다. |
| **I9-S** | **몬테카를로 실행별 격리.** 모듈 수준의 상태가 없습니다. 각 실행의 `fired` / `triggerQueue`는 그 실행 자신의 `initSim`에서 오며 실행이 끝나면 버립니다. 실행 *i*의 결과는 앞선 어떤 실행과도 무관합니다. |
| **I10-S** | **상태는 실행을 끝내지 않습니다.** `ended`는 엔드 노드가 `> epsilon`을 받을 때만 생깁니다. 진동하는 상태 순환은 끝나지 않는 유효한 실행입니다. |

> **번역 주 (2026-12-16).** I10-S의 "엔드 노드가 `> epsilon`을 받을 때"는 작성 당시 기준입니다. 지금은 엔드가 0보다 큰 양을 받으면 실행이 끝납니다(`src/engine/step.ts`의 `got > 0`. `src/engine/firedSmallMoves.test.ts`: `5e-10`을 받은 엔드에서 `ended`가 참). 상태 연결이 실행을 끝내지 않는다는 이 불변 조건의 요점은 그대로입니다.

---

## S11. 대표 표본과 기대 결과 (테스트 기준)

`epsilon = 1e-9`. 모든 당기는 노드는 `pull any`. `S` = 이전 단계의 확정된 값. `deliveryStep = t + delay + 1`. 이 표들이 동결 대상입니다.

### 경우 S-A — 트리거 + passive 활성화, `delay = 0`

```
Src ──e1:2──► Pool P ──e2:1──► Drain D            D: activation = passive
 (auto,        (init 0,        (pulls 1 from P)
  push any)     cap ∞)
Src ┄┄ t1: trigger, delay 0 ┄┄► D                 (Src bottom → D top)
```

Src는 모든 단계에 작동합니다 ⇒ *t*단계의 끝에서 D를 `t + 0 + 1`단계로 예약합니다. D는 `passive`이므로 트리거된 단계에만 작동합니다.

| 단계 | P | Src→P | P→D | D 트리거됨? | 단계 뒤의 큐 |
|---:|---:|---:|---:|:--:|---|
| 0 | 0 | – | – | – | `[]` (초기, `fired = []`) |
| 1 | 2 | 2 | 0 | **아니요** | `[{t1,D,2}]` (Src가 1단계에 작동 → 기한 `1+0+1`) |
| 2 | 3 | 2 | 1 | **예** | `[{t1,D,3}]` (`{…,2}` 전달, D는 `min(1, S[P]=2)`를 당김) |
| 3 | 4 | 2 | 1 | 예 | `[{t1,D,4}]` — 꾸준히 `+2 −1` |
| ≥3 | 단계마다 +1 | 2 | 1 | 예 | P가 단계마다 1씩 오름 |

`fired`: 1단계 = {Src}, 2단계 이상 = {Src, D}. 2단계 이상의 `stateEvents`: `{edgeId:t1, mode:trigger, effect:{kind:trigger, delivered:true, applied:true}}` 하나.

**변형 S-A2 — `delay = 2`.** 1단계에 작동한 Src의 펄스는 `1 + 2 + 1 = 4`단계가 기한입니다. 이후 모든 단계도 하나씩 예약하므로, D는 4단계부터 모든 단계에 작동합니다. P = 0, 2, 4, 6, 7, 8, 9, … — 3단계까지는 2씩, 4단계부터는 1씩 오릅니다(4단계: `working` 6 → +2 → 8, D는 `min(1, S[P]=6)=1`을 당김 → 7).

### 경우 S-B — 액티베이터 수준 게이트 (둘의 AND)

```
Src ──e1:3──► Pool P ──e2:2──► Drain D            D: activation = automatic
Gauge A (Pool, init 6) ┄┄ a1: activator ">= 5" ┄┄► D
Gauge B (Pool, init 4) ┄┄ a2: activator ">= 5" ┄┄► D
```

A와 B에는 들어오거나 나가는 연결이 없어 일정합니다. 모든 단계에서 `enabled(D) = (S[A] ≥ 5) ∧ (S[B] ≥ 5) = true ∧ false = false`.

| 단계 | P | Src→P | P→D | enabled(D) |
|---:|---:|---:|---:|:--:|
| 0 | 0 | – | – | – |
| 1 | 3 | 3 | 0 | **false** |
| 2 | 6 | 3 | 0 | false |
| ≥1 | 단계마다 +3 | 3 | 0 | false |

모든 단계에서 `fired` = {Src}. 모든 단계의 `stateEvents`, id 오름차순: `a1 {activator, satisfied:true}`, `a2 {activator, satisfied:false}`.

**변형 S-B2 — Gauge B 초기값 `5`.** 1단계부터 `enabled(D) = true`:

| 단계 | P (확정) | Src→P | P→D (`S[P]`에서) |
|---:|---:|---:|---:|
| 0 | 0 | – | – |
| 1 | 3 | 3 | 0 (S[P]=0) |
| 2 | 4 | 3 | 2 (S[P]=3) |
| 3 | 5 | 3 | 2 (S[P]=4) |
| 4 | 6 | 3 | 2 |
| ≥3 | 단계마다 +1 | 3 | 2 | 순 +1, 정상 상태 없음(Src 3 > Drain 2) |

### 경우 S-C — 라벨 변경 (보존하지 않음), 순서 + 한 번의 제한

```
Feeder F (Pool, init 10, isolated — never debited)
F ┄┄ m1: label "-1" ┄┄► Tank T
F ┄┄ m2: label "+S"  ┄┄► Tank T          (edge id m2 > m1 ⇒ applied second)
Tank T: Pool, init 0, cap 8
T ──e1:4──► Drain D  (auto)
```

0번 페이즈, 단계마다, `working[T] = S[T]`에서: `m1`(`−1`)을 적용하고, 그다음 `m2`(`+S[F] = +10`) ⇒ `working[T] = S[T] + 9`. 그다음 `[0, 8]`로 한 번 제한하고, 그다음 페이즈 2에서 드레인(Drain)이 라벨들이 남긴 값에서 `min(4, working[T])`를 당깁니다(엔진 리비전 19, SEMANTICS-E.md §E21).

| 단계 | S[T] | m1 뒤 (−1) | m2 뒤 (+10) | 제한→[0,8] | 드레인 당김 | T (확정) |
|---:|---:|---:|---:|---:|---:|---:|
| 0 | 0 | – | – | – | – | 0 |
| 1 | 0 | −1 | 9 | **8** | 4 (8에서) | 4 |
| 2 | 4 | 3 | 13 | **8** | 4 | 4 |
| ≥2 | 4 | 3 | 13 | 8 | 4 | 4 → 정상 상태 |

`S[F] = 10`은 영원히 그대로입니다(F는 읽기만 함). I1′: 단계마다 T의 변화 = `Σ label applied` − `Drain pull`. 단계마다의 `stateEvents`, id 오름차순: `m1 {label, delta:-1, applied:-1}`, `m2 {label, delta:+10, applied:+X}`. 여기서 `+X`는 제한 뒤의 기여분입니다(2단계: 3에서 +10을 요청 → 13, 8로 제한 ⇒ `applied:+5`). `report.events`에는 `m1` / `m2`가 절대 들어가지 않습니다.

(엔진 리비전 19까지 드레인은 `min(4, S[T])`를 당겼습니다. `S[T]`가 0이던 1단계에서는 0이었으므로 T는 0, 8, 4, 4, …로 확정되었습니다. 그것이 2026-08-28에 동결된 벡터였고, 2026-11-19 Lumi의 결정으로 바뀌었습니다, 이슈 #582. `S[T]`에서 읽으면, 라벨이 **낮춘** 풀에서 가진 것보다 많이 당겨졌고, 그 차이는 무에서 만들어졌습니다.)

---

## S12. 결정 — 해결됨

| # | 결정 |
|---|---|
| **D1** | **액티베이터 결합 = AND, v1에서만.** 연결별 `all/any`는 없습니다. 나중에 더한다면 연결 속성이 아니라 **도착 노드 수준**의 정책입니다. |
| **D2** | **`automatic` / `onStart` 도착 노드에 대한 트리거는 실행 효과가 없지만**, UI가 펄스를 보여 주고 실행을 디버깅할 수 있도록 전달은 `applied: false`인 `stateEvent`로 냅니다. |
| **D3** | **`label` 제한은 한 번**, 0번 페이즈의 끝에서, edge-id 순서의 모든 변경 뒤에. 그다음 `[0, capacity]`(용량 제한이 없으면 `[0, ∞)`). |
| **D4** | **풀이 아닌 `activator` / `label` 출발 노드 ⇒ 작동하지 않음 + 진단.** `fired ? 1 : 0`은 뜻을 지나치게 넓힙니다. v1에서는 `trigger`만 어떤 노드든 출발 노드로 받습니다. |
| **D5** | **`delay`는 연결 필드입니다**(`StateEdgeData.delay?: number`) — 실행 설정의 문제가 아니라 그래프 구조입니다. (이 결정은 해결된 것이며, 없앤 것이 아닙니다.) |
| **D6** | **꺼진 중계 노드의 `inbox`는 상류 노드에 남습니다.** 저장량 0인 중계 노드는 절대 버리지 않으며, 역압 불변 조건(I4, I5)이 지켜집니다. |
| **D7** | **화면 없이 / 몬테카를로에서 `interactive` == `passive`.** 나중의 실시간 UI 사용자 클릭은, 그 단계에 그 노드로 전달되는 **외부 트리거 펄스**로 모델링합니다. 문서는 그 여지를 남기지만 엔진은 둘을 같게 내놓습니다. |

---

## S13. 구현 단계 (동결 뒤)

각 단계는 검토할 수 있는 브랜치 확인 지점입니다. §S11의 표가 1–4번을 막고, 새 표가 3번과 5번을 막습니다. **배열을 뒤집어도 결정론이 성립하는지(I8-S)를 모든 단계에서 검사합니다.**

1. **트리거 + passive 활성화.** `state`에 `fired` + `triggerQueue`(`{edgeId,target,deliveryStep}`)가 생김. 0번 페이즈가 `delay = 0` 펄스를 전달. `passive` / `interactive`는 전달되면 작동. `automatic` / `onStart`는 `applied:false` 이벤트를 받음. 삭제된 연결/도착 노드에 대한 전달 시점의 보호. 트리거의 `report.stateEvents`. 동시 펄스 OR(§S3.3). 경우 **S-A**.
2. **액티베이터.** `enabled(n)` 게이트, AND 결합, 빈 집합 ⇒ true. `automatic` 일시 정지 + `passive` 보류. `onStart`는 한 번 막힘. 꺼진 중계 노드의 inbox 유지. 액티베이터의 `stateEvents`. 경우 **S-B / S-B2**.
3. **지연과 조건.** `StateEdgeData.delay`. `deliveryStep = t + delay + 1`. 큐 정렬 `(deliveryStep, edgeId)`. `activator` 비교 문법 강화. 변형 **S-A2**. 몬테카를로 격리 테스트(I9-S). 초기화 / 그래프 편집 때 큐를 비우는 테스트.
4. **라벨 변경.** 0번 페이즈의 수치 수정, 출발 노드와 도착 노드 모두 풀, `edge.id` 순서, 0번 페이즈 끝의 한 번의 제한, `NaN`/Inf/잘못된 식은 작동하지 않음, 용량 제한이 없으면 아래 경계만. I1′ 예외. 라벨의 `stateEvents`. 경우 **S-C** + `label` 항을 담은 보존 테스트.
5. **UI 펄스 + 인스펙터.** `trigger`는 움직이는 펄스, `activator`는 꾸준한 색조, `label`은 변화량 반짝임. 인스펙터에 `delay`가 생기고 모드별로 `expr`을 검증. **예전 `mode: 'node'` / 알 수 없는 모드는 진단과 함께 작동하지 않는 상태로 불러옴 — 자동 `node → label` 변환은 없음**(명시적인 이전 동작만, 그것도 고정 값이 의도한 뜻을 증명할 때만). *#645 (2026-12-02): 그런 모드를 가진 문서는 이제 읽을 때 거부되며, 이전 동작은 없앴습니다. §S0.1 3번의 소유자 결정을 보세요.*
