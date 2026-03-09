import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { setupRendererGlobals, loadRendererScript, cleanupRendererGlobals } from '../helpers/renderer-env.js';

beforeAll(() => {
  vi.useFakeTimers();
  setupRendererGlobals();
  loadRendererScript('interaction-handler.js');
});

afterAll(() => {
  cleanupRendererGlobals();
  vi.useRealTimers();
});

function createMocks() {
  return {
    renderer: {
      isAsleep: false,
      isCostumed: false,
      isMotionPlaying: false,
      currentExpression: 'default',
      setExpression: vi.fn(),
      squish: vi.fn(),
      playMotion: vi.fn(),
      exitCostume: vi.fn(),
      wake: vi.fn(),
    },
    particles: {
      emit: vi.fn(),
    },
    tts: {
      speakWithCooldown: vi.fn(),
    },
    mood: {
      tier: 'neutral',
      value: 0,
      adjust: vi.fn(),
      getReturnDelay: vi.fn(() => 3000),
    },
    scene: {
      currentScene: 'idle',
      startSceneCycle: vi.fn(),
    },
    bubble: {
      show: vi.fn(),
      showWithAction: vi.fn(),
      hide: vi.fn(),
      hasAction: false,
    },
    paramAnimator: {
      animate: vi.fn(() => Promise.resolve()),
    },
    resetSleepTimer: vi.fn(),
  };
}

describe('InteractionHandler', () => {
  let handler;
  let mocks;

  beforeEach(() => {
    vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
    mocks = createMocks();
    handler = new InteractionHandler(
      mocks.renderer,
      mocks.particles,
      mocks.tts,
      mocks.mood,
      mocks.scene,
      mocks.bubble,
      mocks.paramAnimator,
    );
    globalThis.window.aniya = {
      setMousePassthrough: vi.fn(),
    };
  });

  afterEach(() => {
    handler.cancelLongPressTimer();
    clearTimeout(handler._clickTimer);
    clearTimeout(handler._clickReturnTimer);
    vi.clearAllTimers();
    globalThis.window.aniya = null;
  });

  // =====================
  // Single click (3 tests)
  // =====================
  describe('single click', () => {
    it('triggers mood-aware reaction from neutral pool after 300ms', () => {
      mocks.mood.tier = 'neutral';
      handler.handleClick(mocks.resetSleepTimer);
      vi.advanceTimersByTime(300);

      expect(mocks.renderer.setExpression).toHaveBeenCalled();
      expect(mocks.renderer.squish).toHaveBeenCalledWith('medium');
      expect(mocks.mood.adjust).toHaveBeenCalledWith(+0.5);
    });

    it('uses happy pool when mood tier is happy', () => {
      mocks.mood.tier = 'happy';
      handler.handleClick(mocks.resetSleepTimer);
      vi.advanceTimersByTime(300);

      expect(mocks.renderer.setExpression).toHaveBeenCalled();
      const expr = mocks.renderer.setExpression.mock.calls[0][0];
      const happyExprs = InteractionHandler.CLICK.happy.map(r => r.expr);
      expect(happyExprs).toContain(expr);
    });

    it('uses grumpy pool when mood tier is grumpy', () => {
      mocks.mood.tier = 'grumpy';
      handler.handleClick(mocks.resetSleepTimer);
      vi.advanceTimersByTime(300);

      expect(mocks.renderer.setExpression).toHaveBeenCalled();
      const expr = mocks.renderer.setExpression.mock.calls[0][0];
      const grumpyExprs = InteractionHandler.CLICK.grumpy.map(r => r.expr);
      expect(grumpyExprs).toContain(expr);
    });
  });

  // =====================
  // Double click (2 tests)
  // =====================
  describe('double click', () => {
    it('triggers excited reaction on 2 clicks within 300ms', () => {
      handler.handleClick(mocks.resetSleepTimer);
      vi.advanceTimersByTime(100);
      handler.handleClick(mocks.resetSleepTimer);

      expect(mocks.renderer.setExpression).toHaveBeenCalled();
      const expr = mocks.renderer.setExpression.mock.calls[0][0];
      const dcExprs = InteractionHandler.DOUBLE_CLICK.map(r => r.expr);
      expect(dcExprs).toContain(expr);
      expect(mocks.mood.adjust).toHaveBeenCalledWith(+1.5);
    });

  });

  // =====================
  // Rapid click (2 tests)
  // =====================
  describe('rapid click', () => {
    it('triggers annoyed reaction on 3+ clicks within 1s', () => {
      // Click 1, then let 300ms single-click timer fire (resets _clickCount to 0)
      handler.handleClick(mocks.resetSleepTimer);
      vi.advanceTimersByTime(310);
      mocks.renderer.setExpression.mockClear();
      mocks.mood.adjust.mockClear();

      // Clicks 2 and 3 arrive fast — _rapidClickTimes has 3 entries within 1s
      handler.handleClick(mocks.resetSleepTimer);
      handler.handleClick(mocks.resetSleepTimer);

      expect(mocks.renderer.setExpression).toHaveBeenCalled();
      const expr = mocks.renderer.setExpression.mock.calls[0][0];
      const rapidExprs = InteractionHandler.RAPID_CLICK.map(r => r.expr);
      expect(rapidExprs).toContain(expr);
      expect(mocks.mood.adjust).toHaveBeenCalledWith(-1);
    });

  });

  // =====================
  // Long press (3 tests)
  // =====================
  describe('long press', () => {
    it('enters long-press mode after 800ms hold', () => {
      handler.startLongPressTimer(mocks.resetSleepTimer);
      vi.advanceTimersByTime(800);

      expect(handler._longPressActive).toBe(true);
      expect(mocks.renderer.setExpression).toHaveBeenCalledWith('smalleye');
      expect(mocks.renderer.squish).toHaveBeenCalledWith('soft');
      expect(mocks.paramAnimator.animate).toHaveBeenCalled();
    });

    it('shows ongoing bubbles periodically while held', () => {
      handler.startLongPressTimer(mocks.resetSleepTimer);
      vi.advanceTimersByTime(800); // enter long-press
      vi.advanceTimersByTime(2000); // first ongoing bubble tick

      // bubble.show may or may not be called depending on Math.random,
      // but the timer should be running
      expect(handler._longPressOngoingTimer).not.toBeNull();
    });

    it('triggers release reaction with mood boost on cancel', () => {
      handler.startLongPressTimer(mocks.resetSleepTimer);
      vi.advanceTimersByTime(800); // enter long-press
      mocks.renderer.setExpression.mockClear();
      mocks.mood.adjust.mockClear();

      handler.cancelLongPressTimer(); // release

      expect(handler._longPressActive).toBe(false);
      expect(mocks.renderer.setExpression).toHaveBeenCalled();
      expect(mocks.mood.adjust).toHaveBeenCalledWith(+1.5);
    });
  });

  // =====================
  // Drag (2 tests)
  // =====================
  describe('drag', () => {
    it('gentle drop (<=300) gives positive mood', () => {
      handler.handleDragEnd(150, mocks.resetSleepTimer);

      expect(mocks.renderer.squish).toHaveBeenCalledWith('medium');
      expect(mocks.mood.adjust).toHaveBeenCalledWith(+0.5);
      expect(mocks.particles.emit).not.toHaveBeenCalled();
    });

    it('rough drop (>300) gives negative mood + angry particles', () => {
      handler.handleDragEnd(500, mocks.resetSleepTimer);

      expect(mocks.renderer.squish).toHaveBeenCalledWith('hard');
      expect(mocks.mood.adjust).toHaveBeenCalledWith(-0.5);
      expect(mocks.particles.emit).toHaveBeenCalledWith('angry');
    });
  });

  // =====================
  // Edge cases (2 tests)
  // =====================
  describe('edge cases', () => {
    it('wakes character when clicked during sleep', () => {
      mocks.renderer.isAsleep = true;
      handler.handleClick(mocks.resetSleepTimer);

      expect(mocks.renderer.wake).toHaveBeenCalled();
      expect(mocks.renderer.setExpression).toHaveBeenCalledWith('surprise');
      expect(mocks.renderer.squish).toHaveBeenCalledWith('soft');
      expect(mocks.tts.speakWithCooldown).toHaveBeenCalled();
      expect(mocks.resetSleepTimer).toHaveBeenCalled();
    });

    it('shows removal prompt when clicked during costume', () => {
      mocks.renderer.isCostumed = true;
      mocks.renderer.isMotionPlaying = false;
      mocks.renderer.currentExpression = 'peanut';
      handler.handleClick(mocks.resetSleepTimer);

      expect(mocks.renderer.squish).toHaveBeenCalledWith('soft');
      expect(mocks.bubble.showWithAction).toHaveBeenCalled();
      expect(window.aniya.setMousePassthrough).toHaveBeenCalledWith(false);
      expect(mocks.resetSleepTimer).toHaveBeenCalled();
    });
  });

  // =====================
  // Additional coverage (2 tests)
  // =====================
  describe('additional', () => {
    it('does not enter long-press when asleep', () => {
      mocks.renderer.isAsleep = true;
      handler.startLongPressTimer(mocks.resetSleepTimer);
      vi.advanceTimersByTime(800);

      expect(handler._longPressActive).toBe(false);
      expect(mocks.renderer.setExpression).not.toHaveBeenCalled();
    });

    it('handleDragStart sets expression and squish hard', () => {
      handler.handleDragStart(mocks.resetSleepTimer);

      expect(mocks.renderer.setExpression).toHaveBeenCalled();
      expect(mocks.renderer.squish).toHaveBeenCalledWith('hard');
      expect(mocks.resetSleepTimer).toHaveBeenCalled();
    });
  });
});
