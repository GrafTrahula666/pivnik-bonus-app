import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createPosHttp } from '../pos/http.js';
import { createPosDeviceService } from '../pos/devices.js';
import { importEvotorPage } from '../pos/repository.js';
import { processPosBonuses, posBonusConfig } from '../pos/bonus.js';
import { isAutomaticStartupMigration } from '../migration-startup-policy.js';
import { sale } from './fixtures/evotor.js';
import { getVisitProgress, recordVisitForPurchase } from '../pivnik-visits.js';

const config = { enabled: true, bonusEnabled: true, token: 'fixture-provider-only', storeId: 'bar' };
const owner = { id: '3', role: 'admin', termsAccepted: true };
const denied = (status) => (error) => error.statusCode === status;
const RECEIPT = '0f8fad5b-d9cb-469f-a165-70867728950e';

async function fixture() {
  const db = new PGlite();
  await db.exec(`CREATE TABLE users(id BIGINT PRIMARY KEY,telegram_id BIGINT,username TEXT,first_name TEXT,role TEXT DEFAULT 'client',
      unlimited_bonus BOOLEAN DEFAULT FALSE,qr_token TEXT,qr_short_code TEXT,deleted_at TIMESTAMPTZ,merged_into_user_id BIGINT);
    CREATE TABLE qr_aliases(qr_token TEXT,qr_short_code TEXT,user_id BIGINT,source_user_id BIGINT);
    CREATE TABLE wallets(user_id BIGINT PRIMARY KEY,balance BIGINT NOT NULL DEFAULT 0,updated_at TIMESTAMPTZ);
    CREATE TABLE transactions(id BIGSERIAL PRIMARY KEY,request_key TEXT UNIQUE,client_id BIGINT NOT NULL REFERENCES users(id),
      staff_id BIGINT REFERENCES users(id),mode TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'completed',
      check_amount_cents BIGINT NOT NULL DEFAULT 0,discount_cents BIGINT NOT NULL DEFAULT 0,bonus_spent BIGINT NOT NULL DEFAULT 0,
      bonus_earned BIGINT NOT NULL DEFAULT 0,cash_paid_cents BIGINT NOT NULL DEFAULT 0,balance_after BIGINT,reason TEXT,
      is_suspicious BOOLEAN NOT NULL DEFAULT FALSE,beer_ml INTEGER NOT NULL DEFAULT 0,beer_gift_earned_ml INTEGER NOT NULL DEFAULT 0,
      completed_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    INSERT INTO users(id,telegram_id,first_name,qr_short_code,unlimited_bonus) VALUES
      (1,101,'Client','PVK-AAAA-2222',FALSE),(2,102,'Other','PVK-BBBB-3333',FALSE),(3,NULL,'Admin',NULL,FALSE),(6,106,'Owner','PVK-EEEE-6666',TRUE);
    INSERT INTO wallets(user_id,balance) VALUES(1,100),(2,200),(6,0);`);
  for (const name of ['012_evotor_sales.sql', '013_evotor_pos_scope_devices.sql', '014_evotor_bonus_accrual.sql']) {
    await db.exec(await readFile(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  }
  await db.exec(`INSERT INTO pos_store_bindings VALUES('bar','tenant-a','loc-a',TRUE),('other','tenant-b','loc-b',TRUE);
    INSERT INTO pos_operator_access VALUES(3,'bar',TRUE,NULL);`);
  const pool = { query: db.query.bind(db), connect: async () => ({ query: db.query.bind(db), release() {} }) };
  const devices = createPosDeviceService(pool, config);
  const issued = await devices.issue(owner, { storeId: 'bar', externalDeviceId: 'terminal-1', label: 'Till' });
  const notices = [];
  const ledger = {
    unlimitedBalance: 9_999_999_999_999,
    suspiciousThresholdCents: 300_000,
    isUnlimited: (row) => Boolean(row.unlimited_bonus),
    status: async () => ({ bonusPercent: 5 }),
    async cancel(tx, id, reason, key) {
      const row = (await tx.query('SELECT * FROM transactions WHERE id=$1 FOR UPDATE', [id])).rows[0];
      const wallet = (await tx.query('SELECT balance FROM wallets WHERE user_id=$1 FOR UPDATE', [row.client_id])).rows[0];
      if (Number(wallet.balance) < Number(row.bonus_earned)) throw Object.assign(new Error('spent'), { statusCode: 409 });
      await tx.query('UPDATE wallets SET balance=balance-$1 WHERE user_id=$2', [row.bonus_earned, row.client_id]);
      return (await tx.query("UPDATE transactions SET status='cancelled',reason=$2 WHERE id=$1 RETURNING *", [id, reason + ' ' + key])).rows[0];
    },
    afterCommit: async (result) => { notices.push(result); }
  };
  const importDocs = (items) => importEvotorPage(db, 'bar', { items, paging: {} }, { until: '2026-10-07T00:00:00Z', cursor: null });
  return { db, pool, devices, auth: 'Device ' + issued.deviceToken, ledger, notices, importDocs, close: () => db.close() };
}

const balance = async (db, id) => Number((await db.query('SELECT balance FROM wallets WHERE user_id=$1', [id])).rows[0].balance);
const run = (f) => processPosBonuses(f.pool, { storeId: 'bar', ledger: f.ledger });
const sell = (id, rubles, closeDate = new Date(Date.now() + 60_000).toISOString()) => sale({ id, close_date: closeDate,
  body: { result_sum: rubles, positions: [{ product_name: 'Пиво', quantity: 1, result_sum: rubles }],
    payments: [{ payment: { type: 'CASH', sum: rubles } }], pos_print_results: [{ pos_print_result: { receipt_number: 7 } }] } });
const payback = (id, baseId, rubles) => sale({ id, type: 'PAYBACK', close_date: '2026-10-06T13:00:00.000+0000',
  body: { result_sum: rubles, base_document_id: baseId, positions: [{ product_name: 'Пиво', quantity: 1, result_sum: rubles }],
    payments: [{ payment: { type: 'CASH', sum: rubles } }], pos_print_results: [{ pos_print_result: { receipt_number: 8 } }] } });

test('migration 014 is additive, repeatable and never runs at startup', async () => {
  const f = await fixture();
  try {
    await f.db.exec(await readFile(new URL('../migrations/014_evotor_bonus_accrual.sql', import.meta.url), 'utf8'));
    assert.equal(isAutomaticStartupMigration('014_evotor_bonus_accrual.sql'), false);
    assert.deepEqual(posBonusConfig({}), { enabled: false, syncSeconds: 120 });
    assert.deepEqual(posBonusConfig({ PIVNIK_POS_BONUS_ENABLED: 'true', PIVNIK_POS_SYNC_SECONDS: '5' }), { enabled: true, syncSeconds: 30 });
  } finally { await f.close(); }
});

test('till bind records who was scanned into which receipt and never touches money', async (t) => {
  const f = await fixture();
  try {
    const http = createPosHttp(f.pool, config);
    const bind = (body, authorization = f.auth) => http.device({ method: 'POST', pathname: '/api/device/pos/receipts/bind', authorization, body, address: 'till' });
    await t.test('requires the device key, a receipt UUID and a live QR', async () => {
      await assert.rejects(bind({ receiptUuid: RECEIPT, payload: 'PVK-AAAA-2222' }, 'Device pvpos_' + 'A'.repeat(43)), denied(401));
      await assert.rejects(bind({ receiptUuid: 'bad uuid', payload: 'PVK-AAAA-2222' }), denied(400));
      await assert.rejects(bind({ receiptUuid: RECEIPT, payload: 'PVK-ZZZZ-0000' }), denied(404));
      await assert.rejects(http.device({ method: 'GET', pathname: '/api/device/pos/receipts/bind', authorization: f.auth, address: 'till' }), denied(404));
    });
    await t.test('latest bind wins until the receipt is settled', async () => {
      assert.deepEqual(await bind({ receiptUuid: RECEIPT, payload: 'PVK-AAAA-2222' }), { client: { id: '1', firstName: 'Client' } });
      await bind({ receiptUuid: RECEIPT, payload: 'PVK-BBBB-3333' });
      const claims = (await f.db.query('SELECT client_id FROM pos_receipt_claims')).rows;
      assert.deepEqual(claims.map((row) => String(row.client_id)), ['2']);
      assert.equal(await balance(f.db, 1), 100);
      assert.equal(await balance(f.db, 2), 200);
      assert.equal((await f.db.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n, 0);
      const claimedAt = async () => (await f.db.query('SELECT claimed_at FROM pos_receipt_claims')).rows[0].claimed_at.toISOString();
      await f.db.query("UPDATE pos_receipt_claims SET claimed_at='2026-01-01T00:00:00Z'");
      await bind({ receiptUuid: RECEIPT, payload: 'PVK-BBBB-3333' });
      assert.equal(await claimedAt(), '2026-01-01T00:00:00.000Z', 'a repeat scan of the same guest keeps its time');
      await bind({ receiptUuid: RECEIPT, payload: 'PVK-AAAA-2222' });
      assert.notEqual(await claimedAt(), '2026-01-01T00:00:00.000Z', 'moving the receipt to another guest is a new claim');
    });
    await t.test('bad keys are limited per address and never use up the till budget', async () => {
      const fresh = createPosHttp(f.pool, config);
      const till = () => fresh.device({ method: 'POST', pathname: '/api/device/pos/receipts/bind', authorization: f.auth,
        body: { receiptUuid: RECEIPT, payload: 'PVK-BBBB-3333' }, address: 'proxy' });
      const shared = (authorization) => fresh.device({ method: 'POST', pathname: '/api/device/pos/receipts/bind', authorization,
        body: { receiptUuid: RECEIPT, payload: 'PVK-BBBB-3333' }, address: 'proxy' });
      for (let i = 0; i < 30; i++) await assert.rejects(shared('Device pvpos_' + 'B'.repeat(43)), denied(401));
      await assert.rejects(shared('Device pvpos_' + 'B'.repeat(43)), denied(429));
      for (let i = 0; i < 120; i++) await till();
      await assert.rejects(till(), denied(429));
    });
    await t.test('no claim is taken while automatic accrual is off', async () => {
      const off = createPosHttp(f.pool, { ...config, bonusEnabled: false });
      await assert.rejects(off.device({ method: 'POST', pathname: '/api/device/pos/receipts/bind', authorization: f.auth,
        body: { receiptUuid: '7c9e6679-7425-40de-944b-e07fc1f90ae7', payload: 'PVK-AAAA-2222' }, address: 'till' }), denied(503));
      assert.equal((await f.db.query('SELECT COUNT(*)::int AS n FROM pos_receipt_claims')).rows[0].n, 1);
    });
  } finally { await f.close(); }
});

test('a claimed closed sale accrues once, from the cloud amount, with the bar status rule', async () => {
  const f = await fixture();
  try {
    await f.devices.bind(f.auth, { receiptUuid: RECEIPT, payload: 'PVK-AAAA-2222' });
    await f.importDocs([sell(RECEIPT, 1234.5), sell('unclaimed-sale', 999)]);
    const first = await run(f);
    assert.equal(first.length, 1);
    assert.equal(first[0].status, 'applied');
    assert.equal(first[0].bonus, 61); // floor(123450 * 5 / 10000)
    assert.equal(await balance(f.db, 1), 161);
    const tx = (await f.db.query('SELECT * FROM transactions')).rows;
    assert.equal(tx.length, 1);
    assert.equal(tx[0].request_key, `evotor:bar:${RECEIPT}`);
    assert.equal(tx[0].mode, 'accrue');
    assert.equal(tx[0].staff_id, null);
    assert.equal(Number(tx[0].check_amount_cents), 123450);
    assert.equal(Number(tx[0].cash_paid_cents), 123450);
    assert.equal(Number(tx[0].discount_cents), 0);
    assert.deepEqual(await run(f), []);
    assert.equal(await balance(f.db, 1), 161);
    assert.equal(f.notices.length, 1);
    await assert.rejects(f.devices.bind(f.auth, { receiptUuid: RECEIPT, payload: 'PVK-BBBB-3333' }), denied(409));
    assert.deepEqual(await f.devices.bind(f.auth, { receiptUuid: RECEIPT, payload: 'PVK-AAAA-2222' }), { client: { id: '1', firstName: 'Client' } });
  } finally { await f.close(); }
});

test('a claim made long after the receipt closed is refused, unlimited balances stay unlimited', async () => {
  const f = await fixture();
  try {
    await f.devices.bind(f.auth, { receiptUuid: 'old-receipt', payload: 'PVK-AAAA-2222' });
    await f.devices.bind(f.auth, { receiptUuid: RECEIPT, payload: 'PVK-EEEE-6666' });
    await f.importDocs([sell('old-receipt', 500, '2026-01-01T12:00:00.000+0000'), sell(RECEIPT, 500)]);
    await f.db.query("UPDATE pos_receipt_claims SET claimed_at='2026-10-06T12:05:00Z'");
    const results = await run(f);
    const old = results.find((item) => item.documentId === 'old-receipt');
    assert.equal(old.status, 'skipped');
    assert.equal(old.reason, 'claim_after_close');
    assert.equal(await balance(f.db, 1), 100);
    assert.equal(results.find((item) => item.documentId === RECEIPT).status, 'applied');
    assert.equal(await balance(f.db, 6), 0);
  } finally { await f.close(); }
});

test('returns take back proportional bonus, a full return cancels the purchase, spent bonus is capped', async (t) => {
  const f = await fixture();
  try {
    await f.devices.bind(f.auth, { receiptUuid: 'sale-a', payload: 'PVK-AAAA-2222' });
    await f.devices.bind(f.auth, { receiptUuid: 'sale-b', payload: 'PVK-BBBB-3333' });
    await f.importDocs([sell('sale-a', 2000), sell('sale-b', 1000)]);
    await run(f);
    assert.equal(await balance(f.db, 1), 200);
    assert.equal(await balance(f.db, 2), 250);

    await t.test('partial return of a quarter removes a quarter of the bonus', async () => {
      await f.importDocs([payback('ret-a1', 'sale-a', 500)]);
      const [result] = await run(f);
      assert.equal(result.removed, 25);
      assert.equal(result.returnedCents, 50_000, 'Halloween tickets are re-counted from everything returned so far');
      assert.equal(result.returnKey, 'bar:ret-a1');
      assert.ok(result.baseTransactionId);
      assert.equal(await balance(f.db, 1), 175);
      const sale = (await f.db.query("SELECT cash_paid_cents FROM transactions WHERE request_key='evotor:bar:sale-a'")).rows[0];
      assert.equal(Number(sale.cash_paid_cents), 150_000, 'the returned part leaves the 12-month spend');
    });
    await t.test('later returns never take back more than was earned', async () => {
      await f.importDocs([payback('ret-a2', 'sale-a', 2000)]);
      const [result] = await run(f);
      assert.equal(result.removed, 75);
      assert.equal(result.returnedCents, 250_000);
      assert.equal(await balance(f.db, 1), 100);
      await f.importDocs([payback('ret-a3', 'sale-a', 100)]);
      const [nothing] = await run(f);
      assert.equal(nothing.reason, 'nothing_to_reverse');
      assert.equal(nothing.returnedCents, 260_000, 'a return with no bonus left still re-counts the tickets');
    });
    await t.test('full return cancels the original accrual', async () => {
      await f.importDocs([payback('ret-b', 'sale-b', 1000)]);
      const [result] = await run(f);
      assert.ok(result.cancelledTransactionId);
      assert.equal(result.baseTransactionId, undefined, 'a cancelled purchase loses its tickets through the cancel hook');
      assert.equal(await balance(f.db, 2), 200);
      const original = (await f.db.query("SELECT status FROM transactions WHERE request_key='evotor:bar:sale-b'")).rows[0];
      assert.equal(original.status, 'cancelled');
    });
    await t.test('when the bonus was already spent only the remaining balance is taken', async () => {
      await f.devices.bind(f.auth, { receiptUuid: 'sale-c', payload: 'PVK-BBBB-3333' });
      await f.importDocs([sell('sale-c', 4000)]);
      await run(f);
      await f.db.query('UPDATE wallets SET balance=50 WHERE user_id=2');
      await f.importDocs([payback('ret-c', 'sale-c', 4000)]);
      const [result] = await run(f);
      assert.equal(result.removed, 50);
      assert.equal(result.shortfall, 150);
      assert.equal(result.returnedCents, 400_000, 'a capped full return keeps the sale completed, so its tickets are re-counted');
      assert.equal(await balance(f.db, 2), 0);
    });
    await t.test('a return after an admin cancelled the bonus takes nothing and does not retry', async () => {
      await f.devices.bind(f.auth, { receiptUuid: 'sale-d', payload: 'PVK-AAAA-2222' });
      await f.importDocs([sell('sale-d', 1000)]);
      await run(f);
      await f.db.query("UPDATE transactions SET status='cancelled' WHERE request_key='evotor:bar:sale-d'");
      await f.db.query('UPDATE wallets SET balance=balance-50 WHERE user_id=1');
      const before = await balance(f.db, 1);
      await f.importDocs([payback('ret-d1', 'sale-d', 500), payback('ret-d2', 'sale-d', 1000)]);
      const results = await run(f);
      assert.deepEqual(results.map((r) => r.reason), ['base_cancelled', 'base_cancelled']);
      assert.deepEqual(results.map((r) => r.baseTransactionId), [undefined, undefined]);
      assert.equal(await balance(f.db, 1), before);
      assert.deepEqual(await run(f), []);
    });
    await t.test('a return of an unclaimed sale is ignored', async () => {
      await f.importDocs([sell('anon', 300), payback('ret-anon', 'anon', 300)]);
      assert.deepEqual(await run(f), []);
    });
  } finally { await f.close(); }
});

test('cashier liters use canonical beer loyalty only after a paid cloud receipt; no duplicates or carry-over', async (t) => {
  const f=await fixture();
  try {
    await f.db.exec(`CREATE TABLE beer_loyalty(user_id BIGINT PRIMARY KEY REFERENCES users(id),paid_ml_total BIGINT NOT NULL DEFAULT 0,
      gift_ml_balance INTEGER NOT NULL DEFAULT 0,updated_at TIMESTAMPTZ DEFAULT NOW());
      INSERT INTO beer_loyalty(user_id,paid_ml_total,gift_ml_balance) VALUES(1,13000,0),(2,0,0);`);
    const sql=await readFile(new URL('../migrations/024_evotor_beer_volume.sql',import.meta.url),'utf8');
    await f.db.exec(sql); await f.db.exec(sql);
    assert.equal(isAutomaticStartupMigration('024_evotor_beer_volume.sql'),false);
    const beer=async (id='1') => (await f.db.query('SELECT paid_ml_total,gift_ml_balance FROM beer_loyalty WHERE user_id=$1',[id])).rows[0];
    const select=(receiptUuid,beerMl,clientId='1',action='save',auth=f.auth) => f.devices.bind(auth,{operation:'beer',action,receiptUuid,clientId,beerMl});
    const draft=(id,liters,rubles=liters*100,type='SELL',base) => sale({id,type,close_date:new Date(Date.now()+60000).toISOString(),body:{result_sum:rubles,
      base_document_id:base,positions:[{product_name:'Разливное пиво',measure_name:'л',quantity:liters,result_sum:rubles}],
      payments:[{payment:{type:'CASH',sum:rubles}}]}});
    await t.test('selection is scoped, bounded, repeatable and never changes counters before payment',async () => {
      await assert.rejects(select('not-claimed',500),denied(409));
      await f.devices.bind(f.auth,{receiptUuid:'beer-sale',payload:'PVK-AAAA-2222'});
      for (const n of [-500,250,100500,1.5,'500']) await assert.rejects(select('beer-sale',n),denied(400));
      await assert.rejects(select('beer-sale',500,'2'),denied(409));
      const other=await f.devices.issue(owner,{storeId:'bar',externalDeviceId:'other-terminal',label:'Other'});
      await assert.rejects(select('beer-sale',500,'1','save','Device '+other.deviceToken),denied(409));
      assert.equal((await select('beer-sale',1000)).beerMl,1000);
      assert.equal((await select('beer-sale',1000)).beerMl,1000);
      assert.equal((await select('beer-sale',0,'1','status')).beerMl,1000);
      assert.deepEqual(await beer(),{paid_ml_total:13000,gift_ml_balance:0});
      assert.equal((await f.db.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n,0);
      assert.deepEqual(await run(f),[]);
    });
    await t.test('14th paid liter earns one gift, official volume caps a forged selection',async () => {
      await select('beer-sale',100000);
      await f.importDocs([draft('beer-sale',1)]);
      const [result]=await run(f); assert.equal(result.status,'applied'); assert.equal(result.beerMl,1000);
      assert.equal(result.bonus,5);
      assert.deepEqual(await beer(),{paid_ml_total:14000,gift_ml_balance:1000});
      assert.deepEqual(await run(f),[]);
      const tx=(await f.db.query("SELECT beer_ml,beer_gift_earned_ml FROM transactions WHERE request_key='evotor:bar:beer-sale'")).rows;
      assert.deepEqual(tx,[{beer_ml:1000,beer_gift_earned_ml:1000}]);
      await assert.rejects(select('beer-sale',500),denied(409));
      assert.equal((await select('beer-sale',100000)).beerMl,100000,'lost save response can be retried identically after settlement');
    });
    await t.test('another customer and a new receipt never inherit the old volume',async () => {
      await f.devices.bind(f.auth,{receiptUuid:'replace-client',payload:'PVK-AAAA-2222'});
      await select('replace-client',1500);
      await f.devices.bind(f.auth,{receiptUuid:'replace-client',payload:'PVK-BBBB-3333'});
      assert.equal((await select('replace-client',0,'2','status')).beerMl,null);
      await f.devices.bind(f.auth,{receiptUuid:'replace-client',payload:'PVK-AAAA-2222'});
      assert.equal((await select('replace-client',0,'1','status')).beerMl,null);
      await f.devices.bind(f.auth,{receiptUuid:'next-sale',payload:'PVK-AAAA-2222'});
      assert.equal((await select('next-sale',0,'1','status')).beerMl,null);
      await f.importDocs([draft('replace-client',2),draft('next-sale',2)]); await run(f);
      assert.deepEqual(await beer(),{paid_ml_total:14000,gift_ml_balance:1000});
    });
    await t.test('snacks, free gifts and explicit zero add no paid liters',async () => {
      for (const [id,unit,price,chosen] of [['snack','кг',100,1000],['gift','л',0,1000],['zero','л',100,0]]) {
        await f.devices.bind(f.auth,{receiptUuid:id,payload:'PVK-AAAA-2222'}); await select(id,chosen);
        const doc=draft(id,1,price); doc.body.positions[0].measure_name=unit;
        await f.importDocs([doc]); await run(f);
      }
      assert.deepEqual(await beer(),{paid_ml_total:14000,gift_ml_balance:1000});
    });
    await t.test('partial returns remove volume and the original gift once, never below zero',async () => {
      await f.importDocs([draft('beer-partial',0.5,50,'PAYBACK','beer-sale')]);
      await run(f);
      assert.deepEqual(await beer(),{paid_ml_total:13500,gift_ml_balance:0});
      await f.importDocs([draft('beer-rest',0.5,50,'PAYBACK','beer-sale')]);
      await run(f); await run(f);
      assert.deepEqual(await beer(),{paid_ml_total:13000,gift_ml_balance:0});
      const original=(await f.db.query("SELECT beer_ml,beer_gift_earned_ml FROM transactions WHERE request_key='evotor:bar:beer-sale'")).rows[0];
      assert.deepEqual(original,{beer_ml:0,beer_gift_earned_ml:0});
      await f.importDocs([draft('excess-refund',1,100,'PAYBACK','beer-sale')]); await run(f);
      assert.deepEqual(await beer(),{paid_ml_total:13000,gift_ml_balance:0});
    });
    await t.test('zero cashback still counts beer; spent gifts on refunds are audited for owner review',async () => {
      await f.devices.bind(f.auth,{receiptUuid:'small-beer',payload:'PVK-AAAA-2222'}); await select('small-beer',1000);
      await f.importDocs([draft('small-beer',1,1)]); await run(f);
      assert.deepEqual(await beer(),{paid_ml_total:14000,gift_ml_balance:1000});
      await f.db.query('UPDATE beer_loyalty SET gift_ml_balance=0 WHERE user_id=1');
      await f.importDocs([draft('small-refund',1,1,'PAYBACK','small-beer')]); await run(f);
      assert.deepEqual(await beer(),{paid_ml_total:13000,gift_ml_balance:0});
      const audit=(await f.db.query("SELECT paid_ml_delta,gift_ml_delta,gift_shortfall_ml FROM pos_beer_settlements WHERE document_id='small-refund'")).rows[0];
      assert.deepEqual(audit,{paid_ml_delta:-1000,gift_ml_delta:0,gift_shortfall_ml:1000});
      assert.deepEqual(await run(f),[]);
    });
  } finally { await f.close(); }
});

test('verified Evotor sales use the receipt date for visits and ignore unclaimed sales', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  await f.db.exec(await readFile(new URL('../migrations/027_pivnik_visits.sql', import.meta.url), 'utf8'));
  f.ledger.recordVisit = recordVisitForPurchase;
  const second = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  for (const id of [RECEIPT, second]) {
    await f.devices.bind(f.auth, { receiptUuid: id, payload: 'PVK-AAAA-2222' });
  }
  await f.db.exec("UPDATE pos_receipt_claims SET claimed_at = '2026-12-14T20:00:00Z'");
  await f.importDocs([
    sell(RECEIPT, 100, '2026-12-14T21:00:00Z'),
    sell(second, 150, '2026-12-15T20:59:59Z'),
    sell('unclaimed-visit', 200, '2026-12-15T21:00:00Z')
  ]);
  assert.equal((await run(f)).length, 2);
  assert.equal((await getVisitProgress(f.db, 1)).visits, 1);
  assert.deepEqual((await f.db.query('SELECT visit_day::text FROM pivnik_visits')).rows, [{ visit_day: '2026-12-15' }]);
  assert.equal(await balance(f.db, 1), 112);
  assert.deepEqual(await run(f), []);
});
