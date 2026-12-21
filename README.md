# DevLens — Understand Development Visually

복잡한 코드, 에러 메시지, SQL 쿼리, 스크린샷, 시스템 아키텍처를 **Mermaid.js 다이어그램**과 **단계별 설명**, **실전 예제**, **후속 질문**, **3문항 퀴즈**로 변환하는 AI 기반 시각적 기술 학습 플랫폼입니다.

## 파일 구조
- `index.html`: 메인 대시보드 및 반응형 다크 모드 UI
- `style.css`: 커스텀 스타일 및 스크롤바/다이어그램 설정
- `app.js`: Gemini AI 연동(서버리스/직접/데모 3중 폴백), XSS 방지 렌더링, Mermaid.js 확대/축소·복사, 후속 질문, 3문항 퀴즈, IndexedDB 기록 관리
- `api/analyze.js`: Vercel Serverless Function (API 키 서버 측 보호, Vercel 플랫폼 규격상 `api/` 폴더 필수)
- `vercel.json`: Vercel 보안 헤더 및 라우팅 설정
- `.env.example`: 환경 변수 예시 파일
- `.gitignore`: Git 제외 목록
- `README.md`: 프로젝트 안내 문서

## 배포 방법
### 방법 1. Vercel 배포 (권장 — API 키 보안 보호)
1. 압축 해제한 **폴더 내부 파일들**을 GitHub 저장소 루트에 업로드합니다.
2. Vercel에서 해당 저장소를 Import합니다.
3. Vercel 프로젝트 설정 → **Environment Variables**에 `GEMINI_API_KEY`를 추가하고 배포합니다.
4. 배포 후 브라우저에 API 키를 입력하지 않아도 `/api/analyze`를 통해 실시간 AI 분석, 후속 질문, 3문항 퀴즈가 동작합니다.

### 방법 2. GitHub Pages 배포 (정적 호스팅)
1. 폴더 내부 파일들을 GitHub 저장소 루트에 업로드하고 GitHub Pages를 활성화합니다.
2. 기본 상태에서는 **데모 모드**로 모든 UI·다이어그램·기록·퀴즈를 바로 체험할 수 있습니다.
3. 우측 상단 **API 설정**에 개인 Gemini API 키를 입력하면 브라우저에서 직접 실시간 AI 분석을 테스트할 수 있습니다.
