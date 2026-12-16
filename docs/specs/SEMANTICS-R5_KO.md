> **번역 안내.** 이 문서는 [`SEMANTICS-R5.md`](SEMANTICS-R5.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-R5.md`
> - 번역 기준 커밋: `05257b3c874ff74fbb280a723cdcb6c4e27fae2b` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
>
> **읽기 전에.** 이 문서는 `loop-revision/5`입니다. [`SEMANTICS-R3.md`](SEMANTICS-R3.md)([한국어판](SEMANTICS-R3_KO.md))의 투영에 그래프 수준의 저장된 프레임 블록 `frames`를 더합니다. `loop-revision/4`는 `loop-model/2` 선언이며 [`SEMANTICS-M2.md`](SEMANTICS-M2.md)([한국어판](SEMANTICS-M2_KO.md)) §M2-8에 있습니다. 이후 리비전이 `CanonicalContent`에 키를 더 더했으므로(예: [`SEMANTICS-R8.md`](SEMANTICS-R8.md)의 `dataImports`), §R5-2.1의 키 순서는 이 문서 시점의 순서입니다. 화면에서 프레임은 캔버스의 ‘프레임’이며, 색 id 다섯 개(`slate` … `rose`)는 프레임 색 견본으로 보입니다.

# 프로젝트 리비전 / 제안 — 저장된 프레임 확장

```
Spec ID: loop-revision/5
Status:  Frozen
```

**동결 (2026-09-04).** LGR Slice 5(저장된 그룹 프레임)의 고정된 목표입니다. 이후의 동작 변경은 새 문서의 새 명세 id가 되며, `loop-revision/1 → /2 → /3 → /4`와 똑같습니다. 이 파일은 이제 오타 / 설명 문장 수정만 받습니다. *설계*는 `docs/large-graph-readability-saved-frames.md`(`SF`)이며, 이 문서는 그것을 전송 수준에서 공식화하고 그것을 닫는 것 말고는 새 설계를 들이지 않습니다.

`SEMANTICS-R3.md`(`loop-revision/3`, 동결)를 넓혀, 정규 리비전 투영, 그 다이제스트, 3방향 diff, Apply가 `docs/large-graph-readability-frame-colour.md`(§FC) + Slice 4a/4b가 들인 **그래프 수준의 저장된 프레임 블록** — `GraphDoc.frames` — 도 덮게 합니다. 순수하게 라벨이 붙은 덧씌움입니다: `id`, `label`, `rect`, 선택적 `color`, **소속 없음**(§LGR6.5). `loop-revision/4`(`loop-model/2` 선언)는 이와 직교하며 건드리지 않습니다.

**`loop-revision/1` … `/4`의 동작은 바뀌지 않습니다.** `frames`가 없는(또는 비어 있거나 / 완전히 격리된 `frames`의) 그래프는 정규 투영, 다이제스트, diff, Apply가 Slice 5 전과 **바이트까지 같습니다**(R5-INV-2). 전송 수단은 파일, 그리고 파일뿐입니다.

**`loop-workspace/1`은 올리지 않습니다**(§R5-8) — 저장된 프레임은 `SimState`, 복원 계약, 의미(엔진) 다이제스트에 아무것도 더하지 않습니다.

---

## R5-0. 범위

**`loop-revision/3` / `/4`에 더하는 것:**

- **전송 수준의 버전 판정식**(§R5-1): 정규화 + §R5-1.1 방어적 읽기 뒤에 그래프가 **유효한 `frames` 항목을 1개 이상** 나를 때, 그리고 그때만 그래프의 내용은 `loop-revision/5`입니다 — 내용에서 추론하며, 저장된 헤더가 결코 아닙니다;
- **넓힌 정규 투영**(§R5-2): `CanonicalContent`에 새 **최상위 끝 키** 하나, `frames`, `edges` 뒤 그리고 `loop-model/2`의 `modelSemantics` 구별자 앞에; **비어 있지 않을 때만** 출력; 항목별 고정 필드 순서 `id`, `label`, `rect`(`x, y, w, h`), `color`; `color`는 설정됐을 때만 출력;
- `frames` 블록의 **방어적 읽기**(§R5-1.1) — 나쁜 항목은 **버리고**, 그래프는 유지하며, 어떤 의미 필드도 건드리지 않습니다;
- **`frames`는 `cosmetic`**(§R5-3) — `engine` / `advisory` 옆의 기존 태그; 투영되고 diff할 수 있지만, `engineAffecting`도 `advisoryAffecting`도 **결코** 아닙니다;
- **보수적 확장 보장**과 그 **골든 벡터**(§R5-4): ≤ v4 내용 그래프의 v5 다이제스트는 그 ≤ v4 다이제스트와 같습니다;
- **검증 순서** — v1 … v4 쪽을 자신의 투영으로 검증하고, 그다음 공통 v5 모델로 끌어올림(§R5-5);
- `dirty` / 전체 diff / 전체 + 변경 항목별 Apply / 실행 취소에서의 **`frames` 동작**(§R5-6);
- **왕복 보존 범위** — 유효한 `frames` **값**은 손실 없이 나르고, 첫 쓰기 뒤의 정규 바이트는 안정적(§R5-7);
- 명시적인 **"워크스페이스는 v1에 머문다"** 메모(§R5-8);
- 명시적인 **투영하지 않는 것** 목록(§R5-9).

**바뀌지 않는 것:** `SEMANTICS-R.md §R4.1` 정규화(유한한 숫자, `-0 → 0`, **반올림 없음**, 정확한 문자열, 없음과 기본값), §R4.3 `canonicalJson`(고정 키 순서, 공백 없음, id로 정렬된 배열), §R4.4 `fullContentDigest`, §R7 Apply 방식, §R7A 분류, §R8 작성자 신뢰, §R10 가져오기, 그리고 여기서 다시 적지 않은 이전 `loop-revision/*`의 모든 규칙과 불변 조건.

**범위 밖:** 프레임 그리기 / 이름 바꾸기 / 크기 바꾸기 / 색 UI와 그 실행 취소 단위(`docs/large-graph-readability-saved-frames.md` §SF11 — 편집기 계약이며 전송 내용이 아님); 프레임 *소속* / 묶기 / 자동 배치; 이끌어 낸 **자동(제안된)** 프레임 집합(`autoFrameStore`) — 결코 직렬화되지 않고 결코 리비전의 쪽이 아님.

---

## R5-1. 버전 추론 — 전송 수준의 판정식

`normalizeGraph()`와 §R5-1.1 방어적 읽기 **뒤에**, **정규화된 유효한 GraphDoc**에서 실행합니다 — 날 JSON에서도, 저장된 헤더에서도 결코 아닙니다. **그래프마다**, 그리고 제안의 **쪽마다** 평가합니다.

> 정규화와 §R5-1.1 읽기 뒤에 `frames`가 **살아남은 항목이 1개 이상**인 배열일 때, 그리고 그때만 그래프의 내용은 **`loop-revision/5`**입니다. 그 밖에는 `loop-revision/3` / `/4`가 말하는 것입니다.

- `frames` 없음, `frames: []`, 또는 모든 항목이 §R5-1.1에서 버려진 `frames` 배열 ⇒ **v5 아님** — 그래프는 ≤ v4와 똑같이 투영되고 다이제스트됩니다.
- 판정식은 단조입니다: v5 그래프는 이전의 뜻으로도 ≤ v4입니다. 모두 하나의 비교 모델로 끌어올려집니다(§R5-5).
- v5 그래프는 **또한** `loop-revision/4` 내용일 수 있습니다(`loop-model/2`를 선언함). 두 구별자는 서로 독립이며 둘 다 투영에 나타납니다 — `modelSemantics`(`/4`에서)와 비어 있지 않은 `frames`(`/5`에서).

### R5-1.1 `frames` 블록의 방어적 읽기

`GraphDoc.frames`는 투영과 판정식 **전에** 방어적으로 읽습니다:

| 입력 | 결과 |
|---|---|
| `frames` 없음, 배열이 아님, 또는 `[]` | **프레임 없음.** `[]`는 없음으로 정규화. |
| 항목이 평범한 객체가 아님 | **항목 버림** + 경고 하나. |
| `rect` 없음, 또는 `rect.x / y / w / h` 중 하나가 `typeof "number"`가 아니거나 `Number.isFinite`가 아님 | **항목 버림** + 경고 하나. |
| `rect.w <= 0` 또는 `rect.h <= 0` | **항목 버림** + 경고 하나. |
| 받아들인 `rect` | `x, y, w, h`는 전체 `Number` 정밀도로 **그대로** 유지(`§R4.1`: `-0 → 0`, **반올림 없음**). 범위 제한 없음 — 캔버스 밖의 프레임도 노드 `position`처럼 사용자 의도. |
| `id`가 비어 있지 않은 문자열이고, 이미 유지한 항목들 사이에서 유일 | 그대로 유지. |
| `id`가 없음 / 비어 있음 / 문자열이 아님 / 이미 유지한 id의 중복 | 읽을 때 **파일에서 이끌어 낸** id를 배정; 항목은 그 밖에는 유지. `x`의 중복은 `x_2`, `x_3`, …이 됨; 없거나 / 비어 있거나 / 문자열이 아닌 id는 `frame_<p>`가 되며, `p`는 파일의 `frames` 배열에서 그 항목의 1부터 센 위치이고, 그다음 `frame_<p>_2`, … 이끌어 낸 id는 이것들 가운데 파일의 어떤 프레임도(뒤의 것 포함) 나르지 않고 이번 읽기가 아직 쓰지 않은 첫 번째 것. 그래서 한 파일을 읽을 때마다 같은 id와 같은 투영이 나옴(#619: 시각 기반의 `frame_…`는 읽을 때마다 다른 id와 다이제스트를 냈음). 충돌하는 문자열은 여전히 정체성으로 결코 신뢰하지 않음. |
| `label`이 문자열이 아님 | `String(...)`으로 변환. *(번역 주: 지금 코드의 `readSavedFrames`는 `null`과 없는 `label`을 `"null"`이 아니라 빈 문자열 `""`로 읽습니다. 숫자 같은 그 밖의 값은 `String(...)`으로 바꿉니다.)* |
| `label`이 `SF_LABEL_MAX`(**120** UTF-16 단위)보다 김 | 120으로 자름. |
| `color`가 `"slate" | "sage" | "gold" | "violet" | "rose"` 가운데 하나 | 유지. |
| `color`가 그 밖의 값(또는 없음) | `color` 키를 **생략**; 항목은 남음(중립). |
| 위를 거쳐 살아남은 항목이 `SF_FRAMES_MAX`(**200**)개보다 많음 | 인덱스 199 뒤의 항목(파일 순서)은 **버림** + 경고 하나. |
| 세션 `n` 순번 | **파일에서 결코 읽지 않음.** 불러올 때 살아남은 파일 순서의 1부터 센 인덱스로 다시 이끌어 냄(`SF` §SF6). |

버리기는 **프레임만의 격리**입니다: 모든 노드, 연결, 의미 필드는 건드리지 않고, 그래프는 열리며 — `loop-revision/2` §R2-5.1 / R3-1.1에서처럼 — 그런 블록을 담은 `project` / `proposal` 페이로드는 저장된 `contentDigest`가 격리된 GraphDoc과 더 이상 맞지 않으면 **그래프만 + 경고**로 가고, Review / Apply로는 결코 가지 않습니다. 경고는 결정론적입니다: 버린 항목은 살아남은-그다음-원래 파일 순서로 한 줄씩, 그다음 상한 초과 줄(있으면), 그다음 이전 `loop-revision/*`의 줄.

---

## R5-2. 넓힌 정규 투영

`loop-revision/5`는 `CanonicalContent`에 끝 키 **하나**를 더합니다. `§R4`, `§R2-2`, `§R3-2`의 어떤 것도 움직이지 않습니다.

### R5-2.1 `frames` 키 — 정확한 모양

`CanonicalContent` 키 순서:

```
{ nodes, edges, recommendedRunConfig?, frames?, modelSemantics? }
```

- `frames`는 `recommendedRunConfig` **뒤**, 그리고 `modelSemantics`(`loop-model/2` 구별자, `SEMANTICS-M2.md §M2-8`) **앞**에 놓입니다.
- §R5-1.1을 살아남은 항목이 1개 이상이고 **그리고** 투영이 v5 모델(`modelLayer` 참 — §R5-5 참고)로 실행될 때, 그리고 그때**만** 출력합니다. 문자 그대로의 v1 / v2 투영에서는 **결코** 출력하지 않습니다.
- 값은 **살아남은 파일 순서**의 JSON 배열입니다(읽기가 순서를 정했으며, 투영은 다시 정렬하지 **않습니다** — 프레임 배열에는 자연스러운 키가 없고, 순서는 `waypoints`처럼 사용자 의도입니다, §R3-2.2).
- 각 원소는 이 순서의 키를 가진 객체입니다:

  | 키 | 출력할 때 | 값 |
  |---|---|---|
  | `id` | 항상 | 살아남은 id 문자열(§R5-1.1 참고 — 파일에서 충돌한 id는 읽을 때 바뀌었으며, 투영은 해결된 id를 봄) |
  | `label` | 항상 | 정규화된 문자열(`""` 허용) |
  | `rect` | 항상 | `{ "x": <n>, "y": <n>, "w": <n>, "h": <n> }`, 그 순서의 키, 각 `<n>`은 `canonicalJson`의 숫자 규칙으로(`§R4.1` 뒤 유한한 float64의 `String(n)` 그대로) |
  | `color` | `color`가 팔레트 id 다섯 가운데 하나 | 그 문자열 |

  `color`가 중립 ⇒ 키가 **없음** — 중립 프레임의 투영된 객체는 정확히 `{ id, label, rect }`입니다.

### R5-2.2 그 밖의 것은 바뀌지 않습니다

`node(n)` / `edge(e)` 모양, `position`, id로 정렬된 `nodes` / `edges` 배열, `canonicalJson`(고정 키 순서 — `frames`는 위의 자리에 들어감), 그리고 `fullContentDigest = SHA-256(UTF-8(canonicalJson(canonicalContent(doc))))`은 모두 `SEMANTICS-R.md §R4` / `SEMANTICS-R2.md §R2-2.3` / `SEMANTICS-R3.md §R3-2.3`대로입니다.

`canonicalContent`는 **하나**입니다. 살아남은 `frames`가 없는 그래프를 받으면 ≤ v4 바이트를 출력하고(R5-INV-2), v5 내용 그래프를 받으면 그 바이트에 끝의 `frames` 배열 하나를 더해 출력합니다.

---

## R5-3. 필드 태그 — `frames`는 `cosmetic`

`loop-revision/2 §R2-3`은 `engine` / `cosmetic` / `advisory`를 정의합니다. 저장된 프레임은 라벨이 붙은 덧씌움입니다 — 모델이 계산하거나 보여 주는 어떤 값도 바꾸지 않습니다 — 그래서 `label`, `position`, `route`, `waypoints`와 함께 `cosmetic`입니다:

| 필드 | 태그 | 투영과 diff에 있는가? | `engineAffecting`을 켜는가? | `advisoryAffecting`을 켜는가? |
|---|---|---|---|---|
| `frames` (그래프 수준의 배열 전체) | `cosmetic` | 예 | **아니요** | **아니요** |

- `frames` 편집 — 프레임 더하기, 이름 바꾸기, 크기 바꾸기, 색 바꾸기, 지우기, 또는 `Clear all frames` — 은 완전한 리비전 내용입니다: `dirty`를 켜고, 내보낼 때 새 `revisionId`를 발급하고, diff 변경 항목을 만들며, 그것에 대한 **갈라진 3방향 충돌**은 `nConf`에 셉니다 — `loop-revision/1`에서 `label` 이름 바꾸기와 똑같습니다. `nConf`는 **전체 Apply 전에 해결해야 할 리비전 충돌**의 수이며, 엔진 충돌의 수가 아닙니다(§R5-6 참고).
- `summary.engineAffecting`도 `summary.advisoryAffecting`도 **결코** 켜지 않습니다. 변경이 `frames`뿐인 `RevisionDiff`는 `summary.empty`가 *아니고*, 엔진에도 참고용에도 영향을 주지 않으며, Review UI는 그것을 **"프레임"** / *"겉모습"* 변경으로 표시합니다.
- `frames` 배열은 **최상위 필드 하나**입니다: 그 diff는 가상 요소 `graph`(또는 diff가 `recommendedRunConfig` 부류의 내용에 쓰는 기존 최상위 묶음) 위의 변경 항목 하나이며, `base` = 옛 배열, `proposed` = 새 배열입니다. 항목별 세분화는 UI의 편의이지 전송 규칙이 **아닙니다** — 전송 diff는 투영된 `frames` 배열 전체를 비교합니다.

---

## R5-4. 보수적 확장과 골든 벡터

**R5-INV-2 — 보수적 확장.** **§R5-1을 통과하지 못하는**(살아남은 `frames`가 없는) 정규화된 그래프에 `canonicalContent`를 실행하면: 출력은 같은 그래프의 ≤ v4 투영과 **바이트까지 같으므로**, `fullContentDigest`는 어느 읽기로든 같습니다. 코드베이스에 저장된 프레임을 더해도 기존 파일의 다이제스트는 움직이지 **않습니다**.

**골든 벡터.** `examples/revision-v5/` + `test/revision-v5-fixture.test.ts`, `examples/revision-v3/`를 본뜸:

- **SG0** — ≤ v4 내용 그래프(`loop-model/2`를 선언할 수 있음), **`frames` 없음**. `digest_v5(SG0) === digest_v4(SG0)`이고, 둘 다 출시된 ≤ v4 구현이 만드는 값과 같으며(**고정**), v5 판정식이 그것이 v5가 **아니라는** 데 동의하는지 단언합니다.
- **SG1** — SG0에 `frames` 항목 **둘**(하나는 `color` 있음, 하나는 중립)을 더한 것. 단언: **v5**로 추론됨; `digest_v5(SG1) !== digest_v4(SG1)`; 투영된 `frames` 배열은 §R5-2.1 키 순서로 파일 순서의 정확히 `[{id,label,rect}, {id,label,rect,color}]`; 모든 노드 / 연결 바이트는 SG0와 같음; `computeRevisionDiff(SG0, SG1)` = `frames` 위의 `changed` 변경 항목 **하나**, `cosmetic`, `engineAffecting: false`, `advisoryAffecting: false`, `empty: false`; 엔진 / MC / `R(t)` 다이제스트는 SG0와 같음.
- **SG2 — v4 → v5 → v4 다이제스트 복귀.** SG1에서 모든 프레임을 지운 것(쓸 때 `frames` 키가 사라짐). SG2가 v5 판정식을 통과하지 못하고 `digest_v5(SG2) === digest_v4(SG2) === digest_v4(SG0)`인지 단언합니다; `computeRevisionDiff(SG1, SG2)`는 `frames`를 지우는 `changed` 변경 항목 하나입니다.
- **SG3 — 형식이 틀린 `frames`.** `frames`에 `NaN` `rect.x`, `rect.h: 0`, 알 수 없는 `color`, 숫자 `id`, 중복 `id`, 130자 `label`, 그리고 (두 번째 픽스처에서) 항목 201개를 나르는 파일. 단언: 나쁜 항목은 저마다 §R5-1.1대로 버려지거나 / 정규화되고, 버린 것마다 정해진 순서로 경고 하나, 좋은 항목은 해결된 id + 120자 라벨 + `color` 없음으로 살아남으며, 읽은 뒤 그 쪽은 좋은 항목이 남았을 때, 그리고 그때만 v5로 추론됨; `contentDigest`는 **격리된** GraphDoc에 대해 검증됨; 어긋나면 `project` / `proposal` 전체를 버림(그래프만 + 경고).
- **SG4 — v4 ↔ v5 조합**을 `computeThreeWay` / `buildSelectiveApply` / `validateResultGraph`로 다시 실행: v5 제안의 v4 기준(`frames` 변경 항목이 적용되고, 엔진 필드는 건드리지 않음); v4 제안의 v5 기준(`frames` 변경 항목이 배열을 지우고, 다이제스트가 돌아옴); `frames` 순서 바꾸기 / 라벨 바꾸기가 `nConf`에 들어가는 v5 ↔ v5 완전한 3방향; `loop-revision/3` / `/4`와 다를 것 없는 ≤ v4 ↔ ≤ v4.
- **SG5 — `loop-workspace/1` 왕복**(§R5-8): SG1을 진행시키고, 워크스페이스 페이로드를 만들고, `readWorkspace`; `workspace.simulation` 키 집합이 그대로이고 `frames`를 **담지 않으며**, 풀 상태 + 단계가 복원되고, 그래프의 `frames`가 담긴 GraphDoc에서 온전히 나오는지 단언합니다.

모든 ≤ v4 기준 다이제스트는 픽스처 안의 **문자 그대로의 값에 고정**되어 있습니다.

---

## R5-5. 쪽별 구별과 검증 순서

`SEMANTICS-R3.md §R3-5`에 다섯 번째 버전을 더한 것입니다. 모든 단계는 **쪽마다**입니다.

### R5-5.1 순서가 있는 처리 과정

1. 쪽의 그래프를 **정규화**합니다(`§R4.1` + `normalizeGraph()`).
2. 모든 `parameter` / `register`(`§R2-1.1`), 모든 연결의 경로 페이로드(`§R3-1.1`), **그리고** 그래프 수준의 `frames` 블록(§R5-1.1)을 **방어적으로 읽습니다**. 나쁜 `frames` 항목은 여기서 **버립니다** — 모든 의미 필드는 온전합니다.
3. *2단계의 결과*에서 판정식으로 **버전을 추론합니다**:
   - `frames`에 살아남은 항목이 1개 이상 ⇒ **v5**;
   - 아니면 `loop-revision/3` §R3-1이 v3를, 그다음 `§R2-1`이 v2 / v1을 정합니다;
   - `loop-model/2` 선언은 따로 검사합니다 ⇒ 그 쪽은 또한 `loop-revision/4` 내용입니다(`SEMANTICS-M2.md §M2-8`).
   항목이 모두 버려진 `frames` 블록은 **아무것도** 남기지 않으므로, 유일한 "v5 신호"가 깨진 블록이었던 파일은 ≤ v4로 추론됩니다.
4. **저장된 다이제스트를 원래 버전의 투영에 대해 검증합니다:**
   - **v1** 쪽 → `{ modelLayer: false }` 문자 그대로의 v1 투영;
   - **v2 / v3** 쪽 → 그 투영(`frames` 없음);
   - **v4** 쪽 → v4 투영(`modelSemantics`, `frames` 없음);
   - **v5** 쪽 → v5 투영(`frames` 포함).
   ≤ v4 쪽을 **v5 투영으로 바로 검증하는 것은 금지**입니다.
5. 검증된 내용을 공통 **v5 비교 모델**로 **끌어올립니다** — 쪽이 살아남은 블록을 나르지 않은 곳에서 끝 키 `frames`는 **없음**이 기본입니다. R5-INV-2에 따라 이는 ≤ v4 쪽에 대해 바이트까지 같은 출력을 다시 만듭니다. 구현은 그것을 **단언합니다**.

버전 불일치의 "거부" 갈래는 **없습니다**: 같은 프로젝트의 모든 v1 … v5 조합은 하나의 공통 v5 투영 아래에서 비교합니다. 적용할 때의 유일한 거부는 여전히 `§R7A.1`의 `projectId`가 다른 경우의 관문입니다.

### R5-5.2 격리 뒤의 `contentDigest`와 프로젝트 헤더

`SEMANTICS-R3.md §R3-5.2` 그대로이며, "격리된 GraphDoc"은 이제 "§R5-1.1 `frames` 읽기 뒤"의 뜻도 됩니다. 유효한 `loop-revision/2` 이상 파일에서 `contentDigest`는 필수입니다. 정규화된(격리 뒤) GraphDoc과 어긋나면 `project` / `proposal` 페이로드 전체를 버립니다(그래프만 + 경고). `base.content`와 제안 내용은 **따로** 검증합니다.

> **번역 주 (2026-12-16).** "`contentDigest`는 필수"라는 문장과 지금 코드의 차이는 [`SEMANTICS-R3_KO.md`](SEMANTICS-R3_KO.md) §R3-5.2의 번역 주와 같습니다. v5 내용(`frames`가 있는) 파일로도 확인했습니다: 리비전 파일의 `project.contentDigest`나 제안 자신의 `project.contentDigest`만 지우면 검증 없이 그대로 읽히고, 제안의 `base.contentDigest`를 지우면 제안 전체를 버립니다.

---

## R5-6. `dirty`, diff, Apply에서의 `frames`

`frames`는 완전한 리비전 내용(`cosmetic`)입니다 — 그것을 `engine` 필드와 가르는 유일한 것은 `engineAffecting`도 `advisoryAffecting`도 켜지 않는다는 점입니다.

- **`dirty`.** 고정된 기준에 대한 어떤 `frames` 변경이든 `label` 이름 바꾸기와 똑같이 `dirty`를 켭니다.
- **전체 diff.** 투영된 배열이 다르면 `computeRevisionDiff`는 `frames` 변경 항목 **하나**를 냅니다: `{ field: "frames", base: <array | absent>, proposed: <array | absent>, tag: "cosmetic", engineAffecting: false, advisoryAffecting: false }`.
- **전체 Apply.** 제안의 `frames` 배열을 통째로 채택합니다(또는 제안 쪽에 없으면 지웁니다). 노드 / 연결 / 값은 결코 건드리지 않습니다.
- **변경 항목별 Apply.** `frames` 변경 항목은 고를 수 있는 단위 하나입니다 — 적용하면 배열 전체를 바꾸고, 적용하지 않으면 기준 배열을 유지합니다. 전송에는 항목 아래의 변경 항목이 없습니다.
- **`nConf`.** `nConf`는 **전체 Apply 전에 사용자가 해결해야 할 리비전 충돌**의 수입니다(`≥ 1` ⇒ 분류는 `divergent`이고 전체 Apply는 명시적 확인 뒤에 막힘) — *엔진* 충돌의 수가 **아닙니다**. `frames` 충돌(기준과 **양쪽** 모두가 배열을 서로 다르게 바꿈 — 로컬 편집기가 세 번째 배열을 가짐)은 `loop-revision/1`에서 갈라진 `label` 이름 바꾸기와 똑같이 `nConf`에 셉니다: 제안 전체를 적용하면 사용자의 프레임 편집을 조용히 버리게 되므로, 확인을 받아야 합니다. 이것이 "`cosmetic` 필드는 Apply 관문에 보이지 않는다"의 **유일한 예외**입니다 — 오직 문서 편집 데이터를 지키려고 있으며, 여전히 `engineAffecting` / `advisoryAffecting`을 **결코** 켜지 않고, 엔진 / 구조 다이제스트를 결코 움직이지 않으며, 시뮬레이션 결과를 결코 바꾸지 않습니다. `clean` / `noop` `frames` 변경 항목은 `nConf`에 아무것도 더하지 않습니다(해결할 것이 없음).
- **실행 취소.** 편집기 쪽만, `docs/large-graph-readability-saved-frames.md` §SF11 — 전송 규칙이 아닙니다. 프레임 실행 취소 항목은 `frames` 배열을 이전 상태로 복원하고 `loop-revision/5`의 겉모습 다이제스트를 움직이며, 엔진 다이제스트는 결코 움직이지 않습니다.

---

## R5-7. 왕복 보존 범위

- **유효한** `frames` 항목의 `id`(읽을 때 해결된 대로), `label`(상한 적용 뒤), `rect`(유한한 숫자 그대로), `color`(팔레트 id 또는 없음)는 첫 쓰기 뒤에 `Import → Export`를 **정규 바이트까지 같게** 왕복합니다. `n`은 전송에 없습니다.
- **격리된** 항목은 첫 쓰기 뒤에 **사라집니다** — 내보낸 것이 깨끗한 파일입니다.
- 임의의 입력 서식 / 키 순서는 보존하지 않습니다(정규 형태는 하나); *값*은 보존합니다.

---

## R5-8. `loop-workspace/1`은 올리지 않는다

저장된 프레임은 `SimState`, `loop-workspace/1` 복원 계약, 의미(엔진) 다이제스트에 **아무것도** 더하지 않습니다. `frames` 블록은 워크스페이스 파일의 담긴 GraphDoc 안에 실려 가고, `SimState` 복원 **전에** 그래프와 함께 복원됩니다. `workspace.simulation`은 `frames`를 나르지 않습니다. SG5가 다시 확인합니다.

---

## R5-9. 명시적으로 투영하지 않는 것 / 전송 내용이 아닌 것

- 세션 `n` 순번, `selectedId`, `toolArmed`, `nextN`;
- **자동(제안된)** 프레임 집합(`autoFrameStore`) — 이끌어 낸 것이며, 결코 직렬화되지 않고, 결코 리비전의 쪽이 아님;
- 계산된 모든 그리기 기하(확대 뒤 그려진 사각형, 라벨 칩 위치, 견본 줄);
- 프레임 그리기 / 이름 바꾸기 / 크기 바꾸기 / 색 **UI**와 그 실행 취소 단위(`docs/large-graph-readability-saved-frames.md` §SF11);
- `recommendedRunConfig` 아래의 `frames`(그것은 참고용 실행 기본값이 아니라 실제 문서 내용임).

---

## R5-D. 확정된 결정

| id | 결정 |
|---|---|
| **R5-D1** | `frames`는 **그래프 수준**이며, `recommendedRunConfig` 뒤, `modelSemantics` 앞의 `CanonicalContent` 끝 키 하나. 노드별도, 연결별도, `recommendedRunConfig` 아래도 아님. |
| **R5-D2** | **`schema` / `version`을 올리지 않음.** `frames`는 더하기만 하며, 앞으로 호환되고, `cosmetic`. v5 이전의 읽는 쪽은 키를 무시하고 덧씌움만 잃음; 다음 저장 때 `frames`를 버림(프레임만 — 노드 / 연결 / 값은 결코 아님). 받아들임(`SF` §SF5). |
| **R5-D3** | **`members` 없음.** 4a/4b가 소속 모델을 지웠으며, §LGR6.4 초안의 `members`는 나르지 않음. |
| **R5-D4** | **`frameStore.frames`**(수동 + 승격된 것)만 직렬화함. 순수한 제안 프레임은 결코 전송 내용이 아님(§R5-9). |
| **R5-D5** | 방어적 읽기는 나쁜 **항목**을 버리며, 그래프는 결코 버리지 않음; 파일에서 충돌하거나 없는 `id`는 읽을 때 파일 자신의 id와 순서에서 이끌어 낸 id로 바뀜(읽을 때마다 같음); `SF_LABEL_MAX = 120`, `SF_FRAMES_MAX = 200`; `rect`는 그대로 유지(범위 제한 없음). |
| **R5-D6** | `frames` 배열 순서는 다시 정렬하지 않은 **파일 순서** — `waypoints`처럼 사용자 의도. |
| **R5-D7** | 전송 diff는 투영된 `frames` 배열 **전체**를 `cosmetic` 변경 항목 하나로 비교함; 항목별 세분화는 UI만의 것. |
| **R5-D8** | `loop-workspace/1`은 올리지 않음; `SimState` / 엔진 다이제스트는 영향을 받지 않음. |
| **R5-D9** | `frames`에 대한 **갈라진 3방향 충돌**은 **`nConf`에 셈**(⇒ 전체 Apply는 `divergent` / 막힘). `nConf`는 전체 Apply 전에 사용자가 해결해야 할 *리비전* 충돌의 수이며, 엔진 충돌의 수가 **아님** — 이 예외는 오직 제안 전체 Apply가 사용자의 프레임 편집을 조용히 버리지 않게 하려고 있음. `frames`는 여전히 `engineAffecting` / `advisoryAffecting`을 **결코** 켜지 않으며, 엔진 / 구조 다이제스트나 시뮬레이션 결과를 결코 움직이지 않음. `clean` / `noop` `frames` 변경 항목은 `nConf`에 아무것도 더하지 않음; 변경 항목별 선택 Apply는 `nConf`로 결코 막히지 않음. (`SF` 설계 단계의 "`nConf`에 결코 들어가지 않는다"는 줄을 대체함 — 구현된 동작이 계약임.) |
