> **번역 안내.** 이 문서는 [`SEMANTICS-S2.md`](SEMANTICS-S2.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-S2.md`
> - 번역 기준 커밋: `768b59eca30ace87344425ca2e701026915b0fcd` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
>
> **읽기 전에.** 이 문서는 [`SEMANTICS-S.md`](SEMANTICS-S.md)([한국어판](SEMANTICS-S_KO.md), `loop-state/1`)에서 라벨(`label`, 화면 표기: ‘값 변경’) 이벤트를 **보고하는 형태**만 바꿉니다. 라벨의 적용 시점은 이후 [`SEMANTICS-S3.md`](SEMANTICS-S3.md)([한국어판](SEMANTICS-S3_KO.md))가 넓힙니다. 0번 페이즈, 트리거, 액티베이터 같은 용어는 `SEMANTICS-S_KO.md`와 같습니다.

# 실행 의미론 — 상태 연결, 개정 2

```
Spec ID: loop-state/2
Status:  Frozen
```

**동결** (2026-08-28). [`SEMANTICS-S.md`](./SEMANTICS-S.md)(`loop-state/1`)를 **`label` 이벤트의 보고 형태에 한해서만** 대체합니다. `loop-state/1`의 나머지 — `trigger`(펄스 + `delay`), `activator`(AND 수준 게이트), 0번 페이즈 모델, `label`의 *값* 의미, 모든 불변 조건, `triggerQueue`의 수명 — 는 **그대로 물려받습니다**. `loop-state/1`은 역사적 기준으로 디스크에 바뀌지 않은 채 남고, 이 문서는 달라진 것만 적습니다.

`loop-state/1`을 고치지 않고 새 명세 id를 쓰는 이유: 이 변경은 관측되는 `report.stateEvents` 스키마(`applied` → `clampAdjustment`), S-C의 기대 벡터, I1′을 쓰는 방식을 바꿉니다. 동결된 보고 약속의 동작 변경이므로, 개정할 때 `label`이 아직 출시되지 않았더라도 새 동결 문서가 필요합니다.

---

## 바뀌지 않는 것 (`loop-state/1`에서 물려받음)

- **`trigger`** — 한 단계 펄스, 정수 `delay ≥ 0`, `deliveryStep = t + delay + 1`. 전달되면 `enabled`일 때 `passive` / `interactive` 도착 노드를 작동시킴. `automatic` / `onStart` 도착 노드 ⇒ `stateEvent {applied:false}`. 동시 펄스는 OR로 결합해 실행 1번 이하, 모든 연결을 보고.
- **`activator`** — 연속, AND로 결합하는 수준 게이트. 출발 노드는 풀(Pool)이어야 함. 빈 집합 ⇒ `enabled = true`. 동결된 §S6 비교 문법.
- **`label`의 값 의미** — 출발 노드 **와** 도착 노드가 풀. `expr` ∈ `{+N, -N, =N, +S, -S, =S}`(`N`은 0 이상의 유한 실수, 공백 허용, `S` = `S[source]`, 절대 빼지 않음). 한 도착 노드로 가는 연결 여럿은 `edge.id` 오름차순으로 진행 중인 `working[target]`(`S[target]`에서 시작)에 적용. 범위를 벗어난 중간값 허용. 0번 페이즈의 끝에서 **도착 노드마다 제한 한 번** — `[0, capacity]`, 풀에 용량 제한이 없으면 아래 경계 `0`만. 유효하지 않음 / 풀 아님 / 제거됨 ⇒ 작동하지 않음 + 연결마다 단계마다 정확히 진단 하나. `label`은 `report.events`를 건드리지 않고, 트리거를 예약하지 않으며, `ended`를 정하지 않음.
- 모든 불변 조건 **I1′, I2–I10-S**는 `loop-state/1` §S10에 적힌 그대로. 아래 §S2-9에서 I1′의 *표현*만 다듬음(양은 같음).

---

## S2-5. `label` — 제한의 보고 (§S5의 마지막 두 항목을 대체)

도착 노드별 0번 페이즈 끝의 제한은 `label` 소멸입니다. **도착 노드마다 한 번** `clampAdjustment`로 보고하며(§S2-9), **어떤 연결의 `delta`에도 섞어 넣지 않습니다**. 연결의 `delta`는 언제나 그 연결이 요청한 것과 같습니다. 하류의 제한 때문에 부호가 뒤집히는 일은 절대 없습니다.

설계상 보존하지 않습니다. 출발 풀에서는 절대 빼지 않습니다. 도착 노드의 순변화는 I1′의 외부 공급/소멸 항이며 `report.stateEvents`에만 나타나고, `report.events`에는 절대 나타나지 않습니다.

---

## S2-9. `report.stateEvents` — `label` 항목 (§S9의 `label` 행을 대체)

```ts
stateEvents: {
  edgeId: string
  from: string
  to: string
  mode: 'trigger' | 'activator' | 'label'
  effect:
    | { kind: 'trigger';  delivered: true; applied: boolean }   // unchanged
    | { kind: 'activator'; satisfied: boolean }                 // unchanged
    | { kind: 'label';     delta: number; clampAdjustment: number }
}[]
```

- **`edgeId` 오름차순**으로 냅니다(바뀌지 않음).
- **`label`** — **유효한** 라벨 연결(풀→풀, 파싱된 `expr`)마다 단계마다 항목 하나.
  - **`delta`** = 그 연결 **자신이 요청한 원래 변화**: `+N` / `−N`, 또는 `=N` / `=S`이면 `N − running`(`running`은 이 연결 바로 전의 `working[target]`). 제한은 절대 섞어 넣지 않습니다.
  - **`clampAdjustment`** = 도착 노드의 0번 페이즈 끝 한 번의 제한 보정, `clamped − unclamped`. 그 도착 노드로 가는 **마지막** 라벨 이벤트에 **한 번** 보고합니다(나머지에는 `0`, 최종값에 제한이 필요 없었으면 `0`). 이벤트에는 운반자로서만 실립니다. 그 연결의 요청 속성이 아니라 *도착 노드 수준*의 양입니다.
  - **도착 노드의 순 외부 변화** = `Σ (delta over its label edges) + clampAdjustment = final − start`.
- UI의 연결별 방향 / 변화량 반짝임은 **`delta`**를 읽습니다. `clampAdjustment ≠ 0`은 잘림이며, UI가 따로 드러낼 수 있습니다(연결 자신의 움직임으로는 절대 아님).

I1′ (표현을 다듬음, 양은 같음): 단계마다, 자원 이동에 대해서만,

```
Σ Pool(after) = Σ Pool(before) + Σ Source push
              + ( Σ label delta + Σ per-target clampAdjustment )   ← the label term
              − Σ Drain/End pull − Σ Converter net loss
```

---

## S2-11. 경우 S-C — `loop-state/2` 보고 아래에서

`loop-state/1` §S11 경우 S-C와 같은 그래프입니다.

```
Feeder F (Pool, init 10, isolated — never debited)
F ┄┄ m1: label "-1" ┄┄► Tank T          (edge id m1 < m2 ⇒ evaluated first)
F ┄┄ m2: label "+S"  ┄┄► Tank T
Tank T: Pool, init 0, cap 8
T ──e1:4──► Drain D  (auto)
```

확정된 `T`의 궤적은 `loop-state/1`(SEMANTICS-S.md §S11)의 것과 같으며, `stateEvents`의 형태만 다릅니다. 엔진 리비전 19부터 드레인(Drain)은 라벨들이 남긴 값에서 당깁니다(SEMANTICS-E.md §E21). 그 전에는 `S[T]`에서 당겼으므로 1단계에서 0이었고, T는 0, 8, 4, 4, …로, `C`는 −1, −9, −5로 확정되었습니다.

| 단계 | S[T] | m1 뒤 (−1) | m2 뒤 (+10) | 제한→[0,8] | 드레인 당김 | T (확정) |
|---:|---:|---:|---:|---:|---:|---:|
| 0 | 0 | – | – | – | – | 0 |
| 1 | 0 | −1 | 9 | **8** | 4 | 4 |
| 2 | 4 | 3 | 13 | **8** | 4 | 4 |
| ≥2 | 4 | 3 | 13 | 8 | 4 | 4 → 정상 상태 |

단계마다의 `stateEvents`, id 오름차순 — `m1`은 언제나 `{label, delta:-1, clampAdjustment:0}`, `m2`는 언제나 `{label, delta:+10, clampAdjustment:C}`이며, `C`는 마지막 이벤트에 실리는 도착 노드별 한 번의 보정입니다.

| 단계 | m2 뒤 제한 전 | 제한 | `C` (m2.clampAdjustment) | 순 = Σδ + C | ΔT 확인 |
|---:|---:|---:|---:|---:|---|
| 1 | 9  | 8 | **−1** | (−1 + 10) + (−1) = **8** | (4 − 0) = 4 = net − drain(4) ✓ |
| 2 | 13 | 8 | **−5** | ( 9) + (−5) = **4** | (4 − 4) = 0 = net − drain(4) ✓ |
| 3 | 13 | 8 | **−5** | ( 9) + (−5) = **4** | (4 − 4) = 0 = net − drain(4) ✓ |

`S[F] = 10`은 영원히 그대로입니다. `report.events`에는 `m1` / `m2`가 절대 들어가지 않습니다.

### 추가 인수 벡터 (여러 번 넘침, 방향 유지)

시작 `T = 0`. 한 단계. 드레인 없음.

| 연결 (id 오름차순) | 용량 | 확정 | 이벤트 |
|---|---:|---:|---|
| `m1:"+100"`, `m2:"+1"` | 10 | 10 | `m1 {delta:+100, clampAdjustment:0}`, `m2 {delta:+1, clampAdjustment:-91}` |
| `m1:"+10"`, `m2:"-20"` | ∞ (아래 경계 0) | 0 | `m1 {delta:+10, clampAdjustment:0}`, `m2 {delta:-20, clampAdjustment:+10}` |
| `m1:"+20"`, `m2:"-15"` | 8 | 5 | `m1 {delta:+20, clampAdjustment:0}`, `m2 {delta:-15, clampAdjustment:0}` (최종값이 범위 안) |
| `m1:"+3"`, `m2:"+2"` | 10 | 5 | 둘 다 `clampAdjustment:0` (제한 없음) |

모든 행에서 각 `delta`는 자기 요청의 부호를 유지하고, 제한 보정 전체는 `clampAdjustment` 하나에 들어가며, `Σ delta + Σ clampAdjustment = commit − start`입니다. `nodes` / `edges` 배열을 뒤집어도 어떤 수도 바뀌지 않습니다(I8-S — 평가 순서는 배열 순서가 아니라 `edge.id`).

---

## S2-13. 단계 상태

`loop-state/2`는 **§S13 4번 단계(`label` 변경)**와 함께 나옵니다. 1–3번 단계는 `loop-state/1`로 출시되었고 영향을 받지 않습니다. 5번 단계(인스펙터 + 캔버스 안 펄스)는 `label`의 변화량 반짝임에 `delta`를 읽고, `clampAdjustment`를 별도의 "제한됨" 힌트로 드러낼 수 있습니다.
