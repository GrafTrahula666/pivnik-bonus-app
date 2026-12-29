import test from 'node:test';
import assert from 'node:assert/strict';
import { winterReward } from '../minigames/pivnik-winter/reward.mjs';
import { RULES } from '../minigames/pivnik-winter/rules.mjs';

function client(t) {
  const hint = { parentElement: { classList: { toggle() {} } } };
  const status = { hidden: true, textContent: '' };
  const retry = Object.assign(new EventTarget(), { hidden: true });
  const nodes = { 'prize-hint': hint, prize: status, 'claim-again': retry };
  const queue = [];
  const original = globalThis.document;
  globalThis.document = { getElementById: id => nodes[id] };
  let reward;
  try {
    reward = winterReward((type, payload) => queue.push({ type, ...structuredClone(payload) }));
  } finally {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  }
  function take(type) {
    const message = queue.shift();
    assert.equal(message?.type, type);
    return message;
  }
  function reply({ type, requestId, chapter, fromSave }, fields) {
    reward.message({ type: type + '-reply', requestId, chapter, fromSave, ...fields });
  }
  t.after(() => assert.deepEqual(queue, [], 'unexpected outgoing messages'));
  reward.message({ type: 'init', rewards: true });
  const snow = take('enroll');
  assert.equal(snow.chapter, 1);
  return { reward, hint, status, retry, take, reply, snow };
}

test('switching chapters keeps pending tickets and first-win state separate', async t => {
  const { reward, hint, status, take, reply, snow } = client(t);
  reward.select(2);
  const frost = take('enroll');
  assert.equal(frost.chapter, 2);
  assert.notEqual(frost.requestId, snow.requestId);
  const ready = reward.prepare();
  // Neither a mismatched reply nor a valid answer for the previous chapter unlocks II.
  reply(frost, { requestId: snow.requestId, claimed: true });
  reply(snow, { ticket: 'snow', seed: 11 });
  assert.equal(hint.textContent, '…');
  reply(frost, { ticket: 'frost', seed: 22 });
  assert.equal(await ready, true);
  assert.equal(reward.start(-1, false, 1, 'normal'), 22);
  reward.tick({ move: 1 });
  reward.reachedBoss();
  reward.tick({ move: -1 });
  assert.equal(reward.start(0, true, 1, 'normal'), 22);
  reward.tick({ move: 0, jump: true });
  reward.win();
  const claim = take('claim');
  assert.deepEqual(claim.proof, {
    ticket: 'frost', chapter: 2, fromSave: false, version: RULES.version, hero: 1,
    mode: 'normal', ticks: 2, last: 0, restart: 1,
    controls: [[0, 1, 0, 0, 0], [1, 0, 1, 0, 0]],
  });
  reply(claim, { granted: true });
  assert.match(status.textContent, /\+50.*Деда Мороза/);
  reward.select(1);
  assert.match(hint.textContent, /50/);
  assert.equal(reward.start(-1, false, 1, 'normal'), 11);
  reward.select(2);
  assert.equal(await reward.prepare(), true);
  assert.equal(reward.start(-1, false, 1, 'normal'), undefined);
  reward.win();
  assert.match(status.textContent, /уже получены/);
});

test('a failed enrollment can be retried and a late ticket cannot overwrite the retry', async t => {
  const { reward, take, reply, snow, status, retry } = client(t);
  const first = reward.prepare();
  reply(snow, { error: true });
  assert.equal(await first, false);
  const second = reward.prepare();
  const fresh = take('enroll');
  assert.notEqual(fresh.requestId, snow.requestId);
  reply(snow, { ticket: 'late', seed: 7 });
  reply(fresh, { ticket: 'current', seed: 31 });
  assert.equal(await second, true);
  assert.equal(reward.start(-1, false, 2, 'normal'), 31);
  reward.tick({ move: 1 });
  reward.win();
  const claim = take('claim');
  assert.equal(claim.proof.ticket, 'current');
  reply(claim, { error: true, refused: true });
  assert.match(status.textContent, /не подтверждено/);
  assert.equal(retry.hidden, true);
});

for (const fromSave of [false, true]) {
  const source = fromSave ? 'from the saved tree' : 'from the start of chapter III';
  test('the tree claim ' + source + ' stops recording at victory and retries the same proof', async t => {
    const { reward, take, reply, snow, status, retry } = client(t);
    reply(snow, { claimed: true });
    reward.select(3);
    const route = take('enroll');
    assert.equal(route.chapter, 3);
    assert.equal(route.fromSave, false);
    const ready = reward.prepare(fromSave);
    if (fromSave) {
      const save = take('enroll');
      assert.equal(save.chapter, 3);
      assert.equal(save.fromSave, true);
      reply(save, { chapter: 2, ticket: 'foreign', seed: 99 });
      reply(save, { ticket: 'saved', seed: 44 });
    }
    reply(route, { ticket: 'road', seed: 33 });
    assert.equal(await ready, true);
    assert.equal(reward.start(fromSave ? 0 : -1, false, 4, 'hardcore'), fromSave ? 44 : 33);
    if (!fromSave) {
      reward.tick({ move: 1 });
      reward.reachedBoss();
    }
    reward.tick({ move: 0, fire: { x: 700, y: 200, hold: 15 } });
    reward.win();
    const claim = take('claim');
    assert.equal(claim.proof.ticket, fromSave ? 'saved' : 'road');
    assert.equal(claim.proof.chapter, 3);
    assert.equal(claim.proof.fromSave, fromSave);
    assert.equal(claim.proof.ticks, fromSave ? 1 : 2);
    assert.deepEqual(claim.proof.controls.at(-1), [fromSave ? 0 : 1, 0, 0, 0, 0, 700, 200, 15]);
    // Further input must pass through unchanged without extending the submitted log.
    const extra = { move: 0.123456, jump: true };
    assert.deepEqual(reward.tick(extra), { move: 0.123456, jump: true });
    reward.win();
    reply(claim, { error: true });
    assert.equal(retry.hidden, false);
    retry.dispatchEvent(new Event('click'));
    const repeat = take('claim');
    assert.notEqual(repeat.requestId, claim.requestId);
    assert.deepEqual(repeat.proof, claim.proof);
    assert.equal(retry.hidden, true);
    reply(claim, { granted: true });
    assert.equal(reward.treeNotice, '');
    assert.match(status.textContent, /Проверяем/);
    reply(repeat, { granted: true });
    assert.match(reward.treeNotice, /\+50.*Ёлку/);
    assert.equal(status.textContent, reward.treeNotice);
    reply(repeat, { error: true });
    assert.equal(retry.hidden, true);
    assert.equal(status.textContent, reward.treeNotice);
    assert.equal(reward.start(fromSave ? -1 : 0, false, 4, 'hardcore'), undefined);
    assert.equal(reward.treeNotice, '');
  });
}

test('tree practice ignores a valid save ticket and never claims a reward', async t => {
  const { reward, status, snow, reply, take } = client(t);
  reply(snow, { claimed: true });
  reward.select(3);
  reply(take('enroll'), { ticket: 'road', seed: 33 });
  const ready = reward.prepare(true);
  reply(take('enroll'), { ticket: 'saved', seed: 44 });
  assert.equal(await ready, true);
  assert.equal(reward.start(0, false, 1, 'normal', true), undefined);
  reward.tick({ move: 1 });
  reward.win();
  assert.equal(status.hidden, true);
  assert.equal(reward.treeNotice, '');
  assert.equal(reward.start(0, false, 1, 'normal'), 44);
});
