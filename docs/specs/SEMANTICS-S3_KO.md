> **번역 안내.** 이 문서는 [`SEMANTICS-S3.md`](SEMANTICS-S3.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-S3.md`
> - 번역 기준 커밋: `73942a7f52cb345e6e026e2adad9aad804147503` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
>
> **읽기 전에.** 이 문서는 라벨(`label`, 화면 표기: ‘값 변경’)의 **적용 시점**만 넓힙니다. 기본값(`timing`이 없거나 `"phase0"`)은 [`SEMANTICS-S.md`](SEMANTICS-S.md)([한국어판](SEMANTICS-S_KO.md))와 [`SEMANTICS-S2.md`](SEMANTICS-S2.md)([한국어판](SEMANTICS-S2_KO.md))의 0번 페이즈 라벨 그대로이고, `"afterPull"`이 새로 생기는 2.5번 페이즈의 라벨입니다. 인스펙터에서는 이 두 값이 ‘적용 시점’의 ‘항상 · 단계 시작 시’와 ‘출발 노드 실행 시 · 단계 처리 후’로 보입니다. §S3-8이 나중으로 미룬 인스펙터 작성 화면은 그 뒤에 출시되었습니다.

# 실행 의미론 — 상태 연결, 개정 3

```
Spec ID: loop-state/3
Status:  Frozen
```

**동결** (2026-09-12). [`SEMANTICS-S.md`](./SEMANTICS-S.md)(`loop-state/1`)와 [`SEMANTICS-S2.md`](./SEMANTICS-S2.md)(`loop-state/2`)를 **`label`의 시점에 한해서만** 대체합니다. 나머지 — `trigger`(펄스 + `delay`), `activator`(AND 수준 게이트), 0번 페이즈 모델, `label`의 *값* 문법(`+N -N =N +S -S =S`), `loop-state/2`의 제한 보고 규칙, 모든 불변 조건, `triggerQueue`의 수명 — 는 **그대로 물려받습니다**. `loop-state/1`과 `loop-state/2`는 역사적 기준으로 디스크에 바뀌지 않은 채 남고, 이 문서는 달라진 것만 적습니다.

설계 기록: [`docs/conditional-state-update.md`](../conditional-state-update.md)(CSU, 개정 5). `loop-state/2`를 고치지 않고 새 명세 id를 쓰는 이유: 이 문서는 새 실행 페이즈(2.5번 페이즈), 새 `report.stateEvents` 라벨 변형(`applied`), 전에 없던 닫힌 쪽으로 실패하는(fail-closed) 검증 규칙을 더합니다. 모두 관측되는, 동결된 약속의 변경입니다.

---

## 바뀌지 않는 것 (`loop-state/1` + `loop-state/2`에서 물려받음)

- **`trigger`**, **`activator`** — 그대로. `S6` 비교 문법(리터럴만, `@param` 없음)도 포함.
- **`timing`이 없고(또는 `timing: "phase0"`) `when`이 없는 `label`** — 0번 페이즈에서 조건 없이 적용되며, `loop-state/1` §S5 / `loop-state/2` §S2-9가 설명하는 그대로, 동작과 보고 형태 모두 바이트 단위로 같습니다. 이것이 기본값입니다. `timing` / `when`을 한 번도 정하지 않은 문서는 관측되는 모든 면 — 엔진 결과, `report`, 다이제스트 — 에서 이 개정의 영향을 받지 않습니다(§S3-7).
- 모든 불변 조건 **I1′(§S2-9대로 다듬음), I2–I10-S**, 그리고 §S3-6의 I1′ 추가 정리.

---

## S3-1. `label` 연결의 `timing`

`label` 연결에 선택 필드 `timing: "phase0" | "afterPull"`이 생깁니다.

| `timing` | 적용될 때 | 출발 노드 | `expr` |
|---|---|---|---|
| 없음 / `"phase0"` | 0번 페이즈, 조건 없이 (바뀌지 않음) | 풀(Pool) | `+N -N =N +S -S =S` (바뀌지 않음) |
| `"afterPull"` | 2.5번 페이즈(§S3-3), `when`이 막음(§S3-2) | **페이즈 2에서 작동하는** 노드 — 게이트(Gate), 컨버터(Converter), 드레인(Drain), 엔드(End) | 수치 리터럴만: `+N -N =N` |

`afterPull` 라벨은 `when`이 **필요합니다**. `phase0` 라벨은 `when`을 가지면 **안 됩니다**(§S3-5). 문법 인식은 `src/engine/stateExpr.ts`(`parseLabelTiming`, `parseLabelWhen`)에 있으며 인스펙터와 공유합니다. 이 파일의 기존 규칙대로, 엔진과 편집기는 무엇을 인식하는지 언제나 일치해야 합니다.

## S3-2. `when: "source-fired"`

이 개정에서 `when`의 값은 이것 하나입니다. `afterPull` 라벨은 **방금 실행한 단계에서 `source ∈ fired`일 때만** 적용됩니다. 즉 페이즈 1의 보내기 + 확정된 페이즈 2의 당기기로 만들어진 **이번 단계의** `fired` 집합입니다. 이것은 일부러 `fired(t−1)`(`trigger`가 읽는 것, `loop-state/1` §S3.1)이 **아닙니다**. `timing: "afterPull"`의 요점은 같은 단계에서 보인다는 것이기 때문입니다.

이번 단계에 `when`이 충족되지 않은 연결은 **작동하지 않음**입니다. 오류도 진단도 아닙니다(진단이 필요한 경우는 아래 §S3-4가 다룹니다). 대부분의 단계에서 작동하지 않는 것이 정상입니다.

## S3-3. 페이즈 순서

```
Phase 0    (a) deliver due triggers
           (b) activator gates vs S
           (c) phase0 labels, ascending edge.id, one clamp per touched Pool
Phase 1    push (Sources)
Phase 2    pull (Gate / Converter / Drain / End); this step's `fired` is built
Phase 2.5  afterPull labels — NEW, see below
Commit     clamp every Pool to [0, capacity] (floor-0 if uncapped)
```

**2.5번 페이즈**, `edge.id` 오름차순(0번 페이즈 라벨과 같은 동률 처리):

1. `when`의 출발 노드가 이번 단계에 `∉ fired`인 연결은 건너뜁니다 — `applied: false`로 보고하며(§S3-4), 아무것도 더하지 않습니다.
2. 그렇지 않으면, 리터럴 `expr`로 그 도착 노드의 진행 중인 값에 대해 `working[target]`을 수정합니다. 같은 순회 안에서 같은 도착 노드로 가는 다른 `afterPull` 연결에 이어 가며, 0번 페이즈 라벨이 같은 도착 노드로 가는 다른 0번 페이즈 연결에 이어 가는 것과 꼭 같습니다. 범위를 벗어난 중간값은 허용됩니다.

**2.5번 페이즈 전용 제한은 없습니다.** 전용 제한이 계산했을 보정은, 기존의 확정 제한이 이미 적용하는 것과 똑같은 식(`working[target] → [0, capacity]`, 용량 제한이 없으면 아래 경계 `0`)으로 읽어 냅니다 — 2번 항목 바로 뒤에, 출처를 밝혀 보고할 수 있을 만큼 일찍 계산합니다(§S3-4/§S3-6). 그러면 확정 제한은 그 풀에서 값이 이미 범위 안에 있음을 보고 아무것도 하지 않습니다. 이렇게 하면 2.5번 페이즈에 알고리즘의 두 번째 별도 제한 지점이 필요 없으면서도, 올바르고 보고할 수 있는 `clampAdjustment`를 만듭니다.

페이즈 2에서 작동하는 `End`는 여전히 실행을 끝냅니다(I10-S, 바뀌지 않음). 그 같은 마지막 단계의 `afterPull` 라벨은 여전히 적용됩니다 — 마지막으로 확정된 값이 올바른 값입니다.

## S3-4. `report.stateEvents` — `afterPull` 라벨 항목

```ts
stateEvents: {
  edgeId: string
  from: string
  to: string
  mode: 'trigger' | 'activator' | 'label'
  effect:
    | { kind: 'trigger';  delivered: true; applied: boolean }                       // unchanged
    | { kind: 'activator'; satisfied: boolean }                                     // unchanged
    | { kind: 'label';     delta: number; clampAdjustment: number }                 // phase0 — UNCHANGED SHAPE
    | { kind: 'label';     applied: boolean; delta: number; clampAdjustment: number } // afterPull — NEW
}[]
```

- **`phase0`**(또는 시점이 없는) `label` 효과는 `loop-state/2`의 형태 그대로입니다. `applied`를 **절대** 담지 않습니다. 이것이 예전 문서의 `report`를 바이트 단위로 같게 만듭니다(§S3-7).
- **`afterPull`** `label` 효과는 **언제나** `applied`를 담습니다.
  - `applied: true` — 이번 단계에 `when`이 성립했습니다. `delta`는 그 연결 자신이 요청한 원래 변화입니다(0번 페이즈 연결의 `delta`와 같은 규칙). 제한은 절대 섞어 넣지 않습니다.
  - `applied: false` — 이번 단계에 `when`이 성립하지 않았습니다. **언제나** `delta: 0`이고 `clampAdjustment: 0`입니다 — 작동하지 않은 연결이 제한 보정의 귀속 대상이 되는 일은 없습니다(§S3-6).
- 두 `label` 변형을 구별하지 않는 소비자는 **`applied`가 없으면 `true`**로 다뤄야 합니다(`'applied' in effect ? effect.applied : true`). 모든 `phase0` 연결은 `delta`가 실제라는 뜻에서 "적용됩니다".
- 다른 모든 `stateEvent`와 **같은** 전체 **`edgeId` 오름차순**으로 냅니다(바뀌지 않음 — `step()`의 마지막 정렬은 페이즈별이 아니라 배열 전체에 대한 것).
- **유효한** `afterPull` 라벨 연결마다 단계마다 항목 하나(§S3-5의 검증 실패는 진단을 받고 항목은 전혀 없음 — `loop-state/1` §S5가 유효하지 않은 0번 페이즈 라벨에 이미 적용하는 것과 같은 규칙).

## S3-5. 검증 — 닫힌 쪽으로 실패하며, 조용한 대체는 없음

다음 각 경우는 그 단계에 연결을 **완전히 작동하지 않게** 하고 진단을 **정확히 하나** 더합니다. 어느 것도 연결을 조건 없는 0번 페이즈 라벨로 대신 실행하지 않으며, 어느 것도 `stateEvent`를 만들지 않습니다.

| 조건 | 진단 (의역) |
|---|---|
| `timing`이 없음, `"phase0"`, `"afterPull"` 중 어느 것도 아님 | `timing "<v>" is not supported` |
| `timing: "phase0"`(또는 없음)인데 `when`이 **있음** | *"when"이 있지만 `timing: "afterPull"`이 아님* |
| `timing: "afterPull"`인데 `when`이 **없음** | *`when: "source-fired"`가 필요함* |
| `timing: "afterPull"`인데 `when`이 `"source-fired"`가 아님 | `when "<v>" is not supported` |
| `timing: "afterPull"`인데 **출발 노드**가 페이즈 2에서 작동하는 노드가 아님(풀, 소스, 또는 없음) | *게이트 / 컨버터 / 드레인 / 엔드 출발 노드가 필요함* |
| `timing: "afterPull"`인데 **도착 노드**가 풀이 아님 | *풀 도착 노드가 필요함*(0번 페이즈 라벨과 같은 규칙/문구) |
| `timing: "afterPull"`인데 `expr`이 비었음 / 파싱할 수 없음 / 유한하지 않음 | 기존 `loop-state/1` §S5 문구, 바뀌지 않음 |
| `timing: "afterPull"`인데 `expr`이 `+S`, `-S`, `=S` | *S를 읽을 수 없음. 수치 리터럴을 쓸 것* — `afterPull`의 출발 노드는 풀이 아니므로 `S[source]`는 뜻이 없음 |

**`when`이 있을 때 닫힌 쪽으로 실패하는** 규칙(2행)은, 작성자가 "완전히 이해하지 못한 조건"이 어떻게 약해질 거라고 예상할 수 있는 방식에서 벗어나는 유일한 동작입니다. 조용히 모든 단계에 실행되지 **않습니다**. 작성자가 정한 조건이, 더 위험한 조건 없는 동작을 위해 버려지는 일은 없습니다.

## S3-6. I1′ 항등식 — 항 하나가 아니라 셋

`loop-state/2` §S2-9는 I1′을 자원 이동에 라벨 항 하나를 더한 것으로 썼습니다. 같은 단계에 두 라벨 페이즈가 한 풀을 건드리면, 항등식은 **세 항으로 나뉩니다**.

```
final − start  =  ( Σ resource in − Σ resource out )     ← Phase 1 + Phase 2, report.events
               +  ( Σ phase0 delta + phase0 clampAdjustment )     ← Phase-0 label term (unchanged)
               +  ( Σ applied-afterPull delta + afterPull clampAdjustment )  ← NEW, Phase-2.5 term
```

각 라벨 항은 `loop-state/2` §S2-9가 0번 페이즈에 이미 정의한 그대로 계산합니다 — 그 페이즈 안에서 그 도착 노드로 가는 연결들의 `Σ delta`에 그 페이즈의 `clampAdjustment` 하나를 더한 것 — 다만 페이즈마다 한 번씩 두 번, 그 페이즈 자신의 시작 / 끝 작업 값에 대해 평가합니다.

`loop-state/2`가 쓴 한 줄의 식 `Σ delta + clampAdjustment = final − start`는 **연결된 자원 연결이 없는** 풀에서는 여전히 **정확히** 성립합니다 — 예를 들어 어느 한 페이즈의 `label` 연결만 건드리는 천장 풀 같은 순수 카운터입니다. 세 항 형태에서 자원 항과 *다른* 페이즈의 라벨 항이 모두 0인 특수한 경우입니다.

## S3-7. 다이제스트와 스키마 표면

`timing`과 `when`은 `state` 연결의 `data`에서 새로 인식하는 필드입니다(`src/model/types.ts` `StateEdgeData`). GraphDoc 봉투, `schema` 문자열, 모델 버전, 모든 노드 종류는 **바뀌지 않습니다** — 파일 형식 변경이 아니라 상태 연결 `data` 약속의 확장입니다.

`route` / `waypoints`의 외형 전용 선례(`SEMANTICS-R3.md` §R3-3 — 절대 `engineAffecting`이 아님)와 달리, `timing`과 `when`은 **엔진에 영향을 줍니다**. 한 단계가 계산하는 것을 바꿉니다. 이 코드베이스에서 구체적으로는:

- `src/model/revision.ts` — `fieldTag('edge', 'data.timing')`과 `fieldTag('edge', 'data.when')`은 **`'engine'` 기본값**이며(`cosmetic` 목록에 더하지 않음), 정규 투영(`EDGE_FIELDS.state`, `projectEdge`)이 이를 내보냅니다 — 그래서 `loop-revision/*` `fullContentDigest`를 움직이고 `dirty`를 정합니다.
- `src/model/workspace.ts` — `projectEdge` / `EdgeProjection`(`semanticDigest`의 바탕)도 이를 포함하므로, 엔진 / 의미 다이제스트를 움직입니다.
- `src/store/graphStore.ts` — `setEdgeData`의 `COSMETIC` 필드 집합은 `timing` / `when`을 포함하지 **않으므로**(기본의, 외형 전용이 아닌 경로), 이를 편집하면 다른 엔진 관련 편집처럼 `simulationRev`가 올라갑니다.

**완전히 예전 그래프일 때만 바이트 단위로 같습니다.** 없거나, 문자 그대로 `timing: "phase0"`이면 위의 모든 투영에서 정규화되어 사라집니다 — 그래서 모든 `label`이 `when`도 `timing`도 없는(또는 기본값만 있는) 문서는, 엔진 다이제스트와 `report`에서 `loop-state/2` 아래의 같은 문서와 **바이트 단위로 같습니다**. `afterPull` 연결이 하나라도 있거나, 떠도는 `when`을 가진 `phase0` 연결이 하나라도 있는 문서(§S3-5 2행 — 닫힌 쪽으로 실패하므로 이미 `loop-state/2`와 동작이 다름)는 그렇지 않습니다.

---

## S3-8. 단계 상태

`loop-state/3`은 CSU 엔진 구현 단계(`docs/conditional-state-update.md` §CSU8 2번 단계)와 함께 나옵니다: `src/engine/step.ts`의 2.5번 페이즈, `src/engine/stateExpr.ts`의 `timing` / `when` 파싱, `applied` 보고 필드, 그리고 이 문서. `timing` / `when`의 인스펙터 작성(CSU8 3번 단계)과 가챠 하드 천장 콘텐츠(GS10-3, 4번 단계)는 별도의 이후 단계입니다 — 이 개정은 엔진 약속만입니다.
