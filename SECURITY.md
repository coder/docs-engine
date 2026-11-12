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
- Errors or inaccuracies in the documentation content, which lives in [`coder/coder`](https://github.com/coder/coder).
  Content that gets past the engine's sanitizer, or runs script on the docs site, is **in scope**.
  Report a vulnerability in the Coder product itself the same way, by email to [security@coder.com](mailto:security@coder.com).
- Volumetric denial of service and findings in third-party services, as in Coder's policy.

## Our commitments

When working with us, according to this policy, you can expect us to:

- Respond to your report promptly, and work with you to understand and validate your report;
- Strive to keep you informed about the progress of a vulnerability as it is processed;
- Work to remediate discovered vulnerabilities in a timely manner, within our operational constraints; and
- Extend Safe Harbor for your vulnerability research that is related to this policy.

## Our expectations

In participating in our vulnerability disclosure program in good faith, we ask that you:

- Play by the rules, including following this policy and any other relevant agreements.
  If there is any inconsistency between this policy and any other applicable terms, the terms of this policy will prevail;
- Report any vulnerability you've discovered promptly;
- Avoid violating the privacy of others, disrupting our systems, destroying data, and/or harming user experience;
- Use only the official channels to discuss vulnerability information with us;
- Provide us a reasonable amount of time (at least 90 days from the initial report) to resolve the issue before you disclose it publicly;
- Perform testing only on in-scope systems, and respect systems and activities which are out of scope;
- If a vulnerability provides unintended access to data: limit the amount of data you access to the minimum required for effectively demonstrating a proof of concept; and cease testing and submit a report immediately if you encounter any user data during testing, such as Personally Identifiable Information (PII), Personal Healthcare Information (PHI), credit card data, or proprietary information;
- Only interact with test accounts you own or with explicit permission from the account holder; and
- Do not engage in extortion.
