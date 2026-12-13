# Contributing

Read the [roadmap](docs/ROADMAP.md), [architecture](docs/ARCHITECTURE.md) and [safety policy](docs/SAFETY_AND_PRIVACY.md) before proposing a feature. Step 1 is documentation and scaffolding. Run and test commands will be documented as the applications are initialized.

## Engineering conventions

- Keep transport, application services, persistence and AI adapters separate. Apply SOLID principles where they simplify change and testing. Introduce dependency interfaces at meaningful boundaries and use the existing monorepo modules before starting a separate service.
- Validate incoming requests and all provider responses with typed schemas. Keep REST under `/v1` and version live events. Preserve compatible behavior for existing callers. Use structured errors with stable codes and a request ID. Keep provider details, stack traces and policy internals out of user responses.
- Keep dependencies minimal. Review licenses, lock supported versions and put provider credentials into a secret manager or a local ignored environment file. Verify rights before adding source documents, data, model weights or assets.
- Log structured events with opaque correlation IDs, operation, outcome and timing. Avoid sensitive content and allowlisted data exemptions without privacy review. Make retries bounded and idempotent. Emit clear pause, retry or referral states when operations fail.
- Build tests alongside behavior. Unit-test policies and transitions. Integration-test repository, provider and API boundaries. Run browser tests for consent, accessibility, media interruption and guided workflows. Use synthetic or explicitly approved fixtures.
- Enforce least privilege and owner checks at every trust boundary. Evaluate authorization, privacy, repair safety and failure behavior whenever a change affects media, stored evidence, tools or instruction delivery.

## Git and review

Branch from the agreed base using a short descriptive name. Use Conventional Commits such as `docs: establish Fixora AI project foundation` or `feat(passport): register an owned device`. Keep changes scoped, and open a pull request that explains intent, validation, migration impact and any privacy or safety changes. Ask a maintainer to review. Changes to policies or procedures require the appropriate safety or content reviewer before release.

For documentation changes, review relative links, Mermaid diagrams, statement consistency and staged file scope. Once CI exists, require relevant lint, type, test, build and security checks before merging. Deploy from reviewed revisions through a controlled pipeline, exercise rollback and keep deployment credentials scoped to their environment. [Security reporting](SECURITY.md)
