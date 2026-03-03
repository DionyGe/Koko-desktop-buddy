// LLM Bridge — multi-provider LLM client (DeepSeek / Claude / Ollama)
// HTTP API direct calls, no CLI subprocess spawning, zero npm runtime deps
// Drop-in replacement for claude-bridge.js with identical public interface

const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const { config } = require('./config-manager');

const PROMPT_PATH = path.join(__dirname, 'prompts', 'aniya.md');

const MAX_CHAT_HISTORY = 20; // 10 user + 10 assistant turns

class LLMBridge {
  constructor() {
    this.characterPrompt = '';
    this._chatHistory = [];
    this._memoryTracker = null;
    this._chatLock = Promise.resolve(); // async mutex for chatStream
    try {
      this.characterPrompt = fs.readFileSync(PROMPT_PATH, 'utf-8');
    } catch (err) {
      console.error('[LLM] Failed to load character prompt:', err.message);
    }
  }

  // Inject MemoryTracker so chat context includes behavioral data
  setMemoryTracker(tracker) {
    this._memoryTracker = tracker;
  }

  // Resolve {{USER_NAME}} placeholder in prompt text
  _resolvePrompt(prompt) {
    const userName = config.get('user.name', '') || 'User';
    return prompt.replace(/\{\{USER_NAME\}\}/g, userName);
  }

  // ─── Public API (matches ClaudeBridge interface) ───

  // Non-streaming: returns full response string
  async ask(userPrompt, { timeout = 30000 } = {}) {
    const provider = this._getProvider();
    const model = this._getModel(provider);
    const apiKey = this._getApiKey(provider);
    console.log(`[LLM] provider=${provider} model=${model}`);

    const systemPrompt = this._resolvePrompt(this.characterPrompt);
    const messages = [
      { role: 'user', content: `${systemPrompt}\n\n---\n\n${userPrompt}` },
    ];

    try {
      switch (provider) {
        case 'claude':
          return await this._callAnthropic(systemPrompt, [{ role: 'user', content: userPrompt }], false, null, timeout, apiKey, model);
        case 'ollama':
          return await this._callOllama(messages, false, null, timeout, model);
        case 'deepseek':
        default:
          return await this._callDeepSeek(messages, false, null, timeout, apiKey, model);
      }
    } catch (err) {
      console.error(`[LLM] ${provider} call failed:`, err.message);
      return this.getFallback(userPrompt);
    }
  }

  // Streaming: calls onChunk(text) for each chunk, returns full response
  async askStream(userPrompt, onChunk, { timeout = 30000 } = {}) {
    const provider = this._getProvider();
    const model = this._getModel(provider);
    const apiKey = this._getApiKey(provider);
    console.log(`[LLM] stream provider=${provider} model=${model}`);

    const systemPrompt = this._resolvePrompt(this.characterPrompt);
    const messages = [
      { role: 'user', content: `${systemPrompt}\n\n---\n\n${userPrompt}` },
    ];

    try {
      switch (provider) {
        case 'claude':
          return await this._callAnthropic(systemPrompt, [{ role: 'user', content: userPrompt }], true, onChunk, timeout, apiKey, model);
        case 'ollama':
          return await this._callOllama(messages, true, onChunk, timeout, model);
        case 'deepseek':
        default:
          return await this._callDeepSeek(messages, true, onChunk, timeout, apiKey, model);
      }
    } catch (err) {
      console.error(`[LLM] ${provider} stream failed:`, err.message);
      return this.getFallback(userPrompt);
    }
  }

  // Streaming chat with conversation history (mutex-protected)
  async chatStream(userMessage, onChunk, { timeout = 30000 } = {}) {
    // Async mutex — serialize concurrent chatStream calls to protect _chatHistory
    let unlock;
    const prev = this._chatLock;
    this._chatLock = new Promise(resolve => { unlock = resolve; });
    await prev;

    try {
      return await this._chatStreamInner(userMessage, onChunk, timeout);
    } finally {
      unlock();
    }
  }

  async _chatStreamInner(userMessage, onChunk, timeout) {
    const provider = this._getProvider();
    const model = this._getModel(provider);
    const apiKey = this._getApiKey(provider);
    console.log(`[LLM] chat provider=${provider} model=${model} history=${this._chatHistory.length}`);

    // Append user message to history
    this._chatHistory.push({ role: 'user', content: userMessage });

    // Build system prompt enriched with behavioral data
    let systemPrompt = this._resolvePrompt(this.characterPrompt);
    if (this._memoryTracker) {
      const summary = this._memoryTracker.getWorkPatternSummary();
      if (summary && summary !== '暂无行为数据') {
        const userName = config.get('user.name', '') || 'User';
        systemPrompt += `\n\n---\n${userName} の行動パターン（参考にして）: ${summary}`;
      }
    }
    let fullReply = '';

    try {
      switch (provider) {
        case 'claude':
          fullReply = await this._callAnthropic(systemPrompt, [...this._chatHistory], true, onChunk, timeout, apiKey, model);
          break;
        case 'ollama':
          fullReply = await this._callOllama(
            [{ role: 'system', content: systemPrompt }, ...this._chatHistory],
            true, onChunk, timeout, model
          );
          break;
        case 'deepseek':
        default:
          fullReply = await this._callDeepSeek(
            [{ role: 'system', content: systemPrompt }, ...this._chatHistory],
            true, onChunk, timeout, apiKey, model
          );
          break;
      }

      // Append assistant reply to history
      this._chatHistory.push({ role: 'assistant', content: fullReply });

      // Trim history to MAX_CHAT_HISTORY — evict oldest user+assistant pair
      // to maintain the user-first alternation required by APIs
      while (this._chatHistory.length > MAX_CHAT_HISTORY) {
        this._chatHistory.splice(0, 2);
      }

      return fullReply;
    } catch (err) {
      console.error(`[LLM] chat ${provider} failed:`, err.message);
      // Remove the failed user message from history
      this._chatHistory.pop();
      return this.getFallback(userMessage);
    }
  }

  clearChatHistory() {
    this._chatHistory = [];
    console.log('[LLM] Chat history cleared');
  }

  // Generate morning briefing
  async morningBriefing(tasks) {
    const taskList = tasks.map((t, i) =>
      `${i + 1}. [${t.done ? 'x' : ' '}] ${t.name}`
    ).join('\n');

    return this.ask(
      `場景：早間簡報\n\n今天的任務：\n${taskList}\n\n請生成 Aniya 的早間簡報。`
    );
  }

  // Generate task completion reaction
  async taskComplete(task, progress) {
    const userName = config.get('user.name', '') || 'User';
    return this.ask(
      `場景：任務完成反應\n\n${userName} 剛完成了：${task.name}\n今日進度：${progress.done}/${progress.total}\n\n請生成 Aniya 的反應。`
    );
  }

  // Generate all tasks completed reaction
  async allComplete(tasks) {
    const taskNames = tasks.map(t => t.name).join('、');
    return this.ask(
      `場景：全部完成\n\n今天的任務全部完成了：${taskNames}\n\n請生成 Aniya 的反應。`
    );
  }

  // Generate evening wrap-up
  async eveningWrap(tasks) {
    const done = tasks.filter(t => t.done).map(t => t.name);
    const pending = tasks.filter(t => !t.done).map(t => t.name);

    return this.ask(
      `場景：晚間收尾\n\n今天完成了：${done.length > 0 ? done.join('、') : '無'}\n未完成：${pending.length > 0 ? pending.join('、') : '無'}\n\n請生成 Aniya 的晚間收尾，1句話。`
    );
  }

  // Generate nudge
  async nudge(pendingTasks) {
    const names = pendingTasks.map(t => t.name).join('、');
    return this.ask(
      `場景：推一把\n\n還沒動的任務：${names}\n\n請生成 Aniya 的提醒，1句話，直接指出該做什麼。`
    );
  }

  // Context-aware reaction — called by ContextBrain
  async contextReaction(reaction) {
    const userName = config.get('user.name', '') || 'User';
    const lines = [`${userName} の画面状況:`];
    if (reaction.context.app) lines.push(`- アプリ: ${reaction.context.app}`);
    if (reaction.context.title) lines.push(`- タイトル: ${reaction.context.title}`);
    if (reaction.context.musicTrack) {
      const t = reaction.context.musicTrack;
      lines.push(`- 再生中: ${typeof t === 'string' ? t : `${t.artist} - ${t.name}`}`);
    }

    const prompt = `${lines.join('\n')}\n\n${userName} のことを見て、1文で自然に反応して。短く、アーニャらしく。`;
    return this.ask(prompt, { timeout: 15000 });
  }

  // Fallback when all providers fail
  getFallback(prompt) {
    if (prompt.includes('早间简报') || prompt.includes('早間簡報') || prompt.includes('morning')) return '今日もがんばるます！';
    if (prompt.includes('任务完成') || prompt.includes('任務完成') || prompt.includes('complete')) return 'やったます！次もがんばるます！';
    if (prompt.includes('全部完成') || prompt.includes('all')) return '全部終わったます！すごいます！';
    if (prompt.includes('晚间') || prompt.includes('晚間') || prompt.includes('evening')) return '今日もお疲れ様ます。';
    if (prompt.includes('推一把') || prompt.includes('nudge')) return 'そろそろやるます？';
    if (prompt.includes('画面状況')) return 'ふーん...';
    return '...';
  }

  // ─── Internal: config readers ───

  _getProvider() {
    return config.get('llm.provider', 'deepseek');
  }

  _getApiKey(provider) {
    const configKey = config.get('llm.apiKey', '');
    if (configKey) return configKey;

    // Fallback to environment variables
    switch (provider) {
      case 'deepseek': return process.env.DEEPSEEK_API_KEY || '';
      case 'claude':   return process.env.ANTHROPIC_API_KEY || '';
      case 'ollama':   return ''; // no key needed
      default:         return '';
    }
  }

  _getModel(provider) {
    const override = config.get('llm.model', '');
    if (override) return override;

    switch (provider) {
      case 'deepseek': return 'deepseek-chat';
      case 'claude':   return 'claude-haiku-4-5-20251001';
      case 'ollama':   return 'llama3.2';
      default:         return 'deepseek-chat';
    }
  }

  // ─── Provider: DeepSeek (OpenAI-compatible) ───

  async _callDeepSeek(messages, stream, onChunk, timeout, apiKey, model) {
    const body = JSON.stringify({
      model,
      messages,
      stream,
    });

    const options = {
      hostname: 'api.deepseek.com',
      port: 443,
      path: '/chat/completions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        'Content-Length': Buffer.byteLength(body),
      },
    };

    if (stream) {
      return this._httpsStreamSSE(options, body, timeout, onChunk, 'deepseek');
    } else {
      const data = await this._httpsRequest(options, body, timeout);
      const json = JSON.parse(data);
      if (json.choices && json.choices[0] && json.choices[0].message) {
        return json.choices[0].message.content.trim();
      }
      throw new Error(`[DeepSeek] Unexpected response: ${data.substring(0, 200)}`);
    }
  }

  // ─── Provider: Anthropic Claude ───

  async _callAnthropic(systemPrompt, messages, stream, onChunk, timeout, apiKey, model) {
    const body = JSON.stringify({
      model,
      system: systemPrompt,
      messages,
      max_tokens: 1024,
      stream,
    });

    const options = {
      hostname: 'api.anthropic.com',
      port: 443,
      path: '/v1/messages',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Length': Buffer.byteLength(body),
      },
    };

    if (stream) {
      return this._httpsStreamSSE(options, body, timeout, onChunk, 'anthropic');
    } else {
      const data = await this._httpsRequest(options, body, timeout);
      const json = JSON.parse(data);
      if (json.content && json.content[0] && json.content[0].text) {
        return json.content[0].text.trim();
      }
      throw new Error(`[Anthropic] Unexpected response: ${data.substring(0, 200)}`);
    }
  }

  // ─── Provider: Ollama (local) ───

  async _callOllama(messages, stream, onChunk, timeout, model) {
    const body = JSON.stringify({
      model,
      messages,
      stream,
    });

    const options = {
      hostname: 'localhost',
      port: 11434,
      path: '/api/chat',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    };

    if (stream) {
      return this._httpStreamNDJSON(options, body, timeout, onChunk);
    } else {
      const data = await this._httpRequest(options, body, timeout);
      const json = JSON.parse(data);
      if (json.message && json.message.content) {
        return json.message.content.trim();
      }
      throw new Error(`[Ollama] Unexpected response: ${data.substring(0, 200)}`);
    }
  }

  // ─── HTTP helpers ───

  // HTTPS non-streaming request — returns response body as string
  _httpsRequest(options, body, timeout) {
    return new Promise((resolve, reject) => {
      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${data.substring(0, 300)}`));
          }
        });
      });

      req.on('error', reject);

      const timer = setTimeout(() => {
        req.destroy(new Error(`Request timed out after ${timeout}ms`));
      }, timeout);

      req.on('close', () => clearTimeout(timer));
      req.write(body);
      req.end();
    });
  }

  // HTTP (plain) non-streaming request — for Ollama
  _httpRequest(options, body, timeout) {
    return new Promise((resolve, reject) => {
      const req = http.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${data.substring(0, 300)}`));
          }
        });
      });

      req.on('error', reject);

      const timer = setTimeout(() => {
        req.destroy(new Error(`Request timed out after ${timeout}ms`));
      }, timeout);

      req.on('close', () => clearTimeout(timer));
      req.write(body);
      req.end();
    });
  }

  // HTTPS SSE streaming — handles both DeepSeek and Anthropic formats
  _httpsStreamSSE(options, body, timeout, onChunk, format) {
    return new Promise((resolve, reject) => {
      let fullText = '';
      let buffer = '';

      const req = https.request(options, (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          let errData = '';
          res.on('data', (chunk) => { errData += chunk; });
          res.on('end', () => reject(new Error(`HTTP ${res.statusCode}: ${errData.substring(0, 300)}`)));
          return;
        }

        res.setEncoding('utf-8');

        res.on('data', (chunk) => {
          buffer += chunk;

          // Process complete lines
          const lines = buffer.split('\n');
          // Keep the last potentially incomplete line in the buffer
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            if (format === 'deepseek') {
              // DeepSeek (OpenAI-compatible SSE): data: {...}
              if (trimmed === 'data: [DONE]') continue;
              if (trimmed.startsWith('data: ')) {
                try {
                  const json = JSON.parse(trimmed.slice(6));
                  const delta = json.choices && json.choices[0] && json.choices[0].delta;
                  if (delta && delta.content) {
                    fullText += delta.content;
                    if (onChunk) onChunk(delta.content);
                  }
                } catch (_) {
                  // skip malformed JSON lines
                }
              }
            } else if (format === 'anthropic') {
              // Anthropic SSE: event: ... \n data: {...}
              if (trimmed.startsWith('event:')) {
                // event line — check for message_stop
                if (trimmed.includes('message_stop')) continue;
                continue;
              }
              if (trimmed.startsWith('data: ')) {
                try {
                  const json = JSON.parse(trimmed.slice(6));
                  // content_block_delta event
                  if (json.delta && json.delta.text) {
                    fullText += json.delta.text;
                    if (onChunk) onChunk(json.delta.text);
                  }
                } catch (_) {
                  // skip malformed JSON lines
                }
              }
            }
          }
        });

        res.on('end', () => {
          // Process any remaining data in buffer
          if (buffer.trim()) {
            const trimmed = buffer.trim();
            if (format === 'deepseek' && trimmed.startsWith('data: ') && trimmed !== 'data: [DONE]') {
              try {
                const json = JSON.parse(trimmed.slice(6));
                const delta = json.choices && json.choices[0] && json.choices[0].delta;
                if (delta && delta.content) {
                  fullText += delta.content;
                  if (onChunk) onChunk(delta.content);
                }
              } catch (_) {}
            } else if (format === 'anthropic' && trimmed.startsWith('data: ')) {
              try {
                const json = JSON.parse(trimmed.slice(6));
                if (json.delta && json.delta.text) {
                  fullText += json.delta.text;
                  if (onChunk) onChunk(json.delta.text);
                }
              } catch (_) {}
            }
          }
          resolve(fullText.trim());
        });
      });

      req.on('error', reject);

      const timer = setTimeout(() => {
        req.destroy(new Error(`Stream timed out after ${timeout}ms`));
      }, timeout);

      req.on('close', () => clearTimeout(timer));
      req.write(body);
      req.end();
    });
  }

  // HTTP (plain) NDJSON streaming — for Ollama
  _httpStreamNDJSON(options, body, timeout, onChunk) {
    return new Promise((resolve, reject) => {
      let fullText = '';
      let buffer = '';

      const req = http.request(options, (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          let errData = '';
          res.on('data', (chunk) => { errData += chunk; });
          res.on('end', () => reject(new Error(`HTTP ${res.statusCode}: ${errData.substring(0, 300)}`)));
          return;
        }

        res.setEncoding('utf-8');

        res.on('data', (chunk) => {
          buffer += chunk;

          // Process complete lines (NDJSON = one JSON object per line)
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            try {
              const json = JSON.parse(trimmed);
              if (json.message && json.message.content) {
                fullText += json.message.content;
                if (onChunk) onChunk(json.message.content);
              }
              // Ollama signals completion with "done": true — we just continue
            } catch (_) {
              // skip malformed lines
            }
          }
        });

        res.on('end', () => {
          // Process any remaining data in buffer
          if (buffer.trim()) {
            try {
              const json = JSON.parse(buffer.trim());
              if (json.message && json.message.content) {
                fullText += json.message.content;
                if (onChunk) onChunk(json.message.content);
              }
            } catch (_) {}
          }
          resolve(fullText.trim());
        });
      });

      req.on('error', reject);

      const timer = setTimeout(() => {
        req.destroy(new Error(`Stream timed out after ${timeout}ms`));
      }, timeout);

      req.on('close', () => clearTimeout(timer));
      req.write(body);
      req.end();
    });
  }
}

module.exports = { LLMBridge };
