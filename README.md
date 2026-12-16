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
- 앱 저장소에서 자가 개선을 열면 별도 Claude 호출로 재시도 정책을 수정합니다. 후보는 QuickJS에서 자원 제한을 두고 평가합니다. 승인 시 src/policy/retry.ts를 교체하고 다음 세션부터 사용합니다. 이 기능은 로컬 개발 사본 전용입니다.

## 로컬 검증

```sh
npm run typecheck
npm test
npm run smoke
npm run replay
```

smoke는 Electron과 대역 CLI로 테스트합니다. 실제 Claude 사용량을 소모하는 선택 검증은 `npm run smoke -- --live-policy`입니다. 임시 사본에서 정책을 개선하고 원상 복구합니다. replay는 초기 3/4 상태에서 의도적으로 종료 코드 1을 반환합니다. 수정안을 적용하면 4/4가 기대값입니다.
