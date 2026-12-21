# DevLens — Understand Development Visually

복잡한 코드, 에러 메시지, SQL 쿼리, 시스템 아키텍처를 시각적 다이어그램과 단계별 설명으로 변환하는 AI 기반 개발자 학습 도구입니다.

## 파일 구조 (플랫 루트 구조)
- `index.html`: 메인 대시보드 및 UI 레이아웃
- `style.css`: 다크 모드 개발자 도구 스타일
- `app.js`: Gemini API 연동, Mermaid.js 다이어그램 렌더링, IndexedDB 기록 저장 로직
- `.env.example`: 환경 변수 예시 파일
- `.gitignore`: Git 제외 파일 목록
- `README.md`: 프로젝트 안내 문서

## 사용 및 배포 방법
1. 압축을 푼 폴더를 GitHub 저장소에 그대로 업로드합니다.
2. **GitHub Pages** 또는 **Vercel**로 즉시 배포하거나, `index.html`을 브라우저에서 바로 실행할 수 있습니다.
3. 실시간 AI 분석을 사용하려면 우측 상단 **API 설정**에 Gemini API 키를 입력하세요.
