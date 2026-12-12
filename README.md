# GapTutor — an AI tutor that finds what you don't know

**Edvinci AI Hackathon 2026 · Problem Statement 01: "Turn any study material into a tutor that checks real understanding"**

Live: **https://gaptutor-5zg.pages.dev**
Demo video: _link added after recording — see SUBMISSION.md_

Students reread notes, feel prepared, then freeze on the exam. GapTutor turns a student's own material into a tutor that asks questions which check **understanding, not memory**: the student answers in their own words, the AI judges whether they actually understood, names their weak spots in plain language, adapts the difficulty, and explains what they got wrong.

## What it does (mapped to the problem statement)

| Requirement | How GapTutor meets it |
|---|---|
| Accept real material: PDF, image of handwritten notes, or pasted text | Paste text, upload a PDF (text read in-browser with pdf.js), or upload an image (OCR in-browser with Tesseract.js). Extracted text is shown for review and editing before the session starts. |
| Ask questions that check understanding; judge free-text answers | The AI writes understanding questions (explain / compare / apply / reason) with key points a good answer must show, then judges the student's own-words answer as understood / partial / missed with a score. Exact-answer matching is never used. |
| Find weak spots and name them in plain language | Every judged gap becomes a plain-language weak spot ("mixes up oxygen and carbon dioxide"), aggregated live and ranked in the session summary. Each has a **Drill this** button that generates a focused follow-up question. |
| Adapt | Difficulty runs 1–5. An understood answer raises it, a missed answer lowers it, a partial answer holds it. Follow-up questions target the weakest area first. |
| Explain wrong answers helpfully | Every verdict comes with a 2–4 sentence explanation: what was right, what was missing, and how to think about it — never just "Wrong, the answer is X". |
| Not a chatbot you have to prompt | The whole session is driven: material → questions → answers → verdicts → weak spots. No prompt engineering needed. |

Extras: a **"Ask the tutor"** box answers questions grounded in the material with exact quotes; a **session report** (weak spots, strongest areas, full log) downloads as Markdown; the student can **overrule a misjudgement** with "I disagree" — the AI's call is recorded, not hidden. Sessions persist in the browser (localStorage).

## How it uses AI

- **Model:** Llama 4 Scout 17B (`@cf/meta/llama-4-scout-17b-16e-instruct`) via **Cloudflare Workers AI**, called server-side from a Cloudflare Pages Function (`functions/api/tutor.js`). No API keys, no paid services.
- **Four actions:** `plan` (concepts + 5 opening questions), `judge` (verdict + score + explanation + weak spots), `question` (adaptive follow-up), `ask` (grounded Q&A with quotes).
- **Structured output:** every prompt demands JSON only; the server validates the shape (`functions/api/_lib.js`), retries once on failure, and returns a plain error instead of inventing content. Nothing is fabricated: questions come only from the student's material, and `ask` says plainly when the material doesn't cover a question.
- **Plan for when the AI gets it wrong:** the "I disagree" override, visible scores, and explanations the student can check against their material.

## How to run it

```bash
npm install
npm test            # 7 unit tests for the validation/adaptation helpers
npm run dev         # wrangler pages dev (local, with the AI binding)
npm run deploy      # wrangler pages deploy (needs a Cloudflare account with Workers AI)
```

Deploy target is the `gaptutor` Cloudflare Pages project. The AI binding is declared in `wrangler.toml` (`[ai] binding = "AI"`); no secrets are stored in the repo.

## Honest limits

- The tutor is an LLM: it can misjudge an answer (hence the override) and it only knows the material you gave it — it cannot check facts beyond it.
- AI calls take roughly 10–25 seconds on the free Workers AI tier; the UI shows a working state while it thinks.
- Handwriting OCR is best-effort and can misread words; the extracted text is always shown for correction first.
- Material is limited to 12,000 characters; answers to 2,000. A best-effort per-IP rate limit (30 requests / 10 min) guards the free tier.
- The sample chapter (photosynthesis vs cellular respiration) is original text written for the demo, clearly labelled in-app.

## Built with

- Cloudflare Pages + Pages Functions + Workers AI (free tier), vanilla HTML/CSS/JS, pdf.js, Tesseract.js.
- Built with **Muse** as a coding assistant (allowed by the rules; disclosed here as required).
- Code written during the hackathon window (Dec 11, 21:00 IST → Dec 13, 21:00 IST); see the commit history.
