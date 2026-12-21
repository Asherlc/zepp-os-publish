import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function previewLink(code) {
  if (typeof code !== 'string' || !/^[A-Za-z0-9]{32}$/.test(code)) throw new Error('Invalid preview upload code');
  return `zpkd1://api-mifit-us2.zepp.com/custom/tools/app-dial/download/${code}`;
}

export async function uploadPreview({ file, userId, appToken, fetchImpl = fetch }) {
  if (!userId || !appToken) throw new Error('Zeus session user ID and app token are required');
  const form = new FormData();
  form.set('app_type', '2');
  form.set('file', new Blob([await readFile(file)]), path.basename(file));
  const url = new URL('https://api-mifit-us2.zepp.com/custom/tools/app-dial/upload');
  url.searchParams.set('userid', userId);
  const response = await fetchImpl(url, { method: 'POST', headers: { apptoken: appToken }, body: form, redirect: 'error' });
  if (!response.ok) throw new Error(`Preview upload failed with HTTP ${response.status}`);
  let body;
  try { body = await response.json(); } catch { throw new Error('Preview upload returned invalid JSON'); }
  if (body?.protocol !== 'zpkd1') throw new Error('Preview upload returned an invalid protocol');
  return previewLink(body.code);
}

async function main() {
  const project = path.resolve(process.env.INPUT_PROJECT || '.');
  const appToken = process.env.INPUT_APP_TOKEN;
  const userId = process.env.INPUT_USER_ID;
  const target = process.env.INPUT_TARGET || 'Amazfit T-Rex 3';
  if (!appToken || !userId) throw new Error('Zeus session user ID and app token are required');
  const appJson = JSON.parse(await readFile(path.join(project, 'app.json'), 'utf8'));
  const appId = appJson?.app?.appId;
  if (!appId) throw new Error('app.json is missing app.appId');
  delete process.env.INPUT_APP_TOKEN;
  delete process.env.INPUT_USER_ID;
  process.chdir(project);
  const req = createRequire(path.join(project, 'package.json'));
  const dir = path.dirname(req.resolve('@zeppos/zeus-cli/package.json'));
  req(req.resolve('module-alias', { paths: [dir] }))({ base: dir });
  const { modules } = req('zeppos-app-utils');
  const { chooseBuildPackages } = req(path.join(dir, 'modules/build.js'));
  const args = { _: ['preview'], target };
  Object.assign(args, await chooseBuildPackages('preview', args));
  if (args.device !== target) throw new Error('Unexpected Zeus device');
  const zab = await modules.buildSupportV3Config(project, 'preview', { ...args, renameWithAppId: appId });
  if (!zab) throw new Error('Missing preview build');
  const file = path.join(project, 'dist', zab);
  const link = await uploadPreview({ file, userId, appToken });
  const outputPath = path.join(process.env.RUNNER_TEMP || '/tmp', 'zepp-preview-qr.png');
  const qr = spawnSync('qrencode', ['-s', '8', '-m', '4', '-o', outputPath, '-t', 'PNG'], { input: link, encoding: 'utf8' });
  if (qr.status !== 0) throw new Error('qrencode failed to write the preview QR image');
  await writeFile(process.env.GITHUB_OUTPUT, `qr-path=${outputPath}\n`, { flag: 'a' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
