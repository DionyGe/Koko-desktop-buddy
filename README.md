# Aniya Companion

A Live2D desktop companion for Claude Code users on macOS. She announces when Claude finishes work, reminds you when input is needed, and keeps you company while you code.

Built with Electron + PixiJS + Live2D Cubism Core.

> **Fan Project Notice:** This is a fan-made project inspired by the character Anya Forger from *SPY x FAMILY* by Tatsuya Endo. It is not affiliated with, endorsed by, or connected to the creators, publishers, or rights holders of SPY x FAMILY. This project is for personal, non-commercial, educational use only. All character rights belong to their respective owners.

<!-- TODO: Add demo GIF here -->
<!-- ![Demo](docs/demo.gif) -->

## Download

Grab the latest `.dmg` from the **[Releases page](../../releases)**.

> **First launch on macOS:** The app is unsigned. Right-click the app > **Open** > **Open** to bypass Gatekeeper.

Or run from source:

```bash
git clone https://github.com/DionyGe/aniya-companion.git
cd aniya-companion
npm install
npm start
```

Requires Node.js 18+. macOS 12+ only (scene detection and TTS depend on macOS APIs).

## Features

### Claude Code Integration
- **Work complete announcement** — TTS notification when Claude finishes a task
- **Input needed reminder** — alerts you when Claude is waiting for your response
- **Error notification** — lets you know when something went wrong
- **Auto-setup** — automatically registers MCP server and hooks with Claude Code

### Scene Awareness
- **Desktop monitoring** — detects what you're doing (coding, browsing, listening to music, idle)
- **Scene-matched behavior** — different expressions and bubbles for each scene
- **Overwork warning** — reminds you to take breaks after extended coding sessions
- **Late night reminder** — nudges you when working past midnight

### Behavior Chains
Narrative sequences that play out organically based on context:

| Chain | Trigger |
|-------|---------|
| Dozing | Idle for a while, gets drowsy, nods off |
| Curious | Notices something, tilts head to observe |
| Stretching | Working too long, stretches out |
| Bored | Nothing happening, sighs and looks around |
| Humming | Music playing, sways to the beat |
| Active Affection | Idle too long, seeks your attention |
| Missing You | Gazes toward your cursor |
| Secret Sharing | Leans in to whisper a secret |
| Secret Dance | Rare — spontaneous dance |
| Daydream | Rare — eyes unfocus, drifts into imagination |
| Air Doodle | Rare — draws in the air with focus |

### Interactions
- **Click** — mood-aware reactions (happy/neutral/grumpy/sleepy)
- **Double-click** — excited reactions with particle effects
- **Rapid-click** — gets annoyed
- **Drag** — surprised, then happy (gentle) or upset (rough)
- **Right-click** — context menu (feed peanut, settings)
- **Long press** — head pat reaction with blush animation

### Also Included
- **Live2D rendering** — 16 expressions, 4 motion groups, physics simulation
- **TTS** — Fish Audio custom voice + macOS system voice fallback
- **Mood system** — time-of-day aware, affects expression selection
- **Holiday greetings** — special reactions on holidays
- **i18n** — English and Chinese

## What Works Out of the Box

Everything works with zero configuration. An API key unlocks one optional feature:

| Feature | Without API Key | With API Key |
|---------|:---:|:---:|
| Claude Code integration | Yes | Yes |
| Scene detection + behavior chains | Yes | Yes |
| All interactions (click/drag/long-press) | Yes | Yes |
| Mood system + expressions | Yes | Yes |
| Voice (TTS) | macOS system voice | Fish Audio custom voice |

## API Key (Optional)

| Service | Purpose | Required? |
|---------|---------|-----------|
| [Fish Audio](https://fish.audio) | Custom voice synthesis | No — falls back to macOS system voice |

## Configuration

Settings are adjustable via the tray icon menu, or by editing `~/.aniya-config.json` directly.

The character personality prompt lives in `prompts/aniya.md` — edit it to change how she speaks.

## HTTP API

A local server runs on port **19198** for external integrations:

```bash
# Send a notification
curl -X POST http://localhost:19198/notify \
  -H "Content-Type: application/json" \
  -d '{"event": "custom", "type": "reminder", "text": "Time for a meeting!"}'

# Check Claude status
curl http://localhost:19198/user-state

# Health check
curl http://localhost:19198/health
```

## Development

```bash
npm start          # Run the app
npm test           # Run tests (vitest, 189 tests)
npm run test:watch # Watch mode
npm run build      # Build macOS .dmg + .zip (arm64 + x64)
npm run build:dir  # Build .app only (faster, no .dmg)
```

### Project Structure

```
main.js                     # Electron main process orchestrator
renderer/
  app.js                    # Renderer entry — wires all modules together
  mood-system.js            # Mood value + expression selection
  behavior-chain.js         # 11 narrative behavior sequences
  scene-engine.js           # Scene transitions + expression cycling
  interaction-handler.js    # Click/drag/long-press handling
  startup-greeting.js       # Holiday greetings + time-of-day greeting
  ...
config-manager.js           # Schema-driven config with encryption
desktop-monitor.js          # macOS scene detection via osascript
claude-monitor.js           # Claude Code work state tracking
claude-integration.js       # MCP server + hooks auto-registration
tts.js                      # Fish Audio + system voice TTS
server.js                   # HTTP API on localhost:19198
```

### Tech Stack

| Component | Version |
|-----------|---------|
| Electron | 40.6.1 |
| PixiJS | 6.5.10 (vendored) |
| Live2D Cubism Core | 5.1.0 (vendored) |
| Vitest | 4.x |

## Custom Character

The app ships with the free [Hiyori](https://www.live2d.com/en/learn/sample/) sample model by Live2D Inc. To use a different character model:

1. Place your Cubism 4 model folder under `assets/live2d/`
2. Set **Model Path** in settings to your `.model3.json`
3. Optionally set a **Fish Audio Voice ID** to match your character's voice
4. Edit the personality prompt in `prompts/` to change how she speaks

For a complete walkthrough see **[Create Your Own Character](docs/custom-character.md)**.

## Related

- **[koko-desktop-buddy](https://github.com/DionyGe/koko-desktop-buddy)** — IP-clean open source version with a different character

## License

Code is [MIT](LICENSE). Character content under `characters/` and `prompts/` is fan-made and licensed for **personal, non-commercial use only** — see [`characters/LICENSE`](characters/LICENSE).
