> **번역 안내.** 이 문서는 [`SEMANTICS-R2.md`](SEMANTICS-R2.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-R2.md`
> - 번역 기준 커밋: `38e25fec00a744c877547f1ef6ade8867d9a026f` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
>
> **읽기 전에.** 이 문서는 `loop-revision/2`입니다. [`SEMANTICS-R.md`](SEMANTICS-R.md)([한국어판](SEMANTICS-R_KO.md))의 투영, 다이제스트, diff, Apply를 모델 레이어(파라미터 / 레지스터 노드와 `resourceType`)까지 넓힙니다. 모델 레이어 자체는 [`SEMANTICS-M.md`](SEMANTICS-M.md)([한국어판](SEMANTICS-M_KO.md)) §M8에서 이미 정한 것을 계약으로 옮긴 것입니다. §R2-3 끝의 정오표(2026-11-21)는 `loop-model/3`부터 종류와 단위가 엔진 입력이 되면서 태그가 바뀐 것을 적습니다. 원문에는 §R2-7.1 뒤에 "R2-8" 제목이 빠져 있어, 본문이 가리키는 §R2-8("워크스페이스는 v1에 머문다")은 §R2-7.1 아래 "`SEMANTICS-M.md §M8.2`를 다시 적습니다"로 시작하는 문단부터입니다. 화면에서 `Export → Project revision`은 ‘파일 → 프로젝트 리비전’, Review는 ‘제안 검토’, `base` / `proposed` / `yours`는 ‘기준’ / ‘상대 것’ / ‘내 것’으로 보입니다.

# 프로젝트 리비전 / 제안 — 모델 레이어 확장

```
Spec ID: loop-revision/2
Status:  Frozen
```

**동결 (2026-08-30, 개정 2).** 이 문서는 구현의 고정된 목표입니다. 이후의 동작 변경은 새 문서의 새 명세 id(`loop-revision/3`)가 되며, `loop-state/1 → loop-state/2`와 똑같습니다. 이 파일은 오타 / 설명 문장 수정만 받습니다. §R2-12가 확정된 결정 R2-D1…R2-D5(각각 결정됨 또는 미룸)를 기록합니다.

`SEMANTICS-R.md`(`loop-revision/1`, 동결)를 넓혀, 정규 리비전 투영, 그 다이제스트, 3방향 diff, Apply가 `loop-model/1` 레이어 — `parameter` / `register` 노드와, 풀과 `resource` 연결에 붙는 참고용 `resourceType` 태그 — 도 덮게 합니다. *접근 방식*은 이미 `SEMANTICS-M.md §M8`에서 정해졌습니다("`loop-revision/2`를 작성할 때 `SEMANTICS-R.md`의 후속 문서로 비준"). 이 문서가 그 후속 문서이며 그것을 공식화합니다 — §R2-12의 경계를 닫는 것 말고는 새 설계를 들이지 않습니다.

**`loop-revision/1`의 동작은 바뀌지 않습니다.** 모델 레이어를 쓰지 않는 그래프(§R2-1)는 오늘 `loop-revision/1`에서처럼 **바이트 그대로** 투영되고, 다이제스트되고, diff되고, 적용됩니다(R2-INV-2). 전송 수단은 여전히 파일, 그리고 파일뿐입니다 — 계정도, 서버도, 실시간 동기화도 없습니다. 모든 규칙은 손에 든 파일과 열린 문서만으로 계산할 수 있습니다.

`loop-workspace/1`은 올리지 **않습니다**(§R2-8, R2-INV-8). `SEMANTICS.md`, `SEMANTICS-B1.md` / `-B2.md`, `SEMANTICS-S.md` / `-S2.md`, `SEMANTICS-U.md`는 영향을 받지 않습니다.

---

## R2-0. 범위

**`loop-revision/1`에 더하는 것:**

- 그래프마다 파일의 내용이 `loop-revision/1`인지 `loop-revision/2`인지 정하는 **전송 수준의 버전 판정식**(§R2-1) — **그래프에서 추론하며, 헤더에 결코 저장하지 않습니다**;
- **넓힌 정규 투영**(§R2-2): `FIELDS_BY_KIND`의 새 행 둘(`parameter`, `register`)과, `pool`과 `resource` 연결 끝에 붙는 `resourceType`, 고정된 필드 순서로;
- `engine` / `cosmetic`에 더해지는 세 번째 **필드 태그** `advisory`(§R2-3);
- **보수적 확장 보장**과 그것을 증명하는 **골든 벡터**(§R2-4);
- **검증 순서** — v1 쪽을 v1 다이제스트로 검증하고, *그다음* 공통 v2 모델로 끌어올림 — 와 **형식이 틀린 페이로드 다루기**(§R2-5);
- `dirty` / 전체 diff / 전체 + 변경 항목별 Apply에서의 **참고용 필드 동작**(§R2-6);
- **양방향 v1 ↔ v2** 비교와 Apply 규칙, 그리고 버전을 넘는 전체 Apply의 **손실 보고**(§R2-7);
- 명시적인 **"워크스페이스는 v1에 머문다"** 메모(§R2-8).

**바뀌지 않는 것:** `SEMANTICS-R.md §R4.1` 정규화(유한한 숫자, `-0 → 0`, 반올림 없음, 정확한 UTF-8 문자열, 없음과 명시 기본값), §R4.3 `canonicalJson`(고정 키 순서, 공백 없음, id로 정렬된 배열), §R4.4 `fullContentDigest`(정규 JSON의 SHA-256), §R7 Apply 방식(언제나 새 로컬 리비전, `parentId` = 대상, `appliedProposal` 출처 기록, `simulationRev` 한 번 증가, 실행 취소 항목 하나), §R7A 분류(`exact` / `divergent` / `unknown ancestry`, 전체 적용의 확인을 건너뛰는 것은 `exact`뿐), §R8 작성자 신뢰 태도, §R10 가져오기 경로 나누기, R-INV-1…R-INV-13.

**범위 밖**(`loop-revision/1 §R0`와 같고, 여기에 더해): 파라미터의 `value`를 실제 **엔진 입력**(게이트 조건 / 소스 양 / 컨버터 비율)으로 만드는 것 — 그것은 이후의 `loop-model` 개정이며, `loop-workspace/2`를 강제하게 될 것입니다(§R2-8); 자동 병합/리베이스; 서명.

---

## R2-1. 버전 추론 — 전송 수준의 판정식

`SEMANTICS-M.md §M8.1`을 `loop-revision/2`의 계약으로 공식화합니다.

**판정식은 날 JSON이 아니라 *정규화된 유효한 GraphDoc*에서 실행합니다.** 읽는 쪽은 먼저 기존 `normalizeGraph()` 단계**와** `loop-model/1`의 방어적 읽기(§M1.2 / §M2 / §M4.1: `value`/`expr` 기본값 채우기, 무효한 `step` / `min`-`max` 쌍 / 너무 길거나 빈 `unit` / 모르는 `format` 버리기, 비었거나 상한을 넘는 `resourceType` 버리기)를 적용합니다. 판정식은 그 결과를 읽습니다. 결과:

- **읽는 동안 지워진** `resourceType`(다듬은 뒤 비었거나 64바이트 상한을 넘음)은 그것만으로 문서를 v2 내용으로 만들지 **않습니다** — 그 필드는 정규화된 요소에 더는 없습니다;
- 반대로 `parameter` / `register` 노드의 모양이 방어적 읽기로 바로잡을 수 없을 만큼 **구조적으로 무효**하면(§R2-1.1), 읽는 쪽은 어떤 v2 투영도 시도하기 *전에* **`payload-invalid`**를 돌려줍니다 — 그 노드가 조용히 v2로 올라갔다가 나중에 실패하는 일은 결코 없습니다.

**정규화된 그래프 문서는 다음 중 어느 하나라도 참일 때, 그리고 그때만 `loop-revision/2` 내용입니다:**

1. 어떤 `node.data.kind ∈ { "parameter", "register" }`(그리고 그 노드가 §R2-1.1 구조 관문을 통과); **또는**
2. 어떤 `node.data.kind === "pool"`의 `data.resourceType`이 **§M4.1 정규화 뒤에도** 여전히 있음(비어 있지 않음); **또는**
3. `data.kind === "resource"`인 어떤 연결의 `data.resourceType`이 §M4.1 정규화 뒤에도 여전히 있음.

그 밖에는 v0.6+ 앱이 만들거나 읽었더라도 문서는 **`loop-revision/1` 내용**입니다.

- **정규화 뒤의 순수한 구문 판정.** 판정식은 `data.kind`와 *정규화된* `resourceType` 문자열만 읽습니다. 엔진을 실행하지 않고, `expr`을 평가하지 않으며, `SimState`를 들여다보지 않습니다.
- **내용에서 추론하며, 결코 저장하지 않습니다.** `project.version` / `project.schema` 필드는 없으며 읽지도 않습니다. 앞으로의 `project` 헤더 필드가 버전을 나르는 것은 **금지**입니다. 읽는 쪽은 손에 든 정규화된 그래프에서 판정식을 다시 계산합니다 — Apply 뒤에는 **결과 그래프**에서도(§R2-7, R2-D3): 새 리비전의 버전은 그 자신의 결과 내용이 뜻하는 것입니다.
- **쪽마다.** **제안** 파일은 그래프 둘 — 제안 내용(최상위 `nodes` / `edges`)과 `project.base.content` — 을 나릅니다. 판정식은 **각각 따로** 실행하며(§R2-5), 둘이 다를 수 있습니다(v2를 다룰 수 있는 작성자가 v1 기준에 모델 레이어를 더하는 것이 흔한 경우입니다).
- **요소마다가 아니라 그래프마다.** 유효한 `parameter` 노드 하나가 **문서 전체**를 v2 내용으로 만듭니다. 공유하는 v1 요소들은 여전히 v1과 정확히 똑같이 투영됩니다(§R2-4).

### R2-1.1 `parameter` / `register`의 구조 관문

판정식보다 먼저, `data.kind`가 `parameter`나 `register`인 노드는 **바로잡을 수 있는 모양**인지 검사합니다. 읽을 때 *채울 수 있는* 문제는 괜찮으며 노드를 그대로 둡니다. *바로잡을 수 없는* 문제는 `project` 페이로드 전체를 `payload-invalid`로 만듭니다(그래프는 여전히 불러오고, `project`는 버리고 경고 — R-INV-10).

| 조건 | 결과 |
|---|---|
| `value`가 **없음**(키가 없거나 `null`) | **채울 수 있음** — `0`으로 설정, 알림 `PARAM_VALUE_FIXED`; 노드 유지 |
| `value`가 있고 **JSON 숫자가 아님**(객체, 배열, 문자열, 불리언) | **바로잡을 수 없음** → `payload-invalid` |
| `value`가 있고 숫자이지만 **유한하지 않음**(`NaN` / `±Infinity` — 손으로 고친 파일로만 닿을 수 있음; JSON에는 그런 리터럴이 없음) | **바로잡을 수 없음** → `payload-invalid`(투영된 내용의 유한하지 않은 숫자는 §R4.1에 따라 무효) |
| `expr`이 없음 / `null` | **채울 수 있음** — `"0"`으로 설정; 노드 유지 |
| `expr`이 있고 **문자열이 아님** | **바로잡을 수 없음** → `payload-invalid` |
| `expr`이 있고 문자열이지만 `loop-expr/1`로 **파싱할 수 없음**(구문 오류 — `EXPR_*`) | **바로잡을 수 없음** → `payload-invalid`. §M2는 `expr`을 §X8 정규 형태로 *저장*하도록 정하므로, 파싱할 수 없는 `expr`은 실행 중의 조건이 아니라 형식이 틀린 파일입니다. |
| `expr`은 파싱되지만 **없거나 종류가 틀린 id를 참조**(매달린 `@id`) | **유지** — 참조는 구문상 유효합니다. 레지스터는 평가할 때 `invalid`가 되며(`M_REG_UNKNOWN_REF` / `M_REG_WRONG_KIND`), 이는 치명적이지 않습니다(§M6.1, §M5). `@id`를 보존한 §X8 정규 형태로 투영합니다. |
| `label`이 있고 문자열이 아님, 또는 `data`가 객체가 아님 | **바로잡을 수 없음** → `payload-invalid`(지금의 형식이 틀린 노드와 같음) |

**모르는** `data.kind`(v1 종류도 아니고 `parameter` / `register`도 아님)는 §R2-5.1이 다룹니다(그래프만 + 경고; 투영을 짐작하지 않음).

---

## R2-2. 넓힌 정규 투영

`loop-revision/2`는 `SEMANTICS-R.md §R4.2`의 동결된 `FIELDS_BY_KIND` / `EDGE_FIELDS_BY_KIND`를 넓힙니다. §R4의 그 밖의 것은 움직이지 않습니다.

### R2-2.1 새 노드 행 — 정확한 필드 순서

| 종류 | `data` 필드, **이 순서로** |
|---|---|
| `parameter` | `kind`, `label`, `value`, `min`, `max`, `step`, `unit` |
| `register` | `kind`, `label`, `expr`, `unit`, `format` |

있음 규칙(모두 `SEMANTICS-M.md §M1.2` / `§M2`의 읽기 정규화를 투영 **전에** 적용한 뒤):

| 필드 | 규칙 | 투영되는가? |
|---|---|---|
| `value` | 유한(`§R4.1`: `-0 → 0`, **반올림 없음**); 읽을 때 기본값 `0`을 채움 | **언제나** — `[min, max]` 밖이어도(**저장된 그대로** 투영, 결코 잘라 내지 않음) |
| `min`, `max` | **앞뒤가 맞는 쌍**일 때만: 둘 다 유한하고 `min ≤ max` | 둘 다, 또는 둘 다 아님 |
| `step` | 유한하고 `> 0` | 유효할 때; 아니면 **없음** |
| `unit` | 다듬기 + NFC + ≤ `PARAM_UNIT_MAX_BYTES`(24) 자르기 뒤에 비어 있지 않음 | 비어 있지 않을 때; 아니면 **없음** |
| `expr` | **§X8 정규 형태**의 `loop-expr/1` 문자열(AST 다시 직렬화, `@id` / `@{id}` 참조); 기본값 `"0"` | **언제나** |
| `format` | `int` / `float` / `percent` 중 하나 | 알아볼 때; 아니면 **없음** |

읽을 때 버린 필드는 투영에 **없습니다** — `null`도 **아니고**, `""`도 **아닙니다**. 그래서 버린 필드는 diff 변경 항목에도 나타나지 않습니다.

### R2-2.2 넓힌 기존 행 — 끝에 붙는 `resourceType`

| 종류 | `data` 필드, 순서대로 |
|---|---|
| `pool` | `kind`, `label`, `activation`, `initial`, `capacity`, `mode`, **`resourceType`** |
| `resource` 연결 | `kind`, `flow`, **`resourceType`** |

`resourceType`은 **정규화된 값(§M4.1)이 비어 있지 않을 때만**, 객체의 **마지막** 키로 출력합니다. 유형이 없는 요소는 키를 통째로 뺍니다 — `"resourceType": ""`이나 `null`을 출력하지 않습니다. 투영되는 값은 정규화된(다듬기 + NFC) 형태이며, 대소문자는 보존합니다(`"Gold"` ≠ `"gold"`).

### R2-2.3 §R4의 그 밖의 것은 바뀌지 않습니다

- `node(n)` / `edge(e)` 모양, `position`(`norm`, 반올림 없음), 정규화 뒤의 `sourceHandle` / `targetHandle`, `rrc(...)` — `SEMANTICS-R.md §R4.2`대로.
- `nodes`는 `n.id` 오름차순(UTF-16 코드 단위 순서)으로, `edges`는 `e.id`로 정렬; `recommendedRunConfig` 키는 비면 뺌.
- `canonicalJson` — 고정 키 순서(위 필드 표가 정함; 새 키는 보인 자리에 들어감), 공백 없음, `String(n)` 숫자.
- `fullContentDigest(doc)` = `SHA-256(UTF-8(canonicalJson(canonicalContent(doc))))`, 소문자 16진수. 같은 기본 요소, 같은 `crypto.subtle`-또는-순수 JS 대체 구현(`§R4.4`); 둘 다 없는 빌드는 여전히 `project` 읽기를 그래프만 + 경고로 낮춥니다.

`canonicalContent`는 **하나**입니다. v1 내용 그래프를 받으면 v1 바이트를 출력하고(R2-INV-2), v2 내용 그래프를 받으면 공유 요소에 대해서는 v1 바이트를, 거기에 위의 행들을 더해 출력합니다.

---

## R2-3. 필드 태그 — `engine` / `cosmetic` / `advisory`

`loop-revision/1`의 `fieldTag`는 `engine | cosmetic`을 돌려줍니다. `loop-revision/2`는 **`advisory`**를 더합니다.

| 태그 | 뜻 | 투영과 diff에 있는가? | `summary.engineAffecting`을 켜는가? |
|---|---|---|---|
| `engine` | 모델이 계산하거나 **값으로** 보여 주는 것을 바꿈 | 예 | **예** |
| `cosmetic` | 순수한 겉모습(`label`, `position`) | 예 | 아니요 |
| `advisory` | 어떤 값도 바꾸지 **않는** 작성 내용 — 조정 힌트나 유형 태그 | **예** | 아니요 |

새 / 넓힌 필드의 배정(기존 v1 필드는 `SEMANTICS-R.md §R5.2`의 태그를 유지):

| 필드 | 태그 |
|---|---|
| `parameter.value` | `engine` |
| `parameter.min` / `.max` / `.step` / `.unit` | `advisory` |
| `register.expr` | `engine` |
| `register.unit` / `.format` | `advisory` |
| `pool.resourceType`, `resource` 연결의 `.resourceType` | `advisory` |

- **더하거나** **지운** `parameter` / `register` 노드는 엔진에 영향을 줍니다(`engine` 태그의 `value` / `expr`을 나르므로). `resourceType`**만** 바꾸는 요소는 그렇지 않습니다.
- `RevisionDiff.summary`에 **`advisoryAffecting: <bool>`**이 생깁니다 — 어떤 변경 항목이든 `advisory` 태그이면 true — 그래서 Review UI는 변경을 `engine` 변경이나 `cosmetic` 이름 바꾸기와 구별해 *"조정 힌트"* / *"유형 태그"*로 표시할 수 있습니다. (필드 이름은 열려 있음 — §R2-12 R2-D1.)
- `summary.empty`는 여전히 "어디에도 `added` / `removed` / `changed`가 없음"입니다. 참고용 변경만 있는 것은 비어 있지 **않습니다**.

**정오표 (검토 M2, 2026-11-21) — 태그는 문서의 버전에서 엔진이 읽는 것을 따릅니다.** 위 표는 `loop-model/1`과 `/2`의 읽기이며, 거기서 종류는 태그이고 풀에는 단위가 없습니다. `loop-model/3`부터 엔진은 풀과 자원 연결의 `resourceType`을 읽습니다(`SEMANTICS-M3.md` §M3-2: 선에 종류를 주고, 보존되는 종류는 실행을 거부할 수 있음). `loop-model/4`부터는 풀의 `unit`을 읽습니다(`SEMANTICS-M4.md`: 풀의 숫자가 뜻하는 것). 거기서 그 필드들은 **`engine`** 태그를 받고 `summary.engineAffecting`을 켭니다:

| 필드 | `loop-model/1`–`/2` | `loop-model/3` | `loop-model/4` 이후 |
|---|---|---|---|
| `pool.resourceType`, `resource` 연결의 `.resourceType` | `advisory` | `engine` | `engine` |
| `pool.unit` | — | `advisory` | `engine` |
| `parameter.unit`, `register.unit` (표시) | `advisory` | `advisory` | `advisory` |

버전은 비교하는 쪽들(기준과 제안; 3방향 계획에서는 내 것도) 가운데 가장 높은 것입니다: 어느 한쪽이라도 그 필드를 읽으면, 그 필드의 변경은 엔진 입력입니다. 소스는 투영에 `resourceType`을 나르지 않으므로 태그가 없습니다. 의미 다이제스트(`SEMANTICS-W.md` §W3.1)도 같은 버전에서 같은 필드를 투영합니다.

---

## R2-4. 보수적 확장과 골든 벡터

**R2-INV-2 — 보수적 확장.** §R2-1 판정식을 **통과하지 못하는** 그래프에 `canonicalContent`를 실행하면 `loop-revision/1` 투영과 **바이트까지 같은** 출력을 냅니다: `parameter` / `register` 노드가 없음 ⇒ 새 행 없음; 비어 있지 않은 `resourceType`이 없음 ⇒ 끝 키 생략. 그래서 `loop-revision/1` 그래프는 어느 읽기로든 **같은** `fullContentDigest`를 가집니다 — 판정식 경계에 **불연속이 없습니다**.

**골든 벡터**(커밋되어 있고 변동을 감시함 — §R2-13의 1번과 2번):

- **픽스처 `G0`** — 모든 v1 종류(유한한 `capacity`의 풀, `null` 용량의 풀, 소스, 드레인, `distribution`이 있는 게이트, 컨버터, 엔드), `resource` 연결 하나 이상과 기본값이 아닌 `delay`의 `state` 연결 하나, 그리고 비어 있지 않은 `recommendedRunConfig`를 갖춘 그래프. `G0`는 모델 레이어 필드를 **쓰지 않으므로** §R2-1 → v1 내용.
  - `canonicalJson(canonicalContent(G0))`가 저장된 `loop-revision/1` 기준 문자열과 **바이트까지 같은지** 단언합니다.
  - `fullContentDigest(G0)`가 저장된 v1 다이제스트와 같은지 단언합니다.
- **픽스처 `G1`** — `G0`에 `parameter` 하나, `register` 하나(그 `expr`이 `parameter`와 풀 하나를 참조), `resourceType: "Gold"`를 준 풀 하나, `resourceType: "Gold"`를 준 `resource` 연결 하나를 더한 것. §R2-1 → v2 내용.
  - `canonicalContent(G1)` 안에서 `G0`와 공유하는 모든 요소의 투영이 `canonicalContent(G0)` 안의 투영과 **바이트까지 같은지** 단언합니다(모델 레이어는 행을 더할 뿐, 공유 행을 흐트러뜨리지 않음).
  - 새 행이 §R2-2의 고정 필드 순서로 나타나는지 단언합니다.
  - `G1`에서 모델 레이어 요소를 지우면 정확히 `fullContentDigest(G0)`가 다시 나오는지 단언합니다.
- 두 픽스처를 키 순서를 바꾸고 공백을 넣어 다시 직렬화 ⇒ 다이제스트 **그대로**(`SEMANTICS-R.md` R-INV-4를 이어받음).

픽스처는 `oracle.json`과 함께 `examples/revision-v2/` 아래에 있습니다. 단위 테스트가 `test/revision-fixture.test.ts`가 `loop-revision/1` 픽스처를 지키는 방식으로 그것들의 변동을 감시합니다. (위치는 열려 있음 — §R2-12 R2-D2.)

---

## R2-5. 검증 순서 — v1 다이제스트 검증, 그다음 끌어올리기

`SEMANTICS-M.md §M8.1c`(M-INV-11)를 공식화합니다. 리비전이나 제안 파일을 받은 읽는 쪽은 어떤 `project` 페이로드든 신뢰하는 것으로 다루기 **전에** 다음을 해야 합니다(MUST):

1. **쪽마다, 그 쪽 자신의 그래프에서 §R2-1 판정식을 실행합니다.**
   - **리비전** 파일은 쪽이 하나입니다: 최상위 `nodes` / `edges`.
   - **제안** 파일은 둘입니다: 최상위의 제안 그래프, **그리고** `project.base.content`. 각각 따로 분류합니다.
2. **각 쪽의 다이제스트를 판정식이 그 쪽에 고른 투영으로 검증합니다:**
   - 그 쪽이 **v1 내용** → 저장된 다이제스트(리비전 자신의 그래프는 `project.contentDigest`; `project.base.content`는 `base.contentDigest`; 열린 문서는 세션의 `baselineDigest`)를 **`loop-revision/1` 투영**(`SEMANTICS-R.md §R4`)에 대해 검증합니다 — 파일의 작성자(어쩌면 v0.5.x 앱)가 실제로 계산한 다이제스트입니다. **검증이 통과한 뒤에만** 내용을 공통 v2 비교 모델로 끌어올립니다. R2-INV-2에 따라 이는 같은 바이트를 다시 만듭니다.
   - 그 쪽이 **v2 내용** → **v2 투영**으로 바로 검증합니다.
3. **그다음** **두 쪽을 모두 v2 투영으로 나타낸 채** 분류 / diff / 적용합니다(§R2-7).

**금지:** v1 내용인 쪽을 **v2 다이제스트로 바로** 검증하는 것. R2-INV-2에 숨은 틈이 있다면 유효한 v1 파일을 변조된 페이로드로 잘못 분류하게 됩니다(`SEMANTICS-R.md` R-INV-6). 판정식으로 쪽마다 투영을 고르면 R2-INV-2는 *가정된* 성질이 아니라 읽을 때 *검증된* 성질이 됩니다.

*설명 메모 (#642, 2026-12-01):* 코드에서 2단계는 호출 둘입니다. `readRevisionSide`는 v1 쪽을 `loop-revision/1` 투영으로 투영하고, 끌어올리고, 둘이 바이트까지 같은지 단언합니다. 같지 않으면 `InvalidRevisionContentError('R2-INV-2')`를 던지므로, R2-INV-2의 틈은 "변조됨" 판정이 아니라 언제나 오류입니다. 그다음 `readProject`가 저장된 다이제스트를 돌려받은 내용과 비교합니다. 그래서 v1 작성자가 계산한 다이제스트는 v1 투영과 같다고 증명된 바이트에 대해 검사됩니다. `readRevisionSide` 안에서 쓰이지 않던 두 번째 검사(어떤 호출자도 넘기지 않던 `storedDigest` 인자)는 지웠습니다. 위의 순서와 규칙은 바뀌지 않았습니다.

### R2-5.1 형식이 틀리거나 모호한 페이로드

| 상황 | 다루기 |
|---|---|
| 다이제스트가 있지만 판정식이 그 쪽에 고른 투영과 ≠ | `project` 페이로드 **손상**(R-INV-6 / R-INV-10): 그래프(와 `workspace`가 있으면 그것)는 여전히 불러옴; `project`는 **버리고 경고**; 파일은 신뢰하는 리비전 / 제안으로 **결코** Review되거나 Apply되지 않음. |
| `base.content`가 v2 판정식에 걸리고 `base.contentDigest`가 **v2** 투영과 일치 | 손상이 **아님** — v2를 다룰 수 있는 앱이 기준을 작성함. v2로 검증하고 진행. |
| `base.content`가 v1 내용이고 `base.contentDigest`가 **v1** 투영과 일치 | 보통 경로 — v1로 검증하고, 끌어올리고, 진행. |
| §R2-1.1 **구조 관문**에 실패하는 `parameter` / `register` 노드(숫자가 아닌 `value`, 유한하지 않은 `value`, 문자열이 아니거나 파싱할 수 없는 `expr`, 객체가 아닌 `data`) | **`payload-invalid`** — 어떤 v2 투영도 시도하기 **전에** 돌려줌(§R2-1). `project`를 버리고 경고; 그래프는 여전히 불러옴(R-INV-10). 문서는 v2로 분류된 뒤 실패한 것으로 다뤄지지 **않음**. |
| 모르는 `node.data.kind`(v1 종류도 아니고 `parameter` / `register`도 아님) | 이 앱은 그 파일의 투영을 계산할 수 없음 — **짐작하지 말고**, 조용히 다이제스트에 끌고 들어가지도 **말 것**. `project` 읽기를 **그래프만 + 경고**로 낮춤; 그래프는 여전히 불러옴. (R2-D5.) |
| 그 밖에는 알려진 종류에 붙은 **모르는 `data` 키** | `SEMANTICS-R.md §R4.2`가 이미 목록에 없는 `data` 키를 빼는 것과 똑같이 정규 투영에서 뺌 — 다이제스트에 없고 어떤 변경 항목도 그것을 나르지 않음; `serialize()`는 여전히 메모리에서 그것을 왕복시킴. (R2-D5.) |
| 파일 자신의 그래프는 v2 내용인데 앱이 **v1만 다루는** 빌드 | 이미 `§R4.4`가 덮음 — `project` 읽기는 그래프만 + 경고로 낮아짐; `loop-revision/2`가 더하는 것은 없음. |
| `project.contentDigest`가 **없음**(선택 필드, `SEMANTICS-R.md §R1` / R10.4) | 바뀌지 않음: 파일 자신의 그래프에 대해 실행할 무결성 검사가 없음; 기준선 다이제스트는 판정식이 고른 투영에서 불러온 그래프의 `fullContentDigest`. |

형식이 틀린 어떤 `project` 페이로드도 그래프 — 또는 유효한 `workspace` — 를 가져오는 것을 막을 수 없습니다(R-INV-10, R2-INV-9로 이어받음).

---

## R2-6. `dirty`, diff, Apply에서의 참고용 필드

`advisory` 필드는 **완전한 리비전 내용**입니다. 그것을 `engine` 필드와 가르는 유일한 것은 `summary.engineAffecting`을 켜지 않는다는 점입니다.

### R2-6.1 `dirty`

방식은 바뀌지 않습니다 — `dirty = fullContentDigest(current) !== baselineDigest`(`SEMANTICS-R.md §R2`). `min` / `max` / `step` / `unit` / `format` / `resourceType`이 투영 **안에** 있으므로(§R2-2), 그중 하나를 편집하면 `dirty`가 켜지고, 다음 `Export → Project revision`은 `parentId` = 이전 것인 새 `revisionId`를 발급합니다 — 지금 `label`을 편집할 때와 똑같습니다.

### R2-6.2 전체 diff (`computeRevisionDiff`)

- 양쪽에 있는 요소의 참고용 필드 변경은 **`advisory`** 태그의 `changed` 필드 변경 항목 `{ field, base, proposed }`입니다.
- 더하거나 지운 `parameter` / `register`는 `added` / `removed` 요소이며, 그 필드별 태그 때문에 `value` / `expr`을 통해 엔진에 영향을 줍니다.
- `resourceType`**만** 바꾸는 요소는 `advisory` 태그이며 `engineAffecting`을 켜지 **않습니다**. `advisoryAffecting`은 켭니다.

### R2-6.3 제안 전체 Apply

제안 그래프를 참고용 필드까지 **그대로** 채택합니다(`SEMANTICS-R.md §R7.2`). 분류(`exact` / `divergent` / `unknown ancestry`)는 **v2 투영**에서 계산한 3방향 검사(§R7A.3)의 `nConf`를 쓰므로, 참고용 필드의 충돌(예: 양쪽에서 `min`을 서로 다른 값으로 바꿈)도 `nConf`에 들어가며 분류를 `divergent`로 만들 수 있습니다. 확인 정책은 바뀌지 않습니다: 그것을 건너뛰는 것은 `exact`뿐입니다.

대상이 v2 내용이고 제안 그래프가 같은 모델 레이어 요소를 나르지 **않으면**, 전체 Apply는 그것들을 지웁니다. 확인은 §R2-7.1의 손실 보고를 담아야 합니다(MUST).

### R2-6.4 변경 항목별(선택) Apply

- 참고용 필드 변경 항목은 **따로 고를 수 있으며**, 여느 `change` 변경 항목처럼 필드 단위로 적용됩니다.
- 참고용 필드의 충돌은 `base` / `proposed` / `yours`를 드러내고 한 항목씩 해결합니다(R-INV-13). 아무것도 자동으로 해결하지 않습니다. 참고용 충돌은 `nConf`에 들어갑니다(구조적 `blockedBy` 충돌이 `nConf`에 들어간다는 Slice-2 규칙과 일관됨).
- 참고용 변경만 고른 선택 Apply도 여전히 새 리비전 **하나**, 실행 취소 항목 **하나**, `simulationRev` **+1**입니다 — Apply의 원자성(R-INV-8)은 엔진에 영향을 주는 무언가가 바뀌었는지에 달려 있지 **않습니다**.
- 적용된 결과는 여전히 Slice 2의 GraphDoc 전체 `validateResultGraph` 검사(종류 / 필드 일치, 끝점 존재, 유한한 숫자, 정규화 멱등성)를 통과합니다. 무효한 선택은 어떤 변경보다도 먼저 구체적인 이유 목록과 함께 막힙니다.
- UI는 *"참고용 변경만"* 빠른 선택 묶음을 제공할 수 있습니다(**may**). 적용된 결과는 여전히 `validateResultGraph`를 통과해야 합니다. (슬라이스와 함께 낼지 나중에 낼지 — §R2-12 R2-D3.)

---

## R2-7. 양방향 v1 ↔ v2 비교와 Apply

§R2-5의 쪽별 검증 뒤에는 **두 쪽 모두 v2 투영으로 나타내며**, 분류 / 3방향 diff / Apply는 `SEMANTICS-R.md §R7 / §R7A`와 정확히 똑같이 실행됩니다 — 버전 불일치에 대한 **"거부" 갈래는 없습니다**. 유일한 거부는 여전히 `§R7A.1`의 `projectId`가 다른 경우의 관문입니다.

| # | 제안 기준 | 제안 내용 | 대상 | 동작 |
|---|---|---|---|---|
| 1 | v1 | v1 | v1 | 지금의 `loop-revision/1`과 같음. 모든 쪽의 v2 투영 ≡ v1 투영 ≡ 같은 바이트 / 다이제스트(R2-INV-2). |
| 2 | v1 | v1 | **v2** | 대상에 제안이 언급하지 않는 모델 레이어가 있음. diff는 공유 부분을 보통의 v1↔v1 diff로 보여 주고, 대상의 `parameter` / `register` / 유형이 붙은 요소는 **대상에만 있음**(대상에 있고, 기준과 제안에는 없음). **제안 전체 Apply는 제안 그래프를 그대로 채택하므로 대상의 모델 레이어를 버림** — 비-`exact` 전체 적용 확인(`§R7A.4`) 뒤에서만 허용되며, 그 확인은 계산한 **§R2-7.1 손실 보고**를 담아야 함(MUST). **변경 항목별 Apply는 언급되지 않은 대상 요소를 결코 지우지 않으므로**(`§R7.2`: 거절했거나 없는 변경 항목은 대상을 그대로 둠), 선택 Apply는 대상의 모델 레이어를 바이트 그대로 보존함. |
| 3 | v1 | **v2** | v1 | 제안이 모델 레이어를 *더함*. `base.content`는 v1(v1로 검증); 제안 쪽은 v2(v2로 검증). diff는 `add` 변경 항목을 보여 줌 — `parameter.value` / `register.expr`은 `engine` 태그, `resourceType`은 `advisory` 태그. 전체 Apply는 그것들을 채택하고, 변경 항목별 Apply는 고른 것만 더함. 고른 `register` `add`의 `expr`이 결과 대상에 없는 id를 참조하면 **그래도 적용**되고, 모델은 그것을 `invalid`로 표시함(`M_REG_UNKNOWN_REF`, `SEMANTICS-M.md §M5`) — 치명적이지 않으며, 실행은 막히지 않고, Review / 인스펙터는 `M_REG_*` 코드를 보여 줌. |
| 4 | **v2** | **v2** | **v2** | v2 투영 위의 완전한 3방향; `engine`과 `advisory` 필드 모두 diff할 수 있고 `nConf`에 들어감. |

모든 조합에서 비교 모델은 하나의 v2 투영입니다. v1 쪽은 "모델 레이어가 빈 v2"이며, 그 v2 다이제스트는 v1 다이제스트와 같습니다(R2-INV-2).

### R2-7.1 버전을 넘는 전체 Apply의 손실 보고

**결과가 대상에 있는 모델 레이어 내용을 버리게 될** **제안 전체 Apply** 전에, 읽는 쪽은 — 대상과 제안 그래프의 v2 투영에서 — 다음을 계산하고, 확인 대화상자(`§R7A.4`)는 그것을 보여 줍니다:

- **`paramRegistersRemoved`** — 대상에 있고 제안 그래프에는 (`id`로 보아) **없는** `data.kind ∈ { parameter, register }` 노드의 수;
- **`resourceTypesRemoved`** — 대상 투영에는 비어 있지 않은 `resourceType`이 있는데 (같은 `id`의) 제안 투영에는 **없거나**(지워짐) **다른 값**인(덮어씀) `pool` / `resource` 연결 요소의 수 — *지워짐*과 *바뀜* 하위 수로 보고;
- 고정된 경고 줄: *"This proposal does not include the model layer. Applying the whole proposal removes N Parameters/Registers and M resource-type tags from your graph that the proposal doesn't carry. Undo reverts it."* (정확한 문구는 구현 문자열이며, 위의 세 양은 필수입니다).

두 수가 **모두** `0`이면 보고는 뺍니다(전체 Apply는 여전히 보통의 비-`exact` 확인을 보여 줌). 수들은 두 v2 투영의 **순수 함수**입니다 — 결정론적이고, 엔진이 없고, 순서에 기대지 않습니다. **변경 항목별 Apply**는 이 보고를 결코 일으키지 않습니다: 고른 변경 항목이 없는 요소는 지울 수 없기 때문입니다(§R2-INV-7).

`SEMANTICS-M.md §M8.2`를 다시 적습니다. `loop-workspace/1` 파일은 GraphDoc을 **그대로** 담으므로, `parameter` / `register` / `resourceType`은 **새 워크스페이스 필드 없이** 함께 실려 갑니다. `loop-workspace/2`는 `loop-revision/2`가 작성하지 **않습니다**:

- **`SimState`** — 레지스터는 아무것도 저장하지 않습니다(필요할 때 다시 계산, `SEMANTICS-M.md §M3`). 파라미터는 `SimState`가 아니라 그래프 데이터입니다. 자원 유형은 작용하지 않습니다. `SimState` 모양 변경 없음; 검증된 시뮬레이션 스냅숏은 바이트 그대로입니다.
- **복원 계약** — 워크스페이스를 불러오면 GraphDoc(모델 레이어 포함)은 보통대로 불러옵니다. 레지스터는 복원된 스냅숏에서 다시 계산하며, 결코 저장하거나 복원하지 않습니다. 복원 계약 변경 없음.
- **의미 다이제스트 (`SEMANTICS-W.md §W3.1`)** — 저장된 몬테카를로 결과를 그래프에 묶으며, 시뮬레이션이 계산하는 것을 바꾸는 모든 것을 덮어야 합니다. `loop-model/1`에서는 **어떤 엔진 페이즈도 파라미터나 레지스터를 읽지 않으므로**, `parameter.value` 변경은 MC 결과를 바꾸지 않고 `loop-model/1`에서는 의미 다이제스트에 들어갈 필요가 없습니다. §W3.1을 정규 투영의 `fullContentDigest`로 계산한다면, 그 투영은 그저 §R2-1 판정식에 따른 v1 **또는** v2 투영입니다 — 새 명세 버전이 아니라 `loop-workspace/1`에 대한 **설명 정오표**입니다. (메모로 낼지 접어 넣을지 — §R2-12 R2-D5.)
- **자동 저장** — 자동 저장된 문서는 `workspace` 페이로드 옆에 `project` 헤더를 가질 수 있습니다. 자동 저장은 여전히 `base.content`나 `workspace` 페이로드를 **결코** 저장하지 않습니다(`SEMANTICS-R.md §R2.1`, 바뀌지 않음).

`loop-workspace/2`는 **엔진 식 개정으로 미룹니다**: 파라미터의 `value`가 실제 엔진 입력이 되면, *그때* 그것은 의미 다이제스트에 들어가야 하고 시뮬레이션 스냅숏 / 복원 이야기를 다시 봅니다.

---

## R2-INV. 불변 조건

| # | 불변 조건 |
|---|---|
| **R2-INV-1** | §R2-1 버전 판정식은 순수한 구문 판정(`data.kind` + 정규화된 `resourceType`만)이며 **정규화된 유효한 GraphDoc**(`normalizeGraph()` + `loop-model/1` 방어적 읽기 뒤)에서 실행합니다. **날 JSON에서도**, **저장된 헤더에서도 결코** 아닙니다. **그래프마다**, 그리고 제안의 **쪽마다** 평가합니다. 정규화 중에 지워진 필드(예: 비었거나 상한을 넘는 `resourceType`)는 문서를 v2로 만들지 않습니다. §R2-1.1 구조 관문에 실패하는 `parameter` / `register`는 어떤 v2 투영보다도 **먼저** `project` 페이로드를 `payload-invalid`로 만듭니다. |
| **R2-INV-2** | 보수적 확장: §R2-1을 통과하지 못하는 모든 정규화된 그래프에 대해 `canonicalContent`는 `loop-revision/1` 투영과 **바이트까지 같은** 출력을 내므로, `fullContentDigest`는 어느 읽기로든 같습니다. §R2-4 골든 벡터가 테스트 때 그것을 증명하며, 그 v1 기준 다이제스트는 **출시된 `loop-revision/1` 구현이 만드는 값에 고정**되어 있습니다(R2-D2). |
| **R2-INV-3** | 검증 순서: 투영은 판정식으로 **쪽마다** 고릅니다. v1 쪽의 저장된 다이제스트는 내용을 공통 v2 모델로 끌어올리기 **전에** **v1** 투영에 대해 검증합니다. v1 쪽을 v2 다이제스트로 바로 검증하는 것은 **금지**입니다. |
| **R2-INV-4** | `advisory` 필드는 완전한 리비전 내용입니다 — 편집하면 `dirty`가 켜지고, 내보낼 때 새 `revisionId`를 발급하고, 자신의 diff 변경 항목을 만들고, 그 충돌은 `nConf`에 들어갑니다 — 그러나 `summary.engineAffecting`은 **결코** 켜지 않습니다. |
| **R2-INV-5** | Apply의 원자성(`SEMANTICS-R.md` R-INV-8)은 바뀐 것의 `engine` / `advisory` / `cosmetic` 구성과 상관없이 성립합니다: `loadDoc()` 한 번, `simulationRev` 한 번 증가, 0단계에서 일시정지, 실행 취소 항목 하나, 파일 쓰기 없음. 참고용 변경만의 Apply도 예외가 아닙니다. |
| **R2-INV-6** | 버전 불일치의 "거부" 갈래는 없습니다. 적용할 때의 유일한 거부는 `§R7A.1`의 `projectId`가 다른 경우의 관문입니다. 같은 프로젝트의 모든 v1 / v2 조합은 하나의 공통 v2 투영 아래에서 비교합니다. |
| **R2-INV-7** | **대상에만 있는** 모델 레이어를 버리게 될 제안 전체 Apply는 비-`exact` 전체 적용 확인(`§R7A.4`) 뒤에서**만** 허용되며, 그 확인은 계산한 **§R2-7.1 손실 보고** — `paramRegistersRemoved`, `resourceTypesRemoved`(지워짐 + 바뀜), 고정된 경고 줄 — 를 담아야 합니다(MUST). 변경 항목별 Apply는 고른 변경 항목이 없는 대상 요소를 결코 더하거나, 지우거나, 고치지 않으므로, 그 보고를 결코 일으키지 않습니다. |
| **R2-INV-8** | `loop-workspace/1`은 올리지 않습니다: `SimState` 변경 없음, 복원 계약 변경 없음; 그 §W3.1 다이제스트는, 투영 기반이라면, 정오표로서 §R2-1 판정식을 따릅니다. `loop-workspace/2`는 파라미터의 `value`가 엔진 입력이 될 때를 기다립니다. **정오표 (issue #409, 2026-10-30):** 그 값은 `loop-model/2`에서 엔진 입력이 되었습니다. §W3.1 투영은 이제 v2에서만, 정오표로서 그것을 나르며, 여전히 `loop-workspace/2`는 없습니다. |
| **R2-INV-9** | 형식이 틀렸거나, 종류를 모르거나, 유한하지 않거나, 버전이 어긋난 어떤 `project` 페이로드도 그래프(또는 유효한 `workspace`)를 가져오는 것을 막을 수 없습니다(`SEMANTICS-R.md` R-INV-10을 이어받음). 그런 페이로드는 경고와 함께 버리며 결코 Review되거나 Apply되지 않습니다. |
| **R2-INV-10** | **v2 → v1 결과는 허용됩니다.** Apply는 버전을 이유로 결코 거부하지 않습니다(R2-INV-6). 결과 리비전 자신의 버전은 **결과 그래프에서 다시 추론합니다**(§R2-1) — 결과에 모델 레이어를 남기지 않는 선택 Apply는 `loop-revision/1` 내용을 만들고(그 `fullContentDigest`는 v1 투영으로 계산하며, R2-INV-2에 따라 같음), 모델 레이어를 들이거나 유지하는 것은 v2 내용을 만듭니다. 어느 쪽이든 결과는 보통의 새 리비전입니다(`SEMANTICS-R.md §R7.1`). |
| **R2-INV-11** | **모르는 `data.kind`**(v1 종류도 아니고 `parameter` / `register`도 아님)는 결코 투영되거나, 다이제스트되거나, 변경 항목에 실리지 않습니다: `project` 읽기는 **그래프만 + 경고**로 낮아지고 그래프는 여전히 불러옵니다. 알려진 종류에 붙은 **모르는 `data` 키**는 `SEMANTICS-R.md §R4.2`가 이미 목록에 없는 키를 빼는 것과 똑같이 정규 투영에서 뺍니다. |

---

## R2-12. 결정 — 동결 때 확정

모든 항목은 **결정됨** 또는 **미룸 — `loop-revision/2` 밖**입니다. 여기에 기울어진 채로 남은 것은 없습니다.

| # | 질문 | 해결 |
|---|---|---|
| **R2-D1** | 참고용 변경 항목에 대한 `summary` 하위 수 | **결정됨.** `RevisionDiff.summary`에 **`advisoryAffecting: boolean`**이 생김 — 어떤 변경 항목이든 `advisory` 태그일 때, 그리고 그때만 `true`. `engineAffecting`과 **따로임**: 참고용만의 충돌은 `nConf`에 들어가지만(분류를 `divergent`로 밀 수 있음) `engineAffecting`은 **결코** 켜지 않음. 전송 / 다이제스트 영향 없음 — `summary`는 투영된 내용이 아니라 계산된 보기. |
| **R2-D2** | 골든 벡터 픽스처 위치 + v1 기준 다이제스트 | **결정됨.** 픽스처는 **`examples/revision-v2/`**(`G0.json`, `G1.json`, `oracle.json`); 변동 감시는 **`test/revision-v2-fixture.test.ts`**, `test/revision-fixture.test.ts`를 본뜸. `G0` 기준 문자열**과** 그 `fullContentDigest`는 출시된 `loop-revision/1` 구현이 `G0`에 대해 만드는 값에 **고정**됨(그 코드 경로에서 한 번 잡은 것이며, v2 투영으로 다시 계산한 것이 아님); 테스트는 v2 투영이 그것들을 바이트까지 다시 만드는지 단언함(R2-INV-2). |
| **R2-D3** | Review의 *"참고용 변경만"* 빠른 선택 묶음 | **미룸 — `loop-revision/2` 밖.** 명세는 그런 묶음을 허용함; 모델 언어 슬라이스와 함께 낼지 나중에 낼지는 구현/UX 판단. 그것이 만드는 결과는 여전히 `validateResultGraph`와 §R2-6.4 원자성 규칙을 통과해야 함(MUST). |
| **R2-D4** | 대상에만 있는 모델 레이어를 대체하는 전체 Apply의 Review UI 문구 | **결정됨**(계약) **+ 미룸**(정확한 문자열). 확인은 **§R2-7.1 손실 보고** — `paramRegistersRemoved`, `resourceTypesRemoved`(지워짐 + 바뀜 하위 수), 그리고 모델 레이어가 제안에 없어 지워진다고 말하는 경고 줄 — 를 계산해 보여 줘야 함(MUST). 그 줄의 정확한 문구는 구현 문자열이며, 세 양과 경고는 필수. |
| **R2-D5** | 모르는 미래 `NodeKind` / `data` 필드 — 보존할지 거부할지; 그리고 §W3.1 설명이 어디에 놓일지 | **결정됨.** *(a)* **모르는 `data.kind`**는 **신뢰하는 리비전 내용으로서 거부**됨: 투영을 짐작하지 않고, 다이제스트나 변경 항목에 아무것도 싣지 않으며, `project` 읽기는 **그래프만 + 경고**로 낮아지고, 그래프는 여전히 불러옴(R2-INV-11). *(b)* 알려진 종류에 붙은 **모르는 `data` 키**는 정규 투영에서 **조용히 뺌** — `SEMANTICS-R.md §R4.2`가 목록에 없는 키를 다루는 기존 방식과 같음 — 그래서 다이제스트나 diff에는 결코 들어가지 않고, `serialize()`는 여전히 메모리에서 그것을 왕복시킴. *(c)* `loop-workspace/1 §W3.1`의 "투영은 §R2-1 판정식을 따른다" 설명은 이 명세에 접어 넣지 않고 **따로 선 `loop-workspace/1` 정오표 메모**로 냄; 어느 쪽이든 동작 영향은 없음. |

**본문에서 함께 확정한 것**(인용한 불변 조건을 보세요): 버전 추론은 **정규화된 내용만 읽고, 저장된 헤더는 결코 읽지 않습니다**(R2-INV-1); **v2 → v1 Apply 결과는 허용되며**, 새 리비전의 버전은 **결과 그래프**에서 다시 추론합니다(R2-INV-10); **참고용만의** 충돌은 `nConf`에 들어가지만 `engineAffecting`은 아닙니다(R2-INV-4, R2-D1).

이 문서의 그 밖의 모든 규칙은 `SEMANTICS-M.md §M8`(이미 정해짐)의 공식화이며, 여기서 다시 열지 **않습니다**.

---

## R2-13. 합격 벡터 (테스트 바탕 — 구현 때 채움)

1. **골든 벡터, v1 픽스처** — `canonicalJson(canonicalContent(G0))`가 저장된 v1 기준과 바이트까지 같음; `fullContentDigest(G0)`가 저장된 v1 다이제스트와 같음; 키 순서 바꾸기 + 공백 넣기는 둘 다 바꾸지 않음.
2. **골든 벡터, v2 픽스처** — `G0`와 공유하는 모든 요소가 `canonicalContent(G1)` 안에서 바이트까지 같게 투영됨; 새 `parameter` / `register` / `resourceType` 행이 §R2-2 필드 순서로 나타남; `G1`에서 모델 레이어를 지우면 `fullContentDigest(G0)`가 다시 나옴.
3. **읽을 때 버리기** — `step: 0`, `min: 5`, `max: 1`, `unit: "   "`, `value: 7`인 `parameter`는 정확히 `{ kind, label, value: 7 }`로 투영됨(`null` 없음, `""` 없음); 그 다이제스트는 손으로 계산한 기준과 일치; 인스펙터 알림이 버린 힌트 하나하나를 기록함.
4. **참고용 `dirty`** — 변경됨 상태가 아닌 v2 리비전을 열고 풀의 `resourceType`을 `"Gold"`에서 `"gold"`로 바꿈 ⇒ `dirty === true`, `advisory` 태그의 `changed` 변경 항목 하나, `summary.engineAffecting === false`, `summary.advisoryAffecting === true`; `Export → Project revision`은 새 `revisionId`를 발급함.
5. **참고용 충돌** — 기준 `min: 0`, 대상 `min: 2`, 제안 `min: 5` ⇒ 변경 항목별 보기는 `base` / `proposed` / `yours`를 보여 주고, `nConf ≥ 1`, 분류 `divergent`; 어느 쪽으로 해결하든 고른 값만 적용되고 다른 필드는 그대로.
6. **v1 제안 → v2 대상, 전체 Apply** — 대상에 `register`가 있음; 비-`exact` 확인이 뜨고 모델 레이어 손실을 밝힘; Apply 뒤 `register`는 사라짐; 실행 취소 한 번이 그것을 복원함(그래프 **와** 프로젝트 헤더).
7. **v1 제안 → v2 대상, 변경 항목별 Apply** — 같은 준비; 관련 없는 노드 변경 항목 하나만 고르면 결과에서 대상의 `register`는 바이트까지 그대로.
8. **v2 제안이 매달린 `register`를 더함** — 제안의 `register.expr`이 없는 id를 참조함; 그 `add`의 선택 Apply는 성공하고, 모델은 그것을 `invalid`로 표시하며(`M_REG_UNKNOWN_REF`), 단계 / 재생 / 초기화는 계속 작동하고, Review / 인스펙터는 `M_REG_*` 코드를 보여 줌.
9. **형식이 틀린 모델 내용** — `project.base.content`에 `data.kind: "widget"`이 있음 ⇒ `project`는 버리고 경고, 그래프는 여전히 가져옴, Review는 제공하지 않음.
10. **금지 경로 지킴** — 정당한 v1 제안 파일에 대해, 검증 경로는 v1 쪽의 v1 다이제스트를 계산하고 v2 다이제스트를 먼저 계산하는 일은 결코 없음(계측이나 코드 리뷰 벡터로 단언).
11. **Apply에서의 보수적 확장** — v2 코드 경로로 v1 제안을 v1 대상에 적용하면 `loop-revision/1` 구현과 같은 바이트 / `revisionId` 계보가 나옴(회귀 동등성).
12. **구조 관문** — `base.content`에 `value: {}`(또는 `expr: 42`)인 `parameter`가 있는 제안은 어떤 v2 투영보다도 *먼저* **`payload-invalid`**로 거부됨; 그래프는 여전히 가져옴; Review는 제공하지 않음.
13. **지워진 `resourceType`은 버전을 올리지 않음** — `resourceType`을 `"   "`(공백)으로 고친 v2 풀은 유형 없음으로 정규화됨; 그것이 그래프의 유일한 모델 레이어 표시였다면 그래프는 이제 `loop-revision/1` 내용이고 그 `fullContentDigest`는 v1 투영 값과 같음.
14. **손실 보고** — 레지스터 2개와 유형이 붙은 요소 3개가 있는 대상에 v1 제안을 전체 적용하면, 어떤 변경보다도 먼저 `paramRegistersRemoved: 2`, 합이 3인 `resourceTypesRemoved`, 경고 줄이 드러남.
15. **v2 → v1 결과** — v2 제안에서 모델이 아닌 변경 항목 하나만 v1 대상에 선택 적용하면 `loop-revision/1` 내용이 나옴; 새 리비전의 `fullContentDigest`는 v1 투영 값이고, 나중에 그것에서 `Make a proposal`을 하면 v1 `base`가 나옴.

---

## R2-14. 이것이 이어지는 순서

1. `docs/visual-language.md` — 파라미터 / 레지스터의 생김새(**병합됨**, PR #35).
2. `loop-expr/1` + `loop-model/1` — **동결**(`SEMANTICS-X.md`, `SEMANTICS-M.md`).
3. **이 문서 — `loop-revision/2`** — **동결**(개정 2); PR #36으로 병합.
4. 구현 전 PR 둘의 병합 커밋 CI를 확인하고, 그다음 `chore/open-0.6.0-dev`.
5. 구현 슬라이스: **모델 언어 → 캔버스 시각 새로 고침**. 시나리오 비교는 **확정된 v0.6.0 범위 밖**입니다 — 자신의 명세/설계 PR과, 새로 고침 뒤의 별도 진행 결정이 필요합니다.
