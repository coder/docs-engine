# Security

This repository holds the engine that builds Coder's documentation at [coder.com/docs](https://coder.com/docs).
Coder's [security policy](https://coder.com/security/policy) covers it, and reports follow the same process as the rest of Coder.

## Reporting a vulnerability

Email [security@coder.com](mailto:security@coder.com) with as much detail as you can: what you found, how to reproduce it, and the affected page, file or commit.
Please **do not** open a public issue or pull request for a security problem.

## Scope

In scope:

- The docs engine's code in this repository.
- The documentation site it builds, including the per-version archive and the offline docs bundle.

Out of scope:

- Uses of the engine outside of building Coder's documentation, which aren't supported.
- The documentation content itself, which lives in [`coder/coder`](https://github.com/coder/coder) under `docs/`.
  Report a problem with the Coder product there, through the same address.
- Volumetric denial of service and findings in third-party services, as in Coder's policy.
