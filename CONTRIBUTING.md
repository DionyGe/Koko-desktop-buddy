# Contributing

Thanks for your interest in contributing! This project is a desktop companion app built with Electron and Live2D.

## Getting Started

```bash
git clone https://github.com/DionyGe/koko-desktop-buddy.git
cd koko-desktop-buddy
npm install
npm start
```

**Requirements:** Node.js v18+, macOS (desktop monitoring uses `osascript`)

## Project Architecture

- **Main process:** `main.js` -- Electron app lifecycle, IPC handlers, system tray
- **Renderer:** `renderer/` -- Live2D rendering, UI, behavior systems
- **Engines:** `renderer/soul-engine.js` (internal state), `renderer/scene-engine.js` (ambient behavior), `renderer/behavior-chain.js` (multi-step actions)
- **Character data:** `characters/*.js` (personality texts), `prompts/*.md` (LLM system prompts)
- **Config:** `config-manager.js` -- schema-driven, stored in `~/.koko-config.json`

## How to Contribute

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/my-feature`)
3. Make your changes
4. Test locally with `npm start`
5. Commit with a clear message
6. Open a Pull Request

## Adding a Custom Character

1. Create `characters/yourchar.js` following the structure in `characters/koko.js`
2. Create `prompts/yourchar.md` following the structure in `prompts/koko.md`
3. Set `character.id` to `yourchar` in config

The engine code reads from `window._charProfile` and never branches on character ID directly, so any character that provides the required fields will work.

## Code Style

- 2-space indentation, LF line endings
- No framework -- vanilla JS with Electron APIs
- Keep modules self-contained with clear IPC boundaries

## Reporting Issues

Please include:
- macOS version
- Node.js version (`node --version`)
- Steps to reproduce
- Console output (DevTools: Cmd+Shift+I in the app window)
