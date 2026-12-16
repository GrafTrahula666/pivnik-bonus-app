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
const document = results.find(item => item.service.name === 'telegram' && item.pathname === '/');
const appPath = 'app.js?v=20.9-service-entry-canonical-profile-placement-20260925-wheel-reference-20260926-wheel-approved-history-20260929-white-gold-creator-above-v2-20261105-android-motion-20261108-lab-20261108-winter-visits-6';
const expected = {
  "assets/home-mazut/home.js": "38852a3cabe9ffc6fb417283e850494f0f7a1778759d5f8e5da6a14f06336918",
  "assets/pivnik-winter/winter.js": "2b42dad3bdd99ab1e724c2975acb94f64fef8fe5201533be4c4f97529753eb9d",
  "assets/pivnik-winter/visit-rewards.js": "45abf5b08a68545ac7d186eb787308711876f83dc3f3af5a5396878b20b9d515",
  "assets/pivnik-winter/winter.css": "4ade12ec7962a2504a67a998e2b8d3ca3ed04dbf51dd53c5e3145c0331cfe266",
  "assets/pivnik-winter/vip.svg": "76ddf5cdd912a2649d04b8d8ce2228b6a6448d460c7859cfc7ddd209a878a74e",
  "assets/pivnik-winter/earth.webp": "6fac7c4dc70c6fd0e28bffb4a3080f77604893219375e9173c733fd1f6a06fbd",
  "assets/frames/creator-diamond-dragon.png": "09231b6b43ca90b1e9d045ccc2dc0f19e4b097a74c6e709ec3f75b17eda6450c",
  "app.js": "04290b865b8e87c6379262f28a3777ca8ceb068a9b6378bee117620fa9b29199",
  "styles.css": "6a7a1bcac6b436e747198c5d512458e6322b9ce1fd3b5e7c1850fe74db016297"
};
const marks = [document.body.includes(appPath) ? 'entry=match' : 'entry=different'];
for (const [name, digest] of Object.entries(expected)) {
  const response = await fetch(new URL(name === 'app.js' ? appPath : name, document.service.baseUrl), { signal: AbortSignal.timeout(15000) });
  const remote = Buffer.from(await response.arrayBuffer());
  const same = response.ok && createHash('sha256').update(remote).digest('hex') === digest;
  marks.push(name.split('/').pop() + '=' + (same ? 'match' : 'different-' + response.status));
}
for (const item of results.filter(r => r.pathname === '/api/release-readiness')) {
  const sha = JSON.parse(item.body).releaseCommit;
  if (typeof sha === 'string' && /^[a-f0-9]{40}$/i.test(sha)) marks.push(item.service.name + '=' + sha);
  if (sha !== '46368e485820e82104cd4e97557295dbe37d2509') process.exitCode = 1;
}
const visits = await fetch(new URL('/api/me/visits', document.service.baseUrl), { signal: AbortSignal.timeout(15000) });
marks.push('visits-anonymous=' + visits.status);
console.log('::notice title=Telegram release resources::' + marks.join(' '));
if (marks.some(mark => mark.includes('different')) || ![401, 403].includes(visits.status)) process.exitCode = 1;
