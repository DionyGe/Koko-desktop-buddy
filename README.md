# Aniya Companion

A Live2D desktop companion app featuring Anya Forger from Spy x Family. She sits on your desktop, chats with you, reacts to what you are doing, and keeps you on track.

## Features

- **Live2D Character** -- Animated Cubism 4 model rendered with PixiJS, with expression and motion support
- **LLM Chat** -- Conversational AI via DeepSeek, Claude (Anthropic), or Ollama (local)
- **Text-to-Speech** -- Anya-voiced responses powered by Fish Audio
- **Speech-to-Text** -- Voice input via Groq Whisper
- **Health Reminders** -- Periodic reminders to drink water, stretch, and rest your eyes
- **Desktop Monitoring** -- Watches your active window and reacts to what you are doing (macOS `osascript`)
- **Task Tracking** -- Daily task list with progress tracking and companion encouragement
- **Context-Aware Reactions** -- Multi-layer context brain that reads your desktop state and generates relevant commentary

## Prerequisites

- **Node.js** v18+ (run `node --version` to check; npm ships with it)
- **macOS** recommended (desktop monitoring uses `osascript`; the app runs on other platforms with reduced features)

## Quick Start

```bash
# Clone the repository
git clone https://github.com/DionyGe/Koko-desktop-buddy.git
cd Koko-desktop-buddy

# Install dependencies (downloads Electron, ~200MB on first install)
npm install

# Configure API keys
cp .env.example .env
# Edit .env — at minimum, add a DeepSeek key to enable chat

# Start the app
npm start
```

> **Minimum setup**: Only a DeepSeek API key is needed to start chatting. TTS (Fish Audio) and STT (Groq) are optional — without them, the companion communicates via text only.

## Configuration

### API Keys (`.env`)

Copy `.env.example` to `.env` and fill in the keys you need:

| Variable | Service | Required |
|---|---|---|
| `DEEPSEEK_API_KEY` | DeepSeek LLM | **Yes** (default provider) |
| `ANTHROPIC_API_KEY` | Claude (Anthropic) | If using Claude provider |
| `FISH_API_KEY` | Fish Audio TTS | Optional — enables voice output |
| `GROQ_API_KEY` | Groq Whisper STT | Optional — enables voice input |

> **Ollama (local LLM)**: No API key needed. Install [Ollama](https://ollama.ai), run `ollama serve`, pull a model (e.g. `ollama pull qwen2.5`), then set `llm.provider` to `ollama` in the dashboard.

### Runtime Config (`~/.aniya-config.json`)

Runtime settings are stored in `~/.aniya-config.json`. You can edit this file directly or use the HTTP config API (see below). Settings include LLM provider selection, TTS voice reference ID, health reminder intervals, and more.

### Character Prompt

The companion personality is defined in `prompts/aniya.md`. Edit this file to change how the companion speaks and behaves. The name and personality are fully customizable.

## Live2D Model

A free Live2D model ([Hiyori](https://www.live2d.com/en/learn/sample/)) is bundled as fallback. If the configured model is not found, Hiyori loads automatically.

To use your own Cubism 4 model:

1. Place the model files under `assets/live2d/`.
2. Update `character.modelPath` in `~/.aniya-config.json` to point to your `.model3.json`.
3. The 16 expression files in `assets/live2d/expressions/` use standard Live2D parameters and work with most models.

The Live2D Cubism Core SDK and PixiJS Live2D Display libraries are vendored in `vendor/`.

## Project Structure

```
aniya-companion/
├── main.js                  # Electron main process
├── preload.js               # Preload script (context bridge)
├── server.js                # HTTP API server (port 19198)
├── llm-bridge.js            # LLM provider abstraction
├── tts.js                   # Fish Audio TTS
├── stt.js                   # Groq Whisper STT
├── config-manager.js        # Config read/write (~/.aniya-config.json)
├── affinity-system.js       # 10-level relationship progression
├── episodic-memory.js       # Event recording and recall
├── context-brain.js         # Context-aware reaction engine
├── desktop-monitor.js       # Active window monitor (osascript)
├── claude-monitor.js        # Claude Code session monitor (optional)
├── health-reminder.js       # Health reminder scheduler
├── task-manager.js          # Daily task tracker
├── memory-tracker.js        # Behavioral memory (wake patterns, app usage)
├── daily-script.js          # Daily routine scripts
├── tray-icon.js             # System tray icon
├── characters/
│   └── *.js                 # Character personality profiles
├── prompts/
│   └── aniya.md             # Character system prompt
├── renderer/
│   ├── index.html           # Main window HTML
│   ├── app.js               # Renderer entry point
│   ├── soul-engine.js       # 5D internal state engine
│   ├── live2d-renderer.js   # Live2D model loading and rendering
│   ├── chat-controller.js   # Chat UI logic
│   ├── mood-system.js       # Expression and mood state
│   ├── scene-engine.js      # Scene transitions and idle cycles
│   ├── param-animator.js    # Smooth parameter animations
│   ├── behavior-chain.js    # Multi-step behavior chains
│   ├── autonomous-gaze.js   # Autonomous eye movement
│   ├── discovery-system.js  # Progressive feature discovery
│   ├── hint-system.js       # Interaction hints and guidance
│   ├── bubble.js            # Chat bubble rendering
│   ├── particles.js         # Particle effects
│   ├── tts-manager.js       # TTS playback in renderer
│   ├── voice-input.js       # Microphone capture
│   ├── startup-greeting.js  # Time-aware startup greetings
│   ├── notification-handler.js # External notification display
│   ├── interaction-handler.js  # User interaction processing
│   └── style.css            # Styles
├── dashboard.html           # Settings and profile dashboard
├── assets/
│   └── live2d/              # Live2D model + expressions + motions
├── vendor/                  # Vendored JS libraries
└── .env.example             # Environment variable template
```

## HTTP API

The app runs a local HTTP server on port **19198**. This allows external scripts and tools to interact with the companion.

### `GET /health`

Health check. Returns `200 OK` with status JSON.

### `GET /config`

Returns the current runtime configuration.

### `POST /config`

Updates runtime configuration. Send a JSON body with the fields to update.

```bash
curl -X POST http://localhost:19198/config \
  -H "Content-Type: application/json" \
  -d '{"llm.provider": "deepseek"}'
```

### `POST /notify`

Send a notification to the companion. She will react and speak the message.

```bash
curl -X POST http://localhost:19198/notify \
  -H "Content-Type: application/json" \
  -d '{"event": "custom", "type": "reminder", "text": "Time for a meeting!"}'
```

## License

MIT -- see [LICENSE](LICENSE) for details.
