# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| 0.4.x   | Yes       |
| < 0.4   | No        |

## Reporting a Vulnerability

If you discover a security vulnerability, please report it responsibly:

1. **Do NOT open a public issue**
2. Email the maintainer directly or use [GitHub Security Advisories](https://github.com/DionyGe/aniya-companion/security/advisories/new)
3. Include a description of the vulnerability, steps to reproduce, and potential impact

You should receive a response within 72 hours. We will work with you to understand and address the issue before any public disclosure.

## Security Considerations

### API Keys
- All API keys (LLM, TTS) are encrypted at rest using Electron's `safeStorage` (OS keychain)
- Keys are never logged or transmitted except to their intended API endpoints
- The `.env` file is gitignored; `.env.example` contains no real keys

### Local HTTP Server
- The companion runs a local server on `localhost:19198` for integrations
- Cross-origin requests are blocked (origin validation)
- Request body size is limited to 1MB
- Sensitive config values are redacted in GET /config responses

### Electron Security
- `contextIsolation: true` on all windows
- `nodeIntegration: false` on all windows
- Preload scripts expose a minimal IPC API via `contextBridge`
- Content Security Policy restricts network access to known API endpoints

### Data Storage
- All user data is stored locally in `~/Library/Application Support/Aniya Companion/` (macOS) or platform equivalent
- No telemetry, analytics, or external data collection
