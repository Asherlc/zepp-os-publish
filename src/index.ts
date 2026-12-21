import * as core from '@actions/core';
import { signInToZepp } from '@dofek/zepp-client';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { ActionError, client, isPending } from './marketplace.ts';
import { compareVersions, inspectPackage } from './package.ts';

async function loadPackage(path: string) {
  if (!path.endsWith('.zab')) throw new ActionError('Provide a single .zab package path.');
  try {
    const bytes = await readFile(path);
    return { ...inspectPackage(bytes), bytes, filename: basename(path) };
  } catch {
    throw new ActionError('Cannot read the .zab package. Check the archive, app ID and dotted version.');
  }
}

function skip(reason: string) {
  core.info(reason);
  return 'skipped';
}

function isApproved(status: number) {
  if (status === 2) return true;
  if (isPending(status)) return false;
  throw new ActionError('The Zepp listing is not approved for updates.');
}

async function run() {
  const email = core.getInput('email');
  const password = core.getInput('password', { trimWhitespace: false });
  if (!email || !password) throw new ActionError('Zepp credentials are required.');
  core.setSecret(email);
  core.setSecret(password);

  const dryRun = process.env['INPUT_DRY-RUN'] ?? 'true';
  if (dryRun !== 'true' && dryRun !== 'false') {
    throw new ActionError('dry-run must be exactly true or false.');
  }
  const notes = core.getInput('release-notes');
  if (dryRun === 'false' && (!notes || notes.length > 200)) {
    throw new ActionError('Provide 1–200 characters of English release notes for submission.');
  }
  const update = await loadPackage(core.getInput('package'));
  core.setOutput('app-id', String(update.appId));
  core.setOutput('version', update.version);

  const login = await signInToZepp(email, password, fetch).catch(() => {
    throw new ActionError('Zepp sign-in failed. Check the credentials and account region.');
  });
  core.setSecret(login.appToken);
  const store = client(login.userId, login.appToken);
  const listing = await store.findListing(update.appId);
  const pendingMessage = 'A Zepp review is already pending.';
  if (!isApproved(listing.status)) return skip(pendingMessage);
  const review = await store.getReview(listing);
  if (!isApproved(review.status)) return skip(pendingMessage);

  const { is_free, languages } = review.meta;
  if (!is_free || languages.length !== 1 || languages[0] !== 'en') {
    throw new ActionError('Only free listings with English as the sole language are supported.');
  }
  if (compareVersions(update.version, review.version) <= 0) {
    return skip('The package version is no newer than the listing.');
  }
  if ((await store.counts()).left === 0) return skip('Zepp review quota is depleted.');
  if (dryRun === 'true') {
    core.info('The package is eligible for upload. No review was requested.');
    return 'would-submit';
  }
  await store.submit(review, { ...update, notes });
  core.info('Zepp confirmed the update is pending review.');
  return 'submitted';
}

try {
  core.setOutput('status', await run());
} catch (error) {
  core.setOutput('status', 'failed');
  core.setFailed(error instanceof ActionError ? error.message : 'Zepp request failed or returned unexpected data.');
}
