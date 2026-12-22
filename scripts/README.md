# Scripts

Reserved for repeatable developer and maintenance tasks as the applications are built. Document the inputs and side effects of any script here when it is added. [Contribution guide](../CONTRIBUTING.md)

- `test-authentication.sh` runs isolated PostgreSQL, Keycloak and Chromium integration, including the controlled Step 7 provider fixture by default.
- `test-openrouter-live.py` optionally exercises the real OpenRouter realtime provider using generated synthetic media on macOS. Setup and test limitations are in [multimodal AI](../docs/MULTIMODAL_AI.md#validation).
