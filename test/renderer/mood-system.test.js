import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { setupRendererGlobals, loadRendererScript, cleanupRendererGlobals } from '../helpers/renderer-env.js';

// Load MoodSystem once (it defines a global class — can't re-declare)
beforeAll(() => {
  vi.useFakeTimers();
  setupRendererGlobals();
  loadRendererScript('mood-system.js');
});

afterAll(() => {
  cleanupRendererGlobals();
  vi.useRealTimers();
});

describe('MoodSystem', () => {
  let mood;

  beforeEach(() => {
    // Ensure fake timers are active for each test
    vi.useFakeTimers();
    mood = new MoodSystem();
  });

  afterEach(() => {
    mood.destroy();
  });

  it('starts at mood 0', () => {
    expect(mood.value).toBe(0);
  });

  describe('adjust()', () => {
    it('increases mood', () => {
      mood.adjust(1.5);
      expect(mood.value).toBe(1.5);
    });

    it('decreases mood', () => {
      mood.adjust(-2);
      expect(mood.value).toBe(-2);
    });

    it('clamps to [-3, 3]', () => {
      mood.adjust(10);
      expect(mood.value).toBe(3);

      mood.adjust(-20);
      expect(mood.value).toBe(-3);
    });
  });

  describe('tier', () => {
    it('returns neutral at mood 0 during daytime', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
      expect(mood.tier).toBe('neutral');
    });

    it('returns happy when mood >= 2', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
      mood.adjust(2);
      expect(mood.tier).toBe('happy');
    });

    it('returns grumpy when mood <= -1', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
      mood.adjust(-1);
      expect(mood.tier).toBe('grumpy');
    });

    it('returns sleepy during late night regardless of mood', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 2, 0, 0)); // 2 AM
      mood.adjust(3);
      expect(mood.tier).toBe('sleepy');
    });

    it('returns sleepy at 23:00', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 23, 0, 0));
      expect(mood.tier).toBe('sleepy');
    });
  });

  describe('onTierChanged callback', () => {
    it('fires when tier changes via adjust', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
      const callback = vi.fn();
      mood.onTierChanged = callback;

      mood.adjust(2); // neutral -> happy

      expect(callback).toHaveBeenCalledWith('neutral', 'happy');
    });

    it('fires when tier changes via decay', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
      mood.adjust(2); // mood = 2, tier = happy

      const callback = vi.fn();
      mood.onTierChanged = callback;

      vi.advanceTimersByTime(60000); // -0.5 -> 1.5, tier drops to neutral

      expect(callback).toHaveBeenCalledWith('happy', 'neutral');
    });

    it('does not fire when tier stays the same', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
      const callback = vi.fn();
      mood.onTierChanged = callback;

      mood.adjust(0.5); // neutral stays neutral

      expect(callback).not.toHaveBeenCalled();
    });
  });

  describe('decay', () => {
    it('decays positive mood toward 0 every 60s', () => {
      mood.adjust(2);

      vi.advanceTimersByTime(60000);
      expect(mood.value).toBe(1.5);

      vi.advanceTimersByTime(60000);
      expect(mood.value).toBe(1);
    });

    it('decays negative mood toward 0 every 60s', () => {
      mood.adjust(-2);

      vi.advanceTimersByTime(60000);
      expect(mood.value).toBe(-1.5);

      vi.advanceTimersByTime(60000);
      expect(mood.value).toBe(-1);
    });

    it('snaps to 0 when close enough', () => {
      mood.adjust(0.3);

      vi.advanceTimersByTime(60000); // 0.3 - 0.5 = -0.2, abs < 0.5 -> snap to 0
      expect(mood.value).toBe(0);
    });
  });

  describe('serialize/restore', () => {
    it('serializes current state', () => {
      mood.adjust(2);
      const data = mood.serialize();

      expect(data.value).toBe(2);
      expect(data.timestamp).toBeGreaterThan(0);
    });

    it('restores with 50% decay', () => {
      mood.restore({ value: 2, timestamp: Date.now() });
      expect(mood.value).toBe(1); // 2 * 0.5
    });

    it('clamps restored value within bounds', () => {
      mood.restore({ value: 100, timestamp: Date.now() });
      expect(mood.value).toBe(3);
    });
  });

  describe('pickFromPool()', () => {
    it('picks from weighted pool', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 14, 0, 0)); // afternoon
      const result = mood.pickFromPool({ grin: 100, cry: 0 });
      expect(result).toBe('grin');
    });

    it('returns grin fallback when all weights are zero', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 14, 0, 0));
      const result = mood.pickFromPool({ a: 0, b: 0 });
      expect(result).toBe('grin');
    });

    it('applies mood modifiers to selection weights', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 14, 0, 0));
      mood.adjust(3); // max happy -> waku+2, star+1, grin+1

      const counts = {};
      for (let i = 0; i < 1000; i++) {
        const pick = mood.pickFromPool({ default: 1, waku: 1, star: 1, grin: 1 });
        counts[pick] = (counts[pick] || 0) + 1;
      }

      // waku should be picked more often (3 weight vs 1 base for default)
      expect(counts.waku).toBeGreaterThan(counts.default);
    });
  });

  describe('getReturnDelay()', () => {
    it('returns fast delay for negative expressions', () => {
      expect(mood.getReturnDelay('angry')).toBe(2500);
      expect(mood.getReturnDelay('cry')).toBe(2500);
    });

    it('returns slow delay for positive expressions', () => {
      expect(mood.getReturnDelay('star')).toBe(6000);
      expect(mood.getReturnDelay('waku')).toBe(6000);
    });

    it('returns medium delay for neutral expressions', () => {
      expect(mood.getReturnDelay('default')).toBe(4500);
    });
  });

  describe('claude status overlay', () => {
    it('applies working weights to expression pool', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 14, 0, 0));
      mood.setClaudeStatus('working');

      const counts = {};
      for (let i = 0; i < 1000; i++) {
        const pick = mood.pickFromPool({ surprise: 1, default: 1 });
        counts[pick] = (counts[pick] || 0) + 1;
      }

      // surprise gets +2 from working overlay
      expect(counts.surprise).toBeGreaterThan(counts.default);
    });

    it('idle status adds no overlay', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 14, 0, 0));
      mood.setClaudeStatus('idle');

      const counts = {};
      for (let i = 0; i < 500; i++) {
        const pick = mood.pickFromPool({ a: 1, b: 1 });
        counts[pick] = (counts[pick] || 0) + 1;
      }

      // Roughly equal distribution (no overlay)
      const ratio = counts.a / counts.b;
      expect(ratio).toBeGreaterThan(0.6);
      expect(ratio).toBeLessThan(1.6);
    });
  });
});
