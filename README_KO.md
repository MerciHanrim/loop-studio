[English](README.md) · **한국어**

# Loop Studio

Loop Studio는 브라우저에서 동작하는 시각적 시스템 편집기이자 시뮬레이터입니다. 게임 경제, 생산 라인,
서비스 대기열, 예산처럼 자원이 흐르고 상태가 바뀌는 구조를 다이어그램으로 그린 뒤, 한 단계씩 또는
여러 번을 한꺼번에 실행해 결과를 확인할 수 있습니다.

**[웹에서 실행](https://cozy-loop-studio.pages.dev)**

![임시 세션에서 본 Loop Studio 작업대: 맨 끝에 ‘임시 세션’ 버튼이 있는 메뉴 바, 도구 줄, 왼쪽의 모든 노드 목록, 그리고 커피 로스터리 템플릿이 노드 기호와 그 아래 이름으로 그려져 이름 붙은 구역 프레임 셋으로 묶여 있고 돈은 $/day 단위이며, 실행 세 단계째: ‘재생’과 ‘관찰 보기’ 버튼이 있는 실행 줄, 그리고 아래에서 채워지는 타임라인](docs/assets/hero-coffee.png)

## 예제로 시작하기

1. 메뉴 바에서 **파일 ▸ 템플릿 ▸ 커피 로스터리 운영 흐름**을 엽니다.
2. 캔버스 아래 실행 줄에서 **재생**을 누릅니다.
3. 단계가 진행될 때마다 아래쪽 **타임라인**에 채워지는 결과를 확인합니다.

실행 화면에 집중하고 싶다면 실행 줄이나 **보기** 메뉴에서 **관찰 보기**를 켜세요. 다시 끌 때까지 양쪽
패널과 도구 줄을 숨기고 캔버스와 타임라인 중심으로 보여 줍니다.

## 대표 예제

Loop Studio의 메뉴에서는 여러 분야의 템플릿 여섯 개를 열 수 있습니다. 모델이 특정 장르가 아니라 흐름과
상태를 다루기 때문입니다. 해수 담수화 플랜트, 커피 로스팅 한 배치, 커피 로스터리의 하루 운영, 그리고
‘게임’ 아래에 *3존 가챠 배너 비교*, *초반 MMO 성장*, *픽업 가챠*가 있습니다. 3존 비교는 단일 배너 가챠
규칙 세 가지를 나란히 실행하고, 픽업 가챠는 하드 천장과 픽업 보장이 있는 배너 하나를 따로 열어 고쳐 볼
수 있는 예제입니다.

**공급, 수요, 시간표 — *해수 담수화 공정*.** 도시의 하루 수요가 취수에서 전처리, 역삼투, 후처리로
이어지는 물을 끌어갑니다. 공정은 번호가 붙은 프레임 다섯 개로 나뉘고, 가동 규칙 여섯 개가 각 공정을
움직이며, 약품 탱크 여섯 개는 14일마다 들어오는 배송으로 채워집니다. 90일 동안 실행해 확인합니다.
타임라인의 한 탭에서는 탱크를, 다른 탭에서는 공정별 가동량과 목표, 배송량과 실제로 옮긴 양을 비교합니다.

![실행 15일째의 해수 담수화 템플릿: 캔버스에 취수부터 방류와 고형물까지 번호가 붙은 공정 프레임 다섯 개, 왼쪽에 풀마다 양이 적힌 모든 노드 목록, ‘재생’과 ‘관찰 보기’ 버튼이 있는 실행 줄, 그리고 시간표와 가동 규칙 탭의 타임라인이 차아염소산 배송을 보여 줌: 배송이 쓸 수 있게 한 양(점선)이 실제로 옮긴 양(실선)보다 하루 300 kg 위에 있고, 선 끝에 "available"과 "moved"라는 말이 있음](docs/assets/desalination-process.png)

**여러 규칙과 결과 분포 — *3존 가챠 배너 비교*.** 천장과 픽업 규칙이 서로 다른 세 배너, 곧
**일반(무료)**, **프리미엄 상시**(하드 천장), **프리미엄 픽업**(하드 천장 + 픽업 보장)을 같은 실행
설정에서 구역마다 200회씩 나란히 뽑습니다. 한 번 실행하면 적중률과 픽업률을 바로 비교할 수 있고,
몬테카를로 분석을 실행하면 여러 번 실행했을 때 그 비율이 어떻게 퍼지는지 볼 수 있습니다.

![구역마다 200회 뽑기를 마친 3존 가챠 템플릿(영어 화면): 캔버스 위쪽에 카드 다섯 장으로 된 비교 줄(구역당 200회 뽑기, General / Free 0.5 %, Premium Standard 1 %, Premium Pickup 2 %의 적중률, Premium Pickup의 픽업률 1.5 %), 그 아래 General / Free 구역의 윗부분과 Premium Standard의 왼쪽 가장자리만 보임; 끝난 실행 줄에 ‘다시 재생’과 ‘관찰 보기’ 버튼; 각 구역의 SSR 수와 픽업 성공을 계단 선으로 보여 주는 타임라인; 오른쪽 패널에 선택한 픽업률 레지스터의 계산 표시, Pickup wins 3 / Pulls per zone 200 = 1.5 %](docs/assets/gacha-overview.png)

프리미엄 픽업 구역의 하드 천장 카운터와 픽업 보장이 어떻게 동작하는지는 그 구역만 프레임으로 보여 주는
[`docs/gacha-banner-zones.md` §GZ5](docs/gacha-banner-zones.md#gz5-engine-mapping--the-pickup-guarantee-zone-3-only)에 있습니다(영어).

## 주요 기능

- **다이어그램 편집기** — 풀, 소스, 드레인, 게이트, 컨버터를 격자 위에 놓습니다. 선택한 영역을 함께
  옮기거나, 이름 붙인 프레임에 노드를 넣어 함께 움직일 수 있습니다
- **다시 재현되는 실행** — 같은 시드로 실행하면 언제나 같은 결과가 나옵니다. 한 단계씩 볼 수도 있고,
  몬테카를로 분석으로 여러 번 실행한 결과를 백분위 띠로 볼 수도 있습니다
- **종류, 단위, 시간표, 가동 규칙** — 자원 종류와 단위를 정하고, 한 단계의 길이를 정하고, 종류별
  균형을 지키고, 시간표로 연결을 움직이고, 규칙에 따라 공정을 가동합니다
- **작은 모델 언어** — 안전한 산술식을 쓰는 `parameter`와 `register` 노드. 입력하는 동안 `@`로 이름을
  추천하고, 각 식이 어떤 이름과 값으로 계산됐는지 풀어서 보여 줍니다
- **상태 연결** — `trigger`(지연 포함), `activator`, `label` 수정자. 작동할 때 캔버스에서 맥박,
  색조, 깜박임으로 알려 줍니다
- **따라가기 쉬운 재생** — 자원이 출발해 그려진 경로를 지나 도착한 뒤에 값이 바뀌며, 의존 순서를
  따릅니다
- **내 데이터, 내 파일** — 스프레드시트의 숫자(CSV/TSV)를 파라미터로 가져오고 세 갈래 비교로 새로
  고칩니다([`docs/import-guide.md`](docs/import-guide.md), 영어). 프로젝트 리비전과 제안을 파일로
  주고받으며, 계정도 서버도 필요 없습니다
- **어디서나 실행** — 설치해서 오프라인으로 쓰는 앱, 파일 하나짜리 휴대용 빌드, 공유 링크(비밀번호
  보호 가능), [18개 언어](#언어)의 UI

## 언어

UI는 18개 언어로 제공되며, 아래 표는 앱 안의 언어 선택기 순서를 따릅니다. **보기 → 언어**에서
고릅니다. 처음 방문하면 브라우저 언어가 이 가운데 하나일 때 그 언어로, 아니면 영어로 열리며, 고른
언어는 그 기기에서 기억됩니다.

| 코드 | 언어 | 그 언어로 쓴 이름 |
|---|---|---|
| `ar` | 아랍어 | العربية |
| `zh-Hans` | 중국어(간체) | 简体中文 |
| `zh-Hant` | 중국어(번체) | 繁體中文 |
| `nl` | 네덜란드어 | Nederlands |
| `en` | 영어 | English |
| `fr` | 프랑스어 | Français |
| `de` | 독일어 | Deutsch |
| `it` | 이탈리아어 | Italiano |
| `ja` | 일본어 | 日本語 |
| `ko` | 한국어 | 한국어 |
| `pt-BR` | 포르투갈어(브라질) | Português (Brasil) |
| `pt-PT` | 포르투갈어(포르투갈) | Português (Portugal) |
| `ru` | 러시아어 | Русский |
| `es-419` | 스페인어(라틴아메리카) | Español (Latinoamérica) |
| `es-ES` | 스페인어(스페인) | Español (España) |
| `th` | 태국어 | ไทย |
| `tr` | 튀르키예어 | Türkçe |
| `vi` | 베트남어 | Tiếng Việt |

2026-10 개편에서 더하거나 바꾼 문구는 영어와 한국어를 뺀 모든 언어에서 번역 초안이며, 아직 원어민이
읽지 않았습니다. [`docs/localization.md`](docs/localization.md) §L2.0a(영어)에 언어별 검토 상태와 언어를
고르는 방식이 있습니다.

## 작업이 저장되는 곳

Loop Studio는 클라이언트에서만 동작하는 독립 앱입니다. 아무것도 업로드하지 않고 앱 전체가 브라우저
안에서 동작하며, 다이어그램은 사용자가 소유하는 평범한 JSON 파일입니다. 작업은 사용자가 자신의
브라우저라고 말할 때만 브라우저 프로필에 보관됩니다. 공용 컴퓨터에서 쓰는 임시 세션은 저장된 작업,
작성자 정보, 설정을 읽지도 저장하지도 않습니다([`docs/storage-sessions.md`](docs/storage-sessions.md), 영어).

## 최신 릴리스 — v0.36.0

저장한 작업을 지키는 오류 처리, 모델 전체 선택, 조작이 남는 태블릿.

- **오류**: 렌더 오류가 나면 빈 페이지 대신 오류 화면을 보여 주고, 문서를 읽는 패널이나 대화상자의
  오류는 그 부분만 바꿉니다. 저장한 다이어그램을 덮어쓰지 않도록 새로 고칠 때까지 저장을 멈추며,
  ‘사본 저장’은 그 뒤의 변경까지 담습니다
- **선택과 키**: 캔버스의 Ctrl+A와 **편집 ▸ 모두 선택**이 모델 전체를 선택합니다. 끄는 동안에는 실행
  취소, 다시 실행, 삭제가 기다리고, 삭제는 캔버스에 키보드 초점이 있을 때만 동작합니다
- **태블릿**: 언어 목록이 열린 채로 남아 언어를 고를 수 있고, 실행 줄에 **관찰 보기** 버튼이 더 자주
  남으며, 캔버스를 터치로 끌면 열린 메뉴가 닫힙니다
- **실행**: 움직인 공정이 멈춘 것으로 표시되지 않고, 비율 0으로 멈추면 그 이유를 알려 줍니다. 확률
  게이트의 확률이 실제 실행과 맞고, 엔진이 거부한 단계는 재생을 일시정지하고 몬테카를로 실행을 이유와
  함께 실패시킵니다
- **파일 열기**: 텍스트가 아닌 노드 이름이나 연결이 아닌 연결 목록 항목은 이유와 함께 거부합니다. 아주 큰
  시간표 파일이 더 이상 페이지를 비우지 않습니다
- **프로젝트 리비전**: 리비전이 실행 설정을 지키고, ‘변경 고르기’는 적용할 수 있는 줄만 보여 주며,
  언어를 바꿔도 열린 리비전이 변경됨으로 표시되지 않습니다

v0.35.0부터 첫 릴리스까지의 기록은 [`CHANGELOG_KO.md`](CHANGELOG_KO.md)에 있습니다.

## 로컬에서 개발하기

```bash
npm install
npm run dev             # http://localhost:5173
npm run build            # -> dist/            static SPA, deploy anywhere
npm run build:portable   # -> dist-portable/   single self-contained index.html (file://)
npm run lint             # oxlint: fails on a correctness error or above 3 warnings
npm test                 # vitest (engine + store unit tests)
npm run e2e              # Playwright browser end-to-end
```

**Node 22.18 이상**이 필요합니다(`.nvmrc`는 `22`로 고정합니다. 검사 스크립트가 `.ts` 파일을
가져오는데, Node는 22.18.0부터 이를 플래그 없이 실행합니다). React + TypeScript + Vite를 쓰고, 캔버스는
[React Flow](https://reactflow.dev), 상태는 Zustand로 관리합니다. 시뮬레이션 엔진은 의존성이 없고 단위
테스트를 갖춘 TypeScript 모듈로, UI와 분리되어 있습니다. Cloudflare Pages에 배포하며, CI는 GitHub
Actions에서 돕니다.

## 기술 참고 자료

동작은 버전이 붙은 명세 문서에 고정됩니다. 동작을 바꿀 때는 고정된 명세를 고치지 않고 새 명세 id를
만듭니다. 아래 링크는 검토한 한국어 번역(`*_KO.md`)으로 연결하며, 각 번역의 기준은 영어 원문입니다.

- **엔진과 시뮬레이션** — [`SEMANTICS_KO.md`](docs/specs/SEMANTICS_KO.md), [`SEMANTICS-B1_KO.md`](docs/specs/SEMANTICS-B1_KO.md)(시드 RNG), [`SEMANTICS-B2_KO.md`](docs/specs/SEMANTICS-B2_KO.md)(몬테카를로), [`SEMANTICS-E_KO.md`](docs/specs/SEMANTICS-E_KO.md)(한 단계의 이동은 정확하게 기록됨; 무엇을 옮기고 무엇을 보여 주는지)
- **상태 연결** — [`SEMANTICS-S4_KO.md`](docs/specs/SEMANTICS-S4_KO.md)(`trigger` / `activator` / `label`; S1→S4로 이어지는 시리즈의 마지막이며, 각 문서는 따로 고정됨)
- **모델 언어와 표현식** — [`SEMANTICS-X_KO.md`](docs/specs/SEMANTICS-X_KO.md), [`SEMANTICS-M7_KO.md`](docs/specs/SEMANTICS-M7_KO.md)(연결이 옮길 수 있는 것의 표 — M1→M7 시리즈의 마지막; [`SEMANTICS-M6_KO.md`](docs/specs/SEMANTICS-M6_KO.md)는 가동 규칙, [`SEMANTICS-M5_KO.md`](docs/specs/SEMANTICS-M5_KO.md)는 시간표, [`SEMANTICS-M4_KO.md`](docs/specs/SEMANTICS-M4_KO.md)는 단위와 단계 길이, [`SEMANTICS-M3_KO.md`](docs/specs/SEMANTICS-M3_KO.md)는 자원 종류와 종류별 보존)
- **파일 형식과 리비전** — [`SEMANTICS-W2_KO.md`](docs/specs/SEMANTICS-W2_KO.md)(워크스페이스 — W1→W2 시리즈의 마지막), [`SEMANTICS-U_KO.md`](docs/specs/SEMANTICS-U_KO.md)(공유 링크, [정오표](docs/specs/SEMANTICS-U-ERRATA_KO.md) 포함), [`SEMANTICS-P_KO.md`](docs/specs/SEMANTICS-P_KO.md)(비밀번호로 보호된 공유 링크), [`SEMANTICS-R8_KO.md`](docs/specs/SEMANTICS-R8_KO.md)(리비전 투영/비교/적용 — R1→R8 시리즈의 마지막)

**프로젝트 리비전과 제안** — 만들기 → 제안 → 검토 → 적용 흐름을 파일로 따라가는 예제는
[`examples/revision/README.md`](examples/revision/README.md)에 있습니다(영어).

**모델이 자랄 수 있는 방향**(정해진 일정은 없음 — 연속 시간 모델, 공간/격자 모델, 특수한 물리를 위한
외부 엔진 연동)은 [`docs/product-direction.md`](docs/product-direction.md)에 있습니다(영어).

기능별 설계 문서(현지화, 모바일, 모듈 시스템, 큰 그래프의 가독성, 시뮬레이션 재생, 연결 경로, 데이터
가져오기, …)는 [`docs/`](docs/) 아래에 있습니다(영어).

## 만든 사람들

만든 사람: 한림 · [Cozy Shelter](https://cozyshelter.tistory.com/).

Loop Studio는 한림이 이끌며, 한림이 제품 방향과 개념을 정하고 애플리케이션을 테스트합니다. Lumi(OpenAI
Codex)는 설계와 검토를 맡고, Daisy(Claude)는 문서와 코드를 씁니다. Lumi와 Daisy는 필요할 때 테스트도
돕습니다.

Loop Studio는 독립 프로젝트이며 Machinations.io와 제휴하거나 그 보증을 받지 않습니다. 모델링 방식은 게임
경제 다이어그램에 관해 공개적으로 문서화된 학술 연구를 참고했습니다.

## 저작권

Copyright © 2026 Hanrim. All rights reserved.

Loop Studio에는 제3자 오픈소스 구성 요소가 들어 있습니다. 그 라이선스는 앱 안(**Loop Studio 정보** →
**제3자 오픈소스 라이선스**)과 모든 빌드([`licenses/README.md`](licenses/README.md))에 있으며, 그 구성
요소에만 적용됩니다.

## 번역 안내

이 문서는 [`README.md`](README.md)의 한국어 번역입니다. 영어 원문이 기준이며, 두 문서가 다르면 원문이
맞습니다.

- 원문: `README.md`. 이 번역과 같은 커밋에서 다시 구성한 원문을 옮겼습니다(다시 구성하기 전 원문의
  기준 커밋: `ddaec31eab3356aeb17990e4400b76f80bad93e3`)
- 번역 날짜: 2026-12-16
- 화면 이름은 한국어 화면의 표기를 따랐습니다. 명세 링크는 한국어판으로 연결했습니다
