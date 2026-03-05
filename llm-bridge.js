// LLM Bridge — multi-provider LLM client (DeepSeek / Claude / Ollama)
// HTTP API direct calls, no CLI subprocess spawning, zero npm runtime deps
// Drop-in replacement for claude-bridge.js with identical public interface

const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const http = require('http');
const { config } = require('./config-manager');

function getPromptPath() {
  const promptFile = config.get('character.promptFile', 'prompts/aniya.md');
  return path.join(__dirname, promptFile);
}

const MAX_CHAT_HISTORY = 20; // 10 user + 10 assistant turns

class LLMBridge {
  constructor() {
    this.characterPrompt = '';
    this._chatHistory = [];
    this._historyFile = path.join(os.homedir(), '.aniya-chat-history.json');
    this._memoryTracker = null;
    this._episodicMemory = null;
    this._chatMessageCount = 0;
    this._chatLock = Promise.resolve(); // async mutex for chatStream
    this._currentReq = null;
    this._loadHistory();
    try {
      this.characterPrompt = fs.readFileSync(getPromptPath(), 'utf-8');
    } catch (err) {
      console.error('[LLM] Failed to load character prompt:', err.message);
    }
  }

  // Inject MemoryTracker so chat context includes behavioral data
  setMemoryTracker(tracker) {
    this._memoryTracker = tracker;
  }

  setEpisodicMemory(em) {
    this._episodicMemory = em;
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

    // Short-circuit: no API key (except ollama which is local) → use static fallback
    if (!apiKey && provider !== 'ollama') {
      return this.getFallback(userPrompt);
    }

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
    this._chatMessageCount++;

    // Build system prompt enriched with behavioral data
    let systemPrompt = this._resolvePrompt(this.characterPrompt);
    if (this._memoryTracker) {
      const summary = this._memoryTracker.getWorkPatternSummary();
      if (summary && summary !== '暂无行为数据') {
        const userName = config.get('user.name', '') || 'User';
        systemPrompt += `\n\n---\n${userName} 的行为模式（参考）：${summary}`;
      }
    }
    // Inject episodic memory context
    if (this._episodicMemory) {
      const recentEpisodes = this._episodicMemory.getRecent(5);
      if (recentEpisodes.length > 0) {
        const memoryContext = recentEpisodes.map(ep =>
          `[${this._formatRelativeTime(ep.timestamp)}] ${ep.summary}`
        ).join('\n');
        systemPrompt += `\n\n你和用户的近期记忆:\n${memoryContext}\n可以自然地引用这些记忆。`;
      }
    }
    let fullReply = '';

    try {
      // API key check — ollama doesn't need one
      if (!apiKey && provider !== 'ollama') {
        throw new Error('NO_API_KEY: LLM API key not configured');
      }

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
      this._saveHistory();
      // Record chat topic for substantial conversations
      if (this._episodicMemory && this._chatMessageCount >= 10 && this._chatMessageCount % 10 === 0) {
        this._recordChatTopic();
      }

      return fullReply;
    } catch (err) {
      console.error(`[LLM] chat ${provider} failed:`, err.message);
      // Remove the failed user message from history
      this._chatHistory.pop();
      // Propagate API errors to UI — only fallback for non-API edge cases
      if (err.message.includes('NO_API_KEY') || /^HTTP [45]\d\d/.test(err.message)) {
        throw err;
      }
      return this.getFallback(userMessage);
    }
  }

  cancelStream() {
    if (this._currentReq) {
      this._currentReq.destroy(new Error('User cancelled'));
      this._currentReq = null;
    }
  }

  getChatHistory() {
    return this._chatHistory;
  }

  clearChatHistory() {
    // Extract topic if enough messages were exchanged
    if (this._episodicMemory && this._chatMessageCount >= 5) {
      this._recordChatTopic();
    }
    this._chatMessageCount = 0;
    this._chatHistory = [];
    this._saveHistory();
    console.log('[LLM] Chat history cleared');
  }

  _recordChatTopic() {
    try {
      // Simple heuristic: take last few user messages to form a topic summary
      const userMessages = this._chatHistory
        .filter(m => m.role === 'user')
        .slice(-3)
        .map(m => m.content);

      if (userMessages.length === 0) return;

      // Simple topic extraction: take first 20 chars of the most recent user message
      const lastMsg = userMessages[userMessages.length - 1];
      const topic = lastMsg.length > 20 ? lastMsg.slice(0, 20) + '...' : lastMsg;

      this._episodicMemory.record('chat_topic',
        `和主人聊了「${topic}」`,
        { topic, messageCount: this._chatMessageCount },
        2, ['chat']);
    } catch (err) {
      console.error('[LLM] Failed to record chat topic:', err.message);
    }
  }

  _saveHistory() {
    const tmpFile = this._historyFile + '.tmp';
    try {
      fs.writeFileSync(tmpFile, JSON.stringify(this._chatHistory, null, 2));
      fs.renameSync(tmpFile, this._historyFile);
    } catch (err) {
      console.error('[LLM] Failed to save chat history:', err.message);
      try { fs.unlinkSync(tmpFile); } catch (_) {}
    }
  }

  _loadHistory() {
    try {
      const raw = fs.readFileSync(this._historyFile, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this._chatHistory = parsed.slice(-MAX_CHAT_HISTORY);
        console.log(`[LLM] Loaded ${this._chatHistory.length} chat history messages`);
      }
    } catch (_) {
      // File doesn't exist or is invalid — keep empty array
    }
  }

  // Context-aware reaction — called by ContextBrain
  async contextReaction(reaction) {
    const userName = config.get('user.name', '') || 'User';
    const lines = [`${userName} 的屏幕状况：`];
    if (reaction.context.app) lines.push(`- 应用：${reaction.context.app}`);
    if (reaction.context.title) lines.push(`- 标题：${reaction.context.title}`);
    if (reaction.context.musicTrack) {
      const t = reaction.context.musicTrack;
      lines.push(`- 正在播放：${typeof t === 'string' ? t : `${t.artist} - ${t.name}`}`);
    }

    const charName = config.get('character.name', '阿尼亚');
    const prompt = `${lines.join('\n')}\n\n看到 ${userName} 的画面，用1句话自然地反应。短一点，${charName}的语气。`;
    return this.ask(prompt, { timeout: 15000 });
  }

  // Fallback when all providers fail
  getFallback(prompt) {
    if (prompt.includes('早间简报') || prompt.includes('早間簡報') || prompt.includes('morning')) return '今天也加油呀！';
    if (prompt.includes('任务完成') || prompt.includes('任務完成') || prompt.includes('complete')) return '完成啦！继续加油！';
    if (prompt.includes('全部完成') || prompt.includes('all')) return '全部搞定！好厉害嘛！';
    if (prompt.includes('晚间') || prompt.includes('晚間') || prompt.includes('evening')) return '今天辛苦啦。';
    if (prompt.includes('推一把') || prompt.includes('nudge')) return '差不多该动了吧？';
    if (prompt.includes('屏幕状况')) return '嗯哼...';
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
      const data = await this._request(options, body, timeout);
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
      const data = await this._request(options, body, timeout);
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
      const data = await this._request(options, body, timeout, 'http');
      const json = JSON.parse(data);
      if (json.message && json.message.content) {
        return json.message.content.trim();
      }
      throw new Error(`[Ollama] Unexpected response: ${data.substring(0, 200)}`);
    }
  }

  // ─── HTTP helpers ───

  // Non-streaming request — returns response body as string
  _request(options, body, timeout, protocol = 'https') {
    const mod = protocol === 'https' ? https : http;
    return new Promise((resolve, reject) => {
      const req = mod.request(options, (res) => {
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

      this._currentReq = req;
      req.on('error', reject);

      const timer = setTimeout(() => {
        req.destroy(new Error(`Stream timed out after ${timeout}ms`));
      }, timeout);

      req.on('close', () => {
        clearTimeout(timer);
        if (this._currentReq === req) this._currentReq = null;
      });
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

      this._currentReq = req;
      req.on('error', reject);

      const timer = setTimeout(() => {
        req.destroy(new Error(`Stream timed out after ${timeout}ms`));
      }, timeout);

      req.on('close', () => {
        clearTimeout(timer);
        if (this._currentReq === req) this._currentReq = null;
      });
      req.write(body);
      req.end();
    });
  }
  _formatRelativeTime(timestamp) {
    const diffMs = Date.now() - timestamp;
    const diffHours = diffMs / 3600000;
    const diffDays = diffMs / (24 * 3600000);

    if (diffHours < 1) return '刚才';
    if (diffHours < 24) return '今天';
    if (diffDays < 2) return '昨天';
    if (diffDays < 7) return `${Math.floor(diffDays)}天前`;
    if (diffDays < 14) return '上周';
    if (diffDays < 30) return `${Math.floor(diffDays / 7)}周前`;
    if (diffDays < 60) return '上个月';
    return `${Math.floor(diffDays / 30)}个月前`;
  }
}

module.exports = { LLMBridge };
