import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { after, test, type TestContext } from 'node:test';
import { strToU8, zipSync } from 'fflate';

const dir = mkdtempSync('node_modules/action-test-');
after(() => rmSync(dir, { recursive: true, force: true }));
const path = dir + '/sample update.zab';
const version = '1.10.0';
const manifest = { app: { appId: 11, version: { name: version } } };
const device = zipSync({ 'app.json': strToU8(JSON.stringify(manifest)) });
const bytes = zipSync({ 'demo.zpk': zipSync({ 'device.zip': device }) });
writeFileSync(path, bytes);

const listing = { id: 22, appid: 11, status: 2 };
const page = { data: [listing], total_page: 1 };
const meta = {
  languages: ['en'], is_free: true, devices: [7], declared_api_types: [1],
  tags: ['private-tag'], new_description: [{ language: 'en', content: 'old' }],
};
const review = { ...listing, version: '1.9.0', meta };
const quota = { left: 1, total: 2 };
const upload = {
  appid: 11, version, size: bytes.length, filename: 'stored.zab',
  download_url: 'https://example.invalid/private-url',
  files: [{ device: 7, version, extra: true }, { device: 8, version }, { device: 7, version }],
  source: { id: 'private-data' },
};
const pending = { ...review, status: 6, version };
const live = { 'DRY-RUN': 'false', 'RELEASE-NOTES': 'Changes' };

async function run(t: TestContext, responses: unknown[], inputs: Record<string, string> = {}) {
  const calls: { url: URL; init: RequestInit }[] = [];
  let log = '';
  let beforeLogin = '';
  const originalEnv = process.env;
  const originalExit = process.exitCode;
  process.env = {
    INPUT_EMAIL: 'test@example.invalid', INPUT_PASSWORD: ' password ', INPUT_PACKAGE: path,
  };
  for (const [name, value] of Object.entries(inputs)) process.env['INPUT_' + name] = value;
  t.after(() => {
    process.env = originalEnv;
    process.exitCode = originalExit;
  });
  // Node's test runner also writes its binary event stream to stdout.
  const write = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, 'write', (text: string | Uint8Array) => {
    if (typeof text !== 'string') return write(text);
    log += text;
    return true;
  });
  let loginRequests = 0;
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === '/v2/registrations/tokens') {
      beforeLogin = log;
      loginRequests++;
      return new Response(null, { status: 302, headers: { location: '/?access=test&country_code=US' } });
    }
    if (url.pathname === '/v2/client/login') {
      loginRequests++;
      if (responses.length === 0) return Response.json({ message: 'private-auth-error' });
      return Response.json({ token_info: { user_id: 'fake-user', app_token: 'fake-token' } });
    }
    calls.push({ url, init });
    const next = responses[calls.length - 1];
    if (next instanceof Error) throw next;
    return next instanceof Response ? next : Response.json(next);
  });

  await import(new URL('../dist/index.mjs?' + encodeURIComponent(t.name), import.meta.url).href);
  if (loginRequests) {
    assert.match(beforeLogin, /::add-mask::test@example.invalid/);
    assert.match(beforeLogin, /::add-mask:: password \r?\n/);
  }
  const output = log.replace(/^::add-mask::.*$/gm, '');
  assert.doesNotMatch(output, /private-|test@example|password|fake-user|fake-token|https?:\/\//);
  for (const { url, init } of calls) {
    assert.equal(url.origin, 'https://api-mifit-us2.zepp.com');
    assert.equal(url.searchParams.get('userid'), 'fake-user');
    assert.equal(new Headers(init.headers).get('apptoken'), 'fake-token');
    assert.equal(init.redirect, 'error');
  }
  const statuses = [...output.matchAll(/name=status::([^\r\n]+)/g)].map(match => match[1]);
  assert.equal(statuses.length, 1, output);
  const status = statuses[0];
  assert.equal(process.exitCode ?? 0, status === 'failed' ? 1 : 0);
  const requests = calls.map(({ url, init }) => (init.method ?? 'GET') + ' ' + url.pathname);
  return { calls, requests, output, status, loginRequests };
}

test('defaults to a read-only check, paginates and checks quota without notes', async t => {
  const other = { data: [{ ...listing, appid: 12 }], total_page: 2 };
  const result = await run(t, [other, { ...page, total_page: 2 }, review, quota]);
  assert.equal(result.status, 'would-submit');
  assert.match(result.output, /name=app-id::11/);
  assert.match(result.output, /name=version::1\.10\.0/);
  assert.deepEqual(result.requests, [
    'GET /custom/app/review/list', 'GET /custom/app/review/list',
    'GET /custom/app/22/review', 'GET /custom/app/review/counts',
  ]);
  assert.deepEqual(Object.fromEntries(result.calls[1].url.searchParams), {
    page: '2', per_page: '20', app_type: '2', name: '', countries: '', devices: '', userid: 'fake-user',
  });
});

test('explicit dry run with notes performs no store writes', async t => {
  const result = await run(t, [page, review, quota], { ...live, 'DRY-RUN': 'true' });
  assert.equal(result.status, 'would-submit');
  assert.equal(result.calls.length, 3);
  assert.ok(result.requests.every(request => request.startsWith('GET')));
});

test('uploads the actual file, preserves metadata and verifies submission', async t => {
  const result = await run(t, [page, review, quota, upload, new Response(null, { status: 204 }), pending], live);
  assert.equal(result.status, 'submitted');
  assert.deepEqual(result.requests.slice(3), [
    'POST /custom/app/review/upload', 'POST /custom/app/22/review/new', 'GET /custom/app/22/review',
  ]);
  const form = result.calls[3].init.body;
  assert.ok(form instanceof FormData);
  assert.equal(form.get('app_type'), '2');
  assert.equal(form.get('is_free'), 'true');
  const file = form.get('file');
  assert.ok(file instanceof File);
  assert.equal(file.name, 'sample update.zab');
  assert.equal(file.type, 'application/octet-stream');
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
  const submission = result.calls[4].init;
  assert.equal(new Headers(submission.headers).get('content-type'), 'application/json');
  const { size, ...fields } = upload;
  assert.deepEqual(JSON.parse(String(submission.body)), {
    ...fields,
    meta: { ...meta, devices: [7, 8], new_description: [{ language: 'en', content: 'Changes' }] },
  });
});

test('defaults missing API declarations and accepts pending status 1', async t => {
  const withoutTypes = { ...review, meta: { ...meta, declared_api_types: undefined } };
  const result = await run(t, [
    page, withoutTypes, quota, upload, new Response(), { ...pending, status: 1 },
  ], live);
  assert.equal(result.status, 'submitted');
  assert.deepEqual(JSON.parse(String(result.calls[4].init.body)).meta.declared_api_types, []);
});

test('a failed review request is never retried', async t => {
  const result = await run(t, [page, review, quota, upload, new Error('private-network')], live);
  assert.equal(result.status, 'failed');
  assert.match(result.output, /console before retrying/i);
  assert.equal(result.calls.length, 5);
});

for (const [name, inputs] of Object.entries<Record<string, string>>({
  empty: { 'DRY-RUN': '' }, typo: { 'DRY-RUN': 'False' }, whitespace: { 'DRY-RUN': ' false ' },
  missing: { 'DRY-RUN': 'false' }, blank: { ...live, 'RELEASE-NOTES': '  ' },
  long: { ...live, 'RELEASE-NOTES': 'x'.repeat(201) },
  extension: { PACKAGE: 'file.zip' },
})) {
  test('rejects invalid input before login - ' + name, async t => {
    const result = await run(t, [], inputs);
    assert.equal(result.status, 'failed');
    assert.equal(result.loginRequests, 0);
  });
}

for (const [name, responses] of Object.entries({
  'pending list': [{ ...page, data: [{ ...listing, status: 6 }] }, review, quota],
  'pending review': [page, { ...review, status: 1 }],
  'same version': [page, { ...review, version }],
  'older package': [page, { ...review, version: '2.0' }],
  'no quota': [page, review, { ...quota, left: 0 }],
})) {
  test('skips without writes - ' + name, async t => {
    const result = await run(t, responses, live);
    assert.equal(result.status, 'skipped');
    assert.ok(result.requests.every(request => request.startsWith('GET')));
    if (name === 'pending list') assert.equal(result.calls.length, 1);
  });
}

for (const [name, responses] of Object.entries({
  'login failure': [],
  'missing listing': [{ ...page, data: [{ ...listing, appid: 12 }] }],
  'unapproved list': [{ ...page, data: [{ ...listing, status: 4 }] }, review, quota],
  'unapproved review': [page, { ...review, status: 4 }],
  'wrong internal ID': [page, { ...review, id: 11 }],
  'wrong app ID': [page, { ...review, appid: 22 }],
  'invalid devices': [page, { ...review, meta: { ...meta, devices: ['7'] } }],
  'invalid version': [page, { ...review, version: 'bad' }],
  'paid': [page, { ...review, meta: { ...meta, is_free: false } }],
  'multiple languages': [page, { ...review, meta: { ...meta, languages: ['en', 'de'] } }],
  'no English': [page, { ...review, meta: { ...meta, languages: ['de'] } }],
  'invalid quota': [page, review, { left: 3, total: 2 }],
  'negative quota': [page, review, { left: -1, total: 2 }],
  'HTTP error': [new Response('private-error', { status: 403 })],
  'network error': [new Error('private-network')],
  'schema error': [{ data: 'private-data' }],
})) {
  test('fails safely before upload - ' + name, async t => {
    const result = await run(t, responses, live);
    assert.equal(result.status, 'failed');
    assert.ok(result.requests.every(request => request.startsWith('GET')));
  });
}

for (const [name, change] of Object.entries({
  id: { appid: 22 }, version: { version: '1.11' }, size: { size: 1 },
  source: { source: null }, url: { download_url: 'bad-url' },
  'lost target': { files: [{ device: 8, version }] },
  'invalid device': { files: [{ device: 7, version }, { device: '8', version }] },
  'file version': { files: [{ device: 7, version: '1.11' }] },
})) {
  test('rejects upload before submission - ' + name, async t => {
    const result = await run(t, [page, review, quota, { ...upload, ...change }], live);
    assert.equal(result.status, 'failed');
    assert.equal(result.calls.length, 4);
  });
}

for (const [name, response] of Object.entries({
  status: review, version: { ...pending, version: '1.11' }, id: { ...pending, id: 23 },
  appid: { ...pending, appid: 23 }, network: new Error('private-network'),
})) {
  test('reports unconfirmed submission without retry - ' + name, async t => {
    const result = await run(t, [page, review, quota, upload, new Response(), response], live);
    assert.equal(result.status, 'failed');
    assert.match(result.output, /console before retrying/i);
    assert.equal(result.calls.length, 6);
  });
}
