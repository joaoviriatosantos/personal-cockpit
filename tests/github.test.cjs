'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { emptyPlan, serializePlan } = require('../core.js');
const { GitHubStore, encodeContent, decodeContent } = require('../github.js');

const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
const file = (plan, sha = 'sha-1') => json({
  type: 'file', encoding: 'base64', sha,
  size: serializePlan(plan).length, content: encodeContent(serializePlan(plan)),
});
function harness() {
  const calls = [];
  const queue = [];
  const store = new GitHubStore({ fetchImpl: async (url, options) => {
    calls.push({ url, options });
    const response = queue.shift();
    if (!response) throw new Error('Unexpected request');
    if (response instanceof Error) throw response;
    return typeof response === 'function' ? response() : response;
  } });
  return { store, calls, queue };
}
function connection(h, remote = file(emptyPlan('alice'))) {
  h.queue.push(json({ login: 'alice' }), json({ permissions: { push: true } }), remote);
  return h.store.connect('synthetic-test-token');
}
function changed(store) {
  const p = structuredClone(store.state.plan);
  p.sections[0].name = 'Revisão 🚀';
  return p;
}

test('loads via authenticated main Contents API and saves Unicode with the current SHA', async () => {
  const h = harness();
  await connection(h);
  assert.equal(h.store.state.status, 'ready');
  assert.match(h.calls[2].url, /data\/alice\.json\?ref=main$/);
  h.queue.push(json({ content: { sha: 'sha-2' } }));
  await h.store.save(changed(h.store));
  const put = h.calls.at(-1);
  const body = JSON.parse(put.options.body);
  assert.equal(put.options.method, 'PUT');
  assert.equal(body.sha, 'sha-1');
  assert.equal(body.branch, 'main');
  assert.match(decodeContent(body.content), /Revisão 🚀/);
  assert.equal(h.store.state.sha, 'sha-2');
  assert.equal(h.store.pending, null);
  assert.equal(h.calls[0].options.cache, 'no-store');
});

test('only a confirmed missing file creates initial columns and never overwrites on inaccessible repository', async () => {
  const h = harness();
  h.queue.push(json({ login: 'alice' }), json({}), json({}, 404), json({}), json({ content: { sha: 'created' } }));
  await h.store.connect('synthetic-test-token');
  assert.equal(h.store.state.plan.sections.length, 5);
  assert.equal(JSON.parse(h.calls.at(-1).options.body).sha, undefined);
  const denied = harness();
  denied.queue.push(json({ login: 'alice' }), json({}), json({}, 404), json({}, 404));
  await denied.store.connect('synthetic-test-token');
  assert.equal(denied.store.state.status, 'error');
  assert.equal(denied.calls.filter((c) => c.options.method === 'PUT').length, 0);
});

test('unsupported and malformed remote JSON lock editing without writing', async () => {
  for (const raw of ['{"version":2}', '{broken']) {
    const h = harness();
    await connection(h, json({ type: 'file', encoding: 'base64', sha: 'future', size: raw.length, content: encodeContent(raw) }));
    assert.equal(h.store.state.status, 'error');
    assert.equal(h.store.state.plan, null);
    assert.equal(h.calls.length, 3);
  }
});

test('409 and SHA-related 422 reload latest data and discard the attempted change', async () => {
  for (const [status, message] of [[409, 'Conflict'], [422, 'sha does not match']]) {
    const h = harness();
    await connection(h);
    const remote = emptyPlan('alice');
    remote.sections[0].name = 'From another device';
    h.queue.push(json({ message }, status), file(remote, 'sha-remote'));
    await h.store.save(changed(h.store));
    assert.equal(h.store.state.plan.sections[0].name, 'From another device');
    assert.equal(h.store.state.sha, 'sha-remote');
    assert.match(h.store.state.message, /redo it/);
    assert.equal(h.store.pending, null);
  }
});

test('unrelated 422 and network failures retain in-memory changes and pause editing until safe retry', async () => {
  for (const failure of [json({ message: 'Repository rule violation' }, 422), new Error('Offline')]) {
    const h = harness();
    await connection(h);
    h.queue.push(failure);
    await h.store.save(changed(h.store));
    assert.equal(h.store.state.status, 'error');
    assert.equal(h.store.state.plan.sections[0].name, 'Revisão 🚀');
    await assert.rejects(h.store.save(changed(h.store)), /Wait/);
    h.queue.push(file(emptyPlan('alice')), json({ content: { sha: 'retry-sha' } }));
    await h.store.retry();
    assert.equal(h.store.state.status, 'ready');
    assert.equal(h.store.state.sha, 'retry-sha');
  }
});

test('retry recognizes a write that reached GitHub despite a lost response, without duplicate commits', async () => {
  const h = harness();
  await connection(h);
  const attempted = changed(h.store);
  h.queue.push(new Error('Lost response'));
  await h.store.save(attempted);
  h.queue.push(file(attempted, 'already-saved'));
  await h.store.retry();
  assert.equal(h.store.state.sha, 'already-saved');
  assert.equal(h.calls.filter((c) => c.options.method === 'PUT').length, 1);
});

test('retry detects a different remote SHA instead of overwriting newer data', async () => {
  const h = harness();
  await connection(h);
  h.queue.push(new Error('Offline'));
  await h.store.save(changed(h.store));
  const remote = emptyPlan('alice');
  remote.sections[1].name = 'Remote work';
  h.queue.push(file(remote, 'remote'), file(remote, 'remote'));
  await h.store.retry();
  assert.equal(h.store.state.plan.sections[1].name, 'Remote work');
  assert.match(h.store.state.message, /redo it/);
});

test('a failed conflict reload keeps the app locked and original remote data untouched', async () => {
  const h = harness();
  await connection(h);
  h.queue.push(json({}, 409), new Error('Offline'));
  await h.store.save(changed(h.store));
  assert.equal(h.store.state.status, 'error');
  assert.ok(h.store.pending);
  assert.equal(h.calls.filter((c) => c.options.method === 'PUT').length, 1);
  h.queue.push(file(emptyPlan('alice')));
  await h.store.retry();
  assert.match(h.store.state.message, /redo it/);
  assert.equal(h.calls.filter((c) => c.options.method === 'PUT').length, 1);
});

test('authentication failures are explicit and account switching ignores stale loads', async () => {
  const denied = harness();
  denied.queue.push(json({}, 401));
  await denied.store.connect('synthetic-test-token');
  assert.match(denied.store.state.message, /rejected the token/);
  const h = harness();
  let resolve;
  h.queue.push(() => new Promise((r) => { resolve = r; }));
  const connecting = h.store.connect('synthetic-test-token');
  h.store.disconnect();
  resolve(json({ login: 'old-user' }));
  await connecting;
  assert.equal(h.store.state.status, 'disconnected');
  assert.equal(h.store.state.login, '');
  assert.equal(h.store.token, '');
});
