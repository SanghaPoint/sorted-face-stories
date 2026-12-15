# Contributing to Sorted

Thanks for helping improve Sorted. Its core purpose is to let people review event photos locally while keeping original files and personal photo data private.

## Before opening an issue or pull request

- Describe the problem, the steps to reproduce it, and what you expected to happen.
- For a pull request, summarize the change and include the checks you ran.
- Keep changes focused. For larger behavior changes, open an issue first so the workflow can be discussed.

## Local development

Install the project's dependencies and start the local app:

```sh
bun install
bun run dev
```

Run the test suite before submitting:

```sh
bun run test
```

The project also provides `bun run lint` for its configured lint checks.

## Privacy and test data

- Never commit real event photos, face thumbnails, face fingerprints, photo metadata, or `.Sorted` event folders.
- Do not attach real photos, `.Sorted` folders, or logs containing personal filenames or other identifying details to issues or pull requests. Use synthetic or public-domain test images instead.
- Do not add code that uploads original photos or derived face data, or that requires a cloud service for local scanning, without first discussing the privacy impact with the maintainers.
- Never commit API keys, tokens, passwords, private keys, or other credentials. Use the project's approved secret-management process for any development integration that genuinely needs a credential.
- Preserve original filenames and contents during scanning. Physical moves must remain a deliberate, review-first action with a usable undo path.

## Pull requests

Please make sure your pull request:

1. Explains the user-visible behavior and any limitations.
2. Includes or updates focused tests for changed behavior where appropriate.
3. Passes `bun run test` and, when practical, `bun run lint`.
4. Contains no private photo data, personal event details, credentials, or generated local cache files.
