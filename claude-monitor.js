// Claude Code work state monitor — receives HTTP hook events and derives Aniya behavior state
// States: idle, thinking, coding, running, error, complete (transient)

const { EventEmitter } = require('events');

// Map hook_event_name + tool_name → state
const TOOL_STATE_MAP = {
  // Thinking tools
  Grep: 'thinking',
  Glob: 'thinking',
  WebSearch: 'thinking',
  WebFetch: 'thinking',
  Agent: 'thinking',
  // Coding tools
  Edit: 'coding',
  Write: 'coding',
  Read: 'coding',
  NotebookEdit: 'coding',
  // Running tools
  Bash: 'running',
};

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

    // Session/prompt start → thinking
    if (eventName === 'SessionStart' || eventName === 'UserPromptSubmit') return 'thinking';

    // Stop → complete
    if (eventName === 'Stop') return 'complete';

    // Tool failure → error
    if (eventName === 'PostToolUseFailure') return 'error';

    // PreToolUse — derive from tool name
    if (eventName === 'PreToolUse' && toolName) {
      return TOOL_STATE_MAP[toolName] || 'thinking';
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

    this.emit('claude-status-changed', { status: newStatus, old });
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
    this._setStatus('complete');

    // Transition to idle after 15s
    this._completeTimer = setTimeout(() => {
      if (this._status === 'complete') {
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
