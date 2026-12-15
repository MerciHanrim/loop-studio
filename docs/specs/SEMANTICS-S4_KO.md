> **번역 안내.** 이 문서는 [`SEMANTICS-S4.md`](SEMANTICS-S4.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-S4.md`
> - 번역 기준 커밋: `73942a7f52cb345e6e026e2adad9aad804147503` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
>
> **읽기 전에.** 이 문서는 액티베이터(`activator`, 화면 표기: ‘조건’)의 **비교 문법**만 넓혀, 비교 값으로 파라미터(Parameter) 노드를 가리킬 수 있게 합니다. 나머지 상태 연결 규칙은 [`SEMANTICS-S.md`](SEMANTICS-S.md)([한국어판](SEMANTICS-S_KO.md))부터 [`SEMANTICS-S3.md`](SEMANTICS-S3.md)([한국어판](SEMANTICS-S3_KO.md))까지 그대로입니다. `@id` 참조는 [`SEMANTICS-X.md`](SEMANTICS-X.md)([한국어판](SEMANTICS-X_KO.md))의 토크나이저를 씁니다. §S4-1과 §S4-4는 인스펙터 작성 화면을 미룬 것으로 적지만, 지금 인스펙터에는 파라미터를 고르는 컨트롤(화면 표기: ‘파라미터로 제어’)이 있습니다.

# 실행 의미론 — 상태 연결, 개정 4

```
Spec ID: loop-state/4
Status:  Frozen
```

**동결** (2026-09-13). [`SEMANTICS-S.md`](./SEMANTICS-S.md)(`loop-state/1`)를 **`activator`의 비교 문법에 한해서만** 대체합니다. 나머지 — `trigger`, `label`(0번 페이즈 형태와 `loop-state/3`의 `afterPull` 형태 모두), 0번 페이즈 / 2.5번 페이즈 모델, 모든 불변 조건, `triggerQueue`의 수명 — 는 **그대로 물려받습니다**. `SEMANTICS-S.md`, `SEMANTICS-S2.md`, `SEMANTICS-S3.md`는 역사적 기준으로 디스크에 바뀌지 않은 채 남고, 이 문서는 달라진 것만 적습니다.

설계 기록: [`docs/parameter-activator.md`](../parameter-activator.md)(PA, 초안 2). `loop-state/1`의 §S6을 고치지 않고 새 명세 id를 쓰는 이유: 이제 `activator`의 비교 값이 리터럴만이 아니라 파라미터 노드를 (선택적인 부호 있는 정수 오프셋과 함께) 가리킬 수 있습니다 — 전에 없던, 자체의 닫힌 쪽으로 실패하는 해석 규칙을 가진, 관측되는 새 문법 생성 규칙입니다.

---

## 바뀌지 않는 것 (`loop-state/1`에서 물려받음)

- **`trigger`**, **`label`**(두 시점 모두) — 그대로.
- `expr`이 평범한 리터럴 비교(`ACT_RE`: 연산자 + 유한 실수)인 `activator`는 모든 경우에 `loop-state/1` §S6과 **바이트 단위로 같게** 파싱하고 평가하고 보고합니다. 기존의 모든 실패 이유(`empty`, `op-only`, `not-a-comparison`, `non-finite`)와 그 정확한 문구(`ACT_WHY`)도 포함합니다.
- `activator`의 출발 노드는 **풀(Pool)**이어야 합니다. 단계마다 한 번, 0번 페이즈에서 `S[source]`(단계 시작 스냅샷, 절대 `working`이 아님)에 대해 평가합니다. 같은 도착 노드의 액티베이터 여럿은 여전히 AND로 결합합니다.

## S4-1. 넓힌 비교 문법

```
activator-expr = op ws (literal | param-term)
op             = ">=" | "<=" | "==" | "!=" | ">" | "<"
literal        = <finite real>                        (unchanged, §S6)
param-term     = ref [ws ("+" | "-") ws offset]
ref            = "@" id | "@{" id "}"                  (loop-expr/1 §X3, unchanged)
offset         = <non-negative safe integer>           (/^\d+$/, Number.isSafeInteger, ≥ 0)
```

**`modelVersion: 2`에서만 인식합니다** — `loop-model/2` 자신의 `@id` 흐름 참조(`flow.ts`의 `parseFlow`)를 그대로 따릅니다. `modelVersion: 1`(기본값)에서는 `@hard_pity - 1` 같은 문자열이 그냥 `not-a-comparison`입니다 — 작동하지 않으며, 이 개정 전과 같습니다. 이렇게 하면 새 생성 규칙은 `loop-model/2`가 세운 **같은** 버전 축을 통해서만 엄격히 선택적으로 켜지며, 요청한 적 없는 v1 문서에서 조용히 켜지지 않습니다. `docs/parameter-activator.md` PA11-D4(인스펙터에서 `param-term` 액티베이터를 확정할 때 `modelVersion`을 1→2로 올리는 것)는 인스펙터 작성 구현(§S4-4)으로 미룹니다. 그때까지 이 문법은 호출하는 쪽이 이미 실제 `modelVersion`을 넘겨주는 곳(`step()`, 엔진 직접 테스트)에서만 닿을 수 있고, 출시된 자유 텍스트 인스펙터 필드로는 아직 닿을 수 없습니다.

`@id`만 있으면 `@id + 0`입니다. `ref`는 많아야 하나, 부호 있는 `offset`도 많아야 하나입니다 — `@a - @b`, `@a - 1 - 1`, 겹친 부호(`+ -1`), 소수이거나 범위를 벗어난 오프셋, 괄호가 있거나 연산자가 여럿인 식은 이 문법에서 모두 **거부됩니다**. 각각 기존의 `not-a-comparison` 리터럴 무효 경로(§S4-2 1부류)로 떨어지며, 절대 충돌하지 않습니다. 참조 해독은 공유된 `loop-expr/1` 토크나이저(`src/model/expr/tokenize.ts`)를 다시 씁니다 — `flow.ts`의 `@id` 흐름 참조와 레지스터(Register) 수식이 쓰는 것과 같으므로, `@id` / `@{id}`가 문맥에 따라 어긋나는 일은 없습니다.

구현: `src/engine/stateExpr.ts`의 `parseActivatorExpr` / `ActivatorRhs`(`{kind:'literal', n}` 또는 `{kind:'param', id, offset}`). 문법 수준의 파싱은 그래프를 건드리지 않습니다 — 해석(§S4-2)은 별도의 단계로, `src/engine/step.ts`에서 단계마다 한 번 합니다.

## S4-2. 해석 — 두 부류, 반대 결과

**1부류 — `expr`이 아예 비교로 파싱되지 않음**(§S6/§S4-1 문법이 무효인 모든 경우). **바뀌지 않음**: 연결은 작동하지 않고, 도착 노드의 AND에 아무것도 더하지 않으며, 진단 하나를 냅니다. 도착 노드에 대해 열린 쪽으로 실패(fail-**open**) — `loop-state/1` 그대로입니다.

**2부류 — `expr`이 `param-term`으로 파싱되지만(문법상 유효) 참조를 쓸 수 있는 수로 해석할 수 없음.** `loop-state/4`에서 새로 생김. 액티베이터는 여전히 참여합니다: `satisfied: false`로 도착 노드의 AND에 들어가며, 닫힌 쪽으로 실패(fail-**closed**)합니다 — 비교를 평가했는데 거짓이 나온 것과 똑같이 도착 노드를 끕니다. 연결마다 단계마다 진단 하나:

| 조건 | `satisfied` |
|---|---|
| `ref`의 id가 그래프에 없음 | `false` |
| id는 있지만 `data.kind`가 `'parameter'`가 아님 | `false` |
| 파라미터의 `value`가 유한한 수가 아님 | `false` |
| `value`는 유한하지만 `value ± offset`이 유한하지 않음(오버플로) | `false` |
| `value ± offset`이 유한함 | `cmp(S[source], op, value ± offset)` |

단계마다 그 단계의 노드 맵에 대해 새로 해석합니다 — 파라미터를 편집하면 바로 다음 단계에 반영되며, 캐시된 오래된 값은 절대 쓰지 않습니다.

오버플로 행은 명세대로 구현되어 있지만(방어용, §S4-1의 문자 그대로와 맞음), **오프셋의 `Number.isSafeInteger` 경계 때문에 닿을 수 없습니다**. `Number.MAX_VALUE + Number.MAX_SAFE_INTEGER`도 여전히 유한합니다(직접 확인함 — 최대 크기 근처에서 double의 ULP는 어떤 안전한 정수 오프셋보다도 훨씬 큽니다). 그래서 유한한 `value`와 안전한 정수 `offset`을 합쳐도 실제로는 `Infinity`/`NaN`으로 넘칠 수 없습니다. 방어를 겹으로 두려고 유지합니다(나중에 오프셋 경계를 느슨하게 하는 변경이 생기면 조용히 필요해질 것이므로). 지금 실제 입력이 닿을 수 있어서가 아닙니다.

**1부류와 2부류가 다른 이유.** 문법이 무효인 `expr`은 처음부터 비교가 아니었습니다 — 막을 근거가 없으므로, `loop-state/1`의 기존 열린 쪽 실패가 맞고 바뀌지 않습니다. 문법이 유효한 `@id` 참조는 선언된 게이트 의도입니다. 그것이 가리키는 파라미터가 사라지거나 망가지면, 자원 이동을 통제하는 것이 할 일인 구성 요소의 안전한 기본값은 게이트를 조용히 없애는 것이 아니라 이동을 **멈추는** 것입니다.

## S4-3. 다이제스트

`activator`의 `expr` 필드(`EDGE_FIELDS.state`)에는 `revision.ts`의 `projectEdge()`에서 `modelLayer` 게이트가 **없습니다** — 이 개정 전과 후 모두, `loop-revision/1`을 포함한 모든 투영에서 조건 없이 문자 그대로 내보냅니다. 그래서 `param-term` 모양의 `expr`은 맞는 파라미터 노드가 있든 없든, 문서가 `loop-revision/1`로 추론되든 그 이상이든 같은 정규 바이트를 만듭니다 — `SEMANTICS-R6.md`의 CSU `timing`/`when` 수정과 비슷한 `SideVersion` 승격 불일치는 없습니다(그 필드들은 `modelLayer` 게이트를 가짐). 이 문서는 새 `loop-revision/N`을 만들지 않습니다. 가리켜지는 파라미터 노드 자신의 `value` 필드는, 그래프 어디에 `@id` 참조가 있든 없든, 이 개정 전부터 이미 조건 없이 다이제스트에 영향을 주었습니다(`MODEL_NODE_KINDS` 내용).

## S4-4. 범위 밖

인스펙터 작성 화면(파라미터 선택기, 오프셋 컨트롤, 해석된 값의 실시간 미리 보기)과 `modelVersion` v1→v2 잠금 확장(`docs/parameter-activator.md` §PA11-D4)은 이 개정에 **들어가지 않습니다** — 둘 다 인스펙터 작성 구현으로 미룹니다. `expr`은 지금 기존 `ExprField`로 자유 텍스트 편집이 가능하며, 이것은 `param-term` 액티베이터의 기호 형태를 실시간 해석 없이 이미 설명합니다(`Inspector.tsx`의 `rhsDescribeText`).
