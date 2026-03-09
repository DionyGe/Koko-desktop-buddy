// AutonomousGaze — independent eye/head movement when mouse is not in the window
// Picks random gaze targets on a timer and smoothly animates eye + head parameters.
// Yields to autoInteract when mouse re-enters (deactivate), resumes when mouse leaves (activate).

const GAZE_TARGETS = [
  { x: -0.5, y: 0,    label: 'left',    weight: 1.0 },
  { x: 0.5,  y: 0,    label: 'right',   weight: 1.0 },
  { x: 0,    y: -0.4, label: 'up',      weight: 0.5 },
  { x: 0,    y: 0.3,  label: 'down',    weight: 0.5 },
  { x: 0.3,  y: -0.2, label: 'user',    weight: 1.5 },  // sneaky user glance
  { x: 0,    y: 0,    label: 'center',  weight: 1.5 },
];

// Interval range for switching gaze targets (ms)
const MIN_INTERVAL = 5000;
const MAX_INTERVAL = 30000;

// Animation duration range (ms)
const MIN_DURATION = 500;
const MAX_DURATION = 1000;

// Head follows eyes at this fraction of amplitude
const HEAD_FOLLOW_RATIO = 0.3;

// Debounce delay before activating after mouse leaves (ms)
const ACTIVATE_DEBOUNCE = 500;

// Eye parameter ranges (normalized -1..1 maps to these)
const EYE_X_RANGE = 1;   // ParamEyeBallX range
const EYE_Y_RANGE = 1;   // ParamEyeBallY range
const HEAD_X_RANGE = 30;  // ParamAngleX range (degrees)
const HEAD_Y_RANGE = 30;  // ParamAngleY range (degrees)

// eslint-disable-next-line no-unused-vars -- used as global from app.js
class AutonomousGaze {
  // Shy reaction data for app.js to apply expression + bubble
  static CAUGHT_REACTION = {
    expression: 'smalleye',
    bubble: { text: i18n.t('gaze.caughtBubble'), probability: 0.3 },
    blushDuration: 3000,
  };

  constructor(paramAnimator) {
    this._animator = paramAnimator;
    this._active = false;
    this._debounceTimer = null;
    this._nextSwitchIn = 0;      // ms until next gaze switch
    this._lastTarget = null;     // last picked target (avoid repeats)
    this._currentTarget = null;  // currently animating toward

    // Sneaky peek state
    this._sneaking = false;      // true while looking at 'user' target
    this._sneakTarget = null;    // the user gaze target being animated
    this._switchesSinceSneak = 0; // require >=2 normal switches before next sneak
  }

  /**
   * Called when mouse leaves the window.
   * Waits a debounce period before starting gaze movement.
   */
  activate() {
    // Clear any pending deactivation's cleanup or previous debounce
    clearTimeout(this._debounceTimer);

    this._debounceTimer = setTimeout(() => {
      this._debounceTimer = null;
      this._active = true;
      // Pick first target after a short random delay
      this._nextSwitchIn = _randomBetween(500, 2000);
      console.log('[AutonomousGaze] Activated');
    }, ACTIVATE_DEBOUNCE);
  }

  /**
   * Called when mouse enters the window.
   * Stops autonomous gaze smoothly — does NOT snap to center.
   * autoInteract will naturally take over the parameters.
   * @returns {boolean} true if a "caught sneaking" reaction was triggered
   */
  deactivate() {
    // Cancel pending activation debounce
    clearTimeout(this._debounceTimer);
    this._debounceTimer = null;

    if (!this._active) {
      this._sneaking = false;
      this._sneakTarget = null;
      return false;
    }

    const wasSneaking = this._sneaking;

    this._active = false;
    this._currentTarget = null;
    this._nextSwitchIn = 0;
    this._sneaking = false;
    this._sneakTarget = null;

    if (wasSneaking) {
      // Caught! Snap eyes away quickly + blush
      this._animator.animate('ParamEyeBallX', { to: 0, duration: 200, easing: 'spring' });
      this._animator.animate('ParamEyeBallY', { to: 0, duration: 200, easing: 'spring' });
      this._animator.animate('ParamAngleX',   { to: 0, duration: 300, easing: 'easeOut' });
      this._animator.animate('ParamAngleY',   { to: 0, duration: 300, easing: 'easeOut' });

      // Blush: ramp up then slowly fade (thunks — sequence expects functions, not promises)
      this._animator.sequence(
        () => this._animator.animate('ParamCheek', { to: 0.3, duration: 200, easing: 'easeOut' }),
        () => this._animator.animate('ParamCheek', { to: 0, duration: 3000, easing: 'easeInOut' }),
      );

      console.log('[AutonomousGaze] Caught sneaking! Shy reaction triggered');
      return true;
    }

    // Normal deactivation — smooth handoff to autoInteract
    console.log('[AutonomousGaze] Deactivated (smooth handoff to autoInteract)');
    return false;
  }

  get isActive() {
    return this._active;
  }

  /**
   * Called every frame from PIXI ticker.
   * Counts down to next gaze switch and triggers animation.
   */
  update(deltaMs) {
    if (!this._active) return;
    if (this._animator.isPaused) return;

    this._nextSwitchIn -= deltaMs;

    if (this._nextSwitchIn <= 0) {
      this._pickAndAnimateTarget();
      this._nextSwitchIn = _randomBetween(MIN_INTERVAL, MAX_INTERVAL);
    }
  }

  // --- Internal ---

  _pickAndAnimateTarget() {
    // If cooldown hasn't elapsed, exclude 'user' target
    const excludeSneak = this._switchesSinceSneak < 2;
    const target = _weightedRandomTarget(this._lastTarget, excludeSneak);
    this._lastTarget = target;
    this._currentTarget = target;

    // Track sneaky peek state
    if (target.label === 'user') {
      this._sneaking = true;
      this._sneakTarget = target;
      this._switchesSinceSneak = 0;
    } else {
      this._sneaking = false;
      this._sneakTarget = null;
      this._switchesSinceSneak++;
    }

    const duration = _randomBetween(MIN_DURATION, MAX_DURATION);

    // Eye movement
    const eyeX = target.x * EYE_X_RANGE;
    const eyeY = target.y * EYE_Y_RANGE;

    // Head follows at reduced amplitude
    const headX = target.x * HEAD_X_RANGE * HEAD_FOLLOW_RATIO;
    const headY = target.y * HEAD_Y_RANGE * HEAD_FOLLOW_RATIO;

    this._animator.animate('ParamEyeBallX', { to: eyeX, duration, easing: 'easeInOut' });
    this._animator.animate('ParamEyeBallY', { to: eyeY, duration, easing: 'easeInOut' });
    this._animator.animate('ParamAngleX',   { to: headX, duration, easing: 'easeInOut' });
    this._animator.animate('ParamAngleY',   { to: headY, duration, easing: 'easeInOut' });

    console.log(`[AutonomousGaze] Look: ${target.label}${target.label === 'user' ? ' (sneaky peek!)' : ''} (${duration}ms)`);
  }
}

// --- Utility functions ---

function _randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

/**
 * Pick a random target from GAZE_TARGETS using weights.
 * Excludes the previous target to avoid repeating the same direction.
 * @param {object|null} excludeTarget - previous target to exclude
 * @param {boolean} excludeSneak - if true, also exclude the 'user' target (cooldown)
 */
function _weightedRandomTarget(excludeTarget, excludeSneak = false) {
  let candidates = excludeTarget
    ? GAZE_TARGETS.filter(t => t.label !== excludeTarget.label)
    : [...GAZE_TARGETS];

  if (excludeSneak) {
    candidates = candidates.filter(t => t.label !== 'user');
  }

  const totalWeight = candidates.reduce((sum, t) => sum + t.weight, 0);
  let roll = Math.random() * totalWeight;

  for (const target of candidates) {
    roll -= target.weight;
    if (roll <= 0) return target;
  }

  // Fallback (shouldn't happen)
  return candidates[candidates.length - 1];
}
