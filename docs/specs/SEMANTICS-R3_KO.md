> **번역 안내.** 이 문서는 [`SEMANTICS-R3.md`](SEMANTICS-R3.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-R3.md`
> - 번역 기준 커밋: `c2057258c6982f6b91b3de22fb172d7ccc134865` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
>
> **읽기 전에.** 이 문서는 `loop-revision/3`입니다. [`SEMANTICS-R2.md`](SEMANTICS-R2.md)([한국어판](SEMANTICS-R2_KO.md))의 투영을 연결의 경로 의도(`route`, `waypoints`)까지 넓힙니다. 경로를 *그리는* 방법은 `docs/edge-routing.md`에 있고, 이 문서는 파일에 무엇이 남는지만 정합니다. 이후 [`SEMANTICS-R10.md`](SEMANTICS-R10.md)가 `route: "straight"`를 더했으므로, §R3-1.1 표에서 "그 밖의 값"으로 버려지는 값에 지금은 `"straight"`가 들어가지 않습니다. 화면에서 `route: "orthogonal"`은 인스펙터의 경로 ‘직교’, 웨이포인트는 ‘꺾임점’, "Reset route"는 ‘자동으로 되돌리기’, `take theirs` / `keep mine`은 ‘상대 것 사용’ / ‘내 것 유지’로 보입니다.

# 프로젝트 리비전 / 제안 — 연결 경로 확장

```
Spec ID: loop-revision/3
Status:  Frozen
```

**동결 (2026-08-30, 개정 2).** 이 문서는 연결 경로 구현(Slice 1 = `route` 모드 + 자동 경로; Slice 2 = 수동 웨이포인트 UI)의 고정된 목표입니다. 이후의 동작 변경은 새 문서의 새 명세 id(`loop-revision/4`)가 되며, `loop-revision/1 → /2 → /3`과 똑같습니다. 이 파일은 이제 오타 / 설명 문장 수정만 받습니다. §R3-D가 확정된 결정 R3-D1…R3-D7을 기록합니다. 개정 2는 동결 전의 경계 넷을 접어 넣었습니다: 쪽별 v2/v3 구별 + 자신의 투영으로 먼저 검증하는 순서와 v2↔v3 합격 벡터 넷(§R3-5); `state` 연결의 정규 행에서 `resourceType`을 **뺌**(§R3-2.1); "바이트 그대로"를 정규 바이트 / 손실 없는 값으로 좁힘(§R3-7, R3-INV-9); 격리 뒤의 `contentDigest` / 프로젝트 헤더 규칙(§R3-5.2).

`SEMANTICS-R2.md`(`loop-revision/2`, 동결)를 넓혀, 정규 리비전 투영, 그 다이제스트, 3방향 diff, Apply가 `docs/edge-routing.md`가 들인 **연결 경로의 사용자 의도 필드** — `edge.data.route`와 `edge.data.waypoints` — 도 덮게 합니다. *접근 방식*은 그 설계 문서(ER-D2, §ER6)에서 정해졌습니다. 이 문서는 그것을 전송 수준에서 공식화하며, §R3-D의 경계를 닫는 것 말고는 새 설계를 들이지 않습니다. 경로 구현(Slice 1 = 모드 + 자동 경로; Slice 2 = 웨이포인트 UI)의 고정된 목표입니다.

**`loop-revision/1`이나 `/2`의 동작은 바뀌지 않습니다.** 연결에 경로 의도가 없는 그래프(§R3-1)는 정규 투영, 다이제스트, diff, Apply가 오늘의 `loop-revision/2`와 **바이트까지 같습니다**(R3-INV-2). 전송 수단은 파일, 그리고 파일뿐입니다. 모든 규칙은 손에 든 파일과 열린 문서만으로 계산할 수 있습니다.

**`loop-workspace/1`은 올리지 않습니다**(§R3-8, R3-INV-8) — 경로는 `SimState`, 복원 계약, 의미 다이제스트에 아무것도 더하지 않습니다.

**계산된 경로는 결코 전송 내용이 아닙니다.** 직교 경로(`d`), 그 꺾임과 모서리 점, `routeClass`, `routeMapKey` / 라우터 캐시, `ROUTER_VERSION`은 **그릴 때만** 쓰이며, 어떤 투영, 다이제스트, diff, 파일, 공유 링크, 워크스페이스 페이로드에도 나타나지 **않습니다**(§R3-9). 사용자의 *의도* — 어떤 모드인지, 그리고 고정한 점이 있으면 그 점 — 만 저장합니다.

`SEMANTICS.md`, `SEMANTICS-B1.md`/`-B2.md`, `SEMANTICS-S.md`/`-S2.md`, `SEMANTICS-X.md`, `SEMANTICS-M.md`, `SEMANTICS-U.md`는 영향을 받지 않습니다. `docs/visual-language.md` §VL6과 `docs/edge-routing.md`는 *그리기*를 설명하며, 이 파일은 *전송 계약*만 고정합니다.

---

## R3-0. 범위

**`loop-revision/2`에 더하는 것:**

- **전송 수준의 버전 판정식**(§R3-1): 어떤 연결이든 기본값이 아닌 `route` / `waypoints`를 나를 때, 그리고 그때만 그래프의 내용은 `loop-revision/3`입니다 — **정규화된 내용에서 추론하며, 헤더에 결코 저장하지 않습니다**;
- **넓힌 연결 투영**(§R3-2): `EDGE_FIELDS_BY_KIND` 끝에 붙는 새 키 둘, `route` 그다음 `waypoints`, `resource`와 `state` 연결 **둘 다**에, 기본값이 아닐 때만, 고정된 순서로; `waypoints` 점 목록의 고정된 정규 형태;
- 경로 페이로드의 **방어적 읽기**(§R3-1.1) — 잘못된 `route` / `waypoints`는 **연결의 의미 필드를 건드리지 않고** 격리합니다;
- **`route` / `waypoints`는 `cosmetic`**(§R3-3) — `engine` / `advisory` 옆의 기존 태그; 투영되고 diff할 수 있지만, `engineAffecting`도 `advisoryAffecting`도 **결코** 아닙니다;
- **보수적 확장 보장**과 그 **골든 벡터**(§R3-4): v2 내용 그래프의 v3 다이제스트는 그 v2 다이제스트와 같습니다;
- **검증 순서** — v1/v2 쪽을 자신의 투영으로 검증하고, 그다음 공통 v3 모델로 끌어올림(§R3-5);
- `dirty` / 전체 diff / 전체 + 변경 항목별 Apply / 실행 취소에서의 **경로 필드 동작**(§R3-6);
- **왕복 보존 범위** — 유효한 경로 **값**은 손실 없이 나르고, 첫 쓰기 뒤의 정규 바이트는 안정적이며, 임의의 입력 바이트는 *아님*(§R3-7, R3-INV-9);
- 명시적인 **"워크스페이스는 v1에 머문다"** 메모(§R3-8);
- 명시적인 **투영하지 않는 것** 목록(§R3-9).

**바뀌지 않는 것:** `SEMANTICS-R.md §R4.1` 정규화(유한한 숫자, `-0 → 0`, **반올림 없음**, 정확한 UTF-8 문자열, 없음과 명시 기본값), §R4.3 `canonicalJson`(고정 키 순서, 공백 없음, id로 정렬된 배열), §R4.4 `fullContentDigest`, §R7 Apply 방식, §R7A 분류, §R8 작성자 신뢰, §R10 가져오기 경로 나누기, R-INV-1…R-INV-13, 그리고 여기서 다시 적지 않은 `loop-revision/2`의 모든 규칙과 불변 조건(R2-INV-1…R2-INV-11).

**범위 밖:** 경로 알고리즘, 그 상수, 캐시 키, 그려진 `d` — 모두 `docs/edge-routing.md`에 있으며 어느 것도 전송 내용이 아닙니다; 연결 경로가 아닌 것의 직교 배치(노드 재배치 없음); *명시적으로* 저장된 `route: "bezier"`(기본값은 필드가 없는 것입니다 — §R3-1 / ER-D16 — 그것을 바꾸는 것은 별도 개정입니다).

---

## R3-1. 버전 추론 — 전송 수준의 판정식

`normalizeGraph()`와 §R3-1.1 방어적 읽기 **뒤에**, **정규화된 유효한 GraphDoc**에서 실행합니다 — 날 JSON에서도, 저장된 헤더에서도 결코 아닙니다. `loop-revision/1 → /2` 판정식(R2-INV-1)과 똑같이 **그래프마다**, 그리고 제안의 **쪽마다** 평가합니다.

> 그래프의 내용은 정규화 뒤에 **어떤** 연결이든 `data.route === "orthogonal"`**이거나** 비어 있지 않은 `data.waypoints` 배열을 가질 때, 그리고 그때만 **`loop-revision/3`**입니다. 그 밖에는 `loop-revision/2`가 말하는 것(v1 또는 v2)입니다.

- 없음으로 정규화되는 `route`(명시적인 `"bezier"` — §R3-1.1)는 그래프를 v3로 만들지 **않습니다**.
- 빈 `waypoints: []`는 없음으로 정규화되며 그래프를 v3로 만들지 **않습니다**.
- `route`가 `"orthogonal"`이 아닌 연결에 있는 `waypoints`는 읽을 때 **버리며**(§R3-1.1) 셈에 넣지 않습니다.
- 판정식은 `/2`와 단조 관계입니다: v3 그래프는 `loop-revision/2`의 뜻으로도 v2-또는-v1입니다. 셋은 하나의 비교 모델로 끌어올려집니다(§R3-5).

### R3-1.1 경로 페이로드의 방어적 읽기 (`§ER4-DR`)

연결의 **경로 페이로드**는 쌍(`data.route`, `data.waypoints`)입니다. 투영과 판정식 **전에** 방어적으로 읽습니다:

| 입력 | 결과 |
|---|---|
| `route` 없음 | 베지어 — 정규. |
| `route === "bezier"` | **없음으로 정규화.** 작성기는 그것을 결코 출력하지 않습니다(R3-INV-1). 그것을 받은 읽는 쪽은 버립니다. |
| `route === "orthogonal"` | 유지. |
| `route`가 그 밖의 값(숫자, `null`, `"Orthogonal"`, …) | **경로 페이로드 전체를 버림**(`route` → 없음, `waypoints` → 버림) + 가져오기 경고 하나. |
| `waypoints` 없음 / `[]` | 없음. `[]`는 없음으로 정규화. |
| `waypoints`가 있고 **그리고** `route !== "orthogonal"` | `waypoints` **버림** + 경고 하나. |
| `waypoints`가 배열이 아님, 또는 `length > MAX_WAYPOINTS_PER_EDGE` (64) | **경로 페이로드 전체를 버림** + 경고 하나. |
| `waypoints`에 객체가 아닌 항목이 있음, 또는 `x`나 `y`가 `typeof "number"`가 아니거나 `Number.isFinite`가 아닌 항목 | **경로 페이로드 전체를 버림** + 경고 하나. |
| 받아들인 `{ x, y }` | `x`, `y`는 전체 `Number` 정밀도로 **그대로** 유지(`§R4.1`: `-0 → 0`, **반올림 없음**). 중복되거나 한 직선 위에 있는 점도 **유지** — 사용자 의도입니다. |

버리기는 **경로만의 격리**입니다: 연결 자체와 그 `id`, `source`, `target`, `sourceHandle`, `targetHandle`, `kind`, `flow`, `resourceType`, `mode`, `expr`, `delay`, 그 밖의 모든 의미 필드는 **보존되고**, 그래프는 열리며 — `loop-revision/2` §R2-5.1에서 형식이 틀린 모델 노드처럼 — 그런 연결을 담은 `project` 페이로드는 **그래프만 + 경고**로 가며, Review / Apply로는 결코 가지 않습니다. 이는 `loop-model/1 §M1`과 `graphStructureIssues`를 본뜹니다. 경고 목록은 결정론적입니다(연결은 `id` 순서, 버린 페이로드마다 한 줄).

---

## R3-2. 넓힌 정규 투영

`loop-revision/3`은 `SEMANTICS-R2.md §R2-2.2`의 `resource` / `state` 연결 행을 넓힙니다. `§R4`나 `§R2-2`의 그 밖의 것은 움직이지 않습니다.

### R3-2.1 넓힌 연결 행 — 정확한 필드 순서

| 종류 | `data` 필드, **이 순서로** |
|---|---|
| `resource` 연결 | `kind`, `flow`, `resourceType`, **`route`**, **`waypoints`** |
| `state` 연결 | `kind`, `mode`, `expr`, `delay`, **`route`**, **`waypoints`** |

- `resource` 연결 행은 `SEMANTICS-R2.md §R2-2.2`의 순서에 새 키 둘을 덧붙인 것입니다.
- `state` 연결 행은 `SEMANTICS-S2.md`의 동결된 `EDGE_FIELDS_BY_KIND` 순서에 `route`, `waypoints`**만** 덧붙인 것입니다. **`resourceType`은 `state` 연결의 필드가 아닙니다** — `pool`과 `resource` 연결에만 합의된 참고용 내용입니다(`loop-model/1 §M4` / `loop-revision/2 §R2-2.2`). `state` 연결에 `resourceType`을 들이면 경로와 관계없는 새 전송 의미가 되며, 자신의 `loop-model` 개정이 필요합니다. `loop-revision/3`은 그렇게 하지 않습니다.

`route`와 `waypoints`는 연결 `data` 객체의 **마지막 두 키**이며, `route`가 `waypoints` 앞이고, 각각 **기본값이 아닐 때만** 출력합니다:

| 필드 | 출력할 때 | 투영 안의 값 |
|---|---|---|
| `route` | §R3-1.1 뒤에 `=== "orthogonal"` | 문자열 `"orthogonal"` |
| `waypoints` | 비어 있지 않은 배열이 §R3-1.1을 살아남고 **그리고** `route === "orthogonal"` | **전송 순서 그대로, 중복을 지우지 않은** 배열(§R3-2.2) |

기본 연결(`route` 없음, `waypoints` 없음)은 두 키 **모두** 출력하지 않습니다 — 그 투영된 `data` 객체는 `loop-revision/2` 투영과 바이트까지 같습니다(R3-INV-2). `"route": "bezier"`도, `"waypoints": []`도, `null`도 결코 아닙니다.

### R3-2.2 `waypoints` 정규 형태

- 값은 **저장된 순서**의 JSON 배열이며, 웨이포인트마다 원소 하나입니다. 정렬하지 **않고**, 중복을 지우지 **않고**, 한 직선 위의 점을 합치지 **않습니다** — 그것들은 이끌어 낸 경로에 대한 *그리기* 단계(`docs/edge-routing.md` §ER3.5)이며, 전송 내용에는 결코 하지 않습니다.
- 각 원소는 그 순서의 키를 가진 객체 `{ "x": <n>, "y": <n> }`입니다.
- `<n>`은 `canonicalJson`의 기존 숫자 규칙으로 씁니다 — `§R4.1`(`-0 → 0`, 반올림 없음) 뒤에 유한한 float64의 `String(n)` 그대로. 그래서 웨이포인트 좌표는 `Import → Export`를 **바이트까지 같게** 왕복합니다.
- `MAX_WAYPOINTS_PER_EDGE`(64)는 읽을 때 적용합니다(§R3-1.1). 투영이 실행될 때쯤 모든 `waypoints` 배열은 유한한 점 `1..64`개입니다.

### R3-2.3 그 밖의 것은 바뀌지 않습니다

`node(n)` / `edge(e)` 모양, `position`(`norm`, 반올림 없음), id로 정렬된 `nodes` / `edges` 배열, `canonicalJson`(고정 키 순서 — 새 키 둘은 위의 자리에 들어감), 그리고 `fullContentDigest = SHA-256(UTF-8(canonicalJson(canonicalContent(doc))))`은 모두 `SEMANTICS-R.md §R4` / `SEMANTICS-R2.md §R2-2.3`대로입니다.

`canonicalContent`는 **하나**입니다. 경로 의도가 없는 그래프를 받으면 `loop-revision/2` 바이트를 출력하고(R3-INV-2), v3 내용 그래프를 받으면 공유하는 모든 요소에 대해 그 바이트를, 거기에 의도를 나르는 연결에 끝 키 둘을 더해 출력합니다.

---

## R3-3. 필드 태그 — `route` / `waypoints`는 `cosmetic`

`loop-revision/2 §R2-3`은 `engine` / `cosmetic` / `advisory`를 정의합니다. 경로 의도는 **순수한 겉모습**입니다 — 모델이 계산하거나 보여 주는 어떤 값도 바꾸지 않습니다 — 그래서 `label`, `position`과 함께 `cosmetic`입니다:

| 필드 | 태그 | 투영과 diff에 있는가? | `engineAffecting`을 켜는가? | `advisoryAffecting`을 켜는가? |
|---|---|---|---|---|
| `edge.data.route` | `cosmetic` | 예 | **아니요** | **아니요** |
| `edge.data.waypoints` | `cosmetic` | 예 | **아니요** | **아니요** |

- `route` / `waypoints` 편집은 완전한 리비전 내용입니다: `dirty`를 켜고, 내보낼 때 새 `revisionId`를 발급하고, `changed` 필드 diff 변경 항목을 만들고, 그 충돌은 `nConf`에 들어갑니다 — `loop-revision/1`에서 `label` 이름 바꾸기나 노드 이동과 똑같습니다.
- `summary.engineAffecting`도 `summary.advisoryAffecting`도 **결코** 켜지 않습니다. 변경이 `route` / `waypoints`뿐인 `RevisionDiff`는 `summary.empty`가 *아니고*, 엔진에도 참고용에도 영향을 주지 않으며, Review UI는 그것을 **"경로"** / *"겉모습"* 변경으로 표시합니다.
- **연결**을 더하거나 지우는 것은 `loop-revision/1`에서 이미 `engine`에 영향을 줍니다(연결은 엔진 구조). 새 연결에 `route` / `waypoints`를 실어도 그 분류는 바뀌지 않습니다.

---

## R3-4. 보수적 확장과 골든 벡터

**R3-INV-2 — 보수적 확장.** **§R3-1을 통과하지 못하는**(어떤 연결도 `route: "orthogonal"`이나 비어 있지 않은 `waypoints`가 없는) 정규화된 그래프에 `canonicalContent`를 실행하면: 출력은 같은 그래프의 `loop-revision/2` 투영과 **바이트까지 같으므로**, `fullContentDigest`는 어느 읽기로든 같습니다. 코드베이스에 경로 기능을 더해도 기존 파일의 다이제스트는 움직이지 **않습니다**.

**골든 벡터.** `examples/revision-v3/` + `test/revision-v3-fixture.test.ts`(R3-D3), `examples/revision-v2/`를 본뜸:

- **RG0** — v2 내용 그래프(`parameter` 하나, `register` 하나, `resourceType` 하나, 경로 의도 없음). `digest_v3(RG0) === digest_v2(RG0)`이고, 둘 다 출시된 `loop-revision/2` 구현이 만드는 값과 같으며(**고정**), `isModelLayerContent` / v3 판정식이 그것이 v3가 **아니라는** 데 동의하는지 단언합니다.
- **RG1** — RG0에서 연결 **하나**를 `route: "orthogonal"`로 하고, 다른 연결 **하나**에 점 3개의 `waypoints`를 준 것. 단언: **v3**로 추론됨; `digest_v3(RG1) !== digest_v2(RG1)`; 바뀐 두 연결의 투영된 `data`는 정확히 끝 키들을 순서대로 얻음(점마다 `{x, y}`); 그 밖의 모든 요소의 바이트는 RG0와 같음; `computeRevisionDiff(RG0, RG1)` = `changed` 변경 항목 둘(`data.route`, `data.waypoints`), 둘 다 `cosmetic`, `engineAffecting: false`, `advisoryAffecting: false`, `empty: false`.
- **RG2 — v2 → v3 → v2 다이제스트 복귀.** RG1에서 `route` 연결을 베지어로 되돌리고(두 키 지움) `waypoints` 연결을 비운 것. RG2가 v3 판정식을 통과하지 못하고 `digest_v3(RG2) === digest_v2(RG2) === digest_v2(RG0)`인지 단언합니다 — 기본값으로의 왕복은 **정확하며**(ER-D16 / R3-D5), `computeRevisionDiff(RG1, RG2)`는 키를 지우는 `changed` 변경 항목 둘입니다.
- **RG3 — 형식이 틀린 `proposed`.** **제안 내용**이 깨진 페이로드(항목 65개의 `waypoints`, `NaN` 좌표, `route: 3`, `route`가 없는 `waypoints`)를 나르는 제안 파일. 단언: 깨진 페이로드는 모두 격리되고, 연결마다 경고 하나가 `id` 오름차순으로 나오고, 연결 + 모든 의미 필드는 살아남고, 그 뒤 제안 쪽은 v2로 추론되며(v3로 살아남은 것이 없음), 그 `contentDigest`는 **격리된** GraphDoc에 대해 검증됨; 어긋나면 제안 전체를 버림(그래프만 + 경고).
- **RG4 — 형식이 틀린 `base`.** 같은 제안이지만 깨진 곳이 `base.content`. `base.content`는 **따로** 검증되고(§R3-5.2), 그 실패는 제안 페이로드 **전체**를 버리는지 단언합니다 — 부분 신뢰는 없습니다.
- **RG5 — 네 가지 v2 ↔ v3 조합(§R3-5.3 RV-1…RV-4)**을 `computeThreeWay` / `buildSelectiveApply` / `validateResultGraph`로 다시 실행: v3 제안의 v2 기준(경로 변경 항목이 적용되고, 엔진 필드는 건드리지 않음); v2 제안의 v3 기준(경로 변경 항목이 키를 지우고, 다이제스트가 돌아옴); `waypoints` 순서 바꾸기가 `nConf`에 들어가는 v3↔v3 완전한 3방향; `loop-revision/2`와 다를 것 없는 v2↔v2.
- **RG6 — `loop-workspace/1` 왕복**(§R3-8): RG1을 진행시키고, 워크스페이스 페이로드를 만들고, `readWorkspace`; `workspace.simulation` 키 집합이 그대로이고, `route` / `waypoints`를 **담지 않으며**, 풀 상태 + 단계가 복원되고, 그래프의 `route` / `waypoints`가 담긴 GraphDoc에서 온전히 나오는지 단언합니다.

`loop-revision/2 §R2-4`처럼, 모든 v2 기준 다이제스트는 **출시된 `loop-revision/2` 구현이 만드는 값에 고정**되어 있으므로, 어느 투영이든 변동하면 픽스처가 실패합니다.

---

## R3-5. 쪽별 구별과 검증 순서

아래 순서는 `loop-revision/2 §R2-5` / R2-INV-3에 세 번째 버전을 더한 것입니다. 모든 단계는 **쪽마다**입니다 — 그래프, 리비전 파일, 그리고 제안의 `base.content`와 제안 내용 각각이 모두 "쪽"입니다.

### R3-5.1 순서가 있는 처리 과정

1. 쪽의 그래프를 **정규화**합니다(`SEMANTICS-R.md §R4.1` + `normalizeGraph()`).
2. 모든 `parameter` / `register`(`loop-revision/2 §R2-1.1`) **와** 모든 연결의 경로 페이로드(§R3-1.1)를 **방어적으로 읽습니다**. 잘못된 경로 페이로드는 여기서 **격리됩니다** — `route` / `waypoints`는 사라지고, 연결과 그 의미 필드는 온전합니다.
3. *2단계의 결과*에서 판정식으로 **버전을 추론합니다**:
   - **살아남은** `route: "orthogonal"`이나 비어 있지 않은 `waypoints`가 있는 연결이 하나라도 있음 ⇒ **v3**;
   - 아니면 `loop-revision/2 §R2-1`이 **v2**인지 **v1**인지 정합니다.
   2단계에서 격리된 경로 페이로드는 필드를 **남기지 않으므로**, 유일한 "v3 신호"가 깨진 페이로드였던 파일은 **v2**(또는 v1)로 추론됩니다.
4. **저장된 다이제스트를 원래 버전의 투영에 대해 검증합니다:**
   - **v1** 쪽 → `{ modelLayer: false }` 문자 그대로의 v1 투영;
   - **v2** 쪽 → v2 투영;
   - **v3** 쪽 → v3 투영.
   v1이나 v2 쪽을 **v3 투영 / 다이제스트로 바로 검증하는 것은 금지**입니다 — 숨은 틈이 있으면 유효한 이전 파일을 변조된 것으로 잘못 표시하게 됩니다(R-INV-6을 이어받음).
5. 검증된 내용을 공통 **v3 비교 모델**로 **끌어올립니다** — 쪽이 나르지 않은 끝 키 `route` / `waypoints`를 *기본값*(없음)으로 더합니다. R3-INV-2 / R2-INV-2에 따라 이는 v3가 아닌 쪽에 대해 바이트까지 같은 출력을 다시 만듭니다. 구현은 그것을 가정하지 않고 **단언합니다**.

버전 불일치의 "거부" 갈래는 **없습니다**(R2-INV-6): 같은 프로젝트의 모든 v1 / v2 / v3 조합은 하나의 공통 v3 투영 아래에서 비교합니다. 적용할 때의 유일한 거부는 여전히 `§R7A.1`의 `projectId`가 다른 경우의 관문입니다.

### R3-5.2 격리 뒤의 `contentDigest`와 프로젝트 헤더

2단계가 경로 페이로드를 격리한 뒤, 4단계는 **정규화되고 격리된** GraphDoc에 대해 검증합니다:

- **유효한 `loop-revision/3` 파일에서 `contentDigest`는 필수입니다**(`loop-revision/2`에서처럼 — `SEMANTICS-R.md §R10` / `R-INV`). 정규화된(격리 뒤) GraphDoc의 `fullContentDigest`와 맞지 **않는** `contentDigest`를 나르는 `project` / `proposal` 페이로드 ⇒ **`project` / `proposal` 페이로드 전체를 버리고, 그래프는 그래프만 + 경고로 열립니다.** 이는 기존 `loop-revision/*`의 변조 대응이며, 경로 격리가 그것을 약하게 하지 않습니다.
- **`contentDigest`가 없는 옛 파일**(초기 `loop-revision/1`의 선택적 다이제스트 파일)은 기존 `loop-revision/1` 대우를 유지합니다 — 헤더는 읽지만 내용은 그 명세의 규칙대로 검증 없이 신뢰합니다. 그런 파일이 경로 페이로드도 나르면 정의상 깨끗한 v1 파일이 아닙니다. 경로 페이로드를 격리한 뒤에는 이제 그것인 v1-선택적-다이제스트 파일로 다룹니다(헤더 유지, 검증 없음). `loop-revision/2`나 `/3` 파일은 다이제스트를 반드시 날라야 하므로, 이는 정말로 오래된 입력에만 적용됩니다.

> **번역 주 (2026-12-16).** 지금 코드는 "필수"를 모든 다이제스트에 적용하지 않습니다. 지금의 작성기로 만든 v2 / v3 / v5 / v8 내용 파일(`examples/revision-v2/G1`, `revision-v3/RG1`, `revision-v5/SG1`, `revision-v8/DG1`의 그래프)에서 필드 하나만 지우고 가져오기 경로(`routeImport`)로 읽어 확인한 결과입니다:
>
> - 리비전 파일의 `project.contentDigest`를 지우면 네 버전 모두 경고 없이 리비전으로 열리고, 프로젝트 헤더도 유지됩니다(다이제스트를 둔 대조군과 같음). `readProject`(`src/model/revision.ts`)가 다이제스트를 **있을 때만** 검사하므로, 내용은 검증 없이 받아들여집니다.
> - 제안 파일 자신의 `project.contentDigest`를 지워도 네 버전 모두 제안으로 읽힙니다.
> - 제안의 `base.contentDigest`를 지우면 네 버전 모두 제안 전체를 버리고 "this proposal's base snapshot is missing or inconsistent" 경고를 냅니다.
>
> 이 확인은 저장소 밖의 임시 테스트로 했고, 이 동작을 고정한 저장소 테스트는 찾지 못했습니다(다이제스트를 지우는 기존 테스트 `src/model/revision.test.ts`의 "no contentDigest"와 `test/revision-legacy-v0.10.0-fixture.test.ts`는 v1 파일만 씁니다). [`SEMANTICS-R.md`](SEMANTICS-R.md) §R10 3단계는 `contentDigest`를 선택적 무결성 필드로 적습니다.

- **제안은 `base.content`와 제안 내용을 위의 1–4단계로 따로 검증합니다.** 어느 하나라도 자신의 다이제스트에 실패하면 제안 페이로드 **전체**를 버립니다(그래프만 + 경고). 부분 신뢰는 결코 만들지 않습니다.
- **경고는 결정론적입니다** — 격리된 연결마다 연결 `id` 오름차순으로 한 줄, 그다음 다이제스트 불일치 줄(있으면), 그다음 `loop-revision/2 §R2-5.1`의 줄.

### R3-5.3 네 가지 v2 ↔ v3 조합 — 합격 벡터

`loop-revision/2 §R2-7`을 본떠 고정합니다. "기준" = 제안이 작성된 고정된 기준; "대상" = 받는 사람의 열린 문서.

| # | 기준 | 제안 / 대상 | 결과 |
|---|---|---|---|
| **RV-1** | v2 | v2 | 지금의 `loop-revision/2`와 같음. 각 쪽의 v3 투영 ≡ 그 v2 투영 ≡ 같은 바이트 / 다이제스트(R3-INV-2). `route` / `waypoints` 변경 항목 없음. |
| **RV-2** | v2 | **v3** (제안이 경로를 더함) | `base.content`는 v2 → v2로 검증; 제안은 v3 → v3로 검증. diff는 `changed` 변경 항목 `data.route` / `data.waypoints`를 보여 주며, **`cosmetic`** 태그, `engineAffecting: false`, `advisoryAffecting: false`, `empty: false`. 전체 Apply는 그것들을 채택; 변경 항목별 Apply는 고른 경로 변경 항목만 적용. 그것들을 적용해도 엔진 필드는 건드리지 **않음**. |
| **RV-3** | **v3** | v2 (제안 / 대상이 베지어로 돌아감) | v3 기준, v2 다른 쪽으로 검증. diff는 `route` / `waypoints`를 지우는 `changed` 변경 항목을 보여 줌(`base` = 그 값, `proposed` = 없음). 전체 Apply는 **§R3-1을 통과하지 못하는** 그래프를 만들며, 그 요소들의 다이제스트는 **정확히** v2 값으로 돌아옴(ER-D16). |
| **RV-4** | **v3** | **v3** | v3 투영 위의 완전한 3방향; `route` / `waypoints`는 `label`처럼 diff되고 `nConf`에 들어감; `engine` / `advisory` / `cosmetic` 필드 모두 diff할 수 있음. |

모든 조합에서 "v2 파일"은 "경로 페이로드가 모두 격리된 v3 파일"도 덮습니다 — 2단계 뒤에 그것은 v2 파일*이며*, 그 v3 다이제스트는 v2 다이제스트와 같습니다(R3-INV-2).

---

## R3-6. `dirty`, diff, Apply에서의 `route` / `waypoints`

`route` / `waypoints`는 완전한 리비전 내용(`cosmetic`)입니다. 그것들을 `engine` 필드와 가르는 유일한 것은 `engineAffecting`도 `advisoryAffecting`도 켜지 않는다는 점입니다.

### R3-6.1 `dirty`

`route`를 설정하거나 지우는 것, 또는 `waypoints`의 어떤 변경(더하기 / 옮기기 / 지우기 / 순서 바꾸기 / 비우기)이든 `dirty`를 켜고, 내보낼 때 새 `revisionId`를 발급합니다 — `label`을 편집하거나 노드를 끄는 것과 같습니다.

### R3-6.2 전체 diff (`computeRevisionDiff`)

- 양쪽에 있는 연결의 `route` / `waypoints` 변경은 **`cosmetic`** 태그의 `changed` 필드 변경 항목 `{ field, base, proposed }`입니다. `field`는 `data.route`나 `data.waypoints`입니다.
- `waypoints`의 `base` / `proposed` 값은 **정규 배열**(§R3-2.2)입니다 — 그것들을 비교하는 diff는 순서가 있는 점 목록에 대한 배열 같음 검사입니다. 순서 바꾸기나 점 하나 옮기기는 `changed` 변경 항목입니다.
- `route` / `waypoints`**만** 바꾸는 연결은 `engineAffecting`도 `advisoryAffecting`도 켜지 않습니다. `summary.changed`에는 세고, `empty: false`입니다.

### R3-6.3 제안 전체 Apply

제안 그래프를 **그대로** 채택합니다(`SEMANTICS-R.md §R7.2`). 경로 키는 `label` / `position`처럼 함께 실려 갑니다. Apply의 원자성은 바뀌지 않습니다: `loadDoc()` 한 번, `simulationRev` 한 번 증가, 0단계에서 일시정지, 실행 취소 항목 하나, 파일 쓰기 없음(R2-INV-5).

`exact`(§R7A)는 **대상의 `revisionId` / `contentDigest`가 제안의 고정된 `base`와 일치하는지**로 정합니다 — diff 변경 항목이 어떤 필드 태그를 나르는지로 정하는 것이 **아닙니다**(R3-D5). 받는 사람이 여전히 정확히 고정된 기준에 있는 경로만의 제안은 `exact`로 분류되고 확인을 건너뜁니다. 받는 사람이 갈라졌으면(어떤 로컬 편집이든 — 경로든 아니든) 다른 제안처럼 `divergent` / `unknown ancestry`이고 확인합니다.

### R3-6.4 변경 항목별(선택) Apply

- 같은 연결의 `data.route` 변경 항목과 `data.waypoints` 변경 항목은 **따로 고를 수 있으며**, 보통의 필드 고르기(`take theirs` / `keep mine`)로 적용됩니다.
- `data.waypoints` 변경 항목을 고르면 그 연결의 **순서가 있는 배열 전체**를 고른 쪽의 배열로 바꿉니다 — 점별 병합은 없습니다(배열은 `expr` 텍스트처럼 값 하나입니다).
- `route` / `waypoints`의 충돌(기준 ≠ 내 것 ≠ 제안)은 `base` / `proposed` / `yours`를 드러내고 다른 것처럼 필드별로 해결하며, `nConf`에 들어갑니다.
- 경로만의 선택 Apply도 여전히 새 리비전 **하나**, 실행 취소 항목 **하나**, 0단계에서 일시정지입니다.
- UI는 *"경로 변경만"* 빠른 선택 묶음을 제공할 수 있습니다(**may**). 전송 계약은 그것을 요구하지 않습니다.

### R3-6.5 실행 취소

사용자의 경로 동작 하나하나가 실행 취소 항목 **하나**입니다: `route` 설정 / 지우기; 웨이포인트 더하기; 웨이포인트 옮기기(노드 이동처럼 끌기마다 합침); 웨이포인트 지우기; "Reset route"(`waypoints`를 지우고 `route`는 유지). 실행 취소는 정확한 이전 `route` / `waypoints` 값을 복원합니다.

---

## R3-7. 왕복 보존 범위

계약은 **유효하고 정규화된 경로 값의 손실 없는 보존**과, 첫 정규 쓰기 뒤의 **정규 바이트 안정성**입니다 — "원래 입력 JSON 바이트"가 아닙니다. 임의의 입력은 읽을 때 정규화되므로(키 순서, 명시적인 `route: "bezier"`, `-0 → 0`, 길 잃은 `waypoints`, 빈 `waypoints: []`), 그 *원래 바이트*는 보존할 수 없고 약속하지도 않습니다.

정확히는:

1. **값의 무손실.** `route: "orthogonal"`과 받아들인 모든 `waypoints` 점(순서, 전체 `Number` 정밀도, 중복, 한 직선 위의 점)은 아래의 모든 전송을 **손실이나 순서 바뀜 없이** 살아남습니다.
2. **정규 바이트 안정성.** 그래프가 한 번 `serialize`로 직렬화되거나 / `canonicalContent`로 투영되면, `load → re-serialise`(또는 `project → re-project`)는 **바이트까지 같은** 출력을 냅니다. 멱등한 고정점은 작성자의 원래 텍스트가 아니라 정규 형태입니다.
3. 다음의 원래 바이트는 **보장하지 않습니다**: 명시적 기본값(`route: "bezier"`는 없음으로 정규화), 빈 `waypoints: []`(없음으로 정규화), 격리된 나쁜 페이로드(버림 — §R3-1.1), 손으로 고친 파일의 정규가 아닌 키 순서 / 공백.
4. **워크스페이스**는 경로 값을 **담긴 GraphDoc 안에서만** 보존합니다 — `workspace` 페이로드 자체는 경로 필드를 나르지 않습니다.

| 전송 | 유효한 경로 값이 보존되는가? | 참고 |
|---|---|---|
| **그래프 JSON** (`Export ▾ → Graph JSON` → 가져오기) | **예** (값; 첫 쓰기 뒤의 정규 바이트) | 연결의 끝 키 둘은 바뀌지 않고 직렬화 / 역직렬화됨; 기본 연결은 둘 다 출력하지 않음. |
| **공유 링크** (`#g1=` — `loop-share/1`) | **예** | 공유 페이로드는 같은 정규 GraphDoc; 경로를 바꾼 연결은 복사-열기를 살아남음. |
| **프로젝트 리비전** (`Export ▾ → Project revision`) | **예**, 그리고 `contentDigest` 안에 | `route` / `waypoints`는 `cosmetic` 리비전 내용 — 투영되고, 다이제스트되고, diff됨(§R3-2 / §R3-6). |
| **제안** (`Make a proposal`) | **예** | `base.content`와 제안 내용은 각각 v3 투영을 거쳐 경로 키를 나름(따로 검증 — §R3-5.2); diff는 `cosmetic` 변경 항목을 보여 줌. |
| **워크스페이스** (`Export ▾ → Workspace JSON` → 가져오기) | **예**, 담긴 GraphDoc에서만 | `route` / `waypoints`는 `flow` / `resourceType`과 똑같이 파일의 `edges`에서 옴; `loop-workspace/1`은 바뀌지 않음(§R3-8). 진행시킨 뒤 다시 가져온 워크스페이스는 `S(t)` + 그래프(경로 값 온전)를 복원; `d`는 복원된 배치에서 다시 계산. |

**읽을 때 격리된**(§R3-1.1) 경로 페이로드의 연결은 **기본(베지어) 연결**로 왕복합니다 — 나쁜 페이로드는 다시 출력하지 않습니다. 이것이 의도한 유일한 손실 사례입니다.

---

## R3-8. 워크스페이스는 `loop-workspace/1`에 머문다

경로는 `SimState`, 복원 계약, 워크스페이스 의미 다이제스트에 아무것도 더하지 않습니다 — 어떤 시드, 단계, 풀 값, 트리거 큐, 시리즈 항목도 경로에 기대지 않습니다. `loop-workspace/1`은 올리지 **않습니다**(R3-INV-8). R3 작업은 왕복 픽스처로 이를 다시 확인합니다(모델 레이어가 `test/model-verification.test.ts`의 `workspaceRoundTrip`에서 받은 것과 같은 검사): `workspace.simulation` 키 집합은 그대로이고 `route` / `waypoints`를 언급하지 않습니다; `route` / `waypoints`는 GraphDoc에서 옵니다; 실행 상태가 복원됩니다; `d`는 다시 계산됩니다.

---

## R3-9. 명시적으로 **투영하지 않는** 것

다음 어느 것도 전송 내용이 아닙니다 — 투영도, 다이제스트도, diff도, 파일도, 공유 링크도, 워크스페이스 페이로드도 아닙니다:

- 계산된 직교 **경로**(`d`), 그 선분, 꺾임, 모서리 점;
- **`routeClass`**(`orthogonal` / `self-loop` / `same-side` / `fallback-lz` / `degenerate`)와 그 `data-route-class` DOM 속성;
- 라우터 **캐시** — `routeMapKey`, `Map<edgeId, {d, hitD, routeClass}>`, 모든 메모;
- **`ROUTER_VERSION`**과 라우터 상수(`ROUTE_PAD`, `ROUTE_STUB`, …);
- `edge-interaction` **클릭 판정 경로** `d`.

따라서 이것들 가운데 무엇이 바뀌어도(예: 계산된 모든 경로의 모양을 바꾸는 앞으로의 `ROUTER_VERSION` 올림) **어떤** 다이제스트도 움직이지 않고 **어떤** diff도 만들지 않습니다 — 같은 파일이 다르게 그려질 뿐이며, 이것이 바로 `docs/edge-routing.md`의 동작을 바꾸지 않는 태도입니다.

*설명 메모 (#639, 2026-12-01):* `ROUTER_VERSION` 상수는 v1 라우터 진입점과 함께 코드에서 지워졌고, v1에만 있던 분류(`self-loop`, `same-side`, `fallback-lz`)는 더 이상 만들어지지 않습니다. 위의 규칙은 바뀌지 않습니다: 어떤 라우터 상수, 경로 분류, 계산된 경로도 전송 내용이 아닙니다.

---

## R3-INV. 불변 조건

| id | 불변 조건 |
|---|---|
| **R3-INV-1** | 작성기(`serialize`와 투영)는 `route: "bezier"`, 빈 `waypoints: []`, 두 키의 `null`, `PATH_DECIMALS`로 반올림한 `waypoints` 좌표를 **결코** 출력하지 않습니다. 기본 연결의 직렬화 + 투영된 `data`는 그 `loop-revision/2` 형태와 바이트까지 같습니다. |
| **R3-INV-2** | 보수적 확장: §R3-1을 통과하지 못하는 모든 정규화된 그래프에 대해 `canonicalContent`는 `loop-revision/2` 투영과 **바이트까지 같은** 출력을 내므로, `fullContentDigest`는 어느 읽기로든 같습니다. §R3-4 골든(RG0 / RG2)이 그것을 증명하며, 그 v2 기준 다이제스트는 출시된 `loop-revision/2` 값에 **고정**되어 있습니다. |
| **R3-INV-3** | §R3-1 판정식은 순수한 구문 판정(정규화 뒤의 `data.route` + `data.waypoints`)이며, **정규화된 유효한 GraphDoc**에서, 날 JSON에서도 저장된 헤더에서도 결코 아니게, **그래프마다**, **쪽마다** 실행합니다. 명시적인 `route: "bezier"`나 빈 `waypoints`는 없음으로 정규화되며 그래프를 v3로 만들지 않습니다. |
| **R3-INV-4** | 검증 순서: 쪽은 **자신의** 투영(판정식에 따라 v1 / v2 / v3)에 대해 검증하고, **그다음** 공통 v3 모델로 끌어올립니다. v3가 아닌 쪽에서 끌어올리기가 바이트까지 같다는 것을 **단언합니다**. 이전 쪽을 v3 다이제스트로 바로 검증하는 것은 금지입니다. 버전 불일치의 거부 갈래는 없습니다. |
| **R3-INV-5** | `route` / `waypoints`는 `cosmetic`입니다: 완전한 리비전 내용(`dirty`를 켜고, `revisionId`를 발급하고, diff되고, `nConf`에 들어감)이지만 `summary.engineAffecting`**도** `summary.advisoryAffecting`**도** 켜지 않습니다. 경로만의 `RevisionDiff`는 `empty`가 아닙니다. |
| **R3-INV-6** | 방어적 읽기(§R3-1.1)는 **경로만의 격리**입니다: 잘못된 `route` / `waypoints`는 결정론적 경고 하나와 함께 버립니다. 연결의 `id`, 끝점, 핸들, 모든 의미 필드(`flow`, `kind`, `mode`, `expr`, `delay`, `resourceType`, …)는 보존되고, 그래프는 열리며, 그런 연결이 있는 `project` 파일은 그래프만 + 경고로 가고, 그 연결이 깨진 채로 Review / Apply되는 일은 결코 없습니다. |
| **R3-INV-7** | Apply의 원자성(R-INV-8 / R2-INV-5)은 경로를 포함한 어떤 `engine` / `advisory` / `cosmetic` 구성에서도 성립합니다: `loadDoc()` 한 번, `simulationRev` 한 번 증가, 0단계에서 일시정지, 실행 취소 항목 하나, 파일 쓰기 없음. |
| **R3-INV-8** | `loop-workspace/1`은 올리지 **않습니다**. 워크스페이스 페이로드는 경로 필드를 나르지 않으며, `route` / `waypoints`는 담긴 GraphDoc 안에만 있습니다. |
| **R3-INV-9** | `waypoints` 좌표는 `§R4.1`(`-0 → 0`, **반올림 없음**) 뒤에 전체 `Number` 정밀도로 **그대로** 저장되고 투영됩니다. **값**은 모든 전송을 손실 없이 왕복하며(§R3-7), 한 번 정규 직렬화되면 `load → re-serialise`는 바이트까지 같습니다. `PATH_DECIMALS` / `COORD_EPS`는 그리기 전용이며 어떤 전송 값도 건드리지 않습니다. 정규가 아닌 원래 입력 바이트(키 순서, 명시적인 `"bezier"`, `[]`, 격리된 페이로드)는 약속하지 **않습니다**. |
| **R3-INV-10** | 계산된 경로(`d`, `routeClass`, 클릭 판정 경로, 캐시, `ROUTER_VERSION`)는 **어떤** 투영, 다이제스트, diff, 파일, 공유 링크, 워크스페이스 페이로드에도 없습니다(§R3-9). |

---

## R3-D. 결정

확정됨(개정 2, 동결 때 접어 넣음).

| id | 결정 |
|---|---|
| **R3-D1** | **기존 `cosmetic` `fieldTag` 토큰을 그대로 다시 씀** — `label` / `position`이 이미 쓰는 것(`loop-revision/1 §R5.2` / `loop-revision/2 §R2-3`). 새 태그 없음. `route` / `waypoints`는 `engineAffecting`도 `advisoryAffecting`도 켜지 않음. |
| **R3-D2** | **`resource` 그리고 `state` 연결에 `route` / `waypoints`** — 두 키를 각 연결의 기존 동결된 필드 순서 뒤에 덧붙임. **`resourceType`은 `state` 연결 행에 더하지 않음**(§R3-2.1); `pool` + `resource` 연결만의 참고용 내용으로 남음. |
| **R3-D3** | **픽스처는 `examples/revision-v3/` + `test/revision-v3-fixture.test.ts`**, `examples/revision-v2/`를 본뜸. 내용은 §R3-4대로. `GEN_ORACLE=1`(또는 저장소의 관례)로 다시 만듦. |
| **R3-D4** | **`{ "x": …, "y": … }`** — 키 순서는 `x` 그다음 `y`, `SEMANTICS-R.md §R4.2`의 `position`과 맞춤. |
| **R3-D5** | **`exact`는 `loop-revision/2`와 다르지 않음** — 대상의 `revisionId` / `contentDigest`가 제안의 고정된 `base`와 일치하는지로 정하며, 변경 항목이 어떤 필드 태그를 나르는지로 정하지 **않음**. 대상이 여전히 정확히 고정된 기준인 경로만의 제안은 **`exact`**로 분류되고 전체 Apply 확인을 건너뜀; 대상이 갈라졌으면 다른 것처럼 `divergent` / `unknown`. 경로만의 규칙은 없음. |
| **R3-D6** | **`waypoints`는 첫날부터 완전히 정해짐.** Slice 1은 `waypoints` 편집기 **없이** `route` 모드 + 자동 직교 경로를 내놓지만, 투영, 다이제스트, diff, 방어적 읽기, 골든 벡터는 모두 `waypoints`를 덮음. Slice 2(웨이포인트 UI)는 전송 변경이 **필요 없음**. |
| **R3-D7** | **`data.waypoints` diff 변경 항목은 배열 전체.** `base` / `proposed`는 순서가 있는 완전한 점 목록; 그 변경 항목의 선택 Apply는 배열 전체를 바꿈(§R3-6.4). 점별 3방향 병합은 없음. |

이 파일은 이제 오타 / 설명 문장 수정만 받습니다. 동작 변경은 `loop-revision/1 → /2 → /3`과 똑같이 새 명세 id(`loop-revision/4`)가 됩니다.
