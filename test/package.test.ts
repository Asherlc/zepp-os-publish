import assert from 'node:assert/strict';
import test from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import { compareVersions, inspectPackage } from '../src/package.ts';

function zpk(appId: unknown, name: unknown) {
  const manifest = JSON.stringify({ app: { appId, version: { name } } });
  return zipSync({ 'device.zip': zipSync({ 'app.json': strToU8(manifest) }) });
}

test('reads only the first nested ZPK, even if later packages are invalid', () => {
  const bytes = zipSync({
    'manifest.json': strToU8('{}'),
    'targets/a.zpk': zpk(11, '1.10.0'),
    'targets/b.zpk': strToU8('invalid'),
  });
  assert.deepEqual(inspectPackage(bytes), { appId: 11, version: '1.10.0' });
});

test('rejects invalid app IDs, non-string versions and undotted versions', () => {
  for (const [id, name] of [[0, '1.2'], [-1, '1.2'], ['11', '1.2'], [11, 1.2], [11, '1'], [11, '1.a']]) {
    assert.throws(() => inspectPackage(zipSync({ 'x.zpk': zpk(id, name) })));
  }
});

test('rejects invalid, incomplete and oversized archives', () => {
  for (const bytes of [
    strToU8('invalid'),
    zipSync({}),
    zipSync({ 'x.zpk': zipSync({}) }),
    zipSync({ 'x.zpk': zipSync({ 'device.zip': zipSync({}) }) }),
    zipSync({ 'x.zpk': zpk(11, '0.'.repeat(530000) + '1') }),
  ]) {
    assert.throws(() => inspectPackage(bytes));
  }
});

test('orders dotted versions numerically with trailing zeroes', () => {
  assert.equal(compareVersions('1.10', '1.9.9'), 1);
  assert.equal(compareVersions('1.2', '1.2.0'), 0);
  assert.equal(compareVersions('1.2', '1.2.1'), -1);
});
