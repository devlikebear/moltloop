# Moltloop

Claude Code를 실제 터미널에 연결해 목표를 이어가고 자신의 코드를 개선하는 macOS용 TypeScript 데스크톱 앱입니다. 지금은 개발용 프로토타입입니다. [개발 전환 기준과 와이어프레임](docs/plans/first-demo.md)을 먼저 확인하세요.

## 시작하기

Node.js 22.23 이상과 npm, 로그인한 Claude Code CLI를 준비하세요. 이 저장소의 루트에서 실행합니다.

```sh
npm ci
npm run dev
```

폴더를 고르고 완료 조건을 포함한 목표를 입력하세요. 일반 세션은 선택한 폴더에서 실제 Claude Code 권한으로 실행됩니다. 처음에는 해당 폴더의 신뢰 여부를 직접 선택합니다. 자동 후속 지시도 CLI 사용량을 소모합니다. 한 세션에서 최대 5번 이어가고 검토를 기다립니다.

- 터미널의 일반 입력 상태에서 메시지를 대기열에 넣거나 ⌘Enter로 즉시 전달합니다. CLI의 Ctrl+X Ctrl+S 단축키를 사용합니다. 메뉴나 권한 요청은 터미널에서 먼저 처리하세요.
- 모델, 추론 강도와 설정은 Claude의 기본 명령을 엽니다. 모델과 계정에 따라 지원 옵션과 유지 범위가 다릅니다. [Claude 명령](https://code.claude.com/docs/en/commands)과 [메시지 전송](https://code.claude.com/docs/en/interactive-mode)을 참고하세요.
- [Chrome](https://code.claude.com/docs/en/chrome)은 확장과 연결해야 합니다. [컴퓨터 사용](https://code.claude.com/docs/en/computer-use)은 /mcp에서 computer-use를 활성화하고 macOS 권한을 확인하세요.
- 기억 보기에서 결정을 기록하고 인계문을 복사합니다. 목표, 사용자 지시, 도구 이름과 응답 요약이 Electron userData에 프로젝트 경로별 평문 JSONL로 저장됩니다. 일부 토큰을 가리지만 민감한 정보를 입력하지 마세요. 새 세션은 최근 기록을 Claude에 보냅니다. 다른 경로나 복제본에는 별도 기억이 생성됩니다.
- 앱 저장소에서 정책 실험을 열면 별도 Claude 호출로 재시도 정책을 수정합니다. 후보는 QuickJS에서 자원 제한을 두고 평가합니다. 승인 시 src/policy/retry.ts를 교체하고 다음 세션부터 사용합니다. 이 기능은 로컬 개발 사본 전용입니다.

## 실행 중인 앱 업데이트

`npm run dev`는 먼저 빌드한 뒤 Electron을 시작합니다. 화면 일부만 즉시 바뀌는 개발 서버는 사용하지 않습니다. 예전 개발 서버로 실행 중인 앱에는 이 기능이 없으므로 새 버전을 한 번 시작해야 합니다.

1. 이 저장소를 루트로 실행하고 Claude에 작업을 맡깁니다. 작업이 DONE 또는 BLOCKED로 끝나면 내용 해시로 변경을 감지합니다. **자동 검증**을 끄거나 **새 버전 검증**을 직접 눌러도 됩니다.
2. 임시 사본에서 타입 검사, 단위 테스트, 빌드, 별도 Electron smoke를 실행합니다. 원본의 node_modules를 공유하며 신뢰하는 로컬 프로젝트에서만 사용하세요. 후보 코드와 테스트는 사용자 권한으로 실행됩니다.
3. 후보 창에서 변경 파일과 화면을 확인합니다. **적용 후 이어가기**를 누르면 동일한 Claude 터미널을 새 창에 연결합니다. 대기 중인 입력을 자동 전송하지 않습니다. 워크스페이스와 작업별 초안, 첨부 경로는 로컬 userData에 평문으로 저장됩니다.
4. 실제 사용 창에서 변경을 확인하고 **동작 확인 완료**를 누릅니다. **이전 버전 복구**는 실행 중인 창만 되돌리며 소스 파일은 보존합니다. 이전 버전은 한 개만 유지합니다. 후보가 준비되지 않거나 전환 직후 렌더러가 종료되면 이전 창을 사용합니다.

화면, preload, 창별 메인 코드와 첨부 처리는 실행 중 교체할 수 있습니다. 실행 관리자, PTY, 훅, 공유 프로토콜, 빌드 설정 및 의존성은 재실행이 필요합니다. 전체 앱을 닫으면 PTY도 종료됩니다. 이후 이어서 실행은 저장된 기억을 새 세션에 전달합니다. 검증 이력과 전환 시점 기록은 userData의 `loop-*.events.jsonl`과 `loop-*.checkpoint.json`에 저장됩니다. [도그푸딩 기록](docs/plans/self-update-dogfood.md)

## 로컬 검증

```sh
npm run typecheck
npm test
npm run smoke
npm run test:upgrade
npm run replay
```

test:upgrade는 임시 개발 사본에서 프로젝트 전환, 자동 검증, 동일한 PTY에 후속 지시 전송, 수동 복구, 변경된 후보 거부, 렌더러 강제 종료 후 복구와 타입 검사 실패를 확인합니다. smoke는 Electron과 대역 CLI로 테스트합니다. 실제 Claude 사용량을 소모하는 선택 검증은 `npm run smoke -- --live-policy`입니다. 임시 사본에서 정책을 개선하고 원상 복구합니다. replay는 초기 3/4 상태에서 의도적으로 종료 코드 1을 반환합니다. 수정안을 적용하면 4/4가 기대값입니다.
