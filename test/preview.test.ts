import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
const previewModule = '../preview/preview.mjs';
const { previewLink, uploadPreview } = await import(previewModule);

const code = '0123456789abcdefghijklmnopqrstuv';
const link = `zpkd1://api-mifit-us2.zepp.com/custom/tools/app-dial/download/${code}`;

test('accepts the top-level zpkd1 preview response', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zepp-preview-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'preview.zab');
  await writeFile(file, 'fixture');
  let request: { url: URL; init: RequestInit } | undefined;
  const result = await uploadPreview({
    file,
    userId: 'fixture-user',
    appToken: 'fixture-token',
    fetchImpl: async (input: string | URL, init: RequestInit) => {
      request = { url: new URL(input), init };
      return Response.json({ protocol: 'zpkd1', code });
    },
  });
  assert.equal(result, link);
  assert.equal(request?.url.href, 'https://api-mifit-us2.zepp.com/custom/tools/app-dial/upload?userid=fixture-user');
  assert.equal(request?.init.method, 'POST');
  assert.equal(request?.init.redirect, 'error');
  assert.equal(new Headers(request?.init.headers).get('apptoken'), 'fixture-token');
  const form = request?.init.body as FormData;
  assert.equal(form.get('app_type'), '2');
  const uploaded = form.get('file') as File;
  assert.equal(uploaded.name, 'preview.zab');
  assert.equal(await uploaded.text(), 'fixture');
});

test('does not expose an HTTP error response body', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zepp-preview-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'preview.zab');
  await writeFile(file, 'fixture');
  await assert.rejects(uploadPreview({
    file,
    userId: 'fixture-user',
    appToken: 'fixture-token',
    fetchImpl: async (_url: string | URL, _init: RequestInit) =>
      new Response('sensitive-server-detail', { status: 503 }),
  }), error => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, 'Preview upload failed with HTTP 503');
    assert.doesNotMatch(error.message, /sensitive-server-detail/);
    return true;
  });
});

test('rejects wrong protocols and malformed codes', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zepp-preview-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'preview.zab');
  await writeFile(file, 'fixture');
  for (const body of [
    { protocol: 'other', code },
    { protocol: 'zpkd1', data: { code } },
    { protocol: 'zpkd1', code: 'short' },
    { protocol: 'zpkd1', code: `${code}_` },
    { protocol: 'zpkd1', code: 0 },
  ]) {
    await assert.rejects(uploadPreview({
      file,
      userId: 'fixture-user',
      appToken: 'fixture-token',
      fetchImpl: async (_url: string | URL, _init: RequestInit) => Response.json(body),
    }));
  }
  assert.throws(() => previewLink(`${code}-`));
});
