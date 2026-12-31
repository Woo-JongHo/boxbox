# BoxBox

[English](README.md) | [한국어](README.ko.md) | [简体中文](README.zh-CN.md)

**파일을 읽는 함수는 어디서 가져올까요?**

BoxBox는 Codex와 Claude Code에서 코드의 간격을 맞춰 줍니다. [BoxBox 업데이트 코드](https://github.com/Woo-JongHo/boxbox/blob/v0.3.1/product/engine/operations/update.ts#L1-L5)의 다음 네 줄에서 `readFileSync`를 찾아보세요.

**정렬 전 · 가져오는 이름이 많을수록 `from`이 오른쪽으로 밀립니다.**

```typescript
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
```

**정렬 후 · 모듈 이름이 한 열에 모입니다.**

```typescript
import      { spawnSync                } from "node:child_process" ;
import      { existsSync, readFileSync } from "node:fs"            ;
import      { homedir                  } from "node:os"            ;
import      { pathToFileURL            } from "node:url"           ;
```

두 번째 줄의 `readFileSync`는 `node:fs`에서 가져옵니다. BoxBox 0.3.1로 네 줄만 따로 정렬했습니다. 바뀐 건 공백뿐입니다.

**내 코드로 해 보기** — Codex나 Claude Code에서 검토할 파일을 지정하고 이렇게 요청하세요.

> 내 파일의 import 문을 BoxBox로 정렬하면 어떻게 보일지 먼저 보여줘. 파일은 아직 바꾸지 마.

[설치 및 업데이트](#install-the-plugin) · [첫 검사](docs/user/modes.md#first-check-and-alignment) · [대화 안내 설정](docs/user/modes.md#conversation-preferences) · [릴리즈 노트](CHANGELOG.md) · [문서 목차](docs/README.md)

<a id="install-the-plugin"></a>

## 플러그인 설치

Node.js 22.22.3 이상과 npm, Codex 또는 Claude Code CLI가 있다면 터미널에서 다음 명령을 실행하세요.

```sh
npx boxbox-plugin
```

설치 프로그램이 감지한 호스트마다 플러그인과 로컬 엔진을 설치합니다. 한 곳에만 설치하려면 명령 끝에 `--codex` 또는 `--claude`를 붙이세요. Windows PowerShell에서는 `npx.cmd`를 사용하세요.

앱을 다시 시작하세요. Codex에서는 `/hooks`, Claude Code에서는 설정의 훅 목록에서 BoxBox 명령을 확인하고 신뢰하는 명령만 허용하세요.

## 직접 해 보기 · 공백만 바꿔도 차이가 보일까요?

아래 세 요청 중 하나만 제한 시간이 10배 깁니다. `After`는 BoxBox가 실제로 정렬한 결과입니다.

```typescript
// Before
const loginTimeoutMs = 3000;
const imageUploadTimeoutMs = 30000;
const searchTimeoutMs = 3000;

// After
const loginTimeoutMs       = 3000  ;
const imageUploadTimeoutMs = 30000 ;
const searchTimeoutMs      = 3000  ;
```

빈 폴더에 `sample.ts`를 만들고 위 `Before`의 선언 세 줄만 저장하세요. Codex나 Claude Code에서 **그 폴더를 열고 새 대화에** 아래 문장을 붙여 넣으세요.

> BoxBox로 `sample.ts`를 검사해서 세 요청의 제한 시간을 비교하기 좋게 정렬한 모습을 보여줘. 파일은 아직 바꾸지 마.

`After`처럼 숫자가 한 열에 모이면, 그대로 적용할지 결정하세요.

> 방금 보여준 정렬을 적용하고 다시 검사해 줘. 숫자가 그대로인지도 확인해 줘.

이 예제에서는 다시 정렬할 부분이 0개면 성공입니다. 내 프로젝트에서 먼저 써 보고 싶다면 파일 이름만 바꿔 첫 문장으로 미리 보세요. [첫 검사 따라 하기](docs/user/modes.md#first-check-and-alignment)

## 평소에는 어떻게 쓰나요?

| 하고 싶은 일 | 에이전트에게 건넬 말 |
| --- | --- |
| 코드 리뷰 | “이 파일에서 설정값을 비교하기 어려운 부분을 찾아줘. 수정은 하지 마.” |
| 새 기능 추가 | “결제 요청에도 5초 제한을 추가해 줘. 기존 설정과 나란히 읽히게 해 줘.” |
| 정렬 이유 알아보기 | “어떤 줄을 함께 정렬했고, 따로 둔 줄은 왜 뺐는지 설명해 줘.” |

평소처럼 코드 수정을 요청해도 됩니다. 기본 Auto 모드는 직접 편집한 줄이 속한 묶음 중 승인된 규칙에 맞는 것만 정렬하고 다시 검사합니다. 프로젝트 포매터가 감지되면 검사만 합니다. 자동 수정을 원치 않으면 “이 프로젝트에서 BoxBox를 Check 모드로 바꿔 줘”라고 요청하세요.

**0.3.1에서 검사할 수 있는 언어**는 TypeScript, Python, JSON, YAML, CSS입니다. 기본 정렬 규칙 10개는 TypeScript와 Python에 적용됩니다. JSON, YAML, CSS를 정렬하려면 프로젝트 승인이 필요합니다. Java는 개발판에서만 지원합니다.

<details>
<summary>업데이트하거나 설치 문제 해결하기</summary>

[공식 npm 패키지](https://www.npmjs.com/package/boxbox-plugin)는 `boxbox-plugin`입니다. `npx boxbox-plugin@latest`로 업데이트한 뒤 앱을 다시 시작하고 변경된 훅을 검토하세요. Python을 검사하려면 `python3`가 필요합니다.

- 설치 후 반응이 없나요? [훅 실행 확인](docs/user/modes.md#check-hook-activity)
- 마켓플레이스에서 플러그인만 설치했나요? [엔진까지 설치하는 방법](product/installer/README.md#if-you-added-the-marketplace-first)
- 저장할 때 정렬이 풀리나요? [포매터와 함께 쓰기](docs/user/modes.md#formatter-projects-and-multiple-files)
- [Windows 설치와 호스트별 설정](product/installer/README.md)

상세 안내는 주로 영어로 제공됩니다.

</details>

## 단순화. 정렬. 검증.

### 1. 구조 단순화

스킬은 에이전트가 반복되는 행과 그 코드를 사용하는 부분을 함께 살펴보도록 안내합니다. 에이전트는 표를 넓히는 불필요한 래퍼, 중복 표현식, 구현 세부 사항을 줄이는 방법을 제안합니다. 구조 변경은 에이전트와 사람이 판단합니다.

### 2. 비교 가능한 행 정렬

결정적 엔진은 지원되는 연속 구문을 그룹으로 묶고 구문 경계를 정렬합니다. 빈 줄, 들여쓰기, 호환되지 않는 행 구조가 그룹의 경계가 됩니다. 각 그룹에는 필요한 최소 열 너비를 적용합니다.

지원 패턴에는 선언, 대입, 가져오기, 객체의 행, 일부 호출이 포함됩니다. 지원 범위는 언어와 패턴에 따라 다르며, 엔진이 가능한 모든 구문을 분류하지는 않습니다.

### 3. 쓰기 전 변경 검증

정렬 단계는 공백 문자만 변경합니다. 파일을 교체하기 전에 내용 보존 여부를 확인하고 변경 전후 파서 진단을 비교합니다. 구조를 확실하게 분해할 수 없거나, 파서를 사용할 수 없거나, 파일 상태가 안전하지 않으면 쓰기를 거부할 수 있습니다.

공개 `format` 명령에는 완전한 사람의 승인 증거가 필요합니다. 프로젝트 포매터가 설정되어 있으면 먼저 실행한 뒤, 구문 분석을 검증하고 규칙 승인을 확인한 다음 정렬합니다. 포매터가 설정되어 있지 않으면 승인된 패턴을 직접 정렬합니다. 전체 과정을 두 번 실행해 결과가 더 이상 바뀌지 않는 고정점인지 검증한 뒤, 대상 파일을 한 번 교체합니다. 외부 포매터의 변경은 정렬 단계의 공백만 변경한다는 보장과 별개입니다.

## 작성·구조 개선·정렬·검사

BoxBox는 에이전트 작업과 엔진의 변경 범위를 구분합니다.

- **Write — 작성:** 에이전트가 승인된 작성 안내를 참고하여 요청한 기능을 구현합니다.
- **Refactor — 구조 개선:** 에이전트가 기존 구조를 개선하고 동작과 필요한 성능을 별도로 검증합니다.
- **Align — 정렬:** 엔진이 승인된 가로 배치 공백을 조정합니다. 줄바꿈·들여쓰기를 바꾸거나 외부 포매터를 실행하지 않습니다.
- **Check — 검사:** 기존 코드를 수정하지 않고 조사합니다. 탐지된 그룹이 없다고 파일 전체의 스타일이 검증된 것은 아닙니다.

`guide --file <file> --authoring --json`은 기존 파일, 빈 파일, 아직 만들지 않은 파일에 적용할 승인된 안내를 제공합니다.
예제는 작성 안내이며 해당 파일의 쓰기 승인 증거가 아닙니다. `align --file <file> --dry-run --json`으로 정렬을 미리 보고,
`align --file <file> --json`으로 적용합니다. Write와 Refactor는 CLI 생성 명령이 아니라 호스트 에이전트의 작업입니다.
미리보기는 대상을 변경하지 않으며, 기존 `format` 파이프라인은 별도 작업으로 유지합니다.
Check와 Format은 반복 `--file` 또는 범위가 제한된 재귀 `--directory` 선택도 받습니다. 포매터가 설정되어 있으면
Check는 작업 사본에서 포매터 다음 BoxBox를 실행한 최종 바이트를 검증하고, 원본 소스의 조사 결과와 `canonical`
검증을 구분합니다. 여러 파일의 포맷은 파일마다 원자적으로 적용하며, 다른 파일이 실패해도 앞서 완료한 쓰기를
보고합니다. Align은 독립적으로 적용할 수 있는 승인 그룹을 정렬하고 건너뛴 범위를 보고합니다. 세션 훅은 기본적으로
`auto` 모드로 시작합니다. 0.3.1에서는 이번 직접 편집으로 바뀐 승인 그룹만 정렬하고 파일을 다시 검사합니다.
Quiet는 기록만 남깁니다. 검사만 하려면 `boxbox mode check`, 끄려면 `boxbox mode off`, 파일 전체의 승인 그룹을 정렬하려면 `boxbox mode align`을 사용합니다.
[작업 모드 선택과 검증의 한계](docs/user/modes.md)를 참고하세요.

개발 버전 CLI는 TypeScript, Python, Java, 엄격한 JSON, YAML 1.2, CSS를 검사하며 구문 상태를 valid, invalid, parser error로
보고합니다. JSON/YAML 정렬 범위는 같은 단계에서
서로 인접한 단일 행 스칼라 매핑 항목 3개 이상으로 제한됩니다. 지원하지 않는 행은 별도로 보고하고 그대로
둡니다. YAML 블록 스칼라, 앵커, 별칭, 태그, 복합 키, flow collection, sequence, directive, document marker는
이 정렬 범위에 포함되지 않습니다. 구조화 문서용 Align 엔진 경로는 구현됐지만, 권장 프리셋의 쓰기 승인은
아래 TypeScript와 Python 규칙뿐입니다. JSON/YAML 쓰기에는 완전한 로컬 승인 증거나 향후 프리셋 승인이
별도로 필요합니다.

개발 버전의 Java Check는 `java-parser`로 같은 범위에서 같은 역할의 행이 세 줄 이상 이어지는 구간을 찾습니다.
메서드 매개변수, 레코드 구성 요소, 인수가 있는 열거형 상수, switch 규칙 등이 대상입니다.
Java Align은 [선택한 토큰](docs/user/modes.md#java-declarations) 앞의 공백만 조정합니다.
문맥별로 프로젝트 승인이 필요하며 기본 프리셋에는 Java 규칙이 없습니다.

CSS Check는 같은 블록과 들여쓰기에서 서로 인접한 단일 행 선언 3개 이상을 탐지합니다.
주석, 빈 줄, 혼합 들여쓰기, 여러 줄 선언과 중첩 노드는 후보 그룹을 나눕니다. 사용자 정의 속성은 보고하고
변경하지 않습니다. CSS-in-JS와 전처리기 파일은 `.css` 탐지 범위 밖입니다.
CSS Align은 선언 콜론 앞의 공백만 바꾸며 완전한 프로젝트 승인 증거가 있어야 합니다. 기본 CSS 쓰기 승인은 없습니다.

## 작업 설명을 얼마나 들을 수 있나요?

Codex나 Claude Code를 시작하기 전에 `BOXBOX_COMMUNICATION`을 설정하세요. 기본값 `normal`에서는 에이전트가 사용자의 언어로 다음 단계와 확인한 결과를 설명합니다. 꼭 필요한 안내만 받으려면 `silent`, 시작과 결과만 짧게 들으려면 `brief`, 실제 예시까지 보려면 `detailed`, 규칙을 적용하는 이유까지 알고 싶다면 `learning`을 선택하세요. 이 설정은 파일 수정 권한에 영향을 주지 않습니다.

## BoxBox는 무거운가요?

0.3.1 [npm 설치 파일](https://www.npmjs.com/package/boxbox-plugin/v/0.3.1)은 670,783바이트입니다.
npm 기준으로 압축을 풀면 파일 48개, 939,972바이트입니다. 각 호스트는 TypeScript가 포함된 로컬 런타임도 설치합니다.
macOS arm64 한 대에서 버전별 설치 폴더의 일반 파일 크기를 합산한 결과는 **호스트당 30.31 MiB**였습니다.
심볼릭 링크와 호스트·npm 캐시는 제외했습니다. 운영체제와 아키텍처에 따라 크기가 달라질 수 있습니다.

## AI 토큰은 얼마나 사용하나요?

엔진 검사와 훅은 모델을 호출하지 않습니다. 다만 훅이 전달한 내용을 호스트 모델이 읽을 때 토큰이 사용될 수 있습니다.
Write와 Refactor는 호스트 모델을 사용하고, Claude의 선택형 검사기는 별도 읽기 전용 에이전트를 실행합니다.
비용은 작업 범위, 읽은 참고 문서, 프롬프트 캐시에 따라 달라집니다. [검사기 실험](docs/development/reviews/2026-10-22-inspector-model-pilot/RESULTS.md)에서는
일반적인 비용 절감 효과를 확인하지 못했습니다. 실제 사용량은 [세션 사용량 보고서](docs/user/modes.md#inspect-session-usage)에서 확인하세요.

SessionStart는 최대 24시간에 한 번 GitHub release tag를 확인하며 소스 내용은 전송하지 않습니다.
이 확인은 `BOXBOX_UPDATE_CHECK=0`으로 끌 수 있습니다. Monitor 보고서는 로컬에 남고 transcript,
명령, 소스 내용을 포함하지 않습니다.

## 어디에서 동작하나요?

npm 설치 프로그램의 공식 지원 대상은 **Codex와 Claude Code**입니다. 개발용 설치 프로그램은
agent-agnostic 스킬을 ZCode와 Pi / Oh My Pi에도 노출할 수 있으며, 다른 harness도 Node CLI를 직접
호출할 수 있습니다. 다만 이런 경로는 아직 공식 두 호스트와 같은 lifecycle hook, trust, 네이티브
수용 검증 매트릭스를 갖추지 않았습니다. Codex나 Claude를 감싸는 wrapper는 해당 호스트의 플러그인
환경과 이벤트를 보존할 때 동작합니다. Gajae Code, Pi, 그 밖의 orchestrator가 직접 통합하려면 discovery,
plugin data, 편집 이벤트 매핑, Stop 동작을 잇는 얇은 adapter가 필요합니다.
[이식성 계약](docs/development/agent-portability.md)을 참고하세요.

## BoxBox 개발

제품 소스는 `product/`에, 개발 도구·연구·증거는 `development/`에 있습니다.
`plugin/`은 제품 템플릿에서 생성되며, `dist/`에는 생성된 패키지가 저장됩니다.
`docs/`에는 공개 사용자·기여자 문서를 둡니다. 테스트·빌드 도구·이 문서들은 설치 패키지에서 제외되더라도
소스 저장소에 필요하며, 개인 작업 기록은 별도로 관리합니다.
[개발 안내](development/README.md)와 [디렉터리 구조 계약](docs/development/layout.md)을 참고하세요.

```sh
bun install
bun run check
./development/install.sh codex
bun product/packages/cli/entry.ts check --file path/to/file.ts --json
```

개발용 스킬은 Claude Code, Codex, ZCode, pi를 지원합니다. 기본 링크 설치는 현재 제품 소스를 따라가며,
`--copy`는 관리 대상 복사본을 만듭니다. 개발용 저작 훅은 호스트에 별도로 등록해야 합니다.

## 언어 지원 범위

| 구분 | 지원 범위 |
| --- | --- |
| 구현된 체크아웃 CLI Check/Align 엔진 | TypeScript, Python, Java (`.java`), 엄격한 JSON, YAML 1.2 (`.yaml`/`.yml`), CSS (`.css`) |
| 기본 프리셋 쓰기 승인 | TypeScript 규칙 9개와 Python 대입 규칙 1개 |
| 개발용 정렬 엔진 | 위와 같은 6개 언어(그 밖의 라인 엔진 언어는 2026-10-22에 제거) |
| TypeScript 탐지 | TypeScript 7 AST 도구와 표 종류 레지스트리 |
| JSON/YAML 탐지 | 같은 단계에서 인접한 단일 행 스칼라 매핑 항목 3개 이상 |
| Python 탐지 | 문서별 CPython AST·토큰 분석을 공통 줄 엔진과 제한된 행 프로필에 전달 |
| Java 탐지 | `java-parser`로 지원 대상 선언, 애너테이션 인수, 대입문, 호출, switch 규칙을 검사하며 그룹마다 `name`, `equals`, `open-paren`, `arrow` 중 한 축을 사용 |
| CSS 탐지 | PostCSS 8.5.34, `colon` 축을 가진 인접 단일 행 선언 3개 이상 |

기본 프리셋의 쓰기 승인은 TypeScript와 Python에만 있습니다. Java, JSON, YAML, CSS 쓰기에는 완전한 해당 승인 증거가 필요합니다. 쓰기 검증에는 해당 언어의 파서 도구가 필요합니다. 언어별 한계는 [구현 현황](docs/development/implementation.md)을 참고하세요.

## 프로젝트 설정과 규칙

프로젝트 설정은 `.boxbox/`에 저장됩니다. 설정은 Base → Preset → User → Project 순서로 적용되며, 안전 불변 조건은 항상 지켜야 합니다.

권장 프리셋에는 승인된 규칙 10개, 합성 예제 20개, 결정 기록 10개가 있습니다. `.ts` 파일에서는 최상위 선언(같은 함수 호출, 그 밖의 호출, 빈 호출, 단순 값), 블록 안의 일반 선언과 일부 호출 선언, 세미콜론으로 끝나는 한 줄 named import가 같은 구조로 2행 이상 모이면 정렬합니다. 함수 선언에서 한 줄에 하나씩 쓴 매개변수는 기본값 유무에 따라 두 규칙으로 나눠 3행 이상일 때 정렬합니다. Python 단순 대입도 3행 이상이어야 합니다. 연구 후보는 별도로 보관하며 자동으로 승인하지 않습니다. 현재 규칙은 [가독성 계약](product/rules/references/readability-contract.md), 에이전트 작업 흐름은 [플러그인 스킬](product/plugin/skills/boxbox/SKILL.md)을 참고하세요.

## 개발 현황

[0.3.1 릴리즈 검사](https://github.com/Woo-JongHo/boxbox/actions/runs/52705939132)에서 같은 설치 파일로 Linux x64, Windows x64, macOS arm64의 엔진과 실행기를 검증했습니다. 업데이트 후에는 사용 중인 호스트에서 훅 승인 상태와 실행 기록을 확인하세요.

검증된 동작과 남은 작업은 [배포 준비 상태](docs/development/status.md), [배포 계약](docs/development/release-contract.md), [계획](docs/development/plan.md)을 참고하세요. 이름 변경과 구조 이전의 과거 기록은 [이름 변경 기록](docs/development/reviews/2026-10-16-boxbox-rename.md)에 있습니다.

## 기여하기

구조, 검사 단계, 저장 계약, 반복해서 적용할 수 있는 변경 절차는 [유지보수 문서](docs/development/README.md)에서 시작하세요.

```bash
bun install
bun run check
```

`check`는 제품 식별 정보와 의존 관계 검사, 테스트, TypeScript 타입 검사, 개발용 설치 스크립트의 셸 문법 검사를 실행합니다. 기여와 저작 규칙은 [AGENTS.md](AGENTS.md)를 따릅니다. BoxBox는 [MIT 라이선스](LICENSE)로 배포되며, 설치 패키지와 엔진 패키지도 `MIT`를 선언하고 라이선스 파일을 포함합니다. 합성 프리셋 예제 20개에는 별도로 CC0-1.0이 표시되어 있습니다.

제품 이름은 [`product.json`](product.json)에서 관리합니다. [이름 변경 절차와 코드 길이 기준](docs/development/product-identity.md)을 참고하세요.
