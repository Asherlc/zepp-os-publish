import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const { metafile } = await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.mjs',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node24',
  banner: {
    js: "import{createRequire as __zeppRequire}from'node:module';const require=__zeppRequire(import.meta.url);",
  },
  metafile: true,
  legalComments: 'inline',
});

// Resolve scoped packages and pnpm's nested paths from the actual bundle inputs.
const notices = new Map();
for (const path of Object.keys(metafile.outputs['dist/index.mjs'].inputs)) {
  const dir = path.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/)?.[0];
  if (!dir || notices.has(dir)) continue;
  const { name, version } = JSON.parse(readFileSync(dir + '/package.json', 'utf8'));
  const license = readdirSync(dir).find(file => /^license(\.md|\.txt)?$/i.test(file));
  if (!license) throw new Error('Missing license for ' + name);
  notices.set(dir, name + '@' + version + '\n\n' + readFileSync(dir + '/' + license, 'utf8').trim());
}
writeFileSync('dist/THIRD_PARTY_NOTICES.txt', [...notices.values()].sort().join('\n\n') + '\n');
