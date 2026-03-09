# Create Your Own Character in 5 Steps

This guide walks you through creating a fully custom character for Aniya Companion. You can go as minimal or as detailed as you like — at minimum, you only need a Live2D model and a personality prompt.

## Step 1: Live2D Model

Place your Cubism 4 model folder under `assets/live2d/`, then set the model path in Settings:

1. Copy your model folder (e.g. `my-char/`) into `assets/live2d/`
2. Open **Settings** (tray icon > Profile > Settings tab)
3. Set **Model Path** to `assets/live2d/my-char/my-char.model3.json`
4. Restart the app

The model folder should contain at minimum:
- A `.model3.json` file (the model definition)
- A `.moc3` file (the model data)
- Texture files (`.png`)

Expressions (`.exp3.json`) and motions (`.motion3.json`) are optional but recommended. See [Step 5](#step-5-expression-mapping) for how expressions are mapped.

> **Tip:** Free sample models are available from the [Live2D Sample Models](https://www.live2d.com/en/learn/sample/) page. The app ships with the Hiyori free model.

## Step 2: Personality Prompt

The prompt file defines how your character speaks and behaves in AI chat conversations.

1. Create a new file, e.g. `prompts/my-char.md`
2. Set **Character Prompt Path** in Settings to `prompts/my-char.md`
3. Restart the app

Use `prompts/aniya.md` as a template. The prompt should include:

### Sections

**Role definition** — Who is the character? What's their relationship to the user?

```markdown
You are [Name], {{USER_NAME}}'s desktop companion. [Brief backstory and personality summary.]
```

`{{USER_NAME}}` is automatically replaced with the user's configured name.

**Personality** — Core traits, quirks, speech habits, catchphrases.

**Speaking style** — Language rules: first/third person, vocabulary level, verbal tics, formatting rules (e.g. no emoji, short sentences).

**Scene formats** — The app triggers different conversation types. Define the tone and length for each:

| Format | When | Guideline |
|--------|------|-----------|
| Morning Briefing | Start of day | 4-5 lines, set the day's vibe |
| Task Complete | User finishes a task | 1-2 sentences, specific comment |
| Evening Wrap | End of day | 1 sentence, closure |
| Nudge | Task untouched for a while | 1 sentence, direct but kind |

## Step 3: Character Profile

The character profile provides personality-specific text used by behavior chains and the soul engine. This is separate from the AI prompt — it drives the character's autonomous behaviors (secrets, idle thoughts, costume interactions).

1. Create `characters/my-char.js`
2. Set **Character ID** in Settings to `my-char`
3. Restart the app

The file must export an object with these fields:

```js
module.exports = {
  // Secret sharing pool (behavior-chain, unlocks at Affinity Lv.8)
  // Array of strings — the character whispers one randomly
  secrets: [
    "I have a secret... [your character's secret]",
    "Don't tell anyone, but... [another secret]",
  ],

  // Sleepy-drool behavior chain — what they mumble while dozing
  sleepyDroolBubble: '...cookies...so many cookies...zzz...',

  // Costume interaction text (shown when wearing costume)
  costumeWearingText: 'This outfit is so cozy~',

  // Button label to remove costume
  costumeRemoveButton: 'Take off costume',

  // Self-talk when craving something (soul-engine idle state)
  selfTalkCraving: 'I really want some cookies right now...',

  // Idle ambient bubble (scene-engine)
  idleCraving: 'Cookies sound so good right now...',
};
```

See `characters/anya.js` for a complete example.

> **How it loads:** The app reads `characters/{character.id}.js` at startup. If the file is not found, it falls back to `characters/anya.js`.

## Step 4: Voice

Your character can speak with either Fish Audio (custom AI voice) or the system TTS.

### Fish Audio (recommended for custom characters)

1. Go to [fish.audio](https://fish.audio) and find or create a voice
2. Copy the voice's **Model ID** from the URL (e.g. `abc123def456`)
3. Set **Fish Audio Voice ID** in Settings
4. Set your **Fish Audio API Key** in Settings

> **Finding a voice ID:** On fish.audio, navigate to a voice model page. The model ID is the last segment of the URL: `https://fish.audio/m/{model-id}/`

### System TTS (no API key needed)

On macOS, the app falls back to the `say` command with the system voice.

1. Set **System Voice Name** in Settings to any installed macOS voice (e.g. `Samantha`, `Tingting`)
2. Leave Fish Audio Voice ID empty

> **List available voices:** Run `say -v '?'` in Terminal to see all installed voices.

### Priority

If both are configured, Fish Audio is used when its API key is set. System TTS is the fallback.

## Step 5: Expression Mapping

The app automatically detects expressions from your model's `.model3.json` file. It reads the `Expressions` array and builds a name-to-index map for instant lookup.

### How it works

In your `.model3.json`, expressions are defined like:

```json
{
  "FileReferences": {
    "Expressions": [
      { "Name": "default", "File": "expressions/default.exp3.json" },
      { "Name": "grin",    "File": "expressions/grin.exp3.json" },
      { "Name": "angry",   "File": "expressions/angry.exp3.json" }
    ]
  }
}
```

The `Name` field is what the app uses. When the scene engine, mood system, or behavior chain wants to show an expression, it calls `setExpression('grin')` — and the app looks up the name in the map.

### Expression names the app uses

The app references these 16 expression names across its systems (scene transitions, mood reactions, behavior chains):

| Name | Used for |
|------|----------|
| `default` | Neutral/reset state |
| `grin` | Happy, amused, settled |
| `waku` | Excited, energetic ("waku waku!") |
| `gesture` | Gesturing, expressive talking |
| `smalleye` | Relaxed, content, half-closed eyes |
| `question` | Confused, curious |
| `surprise` | Startled, unexpected event |
| `star` | Starry-eyed, amazed |
| `shock` | Shocked, alarmed |
| `angry` | Annoyed, upset |
| `cry` | Sad, tearful |
| `bigcry` | Very sad, wailing |
| `peanut` | Special/food-related (character-specific) |
| `costume` | Wearing special outfit |
| `speechless` | Dumbfounded, blank stare |
| `sleep` | Sleeping, eyes closed |

### What if my model doesn't have all 16?

**That's fine.** Any expression name the app tries to use that doesn't exist in your model is silently ignored — the character simply stays in their current expression. You don't need all 16.

For a minimal setup, these 5 give the best coverage:
- `default` — neutral state
- `grin` — happy reactions
- `surprise` — startled reactions
- `angry` — annoyed reactions
- `sleep` — dozing behavior chain

### Creating expression files

Each `.exp3.json` file defines parameter overrides for that expression (e.g. eye openness, mouth shape, eyebrow position). These are standard Cubism 4 expression files — you can create them in the [Live2D Cubism Editor](https://www.live2d.com/en/cubism/download/editor/).

---

## Quick-Start Checklist

### Minimal Character (just these two)

- [ ] Live2D model folder in `assets/live2d/`
- [ ] `character.modelPath` set in Settings
- [ ] Personality prompt file created (e.g. `prompts/my-char.md`)
- [ ] `character.promptFile` set in Settings

Everything else is optional. The app uses sensible defaults — Anya's profile text and system TTS — until you customize further.

### Full Character

- [ ] Live2D model with expressions (Step 1)
- [ ] Personality prompt (Step 2)
- [ ] Character profile `characters/{id}.js` (Step 3)
- [ ] Voice configured — Fish Audio or system TTS (Step 4)
- [ ] Expression `.exp3.json` files named to match (Step 5)
- [ ] `character.id` set in Settings
- [ ] `character.name` set in Settings
- [ ] App restarted

### Settings Reference

All character settings are under the `character.*` group:

| Setting | Config Key | Default | Restart? |
|---------|-----------|---------|----------|
| Character ID | `character.id` | `anya` | Yes |
| Display Name | `character.name` | `Anya` | Yes |
| Model Path | `character.modelPath` | `assets/live2d/hiyori_free_t08.model3.json` | Yes |
| Prompt File | `character.promptFile` | `prompts/aniya.md` | Yes |
| Fish Audio Voice ID | `character.fishVoiceId` | (none) | No |
| System Voice Name | `character.systemVoice` | (none) | No |

Settings marked "Restart" require an app restart to take effect.
