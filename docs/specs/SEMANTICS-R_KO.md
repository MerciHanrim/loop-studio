> **번역 안내.** 이 문서는 [`SEMANTICS-R.md`](SEMANTICS-R.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이 맞습니다.
>
> - 원문: `docs/specs/SEMANTICS-R.md`
> - 번역 기준 커밋: `8d83ad5042cc0923a7598c135e9e4603252abc0d` (이 커밋까지의 원문을 번역했습니다)
> - 번역 날짜: 2026-12-16
> - 정오표 반영: 원문에 2026-12-16 정오표를 더한 커밋에서 한국어판에도 같은 정오표를 옮겼습니다.
>
> **읽기 전에.** 이 문서는 `loop-revision/1`, 곧 프로젝트 리비전과 제안 파일의 첫 계약입니다. 2026-08-29(개정 4)에 동결되었고, 이후의 동작 변경은 `loop-revision/2`부터 `loop-revision/15`까지 별도 문서([`SEMANTICS-R2.md`](SEMANTICS-R2.md) 등)로 더해졌습니다. 본문 안에 날짜와 이슈 번호를 단 문단(#420, #619, #832, #857, #871, #872, #873, #874)은 동결 뒤에 덧붙인 설명입니다. 특히 §R4.2의 필드 목록은 v1의 목록이며, 지금의 투영은 이후 리비전이 덧붙인 필드를 함께 씁니다(§R4.2 아래 정오표). 화면에서 `Export → Project revision`은 ‘파일 → 프로젝트 리비전’, `Make a proposal`은 ‘제안 만들기’, Review는 ‘제안 검토’, Apply는 ‘제안 적용’, "Open as a document"는 ‘문서로 열기’로 보입니다. 충돌 해결의 **take proposal** / **keep mine**은 ‘상대 것 사용’ / ‘내 것 유지’, `base` / `proposed` / `yours`는 ‘기준’ / ‘상대 것’ / ‘내 것’입니다. 워크스페이스 파일은 [`SEMANTICS-W.md`](SEMANTICS-W.md)([한국어판](SEMANTICS-W_KO.md)), 공유 링크는 [`SEMANTICS-U.md`](SEMANTICS-U.md)([한국어판](SEMANTICS-U_KO.md))를 보세요.

# 프로젝트 리비전 / 제안

```
Spec ID: loop-revision/1
Status:  Frozen
```

**동결 (2026-08-29, 개정 4).** 이 문서는 구현의 고정된 목표입니다. 이후의 동작 변경은 새 문서의 새 명세 id(`loop-revision/2`)가 되며, `loop-state/1 → loop-state/2`와 똑같습니다. 이 파일은 오타 / 설명 문장 수정만 받습니다. §R12가 확정된 결정 D1–D15를 기록합니다.

*프로젝트가 무엇인지*, *리비전이 어떻게 사슬을 이루고 불변으로 남는지*, *제안 파일이 무엇을 나르는지*, *그 다이제스트와 diff가 계산되는 정확한 정규 투영*, *제안을 어떻게 3방향으로 diff하는지*, *제안을 적용하면 어떻게 새 로컬 리비전이 만들어지는지*를 정의합니다. 전송 수단은 파일뿐이며, **계정도, 서버도, 실시간 동기화도 없습니다**. 여기의 모든 규칙은 손에 든 파일과 지금 열린 문서만으로 계산할 수 있습니다. 앱이 볼 수 없는 이력에는 아무것도 기대지 않습니다.

그래프 / 엔진 / 몬테카를로 / 워크스페이스 / 공유 명세와 독립적이며, 그 위에 얹힙니다. 다이어그램이 *실행되는* 방식은 결코 바꾸지 않습니다. `SEMANTICS.md`, `SEMANTICS-B1.md`, `SEMANTICS-B2.md`, `SEMANTICS-S.md`, `SEMANTICS-S2.md`, `SEMANTICS-W.md`(`loop-workspace/1`), `SEMANTICS-U.md`(`loop-share/1`)는 영향을 받지 않습니다.

---

## R0. 범위

**추가되는 것**

- **프로젝트(Project)** — 한 다이어그램의 불변 리비전들이 이루는 계보이며, 안정적이고 불투명한 `projectId`로 식별됩니다. 일반 그래프 / 워크스페이스 파일은 처음 `Export → Project revision`을 할 때 프로젝트로 *승격*됩니다.
- **리비전(Revision)** — 불변인 저장 지점 하나: `{ revisionId, parentId, role: "revision" }`에 그래프 (그리고 선택적인 `workspace`) 내용을 더한 것입니다. `revisionId`는 정확한 내용 상태 하나를 가리킵니다(§R2). 열린 리비전을 편집하면 **변경됨(dirty)** 상태가 되고, 다음 `Export → Project revision`이 새 id를 발급합니다.
- **제안(Proposal)** — `role: "proposal"`인 리비전 모양의 파일로, 제안하는 내용(최상위 `nodes` / `edges`)과 그 제안이 작성된 기준의 완전한 정규 스냅숏(`project.base.content`, §R6)을 **둘 다** 나릅니다. 사람 사이를 오가는 단위입니다: *리비전을 연다 → `Make a proposal` 사본 → 편집 → 파일을 보낸다 → 받는 사람이 3방향으로 diff하고, 원하면 적용한다.*
- **`Export ▾`에 `Project revision`이 생기고**, 프로젝트가 열려 있으면 **`Make a proposal`**도 생깁니다.
- **가져오기는 `project` 키를 자동으로 감지**해 경로를 나눕니다(§R10). 열린 프로젝트에 대한 제안을 가져오면 파괴적이지 않은 **Review**가 열립니다. 사용자가 **Apply**를 누르기 전에는 열린 문서를 결코 바꾸지 않습니다.

**v1 범위 밖** — 계정, 로그인, 서버, 클라우드 저장소; 실시간 / 라이브 협업, 접속 표시, 문서 잠금; 갈라진 브랜치의 자동 3방향 *병합*이나 *리베이스*(변경 항목별 충돌 *해결*은 수동); 암호 서명이나 검증된 작성자; 여러 프로젝트를 묶은 파일; 디스크의 파일을 나열하는 "리비전 브라우저"; `workspace`(실행) 페이로드를 "다름" 플래그 하나 이상으로 diff하는 것; 모든 네트워크 전송(전송 수단은 지금의 워크스페이스 / 공유와 똑같이 파일입니다).

**바뀌지 않는 것** — 그래프 부분은 여전히 *같은* `serialize()` 경로가 씁니다. 프로젝트 파일은 유효한 워크스페이스 파일**이고**, 유효한 그래프 파일**입니다**. 그래프 스키마는 `version: 1` 그대로이고, `workspace`와 `project`는 더해지는 선택적 최상위 키입니다. 이전 빌드는 모르는 최상위 키를 무시합니다. `loop-workspace/1`은 건드리지 않습니다: 자동 저장은 여전히 `workspace` 페이로드를 결코 저장하지 않습니다. 자동 저장은 이제 작은 `project` **헤더** — `projectId` / `revisionId` / `parentId` / `role` / `lineage` / `meta`, `base.content`는 결코 아님 — 도 **함께** 저장하므로, 새로고침해도 열린 리비전에 머뭅니다(§R2.1).

---

## R1. 파일 모양

```jsonc
{
  "schema": "loop-studio/graph",
  "version": 1,
  "nodes": [ /* … the current / proposed graph … */ ],
  "edges": [ /* … */ ],
  "recommendedRunConfig": { /* … optional, as today; no build writes it into a Project file — see "Run settings" below … */ },
  "workspace": { /* … optional loop-workspace/1 payload, unchanged … */ },
  "runSettings": { "baseSeed": 1, "runs": 200, "steps": 150, "tracked": ["…"] },  // #874 — optional, reference only, OUTSIDE every digest

  "project": {
    "schema": "loop-revision/1",
    "version": 1,

    "projectId": "proj_0123456789ABCDEFGHJKMNPQRS",  // "proj_" + 26 Crockford base32 — minted once, stable for the lineage
    "revisionId": "rev_0123456789ABCDEFGHJKMNPQRS",   // "rev_"  + 26 Crockford base32 — names ONE content state (§R2)
    "parentId": "rev_…",                              // the revisionId this was derived from; null only for a project root
    "role": "revision",                               // "revision" | "proposal"

    "base": {                                         // present IFF role === "proposal"
      "revisionId": "rev_…",                          // the revision this proposal was branched from
      "contentDigest": "<sha-256 hex of canonicalJson(base.content); §R4>",
      "content": {                                    // the canonical revision projection (§R4.2) of the base — REQUIRED, complete
        "nodes": [ /* projected, id-sorted */ ],
        "edges": [ /* projected, id-sorted */ ],
        "recommendedRunConfig": { /* normalized, or omitted */ }
      }
    },

    "appliedProposal": {                              // present IFF this revision was produced by Apply (§R7); provenance only
      "proposalId": "rev_…",                          // the proposal file's revisionId
      "baseId": "rev_…",                              // the proposal's base.revisionId
      "baseDigest": "<the proposal's base.contentDigest>"
    },

    "contentDigest": "<sha-256 hex — fullContentDigest of THIS file's own nodes/edges/rrc (the proposed content for a proposal)>",

    "lineage": [ "rev_<parentId>", "rev_<grandparent>", "…" ],  // advisory, newest-first, ≤ LINEAGE_MAX; may be short/absent

    "meta": {                                         // ALL fields UNVERIFIED, display-only — §R8
      "title": "Coffee shop economy",                 // optional
      "createdAt": "2026-08-29T12:00:00Z",            // ISO 8601 UTC — stamped at revisionId mint, kept verbatim on re-export; display only, never trusted for ordering
      "author": { "name": "Alex", "note": "tuned the drain rates" },
      "tool": "loop-studio/0.5.0"
    }
  }
}
```

왜 중첩된 `project` 키인가: 지금의 가져오기는 `nodes` / `edges`를 그대로 읽고, 이전 빌드는 `project`를 무시하고도 그래프를 엽니다. 새 빌드는 어떤 키가 있는지로 일반 / 워크스페이스 / 프로젝트 파일을 구분합니다 — 스키마를 올리지 않고, `version`이 충돌하지도 않습니다. **프로젝트 파일은 유효한 워크스페이스 파일이고, 유효한 그래프 파일입니다**(R-INV-1).

**`lineage` 구성하기 (#873).** 앱이 새로 구성하는 모든 계보(§R2.2의 변경됨 경로에서의 `Project revision`, §R6의 제안, §R7.1의 Apply)는 새 부모가 먼저 오고, 그 뒤에 이전 계보가 그 순서대로 오되 이미 나온 id는 빼며(처음 것을 남김), 그다음에야 `LINEAGE_MAX`로 자릅니다. 그래서 앱이 구성한 계보에는 id가 되풀이되지 않고, 되풀이가 진짜 조상을 밀어내지도 않습니다. 읽기만 하는 계보(파일의 것, 자동 저장된 헤더의 것)는 적힌 그대로 두며, 바뀌지 않은 다시 내보내기는 그것을 그대로 다시 씁니다(§R2.2). 이전 작성기가 넣어 둔 되풀이는 그 계보에서 다음에 계보를 구성할 때 사라집니다.

**실행 설정 (#874).** `Project revision`과 제안은 세션의 실행 설정을 `runSettings`로 나릅니다: 내용의 정체성을 결코 바꾸지 않는 참고 정보입니다.

- **쓰기**: 모든 `Project revision` 내보내기(§R2의 두 경로 모두)와 모든 제안(§R6)이, 그 순간 적용 중인 설정으로, `project` 바로 앞에, 고정된 필드 목록을 이 순서로 씁니다: `baseSeed`(정수 0 … 2³²−1), `runs`와 `steps`(정수 ≥ 1), `tracked`(모든 풀이면 `[]`, 아니면 추적하는 풀 id들), 그다음 `timelineSeries`는 자동이 아닐 때만(`"all"` 또는 정렬된 id 목록), 그다음 `canvasLocked: true`는 캔버스가 잠겨 있을 때만. `base.content` 안에는 결코 쓰지 않습니다.
- **모든 다이제스트 밖.** `runSettings`는 `canonicalContent`(§R4.2)의 일부가 아닙니다: `contentDigest`, `base.contentDigest`, `baselineDigest`, 변경됨 플래그 어디에도 들어가지 않습니다. 그래서 설정만 바꾸면 문서는 깨끗한 상태로 남고, 새 리비전을 만들지 않으며(새 리비전은 변경됨 상태의 내보내기만 발급합니다, §R2.2) 실행 취소 항목도 만들지 않습니다. 그 뒤의 다시 내보내기는 리비전 id를 유지하고 새 설정을 씁니다. 같은 `revisionId`를 가진 두 파일은 `meta.author`에서처럼 `runSettings`에서만 다를 수 있습니다.
- **적용**: 리비전 파일을 열 때(§R10 4단계, 그리고 `project`가 버려진 파일)와 "Open as a document"(§R10.5)에서: 몬테카를로의 시드, 실행 수, 단계 수, 추적하는 풀, 타임라인 시리즈, 캔버스 잠금을 적용하며, 잠금은 한 번의 `loadDoc` 교체 안에서 적용합니다. 각 필드는 따로 검증합니다(`baseSeed`는 유한한 정수, 그다음 `>>> 0`; `runs` / `steps`는 정수 ≥ 1; `tracked`는 연 그래프의 풀로 거르며, 명시 목록이 비게 되면 첫 풀로 떨어짐; `timelineSeries`는 `readTimelineSeries`를 거침; `canvasLocked: true`만 잠금). 실패한 필드는 없는 것으로 다룹니다: 몬테카를로 필드는 세션의 값을 유지하고, 시리즈는 자동, 캔버스는 잠기지 않습니다. **Review나 Apply는 결코 적용하지 않습니다**(§R7.2): 그 둘은 세션의 설정을 유지합니다.
- **열 때 어떤 설정을 적용하는가** — 리비전 파일과 "Open as a document"에 같은 규칙 하나이므로, 같은 파일은 어느 경로로든 같은 설정을 적용합니다: `runSettings`가 평범한 객체이면, `{}`이라도, 그것만 적용합니다. 없거나 다른 형태(null, 배열, 문자열)이면 이전처럼 파일의 `recommendedRunConfig`를 적용합니다. 둘 다 없으면 몬테카를로 설정은 그대로이고, 시리즈는 자동, 캔버스는 잠기지 않습니다. 둘을 섞지는 않습니다.
- **프로젝트 파일 안의 `recommendedRunConfig`는 자신의 이전 역할을 유지합니다.** 어떤 빌드도 거기에 쓰지 않습니다. 파일에 있으면 이 변경 이전처럼 읽습니다: 투영 안에, 그래서 `contentDigest` 안에 들어가고(§R4.2), `runSettings`가 없을 때 열면서 적용합니다. 그런 파일은 변경됨 상태로 열립니다. 앱이 다이제스트하는 실시간 내용에는 실행 설정이 없기 때문입니다. 결코 `runSettings`로 읽히지 않고, `runSettings`가 투영 안으로 읽히는 일도 결코 없습니다.
- **바뀌지 않은 다시 내보내기**는 적용 중인 설정을 씁니다. 리비전 파일을 연 직후에는 그것이 파일 자신의 설정이므로, 그 다시 내보내기가 바이트까지 같은 것은 그 `runSettings`가 완전하고 유효했으며 열 때 정규화(`baseSeed >>> 0`)나 `tracked`의 풀 거르기로 바뀐 값이 없을 때뿐입니다. 이 키가 없던 이전 파일은 다시 내보낼 때 키를 얻고, 열면서 정리된 값은 정리된 채로 쓰이므로, 그런 파일의 바이트는 달라집니다(리비전 id는 같게 남습니다).
- 이전 빌드는 `runSettings`를 무시합니다: 프로젝트를 이전처럼, 깨끗한 상태로, 세션의 설정과 함께 엽니다.

---

## R2. 리비전 불변성과 변경됨 플래그

`revisionId`는 프로젝트 안에서 **정확한 내용 상태 하나**를 가리킵니다. 바뀐 내용으로는 **결코** 옮겨 가지 않습니다.

- **프로젝트 파일을 열 때** `projectStore`는 *기준선*을 기록합니다: `{ revisionId, parentId, baselineDigest = fullContentDigest(the loaded graph), lineage, meta }`. 제안 파일에서 불러온 그래프는 *제안하는* 내용이고, 기준선 다이제스트도 그것의 다이제스트입니다(그 자신의 `project.revisionId`는 제안 상태를 위한 새 id입니다 — 아래를 보세요).
- **`dirty`** = `fullContentDigest(current graph) !== baselineDigest`. 내용만의 순수 함수이며, 편집하면 (디바운스되어) 다시 계산됩니다. 선택, 뷰포트, 실행 상태, 실행 취소 깊이는 결코 영향을 주지 않습니다. 지금 그래프를 **투영할 수 없을 때**(§R4.1의 무효한 내용, 예: 모르는 종류의 노드, #420)는 `dirty`가 `true`입니다: 그런 내용은 투영할 수 있는 내용에서 잡은 기준선과 같을 수 없습니다. 디바운스된 재계산은 예외를 던지지 않으며, 편집마다가 아니라 원인마다 콘솔 경고를 한 번 씁니다. `dirty`를 이끌어 내는 다른 두 곳에서도 같습니다: **부팅**은 저장된 그래프와 그 유효한 프로젝트 헤더를 유지하고 변경됨 상태로 시작하며(헤더를 버리거나 샘플로 돌아가지 않음), **실행 취소 / 다시 실행**은 항목이 나르는 그래프, 기록, 헤더를 복원하고 세션은 변경됨 상태가 됩니다. 내용을 다시 투영할 수 있게 되면 `dirty`는 이전처럼 다이제스트 비교입니다.
- **`revisionId`는 불투명하고 무작위**이며, 내용 해시가 아닙니다 — 따로 작성된 두 리비전은 내용이 바이트까지 같아도 id가 다릅니다(서로 다른 브랜치에 있습니다). 따라서 `revisionId`가 같다는 것은 "같은 저장된 리비전 객체"라는 뜻이고, "같은 내용"이라는 뜻으로는 `contentDigest`가 일치할 때만 *단언*됩니다(§R7A.2의 `exact` 경우).
- 순서는 **`parentId` 포인터만으로** 정합니다 — `createdAt`과 어떤 카운터도 표시 전용입니다.

### R2.1 `Export → Project revision`과 세션 기준선

내보내기는 페이로드 구성, `canonicalContent`, `serialize`, `REVISION_FILE_MAX_BYTES` 측정, (새 id가 필요하면) id 발급을 거친 뒤 **다운로드를 보냅니다**(블롭을 브라우저에 넘깁니다). **다운로드를 보내는 순간에, 그리고 앞의 모든 단계가 성공했을 때만 기준선을 확정합니다**:

> **"성공"이 뜻하는 것.** 브라우저는 일반 다운로드가 디스크에 닿았는지 관찰할 수 없습니다. **앱 안의 취소**나 위 단계 중 어느 하나의 실패는 아무것도 확정하지 않습니다. 페이로드 검증을 통과하고 다운로드를 **보내면** 기준선이 확정됩니다. 그 뒤 브라우저 / OS가 다운로드를 막거나 사용자가 저장 대화상자를 닫아도 앱은 **그것을 볼 수 없으며** — 그래도 상관없습니다: 다시 내보내면 **같은 `revisionId`와 같은 바이트**가 나오므로(동결된 필드에 대해서; 구현이 그 밖에 더할 수 있는 휘발성 필드, §R2.2,는 포함되지 않음) 사용자는 같은 파일을 다시 내려받으면 됩니다.

- **세션이 변경됨 상태가 아니었으면** → **지금의** `revisionId` / `parentId` / `lineage`로 파일을 씁니다. 세션 기준선은 바뀌지 않습니다. 사이에 편집 없이 연달아 두 번 `Export → Project revision`을 하면 **바이트까지 같은** 파일이 나옵니다(같은 id, 같은 다이제스트). Apply로 만든 리비전은 그 `appliedProposal`(§R7.1)과 함께 씁니다: 파일은 바로 그 리비전이고, 세션과 그 자동 저장 헤더도 그것을 유지합니다.
- **세션이 변경됨 상태였으면** → 새 `revisionId`를 **하나** 발급합니다(§R11). `parentId` = 내보내기 전 기준선의 `revisionId`; `role: "revision"`; `lineage` = `parentId` 뒤에 `oldLineage`, §R1처럼 구성(id 되풀이 없음, 그다음 `LINEAGE_MAX` 자르기); 파일을 씁니다; **그다음 세션 기준선을 한 번에** `{ revisionId: <new>, parentId, baselineDigest = fullContentDigest(current graph), lineage, meta }`로 **갱신합니다**. 이제 `dirty`는 `false`입니다. 새 리비전은 Apply가 아니라 내보내기가 만든 것이므로, 그것이 나온 리비전에 `appliedProposal`이 있더라도 새 리비전에는 없습니다.
  - 그 뒤 **더 편집하지 않고** `Export → Project revision`을 하면 이제 "변경됨 아님" 경로를 타고 **같은 `revisionId`와 다이제스트**를 다시 냅니다 — 변경됨 상태의 내보내기를 연달아 두 번 해도 바뀌지 않은 내용 상태 하나에 서로 다른 새 리비전 두 개가 생길 수는 없습니다.
- 기준선 갱신은 그래프 내용의 변경이 **아니며**, 보통의 실행 취소 항목도 **아닙니다** — 실행 취소/다시 실행은 `revisionId`를 결코 움직이지 않습니다(내용을 움직이고, 그 내용이 바뀌지 않은 기준선에 대해 `dirty`를 다시 이끌어 냅니다).
  - **이미 기록에 있는 항목들은 내보내기를 따라갑니다.** 모든 기록 항목은 그 순간의 프로젝트 헤더를 나르며, 그래서 실행 취소 한 번이 Apply를 그래프와 헤더째 되돌립니다(§R7.3). 따라서 세션을 다른 리비전으로 옮기는 내보내기는 그 헤더를 실행 취소 쪽과 다시 실행 쪽 갈래의 모든 항목에도 씁니다: 내보내기 전에 한 편집을 실행 취소하거나, 그 전에 실행 취소한 것을 다시 실행해도 세션은 내보낸 리비전에 머물고, `dirty`는 다시 이끌어 냅니다. 기록에서 더 앞쪽의 Apply는 그런 내보내기 뒤에 같은 방식으로 되돌려집니다(그 내용은 사라지고, 내보낸 리비전은 남습니다). 바뀌지 않은 다시 내보내기("변경됨 아님" 경로, 같은 `revisionId`)는 기록을 포함해 세션의 아무것도 바꾸지 않습니다. 2026-11-15까지는 항목들이 이전 헤더를 그대로 가졌습니다: 내보낸 뒤 Ctrl+Z를 하면 일반 문서가 "프로젝트 없음"으로 돌아갔고(새로고침해도 그대로였고, 다음 내보내기는 다른 프로젝트를 시작했습니다), 열린 리비전은 그 부모로 돌아갔습니다(다음 내보내기는 방금 쓴 파일의 형제가 되었습니다). `src/store/revisionExportUndo.test.ts`와 `e2e/revision.spec.ts`에 고정되어 있습니다.
- 자동 저장(`localStorage`)은 그래프 **와 가벼운 프로젝트 헤더** — `projectId`, `revisionId`, `parentId`, `role`, `lineage`, `meta`, 그리고 Apply로 만든 리비전의 `appliedProposal` — 를 저장하므로, 새로고침해도 세션은 같은 리비전에 머뭅니다. `base.content`나 `workspace`는 **결코** 자동 저장하지 않습니다. 변경됨 경로에서는 자동 저장 헤더가 기준선과 함께 새 리비전으로 갱신됩니다. 리비전 파일을 열면 그 파일이 나르는 유효한 `appliedProposal`을 세션과 자동 저장 헤더에 유지합니다.
- **#832(2026-12)까지는** 어떤 내보내기도 `appliedProposal`을 쓰지 않았습니다. 첫 빌드부터 모든 빌드가 그것을 읽었는데도 그랬습니다: Apply로 만든 리비전을 바뀌지 않은 채 내보내면 그것이 없는 파일이 써졌고, 세션과 그 자동 저장 헤더도 그 내보내기에서 그것을 잃었습니다(새로고침해도 돌아오지 않았습니다). 파일을 열 때도 그것을 버렸습니다. 그때 쓴 파일이나 그때 그것을 잃은 세션 기록은 그것 없이 남습니다: 제안의 id는 다른 어디에서도 되살릴 수 없고, 아무것도 그것을 복원하지 않습니다. 그런 파일에서 `appliedProposal`이 없다는 것은 그 리비전이 Apply로 만들어지지 않았다는 증거가 아닙니다.
- **`Make a proposal`은 원래 세션을 결코 건드리지 않습니다** — 기준선, `revisionId`, `parentId`, `role`, `dirty` 어느 것도 바뀌지 않습니다. 제안 파일을 만들려고 지금 그래프를 읽기만 합니다.

**어떤 실패이든 — 사용자가 앱 안에서 취소하거나, `serialize`가 예외를 던지거나, 파일이 `REVISION_FILE_MAX_BYTES`를 넘거나, 안전한 난수 생성기를 쓸 수 없으면 — 아무것도 바뀌지 않습니다: 다운로드를 보내지 않고, id를 발급하지 않으며, 세션 기준선 / 자동 저장 헤더 / `dirty` 플래그가 정확히 전과 같습니다.**

### R2.2 "같은 바이트" 계약

바뀌지 않은 리비전을 다시 내보내면(§R2.1의 "변경됨 아님" 경로, 또는 한 내용 상태에 대한 변경됨 상태 내보내기 둘 중 두 번째) **동결된 필드**에 대해 **바이트까지 같은 파일**을 다시 만들어야 합니다(MUST): `schema`, `version`, `nodes`, `edges`, `recommendedRunConfig`, `workspace`(있으면), 그리고 `meta`를 포함한 `project` 객체 전체.

- **`meta.createdAt`은 `revisionId`를 발급할 때 찍고, 그 리비전을 이후 다시 내보낼 때마다 **그대로** 나릅니다** — 이번 다운로드의 순간이 아니라 리비전이 만들어진 시각이므로 바이트 안정성을 깨지 않습니다.
- 구현은 자신만의 휘발성 표시를 더할 수 있습니다(MAY)(예: 별도의 `meta.exportedAt`, *이번* 다운로드의 벽시계 시각). 그런 필드는 **동결된 필드 집합 밖이자 같은 바이트 계약 밖**입니다. 읽는 쪽은 모르는 `meta` 키를 무시하며, R2.1의 안정성을 검사하는 테스트는 동결된 필드만 비교합니다.

---

## R3. 프로젝트 정체성

- **`projectId`** — 불투명하고 암호학적으로 무작위입니다(`proj_` + Crockford base32 26자, §R11). 이전에 익명이던 문서의 첫 `Export → Project revision`에서 **정확히 한 번** 발급되고, 그 뒤로는 계보의 모든 리비전과 제안이 **바이트 그대로 나릅니다**. Apply와 내보내기는 그것을 결코 바꾸지 않습니다. 무엇도 그것을 내용에서 이끌어 내지 않습니다.
- 두 파일은 `project.projectId`가 바이트까지 같을 때, 그리고 그때만 **같은 프로젝트에 속합니다**. 그것이 **유일한** 정체성 검사이며 — 제목, 파일 이름, 경로는 결코 아닙니다.
- **`project` 키가 없는** 파일은 프로젝트 정체성이 없습니다. 새로운 익명 그래프 / 워크스페이스로 열리며, **새** 프로젝트로 승격될 수 있습니다.
- §R11 형식 검사에 실패하는 `projectId`(또는 `revisionId`, 또는 어떤 id) → `project` 키 전체를 한 줄 경고와 함께 **버립니다**. 그래프 / 워크스페이스는 여전히 가져옵니다(R-INV-10).

---

## R4. 정규 리비전 내용과 그 다이제스트

이 투영은 **여기서 정의하며**, `loop-workspace/1`의 의미 다이제스트가 **아닙니다** — 그쪽은 `label` / `position`을 버리는데, 이 diff는 그것들을 보여 줘야 합니다. SHA-256 도구만 공유합니다(§R4.4).

### R4.1 입력과 정규화

기존 `normalizeGraph()` 단계(`src/model/serialize.ts` — 종류별 기본값을 노드 `data`에 채우고, 빈 연결 핸들을 `out` / `in` / `state-*`로 채우고, 연결 `data`를 채움)를 거친 그래프에 대해 작동합니다. 그다음:

- **숫자** — 모든 숫자는 **유한**해야 하며, **자바스크립트 `Number` 그대로** 유지합니다. 유일한 정규화는 `-0 → 0`입니다. 좌표와 그 밖의 모든 숫자 필드는 전체 정밀도로 다이제스트와 `base.content`에 들어갑니다(`-0` 처리 뒤의 `String(n)` — JS에서 `10.0`과 `10`은 이미 같은 `Number`이므로 반올림 규칙 없이도 똑같이 출력됩니다). 투영된 내용 어디에든 유한하지 않은 숫자가 있으면 그 내용은 **리비전 목적으로 무효**합니다(가져올 때: `project`를 버리고 경고; 내보낼 때는 일어날 수 없음 — 편집기는 그런 숫자를 만들지 않습니다). `kind`가 흐름 종류도 모델 종류도 아닌 노드도 마찬가지입니다(#420): 손으로 만든 파일은 그런 노드를 유지하고 캔버스도 그리지만, 투영에는 그것을 위한 필드 목록이 없으므로 같은 무효 내용 오류를 내며, 노드와 그 종류를 밝힙니다. 그러면 `Export → Project revision`과 `Make a proposal`은 **그 원인을 밝히며 거부합니다**(노드의 이름, 이름이 비었으면 id, 그리고 종류). R-INV-12의 안전한 난수 메시지로 거부하는 일은 결코 없으며, 그 메시지는 자신의 원인에만 씁니다. 그 밖의 오류는 결함이며 거부로 바꾸지 않습니다. 다른 원인들도 이름을 밝혀 거부합니다(#619 후속): 유한하지 않은 숫자는 그것이 *어디에* 있는지를 구조화된 요소로 나르며(노드의 시작 양, 용량, 위치, 연결의 지연이나 굽힘점, 그룹 프레임, 가져온 행), 거부는 그 요소를 이름으로, 이름이 비었으면 id로, 그리고 필드를 말로 밝힙니다. 읽는 쪽이 읽을 수 없는 레지스터나 파라미터, 그리고 버전 1 문서 안의 모델 노드는 그 종류와 함께 밝힙니다. 같은 문장을 데이터 가져오기(docs/data-import.md)도 쓰며, 동작마다 자신의 결과를 덧붙입니다. 내부 검사(`invariant`)는 아무것도 밝히지 않고, 원인을 짐작하지 않는 일반 거부를 유지합니다.
  - **반올림 없음.** `position`은 픽셀 소수점까지 보존되므로, 1픽셀보다 작은 이동도 진짜 내용 변경입니다(세션을 `dirty`로 만들고, diff에 나타나며, Apply는 정확한 좌표를 복원합니다). 사소한 위치 차이를 *숨기고* 싶은 UI는 diff 보기에서 **표시 전용 허용 오차**로 그렇게 합니다 — 다이제스트나 `base.content`에 들어가는 값을 반올림해서는 결코 안 됩니다.
- **문자열** — 정확한 UTF-8 바이트로 비교하고 해시합니다. 대소문자, 유니코드 정규화, 공백 접기는 없습니다.
- **없음과 명시의 차이** — 선택 필드가 없는 것과 같은 필드가 문서화된 기본값으로 있는 것은 **같은** 투영 형태로 정규화됩니다: 기본값을 명시적으로 씁니다(그래서 `capacity`를 뺀 손 편집 파일과 `"capacity": null`을 쓴 파일은 똑같이 투영됩니다).
- **불리언** — 그대로.

### R4.2 투영

```
canonicalContent(doc) = {
  "nodes": [ node(n) for n in doc.nodes ] sorted by n.id ascending (UTF-16 code-unit order),
  "edges": [ edge(e) for e in doc.edges ] sorted by e.id ascending,
  "recommendedRunConfig": rrc(doc.recommendedRunConfig)   // key omitted entirely if the result is empty
}
// #874 — the app writes no recommendedRunConfig into a Project file, so this
// slot is filled only for a file that carries one (§R1 "Run settings").
// `runSettings` is never projected.

node(n) = {
  "id":       n.id,
  "position": { "x": norm(n.position.x), "y": norm(n.position.y) },   // finite as-is; only -0 → 0. NO rounding.
  "data":     pick(normalizedNodeData(n), FIELDS_BY_KIND[n.data.kind])  // keys emitted in the fixed order below
}

edge(e) = {
  "id":           e.id,
  "source":       e.source,
  "target":       e.target,
  "sourceHandle": e.sourceHandle,     // post-normalize: "out" | "in" | "state-source" | "state-target" | a real handle id
  "targetHandle": e.targetHandle,
  "data":         pick(normalizedEdgeData(e), EDGE_FIELDS_BY_KIND[e.data.kind])
}

rrc(c) = present-and-valid keys of { baseSeed, runs, steps, tracked }, coerced
         (finite int for the numbers; string[] of graph-node ids for `tracked`,
         in the order they appear in `c.tracked`), unknown keys dropped;
         → {} (⇒ the key is omitted) if nothing valid remains
```

**`FIELDS_BY_KIND`** (노드 `data`, 이 순서로 출력):

| 종류 | 필드 |
|---|---|
| `pool` | `kind`, `label`, `activation`, `initial`, `capacity` (숫자 **또는** `null`), `mode` |
| `source` | `kind`, `label`, `activation`, `mode` |
| `drain` | `kind`, `label`, `activation`, `mode` |
| `gate` | `kind`, `label`, `activation`, `distribution`, `mode` (정규화 뒤에는 항상 있음; 기본값 `"pullAny"`) |
| `converter` | `kind`, `label`, `activation`, `mode` |
| `end` | `kind`, `label`, `activation`, `mode` (기본값 `"pullAny"`) |

**`EDGE_FIELDS_BY_KIND`** (연결 `data`, 순서대로):

| 종류 | 필드 |
|---|---|
| `resource` | `kind`, `flow` |
| `state` | `kind`, `mode`, `expr`, `delay` (정수 ≥ 0; **정규화 뒤에는 항상 있음**, 기본값 `0`) |

목록에 없는 노드 `data` 키, 목록에 없는 연결 `data` 키, `n.type` / `e.type`, `selected` / `dragging` / `measured` / 너비 / 높이 / `positionAbsolute`, 그리고 `nodes` / `edges` / `recommendedRunConfig`가 아닌 모든 최상위 문서 키는 **제외됩니다**.

> **정오표 (2026-12-16), `loop-revision/2` 이후.** 위 두 표와 최상위 키 목록은 `loop-revision/1`의 투영입니다. 지금의 투영(`src/model/revision.ts`의 `NODE_FIELDS`, `MODEL_NODE_FIELDS`, `EDGE_FIELDS`, `canonicalContent`)은 이후 리비전이 덧붙인 필드를 각 목록 뒤에 이어서 씁니다. 예를 들어 `pool`에는 `resourceType`, `accent`, `icon`, `unit`, `converter`에는 `run`, 연결에는 `route`, `waypoints`, `accent`, `ports` 등이 붙고, 파라미터 / 레지스터 노드와 최상위 `frames`, `dataImports`, 종류·단계 길이·시간표·실행 구간도 투영됩니다. 이 필드들은 값이 있을 때만 출력되므로, 그런 값이 하나도 없는 문서는 v1과 같은 바이트로 투영됩니다. 각 필드가 언제 더해졌는지는 [`SEMANTICS-R2.md`](SEMANTICS-R2.md)부터 [`SEMANTICS-R15.md`](SEMANTICS-R15.md)까지를 보세요.

### R4.3 정규 JSON

`canonicalJson(x)` = 다음을 갖춘 `JSON.stringify`: 객체 키는 **위에 적은 고정 순서**(사전 순이 아님 — 필드 표가 순서를 정합니다); 공백 없음; 배열은 위 규칙대로 이미 정렬됨; 숫자는 §R4.1 정규화 뒤 JS `String(n)`이 만드는 대로.

### R4.4 다이제스트

- **`fullContentDigest(doc)`** = `canonicalJson(canonicalContent(doc))`의 UTF-8 바이트에 대한 `SHA-256`, 소문자 16진수. 이것이 제안의 `base.contentDigest`에 들어가는 다이제스트이고, `projectStore`의 `baselineDigest`이며, `dirty` 플래그의 바탕입니다.
- **`semanticView(node|edge)`** — 위 투영 가운데 엔진에 영향을 주는 부분: 노드의 `label`과 `position`을 빼고, `recommendedRunConfig` 전체를 뺍니다. diff 변경 항목에 `engine` 대 `cosmetic` *태그*를 다는 데**만** 씁니다(§R5.2). `loop-revision/1`에는 별도의 의미 *다이제스트*가 없습니다.
- SHA-256은 실행 환경이 `crypto.subtle`을 드러내면 그것을 쓰고, 그 밖의 모든 대상에는 **순수 JS SHA-256 대체 구현을 번들**합니다(`loop-workspace/1` §W12.15와 같은 요구 사항과 대체 구현). 둘 다 없는 빌드는 `project` 읽기를 **그래프만 + 경고**로 낮춥니다.

---

## R5. RevisionDiff

`computeRevisionDiff(baseContent, proposedContent)` — 둘 다 `canonicalContent(...)` 구조 — 는 **결정론적이고 id를 키로 합니다**. 원본 파일의 요소 순서와 공백은 결코 영향을 주지 않습니다.

### R5.1 칸

노드에 대해, 그리고 그와 따로 연결에 대해, id를 다음으로 나눕니다:

- **`added`** — `proposed`에는 있고 `base`에는 없는 id. 값 = 제안 쪽 투영.
- **`removed`** — `base`에는 있고 `proposed`에는 없는 id. 값 = 기준 쪽 투영.
- **`changed`** — 양쪽에 있고 투영이 다른 id. 값 = 다른 키들의 합집합에 대한 필드별 목록 `{ field, base, proposed }`(중첩된 `data` diff는 한 단계 내려갑니다: `data.capacity`, `data.flow`, …).
- **`unchanged`** — 양쪽에 있고 투영이 같은 id(나열하지 않고 세기만 함).

`recommendedRunConfig`는 키별로 diff합니다 → `added` / `removed` / `changed` `{ key, base, proposed }`. 앱은 프로젝트 파일에 그것을 쓰지 않으므로(§R1 "실행 설정"), 실행 설정 변경 항목은 그것을 나르는 파일에서만 생깁니다. `runSettings`는 결코 diff하지 않습니다.

### R5.2 태그와 요약

- 각 `changed` 필드와 각 `added` / `removed` 요소는 `semanticView` 안에 있으면(끝점, 핸들, `data.*` 가운데 여기서 빠지는 것 없음 — 연결의 `data`는 모두 엔진; 노드의 `kind` / `activation` / `initial` / `capacity` / `mode` / `distribution`은 엔진) **`engine`** 태그를, 아니면 **`cosmetic`** 태그를 받습니다(노드 `label`, 노드 `position`).
- `RevisionDiff.summary` = `{ nodes: {added, removed, changed}, edges: {…}, runConfigChanged: <bool>, engineAffecting: <bool — any engine-tagged hunk or any runConfig change>, empty: <bool — no added/removed/changed anywhere> }`.

### R5.3 `workspace`

불리언 하나 `RevisionDiff.workspaceDiffers`로 줄입니다 — 어느 한 파일에 `workspace` 키가 있고 두 페이로드가 깊은 비교로 같지 않으면 `true`. **결코** 나누어 보이지 않고 **결코** 적용하지 않습니다(§R7).

---

## R6. 제안 만들기와 `base.content`

열려 있고 **변경됨 상태가 아닌** 프로젝트 리비전에서 `Make a proposal`을 하면(변경됨 상태이면 앱이 먼저 `Export → Project revision`을 권합니다) 다음과 같은 파일이 만들어집니다:

- `project.projectId` = 열린 프로젝트의 것;
- `project.role` = `"proposal"`;
- `project.revisionId` = 제안 상태를 위한 **새** id(제안을 내보낼 때마다 새로 발급합니다; 중요한 정체성은 `base` + `projectId` + `role`입니다);
- `project.parentId` = 열린 리비전의 `revisionId`;
- `project.base` =
  - `revisionId` = 열린 리비전의 `revisionId`,
  - `content` = **`canonicalContent(the open graph)`** — 완전하고 id로 정렬된 전체 투영(§R4.2). 이것 덕분에 3방향 diff와 변경 항목별 적용을 제안 파일과 받는 사람의 열린 문서만으로 **완전히 오프라인에서** 계산할 수 있습니다.
  - `contentDigest` = `SHA-256(canonicalJson(base.content))` — `fullContentDigest(the open graph)`와 같아야 합니다(MUST). `contentDigest !== SHA-256(canonicalJson(base.content))`를 발견한 읽는 쪽은 `project` 페이로드를 **손상된 것**으로 다룹니다(R-INV-10: 그래프는 여전히 불러오고, `project`는 버리고 경고).
- 최상위 `nodes` / `edges` / `recommendedRunConfig` = 기준의 편집 가능한 **사본**이며, 작성자가 그 뒤에 편집합니다;
- `meta.author.name`은 기기 로컬 설정에서(§R8), `AUTHOR_NAME_MAX_BYTES`로 자름; `meta.author.note`는 `AUTHOR_NOTE_MAX_BYTES`로 자름.

**직렬화된 제안 파일**의 상한은 `REVISION_FILE_MAX_BYTES`(§R11)입니다 — 기준 스냅숏**과** 제안 그래프를 함께 나르기 때문입니다. 상한을 넘으면 `Make a proposal`은 분명한 메시지와 함께 거부됩니다(다이어그램이 파일 하나로 제안하기에 너무 큽니다; 일반 그래프 JSON은 여전히 됩니다). 조용한 잘라 내기는 없습니다.

앱 안에서 제안 편집하기: 열린 리비전처럼 동작하지만(그 자신의 `baselineDigest`는 제안 내용의 것) 그 `role` / `base`는 다음 `Make a proposal` 내보내기에서 보존됩니다.

제안의 `project.lineage`는 그 기준의 `revisionId`, 그다음 열린 계보이며, §R1처럼 구성합니다. 문서로 연 제안은 이미 같은 기준으로 시작하는 계보를 나르므로 기준은 한 번만 쓰입니다: 연 제안에서 다시 내보낸 제안은 그것이 나온 제안과 같은 계보, 곧 기준 뒤에 기준의 조상들이 오는 계보를 가집니다(#873).

---

## R7. 적용 — 결과는 언제나 새 로컬 리비전

"Apply"는 **제안**을 받아, **지금 열린 리비전**(*대상*)에서 이끌어 낸 **열린 프로젝트의 새 리비전**을 만듭니다. 이는 **모든** 분류(§R7A.2)에서 성립합니다. **제안 전체** 적용은 분류가 `exact`일 때**만** 확인 없이 이루어지며, 그 밖의 모든 제안 전체 적용은 §R7A.4의 확인이 필요합니다. **변경 항목별** 적용은 별도 확인이 필요 없습니다 — 사용자가 고른 변경 항목이 곧 동의입니다.

### R7.1 결과 리비전

- `projectId` = 대상의 것(제안의 것은 **결코** 아님, 둘이 같아야 하지만 — §R7A.1);
- `revisionId` = 적용할 때 발급한 **새** id(제안 자신의 `revisionId`는 다시 쓰지 **않습니다**);
- `parentId` = **대상의** `revisionId`(적용 전의 열린 리비전);
- `role` = `"revision"`;
- `appliedProposal` = `{ proposalId: proposal.project.revisionId, baseId: proposal.project.base.revisionId, baseDigest: proposal.project.base.contentDigest }` — 출처 기록일 뿐;
- `lineage`는 대상에서 다시 만듭니다: 그 `revisionId`, 그다음 그 계보, §R1처럼 구성;
- `meta.author` = **적용한 사람의** 기기 로컬 작성자(제안의 작성자는 `appliedProposal` 출처 기록과 Review 보기 안에서**만** 보존되며, 결과의 검증된 작성자로 올리지 **않습니다**);
- `meta.createdAt` = 지금(표시 전용).

### R7.2 결과 내용

- **제안 전체 적용** → 제안 내용을 **그대로**(제안의 그래프를 채택). #874: 여기에는 그것을 나르는 파일의 리비전 내용으로서만 `recommendedRunConfig`가 들어가며, 세션의 실행 설정은 결코 바꾸지 않습니다.
- **변경 항목별(선택) 적용** → `target content + accepted hunks`. 각 변경 항목은 id 범위이고 따로 적용할 수 있습니다(§R7A.3): `add`는 제안 요소를 넣고, `remove`는 그것을 지우며(편집기처럼 이제 매달린 연결도 함께), `change`는 받아들인 필드(요소 전체 또는 필드 단위)를 대상의 요소에 설정합니다. 거절한 변경 항목은 대상을 그대로 둡니다.
- **실행 / 워크스페이스 / 시뮬레이션 상태는 적용하지 않습니다.** Apply는 제안의 `runSettings`나 `recommendedRunConfig`가 무엇이든 세션의 실행 설정(몬테카를로 설정, 타임라인 시리즈, 캔버스 잠금)을 유지합니다(#874, §R1 "실행 설정"). "제안의 실행 설정도 받기" 같은 선택은 없습니다. 제안의 설정을 받는 방법은 "Open as a document"입니다. 시뮬레이션 스냅숏도, MC 결과도 결코 아닙니다.

### R7.3 원자성

- 결과 그래프에 대해 정확히 한 번의 `graphStore.loadDoc()` → `simulationRev` 한 번 증가 → 시뮬레이션은 **0단계에서 일시정지**로 초기화되고, MC 결과는 어떤 불러오기에서처럼 오래된 것이 됩니다.
- **실행 취소 항목 하나** — 실행 취소는 적용 전의 대상(그래프, 그리고 `projectStore` 기준선)을 복원합니다.
- Apply는 파일을 **결코** 쓰지 않으며, 제안 파일이나 기준 파일을 **결코** 바꾸지 않습니다. 사용자는 새 리비전을 남기려면 그 뒤에 `Export → Project revision`을 합니다.

---

## R7A. 분류와 충돌 (§R7이 적용)

### R7A.1 관문: 같은 프로젝트

- `proposal.project.projectId !== target.project.projectId` → **적용을 거부합니다**: *"This proposal belongs to a different project."* diff도, 상태 변경도 없습니다. (사용자는 여전히 **제안을 문서로 열** 수 있습니다, §R10.5.)
- **열린 프로젝트가 없음**(대상이 익명) → 적용할 수 없습니다. *"제안을 문서로 열기"*(§R10.5)나 **Cancel**만 권합니다.
- **열린 문서를 투영할 수 없음**(§R4.1의 무효한 내용, 예: 모르는 종류의 노드, #420) → 제안과 비교할 수 없습니다: Review는 분류 대신 거부를 보여 주고(노드 하나가 원인이면 그 노드와 종류를 밝힘), Apply는 — 전체든 변경 항목별이든 — **어떤 분류나 변경보다 먼저**, 몇 번을 눌러도 같은 이유로 거부됩니다. *"Open as a document"*는 여전히 권하지만, 이 상태에서만은 먼저 열린 문서가 바뀌고 실행 취소로 되돌릴 수 없다는 명시적 확인을 묻습니다. Cancel(또는 Escape)은 문서, 그 기록, 프로젝트 헤더를 정확히 그대로 둡니다. 그 밖의 모든 상태에서 *"Open as a document"*는 이전처럼 바로 엽니다.

### R7A.2 제안에 대해 대상을 분류하기 (증명할 수 있는 경우만)

입력 — **이것들만**, 모두 파일 안에 있는 것: `target.revisionId`, `fullContentDigest(target)`, `proposal.base.revisionId`, `proposal.base.contentDigest`, 그리고 §R7A.3의 3방향 충돌 수(`nConf`, `proposal.base.content` + 대상 + 제안에서 계산). **`lineage[]`와 `target.parentId`는 표시 전용이며 분류의 입력이 *아닙니다*** — `loop-revision/1`은 정확한 일치 너머의 단계적 "조상 관계"를 인정하지 않습니다. 길이가 제한된 참고용 목록과 부모 포인터 하나로는 적용을 더 *안전하게* 만들 수 없습니다.

서로 겹치지 않고 **전부를 덮는** 세 분류(§R7A.1의 같은 프로젝트 관문을 통과했다는 전제에서):

| # | 분류 | 조건 |
|---|---|---|
| **exact** | `target.revisionId === proposal.base.revisionId` **이고** `fullContentDigest(target) === proposal.base.contentDigest` |
| **divergent** | `exact`가 *아니고*, **그리고** `nConf ≥ 1` |
| **unknown ancestry** | `exact`가 *아니고*, **그리고** `nConf === 0` |

**뜻 / 다루기**

- **exact(정확히 일치)** — 대상이 곧 기준이며, 내용으로 검증되었습니다. 제안 전체 적용은 깨끗한 교체이며, **확인이 없는 유일한** 경우입니다(§R7A.4).
- **divergent(갈라짐)** — 대상에 기준과 다른 변경이 있고, 그 변경이 제안과 **겹칩니다**(`nConf ≥ 1`). 전체 적용은 확인이 필요합니다. 변경 항목별 적용은 모든 충돌을 드러내고 사용자가 하나씩 해결합니다(§R7A.3).
- **unknown ancestry(조상 관계 불명)** — 대상에 기준과 다른 변경이 있지만 어떤 제안 변경 항목과도 충돌하지 **않으며**(`nConf === 0`), 파일들은 두 리비전 사이의 **직접 증명할 수 있는 관계를 나르지 않습니다**. 전체 적용은 여전히 확인이 필요합니다(대상 자신의 변경을 버리게 되므로). UI는 *"No field conflicts"*라고 말할 수 있습니다 — 이는 사용자를 위한 정보이며, 확인 정책을 건너뛰는 계보 등급은 **결코** 아닙니다.

`fast-forward` 분류는 **없습니다**. `nConf === 0`이면서 `target.parentId === base.revisionId`인 것은 *부모 연결이 우연히 보이는 깨끗한 갈라짐*이지 Git식 fast-forward가 아닙니다(두 리비전은 여전히 공통 기준에서 갈라졌습니다). 그것을 fast-forward라 부르면 구현, UI, 사용자를 오도합니다. `unknown ancestry`로 분류하며 그 밖의 비-`exact` 경우처럼 다룹니다.

**겹치지 않음 / 전부를 덮음** — `exact`는 `target.revisionId === base.revisionId ∧ digestsEqual`입니다. `divergent`와 `unknown`은 둘 다 `¬exact`를 요구하며, `nConf ≥ 1` 대 `nConf === 0`으로 나뉩니다. 같은 프로젝트의 모든 쌍은 정확히 하나에 들어갑니다.

### R7A.3 3방향 변경 항목별 검사

제안 파일에는 `base.content`가 있습니다. 대상의 내용은 `canonicalContent(open graph)`이고, 제안 내용은 `canonicalContent(proposal top-level)`입니다. 제안의 각 변경 항목(`base` → `proposed`)마다, 그 id에 대한 대상의 지금 값을 비교합니다:

- **`add`** — 대상에 id가 없음 → **깨끗함(clean)**. id가 있고 투영이 제안과 같음 → **효과 없음(no-op)**. id가 있고 투영이 다름 → **충돌**(양쪽에서 추가).
- **`remove`** — 대상에 id가 있고 `base.content`의 것과 같음 → **깨끗함**. id가 없음 → **효과 없음**. id가 있지만 `base.content`에 비해 바뀜 → **충돌**.
- **`change`** — id가 있고 변경 항목이 바꾸는 필드들이 대상에서 여전히 `base.content`의 값을 가짐 → **깨끗함**. id가 없음 → **충돌**. 이미 제안 값인 필드 → 그 필드는 **효과 없음**; 세 번째 값인 필드 → **그 필드에서 충돌**(`base` / `proposed` / `yours`를 모두 보여 줌).

충돌은 변경 항목별로(그리고 필드별로) 드러납니다. 사용자는 각각에 대해 **take proposal**이나 **keep mine**을 고르거나 건너뜁니다. **아무것도 자동으로 해결하지 않습니다.**

**선의 끝 (#871).** 연결의 `add`, 또는 끝(`source` / `target`)을 옮기거나 대상이 지운 선을 되살리는 연결의 `change`는 대상에 없는 노드에서 끝날 수 있습니다. 양쪽 끝을 모두 검사합니다.

- 같은 제안의 노드 변경 항목이 그 노드를 되살릴 수 있으면(그 `add`, 또는 대상이 지운 노드의 `change`로, 그 "take proposal"이 노드를 통째로 되살림), 그 선은 그 노드를 **필요로 합니다**(`needsNodes`). 선은 그 노드의 변경 항목과 함께만 받습니다. 기본 선택은 노드를 고를 때만 선을 고릅니다. 노드 없이 선만 받는 선택은 선의 행에 노드를 밝히고 Apply를 막습니다. 이 규칙은 선택할 때마다 다시 계산합니다.
- 아무것도 그 노드를 되살리지 않으면, 그 선은 **구조적 충돌**입니다(`missingNodes`, `nConf`에 셈). `add`의 상자나 옮긴 끝의 "take proposal"은 꺼지고, 행에 노드를 밝힙니다.

`buildSelectiveApply`는 같은 규칙(`linesWithoutNodes`)으로 어느 선택이든 거부하므로, 어떤 호출자도 없는 노드로 가는 선을 만들지 않습니다. 이는 노드 `remove`에 딸린 선들(`dependents` / `blockedBy`)의 거울상입니다.

**연결의 종류 (#857).** 연결의 `change`는 흐름을 조건으로, 조건을 흐름으로 바꿀 수 있습니다. 종류에 딸린 필드는 두 핸들, `data.kind`, 그리고 한 종류만 나르는 키들입니다(흐름의 `flow`, `resourceType`, `unit`; 조건의 `mode`, `expr`, `delay`, `timing`, `when`). 그 밖의 모든 필드(`label`, `ports`, `accent`, `route`, …)는 독립적으로 남습니다.

- 종류 변경을 받으면 제안의 연결이 됩니다. 받은 필드 가운데 제안 값이 없고 그 키를 다른 종류만 나르는 것은 지웁니다. 이 규칙은 결과의 종류(`data.kind`를 받으면 제안의 것, 아니면 대상의 것)에 묶여 있으므로, 잘못된 diff라도 결과의 종류가 필요로 하는 키를 지울 수 없습니다.
- `data.kind`나 `data.ports`를 받으면 `ports`는 결과의 종류에 맞는 정규 형태로 저장합니다(§R11-1.1): 한 종류의 기본이 아닌 면이 다른 종류에서는 기본일 수 있습니다.
- 어느 종류의 연결도 만들 수 없는 필드 선택(종류에 맞지 않는 쪽의 핸들, 그대로 남은 다른 종류의 키, 또는 종류가 필요로 하는데 빠진 키)은 연결의 행에 그 종류의 필드를 밝히고 Apply를 막습니다. 이 규칙은 선택할 때마다 다시 계산합니다. 기본 선택은 그런 선택을 결코 만들지 않습니다: 충돌 때문에 종류 변경의 일부가 선택되지 않으면, 기본 선택은 그 종류 변경을 모두 유지하고 독립 필드는 선택된 채로 둡니다. 통째로 받거나 통째로 유지한 종류 변경은 어떤 독립 필드가 함께 가든 온전합니다.

`buildSelectiveApply`는 같은 규칙(`edgeKindSplits`)으로 그런 선택을 거부합니다. 종류 변경 전체를 고른 Apply는 전체 Apply와 같은 정규 내용을 냅니다. 새 조건에서는 투영의 `delay: 0`도 쓸 수 있는데, 투영은 이것을 지연 없음과 똑같이 읽습니다.

### R7A.4 확인

- **적용할 것이 없음 (#872)** — 어떤 분류를 보기도 전에: 제안 전체 적용이 남길 내용이 열린 문서의 것과 같으면, 적용은 `no-effective-change`로 거부됩니다. 확인을 보이지 않고, 리비전, 실행 취소 항목, `simulationRev` 증가를 만들지 않습니다. 이는 변경 항목별 적용이 이미 가진 규칙입니다.
  - 비교는 적용이 남길 내용의 정규 다이제스트를 실시간 내용의 것과 견줍니다. 전체 적용이 바꾸는 것을 덮습니다: 노드, 연결, 단계 길이, 종류, 시간표와 실행 구간(§R15-2 표시 포함), 그리고 제안의 저장된 프레임과 데이터 가져오기 기록, 제안에 그것이 없으면 문서 자신의 것. 리비전 id, 적용된 제안 기록, 그 밖의 헤더 필드는 끼지 않으므로, 내용이 어떻게 그렇게 되었든(이전 적용, 선택 적용, 손으로 한 같은 편집) 성립하고, `exact` 대상에서도 성립합니다(기준과 같은 제안).
  - 클릭하는 순간의 내용으로 판정합니다. Review 대화상자는 그것이 보여 주는 내용으로 판정합니다: 분류 줄 자리에 그렇다고 말하고 "Apply proposal"을 끄며, 열려 있는 동안의 편집을 따라갑니다.
- **exact** → **제안 전체 적용**은 확인 **없이** 이루어집니다.
- **그 밖의 모든 경우** — `exact`가 아닌 모든 분류에서, **제안 전체 적용**에 대해 → *어떤* 변경보다도 먼저, 두 리비전을 밝히고 잃는 것을 말하는 **명시적 확인**:

  > *This proposal was made from `rev_ab…`{ (title) }. You have `rev_cd…` open{,
  > and their relationship can't be determined from the files }. Applying the
  > whole proposal replaces your graph with its version — your changes since
  > `rev_ab…` are lost. Undo reverts it.*

- **변경 항목별(선택) 적용** — 사용자가 어떤 변경 항목을 받을지 고르는 것(그리고 충돌하는 필드를 하나씩 해결하는 것)이 **곧** 동의입니다. 그래프 전체를 잃는다는 별도 확인은 보이지 않습니다. 충돌은 여전히 필드별로(`base` / `proposed` / `yours`) 드러나고 하나씩 해결됩니다(§R7A.3). `nConf === 0`은 *"No field conflicts"*로 보일 수 있습니다.

확인의 동작: **Apply**(전체), **Switch to per-hunk**, **Open the proposal as a document**(§R10.5 — 적용 없음, 새 리비전 없음), **Cancel**.

---

## R8. 작성자 정보의 신뢰 수준

- `meta.author.{name,note}`, `meta.title`, `meta.createdAt`, `meta.tool`은 파일을 마지막으로 내보낸 사람이 쓴 **검증되지 않은, 자기 주장 문자열**입니다. 서명도, 신원도, 서버도 없습니다 — 파일은 어떤 작성자든 주장할 수 있습니다.
- UI는 그것들을 **주장일 뿐 검증되지 않은 것**으로 보여 줍니다 — 흐릿한 *"proposed by Alex · unverified"*, *"file says: 2026-08-29"* — 인증된 것으로는 결코 아닙니다. `SEMANTICS-U.md`의 공유 링크 고지와 같은 태도입니다. 보여 주는 모든 `meta` 문자열은 텍스트로 이스케이프합니다.
- **어떤 diff / 분류 / 적용 / 계보 결정도 `meta`에 기대지 않습니다.** `author` / `createdAt` / `tool`이 없거나, 비었거나, 쓰레기 값이어도 결과를 막거나 바꾸지 않습니다. *"unknown"*으로 보입니다.
- **들어올 때와 나갈 때 `meta`를 읽는 것은 하나 (#420).** 가져온 파일의 `meta`, **자동 저장된** 열린 헤더의 `meta`, 그리고 모든 프로젝트 리비전 / 제안 내보내기가 바탕으로 삼는 `meta`는 모두 같은 읽기(`readProjectMeta`)를 거칩니다: 문자열인 `title`, `createdAt`, `tool`과, `{ name?, note? }` 문자열인 `author`만 남기며, 작성자 필드는 §R11 바이트 상한으로 자릅니다. 그 밖의 키와 타입이 틀린 값은 버립니다. 그래서 손으로 고치거나 다른 무언가가 쓴 저장된 헤더는 내보낸 파일에 결코 닿지 않으며, 유효한 `meta`는 바뀌지 않고 통과합니다. 이 읽기는 `title`에 상한을 두지 **않습니다** — 가져올 때도 상한이 없습니다.
- 신뢰하는 구조적 사실은 `projectId`, `revisionId`, `parentId`, `base.*`, `appliedProposal.*`, `lineage[]`입니다 — **불투명한 상관 키로서만** 신뢰하며, *누가* 또는 *언제*의 증거로는 결코 아닙니다.
- `meta.author.name`은 사용자가 한 번 입력하는 **기기 로컬** 설정(`localStorage` 키 `AUTHOR_NAME_KEY`, §R11)에서 채웁니다 — OS, 계정, 네트워크에서는 결코 아닙니다. **이름을 저장하기 전에, 설정 UI는 그 이름이 사용자가 내보내는 모든 리비전 / 제안 파일에 쓰여 함께 이동한다는 것을 한 번 밝힙니다**(다이어그램 라벨처럼). `name` / `note`는 내보낼 때 §R11 바이트 상한으로 자릅니다. 설정은 저장소 포트를 거쳐 읽으므로 문서의 것이 아니라 **세션의** 것입니다(개인 브라우저의 기록, 또는 임시 세션의 페이지 수명 메모리). 그것을 편집하는 대화상자는 닫힘 → 열림 전환마다, 그리고 그때만 기록을 다시 읽으므로, 세션을 바꾼 뒤에는 지금 세션의 값을 보여 주고, 건드리지 않은 저장은 아무것도 바꾸지 않습니다(issue #412, 2026-10-30).

---

## R9. 불변 조건

| # | 불변 조건 |
|---|---|
| **R-INV-1** | `project` 키가 없는 파일은 지금의 `loop-workspace/1` / 그래프 파일과 정확히 똑같이 동작합니다. `project`를 지우면 `Export(Workspace)` / `Export(Graph)`가 썼을 것과 정확히 같은 것이 남습니다. |
| **R-INV-2** | `revisionId`는 정확한 내용 상태 하나를 가리킵니다: `fullContentDigest`가 바뀌지 않는 동안**만** 다시 내보낼 때 유지되며, 내용이 조금이라도 바뀌면 `parentId` = 이전 것인 새 `revisionId`를 발급합니다. |
| **R-INV-2a** | **성공한** `Export → Project revision`은 그 `{ revisionId, parentId, baselineDigest, lineage }`를 세션**과** 자동 저장 프로젝트 헤더에 원자적으로, 내용도 실행 취소도 아닌 갱신으로 확정합니다. 그래서 곧바로 하는 바뀌지 않은 다시 내보내기는 같은 id와 바이트를 다시 만듭니다. **어떤** 실패(취소, `serialize`, `REVISION_FILE_MAX_BYTES`, 안전한 난수 생성기)도 파일을 쓰지 않고, id를 발급하지 않으며, 세션 기준선 / 자동 저장 헤더 / `dirty`를 정확히 전과 같이 둡니다. `Make a proposal`은 그중 아무것도 바꾸지 않습니다. |
| **R-INV-3** | `projectId`는 계보 전체에서 안정적입니다 — 모든 리비전과 제안이 그것을 바이트 그대로 나릅니다. 승격이 한 번 발급하고, Apply와 내보내기는 결코 바꾸지 않습니다. |
| **R-INV-4** | 정규 리비전 투영(§R4.2)과 `canonicalJson`(§R4.3)은 고정입니다: 같은 그래프는 언제나 같은 `fullContentDigest`를 냅니다. 원본 파일의 요소 순서와 공백은 그것을 결코 바꾸지 않습니다. |
| **R-INV-5** | 제안 파일은 언제나 완전한 `base.content`를 나릅니다(§R6). 3방향 diff와 변경 항목별 적용은 외부 이력 없이 제안 파일 + 열린 문서만으로 계산할 수 있습니다. |
| **R-INV-6** | `base.contentDigest === SHA-256(canonicalJson(base.content))`이고, 선택적인 `project.contentDigest`가 있을 때는 그것이 `=== fullContentDigest(this file's own graph)`입니다(제안이면 제안 내용). 어긋나면 `project` 페이로드는 손상된 것입니다(그래프는 여전히 불러옴). 그런 파일은 신뢰하는 리비전 / 제안으로 Review되거나 Apply되지 않습니다. |
| **R-INV-7** | Apply는 언제나 **새** 리비전을 만듭니다: 새 `revisionId`, `parentId` = 적용 전 대상, `projectId` 그대로, `appliedProposal` 기록, 적용한 사람이 `meta.author`. 제안의 `revisionId` / 작성자는 결과의 정체성 / 검증된 작성자로 결코 채택되지 않습니다. 제안 전체 적용은 분류가 `exact`가 아니면 확인을 받습니다(§R7A.4). 변경 항목별 적용은 별도 확인이 필요 없습니다. |
| **R-INV-8** | Apply는 원자적입니다: `loadDoc()` 한 번, `simulationRev` 한 번 증가, 0단계에서 일시정지, 실행 취소 항목 하나. 파일을 쓰지 않으며, 제안 파일도 기준 파일도 바꾸지 않습니다. |
| **R-INV-9** | 분류는 `target.revisionId`, 두 다이제스트, 3방향 충돌 수(`nConf`)만 씁니다. **`lineage[]`와 `target.parentId`는 입력이 아닙니다**. 서로 겹치지 않는 분류가 정확히 셋 — `exact` / `divergent` / `unknown ancestry`. `loop-revision/1`에는 **`fast-forward` 등급이 없습니다**: 전체 적용의 확인을 건너뛰는 분류는 `exact`뿐입니다. |
| **R-INV-10** | 어떤 `project` 페이로드도 — 형식이 틀렸든, 버전이 틀렸든, 프로젝트가 틀렸든, 다이제스트가 어긋났든, 일부가 손상되었든 — 그래프(그리고 유효한 `workspace`)를 가져오는 것을 막을 수 없습니다. |
| **R-INV-11** | 제안을 Review로 열어도 열린 문서는 바뀌지 않습니다. **Cancel**과 모든 검증 실패는 그래프, 실행 상태, 실행 취소 기록, `projectStore`를 건드리지 않습니다. |
| **R-INV-12** | id를 발급하려면 안전한 난수가 필요합니다. `crypto.getRandomValues`를 쓸 수 없거나 예외를 던지면, `Export → Project revision` / `Make a proposal`은 메시지와 함께 **중단합니다** — `Math.random()`은 결코 대체 수단이 아닙니다. |
| **R-INV-13** | 자동 병합 / 리베이스는 없습니다. 충돌하는 변경 항목은 `base` / `proposed` / `yours`와 함께 드러나고, 항목별 명시적 선택으로만 해결됩니다. |

---

## R10. 가져오기 경로 나누기 (가져오기 ≠ 적용)

파일 입력은 하나이며, 있는 키에 따라 갈래를 나눕니다. 여기의 어떤 것도 열린 문서를 바꾸지 않습니다. 예외는 4단계(리비전 열기)와 5단계의 명시적인 "문서로 열기"입니다.

1. **먼저 `deserialize()`로 파싱 + 그래프 불러오기.** 예외 → 가져오기는 지금처럼 실패하며, `workspace` / `project`는 보지 않습니다.
2. **`project`가 없음** → 지금의 동작(`loop-workspace/1`대로 `workspace`, 아니면 일반 그래프). 열린 프로젝트 → `null`.
3. **`project`가 있지만 `schema !== "loop-revision/1"`이거나 `version !== 1`**(엄격 — `"1"`, `1.5`, `0`, 음수 모두 실패), **또는** 어떤 id가 §R11 형식 검사에 실패, **또는** `role: "proposal"`인데 `base`가 없음, **또는** `base.contentDigest !== SHA-256(canonicalJson(base.content))`, **또는** `project.contentDigest`가 있고 `!== fullContentDigest(this file's own graph)`(앱 밖에서 편집한 뒤 헤더가 오래된 채 남음) → **그래프 / 워크스페이스만 불러오고**, 한 줄 경고; 열린 프로젝트 → `null`. 그래프는 언제나 살아남습니다(R-INV-10). `contentDigest`는 이 빌드가 쓰는 **선택적 무결성 필드**입니다. 그것이 *없는* 것은 오류가 아니지만, 있을 때는 리비전에서도 제안의 제안 내용에서도 똑같이 일치해야 합니다(MUST).
4. **`project.role === "revision"`**(또는 `role`이 없거나 모르는 값) → **엽니다**: 그래프(+ 워크스페이스)를 불러오고, 파일의 `project`로 `projectStore`를 설정합니다(기준선 다이제스트 = 불러온 그래프의 `fullContentDigest`). 전과 같은 `projectId` ⇒ 같은 프로젝트의 다른 리비전; 아니면 다른 프로젝트.
5. **`project.role === "proposal"`:**
   - `projectId`가 열린 프로젝트와 **일치** → **Review** 보기를 엽니다: RevisionDiff(§R5), §R7A.2 분류, §R7A.3 충돌, 그리고 **Apply / Open-as-document / Cancel**. **열린 문서는 Apply까지 바뀌지 않습니다**(R-INV-11).
   - `projectId`가 **다르거나**, 열린 프로젝트가 **없음** → **"Open the proposed content as a document"**를 권합니다: 그 그래프를 불러오고, 그 `project`로 `projectStore`를 설정합니다(이제 *그* 프로젝트에 있으며 제안 내용을 보는 중입니다; 툴바 칩은 `proposal · viewing`을 보여 줌). **diff도, 적용도 없습니다** — 대상이 없기 때문입니다. 또는 **Cancel**(아무것도 바뀌지 않음).
6. **Apply**에서만(5단계, 같은 프로젝트): §R7의 원자적 경로가 실행됩니다. **Cancel**이나 Review 중의 필드별 검증 실패에서는 **아무것도 바뀌지 않습니다** — 그래프, 실행 상태, 실행 취소, `projectStore` 모두 전과 같습니다.

---

## R11. 동결할 때 고정하는 상수와 형식

| 이름 | 값 | 참고 |
|---|---|---|
| `PROJECT_SCHEMA` | `"loop-revision/1"` | `project.schema` 문자열 |
| `PROJECT_VERSION` | `1` | v1 읽기는 `version === 1`**만** 복원(엄격); 그 밖에는 그래프/워크스페이스만 |
| id 알파벳 | Crockford base32: `0123456789ABCDEFGHJKMNPQRSTVWXYZ` (`I L O U` 없음) | 대문자만 |
| `PROJECT_ID` | `^proj_[0-9A-HJKMNP-TV-Z]{26}$` | 26자 ≈ 130비트, `crypto.getRandomValues`에서 |
| `REVISION_ID` | `^rev_[0-9A-HJKMNP-TV-Z]{26}$` | 같은 생성기; 내용과 무관 |
| `LINEAGE_MAX` | `64` | `lineage[]`의 상한; 다시 만들 때 넘치는 것은 꼬리에서 버림 |
| `AUTHOR_NAME_KEY` | `"loop-studio:author"` | 기기 로컬 `localStorage` 키(`loop-studio:theme`의 형제) |
| `AUTHOR_NAME_MAX_BYTES` | `80` | UTF-8; 내보낼 때 코드 포인트 경계에서 자름 |
| `AUTHOR_NOTE_MAX_BYTES` | `1000` | UTF-8; 코드 포인트 경계에서 자름 |
| `REVISION_FILE_MAX_BYTES` | `8 * 1024 * 1024` (8 MiB) | 직렬화된 리비전 / 제안 파일의 강한 상한, UTF-8 길이로 측정; 넘으면 ⇒ 내보내기 거부(잘라 내기 없음) |
| 난수 생성기 실패 | **내보내기 중단** | `crypto.getRandomValues`를 쓸 수 없음 / 예외 ⇒ id 발급 없음, 파일 쓰기 없음; `Math.random()`은 **결코** 아님 |
| 다이제스트 도구 | 있으면 `crypto.subtle`, 없으면 번들된 순수 JS SHA-256(`loop-workspace/1` §W12.15처럼) | 둘 다 없는 빌드 ⇒ `project` 읽기는 그래프만 + 경고 |

**정규 투영 필드 목록** — §R4.2 `FIELDS_BY_KIND` / `EDGE_FIELDS_BY_KIND`가 동결된 목록입니다. 앞으로의 엔진 필드는 `loop-revision/2`에서 거기에 더합니다.

---

## R12. 결정 — 동결 때 확정

| # | 결정 | 해결 |
|---|---|---|
| **D1** | 담는 곳 | 중첩된 **`project`** 키(더해지는, 선택적). 프로젝트 파일은 유효한 워크스페이스 / 그래프 파일. |
| **D2** | 명세 id | **`loop-revision/1`**. |
| **D3** | 프로젝트 정체성 | 불투명하고 암호학적으로 무작위인 `projectId` 하나, 승격 때 발급, 계보 동안 안정적; `projectId`가 같은지가 *유일한* 정체성 검사. |
| **D4** | 리비전 정체성, 변경됨, 세션 기준선 | `revisionId`는 내용 상태 하나를 가리킴; **성공한** `Export → Project revision`은 새 `{ revisionId, parentId, baselineDigest, lineage }`를 세션**과** 자동 저장 프로젝트 헤더에 확정(내용도 실행 취소도 아닌 갱신); 바뀌지 않은 다시 내보내기는 **같은 id + 바이트**를 다시 만듦; 어떤 실패(취소 / 직렬화 / 크기 / 난수)도 기준선 + 파일을 건드리지 않음; `Make a proposal`은 원래 세션을 결코 바꾸지 않음(§R2.1). `dirty`는 순수한 `fullContentDigest` 비교. |
| **D5** | 정규 투영 | **§R4에서 정의**하며, `loop-workspace/1`의 의미 다이제스트와 다름: `label` + **전체 정밀도의 `position`** + `recommendedRunConfig`를 포함; `workspace` / `project` / `meta` / 선택 / UI 일시 상태를 제외; 고정 필드 순서, id로 정렬된 배열, **유한한 숫자는 정확히 유지(`-0 → 0`만 — 반올림 없음)**, 없음과 기본값은 기본값으로 정규화; W3.1에서 다시 쓰는 것은 SHA-256 도구**뿐**. UI는 사소한 위치 차이를 표시 허용 오차로 숨길 수 있지만, 다이제스트 입력을 반올림해서는 결코 안 됨. |
| **D6** | 제안이 기준을 나름 | `project.base`는 완전한 **`content`** 스냅숏(기준의 정규 투영)과 그 다이제스트를 포함하므로, 3방향 diff와 변경 항목별 적용을 완전히 오프라인으로 계산할 수 있음. |
| **D7** | 적용 단위 | 제안 전체 적용과 변경 항목별 선택 적용 **둘 다** `loop-revision/1`의 일부 — 파일 계약(D6)은 동결 때부터 둘 모두에 완전함. 구현은 전체 적용을 먼저 내놓아도 됨; 전송 형식은 바뀌지 않음. |
| **D8** | 적용 결과 | 언제나 **새** 리비전: 새 `revisionId`, `parentId` = 적용 전 대상, `projectId` 그대로, `appliedProposal` 기록, 적용한 사람이 `meta.author`; 제안의 id/작성자는 결코 채택하지 않음. 제안 전체 적용은 `exact`가 아니면 확인; 변경 항목별 적용의 동의는 변경 항목 선택. |
| **D9** | 적용 범위와 원자성 | 구조적 그래프(+ 그것을 나르는 파일의 내용으로서만 `recommendedRunConfig`); 실행 설정 / 시뮬레이션 / 워크스페이스는 적용하지 **않으며**, 그것을 받는 선택도 없음(#874 — 세션은 자신의 설정을 유지; "Open as a document"가 제안의 `runSettings`를 받음); `loadDoc` 한 번, `simulationRev` 한 번 증가, 일시정지/0단계, 실행 취소 항목 하나; 파일을 쓰지 않음. |
| **D10** | 분류 (§R7A.2) | **결정: `fast-forward` 분류 없음.** `target.parentId === base.revisionId ∧ nConf === 0`은 *부모 연결이 보이는 깨끗한 갈라짐*이지 Git식 fast-forward가 아니며, 더 안전한 적용으로 다뤄서는 안 됨. `target.revisionId` + 다이제스트 + `nConf`만으로 정하는 서로 겹치지 않는 세 분류(`lineage[]` / `parentId`는 표시 전용): `exact`(revisionId **와** 다이제스트가 일치), `divergent`(¬exact ∧ `nConf ≥ 1`), `unknown ancestry`(¬exact ∧ `nConf === 0`). **전체 적용의 확인을 건너뛰는 유일한 분류는 `exact`**이며, 그 밖의 모든 전체 적용은 확인을 받음. 변경 항목별 적용: 변경 항목 선택 + Apply가 그 자체로 동의; 충돌은 여전히 필드별로 해결. `nConf === 0`은 "No field conflicts"로 보일 수 있지만 확인을 건너뛰는 등급은 결코 아님. |
| **D11** | 충돌 모델 | 3방향 병합 / 리베이스 없음; 변경 항목별 충돌은 `base` / `proposed` / `yours`를 보여 주고 항목별 명시적 선택으로 해결; `exact`가 아닌 기준에서의 전체 적용은 명시적 동의가 필요. |
| **D12** | 작성자 신뢰 | `meta.*`는 검증되지 않은 표시 전용, UI에 "주장일 뿐 검증되지 않음"으로 표시; 어떤 로직도 기대지 않음; `author.name`은 기기 로컬 설정에서 오며, 내보낸 파일에 실려 간다는 것을 한 번 밝힘; 바이트 상한. |
| **D13** | 가져오기 대 적용 | 가져오기는 경로를 나누며(§R10) 리비전을 열거나 명시적으로 "문서로 열기"를 할 때 말고는 열린 문서를 결코 바꾸지 않음; Review는 파괴적이지 않음; Apply가 유일한 변경이며 원자적; Cancel / 검증 실패 = 변경 없음. |
| **D14** | 한도 | `LINEAGE_MAX 64`; 작성자 이름/메모 바이트 상한; `REVISION_FILE_MAX_BYTES 8 MiB`(넘으면 내보내기 거부, 잘라 내기 없음); `proj_` / `rev_` + Crockford base32 26자; 안전한 난수 생성기 실패는 내보내기를 중단. |
| **D15** | v1 밖 | 계정, 서버, 클라우드, 실시간 동기화, 접속 표시, 잠금, 서명, 자동 병합/리베이스, 여러 프로젝트 묶음, 디스크 리비전 브라우저, 깊은 `workspace` diff, 모든 네트워크 전송. |

---

## R13. 구현 결과 (여기서 결정함; 동결된 전송 계약의 일부는 아님)

- **`src/model/revision.ts`** — `project` 스키마; `PROJECT_*` / `REVISION_ID` 검증기; `canonicalContent` / `canonicalJson` / `fullContentDigest`(`src/model/workspace.ts`의 SHA-256 기본 요소를 다시 씀); `computeRevisionDiff`; §R7A.3의 변경 항목별 적용 가능성 검사; 방어적인 `project` 읽기(§R10 3/6단계). `deserialize()`는 `{ …graph, workspace?, project? }`를 반환하도록 커집니다.
- **`src/store/projectStore.ts`** — 열린 리비전 + `{ baselineDigest, dirty }`; `promote()`, `nextRevision()`(다이제스트로 문을 닫음 — §R2), `makeProposal()`, `openRevision(file)`, `applyProposal(proposal, { hunks?, alsoRunConfig? })`(결과 그래프를 만들고, `graphStore.loadDoc` 한 번, `appliedProposal` 기록), `clear()`(`New` / 일반 파일 열기에서).

  *정오표 (2026-12-16), #874 이후: `applyProposal`에는 `alsoRunConfig` 옵션이 없습니다. 적용은 실행 설정을 가져오지 않으며 가져올지 고르는 선택지도 없습니다(§R7.2, D9). `src/store/projectStore.ts`의 옵션은 `now`, `mint`, `confirmed`, `expectTargetDigest`, `selection`(변경 항목별 적용)입니다.*
- **`src/store/revisionIO.ts`** — `collectRevisionPayload()` / `collectProposalPayload()`; `REVISION_FILE_MAX_BYTES` 측정을 갖춘 `serializeRevisionFile()` / `serializeProposalFile()`; `workspaceIO.importFile`을 넓히는 `routeImport(text)`(§R10).
- **작성자 설정** — `AUTHOR_NAME_KEY`를 쓰는 작은 설정 컨트롤, "파일에 실려 간다"는 고지 포함; `Make a proposal` / `Project revision` 내보내기 때 읽음.
- **UI** — `Export ▾`에 **Project revision** / **Make a proposal**이 생김; 툴바 **리비전 칩**(제목 · 짧은 `revisionId` · `proposal` / `viewing` 배지 · 변경됨 점); RevisionDiff, 변경 항목별 토글 + 충돌 해결기, §R7A.4 동의, Apply / Open-as-document / Cancel을 갖춘 **Review** 패널(데스크톱) / 시트(모바일, §MV3b의 바꾸기 전 확인 경로를 거침).
- Apply는 `graphStore.loadDoc`(`loop-workspace/1` §W7의 `simulationRev` 한 번 증가)을 다시 쓰므로, 새로운 초기화 배선 없이 R-INV-8이 성립합니다.

---

## R14. 합격 벡터 (테스트 바탕 — 구현 때 채움)

1. **일반 / 워크스페이스 파일은 영향 없음** — `Export(Graph)` / `Export(Workspace)`의 바이트가 전후로 같음; v0.4.0 워크스페이스 파일은 열린 프로젝트 없이 가져옴.
2. **승격 + 불변 계보** — 일반 그래프를 열고 `Export → Project revision` ⇒ 새 `projectId`, `parentId: null`; **편집 없이 다시 내보내기 ⇒ 바이트까지 같은 `revisionId` + `parentId`**; 편집하고 내보내기 ⇒ 같은 `projectId`, **새** `revisionId`, `parentId` = 첫 번째 것; `dirty`는 편집과 내보내기 사이에 true, 그 뒤에 false.
2a. **변경됨 상태 내보내기 → 바뀌지 않은 다시 내보내기는 안정적** — 편집하고(`dirty`), `Export → Project revision`(⇒ 새 `revisionId` R₁, 기준선 + 자동 저장 헤더 갱신), 그다음 **편집 없이 곧바로 다시 내보내기** ⇒ 파일의 `revisionId`는 **여전히 R₁**, `parentId` 그대로, 내보낸 두 파일은 **바이트까지 같음**. 변경됨 상태 내보내기를 연달아 두 번 해도 한 내용 상태에 서로 다른 리비전 두 개가 생기지 않음. 그다음: 세 번째 내보내기를 취소하고, 네 번째에서 `serialize` / 크기 검사 / `crypto.getRandomValues`가 실패하도록 바꿔 넣음 ⇒ 각 실패는 기준선, 자동 저장 헤더, `dirty`, 그리고 (없는) 파일을 정확히 전과 같이 둠. 편집을 넘나드는 실행 취소는 내용만 움직임 — `revisionId`는 바뀌지 않음; `dirty`는 기준선에서 다시 이끌어 냄.
2b. **`Make a proposal`은 원래 세션을 흐트러뜨리지 않음** — 깨끗한 리비전에서 `Make a proposal` ⇒ 세션의 `revisionId` / `parentId` / `role` / `baselineDigest` / `dirty`가 그대로; 자동 저장 헤더도 그대로.
3. **정규 다이제스트 — 정규화** — 같은 그래프를 담고 노드/연결 배열 순서, 키 순서, `"capacity": null` 대 생략, `10` 대 `10.0`, 공백만 다른 두 파일 ⇒ **같은** `fullContentDigest`와 **빈** diff. **1픽셀보다 작은** 노드 이동(`x += 0.4`) ⇒ **다른** `fullContentDigest`, `dirty` true, `position` 필드가 있는 `changed` 노드 변경 항목 하나(표시 허용 오차가 diff *보기*에서 그것을 숨길 수 있지만, 다이제스트와 `base.content`는 정확한 좌표를 나름).
4. **다이제스트 — 겉모습 대 엔진** — 노드를 옮기고, 풀의 이름을 바꾸고, 게이트의 `distribution`을 바꾸는 제안 ⇒ `changed` 노드 변경 항목 셋, `position` / `label`은 `cosmetic` 태그, `data.distribution`은 `engine` 태그, `summary.engineAffecting === true`.
5. **제안은 완전한 기준을 나름** — `Make a proposal`, 그다음 제안 파일**만** 가지고: `base.content`를 다시 만들고, 따로 불러온 대상에 대해 diff를 계산하고, 변경 항목별 적용을 실행 — 다른 파일은 필요 없음; `base.contentDigest === SHA-256(canonicalJson(base.content))`.
6. **`exact` 기준에서의 전체 적용** — 대상의 `revisionId` + 다이제스트가 일치 ⇒ 확인 없이 Apply; 결과 그래프 === 제안 그래프; **새** `revisionId`, `parentId` = 대상, `appliedProposal` = {proposalId, baseId, baseDigest}, `projectId` 그대로, `meta.author` = 적용한 사람; 시뮬레이션은 일시정지/0단계; 실행 취소 한 번이 대상을 복원.
7. **`divergent` 기준에서의 전체 적용** — 제안이 만들어진 뒤 대상을 (제안과 겹치게) 편집 ⇒ `divergent`로 분류; §R7A.4 확인이 두 리비전을 밝힘; **Cancel** ⇒ 변경 없음(그래프, 실행, 실행 취소, `projectStore`); **Apply** ⇒ (6)처럼 새 리비전, 실행 취소가 되돌림; **Open as a document** ⇒ 제안의 내용으로 바뀜, 새 리비전 발급 **없음**.
8. **`unknown ancestry`는 전체 적용에서 여전히 확인** — 제안이 건드리지 **않는** 영역에서 대상을 편집하고(그래서 `nConf === 0`), `target.parentId === proposal.base.revisionId`가 되게 함 ⇒ `unknown ancestry`로 분류(`fast-forward` 분류는 **없음**); **제안 전체 적용**은 여전히 §R7A.4 확인을 보임; UI는 "No field conflicts"라고 적을 수 있음. **변경 항목별 "모두 적용"**은 사용자의 변경 항목 선택으로, 전체를 잃는다는 별도 확인 없이 진행되며 깨끗한 결과를 냄((6)처럼 새 리비전).
9. **`lineage[]` / `parentId`는 적용을 결코 느슨하게 하지 않음** — (8)과 같은 쌍에 `proposal.base.revisionId`를 담은 긴 `lineage[]`를 주거나, 짧거나 없는 `lineage[]`를 줌 ⇒ **같은** 분류(`unknown ancestry`)와 **같은** 확인 동작; 분류 결과는 `lineage[]`나 `parentId`에 기대지 않음.
10. **변경 항목별 충돌** — 제안이 노드 X의 `capacity`를 `10 → 20`으로 바꿈; 대상은 이미 `15` ⇒ 기준 `10` / 상대 것 `20` / 내 것 `15`를 보여 주는 충돌; "keep mine"은 `15`를 남기고, "take proposal"은 `20`으로 설정; 결과는 새 리비전; 아무것도 자동으로 해결하지 않음.
11. **변경 항목별 충돌 — 대상에서 지워짐** — 제안이 X를 바꿈; 대상은 X를 지움 ⇒ 충돌; "take proposal"은 제안에서 X를 다시 더하고, "keep mine"은 지운 채로 둠.
12. **틀린 프로젝트** — `projectId`가 다른 제안 ⇒ **적용 거부**, diff 없음, 상태 변경 없음; "문서로 열기"는 그 그래프를 불러오고 `projectStore`를 그 프로젝트로 바꿈.
13. **작성자는 표시 전용** — `author.name`에 마크업이 있고 `createdAt`이 미래인 제안 ⇒ 이스케이프되어 흐릿한 "주장일 뿐, 미검증"으로 보임; diff, 분류, 적용 결과는 `meta`를 지운 같은 파일과 바이트까지 같음.
14. **손상된 / 어긋난 `project`** — `revisionId`가 없음; 제안에 `base`가 없음; `base.contentDigest`가 `base.content`와 맞지 않음; Crockford가 아닌 id ⇒ 그래프(+ 유효한 `workspace`)는 여전히 가져옴, `project`는 버리고 경고, `projectStore`는 `null`.
14a. **헤더 `contentDigest` 대조** — `project.contentDigest`가 오래된 채로 남은 상태에서 앱 밖에서 `nodes` / `edges`를 편집한 리비전 파일 ⇒ 그래프는 불러오고, `project`는 버리고 경고, Review / Apply 대상이 아님; *제안* 내용이 변조된 제안도 같음. `contentDigest`가 없는 파일은 여전히 열림(없는 것은 오류가 아님). 정규 전송 **골든 벡터**(모든 노드/연결 종류, 유니코드 라벨, `-0`, 1픽셀보다 작은 위치, 없음과 명시 기본값을 덮는 GraphDoc 하나)가 정확한 `canonicalJson` 문자열과 SHA-256 16진수를 고정함; Web Crypto와 순수 JS 대체 구현이 모두 그것과 일치함; 배열 / 키 순서를 섞어도 바이트까지 똑같이 다시 만들어짐.
14b. **변경됨 상태의 원래 문서는 제안을 만들 수 없음** — 열린 문서가 `dirty`인 채로 `Make a proposal` / `planProposalExport`는 실패하고(`reason: "dirty-origin"`), id를 발급하지 않으며, 파일을 쓰지 않음; 사용자는 먼저 `Export → Project revision`을 해야 함.
14c. **UTF-8 크기 경계** — 정확히 상한 크기의 파일은 성공; 상한 + 1바이트는 `too-large`; 측정은 라벨에 여러 바이트 문자가 있는 실제 UTF-8 길이.
15. **버전은 정확히 1이어야 함** — `project.version`이 `2`, `0`, `-1`, `1.5`, `"1"` ⇒ 그래프/워크스페이스 불러옴, `project`는 건너뛰고 경고.
16. **파일 크기 상한** — 제안(기준 스냅숏 + 제안 그래프)이 `REVISION_FILE_MAX_BYTES`를 넘을 만큼 큰 그래프 ⇒ `Make a proposal`은 분명한 메시지와 함께 거부; `Export → Project revision`과 `Graph JSON`은 여전히 작동.
17. **안전한 난수 생성기 실패** — `crypto.getRandomValues`가 예외를 던지게 바꿔 넣음 ⇒ `Export → Project revision`과 `Make a proposal`은 메시지와 함께 중단; 아무것도 쓰지 않음; `Math.random()` id는 **나타나지 않음**.
18. **가져오기 ≠ 적용** — 같은 프로젝트의 제안을 가져오면 캔버스는 그대로인 채 Review가 열림; 그래프는 **Apply**에서만 바뀜; **Cancel**과 Review 도중의 검증 실패는 모든 것을 전과 같이 둠.
19. **결정론적 diff** — 두 파일 모두에서 `nodes` / `edges`를 섞고 공백 형식을 바꿈 ⇒ 같은 `RevisionDiff`.
20. **`file://` 휴대용** — 승격(2), 제안 왕복(5), diff(4), 전체 적용(6)이 모두 `file://`의 휴대용 단일 파일 빌드에서 작동(SHA-256은 번들된 대체 구현으로, `loop-workspace/1` §W12.15처럼).
21. **모바일** — 모바일 레이아웃에서 연 같은 프로젝트의 제안은 Review 시트를 보여 줌; Apply는 §MV3b의 바꾸기 전 확인 경로를 거치며, 데스크톱과 같은 새 리비전을 만듦; 데스크톱 `state-ui` / `visual` 스냅숏은 바뀌지 않음.
