> **번역 안내.** 이 문서는 [`SEMANTICS-B2.md`](SEMANTICS-B2.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-B2.md`
> - 번역 기준 커밋: `972927a5a80317699daa8273c0697b2164dfb522` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
>
> **읽기 전에.** 이 문서는 엔진 B의 2부로, 같은 모델을 여러 번 실행하는 몬테카를로를 정합니다. 각 실행 안의 난수는 [`SEMANTICS-B1.md`](SEMANTICS-B1.md)([한국어판](SEMANTICS-B1_KO.md))의 `loop-rng/1`을 그대로 씁니다. 처음에 동결된 본문 위에, 나중에 정해진 내용이 날짜나 이슈 번호와 함께 더해져 있습니다(§MC1의 #863 설명, §MC3.1의 #887·#935, §MC7.1의 #935, §MC8.2의 단위 문서). 한 단계의 이동은 엔진 리비전 16부터 [`SEMANTICS-E.md`](SEMANTICS-E.md)([한국어판](SEMANTICS-E_KO.md))가 정하므로, §MC3의 "엔드가 `> epsilon`을 받으면"은 그 문서와 함께 읽어 주세요.

# 실행 의미론 — 엔진 B, 2부: 몬테카를로 (여러 번의 실행)

**상태: 동결.** 모든 결정이 정해졌고(§MC0.1, §MC11, §MC12), 필수 수정 두 가지 — `loop-mc-seed/1`에 `mulberry32` 섞기 단계를 더하는 것과 평균에 Neumaier 보정 합을 쓰는 것 — 가 반영되어 있습니다. §MC9의 벡터는 동결된 고정 값입니다. `loop-mc/1` / `loop-mc-seed/1`을 바꾸면 새 명세 id가 되며, 제자리에서 고치는 일은 없습니다. 구현은 `feat/engine-b-monte-carlo`에서 다음 순서로 진행합니다.

1. `runSeed` + 벡터 테스트
2. 동기 `runMonteCarlo`
3. 정확한 집계 + 취소
4. CSV / JSON
5. 휴대용 빌드에서 Worker가 가능한지 확인
6. 가능하면 병렬 드라이버

[`SEMANTICS.md`](./SEMANTICS.md)([한국어판](SEMANTICS_KO.md))와 [`SEMANTICS-B1.md`](./SEMANTICS-B1.md)([한국어판](SEMANTICS-B1_KO.md), `loop-rng/1`, 동결)를 확장합니다. 2부는 `step`이나 RNG를 **건드리지 않습니다**. 기존 `step(nodes, edges, prev, seed)`를 파생 시드로 여러 번 실행하고 집계합니다. 절 번호는 `MC0…MC12`입니다. 불변 조건은 전체 번호를 이어 갑니다: **I11, I12**.

---

## MC0. 범위

**더해지는 것**

- `RunConfig` — 실험의 정의(§MC1).
- `runSeed(baseSeed, i)` — 회차별 시드, 명세 id **`loop-mc-seed/1`**(§MC2). FNV-1a **다음에 `mulberry32` 출력 하나**로, `loop-rng/1`과 같은 검증된 섞기 경로입니다.
- 추적하는 풀(Pool)마다 단계별 띠(p10 / p50 / p90 / 평균 / 최소 / 최대), 그리고 **실행 번호 순서의 원래 값**으로 된 최종값 분포(§MC4–MC6, §MC8).
- `MonteCarloResult` + CSV/JSON 내보내기(§MC8).
- 취소(→ `AbortError`, 결과 없음), 진행 상황, 그리고 **5,000,000칸**의 엄격한 메모리 한도(§MC7).

**바뀌지 않는 것** — `step`, `initSim`, `loop-rng/1`, 엔진 A 전체. 2부 안의 실행 하나는 그 시드로 1부가 만드는 실행과 바이트 단위로 같습니다.

**미룬 것** — 칸 한도를 넘는 설정을 위한 근사/스트리밍 분위수, `p25`/`p75`(상자 그림 UI가 더해질 때 결과 명세 버전을 올리며 들어옴), 표준편차 / 고차 적률, "취소한 실행의 부분 결과 저장"(별도의 이후 기능), 수렴 진단.

### MC0.1 정해진 결정 (이번 검토 회차)

1. **`CELL_LIMIT = 5_000_000`**(엄격). `cells = runs × (steps + 1) × trackedPoolCount`. 넘으면 설정은 **어떤 실행도 하기 전에 거부됩니다.** 경고하고 실행하는 것은 허용하지 않습니다. 예상 메모리(`final.values`와 일시적인 정렬 버퍼 포함)를 오류에 보고합니다. `TypedArray` 저장과 실제 Worker 메모리를 측정한 뒤 올릴 수 있습니다(§MC7.4).
2. **취소는 `AbortError`를 던집니다.** 취소하면 표준 `MonteCarloResult`를 만들지 않습니다. 부분 결과는 배치 크기 / Worker 분할에 달려 있어 I11을 흐리게 하기 때문입니다. 실행 중에는 분명히 `provisional`로 표시한 미리 보기만 허용하며, `completedRuns`는 취소 상태로만 드러냅니다(§MC7.2).
3. **공개 결과에 `final.sorted`도, 히스토그램도 없습니다.** `final.values`는 **실행 번호 순서의** 원래 최종값이고, `final.summary`는 여섯 개의 수입니다. 정렬된 배열은 일시적인 집계 버퍼로만 있습니다. CSV는 추적할 수 있도록 `run` + `seed`를 유지하며, UI 히스토그램은 `final.values`에서 계산합니다(§MC8).
4. **Worker 모델:** 각 Worker는 `{nodes, edges, normalized config}`로 **한 번** 초기화합니다. 작업은 `{startRun, endRun}` 번호 범위이고, 결과는 실행 번호를 담습니다. 배치마다 그래프를 다시 보내지 않으며 `SharedArrayBuffer`도 쓰지 않습니다. 동기 순수 구현을 먼저 내놓고, 휴대용 단일 파일에서 Worker 인라인이 확인되지 않으면 병렬 드라이버는 후속 커밋이 될 수 있습니다(§MC7.1).
5. **`p25` / `p75`는 미룹니다.** 불확실성 띠에는 `p10/p50/p90`로 충분합니다. 사분위수는 실제 상자 그림과 함께, 결과 명세 버전을 올리며 들어옵니다.
6. **템플릿 `recommendedRunConfig`** — 선택적인 템플릿 메타데이터(`GraphDoc` 아님): `{ baseSeed, runs, steps }`. `tracked`는 없습니다(템플릿의 노드 id와 단단히 묶여 있으므로, 필요할 때 따로 검토합니다)(§MC12).

---

## MC1. `RunConfig` — 실험

```ts
type RunConfig = {
  baseSeed: number        // uint32, validated like SEMANTICS-B1.md §B1.3
  runs: number            // integer ≥ 1
  steps: number           // integer ≥ 1, max steps per run
  tracked: string[]       // Pool ids to record; [] = every Pool in the graph
}
```

- `RunConfig`는 실험의 **정체성 전부**입니다. 같은 그래프 + 같은 `RunConfig` ⇒ 언제나 같은 `MonteCarloResult`(§I12).
- 실행 조절 값은 별도의 `RunOptions`(§MC7)에 있으며 결과를 절대 바꾸지 않습니다(§I11).
- 지금의 풀이 아닌 `tracked` id는 `result.droppedTracked`로 빠집니다. `tracked`를 좁히는 것이 주된 메모리 조절 수단입니다(§MC7.4).
- 실행 하나는 `min(steps, stepsUntilEnded)` 단계를 실행합니다(§MC3).
- 설명 (#863, 2026-12-11): `baseSeed`는 그것을 정하는 곳, 즉 몬테카를로 저장소에서 재생 막대(PlayBar)의 시드처럼 검증합니다. 정수는 `>>> 0`으로 한 번 감아 넣고(5000000000 → 705032704, −5 → 4294967291) 바로 그렇게 보여 줍니다. 소수, NaN, ±Infinity는 거부하고 시드를 유지합니다. 그전까지 몬테카를로 대화상자는 음이 아닌 정수를 입력한 그대로 저장하고 소수는 내림했기 때문에, 4294967295보다 큰 시드는 입력한 그대로 실행되고, 입력한 그대로 파일에 기록되었으며, 파일을 읽는 모든 곳에서 감아 넣어졌습니다. 읽는 쪽은 바뀌지 않았습니다. 그런 파일은 여전히 감아 넣은 시드로 열리며, 그 파일에 든 실행들이 그 시드로 다시 실행되지는 않습니다. 결과는 자신이 실행된 `RunConfig`를 유지하며, 설정이 더 이상 그것과 맞지 않으면 분포 패널이 알려 줍니다(`docs/workbench.md` §WB7).

---

## MC2. 회차별 시드 — `loop-mc-seed/1`

실행 `i`(`i = 0 … runs − 1`, **0부터**)는 `step(…, runSeed(baseSeed, i))`로 실행합니다.

```
// spec: loop-mc-seed/1   — same mixing path as loop-rng/1 (SEMANTICS-B1.md §B1.2)
runSeed(baseSeed, i):
    key  = String(baseSeed) + "|run|" + String(i)     // decimal, no separators
    return mix32(key).out                              // FNV-1a 32-bit → one mulberry32 output → uint32
```

`mix32(key)`는 `loop-rng/1`과 공유하는 기본 연산입니다: UTF-8 바이트 → FNV-1a 32비트(`hash`) → `mulberry32` 출력 하나(`out`, uint32). `runSeed`는 그 `out`입니다. 평범한 `uint32`이며 그대로 `loop-rng/1`에 들어가므로, 각 실행 안에서 §B1의 모든 성질이 성립합니다.

- **순차가 아니라 키 기반.** `runSeed`는 `baseSeed`와 `i`에만 달려 있습니다. `runs`, 실행 순서, 배치 크기, Worker 수에는 절대 달려 있지 않습니다. `0…7` 작업을 `0…15`로 늘려도 실행 `0…7`은 비트 단위로 같습니다.
- **조절할 것은 `baseSeed` 하나뿐입니다.**
- **충돌:** 서로 다른 두 번호가 같은 `uint32`를 낼 수 있습니다(한 쌍에 약 2³²분의 1). 틀린 것은 아닙니다. 두 실행이 같은 궤적을 내고(표본점 하나를 두 번 셈), 실용적인 `runs`에서는 무시할 만합니다. 없애려면 `loop-mc-seed/2`(거부 후 다시 뽑기)가 되며, 범위 밖입니다.

---

## MC3. 일찍 끝나는 실행

`step`은 엔드(End) 노드가 `> epsilon`을 받으면 `state.ended = true`로 정합니다. 2부에서는:

> **번역 주 (2026-12-16).** 위 문장의 `> epsilon`은 작성 당시 기준입니다. 지금은 엔드가 0보다 큰 양을 받으면 `ended`가 참이 됩니다(`src/engine/step.ts`의 `got > 0`. `src/engine/firedSmallMoves.test.ts`: `5e-10`을 받은 엔드에서 `ended`가 참). 엔진 리비전 16의 변경이며, [`SEMANTICS-E.md`](SEMANTICS-E.md)([한국어판](SEMANTICS-E_KO.md))와 함께 읽으면 됩니다. 아래 목록은 원문 그대로입니다.

- 실행은 끝난 단계에서 **멈추며**, 더 이상 `step`을 부르지 않습니다.
- `endedAtStep[i]` = 끝난 단계를 기록하고, `steps`를 다 실행했으면 `null`입니다.
- **이어 채우기.** 실행의 끝 단계보다 큰 단계 `t`에서는, 그 실행이 **마지막 풀 값**을 냅니다(마지막 관측값 이어 채우기). 끝난 경제는 얼어 있으므로(`ended` 뒤에는 아무것도 흐르지 않음), 이어 채우기는 근사가 아니라 **정확**합니다. 그래서 모든 단계별 띠는 모든 `t ∈ [0, steps]`에서 일정한 `n = completedRuns`를 가집니다.
- `result.endedRuns.atOrBeforeStep[t]` = `t`단계까지 끝난 실행 수(단조 비감소)이며, UI 음영에 씁니다.

### MC3.1 거부된 단계는 실행을 실패시킨다

엔진이 거부한 단계는 단계 수가 바뀌지 않고 `ended`가 false인 채로 돌아옵니다(`src/engine/step.ts`의 `stepRefused`). 다시 만나는 분기, 종류 검사 결과, 엔진이 읽을 수 없는 흐름, 가동 규칙이나 시간표 검사 결과, 유한하지 않은 표의 양이나 가동 규칙의 분수, 가장 큰 double을 넘는 양이 그런 경우입니다. 끝나는 것은 거부가 아닙니다. 엔드와 `stop` 표는 `ended`를 정합니다.

거부된 단계에 닿은 실행은 **실패**하며, 그와 함께 몬테카를로 배치 전체가 실패합니다. 오류는 실행, 단계, 엔진의 이유를 밝히며, 결과는 저장되지 않습니다. 이전 결과는 그대로 남습니다. 그 실행의 값은 이어 채우지 않습니다. 거부된 단계 너머로 이어 채운 실행은, 풀이 움직임을 멈춘 정상 종료 실행처럼 읽히기 때문입니다. 재생도 같은 검사를 적용해 그 단계에서 일시정지합니다(`docs/simulation-playback.md` PB5.6). (이슈 #887, 엔진 리비전 27. 그전에는 가장 큰 double을 넘는 양만 실행을 실패시켰습니다, #869.)

거부된 실행이 둘 이상이면, 오류는 모든 경로에서 **가장 낮은 번호의** 거부된 실행을 밝힙니다. 동기 경로와 협조 경로는 실행을 순서대로 거치며 첫 번째에서 멈추고, 병렬 드라이버는 지금까지 알게 된 가장 낮은 거부 실행보다 앞에서 시작하는 작업들을 기다립니다(§MC7.1). 어느 Worker가 먼저 답하는지는 결과를 정하지 않습니다. (이슈 #935.)

`t = 0`(초기 상태)은 언제나 포함되며, 그 자리에서는 모든 실행이 같습니다.

---

## MC4. 분위수 — 방법과 보간

어디서나 정의는 하나입니다: **`(n − 1)q`에 대한 R-7 / 선형**(NumPy와 pandas의 기본 `linear`). 모든 `n ≥ 1`에서 결정론적입니다.

```
quantile(sortedAsc, q):            // ascending, q ∈ [0, 1], n = length
  if n == 0:  return NaN           // only when completedRuns == 0
  if n == 1:  return sortedAsc[0]
  h    = (n - 1) * q
  lo   = floor(h)
  frac = h - lo
  return sortedAsc[lo] + frac * (sortedAsc[min(lo + 1, n - 1)] - sortedAsc[lo])
```

모든 집계값(최소, 최대, 분위수, 평균)은 그 `(pool, t)`에 대한 실행별 값 `n`개를 **오름차순으로 정렬한** 배열에서 계산합니다. 먼저 정렬하는 것이 결과 전체를 실행 순서와 무관하게 만듭니다(§I11).

- `p10 = quantile(·, 0.10)`, `p50 = quantile(·, 0.50)`(중앙값), `p90 = quantile(·, 0.90)`.
- 1부에는 다른 백분위수가 없습니다(MC0의 미룬 것 참고).

---

## MC5. 단계별 띠

추적하는 풀 `P`마다, 그리고 모든 `t ∈ [0, steps]`에서, `x = sortedAsc( value of P in run i at timestep t )`에 대해:

| 필드 | 정의 |
|---|---|
| `p10[t]`, `p50[t]`, `p90[t]` | `quantile(x, 0.10 / 0.50 / 0.90)` |
| `mean[t]` | `neumaier(x) / n` — **정렬된** 값들의 Neumaier 보정 합(§MC6) |
| `min[t]` | `x[0]` |
| `max[t]` | `x[n − 1]` |

여섯 개 모두 길이가 `steps + 1`이고 `t`로 인덱스하는 배열입니다.

---

## MC6. 포함하는 요약값, 그리고 평균을 고정하는 방법

- **포함:** `p10/p50/p90`와 함께 `mean`, `min`, `max`.
- **1부에 없음:** 표준편차 / 분산, 왜도, 최빈값, 신뢰 구간. (`p25/p75`는 결과 명세 버전을 올릴 때까지 미룸.)
- **I11을 위해 평균의 순서를 정렬 + Neumaier 합으로 고정합니다.** 정렬만으로도 최소 / 최대 / 분위수는 순서와 무관해집니다. 평균은 덧셈 순서도 고정해야 *하고*, 큰 크기와 작은 크기가 섞일 때 오차가 작아야 합니다. 그래서:

  ```
  neumaier(xs):                      // xs already ascending-sorted
    sum = 0; c = 0
    for x in xs:
      t = sum + x
      if |sum| >= |x|:  c += (sum - t) + x
      else:             c += (x - t) + sum
      sum = t
    return sum + c

  mean = neumaier(sortedAsc) / n
  ```

  이 규칙으로, `MonteCarloResult` 전체는 실행을 어떻게 배정했든 실행별 궤적들의 다중 집합에 대한 순수하고 비트 단위로 안정된 함수가 됩니다.

---

## MC7. 실행 — 옵션, 불변성, 한도

```ts
type RunOptions = {
  workers?: number            // ≥ 1; default 1 (synchronous). Optimisation only.
  batchSize?: number          // run indices per work unit; default 64
  progressEvery?: number      // emit progress at least every N runs; default 64
  onProgress?: (p: MonteCarloProgress) => void   // see §MC7.3
  signal?: AbortSignal
}
```

### MC7.1 불변성 (I11)과 Worker 모델

`workers`, `batchSize`, `progressEvery`, `onProgress`, 동기냐 비동기냐 — 이 중 **어느 것도** 결과 필드를 바꾸지 않습니다. 근거: 실행 시드는 `i`의 순수 함수(§MC2), 집계는 요약하기 전에 정렬(§MC4), 평균은 정렬 + Neumaier(§MC6).

- **참조 구현은 동기, 단일 스레드입니다:** `runMonteCarlo(nodes, edges, config): MonteCarloResult` — 순수 함수. 먼저 내놓으며 언제나 대체 경로입니다.
- **병렬 드라이버** `runMonteCarloParallel(nodes, edges, config, options)`는 참조와 **같다고** 비교되는 결과를 돌려줘야 합니다.
  - 각 Worker는 **한 번** 초기화합니다: `init(nodes, edges, normalizedConfig)`. 배치마다 그래프를 다시 보내지 않습니다. `SharedArrayBuffer`도 쓰지 않습니다.
  - 작업은 반열린 실행 번호 범위 `[startRun, endRun)`입니다.
  - 응답은 **구조화된 봉투**입니다. 수들은 평평한 `Float64Array` 하나이며, 그 안에 머리 정보를 넣지 않습니다.

    ```ts
    type WorkerBatchResult = {
      startRun: number
      endRun: number                 // half-open: covers startRun … endRun-1
      poolIds: string[]              // the normalized tracked order
      steps: number
      values: Float64Array           // run-major, see below; values.buffer is Transferable
    }
    ```

  - **실행 우선 배치**, `poolCount = poolIds.length`, `localRun = run − startRun`:

    ```
    index = ((localRun * (steps + 1) + step) * poolCount) + poolIndex
    ```

  - `values.buffer`는 복사하지 않고 넘깁니다. 메인 스레드는 각 배치를 전역 저장소의 그 배치 `[startRun, endRun)` 자리에 합치고, 모든 실행이 들어오면 한 번 집계합니다.
  - **최종 결과는 `workers` 수나 `batchSize`와 관계없이 바이트 단위로 같습니다.**
  - **거부된 실행의 실패도 마찬가지입니다**(§MC3.1, #935). Worker는 거부된 실행의 번호를 오류와 함께 보냅니다(`{ type: 'error', message, run }`, `run`은 0부터). 드라이버는 보고된 가장 낮은 번호를 기억하고, 그 번호 이상에서 시작하는 작업은 나눠 주지 않으며, 그보다 앞에서 시작하는 작업이 모두 돌아오면 실패합니다. 더 낮은 거부가 오면 그것으로 바꿉니다. 실행 번호가 없는 오류(Worker 자신의 실패)와 Worker 충돌은 호출을 즉시 실패시키며, 기다리는 동안의 취소도 여전히 즉시 끝냅니다.
  - 휴대용 단일 파일 빌드: `vite-plugin-singlefile`을 통한 Worker 인라인은 구현 확인 지점입니다(1부의 `TextEncoder`와 같은 종류의 확인). 성립하지 않으면 병렬 드라이버는 **후속 커밋**이 되며, 동기 경로는 여전히 올바른 결과를 냅니다.

### MC7.2 취소

`signal.aborted`는 **배치 경계에서** 확인합니다(실행 도중에는 절대 확인하지 않음). 중단되면 `runMonteCarlo` / `runMonteCarloParallel`은 **`AbortError`를 던지며**, `MonteCarloResult`를 돌려주지 않습니다. 오류는 `completedRuns`를 담습니다(상태 표시용). 임시 미리 보기는 던지기 전에 버립니다.

- 취소한 실행의 부분 데이터를 보존하는 것은, 자체 설계가 필요한 별도의 이후 기능입니다.

### MC7.3 진행 상황과 임시 미리 보기

`onProgress`는 **별도의 가벼운 타입**이며, 진행 중의 값이 저장이나 내보내기 경로에 절대 닿지 않도록 `MonteCarloResult`와 구조적으로 호환되지 않습니다.

```ts
type MonteCarloProgress = {
  provisional: true
  completedRuns: number
  totalRuns: number
  progress: number               // completedRuns / totalRuns ∈ [0, 1]
  preview?: {
    // a limited UI-only summary — e.g. current p50 band per tracked pool.
    // NO final.values, NO frozen-method quantiles, NO CSV/JSON export fields.
  }
}
```

`onProgress(p: MonteCarloProgress)`는 적어도 `progressEvery`번의 실행이 끝날 때마다, 그리고 정상 완료 때(`completedRuns === totalRuns`) 한 번 불립니다. 결과에 대해 부수 효과가 없으며(I11), 중단으로 던진 뒤에는 불리지 **않습니다**. `preview`의 내용은 참고용이며 동결된 방법 정의의 대상이 아닙니다. 돌려준 `MonteCarloResult`만 그 대상입니다.

### MC7.4 메모리 한도

정확한 R-7 분위수를 구하려면, 추적하는 풀마다 단계마다 `runs`개의 값을 모두 들고 있어야 합니다.

```
cells = runs × (steps + 1) × trackedPoolCount
```

- **`cells > CELL_LIMIT`(5_000_000) ⇒ 설정은 어떤 실행도 하기 전에 거부됩니다.** 오류는 세 조절 값(`runs`, `steps`, `tracked`)을 밝히고 예상 사용량을 보고합니다.

  ```
  seriesCells   = runs × (steps + 1) × trackedPoolCount     // f64 band storage (main thread)
  finalCells    = runs × trackedPoolCount                    // final.values
  sortBuffer    ≈ runs × trackedPoolCount                    // transient, one (pool,t) column reused
  workerBuffers ≈ workers × batchSize × (steps + 1) × trackedPoolCount   // batch envelopes alive at once
  projectedBytes ≈ (seriesCells + finalCells + sortBuffer + workerBuffers) × 8   + JS array / structured-clone overhead
  ```

  `workerBuffers` 항은 동기 경로(`workers = 1`, 한 번에 배치 버퍼 하나)에도 포함하므로, 예상값은 상한입니다.

- 경고하고 실행하는 것은 선택지가 **아닙니다**.
- 나중에 한도를 올리려면 띠 저장을 `TypedArray`로 바꾸고 실제 Worker 전송 비용을 측정해야 합니다. 한도를 넘는 경우의 의도된 탈출구는 `loop-mc/2` 스트리밍/t-digest 경로(근사 분위수, 제한된 메모리)입니다.

---

## MC8. 결과 구조

### MC8.1 JSON — `MonteCarloResult`

```ts
type MonteCarloResult = {
  spec: 'loop-mc/1'
  seedSpec: 'loop-mc-seed/1'
  rngSpec: 'loop-rng/1'
  config: RunConfig
  completedRuns: number          // always == config.runs (cancel throws, §MC7.2)
  droppedTracked: string[]

  pools: { id: string; label: string }[]     // tracked Pools, in graph order
  runSeeds: number[]             // runSeeds[i] = runSeed(config.baseSeed, i); length runs

  endedRuns: { atOrBeforeStep: number[] }    // length steps+1, monotone

  series: Record<string /* poolId */, {
    p10: number[]; p50: number[]; p90: number[]
    mean: number[]; min: number[]; max: number[]
  }>                              // each array length steps+1

  final: Record<string /* poolId */, {
    values: number[]              // terminal value per run, in RUN-INDEX order; length runs
    summary: { p10: number; p50: number; p90: number; mean: number; min: number; max: number }
  }>
}
```

- `cancelled` 필드는 없습니다. 취소는 결과 상태가 아니라 예외입니다.
- `final[P].values[i]`는 실행 `i`에서 마지막으로 실행된 단계의 풀 `P` 값입니다(이어 채우기 뒤의 `t = steps` 값과 같음). `runSeeds[i]`와 짝지을 수 있도록 **실행 번호 순서**로 둡니다.
- 필드 순서와 배열 인덱스는 동결된 약속의 일부입니다(바이트 단위로 안정된 JSON).

### MC8.2 CSV

평평한 파일 세 개이며, `\n`으로 끝나고, 라벨은 `replace(/[",\n]/g, ' ')`로 정리합니다(기존 타임라인 CSV와 같음).

**`montecarlo-series.csv`** — `(step, pool)`마다 한 행:
```
step,pool,p10,p50,p90,mean,min,max
```

**`montecarlo-final.csv`** — 실행마다 한 행, 풀을 가로로 펼치고 시드를 행 안에 둡니다. **행은 실행 번호 순서**이므로, 행 `i`는 `result.runSeeds[i]`, `result.final[P].values[i]`와 정확히 대응합니다. 이 파일 하나만으로 모든 실행을 재현합니다. 별도의 시드 표는 없습니다.
```
run,seed,<PoolLabelA>,<PoolLabelB>,...
0,1119822658,...
1,2846739420,...
```

**`montecarlo-final-summary.csv`** — 풀마다 한 행(`pool` = 그 라벨):
```
pool,p10,p50,p90,mean,min,max
```

단위를 지정한 문서는 SEMANTICS-M4.md §M4-6이 정한 대로 이 파일들에 더하고, JSON에는 MC8.1의 필드 뒤에 더합니다. 그 밖의 모든 문서에는 이 파일들이 전부입니다.

---

## MC9. 시험 벡터 초안

실제 `loop-rng/1` 엔진 + `loop-mc-seed/1` + 위의 `quantile` / Neumaier 정의에서 나온 값입니다. 검토 때 동결했습니다.

### `runSeed(baseSeed = 1, i)` — `loop-mc-seed/1`

| i | 키 | FNV-1a (`mix32.hash`) | `runSeed` (`mix32.out`) |
|--:|---|---|--:|
| 0 | `1\|run\|0` | `0x20d40ea1` | 1119822658 |
| 1 | `1\|run\|1` | `0x1fd40d0e` | 2846739420 |
| 2 | `1\|run\|2` | `0x1ed40b7b` | 1652246540 |
| 3 | `1\|run\|3` | `0x1dd409e8` | 2344041868 |
| 4 | `1\|run\|4` | `0x24d414ed` | 2234127498 |
| 5 | `1\|run\|5` | `0x23d4135a` | 2381107215 |
| 6 | `1\|run\|6` | `0x22d411c7` | 3605042148 |
| 7 | `1\|run\|7` | `0x21d41034` | 3442733231 |

### V1 — 소스 `[1-3]` → 용량 제한 없는 풀 P, `baseSeed 1`, `runs 8`, `steps 3`

실행별 `P` 궤적(`t = 0…3`), 실행 0…7:

```
[0,3,6,9] [0,3,4,6] [0,3,5,6] [0,2,4,7] [0,1,2,3] [0,2,3,5] [0,2,5,8] [0,2,5,7]
```

`P`의 집계 띠:

| t | 정렬된 값 | p10 | p50 | p90 | mean | min | max |
|--:|---|--:|--:|--:|--:|--:|--:|
| 0 | 0,0,0,0,0,0,0,0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1,2,2,2,2,3,3,3 | 1.7 | 2 | 3 | 2.25 | 1 | 3 |
| 2 | 2,3,4,4,5,5,5,6 | 2.7 | 4.5 | 5.3 | 4.25 | 2 | 6 |
| 3 | 3,5,6,6,7,7,8,9 | 4.4 | 6.5 | 8.3 | 6.375 | 3 | 9 |

`p10` 값은 반올림해 보여 줍니다. 고정 값 검사는 계산된 배열을 비교합니다(예: `p10[t=1]`은 `1 + 0.7·(2 − 1)` = IEEE-754에서 `1.7000000000000002`). 손 계산 확인: `t = 3`의 `p90`은 `n = 8`, `h = 6.3`, `x[6] + 0.3·(x[7] − x[6]) = 8 + 0.3 = 8.3`. ✔ `t = 2`의 `p50`은 `h = 3.5`, `x[3] + 0.5·(x[4] − x[3]) = 4 + 0.5 = 4.5`. ✔

### V2 — 섞인 종료 + 이어 채우기

`Source [1-3] → P(cap 6)`; `P —[4, pull all]→ End Z`. `baseSeed 1`, `runs 8`, `steps 6`.

| 실행 | endedAtStep | `P` 궤적 `t = 0…6` |
|--:|--:|---|
| 0 | 3 | 0,3,6,2,2,2,2 |
| 1 | 3 | 0,3,4,2,2,2,2 |
| 2 | 3 | 0,3,5,2,2,2,2 |
| 3 | 3 | 0,2,4,2,2,2,2 |
| 4 | 5 | 0,1,2,3,6,2,2 |
| 5 | 4 | 0,2,3,5,2,2,2 |
| 6 | 3 | 0,2,5,2,2,2,2 |
| 7 | 3 | 0,2,5,2,2,2,2 |

`endedRuns.atOrBeforeStep[0…6] = [0, 0, 0, 6, 7, 8, 8]`. 각 실행의 `endedAtStep`부터는 `P` 열이 반복되므로(이어 채우기), 그 구간의 띠는 평평해집니다.

### Neumaier 대 단순 합 (평균의 안정성)

`xs = [1e16, 1, −1e16, 1, 1, 1]`. 왼쪽에서 오른쪽으로 더하는 단순 합은 순서에 달려 있습니다(주어진 순서로는 `3`, 오름차순 정렬 뒤에는 `0` — 작은 항이 사라짐). 오름차순으로 정렬한 배열에 대한 `neumaier`는 `4`(정확)를 돌려줍니다. 이 명세의 평균은 뒤의 것을 씁니다.

### 통계 허용 오차 벡터 (큰 `runs`, 범위로 검사)

결정론적이지만(고정된 `baseSeed`), 정확히 같은지가 아니라 허용 오차로 검사합니다. RNG의 품질이 아니라 연결 배관을 확인하는 것입니다.

- **S1** — `Source [1-3] → uncapped P`, `runs 20000`, `steps 10`. `E[1-3] = 2` ⇒ `E[P@t] = 2t`. `|mean[t] − 2t| < 0.05`이고 `p50[t]`가 `2t`의 `±1` 안에 있음을 검사합니다.
- **S2** — 확률 게이트(Gate), 가중치 `[1, 3]`, 단계마다 한 단위를 보냄, `runs 20000`, `steps 1`. 가중치 3인 갈래로 간 비율 ∈ `0.75 ± 0.01`.
- **S3** — 단계마다 `2D6`을 풀로, `runs 20000`, `steps 1`. `mean[1] ∈ 7 ± 0.1`, `p10[1] ∈ [4, 5]`, `p90[1] ∈ [9, 10]`.

- **I11 테스트** — 같은 `RunConfig`를 `workers: 1`, `workers: 4`, 섞은 배치 순서로 실행하면 모두 바이트 단위로 같은 `series`와 `final`을 냅니다.

---

## MC10. 불변 조건 (추가)

I1–I10은 바뀌지 않습니다.

| # | 불변 조건 |
|---|---|
| **I11** | **실행 불변성.** Worker 수, 배치 크기, 실행 순서, 진행 보고 주기, 동기냐 비동기냐와 관계없이 `MonteCarloResult`의 모든 필드는 비트 단위로 같습니다. 근거: 실행별 시드는 `i`의 순수 함수(§MC2), 집계는 요약하기 전에 정렬(§MC4), 평균은 정렬 + Neumaier(§MC6). |
| **I12** | **몬테카를로 결정론.** 같은 그래프 + 같은 `RunConfig` ⇒ 모든 호출과 모든 기계에서 같은 `MonteCarloResult`. `runMonteCarlo`는 `(nodes, edges, config)`의 순수 함수이고, `loop-mc/1` + `loop-mc-seed/1` + `loop-rng/1`은 모두 고정되어 있습니다. |

---

## MC11. 해결됨 (최종 검토 회차)

1. **`montecarlo-final.csv`** — 행마다 시드를 안에 둠(`run,seed,<pools…>`), 행은 `runSeeds[]`와 맞는 실행 번호 순서. 파일 하나로 모든 실행을 재현하며 별도의 표는 없음(§MC8.2).
2. **임시 미리 보기** — 별도의 가벼운 타입 `MonteCarloProgress`(`provisional: true`)로, `MonteCarloResult`와 구조적으로 호환되지 않음. `final.values`도, 동결된 방법의 분위수도, 내보내기 필드도 없음. 취소하면 `AbortError` 전에 버림(§MC7.3).
3. **Worker 전송** — 구조화된 봉투(`{ startRun, endRun, poolIds, steps, values }`) 안의 평평한 실행 우선 `Float64Array` 하나, 배열 안에 머리 정보 없음, `values.buffer`는 Transferable, `index = ((localRun·(steps+1) + step)·poolCount) + poolIndex`(§MC7.1).

`SEMANTICS-B2.md`와 §MC9의 벡터는 이번 회차로 **동결**되었습니다.

---

## MC12. 결정 기록 (이 부분)

1. **`loop-mc-seed/1`** → `runSeed(baseSeed, i) = mix32("<baseSeed>|run|<i>").out` — FNV-1a 32비트 **다음에 `mulberry32` 출력 하나**, `loop-rng/1`과 공유하는 섞기 경로. `i`는 0부터. 벡터는 §MC9.
2. **분위수** → `(n−1)q`에 대한 R-7 / 선형, `n ≥ 1`, 언제나 오름차순 정렬 뒤. `p10/p50/p90`만. `p25/p75`는 결과 명세 버전을 올릴 때까지 미룸.
3. **평균** → `neumaier(sortedAsc) / n` — 순서와 무관하도록 정렬, 크기가 섞일 때의 정확도를 위해 Neumaier.
4. **일찍 끝난 실행** → 멈추고, `endedAtStep`을 기록하고, 마지막 값을 이어 채움(정확). 모든 단계에서 `n`이 일정.
5. **`CELL_LIMIT = 5_000_000`**, `cells = runs × (steps+1) × trackedPoolCount`, 예상 메모리 보고와 함께 미리 거부. 경고하고 실행하지 않음.
6. **취소** → `AbortError`를 던짐, `MonteCarloResult` 없음. 먼저 미리 보기를 버림. `completedRuns`는 상태 표시용. 미리 보기는 별도의 `MonteCarloProgress` 타입(`provisional: true`)이며 내보내기 경로가 없음.
7. **`final`** → 실행 번호 순서의 `values` + `summary`. 공개 결과에 `sorted`도, 히스토그램도 없음. `montecarlo-final.csv` = `runSeeds[]`와 맞는 실행 번호 순서의 `run,seed,<pools…>` — 그것만으로 모든 실행을 재현.
8. **Worker** → Worker마다 그래프를 한 번 초기화. 작업은 반열린 `[startRun, endRun)`. 응답은 **실행 우선** 평평한 `Float64Array` 하나를 담은 구조화된 봉투(`index = ((localRun·(steps+1)+step)·poolCount)+poolIndex`), `values.buffer`는 Transferable, 배열 안 머리 정보 없음. 배치마다 그래프를 보내지 않고, SAB 없음. 동기 순수 구현이 먼저이며, 병렬 드라이버는 동기 핵심 + 집계 + 내보내기가 통과한 뒤의 마지막 독립 확인 지점.
9. **템플릿 `recommendedRunConfig`** → `{ baseSeed, runs, steps }`를 템플릿 메타데이터에만 둠(`GraphDoc`에는 절대 두지 않음). `tracked` 없음.
10. **메모리 예상**은 메인 스레드 저장과 함께 `workerBuffers ≈ workers · batchSize · (steps+1) · trackedPoolCount`를 포함.
11. **불변 조건** → I11(실행 불변성), I12(몬테카를로 결정론).
