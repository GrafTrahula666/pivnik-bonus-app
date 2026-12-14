import { productionUrl } from './railway-production-config.mjs';

const services = [
  {
    name: 'telegram',
    baseUrl: productionUrl('telegram', process.env.TELEGRAM_APP_URL)
  },
  {
    name: 'vk',
    baseUrl: productionUrl('vk', process.env.VK_APP_URL)
  }
];

const paths = [
  '/',
  '/vk',
  '/api/health',
  '/api/platform-health',
  '/api/release-readiness',
  '/service-white-gold.css?v=20.8-service-white-gold',
  '/legal/privacy',
  '/legal/terms'
];

function sanitize(value) {
  return String(value || '')
    .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[REDACTED_DATABASE_URL]')
    .replace(/(authorization|token|secret|password)(["'\s:=]+)[^\s,"'<>]+/gi, '$1$2[REDACTED]')
    .replace(/\s+/g, ' ')
    .slice(0, 800);
}

async function probe(service, pathname) {
  const url = new URL(pathname, service.baseUrl);
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'user-agent': 'pivnik-release-probe/2.0',
        accept: pathname.startsWith('/api/')
          ? 'application/json'
          : pathname.startsWith('/service-white-gold.css')
            ? 'text/css,*/*;q=0.8'
            : 'text/html,*/*;q=0.8'
      }
    });
    const body = await response.text();
    const failures = [];
    if (!response.ok) failures.push(`HTTP ${response.status}`);

    if (pathname.startsWith('/api/')) {
      let json;
      try { json = JSON.parse(body); }
      catch { failures.push('invalid JSON'); }
      if (json && json.ok !== true) failures.push('ok is not true');
    }
    if (pathname === '/' && service.name === 'telegram' && !body.includes('telegram-web-app.js')) {
      failures.push('Telegram document is missing the Telegram SDK');
    }
    if ((pathname === '/vk' || (pathname === '/' && service.name === 'vk'))
        && !body.includes('/vk-platform.js')) {
      failures.push('VK document is missing the VK runtime');
    }
    if (pathname.startsWith('/service-white-gold.css')) {
      if (!/^text\/css\b/i.test(response.headers.get('content-type') || '')) {
        failures.push('service white-gold asset is not CSS');
      }
      if (!body.includes('.app-shell.service-mode')) {
        failures.push('service white-gold asset is missing its runtime scope');
      }
    }

    return {
      service,
      pathname,
      status: response.status,
      contentType: response.headers.get('content-type') || '',
      body,
      failures
    };
  } catch (error) {
    return {
      service,
      pathname,
      status: null,
      contentType: '',
      body: '',
      failures: [sanitize(error?.message || error)]
    };
  }
}

const results = await Promise.all(
  services.flatMap((service) => paths.map((pathname) => probe(service, pathname)))
);

for (const service of services) {
  console.log(`\n=== ${service.name.toUpperCase()} ${service.baseUrl} ===`);
  for (const result of results.filter((item) => item.service === service)) {
    const outcome = result.status === null
      ? `ERROR ${result.failures.join('; ')}`
      : `HTTP ${result.status} ${result.contentType}`;
    console.log(`${result.pathname} -> ${outcome}`);
    console.log(sanitize(result.body));
  }
}

const failures = results.flatMap((result) => result.failures.map(
  (failure) => `${result.service.name}${result.pathname}: ${failure}`
));
const reachable = results.filter((result) => result.status !== null).length;
console.log(`\nProbe completed. Reachable responses: ${reachable}/${results.length}.`);
if (failures.length) {
  console.error(`Production probe failed: ${failures.join('; ')}`);
  process.exitCode = 1;
}

// Compare public Telegram resources with the release checkout without logging payloads.
const { createHash } = await import('node:crypto');
const { readFile } = await import('node:fs/promises');
const document = results.find(item => item.service.name === 'telegram' && item.pathname === '/');
const appPath = (await readFile('index.html', 'utf8')).match(/src="(app\.js\?v=[^"]+)"/)[1];
const files = [
  appPath, 'assets/home-mazut/home.js?v=15', 'assets/pivnik-winter/winter.js?v=3',
  'assets/pivnik-winter/visit-rewards.js?v=1', 'assets/pivnik-winter/winter.css?v=2',
  ...['moon', 'tree', 'earth'].map(name => 'assets/pivnik-winter/' + name + '.webp')
];
const marks = [document.body.includes(appPath) ? 'entry=match' : 'entry=different'];
for (const path of files) {
  const name = path.split('?')[0];
  const local = await readFile(name);
  const response = await fetch(new URL(path, document.service.baseUrl), { signal: AbortSignal.timeout(15000) });
  const remote = Buffer.from(await response.arrayBuffer());
  // app.js is rewritten by npm run materialize. Pin its prepared SHA256 for 7f3ee5a.
  const same = response.ok && (path === appPath
    ? createHash('sha256').update(remote).digest('hex') === '19dd4a2f9227d46f584f2d35fa18e2439df5ea35ca2c57ebe834aa142492192f'
    : local.equals(remote));
  marks.push(name.split('/').pop() + '=' + (same ? 'match' : 'different-' + response.status));
}
for (const item of results.filter(r => r.pathname === '/api/release-readiness')) {
  const sha = JSON.parse(item.body).releaseCommit;
  if (typeof sha === 'string' && /^[a-f0-9]{40}$/i.test(sha)) marks.push(item.service.name + '=' + sha);
  if (sha !== '7f3ee5a3eca49c1005c526d19905312d86d648a1') process.exitCode = 1;
}
const visits = await fetch(new URL('/api/me/visits', document.service.baseUrl), { signal: AbortSignal.timeout(15000) });
marks.push('visits-anonymous=' + visits.status);
console.log('::notice title=Telegram release resources::' + marks.join(' '));
if (marks.some(mark => mark.includes('different')) || ![401, 403].includes(visits.status)) process.exitCode = 1;
