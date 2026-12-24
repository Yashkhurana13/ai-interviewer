import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarise } from '../../apps/web/src/server/scoring/recommendation';

// Contract: decision 0010's rule on unrounded values. Strong yes at a weighted 4.0 or more with no
// competency below 3; No below 3.0; Maybe otherwise; nothing unless the interview completed.
// Regression: a boundary rounded the wrong way, weights ignored, one weak competency hidden by a
// strong average, or a partial interview given a recommendation.
// New; closest none. The expected numbers below are worked by hand, not by the code under test.
const c = (area: 'technical' | 'projects' | 'communication', weight: number, score: number | null) => ({ area, weight, score });

test('the recommendation follows the weighted score at each boundary', () => {
  const cases: [string, ReturnType<typeof c>[], number, string][] = [
    // 60*4 + 25*4 + 15*4 = 400 / 100
    ['exactly 4.0, none below 3', [c('technical', 60, 4), c('projects', 25, 4), c('communication', 15, 4)], 4, 'Strong yes'],
    // 60*4 + 25*4 + 15*3 = 385 / 100: just under 4.0
    ['3.85', [c('technical', 60, 4), c('projects', 25, 4), c('communication', 15, 3)], 3.85, 'Maybe'],
    // 60*5 + 25*5 + 15*2 = 455 / 100: high average, one competency below 3
    ['4.55 with a 2', [c('technical', 60, 5), c('projects', 25, 5), c('communication', 15, 2)], 4.55, 'Maybe'],
    // 60*5 + 25*3 + 15*3 = 420 / 100: a 3 is not below 3
    ['4.2 with 3s', [c('technical', 60, 5), c('projects', 25, 3), c('communication', 15, 3)], 4.2, 'Strong yes'],
    // 60*3 + 25*3 + 15*3 = 300 / 100: exactly 3.0 is not below 3.0
    ['exactly 3.0', [c('technical', 60, 3), c('projects', 25, 3), c('communication', 15, 3)], 3, 'Maybe'],
    // 60*3 + 25*3 + 15*2 = 285 / 100
    ['2.85', [c('technical', 60, 3), c('projects', 25, 3), c('communication', 15, 2)], 2.85, 'No'],
    // 99*3 + 1*2 = 299 / 100: 2.99 is below 3.0 although it rounds to 3.0
    ['2.99', [c('technical', 99, 3), c('projects', 1, 2)], 2.99, 'No'],
    // 99*4 + 1*3 = 399 / 100 and 95*4 + 5*3 = 395 / 100: both round to 4.0, neither reaches it
    ['3.99', [c('technical', 99, 4), c('projects', 1, 3)], 3.99, 'Maybe'],
    ['3.95', [c('technical', 95, 4), c('projects', 5, 3)], 3.95, 'Maybe'],
    // 1*4 + 1*4 + 1*3 = 11 / 3 = 3.666...: 3.67 when rounded, still under 4.0
    ['3.67 rounded', [c('technical', 1, 4), c('projects', 1, 4), c('communication', 1, 3)], 11 / 3, 'Maybe'],
    // 70*4 + 30*4 = 4.0 exactly from two technical competencies and nothing else weighted
    ['two competencies in one area', [c('technical', 70, 4), c('technical', 30, 4)], 4, 'Strong yes'],
  ];
  for (const [name, items, overall, recommendation] of cases) {
    const result = summarise(items, true);
    assert.ok(Math.abs(result.overallScore! - overall) < 1e-9, `${name}: ${result.overallScore}`);
    assert.equal(result.recommendation, recommendation, name);
  }
});

test('area scores weigh each area alone, and a partial interview gets scores but no recommendation', () => {
  // technical: (40*5 + 20*2) / 60 = 4; projects: 3; communication: not reached.
  const items = [c('technical', 40, 5), c('technical', 20, 2), c('projects', 25, 3), c('communication', 15, null)];
  // overall over the scored 85 points of weight: (200 + 40 + 75) / 85
  const expected = { overallScore: 315 / 85, areaScores: { technical: 4, projects: 3, communication: null }, recommendation: null };
  assert.deepEqual(summarise(items, false), expected);
  // Completed, but one competency unscored: still no recommendation.
  assert.deepEqual(summarise(items, true), expected);
  // A strong partial interview is still not recommended.
  assert.equal(summarise([c('technical', 60, 5), c('projects', 40, 5)], false).recommendation, null);
  assert.deepEqual(summarise([c('technical', 60, null)], false), { overallScore: null, areaScores: { technical: null, projects: null, communication: null }, recommendation: null });
});
