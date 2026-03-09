# Contributing to Aniya Companion

Thanks for your interest in contributing! This project welcomes pull requests of all kinds — bug fixes, new features, documentation improvements, and more.

## Quick Start

```bash
git clone https://github.com/DionyGe/aniya-companion.git
cd aniya-companion
npm install
npm start
```

## Development Workflow

1. **Fork** the repository and create a branch from `main`
2. **Make your changes** — keep commits focused and atomic
3. **Run tests** before submitting: `npm test`
4. **Open a pull request** with a clear description of what changed and why

## Project Structure

```
main.js                  # Electron main process
renderer/                # Browser-side modules (Live2D, UI, interactions)
  app.js                 # Renderer entry point — wires all modules
  soul-engine.js         # 5D internal state engine
  behavior-chain.js      # 11 narrative behavior sequences
  ...
config-manager.js        # Schema-driven configuration
llm-bridge.js            # Multi-provider LLM abstraction
i18n/                    # Internationalization (en/zh)
test/                    # Vitest test suite
```

## Code Style

- Vanilla JavaScript (no TypeScript, no build step)
- 2-space indentation
- Single quotes for strings
- Module pattern: one class/concern per file, exported via `module.exports`
- Renderer modules attach to globals (no bundler) — loaded via `<script>` tags

## Testing

```bash
npm test           # Run all 224 tests
npm run test:watch # Watch mode during development
```

Tests live in `test/` and use [Vitest](https://vitest.dev/). Renderer tests use a jsdom environment with mocks defined in `test/helpers/renderer-env.js`.

When adding new features, please include tests for the core logic.

## Adding a New Behavior Chain

1. Define the chain in `renderer/behavior-chain.js` (see existing chains for the pattern)
2. Add i18n strings in `i18n/fragments/soul-behavior-{en,zh}.json`
3. Add a test in `test/renderer/behavior-chain.test.js`

## Adding i18n Strings

1. Add keys to both `i18n/locales/en.json` and `i18n/locales/zh.json`
2. For module-specific text, use fragment files in `i18n/fragments/`
3. Use `i18n.t('key.path')` in renderer, straight English in main process

## Platform Notes

- **macOS**: Full functionality including scene detection (osascript) and system TTS (`say`)
- **Windows/Linux**: Scene detection and system TTS are gracefully disabled; all other features work

## Commit Messages

- Use present tense ("Add feature" not "Added feature")
- Keep the first line under 72 characters
- Reference issues when relevant (`Fixes #123`)

## Reporting Issues

- Use the [bug report template](.github/ISSUE_TEMPLATE/bug_report.yml) for bugs
- Use the [feature request template](.github/ISSUE_TEMPLATE/feature_request.yml) for ideas
- Include your OS, Node.js version, and Electron version when reporting bugs

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
