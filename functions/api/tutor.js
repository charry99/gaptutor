import {
  extractJson,
  validatePlan,
  validateJudge,
  validateQuestion,
  validateAsk,
  validateBody,
  nextDifficulty,
} from './_lib.js';

const MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
const JSON_ONLY = 'Return ONLY a JSON object, no other text, no markdown fences.';

// Best-effort per-IP rate limit (per isolate). 30 requests per 10 minutes.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQ = 30;
const buckets = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const b = buckets.get(ip) || { start: now, count: 0 };
  if (now - b.start > WINDOW_MS) {
    b.start = now;
    b.count = 0;
  }
  b.count += 1;
  buckets.set(ip, b);
  return b.count > MAX_REQ;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

async function callModel(env, messages, { temperature = 0.4, maxTokens = 1200 } = {}) {
  const out = await env.AI.run(MODEL, {
    messages,
    temperature,
    max_tokens: maxTokens,
  });
  // Workers AI may return the reply already parsed as an object when the model
  // emits JSON; normalise both shapes to a string for the validators.
  if (out && typeof out.response === 'string') return out.response;
  if (out && typeof out.response === 'object') return JSON.stringify(out.response);
  return '';
}

/** Call the model, validate the JSON, retry once on failure. */
async function callValidated(env, messages, validate, opts) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await callModel(env, messages, opts);
    const parsed = extractJson(text);
    if (parsed) {
      const v = validate(parsed);
      if (v.ok) return { ok: true, value: v.plan || v.judge || v.question || v.ask };
    }
    messages = [...messages, { role: 'user', content: 'That was not valid JSON in the required shape. ' + JSON_ONLY }];
  }
  return { ok: false, error: 'The AI returned an unusable answer twice. Please try again.' };
}

function planMessages(material) {
  return [
    {
      role: 'system',
      content: `You are a tutor that checks real understanding, not memory. A student gives you study material. You plan a tutoring session. ${JSON_ONLY}
Return this shape exactly:
{"concepts":[{"id":"c1","name":"...","plain":"one plain-language sentence on what this concept means"}],"questions":[{"id":"q1","conceptId":"c1","text":"...","difficulty":2,"keyPoints":["what a good answer must show","..."]}]}
Rules:
- 3 to 6 concepts, each with a short plain-language note a student can act on.
- Exactly 5 questions. Every question must test UNDERSTANDING: it must ask the student to explain, compare, apply, or reason about a concept in their own words. Never ask for a definition, a date, a name, or a fact that can be answered by copying one sentence.
- Difficulty 2 or 3 for the first set. Mix the concepts.
- keyPoints: 2 to 4 things a good answer must show. Keep every keyPoint under 10 words and every plain note under 25 words. Be concise: the whole answer must fit in a short reply.`,
    },
    { role: 'user', content: `Study material:\n\n${material}` },
  ];
}

function judgeMessages(material, question, keyPoints, answer) {
  return [
    {
      role: 'system',
      content: `You judge whether a student UNDERSTOOD a concept, from their answer in their own words. Be fair and kind, but honest: a copied phrase or a vague answer is not understanding. ${JSON_ONLY}
Return this shape exactly:
{"verdict":"understood"|"partial"|"missed","score":0-100,"explanation":"...","weakSpots":["plain-language label of each gap, e.g. 'mixes up X and Y'"]}
Rules:
- understood: the answer shows the key points in the student's own words, even if imperfectly phrased. score 75-100.
- partial: some key points present, some missing or muddled. score 40-74.
- missed: the answer is wrong, empty, copied without understanding, or off-topic. score 0-39.
- explanation: 2-4 sentences. Say what was right, what was wrong or missing, and how to think about it — never just "Wrong, the answer is X". Quote the material only when it helps.
- weakSpots: plain-language labels, only for real gaps. Empty array when understood.
- Never invent facts beyond the material. If the answer is "I don't know", verdict is missed with a gentle explanation.`,
    },
    {
      role: 'user',
      content: `Material:\n\n${material}\n\nQuestion: ${question}\nA good answer should show: ${keyPoints.join('; ')}\n\nStudent's answer:\n${answer}`,
    },
  ];
}

function questionMessages(material, concepts, history, weakSpots, difficulty) {
  const historyText = history
    .map((h) => `- Q: ${h.question}\n  Verdict: ${h.verdict} (${h.score}/100)`)
    .join('\n');
  return [
    {
      role: 'system',
      content: `You are a tutor that checks real understanding, not memory. Write ONE new question for a student, in their own words to answer. ${JSON_ONLY}
Return this shape exactly:
{"text":"...","conceptId":"...","difficulty":${difficulty},"keyPoints":["what a good answer must show","..."]}
Rules:
- The question must test UNDERSTANDING of the concept below: explain, compare, apply, or reason. Never a definition, date, name, or copy-one-sentence fact.
- Do not repeat any question already asked. Make it clearly different.
- Difficulty ${difficulty} on a 1-5 scale (1 easiest). Harder means more reasoning, more steps, or trickier distinctions — not more obscure facts.
- keyPoints: 2 to 4 things a good answer must show.`,
    },
    {
      role: 'user',
      content: `Material:\n\n${material}\n\nConcepts: ${concepts.map((c) => `${c.id}: ${c.name} — ${c.plain}`).join('\n')}\n\nWeak spots to drill: ${weakSpots.length ? weakSpots.join('; ') : 'none yet'}\n\nAlready asked:\n${historyText || '(none)'}\n\nAsk a question that targets the weakest area first.`,
    },
  ];
}

function askMessages(material, question) {
  return [
    {
      role: 'system',
      content: `You answer a student's question about their study material, in plain words a non-expert can act on. Ground every claim in the material. ${JSON_ONLY}
Return this shape exactly:
{"answer":"...","quotes":["short exact quote from the material that supports the answer"]}
Rules:
- If the material does not cover the question, say so plainly in the answer and do not invent an answer. quotes may then be empty.
- Keep the answer short: 2-5 sentences, plain language, no jargon without explaining it.
- quotes: up to 2 short exact quotes from the material. Never quote anything that is not in the material.`,
    },
    { role: 'user', content: `Material:\n\n${material}\n\nStudent's question: ${question}` },
  ];
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'GET') {
    return json({ ok: true, service: 'gaptutor', actions: ['plan', 'judge', 'question', 'ask'] });
  }
  if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (rateLimited(ip)) {
    return json({ ok: false, error: 'Too many requests — please wait a few minutes and try again.' }, 429, {
      'Retry-After': '300',
    });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Body must be JSON' }, 400);
  }
  const err = validateBody(body);
  if (err) return json({ ok: false, error: err }, 400);
  if (!env.AI) return json({ ok: false, error: 'AI is not configured on this deployment.' }, 500);

  try {
    if (body.action === 'plan') {
      if (!body.material || body.material.trim().length < 200) {
        return json({ ok: false, error: 'Please give at least a short paragraph of material (200+ characters).' }, 400);
      }
      const res = await callValidated(env, planMessages(body.material), validatePlan, {
        temperature: 0.6,
        maxTokens: 2000,
      });
      if (!res.ok) return json({ ok: false, error: res.error }, 502);
      return json({ ok: true, ...res.value });
    }

    if (body.action === 'judge') {
      if (!body.material || !body.question || !body.answer || !body.answer.trim()) {
        return json({ ok: false, error: 'material, question and a non-empty answer are required.' }, 400);
      }
      const keyPoints = Array.isArray(body.keyPoints) ? body.keyPoints : [];
      const res = await callValidated(
        env,
        judgeMessages(body.material, body.question, keyPoints, body.answer),
        validateJudge,
        { temperature: 0.3, maxTokens: 800 },
      );
      if (!res.ok) return json({ ok: false, error: res.error }, 502);
      const current = Number.isInteger(body.difficulty) ? body.difficulty : 3;
      return json({ ok: true, ...res.value, nextDifficulty: nextDifficulty(current, res.value.verdict) });
    }

    if (body.action === 'question') {
      if (!body.material || !Array.isArray(body.concepts) || body.concepts.length < 1) {
        return json({ ok: false, error: 'material and concepts are required.' }, 400);
      }
      const history = Array.isArray(body.history) ? body.history.slice(-10) : [];
      const weakSpots = Array.isArray(body.weakSpots) ? body.weakSpots : [];
      const difficulty = Number.isInteger(body.difficulty) ? Math.min(5, Math.max(1, body.difficulty)) : 3;
      const res = await callValidated(
        env,
        questionMessages(body.material, body.concepts, history, weakSpots, difficulty),
        validateQuestion,
        { temperature: 0.7, maxTokens: 700 },
      );
      if (!res.ok) return json({ ok: false, error: res.error }, 502);
      const q = res.value;
      if (!body.concepts.some((c) => c.id === q.conceptId)) q.conceptId = body.concepts[0].id;
      return json({ ok: true, question: { id: `q${Date.now()}`, ...q } });
    }

    if (body.action === 'ask') {
      if (!body.material || !body.question || !body.question.trim()) {
        return json({ ok: false, error: 'material and a question are required.' }, 400);
      }
      const res = await callValidated(env, askMessages(body.material, body.question), validateAsk, {
        temperature: 0.3,
        maxTokens: 800,
      });
      if (!res.ok) return json({ ok: false, error: res.error }, 502);
      return json({ ok: true, ...res.value });
    }
  } catch (e) {
    return json({ ok: false, error: 'The tutor hit a problem. Please try again.' }, 500);
  }
  return json({ ok: false, error: 'Unknown action' }, 400);
}
