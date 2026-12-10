# Security policy

## Reporting a vulnerability

Report a vulnerability privately through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability**. Do not open a public issue for it.

Say what is affected, how to reproduce it, and what an attacker could do with it.

## Supported versions

Fixes land on `main` and ship in each plugin's next version.

## Scope

The plugins run inside Claude Code and read JSON files under the user's home directory. They make
no network call themselves, submit no prompt and call no model; the only processes they start are
the producer's own commands. `scripts/check_allowlist.py` fails the build for the `ai-harness`
plugin if that changes. A report that a local process with write access to the
user's state directory can change what a plugin draws is expected behaviour, not a vulnerability:
that process already runs as the user.

## Secrets in this repository

This repository is public and must hold no secrets. A gitleaks pre-commit hook scans every commit.
If you find a credential in the history, report it as above so it can be rotated.
