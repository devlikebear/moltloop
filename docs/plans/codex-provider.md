# Codex CLI를 두 번째 provider로

목표마다 Claude Code나 Codex를 고르고, 프로젝트 추천·AI와 구체화·목표 실행을 모두 그 도구로 합니다. 사용법은 [README](../../README.md#codex로-실행하기)에 있습니다. 이 문서는 구조, 확인한 Codex 동작, 실제 CLI로 확인한 결과를 적습니다.

## 구조

- `src/main/provider.ts`: 도구마다 다른 것만 모은 경계입니다. 실행 파일, 비대화형 질문(`ask`), 터미널 실행 인자(`launch`), 처리할 훅 이벤트, 입력 키, 추천 프롬프트 지원 여부가 들어 있습니다.
- `src/main/run.ts`: PATH 탐색, 프로세스 실행, 취소, 시간 제한을 두 도구가 함께 씁니다. `claude.ts`와 `codex.ts`는 인자와 결과 해석만 다릅니다.
- `src/main/session.ts`: 자동 진행, DONE/BLOCKED 판정, 검증 명령, 마무리는 하나뿐이고 도구별로 나누지 않습니다.
- 고른 도구는 초안의 `provider`와 작업 기록의 `provider` 항목에 저장합니다. 값이 없는 기존 초안과 기록은 Claude Code입니다. 새 목표의 기본값은 따로 저장하지 않고 그 폴더의 모든 탭 기록에서 가장 최근에 쓴 도구를 읽습니다(`lastProvider`). 사람이 직접 고른 값은 초안에 `picked`로 표시해 기본값보다 우선하고, 폴더를 바꿔도 따라갑니다. 세션은 기록에서 읽으므로 실행 중 업데이트 뒤에도 유지됩니다.

## 확인한 Codex 동작

codex-cli 0.147.0의 도움말, 같은 태그(`rust-v0.147.0`)의 소스, [공식 훅 문서](https://developers.openai.com/codex/hooks), 실제 실행으로 확인했습니다. 공식 문서는 더 새로운 버전 기준이라 다를 때는 설치된 버전의 동작을 따랐습니다.

| 항목 | 확인한 내용 | 적용 |
| --- | --- | --- |
| 비대화형 | `codex exec --json`은 JSONL 이벤트를 출력. 답은 마지막 `agent_message`, 끝은 `turn.completed`, 실패는 `turn.failed`와 0이 아닌 종료 코드 | `parseCodex` |
| 구조화된 출력 | `--output-schema`는 파일 경로를 받음. 객체마다 `additionalProperties: false`가 없으면 API가 400으로 거부하고 모든 속성이 required여야 함 | 공유 스키마를 `strict()`로 변환, 임시 파일은 실행 후 삭제 |
| 훅 형식 | `-c 'hooks.<이벤트>=[{hooks=[{type="command",command="…",timeout=초}]}]'`로 실행마다 지정 가능. 사용자의 훅과 함께 동작 | 전역 설정 파일을 쓰지 않음 |
| 훅 이벤트 | SessionStart(첫 프롬프트 때), UserPromptSubmit, PostToolUse, PermissionRequest, Stop의 입력 필드와 Stop의 `decision: "block"` 응답은 Claude Code와 같음 | `scripts/hook.mts`를 그대로 사용 |
| 없는 이벤트 | Notification, StopFailure가 없음. API 오류나 Esc 중단 때 Stop도 오지 않음(0.147.0) | 흉내 내지 않음 |
| 추가 문맥 길이 | 기본 2,500토큰을 넘으면 미리보기만 전달 | `additionalContextLimit=0`으로 인계문 전체 전달 |
| 훅 신뢰 | 처음 보거나 바뀐 훅은 `Hooks need review` 화면에서 사람이 신뢰해야 실행. 명령의 해시로 기억 | 명령을 고정하고 경로는 환경 변수(`MOLTLOOP_*`)로 넘겨 한 번만 신뢰하면 됨 |
| 입력 키 | 실행 중 Enter는 다음 도구 호출 뒤에 끼워 넣고, Tab은 턴이 끝난 뒤로 미룸. 쉬는 중에는 둘 다 바로 전송. 빠른 입력 뒤 120ms 안의 Enter는 붙여넣기로 취급 | 즉시 전송은 Enter, 대기열은 Tab, `/명령`은 Enter. 250ms 쉬고 전송 |
| 슬래시 명령 | `/model`(모델과 추론 강도), `/mcp` 동작 | 이 두 버튼만 표시 |

### 권한

- 목표 실행은 `--sandbox workspace-write --ask-for-approval on-request`로 고정합니다. 전역 설정이 더 넓어도 이 값을 씁니다. 승인·샌드박스·훅 신뢰를 우회하는 옵션(`--dangerously-*`)은 쓰지 않습니다.
- 워크트리의 커밋은 저장소의 `.git`에 쓰므로 기본 샌드박스에서는 `index.lock: Operation not permitted`로 실패합니다. 마무리 정책이 있을 때만 `objects`, `refs`, `logs`, 그 워크트리의 `worktrees/<번호>`, `packed-refs`(와 잠금 파일)를 `--add-dir`로 엽니다. `.git/hooks`, `.git/config`, 원래 체크아웃은 계속 쓸 수 없음을 확인했습니다. 다만 `refs`에는 다른 브랜치도 들어 있습니다.
- 추천과 구체화는 `--sandbox read-only`, `approval_policy="never"`, `--ephemeral`, `--ignore-user-config`, `--ignore-rules`로 실행합니다. 웹 검색, 앱, 플러그인, 훅, 브라우저, 이미지 생성, 메모리 등을 끄고, 추천은 셸도 끕니다.

## 실제 Codex로 확인한 결과

2026-12-27, macOS, codex-cli 0.147.0, ChatGPT 로그인, `CODEX_MODEL=gpt-5.6-luna npx tsx scripts/live-codex.ts`. 임시 git 저장소에서 앱과 같은 모듈(추천, 구체화, Session, node-pty)을 실제 Codex에 연결했습니다.

| 절차 | 결과 |
| --- | --- |
| 추천 | 등록된 `greeter` 프로젝트를 이유와 함께 고름 |
| 구체화 | `readme.txt`를 읽고 답함. 목표, 완료 조건 3개, 검증 명령 `test "$(cat hello.txt)" = hello`, 정책 `local`, 빈 사전 허용 명령. 폴더 변경 없음 |
| 실행과 훅 | SessionStart → UserPromptSubmit → `PARTIAL`로 끝난 Stop → 후속 지시 1/5 → PostToolUse(Bash, apply_patch) → DONE → 검증 명령 통과. 후속 지시는 UserPromptSubmit을 다시 부르지 않아 자동 진행 횟수가 유지됨 |
| 워크트리 커밋 | 승인 요청 없이 `d90c308` 커밋 → `완료 · 로컬 병합 · 정리 완료`, `main`에 반영되고 워크트리와 브랜치 삭제. 임시 폴더 쓰기 예외를 끈 샌드박스에서 확인 |
| 승인 요청 | 샌드박스 밖 `touch`를 요청 → PermissionRequest(Bash) → `권한 확인 필요`. 답하지 않고 끝냈고 파일은 생기지 않음 |
| 전역 설정 | `~/.codex/config.toml`의 해시가 전후로 같음 |

이 확인에는 터미널 앞에 사람이 없어서 임시 폴더와 Moltloop 훅의 신뢰를 그 실행에만 `-c`로 넘겼습니다. 앱은 이렇게 하지 않습니다. 폴더 신뢰 화면과 훅 검토 화면이 뜨는 것까지는 실제 CLI에서 봤지만, 거기서 **신뢰를 눌러 저장하는 동작은 전역 설정을 바꾸므로 시험하지 않았습니다**. 앱 창에서 실제 Codex를 여는 것도 시험하지 않았고, 창은 대역 CLI를 쓰는 smoke로 확인했습니다.

시험한 Mac의 전역 설정에 있던 모델은 이 CLI 버전과 계정에서 `model is not supported`로 거부되어 목표 실행에는 `-m gpt-5.6-luna`를 썼습니다. 추천과 구체화는 전역 설정을 읽지 않아 영향이 없습니다.

## 자동 검증

- `tests/codex.test.ts`: 실행 인자, 읽기 전용 샌드박스, 스키마, 취소, 실패, 잘못된 응답, 한쪽만 설치된 경우의 추천과 구체화
- `tests/provider.test.ts`: 실행 인자와 우회 옵션 부재, 후속 지시 한도, BLOCKED, DONE 검증, 승인 대기, 프로젝트별 기본값, Claude → Codex → Claude, 미설치, 업데이트 인계, 이전 기록과 초안
- `npm run smoke`: 대역 `codex`로 선택 유지, 추천, 구체화, 오류별 안내와 초안 유지, 설치 전 구체화·시작 차단, 워크트리 실행과 병합, 승인 대기, 미지원 버튼, 재실행 뒤 기본값과 이어서 실행
- `npm run test:upgrade`: Codex 탭과 Claude 탭을 함께 둔 채 버전 전환

## 한계

- 사전 허용 명령은 Codex에 적용되지 않습니다. Codex의 규칙 파일은 뜻이 달라 바꿔 넣지 않습니다.
- API 오류 뒤 자동 재시도와 훅 누락 감지가 없습니다. 오류가 나거나 Esc로 멈추면 상태가 `작업 중`으로 남고, 새 지시를 보내면 이어집니다. 그동안 버전 전환은 할 수 없으며 필요하면 종료 후 이어서 실행합니다.
- 추천과 구체화에서 Codex 내장 도구를 모두 끄는 설정은 없습니다. 0.147.0에서는 `apply_patch`, `view_image`, 하위 에이전트 등이 남으며, 파일 쓰기는 읽기 전용 샌드박스가 막습니다. `~/.codex/AGENTS.md`는 읽힐 수 있습니다.
- 훅을 신뢰하지 않고 계속하면 목표가 전달되지 않고 `시작 중`에 머뭅니다. 종료하고 다시 실행해 신뢰하세요.
- 이 기능이 없는 이전 버전으로 복구하면 그 버전은 실행 중인 Codex 세션을 Claude로 다룹니다. 복구 전에 Codex 목표를 종료하세요.
