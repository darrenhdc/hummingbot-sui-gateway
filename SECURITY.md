# Security Policy

## Alpha status

This repository is an unofficial, unaudited alpha fork. It is not production-ready and has no bug bounty. Only the latest alpha release line is considered for security fixes; older development branches and historical evidence are unsupported.

## Report a vulnerability

Use GitHub's private vulnerability reporting for this repository when available. If it is unavailable, contact the repository owner through their GitHub profile and request a private channel. Do not open a public issue containing exploit details, private keys, wallet secrets, passphrases, API tokens, or personal information.

Include the affected commit, route, network, reproduction steps, impact, and a minimal safe proof of concept. Never demonstrate an issue against someone else's wallet or funds.

## Safe testing

- Bind Gateway to localhost and keep development HTTP off untrusted networks.
- Use a dedicated wallet with no meaningful funds and a strong, unique Gateway passphrase.
- Keep private keys out of agents, logs, issues, pull requests, and command history.
- Start with read-only routes. Treat every execute/open/add/remove/close/collect route as a transaction that can lose funds.
- Review [known limitations](docs/known-limitations.md) before any write test.
