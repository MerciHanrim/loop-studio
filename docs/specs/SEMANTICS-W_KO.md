> **번역 안내.** 이 문서는 [`SEMANTICS-W.md`](SEMANTICS-W.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-W.md`
> - 번역 기준 커밋: `cd5d817d5d38185b54a0dba0bc2fd8979e628729` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
>
> **읽기 전에.** 이 문서는 워크스페이스 파일의 첫 형식 `loop-workspace/1`을 정합니다. 화면에서는 ‘내보내기’ 메뉴의 ‘워크스페이스 JSON’입니다. [`SEMANTICS-W2.md`](SEMANTICS-W2.md)([한국어판](SEMANTICS-W2_KO.md))의 `loop-workspace/2`가 `mc.engineRevision`과 그것을 읽는 규칙을 더하고, 나머지는 모두 이 문서를 이어받습니다. §W3.1과 §W5에는 동결 뒤에 더한 정오표가 들어 있으며, 각 정오표는 날짜와 이슈 번호를 달고 있습니다. 코드 블록, 필드 이름, 상수는 원문 그대로입니다.

# 워크스페이스 내보내기 / 가져오기

```
Spec ID: loop-workspace/1
Status:  Frozen
```

**동결**(2026-08-28). 이 문서는 구현의 고정된 목표입니다. 이후의 동작 변경은 새 문서(`loop-workspace/2`)의 새 명세 id이며, `loop-state/1 → loop-state/2`와 똑같습니다. 이 파일은 오타 / 설명 문장 수정만 받습니다. **그 문서가 있습니다:** [`SEMANTICS-W2.md`](./SEMANTICS-W2.md)(`loop-workspace/2`, 2026-11-01)가 `mc.engineRevision`과 그것을 읽는 규칙을 더합니다. 나머지는 모두 여기서 이어받습니다.

*워크스페이스 파일이 무엇인지*, *무엇을 나르는지*, *어떻게 복원되는지*를 정합니다.

그래프 / 엔진 / 몬테카를로 명세와 독립적이며, 그 위에 얹힙니다. 다이어그램이 *실행되는* 방식은 절대 바꾸지 않습니다. 실행을 둘러싼 앱 상태를 저장하고 복원할 뿐입니다. `SEMANTICS.md`, `SEMANTICS-B1.md`, `SEMANTICS-B2.md`, `SEMANTICS-S.md`, `SEMANTICS-S2.md`는 영향을 받지 않습니다.

---

## W0. 범위

**더하는 것**

- **워크스페이스 파일** — 같은 `loop-studio/graph` 문서에 선택적인 최상위 키 `workspace` 하나를 더한 것입니다. 실행 설정, 마지막으로 **완료된** 몬테카를로 결과, 타임라인 보기 상태, 캔버스 뷰포트, **검증된 시뮬레이션 스냅숏**을 담습니다.
- **`Export ▾`에 두 번째 항목이 생깁니다** — `Graph JSON`(지금의 동작, 바이트 단위로 같음)과 `Workspace JSON`.
- **가져오기가 스스로 알아봅니다.** 파일 입력 하나, 코드 경로 하나: `workspace` 키가 없는 파일은 지금과 똑같이 불러오고, `workspace` 키가 있는 파일은 워크스페이스도 방어적으로 복원합니다.

**v1의 범위 밖** — 여러 문서 / 프로젝트 파일; 외부 자산 끼워 넣기; `workspace` 페이로드의 버전 간 이전(`loop-workspace/2`가 자기 리더를 정함); 클라우드 동기화, 공유 URL, 워크스페이스 자동 저장(localStorage는 여전히 **그래프만** 보관함).

**바뀌지 않는 것** — 그래프 쪽 절반은 그래프 내보내기와 *같은* `serialize()` 경로가 씁니다(스키마, 핸들 id, `recommendedRunConfig` 동일). 그래프 스키마는 `version: 1` 그대로이며, `workspace`는 덧붙는 선택 항목입니다. 예전 빌드는 모르는 최상위 키를 무시합니다.

---

## W1. 파일 모양

```jsonc
{
  "schema": "loop-studio/graph",
  "version": 1,
  "nodes": [ /* … */ ],
  "edges": [ /* … */ ],
  "recommendedRunConfig": { /* … optional, as today … */ },

  "workspace": {
    "schema": "loop-workspace/1",
    "version": 1,

    "mc": {
      "config": { "baseSeed": 1, "runs": 200, "steps": 30, "tracked": ["pool_x"] },
      "result": { /* a MonteCarloResult — omitted if none, or per §W4 */ },
      "resultOmitted": "size-limit",        // present ONLY when a result existed but was left out; see §W4
      "resultGraphDigest": "<sha-256 hex — semantic digest of the graph that PRODUCED the result; §W3>",
      "stale": false
    },

    "view": {
      "timeline": "distribution",           // "live" | "distribution"
      "distributionPoolId": "pool_x",       // selected Pool in the band chart, or null
      "showMean": false
    },

    "canvas": { "x": -120.5, "y": 40, "zoom": 1.25 },

    "simulation": {
      "seed": 1,                            // uint32 — the PlayBar single-run seed (simStore.seed), NOT mc.config.baseSeed
      "step": 7,
      "ended": false,
      "values": { "pool_x": 12, "pool_y": 0 },
      "fired": ["pool_x_drain"],
      "triggerQueue": [ { "edgeId": "t1", "target": "d", "deliveryStep": 9 } ],
      "stateEvents": [ /* the StateEvent[] from the step that produced `step` */ ],
      "series": [ { "step": 0, "values": { /* … */ } } /* … ≤ MAX_SERIES entries … */ ]
    }
  }
}
```

새 컨테이너 스키마 대신 안쪽 키를 쓰는 이유: 지금의 가져오기는 `nodes` / `edges`를 그대로 읽고, 예전 빌드는 `workspace`를 무시하고도 그래프를 열며, 새 빌드는 키가 있는지로 일반 그래프와 워크스페이스를 구별합니다 — 스키마를 올리지 않고, `version`이 겹치지도 않습니다. 워크스페이스 파일은 **그 자체로** 올바른 그래프 파일입니다.

---

## W2. 저장 범위

### 포함

| 묶음 | 필드 | 출처 |
|---|---|---|
| **그래프** | `GraphDoc` 전체(`nodes`, `edges`, `recommendedRunConfig`) | `serialize()` — 그래프 내보내기와 동일 |
| **MC 설정** | `baseSeed`, `runs`, `steps`, `tracked` | `mcStore.config` |
| **MC 결과** | 마지막으로 **완료된** `MonteCarloResult` + `stale` + `resultGraphDigest`(§W3); 또는 없음; 또는 `resultOmitted`와 함께 생략(§W4) | `mcStore.result` / `mcStore.stale` / `mcStore.runGraph`의 다이제스트 |
| **보기** | 타임라인 모드, 선택된 분포 풀, 평균선 토글 | `mcStore.view` + 띠 차트 선택(**스토어로 옮김 — §W7**) |
| **캔버스** | 뷰포트 `{ x, y, zoom }` | React Flow `getViewport()` |
| **시뮬레이션 스냅숏** | **`seed`**(PlayBar의 단일 실행 시드), `step`, `values`, `ended`, `fired`, `triggerQueue`, `stateEvents`(`step`을 만든 단계의 것), `series`(한도가 있는 타임라인, ≤ `MAX_SERIES`) | `simStore` |

`seed`는 PlayBar가 편집하는 **현재 단일 실행 시드**(`simStore.seed`)이며, `mc.config.baseSeed`와 별개입니다. 이것이 없으면 무작위 단계를 지나 실행을 이어 갈 때 같은 추출을 재현할 수 없습니다. 스냅숏의 두 번째 필드로 `step`과 나란히 둡니다.

스냅숏은 **다시 재생할 단계 번호가 아니라 검증된 `SimState` 스냅숏입니다.** 0부터 다시 재생하면 손으로 전달한 `interactive` 펄스, 일부만 소비된 `triggerQueue`, 실행 중간의 시드 변경을 다시 만들 수 없습니다. `{ seed, step, values, ended, fired, triggerQueue }`(`loop-state/1` §S8의 `SimState` 모양에 `seed`를 더한 것)의 스냅숏에 `stateEvents`와 `series`를 더하면 실행을 비트 단위로 복원하고 `step()`이 거기서 이어 갈 수 있습니다. (§W10 D1, D9.)

### 제외

| 묶음 | 이유 |
|---|---|
| `running` / `playing` 상태, **재생 타이머** | 일시적인 제어 상태입니다. 복원된 워크스페이스는 언제나 **일시정지 / 대기**입니다(§W2.1). 타이머는 **절대** 복원하지 않습니다 |
| `AbortController`, Worker 핸들, 진행 중 / 임시 MC 결과, 실행 중의 `completedRuns` | 결과가 아닙니다. §W3은 임시 실행의 저장을 금지합니다 |
| 실행 취소 / 다시 실행 기록(`graphStore.past` / `future`) | 세션 안의 편집 기록입니다. 복원된 파일은 새 기록으로 시작합니다 |
| 열린 대화상자 / 메뉴, 키보드 포커스, 노드 / 연결 **선택** | 일시적인 UI |
| 펄스 / 색조 / 깜박임 애니메이션 상태 | 복원된 `stateEvents` + `step`에서 다시 얻습니다. **애니메이션 자체는 복원할 때 다시 재생하지 않습니다** |
| `lastThroughput` | 세션에 묶인 메모리 안의 성능 힌트 |
| **테마, 언어**, 사용자 전역 환경설정 | 공유되는 문서가 아니라 사용자 / 기기(그들 자신의 `localStorage` 키)에 속합니다 |

### W2.1 복원은 언제나 일시정지이며, 아무것도 자동으로 실행되지 않습니다

가져온 뒤에는, 파일이 어떤 상태에서 저장되었든:

- 스냅숏이 복원되었으면 현재 시뮬레이션은 **`paused`**입니다(단계 / 재생이 복원된 `seed` / `fired` / `triggerQueue`로 `simulation.step`에서 이어 감). 스냅숏이 없었으면 0단계의 **`idle`**입니다;
- 몬테카를로 상태는 **`idle`**, 또는 올바른 `result`가 복원되었으면 **`done`**입니다 — **절대 `running`이 아닙니다**;
- **어떤 실행도 — 현재 시뮬레이션이든 몬테카를로든 — 자동으로 시작하지 않으며**, **타이머도 시작하지 않습니다**;
- 복원된 `stateEvents`는 데이터로(인스펙터, `report`) 쓸 수 있지만, 복원된 단계에 대해 이동하는 펄스 / 색조 / 깜박임을 다시 재생하지 **않습니다**.

---

## W3. 결과 일관성 — `runGraph`에서 계산하는 의미 다이제스트

`MonteCarloResult`는 그것이 실행된 그래프에 대해서만 뜻이 있습니다. 파일은 **의미 다이제스트**로 둘을 묶습니다 — 엔진이 계산하는 것을 바꾸는 필드만의 해시이므로, 겉모양만 바꾸는 편집(이동, 이름 바꾸기)은 결과를 오래된 것으로 만들지 **않습니다**(순수한 `label` 변경이 이미 올리지 않는 `simulationRev`와 맞춤).

### W3.1 의미 다이제스트

`semanticDigest(graph)` =

1. 각 노드를 `{ id, kind, activation?, mode?, distribution?, initial?, capacity?, value?, … }`로 **투영**합니다 — 엔진에 관련된 모든 필드(정확한 목록은 §W11)이며, `position`, `label`, `selected`, 표시용 필드는 모두 **뺍니다**. **정오표 (이슈 #409, 2026-10-30):** `parameter` 노드의 `value`는 **loop-model/2 투영에서만** 투영합니다 — `SEMANTICS-M2.md` §M2-8부터 `flow: "@p"`와 액티베이터 파라미터 항이 매 단계 그것을 해석하므로, 그것이 다른 두 문서는 다른 실행을 계산하며 다이제스트를 공유하면 안 됩니다. v1에서는 그 값이 엔진 입력이 아니며 바이트는 바뀌지 않습니다(M2-INV-9). `min` / `max` / `step` / `unit`, 데이터 가져오기 출처 키, 레지스터의 `expr`은 빠진 채로 둡니다. `loop-workspace/2`는 없습니다: 파일 모양이 바뀌지 않습니다. **호환:** 이 정오표 전에 내보낸 워크스페이스 파일로, v2 그래프에 파라미터가 있는 것은 예전 투영의 다이제스트를 담고 있습니다. 가져올 때 비교가 실패하고, 저장된 결과는 §W3.2 알림과 함께 `stale: true`로 붙습니다. 한 번뿐이며, 다시 실행하면 지워집니다. 파라미터가 없는 파일과 v1 파일은 영향이 없습니다. **정오표 (검토 M2, 2026-11-21):** 풀의 `resourceType`은 `loop-model/3`부터, 엔진이 읽는 대로 정규화해서(§M4.1: trim, NFC), 그리고 값이 있을 때만 투영합니다. 그 버전부터 그것은 풀의 연결에 종류를 주며(`SEMANTICS-M3.md` §M3-2), 이는 실행을 거부할 수 있고, `loop-model/4`부터는 풀의 `unit`이 무엇을 뜻하는지 말합니다. 풀의 `unit`은 이미 `loop-model/4`부터 투영되었습니다. 소스의 `resourceType`은 어느 층도 읽지 않으므로 빠진 채로 둡니다. **호환:** 이 정오표 전에 내보낸 워크스페이스 파일로, 그래프가 `loop-model/3` 이상이고 종류가 있는 풀이나 자원 연결을 가진 것은 예전 투영의 다이제스트를 담고 있습니다. 가져올 때 비교가 실패하고, 저장된 결과는 §W3.2 알림과 함께 `stale: true`로 붙습니다. 한 번뿐이며, 다시 실행하면 지워집니다. `loop-model/3` 미만의 파일과, 어떤 풀이나 연결에도 종류가 없는 파일은 영향이 없습니다. 확인된 범위 안내(`modelKey`, `src/model/runGuide.ts`)는 양쪽에서 같은 투영을 읽으므로 영향이 없습니다.
2. 각 연결을 `{ id, source, target, sourceHandle, targetHandle, kind, flow? | weight?, mode?, delay?, expr? }`로 **투영**합니다 — 경로, 흐름, RNG 키, 상태 의미에 영향을 주는 모든 필드이며, 표시용 필드는 **뺍니다**. 자원 연결 자신의 `resourceType`은 `loop-model/3`부터 풀과 같은 규칙으로 투영합니다(위 정오표 M2).
3. `recommendedRunConfig`와 그 밖의 문서 수준 참고용 메타데이터를 **뺍니다**.
4. 노드와 연결을 `id`로 **정렬**하고, 각 객체 안에서 키를 **고정된 순서**로 냅니다(§W11에서 정함).
5. 그 정규 JSON의 UTF-8 바이트의 `SHA-256`(소문자 16진수).

RNG 결정론은 요소 **id**에 기댑니다(`sample(seed, step, elementId, …)`). 그래서 추출의 키가 되는 id는 모두 투영에 들어 있습니다.

### W3.2 어느 그래프를 해시하는가

- **`resultGraphDigest`는 이후의 내보내기가 아니라 *실행*에 묶입니다.** **몬테카를로 실행이 완료될 때만** 만들어집니다 — `semanticDigest(runGraph)`이며, `runGraph`는 그 실행이 실제로 돌린 그래프입니다 — 그리고 그 뒤로 결과와 함께 바뀌지 않고 다닙니다.
- **실행 중에 문서가 바뀌었으면 결과는 도착할 때부터 `stale`입니다**(이슈 #407, 2026-10-30). `run()`은 시작할 때 그래프와 `simulationRev`를 붙잡으며, 편집은 실행을 절대 취소하지 않습니다. 완료될 때 붙잡은 rev를 현재 `simulationRev`와 비교합니다: 같으면 → `stale: false`, 다르면 → `stale: true`이며, 결과, `runGraph`, `runRev`, 다이제스트는 모두 시작 그래프의 것입니다. 그 표시와 비활성화된 내보내기는 완료 뒤의 편집이 `simulationRev` 구독을 통해 만드는 것과 정확히 같습니다. 현재 rev에서 완료된 다음 실행이 그것을 지웁니다.

  *설명 주석 (#643, 2026-12-02):* `runGraph`와 `runRev`는 `run()`이 시작할 때 붙잡는 그래프와 rev를 가리킵니다. 스토어는 더 이상 그 이름의 필드를 두지 않습니다. 아무도 그것을 읽지 않았기 때문입니다. 붙잡은 그래프는 실행 자신의 사본이며, 다이제스트는 거기서 만들어집니다. 붙잡은 rev는 도착할 때의 `stale`을 정하며 `lastThroughput.rev`로 보관됩니다.
- **다른 문서는 실행을 취소합니다**(검토 S3, 2026-11-21). 편집은 다른 문서가 아닙니다. 새 문서, 템플릿, 파일, 공유 링크, 워크스페이스는 다른 문서입니다(`graphStore.documentRev`; 리비전 적용은 편집입니다). 그것을 열면 진행 중인 실행을 중단하고 놓아 줍니다: 그 실행이 나중에 무엇을 답하든(결과, 취소, 진행) 지금 열린 문서의 어떤 것도 바꾸지 않으며, 취소는 그 문서에서 시작한 실행에만 닿습니다. 상태는 취소가 떠나는 것처럼 `running`을 떠나며(결과가 있으면 `done`, 없으면 `idle`), "취소됨" 안내는 없습니다.
- **취소는 실행 뒤에 오면 언제든 실행을 끝냅니다**(#620 2번 항목). 세션의 첫 실행이 아직 Worker 코드를 불러오는 중에도 그렇습니다: 실행은 끝까지 가지 않고 취소로 끝납니다(새 결과 없음; 이전 결과가 있으면 남음).
- **내보내기**에서: 저장된 `resultGraphDigest`를 **그대로** 씁니다. **내보낼 때 현재 그래프에 대해 다시 계산하지 않습니다.** 특히 결과가 *워크스페이스 파일에서 복원된* 것이면, 원래의 `resultGraphDigest`가 다음 `Workspace JSON`으로 그대로 넘어갑니다 — 오래된 것으로 불러온 결과를 다시 저장하면서 현재 그래프의 다이제스트를 다시 달면 안 됩니다(그러면 다음 가져오기에서 새것처럼 보입니다).
- **가져오기**에서: `semanticDigest(file.nodes, file.edges)` — 현재 그래프 — 를 다시 계산해 파일의 `resultGraphDigest`와 비교합니다:
  - **같으면** → 결과를 붙입니다. `stale` = 파일이 기록한 값입니다(사용자가 보관한 오래된 결과를 파일이 정당하게 담을 수 있습니다);
  - **다르면** → 결과를 붙이되 **`stale: true`**로 강제하고, 한 줄 알림("저장된 분포는 이 그래프의 이전 버전에서 나온 것입니다")을 냅니다;
  - 어느 쪽이든 그래프는 언제나 불러옵니다.

그래서 다이제스트에는 정확히 하나의 출처(완료된 실행의 `runGraph`)와 정확히 하나의 소비자(가져오기 때의 비교)가 있습니다. 내보내기도 복원도 그것을 다시 쓰지 않습니다.

### W3.3 손상 / 임시

- 구조가 올바르지 않은 `result`(`pools` 없음; `series` 길이 ≠ `steps + 1`; `runSeeds` 길이 ≠ `runs`; 유한하지 않은 수; 그래프에 없는 id) → 경고와 함께 **버립니다**. 그래프와 워크스페이스의 나머지는 정상적으로 불러옵니다.
- **임시 / 진행 중** 결과는 **절대 쓰지 않습니다**. `mcStore.status === 'running'`인 동안 `Workspace JSON`은 쓸 수 없습니다(또는 `mc.result`를 생략합니다). `status === 'done'`만 자격이 있습니다.

---

## W4. 크기 한도 — 측정하고, 전부 아니면 전무, 잘라 내기 없음

파일 크기는 몬테카를로 결과가 대부분을 차지합니다. 배열을 잘라 내면 §W3 불변 조건이 깨지므로, **조용한 잘라 내기는 금지**이며 **일부만 담은 결과는 절대 쓰지 않습니다**.

`WORKSPACE_MAX_BYTES = 8 * 1024 * 1024` (8 MiB) — 직렬화된 **파일**에 대한 강한 한도이며, UTF-8 바이트 길이로 (추정이 아니라) 측정합니다.

**`Workspace JSON`에서의 처리 순서:**

1. 페이로드 전체를 **결과와 함께** 직렬화하고 바이트 길이를 측정합니다.
2. **≤ 한도** → 씁니다. 끝.
3. **> 한도** → 조용히 쓰지 않습니다. 파일이 *N* MiB가 될 것이라고(한도 8 MiB, 대부분 *R*회 실행 분포) 사용자에게 보여 주고 **결과 없이 저장** 또는 **취소**를 내놓습니다.
4. "결과 없이 저장"이면: `mc.result`를 빼고, **`mc.resultOmitted: "size-limit"`**을 정하고, 다시 직렬화하고, **다시 측정합니다**.
5. **그래프 + 스냅숏만으로도 > 한도** → 분명한 메시지와 함께 **강한 거부**(그래프 / 타임라인 기록 자체가 워크스페이스 파일로는 너무 큼; 일반 **Graph JSON**은 여전히 동작).

`resultOmitted`는 메타데이터일 뿐입니다 — 가져올 때 "파일이 너무 커서 저장된 워크스페이스에 분포가 빠졌습니다. 몬테카를로를 다시 실행해 다시 만드세요."라는 알림을 냅니다. 결과가 있거나 한 번도 실행되지 않았으면 이 키는 없습니다.

§W11은 UI가 내보내기 전에 경고할 수 있도록 측정한 셀당 바이트를 기록합니다. 결과 자격 사전 검사는 여전히 엔진의 `CELL_LIMIT`(5 000 000셀)을 따르지만, 1단계의 바이트 측정이 기준입니다.

---

## W5. 가져오기 안전

그래프는 잘못된 `workspace`에도 언제나 살아남아야 합니다. **원자적 복원 순서**(§W5.1)는 필드별 검증만큼 중요합니다.

1. 기존 `deserialize()` 경로로 **그래프를 먼저 파싱하고 불러옵니다.** 이것이 예외를 던지면 가져오기 전체가 지금처럼 실패합니다 — `workspace`는 보지 않습니다.
2. `workspace`가 없으면 → 끝(일반 그래프, 새 세션 상태). **일반 그래프 가져오기는 그래프 가져오기가 이미 하는 것(`simulationRev` 올림 → 시뮬레이션 초기화, MC 오래됨) 이상으로 현재 몬테카를로 / 보기 / 시뮬레이션 상태를 건드리지 않습니다** — 기존 규칙은 바뀌지 않습니다.
3. **정확히 일치할 때만** 복원합니다: `workspace.schema === 'loop-workspace/1'` **그리고** `workspace.version === 1`(엄격함 — 문자열 `"1"`, `1.5`, `0`, 음수는 모두 실패). 그 밖에는 → **그래프만 불러오고**, 한 줄 경고("이 파일에 저장된 워크스페이스는 지원하지 않는 버전입니다. 그래프는 그것 없이 열렸습니다"). 절대 예외를 던지지 않습니다.
4. 그 밖에는 각 부분을 **방어적이고 독립적으로** 복원합니다 — 한 부분의 실패는 *그 부분*만 버립니다:
   - **`mc.config`** — `applyRecommended()`의 검증을 다시 씁니다(유한한 정수 `baseSeed → uint32`, 양수 `runs` / `steps`, `tracked`는 불러온 풀과 그래프 순서로 교집합, 모르는 것은 버림). 올바르지 않으면 기본 설정.
   - **`mc.result`** — §W3(현재 그래프와 의미 다이제스트 비교; 손상 검사; `resultOmitted` → 알림, 결과 없음).
   - **`view`**:
     - `timeline`은 `"live"` / `"distribution"`이어야 하며, 아니면 `"live"`.
     - **`timeline`이 `"distribution"`인데 쓸 수 있는 결과가 없으면 → `"live"`로 돌아갑니다.**
     - `distributionPoolId`는 그래프에 있는 풀 id **이면서** 결과의 추적 대상 풀이어야 합니다. 그렇지 않으면 **첫 번째 올바른 풀**을 쓰고, 없으면 `"live"`로 돌아갑니다.
     - `showMean`은 불리언으로 바꿉니다.
   - **`canvas`** — `x`, `y`, `zoom`은 **유한**해야 하며, `zoom`은 **React Flow의 `[minZoom, maxZoom]`으로 맞춥니다**. 유한하지 않은 것이 있으면 → 건너뜁니다(기본 맞춤을 그대로 둠).
   - **`simulation`** — 가장 엄격합니다:
     - `seed`는 유한한 정수 `→ uint32` 규칙(`simStore.setSeed`와 같음)으로; 올바르지 않으면 → 스토어의 현재 시드.
     - `step`은 음이 아닌 정수, `ended`는 불리언.
     - `values` — 그래프의 노드 id가 아닌 키는 버리고, 각 값은 0 이상의 유한한 수여야 하며, 아니면 그 풀은 자기 `initial`로 돌아갑니다.
     - `fired` — 그래프에 있는 id만 남깁니다.
     - `triggerQueue` — `edgeId`나 `target`이 더 이상 없는 항목은 버리고(`loop-state/1` §S8의 전달 시점 보호), `deliveryStep`을 `> step`인 정수로 바꾼 다음, **정규 `(deliveryStep, edgeId)` 순서로 다시 정렬합니다**.
     - `stateEvents` — 그래프에 있는 연결로 거르고, `edgeId` 오름차순으로 다시 정렬합니다. 형식이 잘못되었으면 배열 전체를 버립니다(다음 `step()`에서 다시 얻음).
     - `series` — 검증하되 **절대 지어내지 않습니다**(어떤 프레임도 바꾸거나, 덧붙이거나, 합성하지 않음):
       - 프레임마다: `values` 키는 현재 그래프의 풀 id **이면서** 값이 유한할 때만 남깁니다(나쁜 키는 그것만 버리며, 빈 프레임도 여전히 올바른 단계 표시입니다);
       - 가장 새로운 **`MAX_SERIES` (400)** 프레임으로 제한합니다;
       - **마지막 프레임의 풀 값은 그 풀의 복원된 현재 값**(`simulation.values`)**과 같아야 합니다.** 같지 않으면 **그 풀의 계열을 버립니다** — 그 키를 *모든* 프레임에서 지웁니다. 프레임 목록, 다른 풀의 계열, 스냅숏은 건드리지 않습니다. 이것은 맞추기가 아니라 검증입니다.
       - 결과: 나쁘거나 어긋난 풀 계열은 그것만 버립니다. **일관되지 않은 `series`는 스냅숏의 나머지를 복원하는 것을 절대 막지 않으며**, 리더는 정당하게 `[]`를 돌려줄 수 있습니다(그러면 스토어의 타임라인은 다음 `Step` / `Reset`에서 다시 만들어짐).
     - `simulation`에서 일관된 스냅숏을 전혀 얻을 수 없으면, **0단계 / 대기**로 복원하고 경고합니다 — 절대 반쯤 정해진 시뮬레이션이 아닙니다.
     - **정오표 (검토 `initError`, 2026-11-21):** 스냅숏은 **엔진이 초기화할 수 있는 그래프에 대해서만** 올바른 머리입니다(`initSim`이 받아들임 — `initial` / `capacity`가 음수이거나 유한하지 않은 풀, 또는 `initial`이 `capacity`보다 큰 풀이 없음). 초기화할 수 없는 그래프라면 스냅숏을 받지 않습니다: 그래프는 쓰인 대로 열리고, 머리는 엔진의 이유(`initError`)와 함께 0단계 / 대기이며, 단계, 재생, 몬테카를로는 거부되고, 경고 하나가 저장된 실행 위치를 복원하지 않았다고 말합니다. 스냅숏의 `seed`만 남깁니다(실행 상태가 아니라 설정이므로). 이 전에는 스냅숏이 이유를 지웠고, 그 값은 작성된 `initial`(음수라도)로 채워졌으며, 단계와 재생은 `initSim`이 거부하는 그래프를 재설정이 이유를 다시 보여 줄 때까지 실행했습니다.
5. **자동 실행 없음**, **타이머 없음**(§W2.1).

### W5.1 원자적 복원 순서

그래프 스토어의 구독자(`simulationRev`에 따른 시뮬레이션 초기화 훅, `simulationRev`에 따른 MC 오래됨 훅)는 복원 도중에 발화해 스냅숏을 되돌리거나 방금 복원한 결과를 다시 오래된 것으로 만들면 **안 됩니다**. 복원은:

1. 그래프를 불러옵니다(`simulationRev`를 한 번 올려 시뮬레이션을 초기화하고 MC를 오래된 것으로 만듦 — 평소대로; 이것은 다른 문서이므로, 진행 중인 몬테카를로 실행은 파일의 결과가 붙기 전에 여기서 취소됨, §W3.2);
2. **그다음** 하나의 동기 패스에서 `mc.config`를 적용하고, 파일 / `digest`에서 얻은 `stale`과 함께 `mc.result`를 붙이고, `view`를 정하고, `canvas`를 정하고, `simStore.restoreSnapshot(simulation)`을 부릅니다. 이 함수는 필드를 정하고 **`status: 'paused'`를 강제합니다**(엔진이 초기화할 수 있는 그래프의 경우; 초기화할 수 없는 그래프라면 초기화된 머리를 유지함 — §W5 4번 항목, 정오표 `initError`). 이 패스 뒤에는 `simulationRev`가 더 올라가지 않으므로, 구독자는 일관된 최종 상태를 보며 다시 오래된 것으로 만들거나 다시 초기화하지 않습니다.

복원은 결정론적이고 순서에 무관합니다: 같은 파일은 언제나 같은 상태를 복원합니다.

---

## W6. 예전 앱 / 앞으로의 호환

| 리더 | 파일 | 결과 |
|---|---|---|
| `loop-workspace`를 지원하지 **않는** 빌드 | 워크스페이스 파일 | 그래프를 엶(모르는 `workspace` 키는 무시); 새 세션 상태 |
| `loop-workspace/1`을 지원하는 빌드 | 일반 그래프 파일 | 지금처럼 엶; 워크스페이스 상태는 새것; 기존 그래프 가져오기 규칙만 |
| `loop-workspace/1`을 지원하는 빌드 | `workspace.version`이 정확히 `1`이 아님(더 새것, `0`, 음수, 소수, 문자열) 또는 모르는 스키마 | **그래프를 불러오고, 워크스페이스는 건너뜀 + 경고** |
| 모든 빌드 | 그래프 쪽 절반이 올바르지 않은 워크스페이스 파일 | 지금처럼 그래프에서 가져오기 실패 |

왕복: `Import(Workspace) → Export(Workspace)`는 같은 `workspace` 페이로드를 재현합니다. 다만 (a) 입력이 정규 순서가 아니었다면 `triggerQueue` / `stateEvents`가 다시 정렬되고, (b) `mc.stale`은 가져온 뒤 *표시된* 값으로 쓰이며 — 즉 가져오기가 다이제스트 불일치로 그것을 강제했다면 `true`(§W3.2) — `resultGraphDigest`는 **바뀌지 않고** 넘어가며, (c) 쓸 수 있는 결과가 없었다면 `view.timeline`이 `"live"`로 돌아갑니다. 복원된 워크스페이스에서의 `Export(Graph)`는 지금의 그래프 파일과 정확히 같습니다(`workspace` 키 없음).

---

## W7. 구현의 결과 (여기서 정함; 동결된 전송 계약의 일부가 아님)

- **띠 차트 선택이 스토어로 옮겨 갑니다.** `distributionPoolId`와 `showMean`은 `BandChart.tsx`의 `useState`입니다. 저장 / 복원하려면 `mcStore`(또는 작은 `viewStore`)에 있어야 합니다. 의미 변경이 아니라 리팩터링입니다.
- **캔버스 뷰포트** — 내보낼 때 `getViewport()`, 가져올 때 `fitView`를 막은 뒤 `setViewport()`.
- **`simStore.restoreSnapshot(simulation)`** — `{ seed, stepIndex, values, firedNodeIds, triggerQueue, stateEvents, series }`를 정하고 `status: 'paused'`를 강제하는 새 동작입니다. 스토어가 이미 내보이는 필드의 역입니다. 재생 타이머를 시작하면 **안 됩니다**. 스냅숏을 받았는지를 돌려줍니다: 엔진이 초기화할 수 없는 그래프면 `false`(§W5 4번 항목, 정오표 `initError`).
- **`src/model/workspace.ts`** — `workspace` 스키마, `semanticDigest()`, 바이트 크기 검사, `resultOmitted`, 방어적 리더를 가집니다 — `serialize.ts`가 그래프 문서를 가지는 방식과 같습니다. `serialize()` / `deserialize()`에 워크스페이스를 아는 형제가 생기고, `deserialize()`는 `{ …graph, workspace? }`를 돌려줍니다.
- 복원 패스는 그래프 불러오기의 `simulationRev` 한 번 올림 **뒤에** 실행되고 더 올리지 않도록 작성합니다(§W5.1).
- **실제 구현:** `mcStore`에 `resultGraphDigest` / `distributionPoolId` / `showMean` / `restoreResult`가 생겼고, `graphStore.loadDoc`가 한 번의 올림을 냅니다. `src/store/workspaceIO.ts`가 `collectWorkspacePayload` / `serializeWorkspaceFile` / `planWorkspaceExport` / `decideWorkspaceExport` / `importFile`을 담습니다. UI는 `src/components/ExportMenu.tsx`입니다(`Export ▾` → Graph JSON / Workspace JSON, 언제나 취소할 길이 있도록 요약 확인 하나, 그다음 §W4 질문 / 강한 거부). 개발 전용 `window.__workspaceMaxBytes` 재정의로 브라우저 E2E가 작은 파일에서 §W4 질문을 시험할 수 있습니다(`import.meta.env.DEV`, 프로덕션 / 휴대용 빌드에서는 트리 셰이킹으로 빠짐).

---

## W8. UI

- 툴바의 **`Export ▾`** → **Graph JSON**(`loop-studio-graph.json`, 바뀌지 않음)과 **Workspace JSON**(`loop-studio-workspace.json` — 디스크에서 둘이 헷갈리지 않도록 다른 기본 이름).
- 워크스페이스를 내려받기 전에: *무엇이 들어가는지*(설정, 들어맞으면 *R*회 실행 분포, 타임라인 보기, 캔버스 위치, *N*단계의 현재 실행)와 *무엇이 빠지는지*(실행 취소 기록, 선택, 테마)를 짧게 요약합니다. 결과가 들어맞지 않으면 §W4의 선택("결과 없이 저장" / "취소")이 여기 있고, 그래프 + 스냅숏만으로도 한도를 넘으면 §W4의 강한 거부 메시지가 여기 있습니다.
- **가져오기**는 하나의 컨트롤로 남으며, `workspace` 키를 알아봅니다. 일부를 버린 복원은 합친 알림 하나를 보여 줍니다("열었습니다. 저장된 분포는 예전 그래프의 것이라 오래된 것으로 표시했습니다").
- 분포 패널 안의 몬테카를로 `Export ▾`는 바뀌지 않습니다(*결과*를 CSV / JSON으로 내보냄 — 워크스페이스와 다른 산출물).

> 화면에서 `Export ▾`는 ‘내보내기’, Graph JSON은 ‘그래프 JSON’, Workspace JSON은 ‘워크스페이스 JSON’으로 보입니다.

---

## W9. 불변 조건

| # | 불변 조건 |
|---|---|
| **W1** | 워크스페이스 파일은 올바른 그래프 파일입니다. `workspace`를 걷어 내면 `Export(Graph)`가 썼을 것과 정확히 같습니다. |
| **W2** | 가져오기는 실행을 시작하지 않으며 타이머도 시작하지 않습니다. 가져온 뒤 현재 시뮬레이션은 `paused`(스냅숏) 또는 `idle`(없음)이며, 몬테카를로는 `idle` 또는 `done`이고 절대 `running`이 아닙니다. |
| **W3** | 복원된 `simulation` 스냅숏을 `step(nodes, edges, snapshot, snapshot.seed)`에 넣으면, 실행을 저장하지 않았던 것과 같은 다음 상태를 냅니다 — RNG 추출까지도. 현재 `seed`가 스냅숏 안에 있기 때문입니다(`loop-state/1` §S8 `SimState` + `seed`를 모두 담음). |
| **W4** | 결과는 현재 그래프의 **의미 다이제스트**가 그것과 함께 저장된 다이제스트(그 `runGraph`에서 계산함)와 같을 때만 보입니다. 그렇지 않으면 `stale`로 보이거나 버려집니다. 임시 결과는 절대 파일에 없습니다. 겉모양만 바꾸는 편집(이동 / 이름 바꾸기)은 결과를 오래된 것으로 만들지 않습니다. |
| **W5** | 어떤 `workspace` 페이로드도 — 형식이 잘못되었든, 너무 크든, 버전이 틀리든, 일부가 손상되었든 — 그래프를 가져오는 것을 막을 수 없습니다. |
| **W6** | 크기 처리는 산출물마다 전부 아니면 전무입니다: 결과 전체를 저장하거나, (동의를 받고 `resultOmitted`를 기록하며) 생략하거나, 워크스페이스 전체를 강하게 거부합니다. 배열은 절대 조용히 짧아지지 않습니다. |
| **W7** | 복원은 원자적이고 순서에 무관합니다: 그래프 스토어 구독자는 복원된 결과를 다시 오래된 것으로 만들거나 복원된 시뮬레이션을 다시 초기화하지 않습니다. 같은 파일은 언제나 같은 상태를 복원합니다. `triggerQueue` / `stateEvents`는 읽을 때 정규 순서로 다시 정렬됩니다. |
| **W8** | `view.timeline: "distribution"`은 쓸 수 있는 결과와 올바른 선택 풀이 있을 때만 지켜집니다. 그렇지 않으면 `"live"`로 돌아갑니다. |

---

## W10. 결정 — 해결됨

| # | 결정 |
|---|---|
| **D1** | **다시 재생이 아니라 스냅숏.** 현재 실행은 `seed`, `stateEvents`, `series`를 더한 완전한 `SimState` 스냅숏입니다. |
| **D2** | **새 컨테이너 스키마가 아니라 안쪽 `workspace` 키.** |
| **D3** | **`loop-workspace/1`은 자기만의 동결된 명세 id입니다.** |
| **D4** | **언제나 일시정지 / 대기로 복원; 자동 실행 없음; 타이머 복원 없음.** |
| **D5** | **조용한 잘라 내기 없음.** 바이트 한도를 넘으면 ⇒ 질문(결과 없이 저장 / 취소). 결과를 뺀 뒤에도 그래프 + 스냅숏이 한도를 넘으면 ⇒ **강한 거부**. 빠진 결과는 `resultOmitted: "size-limit"`으로 기록합니다. |
| **D6** | **결과 ↔ 그래프를 의미 다이제스트로 묶음**(엔진에 관련된 노드 / 연결 필드만의, id로 정렬하고 키 순서를 고정한 정규 JSON의 SHA-256 — `position`, `label`, 뷰포트, `recommendedRunConfig`, 그 밖의 표시용 필드 없음). **다이제스트의 출처:** 다이제스트는 **몬테카를로 실행이 완료될 때만**(그 실행의 `runGraph`에서) 만들어지고 그 뒤로 결과와 함께 **그대로** 다닙니다 — 내보내기는 그것을 바꾸지 않고 쓰며, 워크스페이스에서 복원된 결과는 원래의 다이제스트를 유지합니다(현재 그래프의 것을 다시 달지 않음). 가져오기가 유일한 소비자입니다: 저장된 다이제스트를 현재 그래프의 의미 다이제스트와 비교해 `stale`을 정합니다. |
| **D7** | **제외:** 실행 중 / 타이머 상태, 중단 / Worker / 임시 MC 상태, 실행 취소 기록, 대화상자 / 포커스 / 선택, 일시적인 애니메이션, `lastThroughput`, 사용자 전역 환경설정(테마, 언어). |
| **D8** | **원자적이고 방어적이며 독립적인 복원.** 각 부분은 검증하고 따로 실패합니다. 복원 패스는 그래프 불러오기의 `simulationRev` 한 번 올림 뒤에 실행되고 더 올리지 않으므로, 구독자가 다시 오래된 것으로 만들거나 다시 초기화하지 않습니다. |
| **D9** | **현재 단일 실행 `seed`(`simStore.seed`)는 스냅숏의 필수 필드이며**, `mc.config.baseSeed`와 별개입니다. 그래서 무작위 실행이 복원을 지나 똑같이 이어집니다. |
| **D10** | **`series`는 `MAX_SERIES` (400)로 제한합니다** — 앱의 한도가 있는 현재 타임라인만 저장합니다. 읽을 때 아무것도 합성하거나, 바꾸거나, 덧붙이지 않습니다. 각 프레임은 현재 풀 id의 유한한 값만 남깁니다. **풀의 마지막 프레임 값 ≠ 그 풀의 복원된 현재 값**이면 그 풀의 계열 전체를 버립니다(모든 프레임에서 키를 지움) — 맞추기가 아니라 검증입니다. 나쁘거나 어긋난 풀 계열은 그것만 버리며, 일관되지 않은 `series`는 스냅숏을 절대 막지 않고, `[]`도 올바른 결과입니다. |
| **D11** | **쓸 수 있는 결과 없이 `view.timeline: "distribution"`이면 ⇒ `"live"`로 돌아감.** 선택된 풀이 없으면 ⇒ 첫 번째 올바른 추적 풀, 없으면 `"live"`. |

---

## W11. 동결할 때 고정하는 상수

| 이름 | 값 | 메모 |
|---|---|---|
| `WORKSPACE_SCHEMA` | `"loop-workspace/1"` | `workspace.schema` 문자열 |
| `WORKSPACE_VERSION` | `1` | v1 리더는 **오직** `version === 1`만 복원합니다(엄격함). 그 밖에는 모두 그래프만 불러옵니다 |
| `WORKSPACE_MAX_BYTES` | `8 * 1024 * 1024` (8 MiB) | 직렬화된 파일의 강한 한도. 추정이 아니라 측정 |
| `MAX_SERIES` | `400` (기존 `simStore` 값) | 스냅숏은 스토어가 실제로 담는 것보다 많은 `series` 프레임을 절대 나르지 않습니다 |
| `resultOmitted` 값 | `"size-limit"` (v1의 유일한 값) | 결과가 있었지만 빠졌을 때만 있음 |

**의미 다이제스트 투영 (정확한 필드 목록 — 동결할 때 고정):**

- **노드** → `id`, `kind`, 그리고 종류에 따라: `activation`(source/pool/drain/gate/converter), `mode`(pool/source/drain/converter 흐름 모드), `distribution`(gate), `initial` + `capacity`(pool), `value`(parameter — **loop-model/2 투영에서만**, 이슈 #409 정오표, 2026-10-30; v1에서는 없음), 그리고 앞으로의 모든 엔진 필드. **아닌 것**: `position`, `label`, `selected`, `type`(React Flow 렌더 유형), 너비 / 높이, 모든 스타일 필드, 파라미터의 `min` / `max` / `step` / `unit`이나 레지스터의 `expr`.
- **연결** → `id`, `source`, `target`, `sourceHandle`, `targetHandle`, `data.kind`; `resource`이면: `data.flow`; `state`이면: `data.mode`, `data.delay`, `data.expr`. **아닌 것**: `label`, `selected`, `markerEnd`, 스타일, 렌더 전용 필드.
- **문서** → 없음(`schema`, `version`, `recommendedRunConfig`, 참고용 메타데이터는 모두 제외).
- **정규화** → `nodes`와 `edges`를 `id`로 정렬; 모든 객체 안에서 키를 사전 순으로 냄; 공백 없는 `JSON.stringify`; UTF-8 바이트의 `SHA-256`, 소문자 16진수.

---

## W12. 수용 벡터 (테스트 기준 — 구현할 때 채움)

1. **일반 그래프는 영향 없음** — 이 기능 전후로 `Export(Graph)` 바이트가 같습니다. v0.3.0 그래프 파일은 새 세션 상태로 가져와지고, 이미 열린 워크스페이스를 지금의 그래프 가져오기 규칙 이상으로 흐트러뜨리지 않습니다.
2. **왕복** — 그래프를 만들고, 현재 시뮬레이션 20단계를 실행하고(손으로 전달한 `interactive` 펄스와 실행 중간의 `seed` 변경 포함), 작은 몬테카를로를 실행하고, `Export(Workspace)`, `New`, `Import` → `simulation.{seed,step,values,fired, triggerQueue,stateEvents,series}`, MC 결과, `view`(풀 + 평균), 캔버스 뷰포트가 모두 일치합니다. 상태는 `paused`, 아무것도 자동 실행되지 않았고, 타이머도 없습니다.
3. **복원 뒤 이어 가기** — 복원된 스냅숏에서 `Step` 한 번 ⇒ 내보내기 전에 한 번 진행한 것과 같은 상태(값 **그리고** 다음 RNG 추출).
4. **의미 다이제스트 — 이동 / 이름 바꾸기는 오래된 것으로 만들지 않음** — 결과가 있는 워크스페이스를 내보낸 뒤, 파일에서 노드의 `position`을 옮기고 `label`을 바꿉니다. 가져오기 ⇒ 결과는 오래된 것이 **아님**.
5. **의미 다이제스트 — 엔진 편집은 오래된 것으로 만듦** — 파일에서 풀의 `capacity`(또는 연결의 `flow` / 게이트의 `distribution`)를 바꿉니다. 가져오기 ⇒ 결과가 붙고, `stale: true`, 알림이 보임.
6. **내보낼 때 오래된 것** — 알면서 오래된 결과를 들고(실행 뒤 그래프 편집) `Export(Workspace)`; 저장된 다이제스트는 `runGraph`의 것이며, *편집된* 그래프로 다시 가져와도 `stale`이 유지됩니다.
6a. **다시 저장해도 다이제스트의 출처 유지** — 결과가 `stale`(다이제스트 불일치)인 워크스페이스를 가져와, 더 바꾸지 않고 다시 `Export(Workspace)`한 다음 그 두 번째 파일을 가져옵니다: 결과는 **여전히 `stale`**입니다 — 다시 저장할 때 원래의 `runGraph` 다이제스트가 넘어갔고, 현재 그래프의 다이제스트로 다시 달리지 **않았습니다**(그랬다면 새것처럼 보였을 것).
7. **손상된 결과** — `mc.result`의 `series`를 잘라 냅니다. 가져오기 ⇒ 그래프 + 설정 + 보기 + 시뮬레이션이 복원되고, 결과는 경고와 함께 버려집니다.
8. **너무 큼 → 결과 없이 저장** — `WORKSPACE_MAX_BYTES`를 넘는 결과 ⇒ 내보내기가 묻습니다. "결과 없이 저장"은 `mc.result`를 빼고 `mc.resultOmitted: "size-limit"`을 담은 올바른 워크스페이스를 씁니다. 다시 가져오면 설명 알림이 보이고 LIVE로 돌아갑니다.
9. **너무 큼 → 강한 거부** — 그래프 + `series`만으로도 한도를 넘음 ⇒ 내보내기가 강한 거부 메시지와 함께 거부됩니다. `Graph JSON`은 여전히 동작합니다.
10. **버전은 정확히 1이어야 함** — `workspace.version`이 `2`, `0`, `-1`, `1.5`, `"1"`이면 ⇒ 그래프는 불러오고 워크스페이스는 건너뜀 + 경고. 워크스페이스의 어떤 것(시드, 설정, …)도 적용되지 않습니다.
11. **예전 빌드** — `loop-workspace`를 모르는 빌드(리더를 없애 흉내 냄)로 연 워크스페이스 파일은 그래프를 불러옵니다.
12. **나쁜 참조** — 지워진 id를 가리키는 `triggerQueue` / `stateEvents` / `values` / `series` 프레임 ⇒ 그 항목은 버리고, 나머지는 복원하고, 큐는 다시 정렬합니다.
12a. **어긋난 `series`** — 마지막 `series` 값 ≠ 복원된 현재 값인 풀 ⇒ 그 풀의 키를 모든 프레임에서 지웁니다(어떤 프레임도 바꾸거나 덧붙이지 않음). 다른 풀의 계열과 스냅숏은 온전합니다. 안내가 나오고 가져오기는 그래도 성공합니다.
13. **분포 되돌림** — 결과 없이 `view.timeline: "distribution"` ⇒ LIVE로 복원. 결과는 있지만 `distributionPoolId`가 추적 대상이 아님 ⇒ 첫 번째 올바른 풀.
14. **원자적 복원** — 오래되지 않은 결과를 가진 워크스페이스를 일치하는 그래프로 가져오면 결과는 **오래되지 않은 채로** 남습니다(그래프 불러오기의 `simulationRev` 올림이 그것을 다시 오래된 것으로 만들지 않음).
15. **`file://` 휴대용** — 왕복 전체(2), 의미 다이제스트(4/5), `resultOmitted`(8)가 모두 `file://`에서 연 휴대용 단일 파일 빌드에서 동작합니다. 거기서는 SHA-256이 필요합니다: 컨텍스트가 `crypto.subtle`을 내보이면 그것을 쓰고(Chromium은 `file://`을 잠재적으로 신뢰할 수 있는 것으로 다룸), 구현은 **순수 JS SHA-256 대체 구현을 함께 묶어 넣으므로** 다이제스트 — 따라서 워크스페이스 왕복 — 는 모든 `file://` 대상에서 쓸 수 있습니다. 어떻게든 둘 다 없는 빌드는 워크스페이스 리더를 그래프만 + 경고로 낮춥니다(이것도 테스트함).
