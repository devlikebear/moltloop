# Moltloop 보관 기록

2026-12-28 · 마지막 릴리스 v0.3.2

## 결정

새 개발을 멈추고 GitHub 저장소를 보관(archive)한다. 코드와 릴리스는 삭제하지 않는다. 보관은 해제할 수 있다.

## 이유

- **다른 작업에 거의 쓰지 않았다.** 앱에 기록된 목표 31개 중 26개는 Moltloop 자체, 4개는 임시 폴더 테스트였다. 다른 실제 프로젝트에 쓴 것은 1개다.
- **차별점을 실전에서 확인하지 못했다.** 에픽은 임시 폴더에서만 실행했다. 검증한 커밋만 병합하고 릴리즈하는 흐름은 GitHub 필수 검사가 있어야 하는데 이 저장소에는 CI가 없어 실제로 쓰지 못했다.
- **대안이 충분하다.** 병렬 세션과 워크트리는 Claude Code 데스크톱 앱, Orca, Paseo 등이 제공한다.

코드 품질 문제로 멈추는 것은 아니다. 보관 시점에 타입 검사와 테스트 369개가 통과했다.

## 다시 쓸 만한 부분

- **검증 게이트**: 모델의 완료 보고를 믿지 않고 검증 명령의 종료 코드로 판단하고, 실패하면 출력을 돌려주어 고치게 한다. [session.ts](../../src/main/session.ts), [verify.ts](../../src/main/verify.ts)
- **검증한 커밋에 묶인 마무리**: 검증한 SHA만 푸시·병합·릴리즈한다. [finish.ts](../../src/main/finish.ts), [publish.ts](../../src/main/publish.ts), [설계](p0-verified-finish.md)
- **세션을 유지한 채 앱 교체**: [update.ts](../../src/main/update.ts), [기록](self-update-dogfood.md)
- **Codex CLI 동작 조사**: [codex-provider.md](codex-provider.md)

## 다시 시작할 조건

Moltloop 자체가 아닌 프로젝트에서, 기존 도구로는 해결되지 않고 검증 게이트가 꼭 필요한 작업이 반복해서 생길 때.
