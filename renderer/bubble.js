// eslint-disable-next-line no-unused-vars -- used as global from app.js
class Bubble {
  constructor(containerElement) {
    this.container = containerElement;
    this.el = null;
    this.hideTimer = null;
    this.animTimer = null;
    this._hasAction = false;
    this._queue = [];
  }

  // style: null | 'rare' | 'context' | 'anniversary'
  show(text, duration = 4000, subtitle = null, style = null) {
    // Replace character name placeholder with configured name
    const defaultName = i18n.t('bubble.defaultName');
    const charName = window._characterName || defaultName;
    if (charName !== defaultName) {
      text = text.replace(new RegExp(defaultName, 'g'), charName);
    }

    // If a bubble is currently visible, queue instead of replacing
    if (this.el) {
      this._queue.push({ text, duration, subtitle, style });
      if (this._queue.length > 5) this._queue.shift();
      return;
    }

    this.el = document.createElement('div');
    this.el.className = 'bubble';
    if (style) {
      this.el.classList.add(`bubble-${style}`);
      // Add source label for styled bubbles (e.g. "💭 Memory", "👀 Screen")
      const labelKey = `bubble.label.${style}`;
      const labelText = typeof i18n !== 'undefined' ? i18n.t(labelKey) : null;
      if (labelText && labelText !== labelKey) {
        const labelEl = document.createElement('div');
        labelEl.className = 'bubble-label';
        labelEl.textContent = labelText;
        this.el.appendChild(labelEl);
      }
    }
    const textNode = document.createTextNode(text.length > 120 ? text.slice(0, 117) + '...' : text);
    this.el.appendChild(textNode);

    // Add subtitle if provided
    if (subtitle) {
      const subtitleEl = document.createElement('div');
      subtitleEl.className = 'bubble-subtitle';
      subtitleEl.textContent = subtitle;
      this.el.appendChild(subtitleEl);
    }

    // Click to dismiss (plain bubbles only, not action bubbles)
    this.el.addEventListener('click', () => {
      if (!this._hasAction) {
        clearTimeout(this.hideTimer);
        this.hideTimer = null;
        this._fadeOut();
      }
    });

    this.container.appendChild(this.el);

    // Force reflow then trigger show animation
    void this.el.offsetWidth;
    this.el.classList.add('show');

    if (duration > 0) {
      this.hideTimer = setTimeout(() => this._fadeOut(), duration);
    }
  }

  // Show bubble with a clickable action button
  showWithAction(text, actionLabel, onAction, duration = 6000) {
    // Replace character name placeholder with configured name
    const defaultName = i18n.t('bubble.defaultName');
    const charName = window._characterName || defaultName;
    if (charName !== defaultName) {
      text = text.replace(new RegExp(defaultName, 'g'), charName);
    }
    // Action bubbles take priority — hide current bubble immediately
    this.hide();

    this.el = document.createElement('div');
    this.el.className = 'bubble';

    const textEl = document.createElement('span');
    textEl.textContent = text;
    this.el.appendChild(textEl);

    const btn = document.createElement('button');
    btn.className = 'bubble-action';
    btn.textContent = actionLabel;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hide();
      onAction();
    });
    this.el.appendChild(btn);

    this._hasAction = true;
    // Disable mouse passthrough so the button is clickable
    if (window.aniya && window.aniya.setMousePassthrough) {
      window.aniya.setMousePassthrough(false);
    }
    this.container.appendChild(this.el);

    void this.el.offsetWidth;
    this.el.classList.add('show');

    if (duration > 0) {
      this.hideTimer = setTimeout(() => this._fadeOut(), duration);
    }
  }

  get hasAction() {
    return this._hasAction;
  }

  hide() {
    clearTimeout(this.hideTimer);
    clearTimeout(this.animTimer);
    this.hideTimer = null;
    this.animTimer = null;
    const hadAction = this._hasAction;
    this._hasAction = false;

    if (this.el) {
      this.el.remove();
      this.el = null;
    }

    // Restore mouse passthrough if an action bubble was dismissed
    if (hadAction && window.aniya && window.aniya.setMousePassthrough) {
      window.aniya.setMousePassthrough(true);
    }
  }

  _fadeOut() {
    if (!this.el) return;
    this.el.classList.remove('show');
    this.el.classList.add('hide');
    const hadAction = this._hasAction;
    this._hasAction = false;

    this.animTimer = setTimeout(() => {
      if (this.el) {
        this.el.remove();
        this.el = null;
      }
      // Restore mouse passthrough if an action bubble faded out
      if (hadAction && window.aniya && window.aniya.setMousePassthrough) {
        window.aniya.setMousePassthrough(true);
      }
      // Process next queued message
      if (this._queue.length > 0) {
        const next = this._queue.shift();
        this.show(next.text, next.duration, next.subtitle, next.style);
      }
    }, 300);
  }
}
