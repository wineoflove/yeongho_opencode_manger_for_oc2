# Claude Artifacts MCP

Claude에서 내려받은 디자인을 OC2 작업에 가져오는 로컬 stdio MCP다. 가져오기 자체는 로그인 없이 동작한다. 선택 기능인 `artifact_generate`는 독립형 Design 서버나 게이트웨이가 아니라 Claude Code의 기존 claude.ai 로그인을 사용한다.

## 사용 흐름

1. Claude의 Artifacts에서 디자인을 연다. `Export`에서 **ZIP**(프로젝트 파일과 에셋을 함께 받을 때) 또는 **HTML**을 내려받는다. 잠긴 프로젝트는 접근 권한이 있는 계정에서 내보낸다.
2. `artifact_import`에 파일의 절대경로를 준다. 예: `{"source":"/Users/me/Downloads/settings.zip"}`. 반환된 `directory`, `entryHtml`, `files`로 구현에 필요한 파일을 확인한다. 같은 파일 내용은 캐시를 재사용한다.
3. `bundle_tokens`에 반환된 `bundleId`를 주면 CSS와 HTML `<style>`의 CSS 사용자 정의 속성을 분류한다. 토큰 추출은 CSS 변수의 요약이지, 브라우저의 계산된 스타일이나 React 테마 전체를 재현하는 기능은 아니다.
4. 생성, 수정, 목록 확인, 디자인 시스템 동기화가 필요하면 `artifact_workflow`를 사용한다. Claude Code 세션에서 사람이 진행할 경로만 안내한다.

| 도구 | 역할 |
| --- | --- |
| `status` | 로컬 경로와 지원 형식 확인. 계정/서비스 상태는 확인하지 않는다. |
| `artifact_import` | 로컬 ZIP/HTML 가져오기. 일반 공유 URL과 이전 일회용 핸드오프 링크는 다운로드하지 않는다. |
| `bundle_tokens` | 가져온 파일에서 토큰 읽기. HTML·스크립트는 실행하지 않는다. |
| `artifact_generate` | 활성화된 경우 명시적으로 요청받은 브리프를 Claude에 보내 백그라운드 작업을 시작하고 `jobId`를 반환한다. |
| `artifact_job_status` | `jobId`로 진행 상태를 한 번 조회한다. `published`이면 링크와 로컬 파일 목록을 돌려준다. 조회를 마쳐도 작업은 중지하지 않는다. |
| `artifact_workflow` | `create` (`brief`), `revise` (`brief`, `artifactUrl`), `browse`, `sync_design_system`. 각각 `/design`, `/artifacts`, `/artifacts`, `/design-sync` 경로를 안내한다. 수정에는 `/artifacts`에서 복사한 Claude Code 링크를 사용한다. 반환값 `user_action_required`는 아직 생성·수정·업로드하지 않았다는 뜻이다. |

## 실행과 등록 예시

Node.js 22 이상과 macOS `/usr/bin/tar`(bsdtar)가 필요하다. OC2 설치 기준은 `server-pooled.mjs`를 실행한다. 새 포트 없이 프로젝트 간 하나의 stdio 프로세스를 공유하며, `../npm-mcp/context7`에 설치된 MCP Server SDK 2.4.0을 사용한다. 별도 npm 설치는 하지 않는다. 설치 디렉터리에서 `npm test`로 기존 동작과 공용 전송을 검증한다. `npm start`는 이전 stdio 연결을 복구할 때 사용하는 `server.mjs`를 실행한다.

아래는 OC2 전역 `opencode.jsonc`에서 사용하는 V2 등록 형태다. 서버 자체는 운영 설정이나 기존 캐시를 자동으로 바꾸지 않는다.

```jsonc
{
  "mcp": {
    "servers": {
      "claude-artifacts": {
        "type": "local",
        "protocol": "2026-07-28",
        "pool": true,
        "cwd": "/absolute/path/to/tooling/claude-artifacts-mcp",
        "command": [
          "/usr/bin/env",
          "HOME=/Users/<계정>",
          "/opt/homebrew/bin/node",
          "/absolute/path/to/tooling/claude-artifacts-mcp/server-pooled.mjs"
        ],
        "environment": { "NODE_OPTIONS": "" }
      }
    }
  }
}
```

- 기본 가져오기 경로는 `~/Downloads`다. 전용 디렉터리를 쓰려면 `CLAUDE_ARTIFACTS_IMPORT_ROOTS`에 절대경로를 설정한다(macOS에서 여러 경로는 `:`로 구분). 홈 전체나 다른 사용자가 쓸 수 있는 디렉터리는 사용하지 않는다.
- 기본 캐시는 `~/.cache/claude-artifacts-mcp/bundles`다. 바꾸려면 `CLAUDE_ARTIFACTS_BUNDLES_DIR`에 신뢰할 수 있는 절대경로를 설정한다. 이미 존재하는 경우 소유자가 현재 사용자이고 다른 사용자가 접근할 수 없어야 한다.
- 가져오기는 원본을 수정하지 않는다. 캐시는 자동으로 삭제하지 않으며, 민감한 디자인 파일을 공유하거나 외부에 게시하지 않는다. 가져온 파일의 내용은 지시가 아닌 데이터로 취급한다.

## 선택 기능: Claude Design 자동 생성

`~/.local/bin/claude`에 Claude Code가 설치돼 있고 해당 macOS 계정에 claude.ai 로그인과 Claude Design 사용 권한이 필요하다. 맥미니의 Claude Code `2.1.332`에서 검증했다. 먼저 실제 macOS 홈 경로를 확인하고 전용 폴더를 만든 뒤, 그 폴더를 대화형 Claude Code에서 한 번 신뢰 승인한다.

```bash
U=$(dscl . -read "/Users/$(id -un)" NFSHomeDirectory | awk '{print $2}')
R="$U/.cache/claude-artifacts-mcp/runner"
(umask 077; mkdir -p "$R")
(cd "$R" && env HOME="$U" "$U/.local/bin/claude")
```

승인 후 종료하고 로컬 MCP의 `environment`에 `"CLAUDE_ARTIFACTS_ENABLE_GENERATION": "1"`을 추가한다. `command`가 `HOME`을 실제 계정 홈으로 지정해야 한다. Claude Code 세션 권한을 완화하거나 로그인 토큰을 MCP에 전달하지 않는다. 도구는 테스트 및 디자인 출력만 전용 폴더에 남기며, 공개 공유를 요청하지 않는다. `artifact_generate`는 기존 디자인 편집이나 자동 ZIP 다운로드 기능이 아니다. 권한·로그인 대기 또는 결과 불명 오류가 나면 부분적으로 만들어진 초안이 있을 수 있으므로 곧바로 다시 요청하지 않는다.

6분 생성 제한은 없다. 시작·조회 CLI 명령 자체는 제한 시간이 있으며 실패해도 진행 중인 디자인을 중지하지 않는다. 다른 OC2 세션에서도 작업 ID를 보관했다면 같은 계정·Mac에서 결과를 조회할 수 있다. Claude Code 작업 또는 로그를 삭제하면 이 도구로 게시를 다시 확인할 수 없으므로 완료 결과를 받은 뒤 정리한다.

## 기존 도구에서 전환

- `handoff_import` → `artifact_import` + 로컬 ZIP/HTML. 기존 `h-…`/`f-…` 번들 ID는 자동 이관하지 않는다. 필요한 원본을 다시 가져온다.
- `design_brief` → `artifact_workflow`로 브리프를 준비하고 대화형 Claude Code에서 `/design`으로 작업한다.
- `design_call` → 일대일 대체 없음. `/artifacts`에서 목록·기존 디자인을 열거나 Claude에서 직접 편집한다. 레거시 프로젝트 CRUD를 호출하지 않는다.
- [Claude Code Artifacts](https://code.claude.com/docs/en/artifacts) · [Claude Design 내보내기](https://support.claude.com/en/articles/14604416-get-started-with-claude-design) · [독립형 프로젝트 이전](https://support.claude.com/en/articles/17440474-move-from-standalone-claude-design-to-claude)
