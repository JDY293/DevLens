// Vercel Serverless Function: /api/analyze
// Keeps GEMINI_API_KEY strictly on the server side.

const GEMINI_MODEL = "gemini-2.5-flash";
const MAX_TEXT_LENGTH = 12000;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

function safeParseJson(text) {
  const cleaned = String(text || "")
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned);
}

function buildPrompt(action, body) {
  if (action === "analyze") {
    return `당신은 개발자용 시각적 기술 학습 AI 'DevLens'입니다.
한국어로 정확하게 답변하고, 확인되지 않은 API나 이미지에 보이지 않는 내용은 지어내지 마세요.
반드시 아래 JSON 스키마로만 응답하세요.
{
  "topic": "주제",
  "analysisType": "${body.type || "auto"}",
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
분석 유형: ${body.type || "auto"}
사용자 입력:
${body.text || "(첨부 이미지 분석 요청)"}`;
  }

  if (action === "followup") {
    return `당신은 DevLens AI입니다. 이전 분석 맥락을 유지하여 후속 질문에 한국어로 명확하게 답하세요.
이전 분석 주제: ${body.context?.topic || ""}
요약: ${body.context?.summary || ""}
핵심 개념: ${(body.context?.coreConcepts || []).join(", ")}
후속 질문: ${body.question || ""}`;
  }

  if (action === "quiz") {
    return `당신은 DevLens AI입니다. 아래 분석 내용을 바탕으로 정확히 3개의 객관식 퀴즈를 JSON으로만 반환하세요.
{
  "questions": [
    { "question": "문제", "options": ["보기1", "보기2", "보기3", "보기4"], "correctIndex": 0, "explanation": "해설" }
  ]
}
분석 주제: ${body.context?.topic || ""}
요약: ${body.context?.summary || ""}
핵심 개념: ${(body.context?.coreConcepts || []).join(", ")}`;
  }

  throw new Error("지원하지 않는 action입니다.");
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: "서버에 GEMINI_API_KEY 환경 변수가 설정되지 않았습니다." });
  }

  const body = req.body || {};
  const action = body.action || "analyze";

  if (action === "analyze") {
    const text = String(body.text || "");
    if (!text.trim() && !body.imageBase64) {
      return res.status(400).json({ error: "분석할 텍스트 또는 이미지가 필요합니다." });
    }
    if (text.length > MAX_TEXT_LENGTH) {
      return res.status(400).json({ error: `텍스트는 최대 ${MAX_TEXT_LENGTH}자까지 가능합니다.` });
    }
    if (body.imageBase64 && !ALLOWED_IMAGE_TYPES.includes(body.imageMime)) {
      return res.status(400).json({ error: "지원하지 않는 이미지 형식입니다." });
    }
  }

  try {
    const prompt = buildPrompt(action, body);
    const parts = [{ text: prompt }];
    if (action === "analyze" && body.imageBase64 && body.imageMime) {
      parts.push({
        inlineData: {
          mimeType: body.imageMime,
          data: body.imageBase64
        }
      });
    }

    const payload = { contents: [{ parts }] };
    if (action === "analyze" || action === "quiz") {
      payload.generationConfig = { responseMimeType: "application/json" };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 28000);
    const apiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal
      }
    ).finally(() => clearTimeout(timer));

    if (!apiRes.ok) {
      const errJson = await apiRes.json().catch(() => ({}));
      return res.status(apiRes.status).json({ error: errJson?.error?.message || "Gemini API 오류" });
    }

    const json = await apiRes.json();
    const rawText = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";

    if (action === "followup") {
      return res.status(200).json({ data: { answer: rawText.trim() } });
    }
    return res.status(200).json({ data: safeParseJson(rawText) });
  } catch (err) {
    return res.status(500).json({ error: err.message || "서버 내부 오류" });
  }
};
