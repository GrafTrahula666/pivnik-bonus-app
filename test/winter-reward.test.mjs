import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { beginWinter, claimWinter, replayWinter } from '../winter-reward.js';
import { issueRunTicket } from '../run-leaderboard.js';

const win = JSON.parse(await readFile(new URL('./fixtures/winter-win.json', import.meta.url)));
const retry = JSON.parse(await readFile(new URL('./fixtures/winter-retry.json', import.meta.url)));
const secret = Buffer.from('local-winter-test');
const fixture = async name => JSON.parse(await readFile(new URL('./fixtures/winter-' + name + '.json', import.meta.url)));
const moroz = await fixture('moroz'), tree = await fixture('tree'), saved = await fixture('tree-save');

test('only a complete street and three boss phases qualify, including a retry at the checkpoint', async () => {
  assert.equal(await replayWinter(win), true);
  assert.equal(await replayWinter(retry), true); // Pre-update checkpoint without a version.
  assert.equal(await replayWinter({ ...win, version: 3 }), false);
  assert.equal(await replayWinter({ ...retry, version: 4 }), false);
  assert.equal(await replayWinter({ ...win, version: 5 }), false);
  assert.equal(await replayWinter({ ...win, ticks: win.ticks - 1 }), false);
  assert.equal(await replayWinter({ ...retry, restart: 1 }), false);
  assert.equal(await replayWinter({ ...win, controls: [] }), false);
  assert.equal(await replayWinter({ ...win, controls: [[0, 100, 0, 0, 0]] }), false);
});

test('winter rejects a different user, a run ticket, a forged win and impossible elapsed time', async () => {
  const pool = { query: async () => ({ rowCount: 0 }) };
  const enrollment = await beginWinter(pool, secret, '42');
  const fail = (id, body) => assert.rejects(claimWinter(pool, secret, id, body), { statusCode: 422 });
  await fail('42', { won: true, amount: 5000 });
  await fail('43', { ...win, ticks: 10, controls: [], ...enrollment });
  await fail('42', { ...win, ...enrollment });
  await fail('42', { ...win, ticket: issueRunTicket(secret, '42', Date.now() - 180000) });
  await fail('42', { ...win, ticket: issueRunTicket(secret, 'pivnik-winter-2026-chapter-1:42', Date.now() - 3600000) });
});

test('Ded Moroz needs the full victory and both tree routes stop at the transition before the final fight', async () => {
  const frostRetry = await fixture('moroz-retry');
  assert.equal(await replayWinter({ ...frostRetry, restart: 0 }), false);
  assert.equal(await replayWinter({ ...frostRetry, restart: frostRetry.restart - 1 }), false);
  for (const proof of [moroz, frostRetry, tree, saved]) {
    assert.equal(await replayWinter(proof), true);
    assert.equal(await replayWinter({ ...proof, ticks: proof.ticks - 1 }), false);
    assert.equal(await replayWinter({ ...proof, ticks: proof.ticks + 1 }), false);
    assert.equal(await replayWinter({ ...proof, version: 3 }), false);
  }
  assert.equal(await replayWinter({ ...saved, fromSave: false }), false);
  assert.equal(await replayWinter({ ...saved, restart: 1 }), false);
  assert.equal(await replayWinter({ ...saved, hero: 8 }), false);
});

test('each verified boss credits the wallet and history once for up to 150 bonuses', async t => {
  process.env.NODE_ENV = 'test';
  process.env.PIVNIK_TEST_IMPORT = '1';
  process.env.DATABASE_URL = 'postgres://fixture:fixture@127.0.0.1:1/fixture';
  const { grantReward } = await import('../universal-server.js');
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE users (id bigint PRIMARY KEY, deleted_at timestamp, merged_into_user_id bigint);
    CREATE TABLE wallets (user_id bigint PRIMARY KEY, balance bigint, updated_at timestamp);
    CREATE TABLE reward_grants (code text, user_id bigint, amount bigint, source text, PRIMARY KEY(code,user_id));
    CREATE TABLE transactions (request_key text UNIQUE, client_id bigint, mode text, status text,
      bonus_earned bigint, balance_after bigint, reason text, reward_code text, completed_at timestamp);
    INSERT INTO users(id) VALUES (42);
    INSERT INTO wallets(user_id, balance) VALUES (42, 321);
  `);
  const pool = { async connect() { return pool; }, release() {},
    async query(sql, args) {
      const result = await db.query(sql, args);
      return { rows: result.rows, rowCount: result.rows.length };
    }
  };
  // Reproduce the recorded run through the same signed ticket code used by the app.
  const bytes = Buffer.alloc(6);
  bytes.writeUInt32BE(win.seed);
  const nonce = t.mock.method(crypto, 'randomBytes', () => bytes);
  const ticket = issueRunTicket(secret, 'pivnik-winter-2026-chapter-1:42', Date.now() - 180000);
  nonce.mock.restore();
  const claim = (grant = grantReward) => claimWinter(pool, secret, '42', { ...win, ticket, amount: 9999 }, grant);
  await assert.rejects(claim(async (...args) => { await grantReward(...args); throw Error('rollback'); }), /rollback/);
  assert.deepEqual(await claim(), { granted: true, amount: 50, balance: 371 });
  assert.deepEqual(await claim(), { granted: false, amount: 0, balance: 371 });
  assert.deepEqual(await beginWinter(pool, secret, '42'), { claimed: true });
  assert.deepEqual((await db.query('SELECT bonus_earned, balance_after FROM transactions')).rows,
    [{ bonus_earned: 50, balance_after: 371 }]);

  for (const options of [{ chapter: 4 }, { chapter: '2' }, { chapter: 2, fromSave: true }, { chapter: 3, fromSave: 1 }])
    await assert.rejects(beginWinter(pool, secret, '42', options), { statusCode: 422 });

  // Issue both tree tickets before either is redeemed, as on two devices.
  const earlier = Date.now() - 180000;
  const clock = t.mock.method(Date, 'now', () => earlier);
  const mockNonce = t.mock.method(crypto, 'randomBytes', () => bytes);
  async function enroll(proof) {
    bytes.writeUInt32BE(proof.seed);
    const start = await beginWinter(pool, secret, '42', proof);
    assert.equal(start.seed, proof.seed);
    return { ...proof, ticket: start.ticket, amount: 5000 };
  }
  const frost = await enroll(moroz), street = await enroll(tree), save = await enroll(saved);
  mockNonce.mock.restore();
  clock.mock.restore();
  const redeem = proof => claimWinter(pool, secret, '42', proof, grantReward);
  for (const body of [
    { ...frost, ticket }, { ...street, ticket: frost.ticket }, { ...save, ticket: street.ticket },
    { ...street, ticket: save.ticket }, { ...save, hero: 8 }, { ...frost, version: 3 }
  ]) await assert.rejects(redeem(body), { statusCode: 422 });
  assert.deepEqual(await redeem(frost), { granted: true, amount: 50, balance: 421 });
  assert.deepEqual(await redeem(frost), { granted: false, amount: 0, balance: 421 });
  assert.deepEqual(await redeem(save), { granted: true, amount: 50, balance: 471 });
  assert.deepEqual(await redeem(street), { granted: false, amount: 0, balance: 471 });
  for (const proof of [frost, street, save])
    assert.deepEqual(await beginWinter(pool, secret, '42', proof), { claimed: true });
  assert.deepEqual((await db.query('SELECT balance FROM wallets')).rows, [{ balance: 471 }]);
  assert.deepEqual((await db.query('SELECT reward_code, bonus_earned, balance_after FROM transactions ORDER BY reward_code')).rows,
    [1, 2, 3].map(chapter => ({
      reward_code: 'pivnik-winter-2026-chapter-' + chapter, bonus_earned: 50, balance_after: 321 + 50 * chapter
    })));
});
