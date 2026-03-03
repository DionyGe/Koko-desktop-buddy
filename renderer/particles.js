// Particle effects system — lightweight PixiJS-based particles
// Layers on top of Live2D model for visual state feedback

// Graphics object pool — avoids repeated GPU alloc/dealloc
const _gfxPool = [];
function _getGraphics() {
  if (_gfxPool.length > 0) {
    const g = _gfxPool.pop();
    g.clear();
    g.alpha = 1;
    g.scale.set(1);
    g.rotation = 0;
    g.visible = true;
    return g;
  }
  return new PIXI.Graphics();
}
function _recycleObj(obj) {
  if (obj instanceof PIXI.Graphics) {
    obj.clear();
    _gfxPool.push(obj);
  } else {
    obj.destroy({ children: true, texture: true, baseTexture: true });
  }
}

class ParticleSystem {
  constructor() {
    this.container = null;
    this.particles = [];
    this.ambientTimers = {};
    this._w = 300;
    this._h = 350;
  }

  init(pixiApp) {
    this.container = new PIXI.Container();
    pixiApp.stage.addChild(this.container);
    this._w = pixiApp.screen.width;
    this._h = pixiApp.screen.height;
    pixiApp.ticker.add(this._update, this);
  }

  // One-shot burst effect
  emit(type) {
    const factory = EFFECT_DEFS[type];
    if (!factory) return;
    const specs = factory(this._w, this._h);
    for (const spec of specs) {
      spec._life = 0;
      this.container.addChild(spec.obj);
      this.particles.push(spec);
    }
  }

  // Repeating ambient effect
  startAmbient(type, intervalMs = 2000) {
    this.stopAmbient(type);
    this.emit(type);
    this.ambientTimers[type] = setInterval(() => this.emit(type), intervalMs);
  }

  stopAmbient(type) {
    if (this.ambientTimers[type]) {
      clearInterval(this.ambientTimers[type]);
      delete this.ambientTimers[type];
    }
    // Remove existing particles of this type
    for (let i = this.particles.length - 1; i >= 0; i--) {
      if (this.particles[i].type === type) {
        this.container.removeChild(this.particles[i].obj);
        _recycleObj(this.particles[i].obj);
        this.particles.splice(i, 1);
      }
    }
  }

  clearAll() {
    Object.keys(this.ambientTimers).forEach(t => this.stopAmbient(t));
    for (const p of this.particles) {
      this.container.removeChild(p.obj);
      _recycleObj(p.obj);
    }
    this.particles = [];
  }

  _update(delta) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p._life += delta;

      if (p._life >= p.maxLife) {
        this.container.removeChild(p.obj);
        _recycleObj(p.obj);
        this.particles.splice(i, 1);
        continue;
      }

      // Physics
      p.vy += (p.gravity || 0) * delta;
      p.obj.x += p.vx * delta;
      p.obj.y += p.vy * delta;

      // Sway
      if (p.swayAmp) {
        p.obj.x += Math.sin(p._life * 0.05 * (p.swayFreq || 1)) * p.swayAmp * delta;
      }

      // Rotation
      if (p.rotSpeed) {
        p.obj.rotation += p.rotSpeed * delta;
      }

      // Scale pulse
      if (p.pulse) {
        const s = 1 + Math.sin(p._life * 0.1) * 0.2;
        p.obj.scale.set(s);
      }

      // Fade out
      const ratio = p._life / p.maxLife;
      const fadeAt = p.fadeAt || 0.6;
      if (ratio > fadeAt) {
        p.obj.alpha = 1 - (ratio - fadeAt) / (1 - fadeAt);
      }
    }
  }
}

// ═══════════════════════════════════════════
// Effect definitions
// ═══════════════════════════════════════════

const EFFECT_DEFS = {
  // Gold sparkle stars — celebrations (star/waku/complete)
  stars(w, h) {
    const cx = w / 2, cy = h * 0.4;
    return Array.from({ length: 8 }, () => {
      const g = _getGraphics();
      const size = 3 + Math.random() * 4;
      const color = Math.random() > 0.4 ? 0xFFD700 : 0xFFF8DC;
      _drawStar(g, size, color);
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.5 + Math.random() * 1.5;
      g.x = cx + (Math.random() - 0.5) * 40;
      g.y = cy + (Math.random() - 0.5) * 30;
      return {
        type: 'stars', obj: g,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 0.5,
        maxLife: 45 + Math.random() * 25, rotSpeed: 0.02 + Math.random() * 0.03,
        pulse: true, fadeAt: 0.5,
      };
    });
  },

  // Pink hearts — double-click / affection
  hearts(w, h) {
    const cx = w / 2, cy = h * 0.35;
    return Array.from({ length: 5 }, () => {
      const g = _getGraphics();
      const size = 4 + Math.random() * 4;
      const color = [0xFF69B4, 0xFF1493, 0xFFB6C1][Math.floor(Math.random() * 3)];
      _drawHeart(g, size, color);
      g.x = cx + (Math.random() - 0.5) * 50;
      g.y = cy;
      return {
        type: 'hearts', obj: g,
        vx: (Math.random() - 0.5) * 0.3, vy: -0.7 - Math.random() * 0.5,
        maxLife: 60 + Math.random() * 30, swayAmp: 0.3, swayFreq: 2,
        fadeAt: 0.6,
      };
    });
  },

  // Zzz — sleep state (ambient)
  zzz(w, h) {
    const x = w * 0.62, y = h * 0.2;
    return Array.from({ length: 3 }, (_, i) => {
      const t = new PIXI.Text('Z', {
        fontSize: 10 + i * 4,
        fontFamily: 'serif',
        fill: 0x87CEEB,
        fontWeight: 'bold',
      });
      t.x = x + i * 8;
      t.y = y + (Math.random() - 0.5) * 10;
      t.alpha = 0.8;
      return {
        type: 'zzz', obj: t,
        vx: 0.12 + i * 0.04, vy: -0.25 - i * 0.08,
        maxLife: 100 + i * 20, fadeAt: 0.4,
      };
    });
  },

  // Musical notes — music scene (ambient)
  notes(w, h) {
    const symbols = ['♪', '♫', '♩'];
    return Array.from({ length: 2 }, () => {
      const sym = symbols[Math.floor(Math.random() * symbols.length)];
      const t = new PIXI.Text(sym, {
        fontSize: 12 + Math.random() * 6,
        fill: [0xFFFFFF, 0xFFD700, 0xFF69B4][Math.floor(Math.random() * 3)],
      });
      t.x = w * (0.2 + Math.random() * 0.6);
      t.y = h * 0.5;
      return {
        type: 'notes', obj: t,
        vx: (Math.random() - 0.5) * 0.3, vy: -0.5 - Math.random() * 0.3,
        maxLife: 80 + Math.random() * 30, swayAmp: 0.4, swayFreq: 1.5,
        fadeAt: 0.5,
      };
    });
  },

  // Confetti — all_complete celebration
  confetti(w, h) {
    const colors = [0xFF6B6B, 0xFFD93D, 0x6BCB77, 0x4D96FF, 0xFF69B4, 0xC084FC];
    return Array.from({ length: 25 }, () => {
      const g = _getGraphics();
      const color = colors[Math.floor(Math.random() * colors.length)];
      g.beginFill(color);
      g.drawRect(-2, -3, 4, 6);
      g.endFill();
      g.x = Math.random() * w;
      g.y = -5 - Math.random() * 20;
      return {
        type: 'confetti', obj: g,
        vx: (Math.random() - 0.5) * 2, vy: 0.3 + Math.random() * 0.8,
        gravity: 0.02, maxLife: 90 + Math.random() * 40,
        rotSpeed: 0.05 + Math.random() * 0.1, swayAmp: 0.25, swayFreq: 2,
        fadeAt: 0.7,
      };
    });
  },

  // Anger marks — error/warning
  angry(w, h) {
    const cx = w / 2, cy = h * 0.22;
    return Array.from({ length: 3 }, () => {
      const g = _getGraphics();
      _drawAngerMark(g, 4 + Math.random() * 3, 0xFF4444);
      const angle = Math.random() * Math.PI * 2;
      const dist = 15 + Math.random() * 20;
      g.x = cx + Math.cos(angle) * dist;
      g.y = cy + Math.sin(angle) * dist * 0.6;
      return {
        type: 'angry', obj: g,
        vx: Math.cos(angle) * 0.2, vy: Math.sin(angle) * 0.2,
        maxLife: 35 + Math.random() * 15, fadeAt: 0.4,
      };
    });
  },

  // Teardrops — failure/cry
  tears(w, h) {
    const cx = w / 2, cy = h * 0.32;
    return Array.from({ length: 5 }, () => {
      const g = _getGraphics();
      _drawTeardrop(g, 2 + Math.random() * 1.5, 0x6EB5FF);
      g.x = cx + (Math.random() - 0.5) * 35;
      g.y = cy + Math.random() * 10;
      return {
        type: 'tears', obj: g,
        vx: (Math.random() - 0.5) * 0.2, vy: 0.4 + Math.random() * 0.6,
        gravity: 0.015, maxLife: 55 + Math.random() * 20, fadeAt: 0.6,
      };
    });
  },

  // Tiny thought dots — working/focus state (ambient)
  focus(w, h) {
    const symbols = ['·', '··', '···'];
    const sym = symbols[Math.floor(Math.random() * symbols.length)];
    const t = new PIXI.Text(sym, {
      fontSize: 10,
      fill: 0xAAAAAA,
      fontFamily: 'monospace',
    });
    t.x = w * 0.6 + (Math.random() - 0.5) * 20;
    t.y = h * 0.18;
    t.alpha = 0.5;
    return [{
      type: 'focus', obj: t,
      vx: 0, vy: -0.15,
      maxLife: 80 + Math.random() * 40, fadeAt: 0.3,
    }];
  },
};

// ═══════════════════════════════════════════
// Shape drawing helpers
// ═══════════════════════════════════════════

function _drawStar(g, size, color) {
  g.beginFill(color);
  const pts = 4;
  for (let i = 0; i < pts * 2; i++) {
    const r = i % 2 === 0 ? size : size * 0.4;
    const angle = (i * Math.PI) / pts - Math.PI / 2;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
  g.endFill();
}

function _drawHeart(g, s, color) {
  g.beginFill(color);
  // Two circles for bumps + triangle for bottom
  g.drawCircle(-s * 0.25, -s * 0.05, s * 0.32);
  g.drawCircle(s * 0.25, -s * 0.05, s * 0.32);
  g.moveTo(-s * 0.52, s * 0.05);
  g.lineTo(0, s * 0.6);
  g.lineTo(s * 0.52, s * 0.05);
  g.closePath();
  g.endFill();
}

function _drawAngerMark(g, size, color) {
  // Cross-shaped anger mark (╬ style)
  const t = size * 0.2;
  g.beginFill(color);
  g.drawRect(-size, -t, size * 2, t * 2);
  g.drawRect(-t, -size, t * 2, size * 2);
  g.endFill();
}

function _drawTeardrop(g, size, color) {
  g.beginFill(color, 0.8);
  g.drawCircle(0, size * 0.5, size);
  // Point at top
  g.moveTo(-size * 0.6, size * 0.2);
  g.lineTo(0, -size * 1.2);
  g.lineTo(size * 0.6, size * 0.2);
  g.closePath();
  g.endFill();
}
