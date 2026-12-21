/* DevLens — Production Core Application (Flat Root-Level Structure) */
(function () {
  "use strict";

  const GEMINI_MODEL = "gemini-3.5-flash-lite";
  const SERVER_ENDPOINT = "/api/analyze";
  const API_KEY_STORAGE = "DEVLENS_GEMINI_API_KEY";
  const DB_NAME = "DevLensDB";
  const DB_VERSION = 1;
  const STORE_NAME = "analyses";
  const MAX_TEXT_LENGTH = 12000;
  const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
  const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
  const REQUEST_TIMEOUT_MS = 30000;

  let db = null;
  let currentAnalysis = null;
  let currentZoom = 1;
  let uploadedImageBase64 = null;
  let uploadedImageMime = null;
  let serverAvailable = null; // null = unchecked, true/false
  let currentQuiz = [];
  let toastTimer = null;

  const EXAMPLES = {
    spring:
      "Spring Boot REST API에서 클라이언트의 HTTP GET /api/orders 요청이 Controller -> Service -> Repository(MyBatis) -> Oracle DB를 거쳐 JSON 응답으로 반환되는 전체 흐름과 트랜잭션 경계를 설명해줘.",
    sql:
      "Oracle SQL에서 EMPLOYEES 테이블과 DEPARTMENTS 테이블을 INNER JOIN과 LEFT OUTER JOIN으로 조회할 때의 결과 차이와 NULL 처리 주의사항, 인덱스 활용 팁을 설명해줘.",
    error:
      'java.lang.NullPointerException: Cannot invoke "String.length()" because "userName" is null 에러가 발생하는 근본 원인과 Java에서 안전하게 방어하는 방법을 단계별로 알려줘.',
    react:
      "React에서 useState로 상태를 변경했을 때 Virtual DOM 비교(Reconciliation)와 리렌더링이 일어나는 흐름, 그리고 불필요한 렌더링을 줄이는 방법을 설명해줘."
  };

  const TYPE_LABELS = {
    auto: "자동 감지",
    concept: "개념 설명",
    code: "코드 분석",
    error: "에러 분석",
    architecture: "시스템 아키텍처",
    sql: "데이터베이스 / SQL"
  };

  if (window.mermaid) {
    window.mermaid.initialize({
      startOnLoad: false,
      theme: "dark",
      securityLevel: "strict",
      suppressErrorRendering: true,
      fontFamily: "inherit"
    });
  }

  /* ---------- Safe Markdown-to-DOM Renderer (No XSS) ---------- */
  function appendInlineMarkdown(parent, text) {
    const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
    let lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      const token = match[0];
      if (token.startsWith("**") && token.endsWith("**")) {
        const strong = document.createElement("strong");
        strong.className = "font-semibold text-white";
        strong.textContent = token.slice(2, -2);
        parent.appendChild(strong);
      } else if (token.startsWith("`") && token.endsWith("`")) {
        const codeEl = document.createElement("code");
        codeEl.className = "px-1.5 py-0.5 rounded bg-[#161f33] border border-[#1f293d] text-blue-200 text-[11px] font-mono";
        codeEl.textContent = token.slice(1, -1);
        parent.appendChild(codeEl);
      }
      lastIndex = pattern.lastIndex;
    }
    if (lastIndex < text.length) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }

  function renderMarkdownInto(container, markdown) {
    container.textContent = "";
    const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
    let i = 0;
    let currentList = null;
    let currentListType = null;

    const flushList = () => {
      if (currentList) {
        container.appendChild(currentList);
        currentList = null;
        currentListType = null;
      }
    };

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      // Fenced code block
      if (trimmed.startsWith("```")) {
        flushList();
        const lang = trimmed.slice(3).trim();
        const codeLines = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i += 1;
        }
        const wrap = document.createElement("div");
        wrap.className = "my-2 rounded-lg bg-[#111827] border border-[#1f293d] overflow-hidden";
        if (lang) {
          const badge = document.createElement("div");
          badge.className = "px-2.5 py-1 text-[10px] text-slate-400 border-b border-[#1f293d] font-mono uppercase";
          badge.textContent = lang;
          wrap.appendChild(badge);
        }
        const pre = document.createElement("pre");
        pre.className = "p-2.5 text-[11px] text-emerald-200 overflow-x-auto font-mono leading-relaxed";
        pre.textContent = codeLines.join("\n");
        wrap.appendChild(pre);
        container.appendChild(wrap);
        i += 1;
        continue;
      }

      // Horizontal rule
      if (/^---+$/.test(trimmed)) {
        flushList();
        const hr = document.createElement("hr");
        hr.className = "my-2.5 border-[#1f293d]";
        container.appendChild(hr);
        i += 1;
        continue;
      }

      // Empty line
      if (!trimmed) {
        flushList();
        i += 1;
        continue;
      }

      // Headings
      const headingMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
      if (headingMatch) {
        flushList();
        const level = headingMatch[1].length;
        const h = document.createElement(level === 1 ? "h4" : level === 2 ? "h5" : "h6");
        h.className = level === 1
          ? "text-sm font-bold text-white mt-3 mb-1"
          : "text-xs font-bold text-blue-200 mt-2.5 mb-1";
        appendInlineMarkdown(h, headingMatch[2]);
        container.appendChild(h);
        i += 1;
        continue;
      }

      // Unordered list
      const ulMatch = line.match(/^\s*[*•-]\s+(.*)$/);
      if (ulMatch) {
        if (currentListType !== "ul") {
          flushList();
          currentList = document.createElement("ul");
          currentList.className = "list-disc list-inside space-y-1 my-1.5 text-slate-300";
          currentListType = "ul";
        }
        const li = document.createElement("li");
        li.className = "leading-relaxed";
        appendInlineMarkdown(li, ulMatch[1]);
        currentList.appendChild(li);
        i += 1;
        continue;
      }

      // Ordered list
      const olMatch = line.match(/^\s*\d+\.\s+(.*)$/);
      if (olMatch) {
        if (currentListType !== "ol") {
          flushList();
          currentList = document.createElement("ol");
          currentList.className = "list-decimal list-inside space-y-1 my-1.5 text-slate-300";
          currentListType = "ol";
        }
        const li = document.createElement("li");
        li.className = "leading-relaxed";
        appendInlineMarkdown(li, olMatch[1]);
        currentList.appendChild(li);
        i += 1;
        continue;
      }

      // Normal paragraph
      flushList();
      const p = document.createElement("p");
      p.className = "text-xs text-slate-300 leading-relaxed my-1";
      appendInlineMarkdown(p, trimmed);
      container.appendChild(p);
      i += 1;
    }
    flushList();
  }

  /* ---------- Utilities ---------- */
  function showToast(message) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2500);
  }

  function safeParseJson(rawText) {
    if (!rawText || typeof rawText !== "string") {
      throw new Error("AI 응답이 비어 있습니다.");
    }
    const cleaned = rawText
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    return JSON.parse(cleaned);
  }

  async function fetchWithTimeout(url, options, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function asStringArray(val) {
    if (!Array.isArray(val)) return [];
    return val.map((item) => String(item || "").trim()).filter(Boolean);
  }

  function normalizeAnalysis(raw, fallbackType) {
    const obj = raw && typeof raw === "object" ? raw : {};
    const steps = Array.isArray(obj.steps)
      ? obj.steps.map((s, idx) => ({
          step: Number(s?.step) || idx + 1,
          title: String(s?.title || `단계 ${idx + 1}`),
          explanation: String(s?.explanation || ""),
          relatedConcept: s?.relatedConcept ? String(s.relatedConcept) : "",
          codeExample: s?.codeExample ? String(s.codeExample) : ""
        }))
      : [];

    const practicalExamples = Array.isArray(obj.practicalExamples)
      ? obj.practicalExamples.map((ex) => {
          if (typeof ex === "string") return { title: "예제", code: ex, description: "" };
          return {
            title: String(ex?.title || "실전 예제"),
            code: String(ex?.code || ""),
            description: String(ex?.description || "")
          };
        })
      : [];

    return {
      topic: String(obj.topic || "기술 분석 결과"),
      analysisType: String(obj.analysisType || fallbackType || "auto"),
      difficulty: String(obj.difficulty || "중급"),
      summary: String(obj.summary || "요약 내용이 제공되지 않았습니다."),
      coreConcepts: asStringArray(obj.coreConcepts),
      mermaidDiagram: String(obj.mermaidDiagram || ""),
      steps,
      practicalExamples,
      importantNotes: asStringArray(obj.importantNotes),
      commonMisconceptions: asStringArray(obj.commonMisconceptions),
      followUpSuggestions: asStringArray(obj.followUpSuggestions)
    };
  }

  function normalizeQuiz(raw) {
    const arr = Array.isArray(raw?.questions) ? raw.questions : Array.isArray(raw) ? raw : [];
    return arr.slice(0, 3).map((q, idx) => {
      const options = Array.isArray(q?.options) && q.options.length >= 2
        ? q.options.map((o) => String(o))
        : ["보기 1", "보기 2", "보기 3", "보기 4"];
      let correctIndex = Number(q?.correctIndex);
      if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
        correctIndex = 0;
      }
      return {
        question: String(q?.question || `문제 ${idx + 1}`),
        options,
        correctIndex,
        explanation: String(q?.explanation || "해설이 제공되지 않았습니다.")
      };
    });
  }

  /* ---------- IndexedDB (with localStorage fallback) ---------- */
  function openDB() {
    if (!window.indexedDB) return Promise.resolve(null);
    return new Promise((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const database = e.target.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = (e) => {
        db = e.target.result;
        resolve(db);
      };
      req.onerror = () => resolve(null);
    });
  }

  function fallbackGetAll() {
    try {
      return JSON.parse(localStorage.getItem("DEVLENS_HISTORY_FALLBACK") || "[]");
    } catch {
      return [];
    }
  }

  function fallbackSetAll(items) {
    localStorage.setItem("DEVLENS_HISTORY_FALLBACK", JSON.stringify(items));
  }

  async function saveRecord(record) {
    if (!db) await openDB();
    if (!db) {
      const items = fallbackGetAll().filter((i) => i.id !== record.id);
      items.unshift(record);
      fallbackSetAll(items);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getAllRecords() {
    if (!db) await openDB();
    if (!db) return fallbackGetAll().sort((a, b) => b.createdAt - a.createdAt);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result || []).sort((a, b) => b.createdAt - a.createdAt));
      req.onerror = () => reject(req.error);
    });
  }

  async function deleteRecord(id) {
    if (!db) await openDB();
    if (!db) {
      fallbackSetAll(fallbackGetAll().filter((i) => i.id !== id));
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function clearAllRecords() {
    if (!db) await openDB();
    if (!db) {
      fallbackSetAll([]);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /* ---------- Mode Badge ---------- */
  function updateModeBadge() {
    const badge = document.getElementById("mode-badge");
    if (!badge) return;
    const localKey = (localStorage.getItem(API_KEY_STORAGE) || "").trim();
    if (serverAvailable === true) {
      badge.textContent = "서버 API 연결됨";
      badge.className = "text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30";
    } else if (localKey) {
      badge.textContent = "직접 API 모드";
      badge.className = "text-[10px] font-medium px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/30";
    } else {
      badge.textContent = "데모 모드";
      badge.className = "text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-[#1f293d]";
    }
  }

  /* ---------- Rich Demo Fallbacks ---------- */
  function getDemoAnalysis(inputText, type) {
    const lower = (inputText || "").toLowerCase();
    if (lower.includes("nullpointer") || lower.includes("npe")) {
      return normalizeAnalysis(
        {
          topic: "Java NullPointerException 원인 및 방어",
          analysisType: "error",
          difficulty: "초급",
          summary:
            "참조 변수가 null인 상태에서 메서드(.length())나 필드에 접근할 때 발생하는 런타임 예외입니다. (데모 모드 결과이며 API 연결 시 입력 맞춤형으로 분석됩니다.)",
          coreConcepts: ["Null 참조", "RuntimeException", "방어 코드", "Optional"],
          mermaidDiagram: `flowchart TD
  A[userName 변수 선언] --> B{userName == null?}
  B -- 예 --> C[NullPointerException 발생]
  B -- 아니오 --> D[userName.length() 실행]
  C --> E[스택 트레이스로 라인 확인]
  E --> F[null 체크 / Optional 적용]`,
          steps: [
            {
              step: 1,
              title: "예외 메시지에서 변수명 확인",
              explanation: 'Java 14+의 Helpful NPE 메시지 덕분에 "userName"이 null임을 바로 파악할 수 있습니다.',
              relatedConcept: "Helpful NullPointerExceptions",
              codeExample: 'if (userName != null) {\n  int len = userName.length();\n}'
            },
            {
              step: 2,
              title: "값이 null이 된 지점 역추적",
              explanation: "DB 조회 결과, 파라미터 누락, 초기화 누락 중 어디서 null이 유입됐는지 확인합니다.",
              relatedConcept: "데이터 흐름 추적",
              codeExample: 'String safeName = Optional.ofNullable(userName).orElse("");'
            },
            {
              step: 3,
              title: "방어적 코딩 적용",
              explanation: "Objects.requireNonNull 또는 Optional, 빈 문자열 기본값을 사용해 재발을 방지합니다.",
              relatedConcept: "Fail-Fast",
              codeExample: 'Objects.requireNonNull(userName, "userName은 필수입니다.");'
            }
          ],
          practicalExamples: [
            {
              title: "안전한 문자열 길이 검사",
              description: "null과 공백을 한 번에 처리하는 유틸 패턴",
              code: 'int len = (userName == null) ? 0 : userName.length();'
            }
          ],
          importantNotes: [
            "catch (NullPointerException e)로 예외를 숨기기보다 원인을 사전에 차단하세요.",
            "Spring에서는 @NotNull / @NotBlank 검증으로 컨트롤러 진입 단계에서 차단할 수 있습니다."
          ],
          commonMisconceptions: [
            "try-catch로만 감싸면 안전한 코드가 된다는 오해 (디버깅이 어려워지고 상태가 꼬일 수 있음)."
          ],
          followUpSuggestions: [
            "Optional 사용 시 주의할 안티패턴은?",
            "Spring Bean Validation으로 null을 막는 예제 보여줘"
          ]
        },
        type
      );
    }

    if (lower.includes("join") || lower.includes("sql") || lower.includes("oracle")) {
      return normalizeAnalysis(
        {
          topic: "Oracle SQL INNER JOIN vs LEFT OUTER JOIN",
          analysisType: "sql",
          difficulty: "초급~중급",
          summary:
            "INNER JOIN은 양쪽 테이블에 모두 일치하는 행만 반환하고, LEFT OUTER JOIN은 왼쪽 테이블의 모든 행을 유지하면서 일치하지 않는 오른쪽 컬럼을 NULL로 채웁니다. (데모 모드 결과)",
          coreConcepts: ["INNER JOIN", "LEFT OUTER JOIN", "NULL 처리", "인덱스"],
          mermaidDiagram: `flowchart LR
  A[EMPLOYEES 기준 테이블] --> B{부서 ID 일치?}
  B -- 일치 --> C[양쪽 컬럼 결합 출력]
  B -- 불일치 --> D{JOIN 유형}
  D -- INNER --> E[결과에서 제외]
  D -- LEFT OUTER --> F[부서 컬럼 NULL로 유지]`,
          steps: [
            {
              step: 1,
              title: "기준 테이블 선정",
              explanation: "누락되면 안 되는 기준 엔티티(예: EMPLOYEES)를 FROM 절 왼쪽에 배치합니다.",
              relatedConcept: "Driving Table",
              codeExample: "FROM EMPLOYEES e\nLEFT JOIN DEPARTMENTS d ON e.DEPT_ID = d.DEPT_ID"
            },
            {
              step: 2,
              title: "WHERE 조건 위치 주의",
              explanation: "LEFT JOIN 후 오른쪽 테이블 컬럼을 WHERE 절에서 필터링하면 INNER JOIN처럼 동작할 수 있습니다.",
              relatedConcept: "ON vs WHERE",
              codeExample: "-- 올바른 예: ON 절에 조건 배치\nLEFT JOIN DEPARTMENTS d\n  ON e.DEPT_ID = d.DEPT_ID AND d.USE_YN = 'Y'"
            }
          ],
          practicalExamples: [
            {
              title: "NULL 기본값 처리",
              description: "Oracle NVL 함수로 부서 미배정 사원 표시",
              code: "SELECT e.EMP_NAME, NVL(d.DEPT_NAME, '미배정') AS DEPT_NAME\nFROM EMPLOYEES e\nLEFT JOIN DEPARTMENTS d ON e.DEPT_ID = d.DEPT_ID;"
            }
          ],
          importantNotes: [
            "조인 키 컬럼(DEPT_ID)에 인덱스가 없으면 풀 스캔 비용이 커질 수 있습니다.",
            "Oracle 전용 (+) 기호 대신 표준 ANSI JOIN 구문 사용이 권장됩니다."
          ],
          commonMisconceptions: [
            "LEFT JOIN은 항상 INNER JOIN보다 느리다는 오해 (실행 계획과 데이터 분포에 따라 다름)."
          ],
          followUpSuggestions: [
            "ON 절과 WHERE 절 조건 차이를 예제로 더 설명해줘",
            "실행 계획에서 Hash Join과 Nested Loop Join 차이는?"
          ]
        },
        type
      );
    }

    return normalizeAnalysis(
      {
        topic: inputText ? inputText.slice(0, 42) + (inputText.length > 42 ? "..." : "") : "이미지 기술 분석 (데모)",
        analysisType: type,
        difficulty: "초급~중급",
        summary:
          "현재 데모 모드로 동작 중입니다. Vercel 환경 변수(GEMINI_API_KEY)를 설정하거나 우측 상단 'API 설정'에 키를 입력하면 입력 텍스트·이미지 기반의 실시간 Gemini AI 분석이 수행됩니다.",
        coreConcepts: ["클라이언트 요청", "계층 분리", "데이터 흐름", "시각화"],
        mermaidDiagram: `flowchart LR
  A[Client] --> B[Controller]
  B --> C[Service]
  C --> D[Repository / MyBatis]
  D --> E[(Database)]
  E --> D --> C --> B --> A`,
        steps: [
          {
            step: 1,
            title: "요청 수신 및 검증",
            explanation: "Controller 계층이 HTTP 요청을 받아 파라미터와 인증 정보를 검증합니다.",
            relatedConcept: "REST API",
            codeExample: '@GetMapping("/api/orders")\npublic List<OrderDto> list() {\n  return orderService.findAll();\n}'
          },
          {
            step: 2,
            title: "비즈니스 로직 및 트랜잭션",
            explanation: "Service 계층이 핵심 규칙을 처리하고 @Transactional로 원자성을 보장합니다.",
            relatedConcept: "Transaction Boundary",
            codeExample: "@Transactional(readOnly = true)\npublic List<OrderDto> findAll() {\n  return orderMapper.selectOrders();\n}"
          },
          {
            step: 3,
            title: "데이터 조회 및 응답 직렬화",
            explanation: "DB 결과를 DTO로 매핑해 JSON 형태로 클라이언트에 반환합니다.",
            relatedConcept: "DTO / Serialization",
            codeExample: '{ "status": "ok", "count": 12 }'
          }
        ],
        practicalExamples: [
          {
            title: "표준 응답 포맷 예시",
            description: "프론트엔드 연동 시 일관된 구조 유지",
            code: '{\n  "success": true,\n  "data": [],\n  "error": null\n}'
          }
        ],
        importantNotes: [
          "실제 AI 분석과 이미지 판독을 위해서는 Gemini API 연결이 필요합니다.",
          "운영 서비스에서는 API 키를 브라우저가 아닌 서버리스 함수(/api/analyze) 환경 변수에 보관하세요."
        ],
        commonMisconceptions: [
          "Controller에 비즈니스 로직과 SQL을 직접 넣어도 유지보수에 문제가 없다는 오해."
        ],
        followUpSuggestions: [
          "트랜잭션 전파 옵션 REQUIRED와 REQUIRES_NEW 차이는?",
          "이 흐름을 시퀀스 다이어그램으로 설명해줘"
        ]
      },
      type
    );
  }

  function getDemoQuiz(analysis) {
    const topic = analysis?.topic || "현재 주제";
    const c0 = (analysis?.coreConcepts && analysis.coreConcepts[0]) || "계층 분리";
    return [
      {
        question: `'${topic}'에서 핵심 개념으로 가장 적절한 것은?`,
        options: [c0, "CSS 색상 지정", "하드웨어 팬 속도 조절", "프린터 드라이버 설치"],
        correctIndex: 0,
        explanation: `분석 결과의 핵심 개념 목록 첫 번째 항목인 '${c0}'이(가) 정답입니다.`
      },
      {
        question: "DevLens에서 복잡한 흐름을 안전하게 시각화하는 방식은?",
        options: [
          "AI가 만든 임의의 JavaScript 실행",
          "Mermaid.js strict 모드 렌더링",
          "검증 없는 HTML 직접 삽입",
          "브라우저 플러그인 강제 설치"
        ],
        correctIndex: 1,
        explanation: "보안과 안정성을 위해 securityLevel: 'strict' 설정으로 Mermaid.js 다이어그램을 렌더링합니다."
      },
      {
        question: "운영 배포 시 Gemini API 키를 보관하는 가장 안전한 위치는?",
        options: [
          "프론트엔드 index.html 주석",
          "공개 GitHub 저장소 README",
          "서버리스 함수 환경 변수",
          "URL 쿼리스트링"
        ],
        correctIndex: 2,
        explanation: "키 노출을 방지하기 위해 Vercel 등 서버 측 환경 변수에 보관하고 /api/analyze로 호출해야 합니다."
      }
    ];
  }

  /* ---------- API Calls (Serverless -> Direct Key -> Demo) ---------- */
  async function callBackend(action, payload) {
    // 1. Try serverless endpoint unless known unavailable
    if (serverAvailable !== false) {
      try {
        const res = await fetchWithTimeout(SERVER_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, ...payload })
        });
        if (res.ok) {
          serverAvailable = true;
          updateModeBadge();
          const json = await res.json();
          if (json && json.data) return json.data;
        } else if (res.status === 404 || res.status === 405) {
          serverAvailable = false;
          updateModeBadge();
        } else {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || `서버 오류 (${res.status})`);
        }
      } catch (err) {
        if (err.name === "AbortError") throw new Error("요청 시간이 초과되었습니다 (30초).");
        // Network/static host 404 fallback
        if (serverAvailable === null) {
          serverAvailable = false;
          updateModeBadge();
        } else if (serverAvailable === true) {
          throw err;
        }
      }
    }

    // 2. Try direct browser API key
    const apiKey = (localStorage.getItem(API_KEY_STORAGE) || "").trim();
    if (apiKey) {
      return await callGeminiDirect(apiKey, action, payload);
    }

    // 3. Demo fallback
    return null;
  }

  function buildDirectPrompt(action, payload) {
    if (action === "analyze") {
      return `당신은 개발자용 시각적 기술 학습 AI 'DevLens'입니다.
한국어로 정확하게 답변하고, 모르는 내용이나 이미지에 보이지 않는 정보는 절대 지어내지 마세요.
반드시 아래 JSON 스키마로만 응답하세요.
{
  "topic": "주제",
  "analysisType": "${payload.type || "auto"}",
  "difficulty": "입문|초급|중급|고급",
  "summary": "핵심 요약",
  "coreConcepts": ["개념1", "개념2"],
  "mermaidDiagram": "flowchart TD\\n  A[시작] --> B[끝]",
  "steps": [{ "step": 1, "title": "단계 제목", "explanation": "설명", "relatedConcept": "관련 개념", "codeExample": "코드 예시" }],
  "practicalExamples": [{ "title": "예제 제목", "description": "설명", "code": "코드" }],
  "importantNotes": ["주의사항"],
  "commonMisconceptions": ["흔한 오해"],
  "followUpSuggestions": ["추천 후속 질문1", "추천 후속 질문2"]
}
분석 유형: ${payload.type || "auto"}
사용자 입력:
${payload.text || "(첨부 이미지 분석 요청)"}`;
    }

    if (action === "followup") {
      return `당신은 DevLens AI입니다. 이전 분석 맥락을 유지하여 후속 질문에 한국어로 명확하고 간결하게 답하세요.
이전 분석 요약:
- 주제: ${payload.context?.topic || ""}
- 요약: ${payload.context?.summary || ""}
- 핵심 개념: ${(payload.context?.coreConcepts || []).join(", ")}

후속 질문: ${payload.question}`;
    }

    if (action === "quiz") {
      return `당신은 DevLens AI입니다. 아래 분석 내용을 바탕으로 정확히 3개의 객관식 퀴즈를 JSON으로만 반환하세요.
{
  "questions": [
    { "question": "문제", "options": ["보기1", "보기2", "보기3", "보기4"], "correctIndex": 0, "explanation": "해설" }
  ]
}
분석 주제: ${payload.context?.topic || ""}
요약: ${payload.context?.summary || ""}
핵심 개념: ${(payload.context?.coreConcepts || []).join(", ")}`;
    }
    return "";
  }

  async function callGeminiDirect(apiKey, action, payload) {
    const prompt = buildDirectPrompt(action, payload);
    const parts = [{ text: prompt }];
    if (action === "analyze" && payload.imageBase64 && payload.imageMime) {
      parts.push({ inlineData: { mimeType: payload.imageMime, data: payload.imageBase64 } });
    }

    const body = { contents: [{ parts }] };
    if (action === "analyze" || action === "quiz") {
      body.generationConfig = { responseMimeType: "application/json" };
    }

    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }
    );

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const msg = errBody?.error?.message || `HTTP ${res.status}`;
      throw new Error(`Gemini API 오류: ${msg}`);
    }

    const json = await res.json();
    const rawText = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    if (action === "followup") return { answer: rawText.trim() };
    return safeParseJson(rawText);
  }

  /* ---------- Safe DOM Rendering (No XSS) ---------- */
  async function renderDiagram(code) {
    const target = document.getElementById("mermaid-render");
    const rawEl = document.getElementById("mermaid-raw");
    const cleanCode = String(code || "").trim();
    rawEl.textContent = cleanCode;

    if (!cleanCode) {
      target.textContent = "표시할 다이어그램 데이터가 없습니다.";
      target.className = "text-xs text-slate-400";
      return;
    }

    const id = "mermaid-" + Date.now() + "-" + Math.floor(Math.random() * 1000);
    const cleanupMermaidError = () => {
      const errEl = document.getElementById("d" + id);
      if (errEl) errEl.remove();
      document.querySelectorAll('div[id^="dmermaid-"], svg[id^="mermaid-"]').forEach((node) => {
        if (!node.closest("#mermaid-render")) node.remove();
      });
    };

    try {
      if (typeof window.mermaid.parse === "function") {
        const isValid = await window.mermaid.parse(cleanCode, { suppressErrors: true });
        if (!isValid) {
          throw new Error("Invalid Mermaid syntax");
        }
      }
      const { svg } = await window.mermaid.render(id, cleanCode);
      cleanupMermaidError();
      target.innerHTML = svg; // Safe SVG returned by Mermaid in strict mode
      target.className = "origin-top-left transition-transform inline-block min-w-full";
      target.style.transform = `scale(${currentZoom})`;
      document.getElementById("zoom-label").textContent = `${Math.round(currentZoom * 100)}%`;
    } catch {
      cleanupMermaidError();
      target.textContent = "다이어그램 구문 오류로 렌더링하지 못했습니다. 우측 '소스' 버튼으로 원본 코드를 확인하세요.";
      target.className = "text-xs text-amber-300";
    }
  }

  function renderBulletList(containerId, items, emptyMessage) {
    const el = document.getElementById(containerId);
    el.textContent = "";
    const list = Array.isArray(items) && items.length > 0 ? items : [emptyMessage];
    list.forEach((text) => {
      const li = document.createElement("li");
      li.textContent = text;
      li.className = "leading-relaxed";
      el.appendChild(li);
    });
  }

  function renderResult(data) {
    currentAnalysis = data;
    currentZoom = 1;
    currentQuiz = [];

    document.getElementById("output-empty").classList.add("hidden");
    document.getElementById("output-loading").classList.add("hidden");
    document.getElementById("output-error").classList.add("hidden");
    document.getElementById("output-result").classList.remove("hidden");

    document.getElementById("res-topic").textContent = data.topic;
    document.getElementById("res-difficulty").textContent = data.difficulty;
    document.getElementById("res-type-badge").textContent = TYPE_LABELS[data.analysisType] || data.analysisType;
    document.getElementById("res-summary").textContent = data.summary;

    const conceptsEl = document.getElementById("res-concepts");
    conceptsEl.textContent = "";
    (data.coreConcepts || []).forEach((concept) => {
      const span = document.createElement("span");
      span.className = "text-xs px-2 py-0.5 rounded bg-[#161f33] border border-[#1f293d] text-slate-300";
      span.textContent = concept;
      conceptsEl.appendChild(span);
    });

    const stepsEl = document.getElementById("res-steps");
    stepsEl.textContent = "";
    (data.steps || []).forEach((s) => {
      const card = document.createElement("div");
      card.className = "p-3.5 rounded-lg bg-[#0a0e1a] border border-[#1f293d] space-y-1.5";

      const head = document.createElement("div");
      head.className = "flex flex-wrap items-center justify-between gap-2";

      const title = document.createElement("p");
      title.className = "text-xs font-semibold text-blue-300";
      title.textContent = `Step ${s.step}. ${s.title}`;
      head.appendChild(title);

      if (s.relatedConcept) {
        const tag = document.createElement("span");
        tag.className = "text-[10px] px-1.5 py-0.5 rounded bg-[#161f33] text-slate-400 border border-[#1f293d]";
        tag.textContent = s.relatedConcept;
        head.appendChild(tag);
      }

      const exp = document.createElement("p");
      exp.className = "text-xs text-slate-300 leading-relaxed whitespace-pre-line";
      exp.textContent = s.explanation;

      card.appendChild(head);
      card.appendChild(exp);

      if (s.codeExample) {
        const pre = document.createElement("pre");
        pre.className = "mt-2 p-2.5 rounded bg-[#111827] border border-[#1f293d] text-[11px] text-emerald-200 overflow-x-auto";
        pre.textContent = s.codeExample;
        card.appendChild(pre);
      }
      stepsEl.appendChild(card);
    });

    const examplesEl = document.getElementById("res-examples");
    examplesEl.textContent = "";
    if ((data.practicalExamples || []).length === 0) {
      const empty = document.createElement("p");
      empty.className = "text-slate-500";
      empty.textContent = "제공된 실전 예제가 없습니다.";
      examplesEl.appendChild(empty);
    } else {
      data.practicalExamples.forEach((ex) => {
        const box = document.createElement("div");
        box.className = "p-2.5 rounded bg-[#0a0e1a] border border-[#1f293d] space-y-1";
        const t = document.createElement("p");
        t.className = "font-semibold text-slate-200";
        t.textContent = ex.title;
        box.appendChild(t);
        if (ex.description) {
          const d = document.createElement("p");
          d.className = "text-slate-400";
          d.textContent = ex.description;
          box.appendChild(d);
        }
        if (ex.code) {
          const pre = document.createElement("pre");
          pre.className = "p-2 rounded bg-[#111827] text-[11px] text-slate-200 overflow-x-auto";
          pre.textContent = ex.code;
          box.appendChild(pre);
        }
        examplesEl.appendChild(box);
      });
    }

    renderBulletList("res-notes", data.importantNotes, "별도 주의사항이 없습니다.");
    renderBulletList("res-misconceptions", data.commonMisconceptions, "별도 오해 항목이 없습니다.");

    // Follow-up suggestions
    const sugEl = document.getElementById("followup-suggestions");
    sugEl.textContent = "";
    (data.followUpSuggestions || []).forEach((s) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "text-[11px] px-2.5 py-1 rounded-full bg-[#161f33] hover:bg-[#1f293d] border border-[#1f293d] text-slate-300 transition";
      btn.textContent = s;
      btn.onclick = () => {
        document.getElementById("followup-input").value = s;
        handleFollowUp();
      };
      sugEl.appendChild(btn);
    });

    document.getElementById("followup-thread").textContent = "";
    document.getElementById("quiz-container").textContent = "";
    document.getElementById("quiz-actions").classList.add("hidden");
    document.getElementById("quiz-score").textContent = "";

    renderDiagram(data.mermaidDiagram);
  }

  /* ---------- Follow-up ---------- */
  async function handleFollowUp() {
    const input = document.getElementById("followup-input");
    const question = input.value.trim();
    if (!question || !currentAnalysis) return;

    const btn = document.getElementById("btn-followup");
    btn.disabled = true;
    btn.textContent = "답변 중...";

    const thread = document.getElementById("followup-thread");
    const item = document.createElement("div");
    item.className = "p-3 rounded-lg bg-[#0a0e1a] border border-[#1f293d] space-y-1.5 text-xs";

    const qEl = document.createElement("p");
    qEl.className = "font-semibold text-blue-300";
    qEl.textContent = `Q. ${question}`;

    const aEl = document.createElement("div");
    aEl.className = "text-slate-300 leading-relaxed space-y-1";
    aEl.textContent = "답변을 생성하는 중...";

    item.appendChild(qEl);
    item.appendChild(aEl);
    thread.prepend(item);
    input.value = "";

    try {
      const res = await callBackend("followup", { question, context: currentAnalysis });
      if (res && res.answer) {
        renderMarkdownInto(aEl, res.answer);
      } else {
        aEl.textContent = `[데모 모드] '${currentAnalysis.topic}'의 핵심 개념(${(currentAnalysis.coreConcepts || []).join(", ") || "기본 원리"})을 기준으로 살펴보면, 질문하신 '${question}'에 대한 상세 AI 답변은 API 설정 또는 Vercel 서버리스 배포 후 실시간으로 생성됩니다.`;
      }
    } catch (err) {
      aEl.className = "text-red-300";
      aEl.textContent = `답변 생성 실패: ${err.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = "질문하기";
    }
  }

  /* ---------- Quiz (3 MCQs) ---------- */
  function renderQuizUI(questions) {
    currentQuiz = questions;
    const container = document.getElementById("quiz-container");
    container.textContent = "";

    questions.forEach((q, qIdx) => {
      const card = document.createElement("div");
      card.className = "p-3.5 rounded-lg bg-[#0a0e1a] border border-[#1f293d] space-y-2";

      const title = document.createElement("p");
      title.className = "text-xs font-semibold text-slate-100";
      title.textContent = `Q${qIdx + 1}. ${q.question}`;
      card.appendChild(title);

      const optsWrap = document.createElement("div");
      optsWrap.className = "space-y-1.5";
      q.options.forEach((optText, oIdx) => {
        const label = document.createElement("label");
        label.className = "flex items-start gap-2 text-xs text-slate-300 cursor-pointer p-1.5 rounded hover:bg-[#161f33]";
        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = `quiz-q-${qIdx}`;
        radio.value = String(oIdx);
        radio.className = "mt-0.5 accent-violet-500";
        const span = document.createElement("span");
        span.textContent = optText;
        label.appendChild(radio);
        label.appendChild(span);
        optsWrap.appendChild(label);
      });
      card.appendChild(optsWrap);

      const feedback = document.createElement("p");
      feedback.id = `quiz-feedback-${qIdx}`;
      feedback.className = "hidden text-[11px] pt-1 leading-relaxed";
      card.appendChild(feedback);

      container.appendChild(card);
    });

    document.getElementById("quiz-score").textContent = "보기를 선택하고 채점하기를 누르세요.";
    document.getElementById("quiz-actions").classList.remove("hidden");
  }

  async function handleGenerateQuiz() {
    if (!currentAnalysis) return;
    const btn = document.getElementById("btn-generate-quiz");
    btn.disabled = true;
    btn.textContent = "생성 중...";
    try {
      const res = await callBackend("quiz", { context: currentAnalysis });
      const questions = res ? normalizeQuiz(res) : getDemoQuiz(currentAnalysis);
      renderQuizUI(questions.length > 0 ? questions : getDemoQuiz(currentAnalysis));
    } catch (err) {
      showToast(`퀴즈 생성 오류: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = "퀴즈 생성";
    }
  }

  function handleSubmitQuiz() {
    if (!currentQuiz.length) return;
    let score = 0;
    currentQuiz.forEach((q, qIdx) => {
      const checked = document.querySelector(`input[name="quiz-q-${qIdx}"]:checked`);
      const fb = document.getElementById(`quiz-feedback-${qIdx}`);
      fb.classList.remove("hidden");
      if (!checked) {
        fb.className = "text-[11px] pt-1 text-amber-300";
        fb.textContent = `미선택 · 정답: ${q.options[q.correctIndex]} — ${q.explanation}`;
        return;
      }
      const chosen = Number(checked.value);
      if (chosen === q.correctIndex) {
        score += 1;
        fb.className = "text-[11px] pt-1 text-emerald-300";
        fb.textContent = `정답! — ${q.explanation}`;
      } else {
        fb.className = "text-[11px] pt-1 text-rose-300";
        fb.textContent = `오답 · 정답: ${q.options[q.correctIndex]} — ${q.explanation}`;
      }
    });
    document.getElementById("quiz-score").textContent = `점수: ${score} / ${currentQuiz.length}`;
  }

  /* ---------- History Drawer ---------- */
  async function refreshHistoryUI(filter = "") {
    const records = await getAllRecords();
    document.getElementById("history-count").textContent = String(records.length);
    const list = document.getElementById("history-list");
    list.textContent = "";

    const q = filter.trim().toLowerCase();
    const filtered = records.filter((r) => {
      const topic = (r.topic || "").toLowerCase();
      const concepts = (r.coreConcepts || []).join(" ").toLowerCase();
      return !q || topic.includes(q) || concepts.includes(q);
    });

    if (filtered.length === 0) {
      const empty = document.createElement("p");
      empty.className = "text-xs text-slate-500 text-center py-8";
      empty.textContent = q ? "검색 결과가 없습니다." : "저장된 학습 기록이 없습니다.";
      list.appendChild(empty);
      return;
    }

    filtered.forEach((r) => {
      const row = document.createElement("div");
      row.className = "p-3 rounded-lg bg-[#0a0e1a] border border-[#1f293d] flex items-center justify-between gap-2";

      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "text-left flex-1 min-w-0";

      const t = document.createElement("p");
      t.className = "text-xs font-medium text-slate-200 truncate";
      t.textContent = r.topic || "제목 없음";

      const d = document.createElement("p");
      d.className = "text-[11px] text-slate-500 mt-0.5";
      d.textContent = new Date(r.createdAt).toLocaleString("ko-KR");

      openBtn.appendChild(t);
      openBtn.appendChild(d);
      openBtn.onclick = () => {
        renderResult(r);
        document.getElementById("history-drawer").classList.add("hidden");
      };

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "text-xs text-red-400 hover:text-red-300 px-2 py-1 shrink-0";
      delBtn.textContent = "삭제";
      delBtn.onclick = async () => {
        await deleteRecord(r.id);
        refreshHistoryUI(document.getElementById("history-search").value);
      };

      row.appendChild(openBtn);
      row.appendChild(delBtn);
      list.appendChild(row);
    });
  }

  /* ---------- Init ---------- */
  document.addEventListener("DOMContentLoaded", async () => {
    await openDB();
    updateModeBadge();
    await refreshHistoryUI();

    const inputEl = document.getElementById("input-text");
    const updateCount = () => {
      document.getElementById("char-count").textContent = `${inputEl.value.length.toLocaleString()} / ${MAX_TEXT_LENGTH.toLocaleString()}`;
    };
    inputEl.addEventListener("input", updateCount);

    document.getElementById("btn-clear").onclick = () => {
      inputEl.value = "";
      updateCount();
    };

    document.querySelectorAll(".example-btn").forEach((btn) => {
      btn.onclick = () => {
        inputEl.value = EXAMPLES[btn.dataset.example] || "";
        updateCount();
      };
    });

    const imageInput = document.getElementById("image-input");
    const imageError = document.getElementById("image-error");
    imageInput.onchange = (e) => {
      imageError.classList.add("hidden");
      const file = e.target.files?.[0];
      if (!file) return;
      if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
        imageError.textContent = "JPG, PNG, WebP 형식의 이미지만 업로드할 수 있습니다.";
        imageError.classList.remove("hidden");
        imageInput.value = "";
        return;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        imageError.textContent = "이미지 파일 크기는 5MB 이하여야 합니다.";
        imageError.classList.remove("hidden");
        imageInput.value = "";
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        uploadedImageBase64 = result.split(",")[1] || null;
        uploadedImageMime = file.type;
        document.getElementById("image-preview").src = result;
        document.getElementById("image-meta").textContent = `${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
        document.getElementById("image-preview-wrap").classList.remove("hidden");
      };
      reader.onerror = () => {
        imageError.textContent = "이미지 파일을 읽는 중 오류가 발생했습니다.";
        imageError.classList.remove("hidden");
      };
      reader.readAsDataURL(file);
    };

    document.getElementById("btn-remove-image").onclick = () => {
      uploadedImageBase64 = null;
      uploadedImageMime = null;
      imageInput.value = "";
      imageError.classList.add("hidden");
      document.getElementById("image-preview-wrap").classList.add("hidden");
    };

    document.getElementById("btn-analyze").onclick = async () => {
      const text = inputEl.value.trim();
      const type = document.getElementById("analysis-type").value;
      if (!text && !uploadedImageBase64) {
        showToast("분석할 텍스트나 이미지를 입력하세요.");
        return;
      }
      const analyzeBtn = document.getElementById("btn-analyze");
      const analyzeLabel = document.getElementById("btn-analyze-label");
      analyzeBtn.disabled = true;
      analyzeLabel.textContent = "분석 중...";

      document.getElementById("output-empty").classList.add("hidden");
      document.getElementById("output-result").classList.add("hidden");
      document.getElementById("output-error").classList.add("hidden");
      document.getElementById("output-loading").classList.remove("hidden");

      try {
        const raw = await callBackend("analyze", {
          text,
          type,
          imageBase64: uploadedImageBase64,
          imageMime: uploadedImageMime
        });
        const normalized = raw ? normalizeAnalysis(raw, type) : getDemoAnalysis(text, type);
        const record = { ...normalized, id: String(Date.now()), createdAt: Date.now() };
        await saveRecord(record);
        renderResult(record);
        await refreshHistoryUI();
      } catch (err) {
        document.getElementById("output-loading").classList.add("hidden");
        const errEl = document.getElementById("output-error");
        errEl.textContent = `분석 중 오류가 발생했습니다: ${err.message}`;
        errEl.classList.remove("hidden");
      } finally {
        analyzeBtn.disabled = false;
        analyzeLabel.textContent = "시각적 분석 시작";
      }
    };

    // Diagram controls
    const applyZoom = () => {
      document.getElementById("mermaid-render").style.transform = `scale(${currentZoom})`;
      document.getElementById("zoom-label").textContent = `${Math.round(currentZoom * 100)}%`;
    };
    document.getElementById("btn-zoom-in").onclick = () => {
      currentZoom = Math.min(2.2, +(currentZoom + 0.15).toFixed(2));
      applyZoom();
    };
    document.getElementById("btn-zoom-out").onclick = () => {
      currentZoom = Math.max(0.5, +(currentZoom - 0.15).toFixed(2));
      applyZoom();
    };
    document.getElementById("btn-zoom-reset").onclick = () => {
      currentZoom = 1;
      applyZoom();
    };
    document.getElementById("btn-toggle-raw").onclick = () => {
      document.getElementById("mermaid-raw").classList.toggle("hidden");
    };
    document.getElementById("btn-copy-mermaid").onclick = async () => {
      const code = document.getElementById("mermaid-raw").textContent || "";
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        showToast("Mermaid 코드가 복사되었습니다.");
      } catch {
        showToast("복사에 실패했습니다. '소스' 보기를 이용해 주세요.");
      }
    };

    // Follow-up & Quiz
    document.getElementById("btn-followup").onclick = handleFollowUp;
    document.getElementById("followup-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleFollowUp();
    });
    document.getElementById("btn-generate-quiz").onclick = handleGenerateQuiz;
    document.getElementById("btn-submit-quiz").onclick = handleSubmitQuiz;

    // History drawer
    document.getElementById("btn-history-toggle").onclick = async () => {
      document.getElementById("history-drawer").classList.remove("hidden");
      await refreshHistoryUI(document.getElementById("history-search").value);
    };
    document.getElementById("btn-history-close").onclick = () => document.getElementById("history-drawer").classList.add("hidden");
    document.getElementById("history-search").oninput = (e) => refreshHistoryUI(e.target.value);
    document.getElementById("btn-history-clear").onclick = async () => {
      await clearAllRecords();
      await refreshHistoryUI();
      showToast("모든 학습 기록을 삭제했습니다.");
    };

    // API Modal
    document.getElementById("btn-api-settings").onclick = () => {
      document.getElementById("api-key-input").value = localStorage.getItem(API_KEY_STORAGE) || "";
      document.getElementById("api-modal").classList.remove("hidden");
    };
    document.getElementById("btn-api-cancel").onclick = () => document.getElementById("api-modal").classList.add("hidden");
    document.getElementById("btn-api-clear").onclick = () => {
      localStorage.removeItem(API_KEY_STORAGE);
      document.getElementById("api-key-input").value = "";
      updateModeBadge();
      showToast("저장된 API 키를 삭제했습니다.");
    };
    document.getElementById("btn-api-save").onclick = () => {
      const val = document.getElementById("api-key-input").value.trim();
      if (val) {
        localStorage.setItem(API_KEY_STORAGE, val);
        showToast("API 키가 저장되었습니다.");
      } else {
        localStorage.removeItem(API_KEY_STORAGE);
      }
      updateModeBadge();
      document.getElementById("api-modal").classList.add("hidden");
    };
  });
})();
