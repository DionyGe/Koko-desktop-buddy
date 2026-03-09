// Claude Code work state monitor — receives HTTP hook events and derives Aniya behavior state
// States: idle, working, error, complete (transient), waiting (transient)

const { EventEmitter } = require('events');

class ClaudeMonitor extends EventEmitter {
  constructor() {
    super();
    this._status = 'idle';
    this._prevStatus = 'idle'; // for error revert
    this._debounceTimer = null;
    this._errorRevertTimer = null;
    this._completeTimer = null;
    this._idleTimer = null;
    this._lastEventTime = 0;

    this._DEBOUNCE_MS = 2000;
    this._ERROR_REVERT_MS = 30000;
    this._COMPLETE_TO_IDLE_MS = 15000;
    this._IDLE_TIMEOUT_MS = 300000; // 5 min

    this._sessionStartTime = 0; // when Claude started working (idle → active)
    this._lastContext = null; // latest work context extracted from tool_input
  }

  getStatus() {
    return this._status;
  }

  handleEvent(hookData) {
    const eventName = hookData.hook_event_name || hookData.event || '';
    const toolName = hookData.tool_name || '';

    const derived = this._deriveStatus(eventName, toolName);
    if (!derived) return; // unrecognized event, ignore

    this._lastEventTime = Date.now();
    this._resetIdleTimeout();

    // Extract work context from tool_input
    const context = this._extractContext(toolName, hookData.tool_input);
    if (context) this._lastContext = context;

    // Clear pending debounce — latest event wins
    clearTimeout(this._debounceTimer);

    if (derived === 'complete') {
      this._handleComplete();
      return;
    }

    if (derived === 'idle') {
      this._setStatus('idle');
      return;
    }

    if (derived === 'error') {
      this._handleError();
      return;
    }

    // Normal state change — debounce 2s
    this._debounceTimer = setTimeout(() => {
      this._clearErrorRevert();
      this._clearCompleteTimer();
      this._setStatus(derived);
    }, this._DEBOUNCE_MS);

    // If currently idle, switch immediately (no debounce for first event)
    if (this._status === 'idle' || this._status === 'complete') {
      clearTimeout(this._debounceTimer);
      this._clearErrorRevert();
      this._clearCompleteTimer();
      this._setStatus(derived);
    }
  }

  _deriveStatus(eventName, toolName) {
    // Immediate idle
    if (eventName === 'SessionEnd') return 'idle';

    // Session/prompt start → working
    if (eventName === 'SessionStart' || eventName === 'UserPromptSubmit') return 'working';

    // Stop → complete
    if (eventName === 'Stop') return 'complete';

    // Tool failure → error
    if (eventName === 'PostToolUseFailure') return 'error';

    // PreToolUse — all tools map to working
    if (eventName === 'PreToolUse' && toolName) {
      return 'working';
    }

    // PostToolUse — keep current state (tool completed, wait for next event)
    if (eventName === 'PostToolUse') return null;

    // Notification — ignore (informational)
    if (eventName === 'Notification') return null;

    return null;
  }

  _setStatus(newStatus) {
    if (newStatus === this._status) return;

    const old = this._status;
    if (old !== 'error') this._prevStatus = old;
    this._status = newStatus;

    // Track session start: idle → active
    if (old === 'idle' && newStatus !== 'idle') {
      this._sessionStartTime = Date.now();
    }

    const eventData = { status: newStatus, old, context: this._lastContext };

    // Include session duration on complete/waiting/error so consumers can gate notifications
    if ((newStatus === 'complete' || newStatus === 'waiting' || newStatus === 'error') && this._sessionStartTime > 0) {
      eventData.sessionDuration = Date.now() - this._sessionStartTime;
    }

    this.emit('claude-status-changed', eventData);

    // Reset session timer when returning to idle
    if (newStatus === 'idle') {
      this._sessionStartTime = 0;
    }
  }

  _extractContext(toolName, toolInput) {
    if (!toolInput || !toolName) return null;
    switch (toolName) {
      case 'Edit':
      case 'Write':
      case 'Read': {
        const fp = toolInput.file_path || '';
        if (!fp) return null;
        return { type: 'file', file: fp.split('/').pop() };
      }
      case 'Bash': {
        const cmd = (toolInput.command || '').trim();
        if (!cmd) return null;
        return { type: 'command', command: cmd.split('&&')[0].split('|')[0].trim().slice(0, 60) };
      }
      case 'Grep':
      case 'Glob': {
        const pat = toolInput.pattern || '';
        if (!pat) return null;
        return { type: 'search', pattern: pat.slice(0, 40) };
      }
      case 'Agent': {
        const desc = toolInput.description || '';
        if (!desc) return null;
        return { type: 'agent', description: desc.slice(0, 40) };
      }
      default:
        return null;
    }
  }

  _handleError() {
    this._clearErrorRevert();
    this._clearCompleteTimer();
    const oldBeforeError = this._status !== 'error' ? this._status : this._prevStatus;
    this._setStatus('error');

    // Revert to previous state after 30s
    this._errorRevertTimer = setTimeout(() => {
      if (this._status === 'error') {
        this._setStatus(oldBeforeError === 'error' ? 'idle' : oldBeforeError);
      }
    }, this._ERROR_REVERT_MS);
  }

  _handleComplete() {
    this._clearErrorRevert();
    this._clearCompleteTimer();

    // Long session (>=30s) → complete (real task finished)
    // Short session (<30s) → waiting (Claude stopped, needs user input)
    const duration = this._sessionStartTime > 0 ? Date.now() - this._sessionStartTime : 0;
    const status = duration >= 30000 ? 'complete' : 'waiting';
    this._setStatus(status);

    // Transition to idle after 15s
    this._completeTimer = setTimeout(() => {
      if (this._status === 'complete' || this._status === 'waiting') {
        this._setStatus('idle');
      }
    }, this._COMPLETE_TO_IDLE_MS);
  }

  _clearErrorRevert() {
    clearTimeout(this._errorRevertTimer);
    this._errorRevertTimer = null;
  }

  _clearCompleteTimer() {
    clearTimeout(this._completeTimer);
    this._completeTimer = null;
  }

  _resetIdleTimeout() {
    clearTimeout(this._idleTimer);
    this._idleTimer = setTimeout(() => {
      if (this._status !== 'idle') {
        console.log('[ClaudeMonitor] 5min timeout → idle');
        this._setStatus('idle');
      }
    }, this._IDLE_TIMEOUT_MS);
  }

  destroy() {
    clearTimeout(this._debounceTimer);
    clearTimeout(this._errorRevertTimer);
    clearTimeout(this._completeTimer);
    clearTimeout(this._idleTimer);
    this.removeAllListeners();
  }
}

module.exports = { ClaudeMonitor };
