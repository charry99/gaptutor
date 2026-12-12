// Pure helpers for GapTutor. No platform imports, so node --test can cover them.
export const LIMITS = {
  materialMax: 12000,
  answerMax: 2000,
  questionMax: 500,
  historyMax: 20,
};

/** Extract the first JSON object from model output (handles ```json fences). */
export function extractJson(text) {
  if (typeof text !== 'string') return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Validate a plan payload from the model. Returns {ok, plan} or {ok:false, reason}. */
export function validatePlan(obj) {
  if (!obj || typeof obj !== 'object') return { ok: false, reason: 'not an object' };
  if (!Array.isArray(obj.concepts) || obj.concepts.length < 2 || obj.concepts.length > 8) {
    return { ok: false, reason: 'concepts must be 2-8 items' };
  }
  if (!Array.isArray(obj.questions) || obj.questions.length < 3 || obj.questions.length > 8) {
    return { ok: false, reason: 'questions must be 3-8 items' };
  }
  const conceptIds = new Set();
  for (const c of obj.concepts) {
    if (!c || typeof c.id !== 'string' || !c.id || typeof c.name !== 'string' || !c.name) {
      return { ok: false, reason: 'bad concept' };
    }
    if (typeof c.plain !== 'string' || !c.plain) return { ok: false, reason: 'concept needs a plain-language note' };
    conceptIds.add(c.id);
  }
  for (const q of obj.questions) {
    if (!q || typeof q.text !== 'string' || q.text.trim().length < 10) return { ok: false, reason: 'bad question text' };
    if (!conceptIds.has(q.conceptId)) return { ok: false, reason: 'question references unknown concept' };
    if (!Number.isInteger(q.difficulty) || q.difficulty < 1 || q.difficulty > 5) return { ok: false, reason: 'difficulty must be 1-5' };
    if (!Array.isArray(q.keyPoints) || q.keyPoints.length < 1 || q.keyPoints.length > 5) return { ok: false, reason: 'keyPoints must be 1-5 items' };
  }
  return { ok: true, plan: obj };
}

export function validateJudge(obj) {
  if (!obj || typeof obj !== 'object') return { ok: false, reason: 'not an object' };
  if (!['understood', 'partial', 'missed'].includes(obj.verdict)) return { ok: false, reason: 'bad verdict' };
  if (!Number.isInteger(obj.score) || obj.score < 0 || obj.score > 100) return { ok: false, reason: 'score must be 0-100' };
  if (typeof obj.explanation !== 'string' || obj.explanation.trim().length < 10) return { ok: false, reason: 'explanation too short' };
  if (!Array.isArray(obj.weakSpots)) return { ok: false, reason: 'weakSpots must be an array' };
  for (const w of obj.weakSpots) {
    if (typeof w !== 'string' || !w.trim()) return { ok: false, reason: 'bad weak spot' };
  }
  return { ok: true, judge: obj };
}

export function validateQuestion(obj) {
  if (!obj || typeof obj !== 'object') return { ok: false, reason: 'not an object' };
  if (typeof obj.text !== 'string' || obj.text.trim().length < 10) return { ok: false, reason: 'bad question text' };
  if (typeof obj.conceptId !== 'string' || !obj.conceptId) return { ok: false, reason: 'bad conceptId' };
  if (!Number.isInteger(obj.difficulty) || obj.difficulty < 1 || obj.difficulty > 5) return { ok: false, reason: 'difficulty must be 1-5' };
  if (!Array.isArray(obj.keyPoints) || obj.keyPoints.length < 1) return { ok: false, reason: 'keyPoints missing' };
  return { ok: true, question: obj };
}

export function validateAsk(obj) {
  if (!obj || typeof obj !== 'object') return { ok: false, reason: 'not an object' };
  if (typeof obj.answer !== 'string' || obj.answer.trim().length < 10) return { ok: false, reason: 'answer too short' };
  if (obj.quotes !== undefined && !Array.isArray(obj.quotes)) return { ok: false, reason: 'quotes must be an array' };
  return { ok: true, ask: obj };
}

/**
 * Next difficulty after a judged answer. Understood -> harder, partial -> same,
 * missed -> easier. Clamped to 1-5.
 */
export function nextDifficulty(current, verdict) {
  if (verdict === 'understood') return Math.min(5, current + 1);
  if (verdict === 'missed') return Math.max(1, current - 1);
  return current;
}

/** Merge weak-spot labels from a session into counts, most frequent first. */
export function aggregateWeakSpots(entries) {
  const counts = new Map();
  for (const e of entries) {
    for (const w of e.weakSpots || []) {
      const key = String(w).trim();
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([spot, count]) => ({ spot, count }));
}

/** Basic input validation for an incoming request body. */
export function validateBody(body) {
  if (!body || typeof body !== 'object') return 'body must be a JSON object';
  if (typeof body.action !== 'string') return 'action is required';
  const actions = ['plan', 'judge', 'question', 'ask'];
  if (!actions.includes(body.action)) return 'unknown action';
  if (body.material !== undefined && (typeof body.material !== 'string' || body.material.length > LIMITS.materialMax)) {
    return `material must be text under ${LIMITS.materialMax} characters`;
  }
  if (body.answer !== undefined && (typeof body.answer !== 'string' || body.answer.length > LIMITS.answerMax)) {
    return `answer must be under ${LIMITS.answerMax} characters`;
  }
  if (body.question !== undefined && typeof body.question !== 'string') return 'question must be text';
  return null;
}
