> **번역 안내.** 이 문서는 [`SEMANTICS-R8.md`](SEMANTICS-R8.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-R8.md`
> - 번역 기준 커밋: `39364e130a929f3f55b384e1f223cd6f320b5ecc` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
>
> **읽기 전에.** 이 문서는 `loop-revision/8`입니다(`/7`은 없으며, 그 이유는 머리말에 있습니다). 스프레드시트 가져오기의 출처 기록 — 그래프 수준의 `dataImports` 배열과 파라미터 노드의 출처 필드 넷 — 을 리비전 투영, diff, Apply에 넣고, 새 필드 태그 `provenance`(출처 기록)를 만듭니다. 이 문서에서 Phase 1A / 1B / 2는 `docs/data-import.md`의 구현 단계를 뜻합니다. 실행 구간(phase)과는 관계가 없습니다. 원문의 결정 번호는 R8-D1…D6 다음에 R8-D20…D24, 그다음 R8-D7…D9 순서로 표에 적혀 있으며, 번역도 그 순서를 따릅니다. 이후 리비전이 파라미터 필드(`accent`)와 판정식(R9 이후)을 더 더했으므로, §R8-2.2의 목록과 §R8-5의 우선순위는 이 문서 시점의 것입니다.

# 프로젝트 리비전 / 제안 — 데이터 가져오기 출처 기록 확장

```
Spec ID: loop-revision/8
Status:  Frozen
```

**동결 (2026-09-13).** `docs/data-import.md`(스프레드시트 스냅숏 가져오기 계약, 검토 6회 뒤 승인)의 Phase 1A를 위한 저장 기반의 고정된 목표입니다. 이후의 동작 변경은 새 문서의 새 명세 id가 되며, `loop-revision/1 → /2 → /3 → /4 → /5 → /6`과 똑같습니다. (`loop-revision/7`은 없습니다 — `@parameter` 액티베이터 SideVersion이 `docs/parameter-activator.md`에서 제안됐지만, `projectEdge()`의 액티베이터 `expr` 필드를 코드와 직접 대조해 보니 필요 없다고 밝혀졌습니다: 그것은 이미 `modelLayer` 관문을 나르지 않으므로, 그곳에 새 SideVersion이 필요한 적이 없었습니다. `8`이 맞는 다음 번호이며, 빈 번호가 아닙니다.)

`SEMANTICS-R5.md`(`loop-revision/5`, `frames`, 동결)와 `SEMANTICS-R6.md`(`loop-revision/6`, CSU `timing`/`when`, 동결)를 **동시에** 넓힙니다. 데이터 가져오기 출처 기록은 **두 모양을 한꺼번에** 가지기 때문입니다: (`frames`처럼) 새 최상위 그래프 수준 배열**이면서**, (CSU의 `timing`/`when`처럼) 유효성이 아니라 있다는 사실만으로 버전 판정식에 보여야 하는 새 노드별 끝 필드입니다. `loop-revision/4`(`loop-model/2`)와 `loop-revision/5`/`/6`은 이와 직교하며 건드리지 않습니다.

**`loop-revision/1` … `/6`의 동작은 바뀌지 않습니다.** `dataImports` 배열이 없고 출처 키 넷 가운데 어느 것도 나르는 `parameter` 노드가 없는 그래프는 정규 투영, 다이제스트, diff, Apply가 이 문서 전과 **바이트까지 같습니다**(R8-INV-2). 전송 수단은 파일, 그리고 파일뿐입니다.

**`loop-workspace/1`은 올리지 않습니다** — `frames`(§R5-8)처럼, `timing`/`when`(§R6-7)과는 달리: 출처 기록은 `SimState`가 계산하는 어떤 것에도 영향을 주지 않으므로, 몬테카를로 오래된 결과 검사를 받치는 의미 다이제스트는 건드려지지 않습니다(§R8-7).

---

## R8-0. 범위

**`loop-revision/2` / `/3` / `/4` / `/5` / `/6`에 더하는 것:**

- **이중 전송 수준 버전 판정식**(§R8-1): 어떤 `parameter` 노드든 `readParameterData` 전의 날 데이터가 출처 키 넷 가운데 어느 것이든(어떤 값이든 — 알아보든 아니든, `readParameterData`가 투영에서 버리게 될 틀린 타입이라도) 나르거나, **또는** 그래프의 날 `dataImports` 값이 적어도 표 레코드가 되려고 시도하는 항목을 1개 이상(`readDataImports`가 그것을 유지하든 말든) 나를 때, 그리고 그때만 그래프의 내용은 `loop-revision/8`입니다 — 어느 조건이든 그것만으로 충분하며, 서로와도 이전의 모든 판정식과도 따로 검사합니다. 분류는 날 내용을 읽습니다. 정규 투영(§R8-2)은 따로 나중에 실행되는 단계로, 방어적으로 읽고 정규화한 내용에서 실행되며 유효하지 않은 값을 버리기도 합니다 — 이 둘을 섞으면 안 되는 이유는 §R8-1의 정정 메모를 보십시오;
- **새 최상위 `CanonicalContent` 키**, `dataImports`(§R8-2.1), `frames` 자신의 §R5-2.1 모양을 그대로 본뜸(끝 배열, 파일 순서, 비어 있지 않을 때만 있음);
- **`MODEL_NODE_FIELDS.parameter`의 새 끝 필드 넷**(§R8-2.2) — `sourceTableId`, `sourceKey`, `sourceColumnId`, `labelAutoComposed` — `readParameterData` 자신의 필드별 검증(기본 타입 / 길이 검사 — §DI-D8)을 통과하면 각각 **나머지 셋과 상관없이 그대로** 출력 — 필드 사이의 일관성에 대해서는 CSU의 §R6-2.1 "다시 검증하지 않고 그대로" 규칙을 본뜨지만(`min`/`max`의 일관된-쌍-아니면-버림 규칙과 달리 넷-모두-아니면-없음 요구가 없음), 필드별 타입/길이 검사에 대해서는 본뜨지 않음. CSU의 자유 형식 `timing`/`when` 문자열에는 그것이 필요 없지만, 이 구조화된 id들에는 필요합니다;
- **새 필드 태그, `provenance`**(§R8-3) — `cosmetic`(`frames`, `route`/`waypoints`)도, `engine`(`timing`/`when`, `value`, `expr`, `flow`)도, `advisory`(`min`/`max`/`step`/`unit`/`resourceType`)도 아님: 엔진이 계산하는 것은 아무것도 바꾸지 않지만 앞으로의 새로 고침(Phase 2)의 *뜻*을 바꾸는 실제 문서 내용 — 순수하게 겉모습인 덧씌움과는 실질적으로 다른 주장이므로, `cosmetic`에 접어 넣지 않고 자신의 범주를 받습니다;
- **보수적 확장 보장**과 그 **골든 벡터**(§R8-4): ≤ v6 내용 그래프의 v8 다이제스트는 그 ≤ v6 다이제스트와 같습니다;
- **검증 순서** — v1 … v6 쪽을 자신의 투영으로 검증하고, 그다음 공통 v8 모델로 끌어올림(§R8-5);
- **그래프 수준의 `dataImports` 변경 항목**(§R8-6) — 전체 diff와 3방향 계획 안에서 `provenance` 태그의 원자적 단위 하나, `frames`의 §R5-6 모양을 그대로 본뜸(`dataImports`는 연결별이 아니라 그래프 수준이므로 CSU의 보통 필드별 규칙이 아님);
- `parameter` 노드의 필드별 `sourceTableId`/`sourceKey`/`sourceColumnId`/`labelAutoComposed` 변경은 **보통의** `change` 변경 항목 규칙을 따름(*이것들*에는 `frames` 같은 예외가 없음 — 그래프 수준 배열이 아니라 노드별 필드) — 갈라진 값은 `conflict`이고 `nConf`에 들어감, `engine` 필드와 같은 방식이며 태그만 `provenance`;
- 명시적인 **`loop-workspace/1`은 올리지 않는다** 메모(§R8-7);
- 명시적인 **투영하지 않는 것** 목록(§R8-8).

**바뀌지 않는 것:** `SEMANTICS-R.md §R4.1` 정규화, §R4.3 `canonicalJson`, §R4.4 `fullContentDigest`, §R7 Apply 방식, §R7A 분류, (`SEMANTICS-R.md`의) §R8 작성자 신뢰, §R10 가져오기, `SEMANTICS-R5.md`의 `frames` 블록 전체, `SEMANTICS-R6.md`의 `timing`/`when` 블록 전체, 그리고 여기서 다시 적지 않은 이전 `loop-revision/*`의 모든 규칙과 불변 조건.

**범위 밖(Phase 1B / Phase 2 / 있을 수 있는 이후 단계 — `docs/data-import.md` §DI16에 따라 이 문서가 아님):** 실제 CSV/TSV 가져오기 UI, 검증, 파라미터 생성 논리; 새로 고침 작업 흐름, 행의 생애(추가됨 / 없어짐 / 키 바뀜 / 값 바뀜 / 로컬에서 지움), 숫자 값의 기준/로컬/들어오는 3방향, 라벨 다시 짓기, 두 CSV 내보내기; 있을 수 있는 이후의 읽기 전용 스프레드시트 커넥터. 이 문서는 **저장 모양**만의 전송 / 리비전 투영 계약입니다 — `SEMANTICS-S3.md`가 CSU만의 실행 계약이고 `SEMANTICS-R6.md`가 그것만의 리비전 계약인 것과 똑같습니다.

---

## R8-1. 버전 추론 — 이중 전송 수준 판정식

**쪽의 날, 정규화 전 내용에서 실행합니다 — 저장된 헤더가 결코 아니며, 이전의 모든 `loop-revision/N` 판정식과 달리 이미 정규화된 GraphDoc도 의도적으로 아닙니다.** 이것은 `isModelLayerContent` / `isCsuContent`(둘 다 정규화된 데이터에서 실행)에서 진짜로 벗어난 것이며, 이 문서 자신의 첫 구현은 같은 패턴을 따라서 틀렸습니다. 달라야 하는 이유: `readParameterData` / `readDataImports`는 기본값을 채우기만 하는 것이 아니라, 정규화가 끝나기 전에 틀린 타입의 출처 키 / 읽을 수 없는 표 레코드를 **버리기도** 합니다 — 그래서 그래프가 `normalizeGraph()`를 거쳤을 때쯤이면, 이 판정식이 잡으려고 있는 바로 그 신호가 이미 사라졌을 수 있습니다. 그래서 분류는 날 값을 바로 읽습니다(`readRevisionSide`와 `deserialize`에서 받는 호출자가 각각 이것을 정확히 어떻게 하는지는 R8-D20 참고). 정규 투영(§R8-2)은 방어적으로 읽고 정규화한 내용에서 실행되며, 유효하지 않은 값이 그곳에서 바르게 영영 버려집니다 — 두 단계는 같은 밑바탕 값의 **서로 다른** 두 읽기를 의도적으로 봅니다. **그래프마다**, 그리고 제안의 **쪽마다** 평가합니다. 서로 독립인 두 조건이며, **어느 것이든 충분**합니다:

> **(a)** 어떤 `parameter` 종류의 노드든 `data`가 `sourceTableId`, `sourceKey`, `sourceColumnId`, `labelAutoComposed` 가운데 어느 것이든(어떤 값이든 — 알아보든 아니든, 일관된 세 쌍이든 아니든) 나를 때 — 쪽의 **날, `readParameterData` 전** 노드 데이터에서 검사 — , 또는 **(b)** 그래프의 날 `dataImports` 값이 적어도 표 레코드가 *되려고 시도하는*(null이 아니고 배열이 아닌 객체) 항목을 1개 이상, `readDataImports`가 그것을 유지하든 말든 담을 때, 그리고 그때만 그래프의 내용은 **`loop-revision/8`**입니다. 그 밖에는 `loop-revision/2` … `/6`이 말하는 것입니다.

조건 (a)는 밑바탕의 필드 읽기 동작에 대해 `SEMANTICS-R6.md §R6-1`의 CSU 판정식을 본뜹니다: `readParameterData`는 네 필드를 각자의 타입 검사를 통과할 때마다 **각각 따로 그대로** 유지합니다(§R8-2.2) — 일관되지 않지만 타입은 유효한 부분 세 쌍(예: `sourceKey`는 있고 `sourceTableId` / `sourceColumnId`는 없음)은 "출처 기록 없음과 같은 것"이 아니라, 알아보지 못하는 `timing`이 그래야 하듯 다이제스트를 움직여야 하는 실제의 구별되는 문서 상태입니다(`SEMANTICS-R6.md` §R6-2.2의 논리를 다른 필드 모양에 대해 다시 적음).

**이미 정규화된 그래프를 검사하는 것으로는 충분하지 않으며, 이 문서의 첫 구현은 그것을 틀렸습니다.** `readParameterData`는 일관되지 않지만 타입이 유효한 필드는 유지하지만, **틀린 타입**의 필드는 여전히 **버립니다**(`sourceTableId: 42`는 문자열이 아니므로 정규화된 노드의 `data`에 아예 닿지 않음) — 그래프가 `normalizeGraph`를 거쳤을 때쯤이면 그 신호는 사라집니다. 그래서 정규화된 데이터만 보는 판정식은 손상됐지만 실재하는 출처 기록을 가진 문서를 평범한(≤ v7) 파일로 잘못 분류하며, 이 절 자신의 "그 값이 아무리 유효하지 않더라도" 조항과 정면으로 어긋납니다. 고친 방법: 조건 (a)는 쪽의 날 노드 데이터에서 검사합니다 — `readRevisionSide`는 (내부 `normalizeGraph` 호출 전의) 정규화되지 않은 자신의 `graph.nodes` 인자를 쓰고, `deserialize`에서 받는 호출자(`revisionIO.ts`)는 `deserialize`가 파일의 진짜 날, 정규화 전 JSON에서 계산한 `hasRawDataImportSignal` 불리언을 추가로 넘겨받습니다 — 어떤 호출자가 보기도 전에 `deserialize` 자신의 내부 정규화 단계가 그 반환값 `nodes`에서 이미 신호를 지웠기 때문에 필요합니다(R8-D20).

조건 (b)는 정신에서는 `SEMANTICS-R5.md §R5-1`의 `frames` 판정식을 본뜹니다 — `dataImports` 항목은 그것을 가리키는 파라미터 노드가 **하나도** 없이 있을 수 있으므로(순수한 조회 표 가져오기 — `docs/data-import.md`의 풀이 예제의 `Items`/`Banners`는 `number` 역할 열이 없어 파라미터를 결코 만들지 않음), 배열이 있다는 것 자체가 독립된 계기여야 합니다 — 그러나 방식에서는 **아닙니다**: `frames`의 판정식은 방어적으로 읽은 결과를 검사하지만(항목 1개 이상이 `readSavedFrames`를 *살아남아야* 함), `dataImports`의 조건 (b)는 조건 (a)와 같은 이유로 날 존재를 검사합니다(항목 1개 이상이 표 레코드가 되려고 *시도하기만* 하면 됨) — 모든 항목이 `readDataImports`가 전부 버릴 만큼 형식이 틀린 `dataImports` 배열도 여전히 v8로 분류되어야 하며, 결코 조용히 평범한 문서로 돌아가면 안 됩니다(R8-D20/R8-D21).

- **8-1.1절 (방어적 읽기).** `readDataImports`(§R8-1.1, `src/model/serialize.ts`)는 형식이 틀린 표 / 열 / 행 / FK 맵 **항목**을 버리며, 그래프는 결코 버리지 않습니다. `readSavedFrames`의 §R5-1.1 태도와 달리, 없거나, 중복되거나, 길이를 넘는 id/key — `readParameterData`가 파라미터의 생성 세 쌍에 적용하는 것과 **같은** `SOURCE_ID_MAX_BYTES` / `SOURCE_KEY_MAX_BYTES` 상한, §DI-D8 — 는 새로 발급한 대체값을 결코 받지 않고 결코 잘리지도 않습니다: 그것이 가리키는 것의 단위로, 먼저 나온 것이 이기는 방식으로, 결정론적으로 버려집니다(R8-D21/R8-D24): 나쁜 `sourceTableId`는 **표** 전체를 버리고; 나쁜 `sourceColumnId`는 그 **열**만 버리며(표와 다른 열은 살아남음); 나쁜 행 `sourceKey`는 그 **행**만 버리고(표와 다른 행은 살아남음); 나쁜 FK 참조 `sourceKey`는 행의 `foreignKey` 객체 안의 그 **맵 항목 하나**만 버립니다(행 자체와 그 `number` / `label` 값은 그대로 살아남음). 이 방어적으로 읽은 결과가 정규 투영(§R8-2.1)으로 들어갑니다. 위의 조건 (b)가 평가되는 대상은 의도적으로 이것이 **아닙니다** — 위의 정정을 보십시오.
- 판정식은 **단조**입니다: v8 그래프는 이전의 뜻으로도 ≤ v6입니다. 모두 하나의 비교 모델로 끌어올려집니다(§R8-5).
- `frames` / `loop-model/2` / 경로 / CSU와 **따로** 검사합니다 — 그래프는 다른 어느 것도 없는 순수한 데이터 가져오기 내용일 수 있습니다(출처 세 쌍만 나르는 맨 파라미터, 또는 파라미터가 하나도 없는 맨 `dataImports` 배열). 우선순위가 바꾸는 것은 표시 이름뿐입니다. 모든 ≥ v2 쪽은 하나의 `{ modelLayer: true }` 투영을 공유하므로(§R8-2), 쪽이 v2 … v8 가운데 무엇으로 표시되든 만들어지는 바이트는 결코 바뀌지 않습니다.

---

## R8-2. 넓힌 정규 투영

### R8-2.1 새 최상위 키: `dataImports`

CSU(§R6-2, 새 최상위 키 없음)와 달리 `dataImports`는 정말로 새것입니다 — `frames`의 §R5-2.1 모양을 본뜹니다:

```
CanonicalContent.dataImports?: ImportSourceTable[]
```

끝에, **`frames` 뒤, `modelSemantics` 앞** — `loop-revision/5` 이후 모든 새 최상위 키가 따르는 정해진 덧붙임 순서입니다. §R8-1.1 방어적 읽기를 살아남은 항목이 1개 이상이고 그리고 투영이 모델 레이어(`{ modelLayer: true }`)로 실행될 때, 그리고 그때**만** 있습니다. 없으면 ⇒ ≤ v7 정규 바이트는 바뀌지 않습니다(R8-INV-2). 배열은 **파일 순서**입니다(`frames`처럼 다시 정렬하지 않음). 표별 키 순서: `sourceTableId`, `label`, `columns`(각각 `sourceColumnId`, `role`, `header`, 그다음 역할이 `foreignKey`일 때만 `refTableId`), `rows`(각각 `sourceKey`, `number`, `label`, `foreignKey` — 이 세 맵 각자의 키는 `sourceColumnId`로 정렬하며, 살아 있는 객체의 삽입 순서가 결코 아님, R8-D22).

### R8-2.2 새 `parameter` 끝 필드 넷

`frames`와 달리, 그러나 CSU(§R6-2)와 똑같이, 이 확장의 노드별 절반은 새 최상위 키를 더하지 않습니다 — 기존 `MODEL_NODE_FIELDS.parameter` 표에 덧붙입니다:

```
MODEL_NODE_FIELDS.parameter =
  ['kind', 'label', 'value', 'min', 'max', 'step', 'unit',
   'sourceTableId', 'sourceKey', 'sourceColumnId', 'labelAutoComposed']
```

**출력 규칙** — `parameter` 노드에 대해, `{ modelLayer: true }`에서만(문자 그대로의 v1 투영에서는 `kind`/`label`/`value` 너머의 다른 모든 파라미터 필드와 같이 결코 출력하지 않음):

| 저장된 필드 | 출력하는가? |
|---|---|
| 없음 | 아니요 |
| 있음, 유효한 타입 | 예 — 그대로 |
| 있음, 틀린 타입 | **투영이 보기도 전에 `readParameterData`가 버림** (§R8-2.3) |

이것은 CSU의 것보다 좁은 그대로 규칙입니다: 틀린 **타입**의 값을 거부하는 곳은 (투영이 아니라) `readParameterData`입니다 — `sourceTableId: 42`는 `PARAM_SOURCE_INVALID` 알림과 함께 버려지며, `projectNode`에 결코 닿지 않습니다. 거부되지 **않는** 것, 그리고 CSU의 선례가 보존하라고 바로 일러 주는 것은, 그 밖에는 타입이 유효한 필드들의 **일관되지 않은 조합**(`sourceKey`만, 표/열 id 없음)입니다 — 각 필드 자신의 유효성은 따로 검사하며, 필드 사이의 "넷 모두 아니면 없음" 규칙은 없습니다(§R8-2.3).

### R8-2.3 일관되지 않은 부분 세 쌍을 정규화로 지우지 않는 이유

`min`/`max` 자신의 규칙을 본뜬 솔깃한 단순화는 "네 필드가 함께, 일관되게 살아남거나, 아무것도 살아남지 않는다"일 것입니다. 이것이 이 문서 자신의 첫 초안 형태였고(`src/model/model/parameter.ts`, 정정 전), `SEMANTICS-R6.md §R6-2.2`가 `timing`/`when`에 대해 드는 것과 같은 부류의 이유로 **틀렸습니다**: `sourceKey`는 설정됐지만 `sourceTableId` / `sourceColumnId`가 없는, 손으로 고쳤거나 일부 손상된 파일은 실제의 **구별되는** 문서 상태이며 — "출처 기록이 전혀 없음"과 같지 않습니다 — 부분 세 쌍이 무엇을 *뜻하는지* 정하기에 맞는 레이어는 이 방어적 읽는 쪽이 아니라 Phase 2의 앞으로의 새로 고침 논리입니다. 읽는 쪽이 일관되지 않은 묶음 전체를 조용히 버리면, 그런 파일은 손으로 만든 평범한 파라미터와 **똑같이** 해시되어, `isDataImportContent`(§R8-1)가 유효성이 아니라 저장 모양으로 분류해야 하는 바로 그 손상됐지만-분명히-출처-기록으로-의도된 경우를 보지 못하게 됩니다. §R8-2.2의 필드별 그대로 규칙이 이것을 닫습니다.

### R8-2.4 그 밖의 것은 바뀌지 않습니다

`node(n)` / `edge(e)` 모양, `position`, id로 정렬된 `nodes` / `edges` 배열, `frames` / `modelSemantics` 끝 키, `canonicalJson`(고정 키 순서), 그리고 `fullContentDigest = SHA-256(UTF-8(canonicalJson(canonicalContent(doc))))`은 모두 `SEMANTICS-R.md §R4` / `SEMANTICS-R5.md §R5-2.2` / `SEMANTICS-R6.md §R6-2.3`대로입니다.

`canonicalContent`는 **하나**입니다. 어느 모양의 출처 기록 내용도 없는 그래프를 받으면 ≤ v6 바이트를 출력하고(R8-INV-2), v8 내용 그래프를 받으면 그 바이트에 새 조각 둘 가운데 실제로 살아남은 것(`dataImports` 배열, 영향받는 파라미터의 끝 필드, 또는 둘 다)을 더해 출력합니다.

---

## R8-3. 필드 태그 — 새 범주, `provenance`

`loop-revision/2 §R2-3`은 `engine` / `cosmetic` / `advisory`를 정의하고, `loop-revision/6 §R6-3`은 `timing`/`when`에 `engine`을 다시 씁니다. 어느 것도 데이터 가져오기 출처 기록에 맞지 않습니다:

| 필드 | 태그 | 투영과 diff에 있는가? | `engineAffecting`을 켜는가? | `advisoryAffecting`을 켜는가? |
|---|---|---|---|---|
| `data.sourceTableId` | **`provenance`** | 예 | 아니요 | 아니요 |
| `data.sourceKey` | **`provenance`** | 예 | 아니요 | 아니요 |
| `data.sourceColumnId` | **`provenance`** | 예 | 아니요 | 아니요 |
| `data.labelAutoComposed` | **`provenance`** | 예 | 아니요 | 아니요 |
| 그래프 수준의 `dataImports` 배열 | **`provenance`** | 예 (§R8-6) | 아니요 | 아니요 |

**왜 (`frames`처럼) `cosmetic`이 아닌가?** `frames` 편집은 순수하게 겉모습입니다 — 앞으로 문서가 어떻게 이해되는지에 관해 아무것도 바꾸지 않습니다. 데이터 가져오기 출처 기록은 다릅니다: 앞으로의 `refresh`(Phase 2)의 *뜻*을 바꿉니다 — 나중에 다시 나타나는 같은 `sourceKey`가 알아봐지는지 아닌지가 바로 이 내용에 달려 있습니다. 그것을 "순수한 겉모습"으로 분류하면 그것이 어떤 종류의 내용인지를 낮춰 말하게 되며, 이는 명시적인 검토 지시에 따른 것입니다(`docs/data-import.md`의 착수 검토: "provenance는 단순 cosmetic보다 별도의 dataImport 또는 provenance 필드 태그가 맞습니다").

**왜 (`timing`/`when`처럼) `engine`이 아닌가?** 어떤 단계가 계산하는 것도 정말로 바꾸지 않기 때문입니다 — 출처 기록이 어느 하나라도 켠다면 `fieldTag` 자신의 `engineAffecting` / `advisoryAffecting` 불리언은 둘 다 정직하지 않게 됩니다.

**왜 (`min`/`max`/`resourceType`처럼) `advisory`가 아닌가?** `advisory` 내용은 지금 **같은** 문서를 읽는 사람을 위한 조정 *힌트*입니다(범위 힌트, 단위). 출처 기록은 현재 문서에 아직 UI조차 없는(Phase 1A는 새로 고침 작업 흐름을 전혀 내놓지 않음) *앞으로의* 작업(새로 고침)을 위한 숨은 **장부** 기록입니다. 둘을 섞으면 `advisoryAffecting`이 관계없는 두 가지를 뜻하게 됩니다.

`provenance` 태그의 `change` 변경 항목 필드는 `computeThreeWay`의 **보통** 필드 규칙을 따릅니다(갈라진 값은 `conflict`이고, `nConf`에 들어감) — 특별한 예외 없음, `engine` 필드가 예외를 받지 않는 것과 똑같습니다(`SEMANTICS-R6.md §R6-3` 자신의 요점). 예외 모양의 방식(`nConf`를 특별히 판정, 원자적 단위 하나)은 **그래프 수준**의 `dataImports` 배열(§R8-6)에만 적용됩니다. *그것이* `frames`처럼 그래프 수준이기 때문이지, 태그 `provenance`가 그것을 뜻하기 때문이 아닙니다.

---

## R8-4. 보수적 확장과 골든 벡터

**R8-INV-2 — 보수적 확장.** **§R8-1을 통과하지 못하는**(출처 기록을 나르는 `parameter` 노드가 없고, 살아남은 `dataImports` 항목이 없는) 정규화된 그래프에 `canonicalContent`를 실행하면: 출력은 같은 그래프의 ≤ v6 투영과 **바이트까지 같으므로**, `fullContentDigest`는 어느 읽기로든 같습니다. 코드베이스에 데이터 가져오기 투영 지원을 더해도 기존 파일의 다이제스트는 움직이지 **않습니다**.

**골든 벡터.** `examples/revision-v8/` + `test/revision-v8-fixture.test.ts`, `examples/revision-v5/`의 그래프 수준 배열 틀과 `examples/revision-v6/`의 노드별 내용 틀을 합침(`dataImports`는 두 모양을 한꺼번에 가지므로):

- **DG0** — 평범한 `parameter` 노드, 출처 기록 없음, `dataImports` 없음. `digest_v8(DG0) === digest_v2(DG0)`; v8 아님.
- **DG1** — DG0의 파라미터가 **완전한** 유효한 생성 세 쌍 + `labelAutoComposed`를 얻음. v8로 추론됨; `readRevisionSide`는 던지지 않음(이 문서의 §R8-1 이중 판정식이 막으려고 있는 R2-INV-2 식의 회귀, `SEMANTICS-R6.md §R6-4`에서 CG1의 역할을 본뜸); 다이제스트는 DG0와 다름; 그 밖의 모든 노드/연결 바이트는 그대로.
- **DG2 — v6 → v8 → v6 다이제스트 복귀.** DG1에서 네 필드를 지운 것. `digest_v8(DG2) === digest_v8(DG0)`이 정확히 성립.
- **DG3 — 일관되지 않은 부분 세 쌍**(`sourceKey`만). 여전히 v8(§R8-2.3); 다이제스트는 DG0와도 DG1과도 다름 — 완전하지 않은 세 쌍은 "출처 기록 없음"도 아니고 "같은 출처 기록"도 아님.
- **DG4 — 출처 기록을 나르는 파라미터가 하나도 없는 `dataImports` 항목**(순수한 조회 표 가져오기). 배열만으로(§R8-1 조건 (b)) 여전히 v8 — 그렇지 않으면 v1로 잘못 추론되고(모델/경로/프레임/CSU 계기도 없음), CSU 자신의 CG1이 `timing`/`when`에서 찾은 것과 같은 부류의 단언 실패에 부딪힐 경우.
- **DG5 — 틀린 타입의 출처 값**(그 밖에는 평범한 파라미터의 `sourceTableId: 42`, 숫자). 값 자체는 투영을 결코 살아남지 못하지만(§R8-2.3) 여전히 v8로 분류됨(§R8-1의 "그 값이 아무리 유효하지 않더라도" 조항, R8-D20) — 이 문서의 첫 구현이 틀린 회귀(이미 정규화된 데이터만 검사했는데, `readParameterData`가 거기서 키를 이미 지웠음).
- **DG6 — 유일한 항목이 `readDataImports`가 통째로 버릴 만큼 형식이 틀린 `dataImports` 배열**(예: `sourceTableId`가 아예 없음). 정규 투영에는 `dataImports` 키가 아예 없지만(투영할 것이 살아남지 않음) 조건 (b)의 날 존재 검사로 여전히 v8로 분류됨 — 분류와 투영이 같은 날 값의 서로 다른 두 읽기로 다스려진다는 증명(R8-D20).
- **결정론** — 같은 파일 텍스트를 두 번 역직렬화하면(또는 메모리의 같은 `dataImports`를 두 번 투영하면) 두 번 모두 바이트까지 같은 정규 JSON과 다이제스트가 나옴 — `readDataImports`가 다시 `Date.now()`에서 새 id를 발급하는 일을 막는 회귀 방지(R8-D21).
- **맵 키 순서** — `number` 맵이 같은 키/값 쌍을 다른 순서로 넣어 만들어진, 그 밖에는 같은 두 행은 같은 정규 바이트로 투영됨(R8-D22).
- **`ignored` 역할 제외** — 날 파일에서 `role: "ignored"`를 나르는 열은 알아보지 못하는 다른 역할처럼 버려짐; 다시 읽은 `ImportSourceTable`에 결코 나타날 수 없음(R8-D23).
- **diff DG0 → DG1** — `provenance` 태그 필드 넷을 가진 `changed` 노드 정확히 하나; `provenanceAffecting: true`, `engineAffecting: false`, `advisoryAffecting: false`.
- **3방향 충돌** — 정말로 갈라진 로컬 `sourceTableId` 값(기준에는 없고, 내 것과 상대 것이 다름)은 `conflict`, 태그 `provenance`, `nConf`에 들어감 — 보통의 필드 규칙(§R8-3).
- **양방향 선택 Apply(R8-D7 회귀 방지, `timing`/`when`에 대한 `SEMANTICS-R6.md`의 CG7a/CG7b를 본뜸)** — 출처 기록 → 평범: 네 필드 모두에서 "상대 것"을 고르면 그것들을 **지우고**, 결과는 정확히 DG0의 다이제스트로 돌아감; 평범 → 출처 기록(반대): "상대 것"을 고르면 넷을 모두 **더하고**, 결과는 정확히 DG1의 다이제스트와 맞음. 둘 다 네 필드가 `OPTIONAL_PROJECTED_KEYS`의 원소임을 확인함(§R8-6.1).
- **가져오기 → 내보내기 왕복**은 세 쌍 + `labelAutoComposed`를 바이트 그대로 보존함.
- **그래프 수준의 `dataImports` 변경 항목**(§R8-6), `SEMANTICS-R5.md` 자신의 SG4a-e 묶음을 본뜸: 깨끗한 바꿔 넣기(변경 항목을 고르면 제안의 배열 전체를 채택하며, 노드/연결 바이트는 움직이지 않음), 깨끗한 비우기(다이제스트가 정확히 DG0로 돌아감), 갈라진 편집 충돌(`nConf`에 들어감), 대상이 이미 제안에 있는 효과 없음, 그리고 양쪽 모두 없는 경우(계획에 `dataImports` 키가 아예 없음).

DG0와 DG1의 다이제스트는 문자 그대로의 64자리 16진 상수에 **고정**되어 있습니다(`SEMANTICS-R6.md §R6-4`의 `CG0_DIGEST` / `CG1_DIGEST`를 본뜸) — 새로 계산한 다른 다이제스트와만 비교하면 투영 자신의 필드 **순서**의 변동(예: `MODEL_NODE_FIELDS.parameter`나 `dataImports` 키 표의 우연한 순서 바꿈)을 잡을 수 없습니다. 일관된 순서 바꿈은 계산된 두 값 사이의 모든 `not.toBe` / `toBe` 비교의 양쪽에서 여전히 자기 자신과 맞을 것이기 때문입니다. 픽스처의 그 밖의 모든 다이제스트(DG2-DG6)는 여전히 DG0 / DG1의 **고정된** 값과 비교하거나, 그 모양에 대한 기준값이 아직 없는 곳에서는 계산된 다른 값과 비교합니다.

---

## R8-5. 쪽별 구별과 검증 순서

`SEMANTICS-R6.md §R6-5`에 여덟 번째 버전과 **이중** 3단계를 더한 것입니다.

1. 쪽의 그래프를 **정규화**합니다(`§R4.1` + `normalizeGraph()`).
2. `parameter` / `register`(`§R2-1.1`), 경로(`§R3-1.1`), `frames`(`§R5-1.1`), `dataImports`(`§R8-1.1`)를 **방어적으로 읽습니다**. `parameter` 노드의 출처 **필드** 넷은 `readParameterData` 자체 너머의 **별도** 방어적 읽기 단계가 필요 없습니다(§R8-2.2/2.3 — 그 읽기를 살아남은 것은 여기서 더 버리거나 고치지 않음).
3. 2단계의 결과에서 판정식으로 **버전을 추론합니다** — **데이터 가져오기를 먼저** 검사하고(가장 높은 우선순위: 이 문서가 가장 새 확장), **그다음 CSU**(`SEMANTICS-R6.md §R6-5` 3단계), **그다음** `frames` — v5/v6/v8 사이의 순서는 둘 이상이 동시에 적용될 때 표시 이름만 바꾸며, 공유하는 `{ modelLayer: true }` 투영이 만드는 바이트는 결코 바꾸지 않습니다. 모든 v2 … v8 쪽은 그 하나의 투영을 공유하기 때문입니다(§R8-D6):
   - 어떤 `parameter` 노드든 출처 키를 나름(쪽의 날, 정규화 전 노드 데이터에서 검사 — `readParameterData`가 **투영**에서 버리게 될 틀린 타입의 값도 §R8-1의 존재-이지-유효성-이-아님 규칙에 따라 **분류**에는 보여야 함), 또는 `dataImports`가 적어도 표 레코드가 되려고 시도하는 항목을 1개 이상 담음(역시 `readDataImports`가 통째로 버릴 수 있기 전의 날 값에서 검사) ⇒ **v8**;
   - 아니면 기본값이 아닌 `timing` / 어떤 `when`이든 가진 `state` 연결 ⇒ v6;
   - 아니면 `frames`에 살아남은 항목이 1개 이상 ⇒ v5;
   - 아니면 `loop-model/2` 선언 ⇒ v4; 아니면 경로 ⇒ v3; 아니면 `loop-revision/2` §R2-1 ⇒ v2; 아니면 v1.
4. **저장된 다이제스트를 원래 버전의 투영에 대해 검증합니다** — v1 쪽은 `{ modelLayer: false }`에 대해; 모든 v2 … v8 쪽은 **같은** `{ modelLayer: true }` 투영에 대해(선택적으로 §M2-8 구별자와 함께). v1 쪽을 v8 투영으로 바로 검증하는 것은 금지이며, `SEMANTICS-R5.md §R5-5.1` 4단계와 `SEMANTICS-R6.md §R6-5` 4단계가 v5 / v6에 대해 그것을 금지하는 것과 같은 이유입니다.
5. 검증된 내용을 공통 **v8 비교 모델**로 **끌어올립니다**. R8-INV-2에 따라 이는 ≤ v6 쪽에 대해 바이트까지 같은 출력을 다시 만듭니다. 구현은 그것을 **단언합니다**.

---

## R8-6. 그래프 수준의 `dataImports` 변경 항목

`SEMANTICS-R5.md §R5-6`(`frames`)을 그대로 본뜨며, 태그만 `cosmetic` 대신 `provenance`입니다:

- 투영된 `dataImports` 배열 **전체**를 **원자적 변경 항목 하나**로 비교합니다 — 전송에서 표별 / 행별 세분화는 없습니다(`frames`의 §R5-D7과 같은 논리: 표 소속 / 행 수준의 세부는 이 수준에서 추적하지 않으며, 그 세분화를 더하면 이 저장 기반 조각이 필요로 하지 않는 새 복잡성이 됨).
- `computeRevisionDiff`: `summary.dataImportsChanged` — `dirty` / `empty`에 들어가지만, `engineAffecting` / `advisoryAffecting`에는 **결코** 들어가지 않습니다(§R8-3에 따라 `provenanceAffecting`에는 들어**감**).
- `computeThreeWay`: `base`와 `proposed` 배열이 다를 때만 있는 `DataImportsHunk`(`kind: 'dataImports'`); 대상에 대한 `noop` / `clean` / `conflict` 판정은 `frames` 변경 항목과 똑같습니다. `conflict`(기준과 양쪽 모두가 갈라짐)는 `nConf`에 들어가 전체 Apply를 막으므로, 사용자의 데이터 가져오기 편집이 결코 조용히 덮어써지지 않습니다.
- `buildSelectiveApply`: `HunkSelection.dataImports`(`'proposed' | 'yours'`)는 제안의 배열 **전체**를 바꿔 넣거나(`[]`는 모든 레코드를 비움) 대상의 것을 유지합니다 — 항목별 병합은 결코, 절대 없으며, `frames`와 같습니다.
- **파라미터는 이 변경 항목과 결코 떼어 놓지 않습니다(#855).** 노드 변경 항목은 그것이 제안의 배열이 담은 `sourceTableId`를 가진 파라미터의 `add`이거나, 그런 파라미터의 `data.value`나 출처 필드의 `change`이고, 그리고 (a) 대상의 배열에 그 표나 그 행이 없거나, (b) 제안 값이 제안의 저장된 행과 같은데 대상의 저장된 행은 다를 때 `dataImports` 변경 항목에 기댑니다(`dataImportsDependents`). 제안자가 손으로 조정한 값(제안의 행과 같지 않음)은 아무것에도 기대지 않습니다. `buildSelectiveApply`는 기대는 변경 항목을 `dataImports: 'proposed'` 없이 고른 선택을 구조화된 `needsTables` 부분(변경 항목들, 그리고 표들의 id와 라벨)과 함께 `invalid-selection`으로 거부합니다. 모든 호출자는 그것을 거칩니다. Review 대화상자(‘제안 검토’)는 Apply 전에 같은 규칙(`tablesSplitBy`)을 검사하고, 그 줄이 들여오고, 바꾸고, 지우는 표의 이름을 대며, 그 줄이 `clean`일 때만 기본으로 체크합니다 — `conflict` 줄과 그것에 기대는 변경 항목은 체크되지 않은 채로 시작합니다.

### R8-6.1 `parameter` 노드의 필드별 출처 기록 변경

그래프 수준의 배열과 달리, 파라미터 하나의 `sourceTableId` / `sourceKey` / `sourceColumnId` / `labelAutoComposed`는 **보통의** 필드별 `change` 변경 항목 항목입니다(§R8-3) — `min`/`max`/`step`/`unit`/`format`/`route`/`waypoints`/`resourceType`/`delay`/`timing`/`when`과 함께 `OPTIONAL_PROJECTED_KEYS`에 **더해져** 있으므로, `proposed: undefined`로 "상대 것"을 고르는 선택 Apply는 저장된 출처 필드를 조용히 남기지 않고 바르게 **지웁니다** — `SEMANTICS-R6.md §R6-D7`이 `timing`/`when`에서 찾아 고친 바로 그 부류의 버그(R6-D7)를, 나중에 발견하는 대신 처음부터 여기서 막습니다(§R8-4의 선택 Apply 골든 벡터 사례).

---

## R8-7. `loop-workspace/1`은 올리지 않는다

`frames`(§R5-8)처럼, `timing`/`when`(§R6-7)과는 달리: 출처 기록은 `SimState`가 계산하는 어떤 것에도 영향을 주지 않습니다. 가정하지 않고 코드와 직접 대조해 확인했습니다: `src/model/workspace.ts`의 `NodeProjection` / `projectNode`는 파라미터의 `value`를 아예 읽지 않습니다(`activation`, `mode`, `distribution`, `initial`, `capacity`만 — `parameter` 노드에는 그 어느 것도 없음). 그래서 새 필드 넷은 이 문서가 있기 전부터 이미 구조상 이 의미 다이제스트의 필드 집합 밖이었습니다 — `workspace.ts`의 코드 변경은 필요하지도 않았고 하지도 않았습니다. 몬테카를로 오래된 결과 검사(`SEMANTICS-W.md` §W3.2)는 `frames`만의 편집과 똑같이 출처 기록만의 편집을 이전 결과를 무효로 만드는 것으로 다루지 **않으며**, 그것이 맞습니다.

---

## R8-8. 명시적으로 투영하지 않는 것 / 전송 내용이 아닌 것

- 원래 스프레드시트의 행 전체, 연결되지 않은 / 무시된 열, 원본 파일 / 시트 URL(`docs/data-import.md` §DI-D6) — 어디에도 결코 저장되지 않으므로, 여기서 투영할 것도 없습니다.
- 새로 고침 작업 흐름의 실행 중 상태(대기 중인 diff, 진행 중인 3방향 해결, 열린 "로컬에서 지움" 질문) — 세션 UI 상태이며 결코 문서 내용이 아닙니다. 지금 열린 대화상자를 결코 투영하지 않는 것과 똑같습니다.
- 출처 필드의 일관성(세 쌍이 완전한지, FK가 풀리는지)을 `docs/data-import.md` 자신의 계약에 대해 다시 검증하는 것 — 투영은 저장된 것을 그대로 나릅니다(§R8-2.2). 부분 값이나 매달린 값이 무엇을 *뜻하는지* 정하는 것은 새로 고침 때 Phase 2의 일이며, 투영 때 리비전 레이어의 일이 아닙니다(바로 `SEMANTICS-R6.md §R6-8`의 마지막 요점을 이 문서 자신의 필드에 대해 다시 적은 것).

---

## R8-D. 확정된 결정

| id | 결정 |
|---|---|
| **R8-D1** | `dataImports`는 새 최상위 `CanonicalContent` 키(`frames`처럼, §R5-2.1) — 표/행은 어느 한 노드에 붙어 있지 않으므로 표 수준 레코드에 노드별 필드를 다시 쓰지 **않음**. |
| **R8-D2** | `sourceTableId` / `sourceKey` / `sourceColumnId` / `labelAutoComposed`는 `parameter` 노드별 `data` 필드(`timing`/`when`처럼, §R6-2) — 특정한 한 노드에 속하므로 두 번째 새 최상위 키가 **아님**. |
| **R8-D3** | **`schema` / `version`을 올리지 않음.** 더하기만 하며, 전송 수준에서 앞으로 호환됨, 이전의 모든 `loop-revision/N`과 같은 태도(`SEMANTICS-R6.md` R6-D2). |
| **R8-D4** | 두 절반 모두 **다시 검증하지 않고 그대로** — 투영은 저장된 어떤 것이든("dataImports 없음"/"출처 키 없음" 기본값을 지나서) 출력하며, 일관되지 않은 부분 세 쌍도 포함. 일관된-쌍-아니면-버림 대안을 왜 거부했는지는 §R8-2.3 참고. |
| **R8-D5** | **새 태그, `provenance`** — `cosmetic`(`frames`)도 `engine`(`timing`/`when`)도 `advisory`(`min`/`max`/`resourceType`)도 아님. 각 대안에 반대하는 전체 논리는 §R8-3 참고. |
| **R8-D6** | 이중 판정식(§R8-1)은 `frames` / `loop-model/2` / 경로 / CSU와 **따로**, `readRevisionSide` 연쇄의 **가장 높은** 우선순위 단계에서(CSU 위, `frames` 위) 검사함 — 모든 v2 … v8 쪽이 하나의 투영을 공유하므로 이 순서는 표시 이름의 편의일 뿐. 쪽의 날, 정규화 전 내용에서 검사함(`readRevisionSide`가 안에서 계산하는 이미 정규화된 `g.nodes`가 아니며, `deserialize` 호출자가 넘기는 이미 정리된 `dataImports`도 아님) — §R8-1과 R8-D20 참고. |
| **R8-D20** | **분류는 날 내용을 읽으며, `deserialize` 호출자는 날 신호를 명시적으로 넘겨야 함.** `readParameterData`는 틀린 타입의 출처 키를 버리고, `readDataImports`는 형식이 틀린 표 레코드를 버리며, 어느 것이든 정규화된 노드 / 배열에 닿기 전에 버림 — **투영**에는 맞지만 **분류**에는 틀림(§R8-1의 존재-이지-유효성-이-아님 규칙). `readRevisionSide`는 바로 만든 그래프에 대해 이것을 잡으려고 (안에서 `normalizeGraph`한 사본이 아니라) 자신의 날 `graph.nodes` / `graph.dataImports` 인자를 검사함; `deserialize`에서 받는 호출자(`revisionIO.ts`)는 `deserialize`가 파일의 진짜 날, `normalizeGraph` 전 JSON에서 계산한 `rawDataImportSignal` 불리언을 추가로 넘김 — 그 모양이 아직 남아 있는 유일한 곳이며, `deserialize`의 반환값 `nodes` / `dataImports`가 생겼을 때쯤이면 그 자신의 내부 정규화 단계가 이미 그것을 지웠기 때문. |
| **R8-D21** | **`readDataImports`는 대체 id를 결코 발급하지 않음.** `sourceTableId` / `sourceColumnId`가 없거나 중복되는 표/열은 **통째로** 버림(먼저 나온 것이 이김, 중복된 행 `sourceKey`에 이미 쓰는 규칙과 같음), 새로 발급한 id를 결코 주지 않음. (id를 발급**하는**) `readSavedFrames`의 `frames`와 달리, 데이터 가져오기 id는 파라미터의 생성 세 쌍이 가리키는 안정된 교차 참조 — 읽을 때마다 새것을 발급하면 (a) 같은 파일을 두 번 다시 읽어도 *다른* 정규 투영과 다이제스트가 나와, 다른 모든 `loop-revision/N` 읽는 쪽이 기대는 기본적인 순수성을 깨고, (b) id가 마침 충돌하거나 없어지는 순간 그 파라미터의 세 쌍을 그 표에서 조용히 끊게 됨. |
| **R8-D22** | **행의 `number` / `label` / `foreignKey` 맵은 `sourceColumnId`로 정렬한 키로 투영함**, 살아 있는 객체의 삽입 순서가 결코 아님 — 값은 같지만 다른 열 순서로 작성/편집된 두 문서도 같은 정규 바이트와 다이제스트를 내야 함. |
| **R8-D23** | **`ignored`는 결코 저장할 수 있는 `ImportColumnRole`이 아님.** 그것은 Phase 1B 자신의 일시적인 미리 보기 선택 상태(사용자가 아직 역할을 주지 않은 열)이며; `readDataImports`는 그것을 알아보지 못하는 다른 역할과 똑같이 다룸(열을 통째로 버림), 그래서 GraphDoc 전송 내용에 결코 나타날 수 없음 — §DI-D6 / §R8-8이 요구하며, 이것이 그 틈을 닫음. |
| **R8-D24** | **`readDataImports`는 `readParameterData`가 이미 적용하는 것과 같은 `SOURCE_ID_MAX_BYTES` / `SOURCE_KEY_MAX_BYTES` 상한을 적용함**(§DI-D8). 각각 그것이 가리키는 것의 단위로 제외하며, 결코 자르지 않음: 길이를 넘는 `sourceTableId`는 **표** 전체를 버림; 길이를 넘는 `sourceColumnId`는 그 **열**만 버림; 길이를 넘는 행 `sourceKey`는 그 **행**만 버림; 길이를 넘는 FK 참조 `sourceKey` 값은 행의 `foreignKey` 맵 안의 그 **항목 하나**만 버림(행과 그 밖의 필드는 살아남음). 이것이 없으면 (예를 들어) 129바이트 `sourceTableId`가 `dataImports` 표 레코드에는 살아남는데, 그것을 가리키는 파라미터에서는 `readParameterData`가 버릴 수 있음 — §DI9가 기대는 바로 그 연결을 끊음. 제외 대신 자르기는 거부됨 — 잘린 id는 파라미터 자신의 저장된 값과 충돌하거나, 그저 더 이상 맞지 않을 수 있음. `refTableId`(열이 다른 표를 가리키는 자신의 참조)는 이 수정으로 의도적으로 제한하지 **않음** — 파라미터의 생성 세 쌍이 아니며, 매달리거나 길이를 넘는 `refTableId`는 이미 받아들여지는 해 없는 상태(알려진 표에 맞지 않는 FK 열)로, 제한한 네 필드가 실제로 위험한 파라미터 연결 끊김과는 다름. |
| **R8-D7** | `loop-workspace/1`은 올리지 **않음**(`SEMANTICS-R6.md` R6-D6과 대비) — 출처 기록은 실행이 계산하는 것의 실제 입력이 아님; 가정하지 않고 `workspace.ts`의 기존 필드 집합과 직접 대조해 확인함(§R8-7). |
| **R8-D8** | 노드별 출처 필드 넷은 처음부터 `OPTIONAL_PROJECTED_KEYS`의 원소**임**(§R8-6.1) — 나중의 검토 회차에서 발견하는 대신, 바로 `SEMANTICS-R6.md` R6-D7 부류의 버그(필드를 지울 수 없는 선택 "상대 것 사용")를 미리 막음. |
| **R8-D9** | 그래프 수준의 `dataImports` 배열은 `frames`의 배열-전체-변경-항목 대우를 받음(§R8-6); 노드별 필드 넷은 **보통의** 필드별 `change` 변경 항목 대우를 받음(§R8-6.1) — 이 확장의 두 절반은 정말로 다른 두 모양에 맞춰 정말로 다른 두 방식으로 diff되며, 하나의 똑같은 규칙에 억지로 넣지 않음. |
