import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { setupRendererGlobals, loadRendererScript, cleanupRendererGlobals } from '../helpers/renderer-env.js';

beforeAll(() => {
  vi.useFakeTimers();
  setupRendererGlobals();
  loadRendererScript('behavior-chain.js');
});

afterAll(() => {
  cleanupRendererGlobals();
  vi.useRealTimers();
});

function createMocks() {
  return {
    paramAnimator: {
      isPaused: false,
      animate: vi.fn(() => Promise.resolve()),
      stopAll: vi.fn(),
    },
    renderer: {
      setExpression: vi.fn(),
      squish: vi.fn(),
    },
    bubble: {
      show: vi.fn(),
    },
    tts: {},
    mood: {
      value: 0,
    },
  };
}

function simpleChain(overrides = {}) {
  return {
    id: 'test-chain',
    category: 'test',
    weight: 1,
    cooldownMs: 0,
    steps: [
      { name: 'step-0', expression: 'default', duration: 1000 },
      { name: 'step-1', expression: 'grin', squish: 'soft', duration: 1000 },
    ],
    ...overrides,
  };
}

describe('BehaviorChainEngine', () => {
  let engine;
  let mocks;

  beforeEach(() => {
    vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
    mocks = createMocks();
    engine = new BehaviorChainEngine(
      mocks.paramAnimator, mocks.renderer, mocks.bubble, mocks.tts, mocks.mood
    );
  });

  afterEach(() => {
    engine.destroy();
  });

  // ── 1. Constructor & Registration ──

  describe('constructor & registration', () => {
    it('initializes with default state', () => {
      expect(engine.isRunning).toBe(false);
      expect(engine.currentChain).toBeNull();
      expect(engine._chains).toEqual([]);
      expect(engine._enabled).toBe(false);
    });

    it('registers chain definitions', () => {
      const chain = simpleChain();
      engine.register(chain);
      expect(engine._chains).toHaveLength(1);
      expect(engine._chains[0].id).toBe('test-chain');

      engine.register(simpleChain({ id: 'chain-2' }));
      expect(engine._chains).toHaveLength(2);
    });
  });

  // ── 2. Context & Lifecycle ──

  describe('context & lifecycle', () => {
    it('setContext merges into existing context', () => {
      engine.setContext({ scene: 'working', moodValue: 2 });
      expect(engine._context.scene).toBe('working');
      expect(engine._context.moodValue).toBe(2);
      // untouched fields remain
      expect(engine._context.hour).toBeDefined();
    });

    it('enable sets _enabled and schedules next chain', () => {
      engine.register(simpleChain());
      engine.enable();
      expect(engine._enabled).toBe(true);
      expect(engine._idleTimer).not.toBeNull();
    });

    it('enable is idempotent — second call is noop', () => {
      engine.register(simpleChain());
      engine.enable();
      const firstTimer = engine._idleTimer;
      engine.enable();
      expect(engine._idleTimer).toBe(firstTimer);
    });

    it('disable stops current chain and clears timers', () => {
      engine.register(simpleChain());
      engine.enable();
      engine.disable();
      expect(engine._enabled).toBe(false);
      expect(engine._idleTimer).toBeNull();
    });

    it('isRunning reflects running state correctly', () => {
      engine.register(simpleChain());
      expect(engine.isRunning).toBe(false);

      engine.triggerChain('test-chain');
      expect(engine.isRunning).toBe(true);
    });
  });

  // ── 3. Chain Selection (_pickAndRun, _meetsRequirements) ──

  describe('chain selection', () => {
    it('_meetsRequirements returns true when no requirements', () => {
      const chain = simpleChain({ requirements: undefined });
      expect(engine._meetsRequirements(chain)).toBe(true);
    });

    it('_meetsRequirements rejects wrong scene', () => {
      const chain = simpleChain({ requirements: { scenes: ['music'] } });
      engine.setContext({ scene: 'idle' });
      expect(engine._meetsRequirements(chain)).toBe(false);
    });

    it('_meetsRequirements rejects mood out of range', () => {
      const chain = simpleChain({ requirements: { mood: [0, 2] } });
      engine.setContext({ moodValue: -1 });
      expect(engine._meetsRequirements(chain)).toBe(false);

      engine.setContext({ moodValue: 3 });
      expect(engine._meetsRequirements(chain)).toBe(false);

      engine.setContext({ moodValue: 1 });
      expect(engine._meetsRequirements(chain)).toBe(true);
    });

    it('_meetsRequirements respects hour range including midnight wrap', () => {
      const chain = simpleChain({ requirements: { hours: [22, 4] } });
      engine.setContext({ hour: 23 });
      expect(engine._meetsRequirements(chain)).toBe(true);

      engine.setContext({ hour: 2 });
      expect(engine._meetsRequirements(chain)).toBe(true);

      engine.setContext({ hour: 12 });
      expect(engine._meetsRequirements(chain)).toBe(false);
    });

    it('_meetsRequirements respects cooldown', () => {
      const chain = simpleChain({ cooldownMs: 60000, requirements: {} });
      engine._cooldowns.set('test-chain', Date.now());
      expect(engine._meetsRequirements(chain)).toBe(false);

      vi.advanceTimersByTime(60001);
      expect(engine._meetsRequirements(chain)).toBe(true);
    });

    it('_meetsRequirements respects activity requirement', () => {
      const chain = simpleChain({ requirements: { activity: 'studying' } });
      engine.setContext({ activity: 'free' });
      expect(engine._meetsRequirements(chain)).toBe(false);

      engine.setContext({ activity: 'studying' });
      expect(engine._meetsRequirements(chain)).toBe(true);

      engine.setContext({ activity: 'listening' });
      expect(engine._meetsRequirements(chain)).toBe(false);
    });

    it('_meetsRequirements respects maxEnergy requirement', () => {
      const chain = simpleChain({ requirements: { maxEnergy: 0.5 } });
      engine.setContext({ energy: 0.8 });
      expect(engine._meetsRequirements(chain)).toBe(false);

      // energy at exactly threshold is rejected (must be strictly below)
      engine.setContext({ energy: 0.5 });
      expect(engine._meetsRequirements(chain)).toBe(false);

      engine.setContext({ energy: 0.3 });
      expect(engine._meetsRequirements(chain)).toBe(true);
    });

    it('_pickAndRun selects from eligible candidates', () => {
      const onStart = vi.fn();
      engine.onChainStart(onStart);

      engine.register(simpleChain({ id: 'eligible' }));
      engine.register(simpleChain({ id: 'ineligible', requirements: { scenes: ['music'] } }));
      engine.setContext({ scene: 'idle' });

      engine._pickAndRun();

      expect(engine.isRunning).toBe(true);
      expect(engine.currentChain).toBe('eligible');
      expect(onStart).toHaveBeenCalledWith('eligible');
    });

    it('_pickAndRun reschedules when no candidates', () => {
      engine.register(simpleChain({ requirements: { scenes: ['music'] } }));
      engine.setContext({ scene: 'idle' });
      engine._enabled = true;

      engine._pickAndRun();

      expect(engine.isRunning).toBe(false);
      // Should have rescheduled
      expect(engine._idleTimer).not.toBeNull();
    });
  });

  // ── 4. Step Execution ──

  describe('step execution', () => {
    it('executes step with expression and squish', () => {
      engine.register(simpleChain());
      engine.triggerChain('test-chain');

      // Step 0 sets expression 'default'
      expect(mocks.renderer.setExpression).toHaveBeenCalledWith('default');

      // Advance to step 1
      vi.advanceTimersByTime(1000);
      expect(mocks.renderer.setExpression).toHaveBeenCalledWith('grin');
      expect(mocks.renderer.squish).toHaveBeenCalledWith('soft');
    });

    it('executes param animations via paramAnimator', () => {
      const chain = simpleChain({
        steps: [
          {
            name: 'animated',
            params: [
              { id: 'ParamAngleY', to: 10, duration: 1000, easing: 'easeInOut' },
            ],
            duration: 2000,
          },
        ],
      });
      engine.register(chain);
      engine.triggerChain('test-chain');

      expect(mocks.paramAnimator.animate).toHaveBeenCalledWith('ParamAngleY', {
        to: 10,
        duration: 1000,
        easing: 'easeInOut',
        from: undefined,
      });
    });

    it('shows bubble text when probability check passes', () => {
      const chain = simpleChain({
        steps: [
          {
            name: 'bubbled',
            bubble: { text: 'hello!', probability: 1.0 },
            duration: 1000,
          },
        ],
      });
      engine.register(chain);
      engine.triggerChain('test-chain');

      expect(mocks.bubble.show).toHaveBeenCalledWith('hello!', 3000);
    });

    it('uses getText function for bubble text', () => {
      const chain = simpleChain({
        steps: [
          {
            name: 'fn-bubble',
            bubble: { getText: () => 'dynamic text', probability: 1.0 },
            duration: 1000,
          },
        ],
      });
      engine.register(chain);
      engine.triggerChain('test-chain');

      expect(mocks.bubble.show).toHaveBeenCalledWith('dynamic text', 3000);
    });

    it('finishes chain after last step and calls onChainEnd', () => {
      const onEnd = vi.fn();
      engine.onChainEnd(onEnd);

      engine.register(simpleChain());
      engine.triggerChain('test-chain');

      // Step 0 → 1000ms → Step 1 → 1000ms → finish
      vi.advanceTimersByTime(1000); // step 1 starts
      vi.advanceTimersByTime(1000); // finish

      expect(engine.isRunning).toBe(false);
      expect(onEnd).toHaveBeenCalledWith('test-chain', false);
    });

    it('_resolveDuration returns random in range for array', () => {
      const val = engine._resolveDuration([100, 200]);
      expect(val).toBeGreaterThanOrEqual(100);
      expect(val).toBeLessThanOrEqual(200);
    });

    it('_resolveDuration defaults to 5000 for falsy', () => {
      expect(engine._resolveDuration(undefined)).toBe(5000);
      expect(engine._resolveDuration(0)).toBe(5000);
    });

    it('_resolveValue handles random() expressions', () => {
      const val = engine._resolveValue('random(-5,5)');
      expect(val).toBeGreaterThanOrEqual(-5);
      expect(val).toBeLessThanOrEqual(5);
    });

    it('_resolveValue handles plain numbers and strings', () => {
      expect(engine._resolveValue(42)).toBe(42);
      expect(engine._resolveValue('3.5')).toBe(3.5);
      expect(engine._resolveValue('nonsense')).toBe(0);
    });
  });

  // ── 5. Branch Handling ──

  describe('branch handling', () => {
    it('branch with goto jumps to specified step', () => {
      const chain = simpleChain({
        steps: [
          { name: 'step-0', expression: 'default', duration: 1000 },
          { name: 'branch', type: 'branch', branches: [{ weight: 1, goto: 0 }] },
        ],
      });
      engine.register(chain);
      engine.triggerChain('test-chain');

      // Step 0 runs → advance to step 1 (branch) → goes back to step 0
      mocks.renderer.setExpression.mockClear();
      vi.advanceTimersByTime(1000);

      // Branch executed goto:0, so step 0 runs again
      expect(mocks.renderer.setExpression).toHaveBeenCalledWith('default');
    });

    it('branch with action sleep triggers onSleep', () => {
      const onSleep = vi.fn();
      engine.onSleep(onSleep);

      const chain = simpleChain({
        steps: [
          { name: 'step-0', duration: 1000 },
          { name: 'branch', type: 'branch', branches: [{ weight: 1, action: 'sleep' }] },
        ],
      });
      engine.register(chain);
      engine.triggerChain('test-chain');
      vi.advanceTimersByTime(1000);

      expect(onSleep).toHaveBeenCalled();
      expect(engine.isRunning).toBe(false);
    });

    it('branch with action sleep falls back to setExpression if no onSleep', () => {
      const chain = simpleChain({
        steps: [
          { name: 'step-0', duration: 1000 },
          { name: 'branch', type: 'branch', branches: [{ weight: 1, action: 'sleep' }] },
        ],
      });
      engine.register(chain);
      engine.triggerChain('test-chain');
      mocks.renderer.setExpression.mockClear();
      vi.advanceTimersByTime(1000);

      expect(mocks.renderer.setExpression).toHaveBeenCalledWith('sleep');
    });

    it('branch with empty branches array finishes chain', () => {
      const onEnd = vi.fn();
      engine.onChainEnd(onEnd);

      const chain = simpleChain({
        steps: [
          { name: 'step-0', duration: 1000 },
          { name: 'branch', type: 'branch', branches: [] },
        ],
      });
      engine.register(chain);
      engine.triggerChain('test-chain');
      vi.advanceTimersByTime(1000);

      expect(engine.isRunning).toBe(false);
      expect(onEnd).toHaveBeenCalledWith('test-chain', false);
    });
  });

  // ── 6. Interruption ──

  describe('interruption', () => {
    it('interrupt stops running chain and triggers reaction', () => {
      const onEnd = vi.fn();
      engine.onChainEnd(onEnd);

      const chain = simpleChain({
        interruptReaction: {
          expression: 'surprise',
          squish: 'soft',
          bubble: { text: 'huh?!', probability: 1.0 },
        },
      });
      engine.register(chain);
      engine.triggerChain('test-chain');

      expect(engine.isRunning).toBe(true);

      engine.interrupt('click');

      expect(engine.isRunning).toBe(false);
      expect(mocks.renderer.setExpression).toHaveBeenCalledWith('surprise');
      expect(mocks.renderer.squish).toHaveBeenCalledWith('soft');
      expect(mocks.bubble.show).toHaveBeenCalledWith('huh?!', 3000);
      expect(onEnd).toHaveBeenCalledWith('test-chain', true);
    });

    it('interrupt is noop when not running', () => {
      const onEnd = vi.fn();
      engine.onChainEnd(onEnd);

      engine.interrupt('click');

      expect(onEnd).not.toHaveBeenCalled();
    });

    it('interrupt reschedules next chain if still enabled', () => {
      engine.register(simpleChain());
      engine._enabled = true;
      engine.triggerChain('test-chain');
      engine.interrupt('click');

      // Should schedule next after 30s cooldown
      expect(engine._idleTimer).not.toBeNull();
    });
  });

  // ── 7. Goto Depth Protection ──

  describe('goto depth protection', () => {
    it('finishes chain when goto depth exceeds 10', () => {
      const onEnd = vi.fn();
      engine.onChainEnd(onEnd);

      // Chain that always loops back to step 0 via branch
      const chain = simpleChain({
        steps: [
          { name: 'branch', type: 'branch', branches: [{ weight: 1, goto: 0 }] },
        ],
      });
      engine.register(chain);
      engine.triggerChain('test-chain');

      // The first executeStep hits branch which gotos step 0, etc.
      // After 11 gotos, it should bail out
      expect(engine.isRunning).toBe(false);
      expect(onEnd).toHaveBeenCalledWith('test-chain', false);
    });
  });

  // ── 8. Edge Cases ──

  describe('edge cases', () => {
    it('triggerChain returns false for unknown chain ID', () => {
      expect(engine.triggerChain('nonexistent')).toBe(false);
    });

    it('triggerChain interrupts currently running chain', () => {
      const onEnd = vi.fn();
      engine.onChainEnd(onEnd);

      engine.register(simpleChain({ id: 'chain-a' }));
      engine.register(simpleChain({ id: 'chain-b' }));

      engine.triggerChain('chain-a');
      expect(engine.currentChain).toBe('chain-a');

      engine.triggerChain('chain-b');
      expect(engine.currentChain).toBe('chain-b');
      // chain-a was ended with interrupted=true
      expect(onEnd).toHaveBeenCalledWith('chain-a', true);
    });

    it('steps do not execute after interruption', () => {
      engine.register(simpleChain({
        steps: [
          { name: 'step-0', duration: 1000 },
          { name: 'step-1', expression: 'grin', duration: 1000 },
        ],
      }));
      engine.triggerChain('test-chain');
      engine.interrupt('click');

      mocks.renderer.setExpression.mockClear();
      vi.advanceTimersByTime(2000);

      // 'grin' from step-1 should never fire
      expect(mocks.renderer.setExpression).not.toHaveBeenCalledWith('grin');
    });

    it('destroy clears chains and cooldowns', () => {
      engine.register(simpleChain());
      engine._cooldowns.set('test-chain', Date.now());
      engine.enable();

      engine.destroy();

      expect(engine._chains).toEqual([]);
      expect(engine._cooldowns.size).toBe(0);
      expect(engine._enabled).toBe(false);
    });

    it('skips param animation when paramAnimator is paused', () => {
      mocks.paramAnimator.isPaused = true;
      const chain = simpleChain({
        steps: [
          {
            name: 'animated',
            params: [{ id: 'ParamAngleY', to: 10, duration: 1000 }],
            duration: 1000,
          },
        ],
      });
      engine.register(chain);
      engine.triggerChain('test-chain');

      expect(mocks.paramAnimator.animate).not.toHaveBeenCalled();
    });
  });

  // ── 9. Static Chain Definitions ──

  describe('static chain definitions', () => {
    it('DOZING_CHAIN has correct structure', () => {
      const chain = BehaviorChainEngine.DOZING_CHAIN;
      expect(chain.id).toBe('dozing-off');
      expect(chain.requirements.scenes).toContain('idle');
      expect(chain.steps.length).toBeGreaterThan(0);
      expect(chain.steps[chain.steps.length - 1].type).toBe('branch');
    });

    it('all static chains have required fields', () => {
      const chainNames = [
        'DOZING_CHAIN', 'CURIOUS_CHAIN', 'STRETCHING_CHAIN',
        'BORED_CHAIN', 'HUMMING_CHAIN', 'ACTIVE_AFFECTION_CHAIN',
        'MISSING_YOU_CHAIN', 'SECRET_SHARING_CHAIN', 'SECRET_DANCE_CHAIN',
        'DAYDREAM_CHAIN', 'AIR_DOODLE_CHAIN', 'SLEEPY_DROOL_CHAIN',
        'FOCUSED_READING_CHAIN', 'STUDY_EUREKA_CHAIN', 'STUDY_FATIGUE_CHAIN',
      ];
      for (const name of chainNames) {
        const chain = BehaviorChainEngine[name];
        expect(chain, `${name} should exist`).toBeDefined();
        expect(chain.id, `${name} should have id`).toBeTruthy();
        expect(chain.steps, `${name} should have steps`).toBeInstanceOf(Array);
        expect(chain.steps.length, `${name} should have >0 steps`).toBeGreaterThan(0);
      }
    });

    it('FOCUSED_READING_CHAIN requires studying activity and working scenes', () => {
      const chain = BehaviorChainEngine.FOCUSED_READING_CHAIN;
      expect(chain.id).toBe('focused-reading');
      expect(chain.requirements.activity).toBe('studying');
      expect(chain.requirements.scenes).toContain('working');
      expect(chain.requirements.scenes).toContain('working_music');
      expect(chain.cooldownMs).toBe(300000);
      expect(chain.steps.length).toBe(5);
    });

    it('STUDY_EUREKA_CHAIN is rare with studying activity', () => {
      const chain = BehaviorChainEngine.STUDY_EUREKA_CHAIN;
      expect(chain.id).toBe('study-eureka');
      expect(chain.requirements.activity).toBe('studying');
      expect(chain.weight).toBe(0.2);
      expect(chain.cooldownMs).toBe(1800000);
    });

    it('STUDY_FATIGUE_CHAIN requires low energy and studying activity', () => {
      const chain = BehaviorChainEngine.STUDY_FATIGUE_CHAIN;
      expect(chain.id).toBe('study-fatigue');
      expect(chain.requirements.activity).toBe('studying');
      expect(chain.requirements.maxEnergy).toBe(0.5);
      expect(chain.cooldownMs).toBe(900000);
    });
  });
});
