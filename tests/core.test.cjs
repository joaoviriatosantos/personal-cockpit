'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  emptyPlan, normalizePlan, serializePlan, parsePlan, slaState, calendarDay, localISO,
  safeHttpUrl, linkKind, moveTask, moveSection, visibleTasks, productSuggestions, MAX_PLAN_BYTES,
  normalizeEmoji, taskTypes, normalizeProducts,
} = require('../core.js');

function plan() {
  const p = emptyPlan('planner-user');
  p.tasks = [
    { id: 'a', sectionId: 'section-1', title: 'First', products: ['GBM'], done: false },
    { id: 'b', sectionId: 'section-1', title: 'Hidden', done: true },
    { id: 'c', sectionId: 'section-1', title: 'Third' },
    { id: 'd', sectionId: 'section-2', title: 'Other' },
  ];
  return normalizePlan(p, p.owner);
}

test('initial plan and unversioned data normalize and round-trip Unicode and extension fields', () => {
  const p = plan();
  delete p.version;
  p.tasks[0].title = 'Revisão 🚀';
  p.tasks[0].futureMetadata = { retain: true };
  p.futureMetadata = 'keep';
  const normalized = normalizePlan(p, 'planner-user');
  assert.equal(normalized.version, 3);
  assert.equal(normalized.tasks[0].effort, 'medium');
  assert.equal(normalized.tasks[0].sla, '');
  assert.deepEqual(parsePlan(serializePlan(normalized), 'planner-user'), normalized);
  assert.equal(emptyPlan('planner-user').sections.length, 5);
  assert.deepEqual(productSuggestions(normalized), ['GBM', 'GBMUI', 'TTS', 'TTUI']);
});

test('future versions, malformed ownership, fields, duplicates and references are rejected without mutation', () => {
  const changes = [
    (p) => { p.version = 4; }, (p) => { p.version = '1'; },
    (p) => { p.tasks[0].products = 'GBM'; }, (p) => { p.tasks[0].products = [7]; },
    (p) => { p.tasks[0].products = ['x'.repeat(101)]; }, (p) => { p.tasks[0].label = 'GBM'; },
    (p) => { p.owner = 'someone-else'; }, (p) => { p.owner = {}; },
    (p) => { p.tasks[0].priority = 'urgent'; }, (p) => { p.tasks[0].done = 'yes'; },
    (p) => { p.tasks[0].sla = '2026-02-30'; }, (p) => { p.tasks[0].sectionId = 'missing'; },
    (p) => { p.tasks[1].id = 'a'; }, (p) => { p.sections[1].id = p.sections[0].id; },
    (p) => { p.tasks[0].links = [{ url: 'javascript:alert(1)' }]; },
  ];
  for (const change of changes) {
    const p = plan();
    change(p);
    const original = JSON.stringify(p);
    assert.throws(() => normalizePlan(p, 'planner-user'));
    assert.equal(JSON.stringify(p), original);
  }
  assert.throws(() => parsePlan('{', 'planner-user'), /valid JSON/);
  assert.throws(() => parsePlan(' '.repeat(MAX_PLAN_BYTES + 1), 'planner-user'), /1 MiB/);
});

test('SLA covers exact calendar-day boundaries, leap years and DST weekends', () => {
  assert.equal(slaState('', '2026-12-17').tone, 'neutral');
  for (const [date, tone, text] of [
    ['2026-12-21', 'neutral', 'Due in 4d'], ['2026-12-20', 'warn', 'Due in 3d'],
    ['2026-12-18', 'warn', 'Due in 1d'], ['2026-12-17', 'danger', 'Due today'],
    ['2026-12-16', 'danger', '1d overdue'],
  ]) assert.deepEqual(slaState(date, '2026-12-17'), { tone, text });
  assert.equal(slaState('2026-03-09', '2026-03-06').text, 'Due in 3d');
  assert.equal(slaState('2026-11-02', '2026-10-30').text, 'Due in 3d');
  assert.equal(calendarDay('2024-02-29') + 1, calendarDay('2024-03-01'));
  assert.equal(calendarDay('2026-02-29'), null);
  assert.equal(localISO(new Date(2026, 11, 17, 23, 30)), '2026-12-17');
});

test('safe links reject scripts and credentials and classify service URLs', () => {
  assert.equal(safeHttpUrl('javascript:alert(1)'), null);
  assert.equal(safeHttpUrl('https://token@example.test'), null);
  assert.equal(linkKind('https://example.atlassian.net/browse/EXP-42'), 'Jira');
  assert.equal(linkKind('https://example.atlassian.net/wiki/spaces/EXP'), 'Confluence');
  assert.equal(linkKind('https://app.slack.com/client/a'), 'Slack');
  assert.equal(linkKind('https://www.figma.com/design/a'), 'Figma');
  assert.equal(linkKind('https://notfigma.com/a'), 'Link');
});

test('filtered task moves preserve hidden items and cross-section order without mutating input', () => {
  const p = plan();
  assert.deepEqual(visibleTasks(p, 'section-1').map((t) => t.id), ['a', 'c']);
  assert.deepEqual(visibleTasks(p, 'section-1', 'hidden', true).map((t) => t.id), ['b']);
  const moved = moveTask(p, 'c', 'section-1', 'a');
  assert.deepEqual(moved.tasks.map((t) => t.id), ['c', 'a', 'b', 'd']);
  const across = moveTask(moved, 'c', 'section-2', 'd');
  assert.deepEqual(visibleTasks(across, 'section-2').map((t) => t.id), ['c', 'd']);
  assert.deepEqual(p.tasks.map((t) => t.id), ['a', 'b', 'c', 'd']);
  assert.throws(() => moveTask(p, 'a', 'missing'));
  assert.throws(() => moveTask(p, 'a', 'section-1', 'd'));
});

test('section moves keep tasks assigned to their stable section IDs', () => {
  const p = plan();
  const moved = moveSection(p, 'section-5', 'section-1');
  assert.equal(moved.sections[0].name, 'Others');
  assert.deepEqual(moved.tasks, p.tasks);
  assert.equal(moveSection(p, 'section-1', 'section-1'), p);
});

test('optional task emoji stays compatible with version 1 and round-trips compound/custom emojis', () => {
  const p = plan();
  delete p.tasks[0].emoji;
  const original = JSON.stringify(p);
  assert.equal(normalizePlan(p, p.owner).tasks[0].emoji, '');
  assert.equal(JSON.stringify(p), original);
  delete p.tasks[0].products;
  for (const emoji of ['✉️', '👩🏽‍💻', '👨‍👩‍👧‍👦', '🇵🇹', '1️⃣', '🦉']) {
    p.version = 1;
    p.tasks[0].emoji = emoji;
    const restored = parsePlan(JSON.stringify(p), p.owner);
    assert.equal(restored.version, 3);
    assert.deepEqual(parsePlan(serializePlan(restored), p.owner), restored);
    assert.equal(restored.tasks[0].emoji, emoji);
    assert.equal(moveTask(restored, 'a', 'section-2').tasks.find((t) => t.id === 'a').emoji, emoji);
  }
  assert.equal(normalizeEmoji('  ✉️  '), '✉️');
  for (const emoji of ['message', '✉️📝', '<script>', 'a', '✉️ read this']) {
    p.tasks[0].emoji = emoji;
    const before = JSON.stringify(p);
    assert.throws(() => serializePlan(p), /single emoji/);
    assert.equal(JSON.stringify(p), before);
  }
  p.version = 3;
  p.tasks[0].emoji = null;
  assert.throws(() => serializePlan(p), /Task type emoji must be text/);
});

test('task types filter multiple selected emojis with search/completion and preserve manual order', () => {
  const p = plan();
  p.tasks[0].emoji = '✉️';
  p.tasks[1].emoji = '📝';
  p.tasks[2].emoji = '✉';
  p.tasks[3].emoji = '';
  assert.deepEqual(taskTypes(p), ['✉️', '📝', '']);
  assert.deepEqual(visibleTasks(p, 'section-1', '', false, ['✉️']).map((t) => t.id), ['a', 'c']);
  assert.deepEqual(visibleTasks(p, 'section-1', '', true, ['✉️', '📝']).map((t) => t.id), ['a', 'b', 'c']);
  assert.deepEqual(visibleTasks(p, 'section-1', 'hidden', true, ['✉️', '📝']).map((t) => t.id), ['b']);
  assert.deepEqual(visibleTasks(p, 'section-1', 'hidden', false, ['✉️', '📝']), []);
  assert.deepEqual(visibleTasks(p, 'section-2', '', false, ['']).map((t) => t.id), ['d']);
  assert.deepEqual(visibleTasks(p, 'section-1', '', true, []).map((t) => t.id), ['a', 'b', 'c']);
  const moved = moveTask(p, 'c', 'section-1', 'a');
  assert.deepEqual(visibleTasks(moved, 'section-1', '', true, ['✉️']).map((t) => t.id), ['a', 'c']);
  assert.deepEqual(p.tasks.map((t) => t.id), ['a', 'b', 'c', 'd']);
});

test('ranking combines priority and effort, then priority and newest, independent of stored order and filtering', () => {
  const p = emptyPlan('planner-user');
  p.tasks = ['low', 'medium', 'high'].flatMap((priority) => ['high', 'medium', 'low'].map((effort) => ({
    id: `${priority}-${effort}`, title: 'Ranked', sectionId: 'section-1', priority, effort, createdAt: 100,
  })));
  p.tasks.push({ id: 'newest', title: 'New', sectionId: 'section-1', priority: 'high', effort: 'low', createdAt: 200 });
  const normalized = normalizePlan(p, p.owner);
  assert.deepEqual(visibleTasks(normalized, 'section-1').map((t) => t.id),
    ['newest', 'high-low', 'high-medium', 'medium-low', 'high-high', 'medium-medium', 'low-low', 'medium-high', 'low-medium', 'low-high']);
  assert.equal(visibleTasks(normalized, 'section-1', 'Ranked')[0].id, 'high-low');
  assert.equal(normalized.tasks[0].id, 'low-high');
});

test('v1 migration preserves custom emojis and deterministic legacy tie order; v2 rejects invalid type lists', () => {
  const p = plan();
  p.version = 1;
  delete p.types;
  for (const task of p.tasks) delete task.products;
  p.tasks[0].emoji = '🦉';
  const migrated = normalizePlan(p, p.owner);
  assert.equal(migrated.version, 3);
  assert.ok(migrated.types.some((t) => t.emoji === '🦉'));
  assert.deepEqual(visibleTasks(migrated, 'section-1').map((t) => t.id), ['a', 'c']);
  assert.deepEqual(parsePlan(serializePlan(migrated), p.owner), migrated);
  assert.throws(() => normalizePlan({ ...p, types: null }, p.owner), /types must be an array/);
  migrated.types.push({ ...migrated.types[0], id: 'duplicate' });
  assert.throws(() => serializePlan(migrated), /unique/);
});

test('legacy single products migrate to product lists without loss and lists validate, deduplicate and search', () => {
  for (const version of [undefined, 1, 2]) {
    const legacy = { version, owner: 'planner-user', sections: [{ id: 's', name: 'S' }], tasks: [
      { id: 'a', sectionId: 's', title: 'One', label: ' GBM ' },
      { id: 'b', sectionId: 's', title: 'None', label: '' },
      { id: 'c', sectionId: 's', title: 'Missing' },
    ] };
    if (version === 2) legacy.types = [];
    const original = JSON.stringify(legacy);
    const migrated = normalizePlan(legacy, 'planner-user');
    assert.equal(JSON.stringify(legacy), original);
    assert.equal(migrated.version, 3);
    assert.deepEqual(migrated.tasks.map((t) => t.products), [['GBM'], [], []]);
    assert.ok(migrated.tasks.every((t) => !('label' in t)));
    assert.deepEqual(parsePlan(serializePlan(migrated), 'planner-user'), migrated);
    const merged = normalizePlan({ ...legacy, tasks: [{ ...legacy.tasks[0], products: ['TTS', 'gbm'] }] }, 'planner-user');
    assert.deepEqual(merged.tasks[0].products, ['GBM', 'TTS']);
  }
  const p = plan();
  p.tasks[0].products = [' TTS ', 'GBM', 'tts', '', 'New product 🚀'];
  const normalized = normalizePlan(p, p.owner);
  assert.deepEqual(normalized.tasks[0].products, ['TTS', 'GBM', 'New product 🚀']);
  assert.deepEqual(productSuggestions(normalized), ['GBM', 'GBMUI', 'TTS', 'TTUI', 'New product 🚀']);
  assert.deepEqual(visibleTasks(normalized, 'section-1', 'new product').map((t) => t.id), ['a']);
  assert.deepEqual(visibleTasks(normalized, 'section-1', 'gbm').map((t) => t.id), ['a']);
  assert.deepEqual(normalizeProducts(['a', 'A', ' b ']), ['a', 'b']);
  p.tasks[0].products = Array.from({ length: 21 }, (_, i) => `P${i}`);
  assert.throws(() => normalizePlan(p, p.owner), /up to 20 products/);
});
