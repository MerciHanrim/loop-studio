> **번역 안내.** 이 문서는 [`SEMANTICS-R6.md`](SEMANTICS-R6.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-R6.md`
> - 번역 기준 커밋: `73942a7f52cb345e6e026e2adad9aad804147503` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
>
> **읽기 전에.** 이 문서는 `loop-revision/6`입니다. 상태 연결의 `timing` / `when`(조건부 상태 갱신, CSU)을 리비전 투영, diff, Apply에 넣습니다. 실행 규칙은 [`SEMANTICS-S3.md`](SEMANTICS-S3.md)([한국어판](SEMANTICS-S3_KO.md))에 있고, 이 문서는 파일과 비교에서의 규칙만 정합니다. 앞선 R3·R5의 `cosmetic` 필드와 달리 이 두 필드는 `engine`입니다. 이후 리비전이 `EDGE_FIELDS.state`에 필드를 더 더했으므로(예: `accent`, `ports`), §R6-2의 목록은 이 문서 시점의 목록입니다.

# 프로젝트 리비전 / 제안 — CSU (`loop-state/3`) 확장

```
Spec ID: loop-revision/6
Status:  Frozen
```

**동결 (2026-09-12).** CSU 엔진 구현 조각(`docs/conditional-state-update.md` §CSU8 slice 2)의 고정된 목표입니다. 이후의 동작 변경은 새 문서의 새 명세 id가 되며, `loop-revision/1 → /2 → /3 → /5`와 똑같습니다. *설계*는 `docs/conditional-state-update.md`(CSU, 개정 5)와 `SEMANTICS-S3.md`(`loop-state/3`, 동결)이며, 이 문서는 같은 `timing` / `when` 필드의 리비전 투영 / diff / Apply 면을 공식화합니다.

`SEMANTICS-R5.md`(`loop-revision/5`, 동결)를 넓혀, 정규 리비전 투영, 그 다이제스트, 3방향 diff, Apply가 `state` 연결의 `timing`과 `when` 필드 — CSU / `loop-state/3`의 **페이즈 2.5** 문법 — 도 덮게 합니다. `loop-revision/4`(`loop-model/2`)와 `loop-revision/5`(`frames`)는 이와 직교하며 건드리지 않습니다.

**`loop-revision/1` … `/5`의 동작은 바뀌지 않습니다.** 모든 `label` 연결에 `when`도 `timing`도 없는(또는 문자 그대로의 `timing: "phase0"`만 있는) 그래프는 정규 투영, 다이제스트, diff, Apply가 이 문서 전과 **바이트까지 같습니다**(R6-INV-2). 전송 수단은 파일, 그리고 파일뿐입니다.

**`loop-workspace/1`은 올립니다** — `frames`(§R5-8, 겉모습, 올리지 않음)와 달리 `timing` / `when`은 **엔진에 영향을 줍니다**(§R6-3): `loop-workspace/1`의 오래된 결과 검사를 받치는 의미 다이제스트는 그것들이 움직일 때마다 움직입니다(`src/model/workspace.ts`, 이 문서와 따로 같은 규칙을 따름).

---

## R6-0. 범위

**`loop-revision/3` / `/4` / `/5`에 더하는 것:**

- **전송 수준의 버전 판정식**(§R6-1): 정규화 뒤에 어떤 `state` 연결이든 `when`(어떤 문자열이든)이나, 없음 / 문자 그대로의 `"phase0"`이 아닌 `timing`을 나를 때, 그리고 그때만 그래프의 내용은 `loop-revision/6`입니다 — 내용에서 추론하며, 저장된 헤더가 결코 아닙니다;
- **넓힌 정규 투영**(§R6-2): `EDGE_FIELDS.state` 끝에 이미 있는 필드 둘(`route` / `waypoints` 뒤의 `timing` 그다음 `when`)을 저장되어 있고 기본값이 아닐 때마다 **그대로** 출력 — 의도적으로 **알아보지 못하는 값**도 포함, §R6-2.2대로;
- **`timing` / `when`은 `engine`**(§R6-3) — `route` / `waypoints`(`cosmetic`, `SEMANTICS-R3.md` §R3-3)와도 `frames`(`cosmetic`, `SEMANTICS-R5.md` §R5-3)와도 달리: 단계가 계산하는 것을 바꾸므로, `expr`이나 `flow`와 똑같이 `engineAffecting`을 켜고 의미 / 엔진 다이제스트를 움직입니다;
- **보수적 확장 보장**과 그 **골든 벡터**(§R6-4): ≤ v5 내용 그래프의 v6 다이제스트는 그 ≤ v5 다이제스트와 같습니다;
- **검증 순서** — v1 … v5 쪽을 자신의 투영으로 검증하고, 그다음 공통 v6 모델로 끌어올림(§R6-5);
- `dirty` / 전체 diff / 전체 + 변경 항목별 Apply에서의 `timing` / `when` 동작(§R6-6) — **보통의** `engine` 태그 필드 규칙이며, 새 예외는 없음(`frames`의 §R5-6 `nConf` 예외와 대비되며, 그것은 여기에 적용되지 않음);
- 명시적인 **`loop-workspace/1`은 올린다** 메모(§R6-7);
- 명시적인 **투영하지 않는 것** 목록(§R6-8).

**바뀌지 않는 것:** `SEMANTICS-R.md §R4.1` 정규화(유한한 숫자, `-0 → 0`, **반올림 없음**, 정확한 문자열, 없음과 기본값), §R4.3 `canonicalJson`(고정 키 순서, 공백 없음, id로 정렬된 배열), §R4.4 `fullContentDigest`, §R7 Apply 방식, §R7A 분류, §R8 작성자 신뢰, §R10 가져오기, `SEMANTICS-R5.md`의 `frames` 블록 전체, 그리고 여기서 다시 적지 않은 이전 `loop-revision/*`의 모든 규칙과 불변 조건.

**범위 밖:** `timing` / `when`의 인스펙터 작성 UI(CSU8 slice 3 — 편집기 계약이며 전송 내용이 아님); 가챠 천장(hard pity) 내용(GS10-3, slice 4); `@parameter` 액티베이터 지원(slice 5). 이 문서는 엔진 필드만의 전송 / 리비전 계약이며, `SEMANTICS-S3.md`가 그것들만의 실행 계약인 것과 똑같습니다.

---

## R6-1. 버전 추론 — 전송 수준의 판정식

`normalizeGraph()` **뒤에**, **정규화된 유효한 GraphDoc**에서 실행합니다 — 날 JSON에서도, 저장된 헤더에서도 결코 아닙니다. **그래프마다**, 그리고 제안의 **쪽마다** 평가합니다.

> 정규화 뒤에 어떤 `state` 종류의 연결이든 `when` 필드(어떤 문자열이든 — 알아보든 아니든)를 나르거나, 값이 없음이나 문자 그대로의 `"phase0"`이 아닌 `timing` 필드(즉 `"afterPull"`, 또는 알아보지 못하는 어떤 문자열)를 나를 때, 그리고 그때만 그래프의 내용은 **`loop-revision/6`**입니다. 그 밖에는 `loop-revision/3` / `/4` / `/5`가 말하는 것입니다.

이는 의도적으로 "*유효한* `afterPull` 라벨"이 **아닙니다** — 판정식(과 투영, §R6-2.2)은 엔진의 CSU3-5 검증을 다시 실행하지 않습니다. `timing: "nope"`인 연결이나 길 잃은 `when`을 나르는 `phase0` 라벨은 그것만으로 이미 `loop-state/2` 문서와 다르게 동작하는 문서입니다(엔진이 그것을 닫힌 쪽으로 실패시킵니다 — `SEMANTICS-S3.md` §S3-5) — 그래서 *유효한* `afterPull` 연결과 똑같이 `loop-revision/6` 내용이어야 하고 다이제스트를 움직여야 합니다. 여기서 다시 검증하면 형식이 틀렸지만 저장된 값이 ≤ v5 다이제스트 뒤에 조용히 숨게 되며, 그것이 바로 이 문서가 닫는 틈입니다.

- 판정식은 **단조**입니다: v6 그래프는 이전의 뜻으로도 ≤ v5입니다. 모두 하나의 비교 모델로 끌어올려집니다(§R6-5).
- v6 그래프는 `frames` / `loop-model/2` / 경로보다 **먼저** 검사합니다 — 그 셋 모두와 직교하며(순수한 엔진만의 천장 카운터 그래프 — 게이트 하나, 풀 하나, `afterPull` 라벨 하나 — 는 그 어느 것도 나르지 않음), 함께 나타날 때도 그것들과 독립입니다. 우선순위가 바꾸는 것은 표시 이름뿐입니다. 모든 ≥ v2 쪽은 하나의 `{ modelLayer: true }` 투영을 공유하므로(§R6-2), 쪽이 v2 … v6 가운데 무엇으로 표시되든 만들어지는 바이트는 결코 바뀌지 않습니다.

---

## R6-2. 넓힌 정규 투영

`loop-revision/6`은 **새 최상위 `CanonicalContent` 키를 더하지 않습니다**(`frames`, §R5-2.1과 달리) — `timing`과 `when`은 기존 `EDGE_FIELDS.state` 연결별 필드 표의 두 항목이며, CSU 구현이 이미 끝 키로 선언했습니다:

```
EDGE_FIELDS.state = ['kind', 'mode', 'expr', 'delay', 'route', 'waypoints', 'timing', 'when']
```

### R6-2.1 출력 규칙

`state` 종류의 연결에 대해, `{ modelLayer: true }` 투영에서만(문자 그대로의 v1 투영은 `route` / `waypoints`와 같이 어느 키도 결코 출력하지 않음):

| 저장된 `data.timing` | 출력하는가? |
|---|---|
| 없음 | 아니요 |
| `"phase0"` (문자 그대로의 기본값) | 아니요 |
| `"afterPull"` | 예 — `"afterPull"` |
| 그 밖의 문자열 | 예 — **그 문자열 그대로** |

| 저장된 `data.when` | 출력하는가? |
|---|---|
| 없음 | 아니요 |
| `"source-fired"` | 예 — `"source-fired"` |
| 그 밖의 문자열 | 예 — **그 문자열 그대로** |

여기서는 어느 필드도 검증하거나, 변환하거나, 기본값으로 채우지 않습니다 — 저장된 날 문자열이 투영되는 값입니다. (`frames` 블록, §R5-1.1과 대비됩니다. 그것은 구조를 검증*하고* 항목을 버릴 수 있습니다: `timing` / `when`은 각각 보통 기본값이 하나뿐인 스칼라 하나이므로 고칠 것이 없습니다 — 알아보지 못하는 문자열도 알아보는 문자열만큼 "문서의 실제 내용"입니다.)

### R6-2.2 알아보지 못하는 값을 정규화로 지우지 않는 이유

"`'afterPull'` / `'source-fired'`만 출력하자 — `SEMANTICS-S3.md`가 알아보는 값은 그것뿐이니; 나머지는 모두 없는 것처럼 다루자"는 단순화가 솔깃할 수 있습니다. 이것이 구현의 첫 형태였고, **틀렸습니다**: `SEMANTICS-S3.md` §S3-5는 알아보지 못하는 `timing` / `when`을 "없음"으로 다루지 않습니다 — 그 연결을 닫힌 쪽으로 실패시키며(작동 안 함, 진단 하나, `stateEvent` 없음), 이는 옛 `phase0` 라벨(적용될 것)과도 유효한 `afterPull` 라벨(조건부로 적용될 것)과도 **다른 실행**입니다. 투영이 알아보지 못하는 문자열을 정규화로 지우면, 그 다른 실행이 옛것과 **똑같이** 해시됩니다 — `SEMANTICS-S3.md` §S3-7이 말하는 보장("`afterPull` 연결이 하나라도 있는 문서는 … [바이트까지 같지] 않다")을 조용히 무너뜨리고, 실제 동작이 바뀐 그래프를 오래된 `loop-workspace/1` 몬테카를로 결과나 `unknown ancestry` 제안 검토가 통과시키게 됩니다. §R6-2.1의 그대로 규칙이 이것을 닫습니다.

### R6-2.3 그 밖의 것은 바뀌지 않습니다

`node(n)` / `edge(e)` 모양, `position`, id로 정렬된 `nodes` / `edges` 배열, `frames` / `modelSemantics` 끝 키(`SEMANTICS-R5.md` / `SEMANTICS-M2.md`), `canonicalJson`(고정 키 순서), 그리고 `fullContentDigest = SHA-256(UTF-8(canonicalJson(canonicalContent(doc))))`은 모두 `SEMANTICS-R.md §R4` / `SEMANTICS-R2.md §R2-2.3` / `SEMANTICS-R3.md §R3-2.3` / `SEMANTICS-R5.md §R5-2.2`대로입니다.

`canonicalContent`는 **하나**입니다. 기본값이 아닌 `timing` / `when`을 나르는 `state` 연결이 없는 그래프를 받으면 ≤ v5 바이트를 출력하고(R6-INV-2), v6 내용 그래프를 받으면 그 바이트에 영향받는 연결의 끝 키 `timing` / `when`을 더해 출력합니다.

---

## R6-3. 필드 태그 — `timing` / `when`은 `engine`

`loop-revision/2 §R2-3`은 `engine` / `cosmetic` / `advisory`를 정의합니다. `fieldTag('edge', 'data.timing')`과 `fieldTag('edge', 'data.when')`은 **`engine` 기본값**입니다 — 어느 것도 `cosmetic` 목록(`route` / `waypoints` / `frames`)이나 `advisory` 목록(`resourceType`, 파라미터 / 레지스터 힌트)에 더하지 않습니다:

| 필드 | 태그 | 투영과 diff에 있는가? | `engineAffecting`을 켜는가? | `advisoryAffecting`을 켜는가? |
|---|---|---|---|---|
| `data.timing` | `engine` | 예 | **예** | 아니요 |
| `data.when` | `engine` | 예 | **예** | 아니요 |

이것은 `SEMANTICS-R3.md §R3-3`(`route` / `waypoints`, 겉모습 — 계산된 값을 결코 바꾸지 않는 선의 *경로 바꾸기*)과 `SEMANTICS-R5.md §R5-3`(`frames`, 겉모습 — 라벨이 붙은 덧씌움)과의 의도적인 대비입니다. `timing` / `when`은 라벨 편집이 **어느 페이즈에, 그리고 적용되기는 하는지**를 정합니다(`SEMANTICS-S3.md` §S3-1 / §S3-5) — 정의상 엔진 내용이므로, `frames`처럼(§R5-6 / R5-D9) **특별히 만든 `nConf` 예외가 필요 없습니다**: `data.timing` / `data.when`의 `change` 변경 항목은 `computeThreeWay`에 이미 있는 **보통의** `engine` 필드 규칙으로 판정됩니다 — 갈라진 값은 `conflict`이고, 갈라진 `expr`이나 `flow`와 똑같이 `nConf`에 들어갑니다.

---

## R6-4. 보수적 확장과 골든 벡터

**R6-INV-2 — 보수적 확장.** **§R6-1을 통과하지 못하는**(기본값이 아닌 `timing` / `when`을 가진 `state` 연결이 없는) 정규화된 그래프에 `canonicalContent`를 실행하면: 출력은 같은 그래프의 ≤ v5 투영과 **바이트까지 같으므로**, `fullContentDigest`는 어느 읽기로든 같습니다. 코드베이스에 CSU 투영 지원을 더해도 기존 파일의 다이제스트는 움직이지 **않습니다**.

**골든 벡터.** `examples/revision-v6/` + `test/revision-v6-fixture.test.ts`, `examples/revision-v5/`를 본뜸:

- **CG0** — `parameter` / `register`도, 경로도, `frames`도 없는 **순수한 엔진만의** 그래프: 풀 하나, 결정론적 게이트 하나, 그 사이의 `resource` 연결(그래서 게이트가 작동), 그리고 보통의 `phase0` `label` 연결(`timing` 없음, `when` 없음)이 가리키는 두 번째 풀. 이것이 바로 `SEMANTICS-R6.md §R6-1`이 이전의 모든 판정식과 직교한다고 짚는 모양입니다 — 이 문서 전에는 CG0 같은 그래프에 **`afterPull` 연결을 더한 것**(아래 CG1)에 대한 `readRevisionSide`가 `loop-revision/1`로 추론한 뒤 `InvalidRevisionContentError('R2-INV-2: lifting a v1 side changed its canonical bytes')`를 **던졌습니다**. 끌어올리는 `{ modelLayer: true }` 투영은 이미 CSU 필드를 포함했지만 버전 판정식은 그것을 찾아야 하는지 몰랐기 때문입니다. `digest_v6(CG0) === digest_v1(CG0) === pinned`이고, 판정식이 그것이 v6가 **아니라는** 데 동의하는지 단언합니다.
- **CG1** — CG0에서 `phase0` 라벨의 `timing`을 `"afterPull"` + `when: "source-fired"`로 하고, 출발 노드를 게이트로 바꾼 것(`afterPull`의 출발 노드는 페이즈 2에서 작동해야 함). 단언: **v6**로 추론됨; CG1(`frames` 없음, 모델 레이어 없음, 경로 없음)에 대한 `readRevisionSide`는 `version: 'loop-revision/6'`으로 성공하며 던지지 **않음**; `digest_v6(CG1) !== digest_v6(CG0)`; 투영된 연결은 `timing: "afterPull"`, `when: "source-fired"`를 나름; 그 밖의 모든 노드 / 연결 바이트는 CG0와 같음.
- **CG2 — v5 → v6 → v5 다이제스트 복귀.** CG1에서 `timing` / `when`을 지운 것(맨 `phase0` 라벨로 돌아감). CG2가 v6 판정식을 통과하지 못하고 `digest_v6(CG2) === digest_v6(CG0)`이 정확히 성립하는지 단언합니다.
- **CG3 — 알아보지 못하는 `timing`.** CG1에서 `timing: "nope"`으로 한 것(`SEMANTICS-S3.md` §S3-5에 따라 유효하지 않음, `when`은 여전히 `"source-fired"`). 단언: 판정식은 여전히 **v6**라고 말함; 투영된 연결은 `timing: "nope"`을 그대로 나름; `digest_v6(CG3)`는 `digest_v6(CG0)`(옛 그래프)**와도** `digest_v6(CG1)`(유효한 `afterPull` 그래프)**과도** 다름 — 유효하지 않은 값은 "CSU 없음"도 아니고 "같은 CSU 편집"도 아님.
- **CG4 — 알아보지 못하는 `when`, 그리고 길 잃은 `when`을 가진 `phase0` 라벨.** 픽스처 둘 더: (a) CG1에서 `when: "level>=5"`(유효하지 않음); (b) CG0의 맨 `phase0` 라벨에 `when: "source-fired"`를 더하고 `timing`은 없는 채로 둔 것(CSU3-5 두 번째 행 — `timing`이 `"afterPull"`이 된 적이 없어도 닫힌 쪽으로 실패). 둘 다 **v6** 내용이고, 둘 다 `digest_v6(CG0)`과도, 서로와도, CG3와도 다르게 다이제스트되는지 단언합니다 — 서로 다른 유효하지 않은 / 예상하지 못한 입력은 결코 충돌하지 않습니다.
- **CG5 — diff / 3방향.** `computeRevisionDiff(CG0, CG1)`는 그 한 연결 위의 정확히 두 `changed` 필드 — `data.timing`과 `data.when` — 이며, 둘 다 `engine` 태그, `engineAffecting: true`, `advisoryAffecting: false`. 기준이 CG0이고, 대상이 로컬에서 **다른** 알아보지 못하는 `timing`을 받아들였고, 제안이 CG1인 3방향 `computeThreeWay`는 `data.timing`에 `conflict`를 만들고 `nConf`에 들어감 — 보통의 엔진 필드 규칙이며, `frames` 같은 예외는 없음.
- **CG7a / CG7b — 선택 Apply가 `timing` / `when`을 지우기도 하고 더하기도 함(R6-D7).** CG7a: 기준 = 대상 = CG1(CSU), 제안 = CG0(옛것); `data.timing`과 `data.when`에서 `"proposed"`를 고르면 적용된 연결에서 두 키를 모두 **지워야** 함 — 결과의 `isCsuContent`는 `false`이고 그 다이제스트는 정확히 CG0의 것으로 돌아감. CG7b는 반대 방향(옛것 → CSU): `"proposed"`를 고르면 두 키를 **더하며**, 정확히 CG1의 다이제스트와 맞음. 둘 다 `validateResultGraph`를 깨끗하게 통과. 이것이 R6-D7의 회귀 검사입니다 — 고치기 전에는 `OPTIONAL_PROJECTED_KEYS`가 그것들을 이름에 넣지 않아 `setField`의 `proposed === undefined ⇒ delete the key` 갈래가 실행되지 않았으므로, CG7a의 적용된 연결이 `timing` / `when`을 그대로 가졌습니다.

모든 ≤ v5 기준 다이제스트는 픽스처 안의 **문자 그대로의 값에 고정**되어 있습니다.

---

## R6-5. 쪽별 구별과 검증 순서

`SEMANTICS-R5.md §R5-5`에 여섯 번째 버전을 더한 것입니다. 모든 단계는 **쪽마다**입니다.

1. 쪽의 그래프를 **정규화**합니다(`§R4.1` + `normalizeGraph()`).
2. `parameter` / `register`(`§R2-1.1`), 경로(`§R3-1.1`), `frames`(`§R5-1.1`)를 **방어적으로 읽습니다**. `timing` / `when`은 자신의 방어적 읽기가 **필요 없습니다**(§R6-2.1 — 여기서는 아무것도 버리거나 고치지 않으며, 알아보지 못하는 값은 유지되고 그대로 투영됩니다).
3. 2단계의 결과에서 판정식으로 **버전을 추론합니다**. **CSU를 먼저** 검사합니다:
   - 기본값이 아닌 `timing` / 어떤 `when`이든 가진 `state` 연결이 하나라도 있음 ⇒ **v6**;
   - 아니면 `frames`에 살아남은 항목이 1개 이상 ⇒ v5;
   - 아니면 `loop-revision/3` §R3-1이 v3를, 그다음 §R2-1이 v2 / v1을 정합니다;
   - `loop-model/2` 선언은 따로 검사합니다 ⇒ 그 쪽은 또한 `loop-revision/4` 내용입니다.
4. **저장된 다이제스트를 원래 버전의 투영에 대해 검증합니다** — v1 쪽은 `{ modelLayer: false }`에 대해; 모든 v2 … v6 쪽은 **같은** `{ modelLayer: true }` 투영에 대해(선택적으로 §M2-8 구별자와 함께). v1 쪽을 v6 투영으로 바로 검증하는 것은 금지이며, `SEMANTICS-R5.md §R5-5.1` 4단계가 v5에 대해 그것을 금지하는 것과 같은 이유입니다 — 이것이 바로 이 문서 전에 CSU만의 그래프에서 건너뛰던 검사입니다(§R6-4, CG1의 내력).
5. 검증된 내용을 공통 **v6 비교 모델**로 **끌어올립니다**. R6-INV-2에 따라 이는 ≤ v5 쪽에 대해 바이트까지 같은 출력을 다시 만듭니다. 구현은 그것을 **단언합니다**(순수한 CSU 그래프에서 실패하던 같은 단언이, 3단계가 그것을 알아보므로 이제 맞습니다).

---

## R6-6. `dirty`, diff, Apply에서의 `timing` / `when`

새 규칙은 없습니다. `data.timing` / `data.when`은 다른 것(`expr`, `flow`, `mode`, …)과 같은 `engine` 태그 필드입니다:

- **`dirty`.** 고정된 기준에 대한 `timing` / `when` 변경은 `dirty`를 켭니다.
- **전체 diff.** `computeRevisionDiff`는 각각을 연결 변경 항목의 보통 `changed` 필드로, `tag: 'engine'`으로 보고합니다. 그런 필드가 있는 변경 항목은 `summary.engineAffecting`을 켭니다.
- **전체 / 변경 항목별 Apply.** 특별한 처리는 없습니다 — `data.timing` / `data.when` 필드를 나르는 `change` 변경 항목은 `OPTIONAL_PROJECTED_KEYS`의 "proposed: undefined는 키를 지운다" 규칙을 포함해 다른 필드 수준 변경과 똑같이 `computeThreeWay` / `buildSelectiveApply`를 거칩니다 — `timing`과 `when`은 `route` / `waypoints` / `resourceType` / `delay`와 함께 **그 집합의 원소여야 합니다**. 그렇지 않으면 옛것으로 돌아가는 필드별 "상대 것 사용"(`proposed: undefined`)이 저장된 키를 조용히 지우지 못하고 CSU 편집을 그대로 남깁니다(R6-D7 — 검토 중에 찾아 고침; 골든 벡터의 `CG7a` / `CG7b`, §R6-4 참고).
- **`nConf`.** 갈라진 `timing` / `when` 필드는 `conflict`이며 **기존** `change` 변경 항목 규칙에 따라 `nConf`에 셉니다 — 새로 만들 `frames` 같은(§R5-D9) 예외는 없습니다.

---

## R6-7. `loop-workspace/1`은 올린다

`frames`(§R5-8, 결코 올리지 않음 — 라벨이 붙은 덧씌움은 `SimState`에 아무것도 더하지 않음)와 달리, `timing` / `when`은 `loop-workspace/1`의 의미 / 엔진 다이제스트를 **움직입니다**(`src/model/workspace.ts` `projectEdge` / `EdgeProjection`, `src/model/revision.ts`와 따로 관리되지만 같은 §R6-2 출력 규칙을 따름). 이것은 오래된 결과 검사(`SEMANTICS-W.md` §W3.2)가 `timing` / `when` 편집 뒤에 몬테카를로 결과를 오래된 것으로 바르게 표시하는 데 필요합니다 — 실행은 정말로 다른 숫자를 낼 것이기 때문입니다.

> **번역 주 (2026-12-16).** 이 절의 제목과 머리말, R6-D6은 원문의 "`loop-workspace/1` is bumped"를 그대로 "올린다"로 옮겼습니다.
>
> - **확인한 사실:** 이 문서의 기준 커밋 `73942a7f`에서 `src/model/workspace.ts`의 `WORKSPACE_SCHEMA`는 `'loop-workspace/1'`입니다(`git show 73942a7f:src/model/workspace.ts`). 이 커밋은 워크스페이스 파일의 `schema` 문자열을 바꾸지 않았습니다. `'loop-workspace/2'`는 2026-11-01의 #472(엔진 리비전, [`SEMANTICS-W2.md`](SEMANTICS-W2.md))에서 들어왔습니다.
> - **해석:** 그래서 여기의 "올린다"는 `schema` 문자열이 아니라, 바로 위 문단이 말하는 `loop-workspace/1`의 의미 / 엔진 다이제스트가 움직인다는 뜻으로 읽힙니다. 원문이 이 뜻을 직접 밝히지는 않습니다.

---

## R6-8. 명시적으로 투영하지 않는 것 / 전송 내용이 아닌 것

- `SEMANTICS-S3.md` §S3-4의 `report.stateEvents` `applied` 필드, 그리고 단계마다의 그 밖의 모든 엔진 출력 — 계산된 **결과**이며, 결코 문서 내용이 아님. 지금 `report.events` / 범위 보정을 투영하지 않는 것과 똑같음.
- `timing` / `when`의 인스펙터 작성 UI(CSU8 slice 3)와 그 세션만의 도움 요소(콤보 상자, 유효성 힌트) — 편집기 계약이며, 전송 내용이 아님.
- `SEMANTICS-S3.md` §S3-5에 대한 `timing` / `when`의 재검증 — 투영은 저장된 문자열을 그대로 나름(§R6-2.2). 그것이 유효한지 알아보는 것은 `step()` 때 매 단계 엔진의 일이며, 투영 때 리비전 레이어의 일이 아님.

---

## R6-D. 확정된 결정

| id | 결정 |
|---|---|
| **R6-D1** | `timing` / `when`은 연결별 `data` 필드(이미 선언됨, `EDGE_FIELDS.state` 끝) — `frames`와 달리 새 최상위 `CanonicalContent` 키가 **아님**. |
| **R6-D2** | **`schema` / `version`을 올리지 않음.** 더하기만 하며, 전송 수준에서 앞으로 호환됨; 어쩌다 이 키를 본 `loop-state/3` 이전의 읽는 쪽은 그저 이해하지 못할 뿐 — 읽는 쪽이자 쓰는 쪽인 이 코드베이스의 범위 밖. |
| **R6-D3** | **다시 검증하지 않고 그대로.** 투영은 저장된 어떤 문자열이든(`phase0` / 없음 기본값을 지나서) 출력하며, `SEMANTICS-S3.md` §S3-5가 거부할 것도 포함. 앞선 "알아보는 것만" 읽기가 왜 틀렸는지는 §R6-2.2 참고. |
| **R6-D4** | **`cosmetic`이 아니라 `engine`.** `route` / `waypoints`(§R3-3)와 `frames`(§R5-3)와 반대 분류 — 이 필드들은 단계가 계산하는 것을 바꾸므로 의도적임. `nConf` 예외는 필요 없고 더하지도 않음. |
| **R6-D5** | CSU 판정식(§R6-1)은 `frames` / `loop-model/2` / 경로보다 **먼저** 검사함. 넷 가운데 다른 것이 *하나도* 없는 그래프(순수한 엔진만의 천장 카운터)에서 참일 수 있는 유일한 것이기 때문. 이 순서는 표시 이름의 편의일 뿐 — 모든 v2 … v6 쪽은 하나의 투영을 공유함. |
| **R6-D6** | `loop-workspace/1`은 **올림**(R5-D8과 대비) — `timing` / `when`은 실행이 계산하는 것의 실제 입력. |
| **R6-D7** | `timing`과 `when`은 `OPTIONAL_PROJECTED_KEYS`의 원소 — 옛것(`proposed: undefined`) 값을 받는 필드별 선택 Apply가 이전 CSU 편집을 남기지 않고 저장된 키를 실제로 **지우려면** 필요함. 검토 중에(이 문서에 대한 갈라진 검토 회차) 찾았고, 골든 벡터의 `CG7a` / `CG7b` 사례로 닫음, §R6-4. |
