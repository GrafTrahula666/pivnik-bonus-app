import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

// Evaluate the actual builder template, then only its emitted routing helper.
// No full app bootstrap, network, provider session, or production API.
const builder = await readFile(new URL('../scripts/build-vk-hosting.mjs', import.meta.url), 'utf8');
const templates = [...builder.matchAll(/const helper = (`[\s\S]*?`);\n\n  let patched = source\.replace\(marker, helper\);/g)];
assert.equal(templates.length, 1, 'unique VK routing helper template');
const emitted = vm.runInNewContext(templates[0][1], { marker: '' }, { timeout: 1000 });
const origin = 'https://vk-fixture.example.invalid';
const base = 'https://vk-gateway.example.invalid';
const resolve = vm.runInNewContext(`${emitted}\nresolveGatewayInput`, {
  window: { __PIVNIK_VK_API_BASE__: base, location: { href: `${origin}/index.html`, origin } },
  URL, Request
}, { timeout: 1000 });

for (const input of ['/api/../assets/logo.png', '/api/%2e%2e/assets/logo.png', '/api/a/../../assets/logo.png', '/api/../apiary', '/api/..', '/api/../']) {
  test(`VK gateway leaves normalized non-API path unchanged: ${input}`, () => {
    assert.equal(resolve(input), input);
  });
}
for (const [input, expected] of [
  ['/api', '/api'], ['/api?x=1', '/api?x=1'],
  ['/api/me?x=a%2Fb&x=2&z=+&empty=#fragment', '/api/me?x=a%2Fb&x=2&z=+&empty='],
  ['/api/a/../me', '/api/me'], [`${origin}/api/me`, '/api/me'], ['api/me', '/api/me']
]) {
  test(`VK gateway routes normalized same-origin API: ${input}`, () => {
    assert.equal(resolve(input), `${base}${expected}`);
  });
}
for (const input of ['/apiary', 'https://foreign.example.invalid/api/me', '//foreign.example.invalid/api/me', `${base}/api/me`]) {
  test(`VK gateway leaves non-target input unchanged: ${input}`, () => {
    assert.equal(resolve(input), input);
  });
}
test('VK gateway preserves Request method, body, query and headers', async () => {
  const request = new Request(`${origin}/api/me?q=1`, { method: 'POST', headers: { 'x-fixture': 'demo' }, body: 'fixture', credentials: 'omit' });
  const output = resolve(request);
  assert.ok(output instanceof Request);
  assert.equal(output.url, `${base}/api/me?q=1`);
  assert.equal(output.method, 'POST');
  assert.equal(output.headers.get('x-fixture'), 'demo');
  assert.equal(output.credentials, 'omit');
  assert.equal(await output.text(), 'fixture');
});
test('VK gateway leaves URL object behavior unchanged pending wrapper compatibility review', () => {
  const url = new URL(`${origin}/api/me`);
  assert.equal(resolve(url), url);
});
