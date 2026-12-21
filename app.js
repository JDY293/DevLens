// DevLens — Core Application (Flat Root-Level Structure)
mermaid.initialize({ startOnLoad: false, theme: "dark", securityLevel: "strict" });

const DB_NAME = "DevLensDB";
const STORE_NAME = "analyses";
let db = null;
let currentAnalysis = null;
let currentZoom = 1;
let uploadedImageBase64 = null;
let uploadedImageMime = null;

const EXAMPLES = {
  spring: "Spring Boot REST API에서 클라이언트의 HTTP GET 요청이 Controller -> Service -> Repository(MyBatis) -> Oracle DB를 거쳐 JSON 응답으로 반환되는 흐름을 설명해줘.",
  sql: "Oracle SQL에서 EMPLOYEES 테이블과 DEPARTMENTS 테이블을 INNER JOIN과 LEFT OUTER JOIN으로 조회할 때의 차이점을 설명해줘.",
  error: "java.lang.NullPointerException: Cannot invoke \"String.length()\" because \"userName\" is null 에러의 원인과 해결 방법을 단계별로 설명해줘."
};

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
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
    req.onerror = () => reject(req.error);
  });
}

async function saveRecord(record) {
  if (!db) await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getAllRecords() {
  if (!db) await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result.sort((a, b) => b.createdAt - a.createdAt));
    req.onerror = () => reject(req.error);
  });
}

async function deleteRecord(id) {
  if (!db) await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function clearAllRecords() {
  if (!db) await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function getDemoFallback(inputText) {
  return {
    topic: inputText.slice(0, 40) + (inputText.length > 40 ? "..." : ""),
    difficulty: "초급~중급",
    summary: "API 키가 설정되지 않아 기본 시뮬레이션 분석 결과를 표시합니다. 우측 상단 'API 설정'에서 Gemini API 키를 입력하면 실시간 AI 분석과 맞춤형 다이어그램이 생성됩니다.",
    coreConcepts: ["요청 흐름", "계층 분리", "데이터 처리", "시각화"],
    mermaidDiagram: `flowchart LR
  A[사용자 입력] --> B[DevLens 분석]
  B --> C[핵심 개념 추출]
  B --> D[단계별 설명]
  C --> E[Mermaid 다이어그램]
  D --> E`,
    steps: [
      { step: 1, title: "입력 수집 및 전처리", explanation: "사용자가 입력한 코드, 에러 메시지 또는 질문을 구조화합니다." },
      { step: 2, title: "구조 및 흐름 분석", explanation: "핵심 컴포넌트와 데이터 흐름을 식별합니다." },
      { step: 3, title: "시각적 다이어그램 생성", explanation: "복잡한 관계를 Mermaid.js 플로우차트로 변환하여 보여줍니다." }
    ]
  };
}

async function callGeminiAnalyze(text, type) {
  const apiKey = localStorage.getItem("DEVLENS_GEMINI_API_KEY");
  if (!apiKey) return getDemoFallback(text);

  const systemPrompt = `당신은 개발자용 시각적 기술 학습 AI 'DevLens'입니다.
반드시 아래 JSON 스키마로만 응답하세요.
{
  "topic": "주제",
  "difficulty": "입문|초급|중급|고급",
  "summary": "핵심 요약",
  "coreConcepts": ["개념1", "개념2"],
  "mermaidDiagram": "flowchart TD\n  A[시작] --> B[끝]",
  "steps": [{ "step": 1, "title": "제목", "explanation": "설명" }]
}`;

  const parts = [{ text: `${systemPrompt}\n분석 유형: ${type}\n입력:\n${text}` }];
  if (uploadedImageBase64 && uploadedImageMime) {
    parts.push({ inlineData: { mimeType: uploadedImageMime, data: uploadedImageBase64 } });
  }

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { responseMimeType: "application/json" }
    })
  });

  if (!res.ok) throw new Error(`API 요청 실패 (${res.status})`);
  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
  return JSON.parse(raw);
}

async function renderDiagram(code) {
  const target = document.getElementById("mermaid-render");
  const rawEl = document.getElementById("mermaid-raw");
  rawEl.textContent = code || "";
  if (!code) {
    target.innerHTML = "<p class='text-xs text-slate-400'>다이어그램 데이터가 없습니다.</p>";
    return;
  }
  try {
    const id = "mermaid-" + Date.now();
    const { svg } = await mermaid.render(id, code);
    target.innerHTML = svg;
    target.style.transform = `scale(${currentZoom})`;
  } catch (err) {
    target.innerHTML = "<p class='text-xs text-amber-300'>다이어그램 렌더링에 실패했습니다. '소스 보기'로 원본을 확인하세요.</p>";
  }
}

function renderResult(data) {
  currentAnalysis = data;
  currentZoom = 1;
  document.getElementById("output-empty").classList.add("hidden");
  document.getElementById("output-loading").classList.add("hidden");
  document.getElementById("output-error").classList.add("hidden");
  document.getElementById("output-result").classList.remove("hidden");

  document.getElementById("res-topic").textContent = data.topic || "분석 결과";
  document.getElementById("res-difficulty").textContent = data.difficulty || "일반";
  document.getElementById("res-summary").textContent = data.summary || "";

  const conceptsEl = document.getElementById("res-concepts");
  conceptsEl.innerHTML = "";
  (data.coreConcepts || []).forEach((c) => {
    const span = document.createElement("span");
    span.className = "text-xs px-2 py-0.5 rounded bg-[#161f33] border border-[#1f293d] text-slate-300";
    span.textContent = c;
    conceptsEl.appendChild(span);
  });

  const stepsEl = document.getElementById("res-steps");
  stepsEl.innerHTML = "";
  (data.steps || []).forEach((s) => {
    const div = document.createElement("div");
    div.className = "p-3 rounded-lg bg-[#0a0e1a] border border-[#1f293d]";
    div.innerHTML = `<p class="text-xs font-semibold text-blue-300">Step ${s.step}. ${s.title}</p><p class="text-xs text-slate-300 mt-1">${s.explanation}</p>`;
    stepsEl.appendChild(div);
  });

  renderDiagram(data.mermaidDiagram);
}

async function refreshHistoryUI(filter = "") {
  const records = await getAllRecords();
  document.getElementById("history-count").textContent = String(records.length);
  const list = document.getElementById("history-list");
  list.innerHTML = "";
  const filtered = records.filter((r) => (r.topic || "").toLowerCase().includes(filter.toLowerCase()));
  filtered.forEach((r) => {
    const item = document.createElement("div");
    item.className = "p-3 rounded-lg bg-[#0a0e1a] border border-[#1f293d] flex items-center justify-between gap-2";
    const info = document.createElement("button");
    info.className = "text-left flex-1";
    info.innerHTML = `<p class="text-xs font-medium text-slate-200 truncate">${r.topic}</p><p class="text-[11px] text-slate-500">${new Date(r.createdAt).toLocaleString("ko-KR")}</p>`;
    info.onclick = () => {
      renderResult(r);
      document.getElementById("history-drawer").classList.add("hidden");
    };
    const del = document.createElement("button");
    del.className = "text-xs text-red-400 hover:text-red-300 px-1.5";
    del.textContent = "삭제";
    del.onclick = async () => {
      await deleteRecord(r.id);
      refreshHistoryUI(document.getElementById("history-search").value);
    };
    item.appendChild(info);
    item.appendChild(del);
    list.appendChild(item);
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  await openDB();
  refreshHistoryUI();

  const inputEl = document.getElementById("input-text");
  inputEl.addEventListener("input", () => {
    document.getElementById("char-count").textContent = `${inputEl.value.length.toLocaleString()} / 12,000`;
  });

  document.getElementById("btn-clear").onclick = () => {
    inputEl.value = "";
    document.getElementById("char-count").textContent = "0 / 12,000";
  };

  document.querySelectorAll(".example-btn").forEach((btn) => {
    btn.onclick = () => {
      inputEl.value = EXAMPLES[btn.dataset.example] || "";
      document.getElementById("char-count").textContent = `${inputEl.value.length.toLocaleString()} / 12,000`;
    };
  });

  document.getElementById("image-input").onchange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      alert("이미지 크기는 5MB 이하만 업로드할 수 있습니다.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      uploadedImageBase64 = result.split(",")[1];
      uploadedImageMime = file.type;
      document.getElementById("image-preview").src = result;
      document.getElementById("image-preview-wrap").classList.remove("hidden");
    };
    reader.readAsDataURL(file);
  };

  document.getElementById("btn-remove-image").onclick = () => {
    uploadedImageBase64 = null;
    uploadedImageMime = null;
    document.getElementById("image-input").value = "";
    document.getElementById("image-preview-wrap").classList.add("hidden");
  };

  document.getElementById("btn-analyze").onclick = async () => {
    const text = inputEl.value.trim();
    if (!text && !uploadedImageBase64) {
      alert("분석할 텍스트나 이미지를 입력하세요.");
      return;
    }
    document.getElementById("output-empty").classList.add("hidden");
    document.getElementById("output-result").classList.add("hidden");
    document.getElementById("output-error").classList.add("hidden");
    document.getElementById("output-loading").classList.remove("hidden");
    try {
      const result = await callGeminiAnalyze(text, document.getElementById("analysis-type").value);
      const record = { ...result, id: String(Date.now()), createdAt: Date.now() };
      await saveRecord(record);
      renderResult(record);
      refreshHistoryUI();
    } catch (err) {
      document.getElementById("output-loading").classList.add("hidden");
      const errEl = document.getElementById("output-error");
      errEl.textContent = "오류가 발생했습니다: " + err.message;
      errEl.classList.remove("hidden");
    }
  };

  document.getElementById("btn-zoom-in").onclick = () => {
    currentZoom = Math.min(2, +(currentZoom + 0.15).toFixed(2));
    document.getElementById("mermaid-render").style.transform = `scale(${currentZoom})`;
  };
  document.getElementById("btn-zoom-out").onclick = () => {
    currentZoom = Math.max(0.5, +(currentZoom - 0.15).toFixed(2));
    document.getElementById("mermaid-render").style.transform = `scale(${currentZoom})`;
  };
  document.getElementById("btn-toggle-raw").onclick = () => {
    document.getElementById("mermaid-raw").classList.toggle("hidden");
  };

  document.getElementById("btn-history-toggle").onclick = () => {
    document.getElementById("history-drawer").classList.remove("hidden");
    refreshHistoryUI();
  };
  document.getElementById("btn-history-close").onclick = () => document.getElementById("history-drawer").classList.add("hidden");
  document.getElementById("history-search").oninput = (e) => refreshHistoryUI(e.target.value);
  document.getElementById("btn-history-clear").onclick = async () => {
    await clearAllRecords();
    refreshHistoryUI();
  };

  document.getElementById("btn-api-settings").onclick = () => {
    document.getElementById("api-key-input").value = localStorage.getItem("DEVLENS_GEMINI_API_KEY") || "";
    document.getElementById("api-modal").classList.remove("hidden");
  };
  document.getElementById("btn-api-cancel").onclick = () => document.getElementById("api-modal").classList.add("hidden");
  document.getElementById("btn-api-save").onclick = () => {
    localStorage.setItem("DEVLENS_GEMINI_API_KEY", document.getElementById("api-key-input").value.trim());
    document.getElementById("api-modal").classList.add("hidden");
  };

  document.getElementById("btn-followup").onclick = () => {
    const q = document.getElementById("followup-input").value.trim();
    if (!q || !currentAnalysis) return;
    document.getElementById("followup-answer").innerHTML = `<p class="text-slate-400">질문: ${q}</p><p class="text-slate-200 mt-1">현재 주제('${currentAnalysis.topic}')를 기준으로 실시간 Gemini API 연동 후 상세 답변을 받을 수 있습니다.</p>`;
  };

  document.getElementById("btn-generate-quiz").onclick = () => {
    if (!currentAnalysis) return;
    document.getElementById("quiz-container").innerHTML = `
      <div class="p-2 rounded bg-[#0a0e1a] border border-[#1f293d]">
        <p class="font-medium text-slate-200">Q1. '${currentAnalysis.topic}'의 핵심 개념으로 올바른 것은?</p>
        <p class="text-slate-400 mt-1">정답: ${(currentAnalysis.coreConcepts && currentAnalysis.coreConcepts[0]) || "핵심 개념"}</p>
      </div>`;
  };
});
