import { z } from 'zod';
import { versionSchema } from './package.ts';

// Only these messages may reach the workflow log.
export class ActionError extends Error {}

const id = z.int().positive();
const listing = z.object({ id, appid: id, status: z.int() });
const pageSchema = z.object({
  data: z.array(listing),
  total_page: z.int().nonnegative(),
});
const reviewSchema = listing.extend({
  version: versionSchema,
  meta: z.looseObject({
    languages: z.array(z.string()),
    is_free: z.boolean(),
    devices: z.array(id),
    declared_api_types: z.array(z.unknown()).nullish(),
  }),
});
const quotaSchema = z.object({
  left: z.int().nonnegative(),
  total: z.int().nonnegative(),
}).refine(({ left, total }) => left <= total);
const uploadSchema = z.object({
  appid: id,
  version: versionSchema,
  filename: z.string().min(1),
  download_url: z.url({ protocol: /^https?$/ }),
  size: z.int().positive(),
  files: z.array(z.looseObject({ device: id, version: versionSchema })).min(1),
  source: z.looseObject({}),
});

type Review = z.infer<typeof reviewSchema>;
type Update = { bytes: Uint8Array<ArrayBuffer>; filename: string; version: string; notes: string };

export function client(userId: string, appToken: string) {
  async function request(path: string, init: RequestInit = {}) {
    const url = new URL('https://api-mifit-us2.zepp.com/custom/app/' + path);
    url.searchParams.set('userid', userId);
    const response = await fetch(url, {
      ...init,
      redirect: 'error',
      headers: { apptoken: appToken, ...init.headers },
    });
    if (!response.ok) throw new ActionError(`Zepp request failed (HTTP ${response.status}).`);
    return response;
  }

  async function findListing(appId: number) {
    for (let page = 1; ; page++) {
      const query = new URLSearchParams({
        page: String(page), per_page: '20', app_type: '2', name: '', countries: '', devices: '',
      });
      const response = await request('review/list?' + query);
      const { data, total_page } = pageSchema.parse(await response.json());
      const match = data.find(item => item.appid === appId);
      if (match) return match;
      if (page >= total_page || !data.length) {
        throw new ActionError('No existing Zepp listing matches the package app ID.');
      }
    }
  }

  async function getReview(item: z.infer<typeof listing>) {
    const response = await request(`${item.id}/review`);
    const review = reviewSchema.parse(await response.json());
    if (review.id !== item.id || review.appid !== item.appid) {
      throw new ActionError('The review IDs do not match the selected listing.');
    }
    return review;
  }

  async function counts() {
    const response = await request('review/counts');
    return quotaSchema.parse(await response.json());
  }

  async function submit(review: Review, update: Update) {
    const form = new FormData();
    form.set('file', new Blob([update.bytes], { type: 'application/octet-stream' }), update.filename);
    form.set('is_free', 'true');
    form.set('app_type', '2');
    const response = await request('review/upload', { method: 'POST', body: form });
    const upload = uploadSchema.parse(await response.json());
    if (
      upload.appid !== review.appid ||
      upload.version !== update.version ||
      upload.size !== update.bytes.byteLength ||
      upload.files.some(file => file.version !== update.version)
    ) {
      throw new ActionError('The uploaded app ID, version or size differs from the package.');
    }
    const devices = [...new Set(upload.files.map(file => file.device))];
    if (review.meta.devices.some(device => !devices.includes(device))) {
      throw new ActionError('The upload would remove an existing device target.');
    }

    const { size, ...fields } = upload;
    const payload = {
      ...fields,
      meta: {
        ...review.meta,
        devices,
        declared_api_types: review.meta.declared_api_types ?? [],
        new_description: [{ language: 'en', content: update.notes }],
      },
    };
    // Once this request starts, even a network error can leave a pending review.
    try {
      await request(`${review.id}/review/new`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const after = await getReview(review);
      if (after.version === update.version && isPending(after.status)) return;
    } catch {
      // Avoid leaking a response body or suggesting that a retry is safe.
    }
    throw new ActionError('Submission could not be verified. Check the Zepp console before retrying.');
  }

  return { findListing, getReview, counts, submit };
}

export function isPending(status: number) {
  return status === 1 || status === 6;
}
