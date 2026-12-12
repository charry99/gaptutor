import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractJson,
  validatePlan,
  validateJudge,
  validateQuestion,
  nextDifficulty,
  aggregateWeakSpots,
  validateBody,
} from '../functions/api/_lib.js';

test('extractJson handles fenced and bare JSON', () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('Some text {"a":2} trailing'), { a: 2 });
  assert.equal(extractJson('no json here'), null);
  assert.equal(extractJson('{"a":}'), null);
});

test('validatePlan accepts a good plan and rejects bad ones', () => {
  const good = {
    concepts: [
      { id: 'c1', name: 'Photosynthesis', plain: 'Plants make food from sunlight.' },
      { id: 'c2', name: 'Respiration', plain: 'Cells release energy from food.' },
    ],
    questions: [
      { id: 'q1', conceptId: 'c1', text: 'Explain in your own words why a plant kept in the dark stops growing.', difficulty: 2, keyPoints: ['needs light', 'no food made'] },
      { id: 'q2', conceptId: 'c2', text: 'Why do your muscles ache after a sprint?', difficulty: 3, keyPoints: ['energy demand', 'oxygen debt'] },
      { id: 'q3', conceptId: 'c1', text: 'Compare what goes in and out of photosynthesis and respiration.', difficulty: 3, keyPoints: ['opposite flows'] },
    ],
  };
  assert.equal(validatePlan(good).ok, true);
  assert.equal(validatePlan({ ...good, questions: good.questions.slice(0, 2) }).ok, false);
  assert.equal(validatePlan({ ...good, questions: [{ ...good.questions[0], conceptId: 'nope' }] }).ok, false);
  assert.equal(validatePlan({ ...good, questions: [{ ...good.questions[0], difficulty: 9 }] }).ok, false);
  assert.equal(validatePlan(null).ok, false);
});

test('validateJudge enforces verdict and score ranges', () => {
  const good = { verdict: 'partial', score: 60, explanation: 'You got the light part but missed the gas exchange.', weakSpots: ['mixes up oxygen and carbon dioxide'] };
  assert.equal(validateJudge(good).ok, true);
  assert.equal(validateJudge({ ...good, verdict: 'great' }).ok, false);
  assert.equal(validateJudge({ ...good, score: 101 }).ok, false);
  assert.equal(validateJudge({ ...good, explanation: 'short' }).ok, false);
  assert.equal(validateJudge({ ...good, weakSpots: 'none' }).ok, false);
});

test('validateQuestion enforces shape', () => {
  assert.equal(validateQuestion({ text: 'Explain why leaves are green in your own words.', conceptId: 'c1', difficulty: 2, keyPoints: ['chlorophyll'] }).ok, true);
  assert.equal(validateQuestion({ text: 'x', conceptId: 'c1', difficulty: 2, keyPoints: ['a'] }).ok, false);
  assert.equal(validateQuestion({ text: 'Explain why leaves are green in your own words.', conceptId: 'c1', difficulty: 0, keyPoints: ['a'] }).ok, false);
});

test('nextDifficulty adapts in the right direction and clamps', () => {
  assert.equal(nextDifficulty(3, 'understood'), 4);
  assert.equal(nextDifficulty(5, 'understood'), 5);
  assert.equal(nextDifficulty(3, 'missed'), 2);
  assert.equal(nextDifficulty(1, 'missed'), 1);
  assert.equal(nextDifficulty(3, 'partial'), 3);
});

test('aggregateWeakSpots counts and orders by frequency', () => {
  const out = aggregateWeakSpots([
    { weakSpots: ['mixes up X and Y', 'forgets the inputs'] },
    { weakSpots: ['mixes up X and Y'] },
    { weakSpots: [] },
  ]);
  assert.deepEqual(out, [
    { spot: 'mixes up X and Y', count: 2 },
    { spot: 'forgets the inputs', count: 1 },
  ]);
});

test('validateBody rejects bad actions and oversized material', () => {
  assert.equal(validateBody(null), 'body must be a JSON object');
  assert.equal(validateBody({ action: 'dance' }), 'unknown action');
  assert.equal(validateBody({ action: 'plan', material: 'x'.repeat(12001) }), 'material must be text under 12000 characters');
  assert.equal(validateBody({ action: 'plan', material: 'ok' }), null);
});
