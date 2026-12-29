import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createPosHttp } from '../pos/http.js';
import { createPosDeviceService } from '../pos/devices.js';
import { fetchEvotorPage } from '../pos/evotor-client.js';
import { syncEvotor } from '../pos/sync.js';
import { syncEvotorRecent } from '../pos/recent-sync.js';
import { processPosBonuses } from '../pos/bonus.js';
import { sale } from './fixtures/evotor.js';

const config = { enabled: true, bonusEnabled: true, redemptionEnabled: true, storeId: 'bar', token: 'fixture-only' };
const receiptUuid = '11111111-aaaa-4aaa-8aaa-111111111111';
const payload = 'PIVNIK:synthetic-token-987';
const lookup = { operation: 'resolve', payload, includeWallet: true };
const bind = { receiptUuid, payload, expectedClientId: '1' };
const devicePath = '/api/device/pos/receipts/bind';

async function fixture(db) {
  await db.exec(await readFile(new URL('./fixtures/evotor-redemption.sql', import.meta.url), 'utf8'));
  for (const migration of ['012_evotor_sales', '013_evotor_pos_scope_devices', '014_evotor_bonus_accrual',
    '023_evotor_redemptions', '024_evotor_beer_volume', '025_evotor_redemption_effect']) {
    await db.exec(await readFile(new URL('../migrations/' + migration + '.sql', import.meta.url), 'utf8'));
  }
  await db.exec(`UPDATE users SET qr_token='synthetic-token-987' WHERE id=1;
    INSERT INTO qr_aliases(qr_short_code,user_id,source_user_id) VALUES('PVK-CCCC-4444',1,1);
    INSERT INTO pos_store_bindings VALUES('bar','tenant','venue',TRUE);
    INSERT INTO pos_operator_access VALUES(3,'bar',TRUE,NULL)`);
  const query = db.query.bind(db);
  const pool = { query, connect: async () => ({ query, release() {} }) };
  const notices = [];
  const ledger = { isUnlimited: () => false, status: async () => ({ bonusPercent: 5 }),
    suspiciousThresholdCents: 300000, afterCommit: async item => notices.push(item.documentId) };
  const { deviceToken } = await createPosDeviceService(pool, config, ledger).issue(
    { id: '3', role: 'admin', termsAccepted: true }, { storeId: 'bar', externalDeviceId: 'test-till', label: 'Fixture' });
  const http = createPosHttp(pool, config, Date.now, ledger);
  const send = (body, pathname = devicePath, deviceKey = deviceToken) => http.device({
    method: 'POST', pathname, authorization: 'Bearer fixture-proxy', deviceKey, body, address: 'fixture'
  });
  const run = () => processPosBonuses(pool, { storeId: config.storeId, ledger });
  const snapshot = async () => (await query(`SELECT
    (SELECT COUNT(*)::int FROM pos_receipt_claims) AS claims,
    (SELECT COUNT(*)::int FROM pos_bonus_accruals) AS decisions,
    (SELECT COUNT(*)::int FROM transactions) AS transactions,
    (SELECT balance::int FROM wallets WHERE user_id=1) AS balance,
    (SELECT COUNT(*)::int FROM pos_redemptions) AS spends`)).rows[0];
  return { send, run, snapshot, pool, notices, deviceToken };
}

const viaCloud = respond => params => fetchEvotorPage({ ...params, fetchImpl: async (url, options) => {
  assert.equal(url.pathname, '/stores/bar/documents');
  assert.equal(options.method, 'GET');
  return respond();
} });

test('an authenticated fallback lookup never creates a receipt claim, even with mixed fields', async () => {
  const db = new PGlite();
  try {
    const { send, snapshot } = await fixture(db);
    const before = await snapshot();
    const direct = await send({ payload, includeWallet: true }, '/api/device/pos/qr/resolve');
    assert.equal(direct.client.id, '1');
    assert.equal(direct.wallet.balance, 1000);
    assert.deepEqual(await send(lookup), direct);
    assert.deepEqual(await send({ ...lookup, payload: 'PVK-AAAA-2222' }), direct);
    await assert.rejects(send(lookup, devicePath, 'invalid'), { statusCode: 401 });
    await assert.rejects(send({ ...lookup, payload: 'PVK-CCCC-4444' }), { statusCode: 404 });
    for (const extra of [{ receiptUuid }, { action: 'reserve' }, { includeWallet: 'true' }]) {
      await assert.rejects(send({ ...lookup, ...extra }), { statusCode: 400 });
    }
    await assert.rejects(send({ ...bind, expectedClientId: '2' }), { statusCode: 409 });
    assert.deepEqual(await snapshot(), before);
  } finally { await db.close(); }
});

test('same receipt, lost bind reply, independent cloud failures and replay settle one sale exactly once', async () => {
  const db = new PGlite();
  try {
    const { send, run, snapshot, pool, notices } = await fixture(db);
    const guest = await send(lookup);
    assert.equal(guest.wallet.balance, 1000);
    // A recovery request uses the bind URL too. Its HTTP success cannot identify this guest.
    assert.deepEqual(await send({ operation: 'redemption', action: 'status', receiptUuid }), { redemption: null });
    assert.equal((await snapshot()).claims, 0);
    const acknowledgement = { client: guest.client, receiptUuid };
    assert.deepEqual(await send(bind), acknowledgement); // response lost after COMMIT
    assert.deepEqual(await send(bind), acknowledgement);
    assert.deepEqual(await send({ receiptUuid, payload }), { client: guest.client }); // installed APK
    assert.deepEqual(await run(), []);
    const pending = { claims: 1, decisions: 0, transactions: 0, balance: 1000, spends: 0 };
    assert.deepEqual(await snapshot(), pending);
    for (const [fail, code] of [
      [() => { throw new DOMException('timeout', 'TimeoutError'); }, 'network'],
      [() => new Response('<html>proxy failure</html>'), 'invalid_response'],
      [() => new Response('', { status: 403 }), 'forbidden'],
      [() => new Response('', { status: 429 }), 'rate_limit']
    ]) {
      await assert.rejects(syncEvotor({ pool, config, fetchPage: viaCloud(fail) }), { code });
      assert.deepEqual(await snapshot(), pending);
    }
    const closed = sale({ id: receiptUuid, close_date: new Date().toISOString() });
    closed.body.result_sum = closed.body.positions[0].result_sum = closed.body.payments[0].payment.sum = 576.50;
    const fetchPage = viaCloud(() => Response.json({ items: [closed], paging: {} }));
    await syncEvotorRecent({ pool, config, fetchPage });
    const results = await run();
    assert.equal(results.length, 1);
    assert.equal(results[0].status, 'applied', results[0].error);
    assert.equal(results[0].bonus, 28);
    await syncEvotor({ pool, config, fetchPage });
    await syncEvotorRecent({ pool, config, fetchPage });
    assert.deepEqual(await send(bind), acknowledgement);
    assert.deepEqual(await run(), []);
    assert.deepEqual(await snapshot(), { ...pending, decisions: 1, transactions: 1, balance: 1028 });
    assert.deepEqual(notices, [receiptUuid]);
  } finally { await db.close(); }
});
