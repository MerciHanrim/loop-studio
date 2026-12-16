> **번역 안내.** 이 문서는 [`SEMANTICS-M2.md`](SEMANTICS-M2.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-M2.md`
> - 번역 기준 커밋: `56ea0e5a5d574f6478aded2265b89c1b4db6cb8c` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
> - 정오표 반영: 원문에 2026-12-16 정오표를 더한 커밋에서 한국어판에도 같은 정오표를 옮겼습니다.
>
> **읽기 전에.** 이 문서는 모델 언어의 두 번째 판 `loop-model/2`입니다. [`SEMANTICS-M.md`](SEMANTICS-M.md)([한국어판](SEMANTICS-M_KO.md))의 `loop-model/1` 위에 한 가지, 자원 연결의 `flow`가 파라미터(Parameter) 하나를 가리킬 수 있는 기능만 더합니다. 참조 문법은 [`SEMANTICS-X.md`](SEMANTICS-X.md)([한국어판](SEMANTICS-X_KO.md)) §X3의 것입니다. 모델 버전은 이후 `loop-model/7`까지 올라갔고, 각 판은 [`SEMANTICS-M3.md`](SEMANTICS-M3.md)([한국어판](SEMANTICS-M3_KO.md))부터 [`SEMANTICS-M7.md`](SEMANTICS-M7.md)([한국어판](SEMANTICS-M7_KO.md))까지에 있습니다. 음수 값을 가리키는 참조는 엔진 리비전 25부터 실행이 거부됩니다(§M2-3.1). 원문의 절 순서(§M2-8이 §M2-6 앞에 있음)는 그대로 두었습니다.

# 모델 언어 — 파라미터로 움직이는 입력, 개정 2

```
Spec ID: loop-model/2
Status:  Frozen
```

**동결** (2026-09-02). [`SEMANTICS-M.md`](./SEMANTICS-M.md)(`loop-model/1`) 위에, [`SEMANTICS-S2.md`](./SEMANTICS-S2.md)(`loop-state/2`)가 `loop-state/1` 위에 올라가는 방식 그대로 올라갑니다. 더하는 기능은 **하나**입니다. **v2 문서**에서 `resource` 연결의 `flow` 문자열이 **파라미터 참조 하나**일 수 있고, 엔진은 단계마다 한 번 그것을 그 파라미터의 `value`로 해석합니다. `loop-model/1`의 나머지 — `parameter` / `register` 노드의 형태와 기본값, 확정된 스냅샷 축 위의 레지스터(Register) 평가, `resourceType`, 필드 투영 태그, 추론되는 `loop-revision/2` 판별 규칙 — 는 **그대로 물려받습니다**.

설계 기록: [`docs/parameter-inputs.md`](../parameter-inputs.md).

새 동결 명세 id를 쓰는 이유: 같은 `flow` 바이트에 대해 **다이어그램이 계산하는 것**이 바뀝니다(`@x` → 해석된 값 대 `@x` → `loop-expr` / 흐름의 "파싱할 수 없으면 `1`" 대체). 동결된 실행 약속의 동작 변경에는 새 동결 문서가 필요합니다.

---

## M2-0. 바뀌지 않는 것 (`loop-model/1`에서 물려받음)

- `parameter`: `data.value`가 의미를 가진 유일한 필드이며, 유한한 리터럴, 기본값 `0`, 절대 `invalid`가 아니고, **실행 상수**입니다(`SEMANTICS-M.md` §M1). `min` / `max` / `step` / `unit`은 참고용입니다. **포트가 없습니다**(§M1.3).
- `register`: `loop-expr/1` 판독값이며, 값을 저장하지 않고 아무것에도 입력을 주지 않습니다(§M2).
- 레지스터 평가 `R(t)`, 그 시간 축, 순환 / 무효 처리(§M3).
- `resourceType` 참고용 태그(§M4). 엔진에 영향이 없습니다.
- 엔진은 모든 페이즈에서 `parameter` / `register` 노드를 **무시합니다**(§M6.1) — 여전히 절대 작동하지 않고, 여전히 `activation`이 없습니다. `flow` **참조**가 파라미터가 엔진에 닿는 유일한 길이며, 참여하는 노드로서가 아니라 **수**로 닿습니다.
- 필드 투영 태그(§M8.1b): `parameter.value`는 `engine`으로 남습니다. `parameter`에 더해지는 필드는 없습니다.
- 추론되는 `loop-revision/2` 내용 판별 규칙(§M8.1)은 **바뀌지 않습니다** — `flow` 참조는 조항을 더하지 않습니다. `parameter` 노드가 있는 그래프는 이미 `loop-revision/2` 내용입니다.

---

## M2-1. 모델 의미 버전 — `schema` 판별자

GraphDoc의 **모델 의미 버전**은 `schema` 문자열에 실립니다.

| 버전 | `GraphDoc.schema` |
|---|---|
| **v1** (`loop-model/1` 실행) | `"loop-studio/graph"` |
| **v2** (`loop-model/2` 실행) | `"loop-studio/graph/2"` |

- 토큰 `"loop-studio/graph/2"`는 **여기서 동결합니다**.
- **축은 하나, 기능은 유지.** 버전은 한 축 위의 점이고, 어떤 버전이 켜는 것은 그 뒤의 모든 버전이 유지합니다. 그래서 코드는 기능을 묻습니다 — `src/model/modelVersion.ts`의 `hasModelLayer(modelVersion)`, 즉 `>= 2` — 그리고 절대 `modelVersion === 2`를 묻지 않습니다. 그렇게 물으면 나중 문서를 v1로 읽게 됩니다. 읽을 수 있는 집합(위 표)은 `modelVersionForSchema`만으로 정합니다. 타입이 이름 붙일 수 있지만 그 함수가 돌려주지 않는 버전은 아직 어떤 문서도 선언할 수 없는 버전입니다(#471, 종류 약속의 버전 경계). `npm run check:model-version`이 이 규칙을 지킵니다.
- `schema` 값을 알아보지 못하는 리더는 **파일을 거부합니다** — 이것은 기존 `loop-model/1` 동작입니다(`deserialize`: 알아보지 못한 `schema`는 "This does not look like a Loop Studio graph file."을 던짐). 그래서 `loop-model/2` 이전에 빌드된 클라이언트는 코드 변경 없이 v2 문서에서 **닫힌 쪽으로 실패합니다**. v2 문서를 v1 의미론으로 실행하는 일은 절대 없습니다.
- `loop-model/2`를 지원하는 리더는 **두** 토큰을 모두 받아들이고 맞는 의미론으로 실행합니다.
- `GraphDoc.version`은 판별자가 **아닙니다**(`loop-model/2` 이전 리더는 이를 무시함). v1과 v2 문서 모두에서 `1`로 남습니다 — JSON 봉투 형태 `{ schema, version, nodes, edges, … }`는 바뀌지 않습니다.
- `schema`는 **투영되는 내용이 아니라 GraphDoc 봉투입니다** — `loop-revision` 정규 투영이나 다이제스트의 일부가 아닙니다(M2-INV-4).

### M2-1.1 승격 — v1 → v2는 명시적이고, 한 방향이며, 절대 자동이 아님

- 문서는 **`schema`가 v2라고 하지 않는 한 v1입니다**. v1 문서를 불러오거나, 다시 저장하거나, 자동 저장해도 **절대** 승격하지 않으며, v1 문서에 이미 저장된 `flow` 문자열(떠도는 `@foo` 포함)은 **절대** 다시 해석하지 않습니다 — v1 의미론을 유지합니다(M2-2).
- 문서는 **편집기에서 사용자의 명시적 행동으로만** v2가 됩니다.
  1. 참조 컨트롤로 `resource` 연결의 `flow`에 파라미터를 고르거나, **또는**
  2. 사용자가 `resource` 연결의 `flow` 필드를 편집해, **앞뒤 공백을 뗀 형태가 `@`로 시작하는** 값을 확정할 때 — *참조가 올바른 형태든 잘못된 형태든*.

  어느 쪽이든 Undo로 추적되는 그래프 편집 하나이며, 문서의 모델 버전도 v2로 정합니다. 다음 직렬화는 `schema: "loop-studio/graph/2"`를 씁니다.
- **앞머리 `@` 확정 경계.** 방금 낸 오타는 숨을 수 없습니다. `flow` 필드에 `@{visitor`(닫히지 않음)를 확정하면 문서가 승격되므로, 그 연결은 **v2** 규칙 — `0` + 진단(M2-3) — 으로 실행되며, v1의 대체값 `1`로 실행되는 일은 **절대** 없습니다. 반대로, v1 문서의 디스크에 이미 있던 `@…` 문자열은 사용자가 실제로 편집해 다시 확정할 때**만** 승격됩니다.
- **v2는 한 방향 잠금입니다.** v2 문서에서 참조를 모두 없애도 v1로 돌아가지 **않습니다**. M2-INV-2에 따라 살아 있는 참조가 없는 v2 문서는 v1과 똑같이 실행되고 다이제스트되므로 잠금의 비용은 없으며, 자동 강등은 두 번째의 조용한 형식 변경이 될 것입니다.

---

## M2-2. `flow` 문법 — v1 대 v2

`parseFlow(raw, modelVersion)`에 `modelVersion` 인자(기본값 `1`)가 생깁니다.

### v1 (모델 층 없음: `!hasModelLayer(modelVersion)`) — 바뀌지 않음

`parseFlow`는 `loop-model/1`과 **바이트 단위로 같습니다**: `flow ∈ { const, all, percent, range, dice }`이고, 그 밖의 **어떤** 문자열이든 — `@`로 시작하는 것 포함 — "파싱할 수 없으면 `const 1`" 대체이며, **진단은 없습니다**. `loop-model/1` 실행은 건드리지 않습니다.

### v2와 그 이후의 모든 버전 (`hasModelLayer(modelVersion)`)

`resource` 연결의 `flow`는 v1 리터럴(바뀌지 않음) **또는** **파라미터 참조 하나**입니다.

```
flow      = literal | paramref
paramref  = "@" ( safe-id | "{" braced-id "}" )        ; loop-expr/1 §X3, decoded identically
```

- `safe-id` / `braced-id`는 `loop-expr/1` §X3의 형태 **그대로**입니다(같은 토크나이저, 같은 `@{…}` 이스케이프 규칙, 같은 "`@` + 숫자 / 공백 / EOF ⇒ 참조 아님"). 참조는 **노드 `id`로** 해석하며, 절대 `label`로 해석하지 않습니다.
- `flow`는 맨 참조 **하나**이거나 리터럴입니다 — **절대** 복합식이 아닙니다. `@p%`, `@p*2`, `@p-@q`, `-@p`, `@p 2`, `@ p`, `@{visitor`, 맨 `@`는 모두 **`@`로 시작하며** 리터럴이 아니라 **잘못된 참조**입니다(M2-3).
- `parseFlow(raw, 2)`가 돌려주는 것:
  - 올바른 `@safe-id` / `@{braced-id}`에는 `{ kind: "param", id }`;
  - 앞뒤 공백을 뗀 형태가 `@`로 시작하는 **그 밖의** 모든 문자열에는 `{ kind: "paramBad", raw }`;
  - `@`로 시작하지 **않는** 모든 문자열에는 그 v1 결과.
  `parseFlow`는 순수 함수로 남습니다(노드 목록 없음). 해석은 M2-4입니다.

---

## M2-3. 해석 — 해석되지 않은 `@…`는 모두 `0`을 보탬

**v2 문서에서만.** `step()` 맨 앞에서, `flow` 문자열을 파싱한 뒤 **0번 페이즈 전에**, 각 `param` / `paramBad` 항목을 그 단계의 `nodes` 스냅샷에 대해 해석합니다.

| 경우 | 쓰이는 값 | 연결마다 단계마다 진단 하나 |
|---|---|---|
| `{param, id}` → 살아 있는 `parameter`, `value`가 **유한하고 ≥ 0** (`0` 포함, 소수 포함) | 그 `value` | — |
| `{param, id}` → 살아 있는 `parameter`, `value`가 **유한한 음수** | 없음: 같은 리터럴처럼 **실행이 거부됨** (M2-3.1; 이슈 #895, `ENGINE_REVISION` 25) | 그 선과 파라미터를 이름 대는 실행 진단 하나. 아무것도 이동하지 않고 단계는 소모되지 않음 |
| `{param, id}` → 살아 있는 `parameter`, `value`가 **유한하지 않음** (`NaN` / `±Infinity`) | **`0`** | `Edge "<id>" flow "@<ref>": parameter value is not a finite number; contributes 0.` |
| `{param, id}` → **그런 노드 없음** | **`0`** | `Edge "<id>" flow "@<ref>" references an unknown parameter; contributes 0.` |
| `{param, id}` → 노드가 `parameter`가 **아님** | **`0`** | `Edge "<id>" flow "@<ref>" must reference a parameter node (got <kind>); contributes 0.` |
| `{paramBad, raw}` | **`0`** | `Edge "<id>" flow "<raw>" is not a valid parameter reference; contributes 0.` |

- **절대 `invalid`가 아니고, 절대 예외를 던지지 않습니다** — 모든 실패는 상수로 낮아지고 실행은 계속됩니다(절대 예외를 던지지 않는 `parseFlow`와, 파라미터의 "절대 `invalid` 아님" 규칙과 일관됨).
- 진단은 **연결마다 단계마다 중복을 없앱니다**(`step()`의 `badRandom`처럼).
- 해석된 항목은 그 뒤로 평범한 `{ kind: "const", value }`입니다 — 모든 소비자(`evalDet`, `rateOf`, `sumInRate`, 소스(Source) 양 경로, 용량 제한)에서 같습니다. `flow`는 절대 복합식이 아니므로(M2-2) `all` / `percent` / `range` / `dice`와 결합하지 **않습니다**.

### M2-3.1 해석된 유한한 값은 같은 리터럴의 규칙을 따름

참조에서 온 **유한한** 값은 같은 수치 리터럴과 **똑같은** 규칙으로 정규화되고 실행됩니다 — 파라미터 경로는 자체의 제한, 하한, 특수 경우를 **하나도** 더하지 않습니다.

- 해석된 `value >= 0`은 리터럴처럼 `{ const, value }`가 됩니다.
- 해석된 `value < 0`은 **실행을 거부합니다**. 리터럴 `"-2"`가 그러기 때문입니다. 이슈 #856(`ENGINE_REVISION` 24)부터 파서가 읽을 수 없는 비어 있지 않은 흐름은 실행을 거부하며([`SEMANTICS.md`](SEMANTICS.md) §8), 이슈 #895(`ENGINE_REVISION` 25)부터 음수 값을 가리키는 참조도 같은 발견 사항(`flowFindings`, `src/model/flowValue.ts`)으로 같은 방식으로 거부됩니다. `step()`은 아무것도 옮기지 않고, 단계는 소모되지 않으며, 실행 진단 하나가 그 선과 파라미터를 이름 대고, 실행 막대는 Play, Step, Monte Carlo가 시작하기 전에 거부합니다. 리비전 23 이하에서는 둘 다 `{ const, 1 }`로 실행되었고, 리비전 24에서는 리터럴은 거부되었지만 참조는 여전히 `1`로 실행되었습니다.
- 거부는 **흐름**에 대해서만입니다. 파라미터는 음수 값을 가질 수 있습니다. 임계값(`>= @p`)과 상태 선은 그 값을 있는 그대로 읽습니다.
- 결과(M2-INV-3): `p.value = v`인 `@p`는 모든 유한한 `v`에 대해, `flow: "<v>"`를 리터럴로 쓴 같은 그래프와 **똑같이** 동작합니다. `v >= 0`이면 같은 실행, `v < 0`이면 같은 거부입니다.

---

## M2-4. 시점 — 단계마다 한 번, 모든 페이즈 전에 읽음

`step()`에 **`modelVersion`** 인자(기본값 `1`)가 생깁니다. 이 인자는 `parseFlow`까지 전달됩니다. `hasModelLayer(modelVersion)`(v2와 그 이후)이면 해석 패스(M2-3)가 기존 `flow` 파싱 지점에서, **0번 페이즈 전에**, **한 번** 실행됩니다. 따라서:

- 0번 페이즈(상태), 페이즈 1(보내기), 페이즈 2(당기기)는 모두 한 단계 안에서 주어진 연결에 대해 **같은** 해석된 수를 봅니다 — `R(t)`가 레지스터에 주는 것과 같은 보장입니다(`SEMANTICS-M.md` §M3.2).
- 파라미터 `value`는 실행 상수이므로, 해석된 수는 실행의 **모든** 단계에서 같습니다 — 단계별 흔들림도, 노드/연결 순회 순서에 대한 의존도 없습니다(참조는 `nodes[i].data.value`만 읽고, 절대 `S`, `working`, 다른 연결을 읽지 않음). **I7(순회 순서 불변성)은 유지됩니다.**
- **`R(t)`와 레지스터 평가는 바뀌지 않습니다.** 어떤 엔진 페이즈도 레지스터를 읽지 않습니다. `flow`는 실행 상수 리터럴인 **파라미터**를 읽으므로, `SEMANTICS-M.md` §M3.2의 "어떤 엔진 페이즈도 레지스터를 읽지 않는다"는 여전히 성립합니다.
- **새 순환 부류는 없습니다.** `parameter`의 `value`는 아무것도 가리키지 않는 리터럴이고, `flow` 참조는 그 값을 읽고 멈춥니다. `flow → parameter` 그래프는 깊이 1이며 언제나 순환이 없습니다. 라우터 DAG 순환 처리에 더해지는 것은 없습니다.

---

## M2-5. 영속성과 호환

- `flow`는 이미 `resource` 연결에 직렬화되는 문자열입니다. `@…` 값은 다른 문자열일 뿐입니다 — 스키마 형태의 변경도, 새 필드도 없습니다.
- 모델 버전은 `GraphDoc.schema`(M2-1)에 실리므로 **Graph JSON**, **공유(`#g1=`)**, **작업 공간**, **자동 저장**(각각 GraphDoc을 담음)을 거쳐 그대로 보존됩니다. 공유 조각은 `#g1=`(`loop-share/1`)로 남고, 안쪽의 `schema`가 모델 판별자입니다. 작업 공간은 `loop-workspace/1`로 남습니다.
- 리더는 들어오는 `schema`에서 얻은 모델 버전을 돌려줍니다. 앱의 Graph Store가 그것을 들고 직렬화 / `step()`에 넘기며, 불러올 때마다 다시 얻습니다 — 모든 왕복 전후에 같습니다(M2-INV-5).
- **`loop-revision`: 형식 변경 없음.** `flow`는 이미 `engineAffecting` 연결 필드입니다. `@…` 문자열은 그 리터럴 텍스트로 다이제스트됩니다(`2D6` / `25%`처럼). `loop-expr/1`의 AST 정규형은 `flow`에 적용하지 **않습니다**. `schema`는 투영되지 않습니다(M2-INV-4). 참조되는 파라미터의 이름 바꾸기 / 삭제는 `flow`를 자동으로 다시 쓰지 **않습니다** — 그 덩어리는 독립적이며, 끊어진 결과는 병합 오류가 아니라 실행 중 진단입니다.

---

## M2-8. 리비전과 작업 공간 다이제스트 — 모델 의미 판별자

`loop-revision` 정규 투영과 `loop-workspace` 의미 다이제스트는 **"엔진에 영향을 주는 입력이 같으면 ⇒ 다이제스트도 같다"**는 약속입니다. v1 문서와, `flow: "@p"`를 가진 바이트 단위로 같은 v2 문서는 **다른** 실행을 계산하므로(v1 대체값 `1` 대 해석된 파라미터), **반드시** 다르게 해시되어야 합니다. `schema`가 직렬화 봉투라는 점은 상관없습니다. 실행 결과를 바꾸는 판별자는 **엔진 투영 안에** 있어야 합니다.

### M2-8.1 규칙

두 정규 투영 모두, 문서가 모델 의미 버전 2를 선언할 **때에만** 내보내는 **맨 끝 키 하나**를 얻습니다.

```jsonc
// loop-revision canonical content (SEMANTICS-R.md §R4.2 CanonicalContent):
{ "nodes": [...], "edges": [...], "recommendedRunConfig": {...},
  "modelSemantics": "loop-model/2" }   // ← v2 only, LAST key

// loop-workspace semantic-digest projection (SEMANTICS-W.md §W3.1):
{ "edges": [...], "modelSemantics": "loop-model/2", "nodes": [...] }  // ← v2 only
```

- **v1 문서: 아무것도 바뀌지 않습니다.** 키가 더해지지 않으므로 `canonicalJson` / `canonicalGraphString` 바이트 — 그리고 모든 `fullContentDigest` / `semanticDigest` / `digestOfCanonical` — 는 `loop-revision/3` / `loop-workspace/1`과 **같습니다**(M2-INV-9). 이미 떠도는 `@foo` 흐름을 저장한 v1 문서에도 성립합니다(그것은 v1 내용임, §M2-1.1).
- **v2 문서:** 맨 끝의 `modelSemantics: "loop-model/2"`가 해시되는 바이트에 접혀 들어갑니다. 이를 담은 저장된 기준 스냅샷 / 제안 쪽은 그대로 보존되므로, 저장된 다이제스트는 여전히 검증됩니다.
- 모델 의미 버전은 (`schema`에서) **선언되는** 것이며, 절대 `{nodes, edges}`에서 추론하지 않습니다 — 위의 바이트 단위로 같은 두 그래프는 파일이 선언하는 것으로만 구별할 수 있습니다.
- **정오표 (이슈 #409, 2026-10-30) — `loop-workspace` 의미 다이제스트는 v2에서 `parameter` 노드의 `value`도 투영합니다**(`SEMANTICS-W.md` §W3.1 / §W11). 판별자만으로는 v1의 `@p` 대체와 v2의 해석된 파라미터를 구별할 수 있었지만, 엔진이 해석하는 값이 다른 두 v2 문서는 구별할 수 없었습니다. v1 바이트는 바뀌지 않습니다(M2-INV-9). `loop-revision` 투영은 이미 `value`를 담고 있었으며(`SEMANTICS-R2.md` §R2-1) 바뀌지 않습니다.

### M2-8.2 동결 수단 — `loop-revision/4`

이 투영 변경은 **`loop-revision/4`로 비준됩니다**(`loop-revision/3` / `SEMANTICS-R3.md`의 후속). 그에 해당하는 `loop-workspace` 투영 변경은 여기의 덧붙이는 개정입니다 — `SEMANTICS-R2.md`가 비준하기 전에 `loop-model/1`이 `SEMANTICS-M.md` §M8.1에서 `loop-revision/2` 투영의 차이를 고정한 것과 똑같습니다. `readRevisionSide`는 선언된 버전이 2인 쪽을 **`loop-revision/4`**로 분류하고, 판별자가 있는 투영에 대해 검증합니다. **v1 ↔ v2 버전 간 제안 / 3방향 병합**은 `loop-model/2`가 정의하지 **않습니다**. 다른 `modelSemantics`가 저장된 다이제스트를 어긋나게 하여 조용한 적용을 막습니다.

### M2-8.3 `simulationRev`와 Monte Carlo 낡음

명시적 v1 → v2 승격(§M2-1.1)은 `setEdgeData`를 통한 `flow` 문자열 편집이며, 이는 절대 외형 전용이 아니므로 **`simulationRev`를 올립니다**. Monte Carlo 저장소는 `simulationRev`가 바뀌면 결과를 **낡음**으로 표시하므로, v1 의미론으로 계산한 결과는 문서가 승격되는 순간 표시됩니다. 저장된 `resultGraphDigest`(§W3.2)는 모델 버전을 접어 넣으므로, v1 결과는 승격이나 버전 간 가져오기 뒤에 다이제스트 대조에서도 실패합니다.

---

## M2-6. 범위 — `loop-model/2`가 더하지 **않는** 것

- `resource` 연결의 `flow` 밖의 다른 필드에서의 `@` 참조(`initial`, `capacity`, `activation`, 상태 연결의 `expr` / `delay`, 게이트의 `distribution`).
- 복합 / 산술 `flow` 식(`@p * 2`, `@p + @q`, `@p%`).
- 어디에서든 `min` / `max` / 제한 / 비교 / 조건.
- `parameter` / `register` 노드 형태, 레지스터 평가, `resourceType`, 또는 `loop-revision` / `loop-workspace` / `loop-share` 형식의 어떤 변경.

---

## M2-7. 불변 조건 (M2-INV)

| id | 내용 |
|---|---|
| **M2-INV-1** | **v1 동일성.** `schema`가 `"loop-studio/graph"`인 모든 문서에서: 모든 `raw`에 대해 `parseFlow(raw, 1)`은 `loop-model/1`과 같습니다(앞머리가 `@`인 문자열 ⇒ 파서의 `const 1`. 이슈 #856부터 실행은 그런 선을, 다른 문서에서와 마찬가지로 v1 문서에서도 거부합니다. 파서가 읽을 수 없는 텍스트이기 때문입니다). 해석 패스는 실행되지 않습니다. 결정론적 실행, 직렬화된 바이트, `loop-revision` 다이제스트는 `loop-model/1`과 **같습니다**. |
| **M2-INV-2** | **보수적 확장 — 실행에 한해서만.** `param` / `paramBad` 흐름이 **없는** v2 문서는 v1로 읽은 같은 그래프와 똑같이 **실행됩니다**. 그 **다이제스트**는 §M2-8 판별자를 담으므로(v2로 *선언됨*) v1 형태와 다이제스트가 같지 **않습니다** — 다이제스트는 이번 실행의 수만이 아니라 선언된 실행 의미론을 식별합니다. |
| **M2-INV-3** | **같은 리터럴.** 유한한 `p.value = v`에 대해, 연결 `flow: "@p"`는 리터럴 `flow: "<v>"`와 똑같이 동작합니다(M2-3.1): `v >= 0`이면 같은 실행, `v < 0`이면 같은 실행 거부(이슈 #856과 #895. 리비전 23까지는 둘 다 `⇒ 1`이었음). |
| **M2-INV-4** | **`schema`는 내용이 아님.** `schema` *문자열*은 정규 투영의 일부가 아닙니다. 그것이 담는 모델 의미 버전은 §M2-8 `modelSemantics` 판별자(v2만)로서 투영의 일부**입니다**. |
| **M2-INV-9** | **v1 다이제스트 바이트 동일성.** 모든 v1 문서(떠도는 `@foo` 흐름을 포함해 어떤 내용이든)에 대해 `canonicalJson(canonicalContent(doc))`와 `canonicalGraphString(graph)` — 따라서 거기서 얻는 모든 다이제스트 — 는 `loop-revision/3` / `loop-workspace/1`과 **바이트 단위로 같습니다**. |
| **M2-INV-10** | **같은 내용에서 v1 ≠ v2.** `{nodes, edges}`가 같고 `flow: "@p"`를 가진 두 문서, 하나는 v1이고 하나는 v2인 문서는 `fullContentDigest`가 **다르고** `semanticDigest`도 **다릅니다**. |
| **M2-INV-11** | **왕복 다이제스트 안정성.** v2 문서의 다이제스트는 내보내기→가져오기, 공유 인코딩→디코딩, 작업 공간 내보내기→가져오기, 자동 저장→다시 불러오기를 거쳐도 바뀌지 않습니다 — 선언된 모델 버전은 `schema`에 실리고 불러올 때마다 다시 얻어집니다. |
| **M2-INV-12** | **승격은 낡은 상태를 무효로 함.** 명시적 v1→v2 승격은 `simulationRev`를 올립니다. 완료된 Monte Carlo 결과는 낡음으로 표시되고, 그 저장된 `resultGraphDigest`는 더 이상 맞지 않습니다. |
| **M2-INV-5** | **왕복 버전 안정성.** 내보내기→가져오기, 공유 인코딩→디코딩, 작업 공간 내보내기→가져오기, 자동 저장→다시 불러오기는 모두 모델 버전을 보존합니다. 다시 불러온 문서의 `schema`와 저장소의 모델 버전은 바뀌지 않습니다. |
| **M2-INV-6** | **닫힌 쪽으로 실패.** `"loop-studio/graph/2"`를 알아보지 못하는 리더는 문서를 거부합니다. v2 문서를 v1 의미론으로 실행하는 일은 절대 없습니다. |
| **M2-INV-7** | **결정론.** `param` 연결(해석됨, `0`으로 낮아짐, 또는 음수에서 `1`)이 있어도 같은 시드는 같은 궤적을 재현하고, Monte Carlo 실행은 바이트 단위로 같은 `series` / `endedRuns` / `final`을 재현합니다. |
| **M2-INV-8** | **I7 유지.** 해석 패스는 `nodes[i].data.value`만 읽습니다. 실행 결과는 기존 `loop-model/1` / `SEMANTICS.md` 우선순위 규칙을 통해서만 노드/연결 순서에 의존합니다. |

> **정오표 (2026-12-16), 엔진 리비전 25(#895) 이후.** M2-INV-7의 "음수에서 `1`"은 더 이상 일어나지 않습니다. §M2-3, §M2-3.1, M2-INV-3의 말대로 음수 값을 가리키는 참조는 실행을 거부합니다. `src/engine/param-flow.test.ts`가 거부(아무것도 이동하지 않고 진단 하나)를 검사합니다. M2-INV-7이 말하는 결정론은 그대로입니다.
