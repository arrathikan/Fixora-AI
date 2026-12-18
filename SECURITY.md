# Security policy

## Supported status

Fixora AI provides a development preview with an application health API, PostgreSQL-backed profiles and Keycloak authentication for its web and mobile clients. There is currently no supported deployment or released software version. This policy covers reports about this repository and will be extended before public deployment.

## Authentication controls

The API accepts verified Keycloak bearer access tokens with the required issuer, signature, token type, audience, role and authorized client. Protected profile requests use the caller's identity, and privileged actions require backend role checks. Web sessions use HttpOnly cookies and origin and CSRF checks. Native credentials are stored through Expo SecureStore. Keycloak uses a separate restricted identity database. The development configuration keeps administration and test email interfaces local. Production requires HTTPS, protected secrets, approved SMTP, coordinated session/rate-limit stores for multiple instances, and operational access and backup controls. Logout terminates local and identity sessions where available. Issued JWTs may remain valid for their remaining five-minute lifetime. [Authentication requirements](docs/AUTHENTICATION.md)

## Report a concern privately

Use the repository's GitHub **Security** tab and **Report a vulnerability** if private vulnerability reporting is available. Otherwise, contact a maintainer through an established private channel. The public repository should never contain reports with sensitive reproduction details, credentials, user recordings or private documents.

Include an affected revision or path, potential impact, safe reproduction context with redacted or synthetic data, and a way to contact you privately. Report harmful repair instructions and failures of safety or consent controls through the same channel. If you accidentally encounter user data, avoid copying it and describe the issue using the minimum information needed.

Maintainers should triage safety and privacy impact, acknowledge the reporter through the private channel, coordinate mitigation and discuss disclosure timing after a fix or restriction is available. Add a verified fallback reporting address and response targets before public launch. [Safety and privacy policy](docs/SAFETY_AND_PRIVACY.md)
