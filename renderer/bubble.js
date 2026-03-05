class Bubble {
  constructor(containerElement) {
    this.container = containerElement;
    this.el = null;
    this.hideTimer = null;
    this.animTimer = null;
    this._hasAction = false;
    this._queue = [];
  }

  show(text, duration = 4000, subtitle = null) {
    // Replace character name placeholder with configured name
    const charName = window._characterName || '阿尼亚';
    if (charName !== '阿尼亚' && charName !== '阿尼娅') {
      text = text.replace(/阿尼亚|阿尼娅/g, charName);
    }

    // If a bubble is currently visible, queue instead of replacing
    if (this.el) {
      this._queue.push({ text, duration, subtitle });
      if (this._queue.length > 5) this._queue.shift();
      return;
    }

    this.el = document.createElement('div');
    this.el.className = 'bubble';
    const textNode = document.createTextNode(text.length > 120 ? text.slice(0, 117) + '...' : text);
    this.el.appendChild(textNode);

    // Add subtitle if provided (hint system uses this for operation tips)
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
    const charName = window._characterName || '阿尼亚';
    if (charName !== '阿尼亚' && charName !== '阿尼娅') {
      text = text.replace(/阿尼亚|阿尼娅/g, charName);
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
    this._hasAction = false;

    if (this.el) {
      this.el.remove();
      this.el = null;
    }
  }

  _fadeOut() {
    if (!this.el) return;
    this.el.classList.remove('show');
    this.el.classList.add('hide');
    this._hasAction = false;

    this.animTimer = setTimeout(() => {
      if (this.el) {
        this.el.remove();
        this.el = null;
      }
      // Process next queued message
      if (this._queue.length > 0) {
        const next = this._queue.shift();
        this.show(next.text, next.duration, next.subtitle);
      }
    }, 300);
  }
}
