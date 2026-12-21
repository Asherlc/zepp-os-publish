# Zepp OS Publish

Submit a Zepp OS app or Workout Extension update for review from GitHub Actions. Start with a dry run to check the listing, version and review quota before uploading anything.

This unofficial action uses Zepp’s private API. The verified sign-in flow uses a US2 account with a Zepp email and password. Other regions and third-party sign-in methods are outside its scope. The API can change without notice.

## Before you start

- Use an existing approved, free listing with English as its only language. Follow [Zepp’s distribution guide](https://docs.zepp.com/docs/distribute/) to create a listing or manage other types of releases.
- Build one `.zab` file with a higher dotted numeric version. Include every device target the listing already supports.
- Store the account credentials in GitHub Actions secrets named `ZEPP_EMAIL` and `ZEPP_PASSWORD`. Restrict access to trusted release workflows, ideally through a protected environment.

## Check an update

Add this step after the build in the same job. Replace `dist/update.zab` with the exact file path produced by your build. The action includes its runtime dependencies.

```yaml
- name: Check Zepp update
  id: zepp
  uses: Asherlc/zepp-os-publish@v1
  with:
    email: ${{ secrets.ZEPP_EMAIL }}
    password: ${{ secrets.ZEPP_PASSWORD }}
    package: dist/update.zab
    dry-run: 'true'
```

A dry run signs in and reads the store. It gets the public app ID and version from the first `.zpk` inside the package, finds the listing and checks eligibility. A result of `would-submit` means the checks passed. Zepp can still reject the upload or submission.

## Submit for review

To submit, replace the check step with the following step. Set `dry-run` to exactly `'false'` and provide English release notes.

```yaml
- name: Submit Zepp update
  id: zepp
  uses: Asherlc/zepp-os-publish@v1
  with:
    email: ${{ secrets.ZEPP_EMAIL }}
    password: ${{ secrets.ZEPP_PASSWORD }}
    package: dist/update.zab
    release-notes: 'Improves workout summaries and fixes a timer display issue.'
    dry-run: 'false'
```

The action checks the uploaded app ID, version, size and device targets before requesting review. It reuses the listing metadata and updates the device list and English release notes. A final read must show the requested version pending review. Zepp decides whether to approve the release.

## Build a Zepp preview QR code

After installing the project dependencies and preparing the production build, use the `preview/` composite action only in a trusted push to `main` on an Ubuntu runner. Stage the release `.zab` before the preview step because Zeus replaces the project’s `dist/` output while building the preview. Store the current US2 Zeus session values in `ZEPP_APP_TOKEN` and `ZEPP_USER_ID` secrets. Refresh those secrets when the session expires. Zeus says the generated QR code expires after 7 days. The `steps.preview.outputs.qr-path` output is the local path to the PNG file.

```yaml
- name: Preserve release package
  if: github.event_name == 'push' && github.ref == 'refs/heads/main'
  run: mkdir -p release-files && cp dist/*.zab release-files/
- name: Build T-Rex 3 preview QR
  if: github.event_name == 'push' && github.ref == 'refs/heads/main'
  id: preview
  uses: Asherlc/zepp-os-publish/preview@<reviewed-commit-sha>
  with:
    app-token: ${{ secrets.ZEPP_APP_TOKEN }}
    user-id: ${{ secrets.ZEPP_USER_ID }}
- name: Stage preview QR
  if: steps.preview.outcome == 'success'
  env:
    QR_PATH: ${{ steps.preview.outputs.qr-path }}
  run: cp "$QR_PATH" release-files/crux-trex3.png
```

## Inputs

| Input | Required | Value |
| --- | --- | --- |
| `email` | Yes | Zepp account email from a secret |
| `password` | Yes | Zepp account password from a secret, including any surrounding spaces |
| `package` | Yes | Path to one built `.zab` file on the runner |
| `release-notes` | For submission | 1–200 characters of English release notes |
| `dry-run` | No | Defaults to `'true'`. Only `'false'` enables upload and submission. |

## Outputs

Use `${{ steps.zepp.outputs.status }}` to decide which follow-up steps to run. After reading the package, the action also sets `app-id` to its public Zepp app ID and `version` to its version string.

| Status | Meaning |
| --- | --- |
| `would-submit` | The dry run passed. No package was uploaded. |
| `submitted` | Zepp shows the requested version pending review. |
| `skipped` | A review is pending, the version is unchanged or older, or the review quota is exhausted. The step succeeds without uploading. |
| `failed` | The step failed. Check the Zepp console before retrying if a submission could not be confirmed. |

The action never withdraws a review or automatically retries a submission. If the quota is exhausted, wait until Zepp shows available reviews again.

## Credentials and trust

Use trusted packages and release branches. Keep credentials away from pull requests and any job running untrusted code. For production, replace `@v1` with a reviewed full commit SHA. See [GitHub’s secure use guidance](https://docs.github.com/en/actions/reference/security/secure-use).

The action masks the email, password and app token in GitHub Actions. It uses [@dofek/zepp-client](https://github.com/Asherlc/dofek/tree/main/packages/zepp-client) for sign-in. Keep runner logs private and avoid printing secrets in other steps.

## Local development

Use Node.js 24 and pnpm 10.33.0. Rebuild before testing so the offline tests exercise your changes in the bundled action. The tests use synthetic packages and mocked requests and require no Zepp credentials.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm test
actionlint .github/workflows/ci.yml
```

Commit the regenerated `dist/index.mjs` and [third-party notices](dist/THIRD_PARTY_NOTICES.txt) with source changes. CI rebuilds both files and checks for differences.

## License

[MIT](LICENSE)
