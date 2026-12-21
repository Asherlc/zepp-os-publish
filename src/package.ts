import { unzipSync } from 'fflate';
import { z } from 'zod';

export const versionSchema = z.string().regex(/^\d+(?:\.\d+)+$/);
const manifestSchema = z.object({
  app: z.object({
    appId: z.int().positive(),
    version: z.object({ name: versionSchema }),
  }),
});

function extract(bytes: Uint8Array, matches: (name: string) => boolean, limit: number) {
  let selected = false;
  const files = unzipSync(bytes, {
    filter(file) {
      if (selected || !matches(file.name)) return false;
      if (file.originalSize > limit) throw new Error('Archive member exceeds size limit');
      selected = true;
      return true;
    },
  });
  const [file] = Object.values(files);
  if (!file || file.byteLength > limit) throw new Error('Missing or oversized archive member');
  return file;
}

export function inspectPackage(bytes: Uint8Array) {
  const zpk = extract(bytes, name => name.endsWith('.zpk'), 64 * 1024 * 1024);
  const device = extract(zpk, name => name === 'device.zip', 32 * 1024 * 1024);
  const manifest = extract(device, name => name === 'app.json', 1024 * 1024);
  const { app } = manifestSchema.parse(JSON.parse(new TextDecoder().decode(manifest)));
  return { appId: app.appId, version: app.version.name };
}

export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(BigInt);
  const right = b.split('.').map(BigInt);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0n) - (right[i] ?? 0n);
    if (difference !== 0n) return difference > 0n ? 1 : -1;
  }
  return 0;
}
