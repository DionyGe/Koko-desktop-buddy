// Interaction handler — click, double-click, rapid click, drag reactions
// Contains all reaction pools (sajiao system)

class InteractionHandler {
  constructor(renderer, particles, tts, mood, scene, bubble) {
    this._renderer = renderer;
    this._particles = particles;
    this._tts = tts;
    this._mood = mood;
    this._scene = scene;
    this._bubble = bubble;

    // Click state
    this._clickCount = 0;
    this._clickTimer = null;
    this._clickReturnTimer = null;
    this._rapidClickTimes = [];
    this._lastClickIdx = -1;
    this._lastDoubleClickIdx = -1;
    this._lastRapidClickIdx = -1;
  }

  handleClick(resetSleepTimer) {
    const now = Date.now();

    // Wake from sleep
    if (this._renderer.isAsleep) {
      this._renderer.wake();
      this._renderer.setExpression('surprise');
      this._particles.stopAmbient('zzz');
      this._renderer.squish('soft');
      this._tts.speakWithCooldown('ふあ...？');
      clearTimeout(this._clickReturnTimer);
      this._clickReturnTimer = setTimeout(() => {
        this._scene.startSceneCycle(this._scene.currentScene);
      }, 4000);
      resetSleepTimer();
      return;
    }

    // Costumed state — show action bubble to let user choose to remove
    if (this._renderer.isCostumed || this._renderer.isMotionPlaying) {
      // Let motion finish playing before offering removal
      if (this._renderer.isMotionPlaying) {
        resetSleepTimer();
        return;
      }

      if (!this._bubble.hasAction) {
        // Show removal prompt with action button
        this._renderer.squish('soft');
        const isPeanut = this._renderer.currentExpression === 'peanut';
        const text = isPeanut ? '花生服好暖和呀～' : '这套衣服好可爱！';
        const btnLabel = isPeanut ? '脱下花生服' : '换回来吧';

        if (window.aniya) window.aniya.setMousePassthrough(false);

        this._bubble.showWithAction(text, btnLabel, () => {
          // Reluctant removal reaction
          this._renderer.exitCostume();
          this._renderer.setExpression('grin');
          this._renderer.squish('medium');
          this._tts.speakWithCooldown('えー、もうちょっと穿いていたかった...');
          this._mood.adjust(+0.5);

          clearTimeout(this._clickReturnTimer);
          this._clickReturnTimer = setTimeout(() => {
            this._scene.startSceneCycle(this._scene.currentScene);
          }, 5000);
        }, 6000);
      } else {
        // Action bubble already showing — dismiss it, stay costumed
        this._bubble.hide();
      }

      resetSleepTimer();
      return;
    }

    // Track rapid clicks (within 1s window)
    this._rapidClickTimes.push(now);
    this._rapidClickTimes = this._rapidClickTimes.filter(t => now - t < 1000);

    // Rapid click → annoyed reaction
    if (this._rapidClickTimes.length >= 3) {
      clearTimeout(this._clickTimer);
      this._clickCount = 0;
      this._rapidClickTimes = [];

      const { idx, reaction } = this._pickReaction(InteractionHandler.RAPID_CLICK, this._lastRapidClickIdx);
      this._lastRapidClickIdx = idx;
      this._applyReaction(reaction, -1);
      resetSleepTimer();
      return;
    }

    this._clickCount++;
    if (this._clickCount === 1) {
      this._clickTimer = setTimeout(() => {
        // Single click → mood-aware sajiao
        const tier = this._mood.tier;
        const pool = InteractionHandler.CLICK[tier];
        const { idx, reaction } = this._pickReaction(pool, this._lastClickIdx);
        this._lastClickIdx = idx;
        this._applyReaction(reaction, +0.5);
        this._clickCount = 0;
      }, 300);
    } else if (this._clickCount >= 2) {
      // Double click → excited/shy reaction
      clearTimeout(this._clickTimer);
      const { idx, reaction } = this._pickReaction(InteractionHandler.DOUBLE_CLICK, this._lastDoubleClickIdx);
      this._lastDoubleClickIdx = idx;
      this._applyReaction(reaction, +1.5);
      this._clickCount = 0;
    }

    resetSleepTimer();
  }

  handleDragStart(resetSleepTimer) {
    const r = InteractionHandler.DRAG_START[Math.floor(Math.random() * InteractionHandler.DRAG_START.length)];
    this._renderer.setExpression(r.expr);
    this._renderer.squish('hard');
    if (r.sound) this._tts.speakWithCooldown(r.sound);
    resetSleepTimer();
  }

  handleDragEnd(distance, resetSleepTimer) {
    clearTimeout(this._clickReturnTimer);

    const pool = distance > 300 ? InteractionHandler.DRAG_DROP_ROUGH : InteractionHandler.DRAG_DROP_GENTLE;
    const r = pool[Math.floor(Math.random() * pool.length)];

    this._renderer.setExpression(r.expr);
    this._renderer.squish(distance > 300 ? 'hard' : 'medium');
    if (r.sound) this._tts.speakWithCooldown(r.sound);

    if (distance > 300) {
      this._mood.adjust(-0.5);
      this._particles.emit('angry');
    } else {
      this._mood.adjust(+0.5);
    }

    this._clickReturnTimer = setTimeout(() => {
      this._scene.startSceneCycle(this._scene.currentScene);
    }, 4000);
    resetSleepTimer();
  }

  _applyReaction(reaction, moodDelta) {
    this._renderer.setExpression(reaction.expr);
    this._renderer.squish('medium');
    if (reaction.particles) this._particles.emit(reaction.particles);
    if (reaction.motion) this._renderer.playMotion(reaction.motion, 0, reaction.idleDelay || 5000);
    if (reaction.sound) this._tts.speakWithCooldown(reaction.sound);
    this._mood.adjust(moodDelta);

    clearTimeout(this._clickReturnTimer);
    const returnDelay = reaction.motion
      ? (reaction.idleDelay || 5000) + 1000
      : this._mood.getReturnDelay(reaction.expr);
    this._clickReturnTimer = setTimeout(() => {
      this._scene.startSceneCycle(this._scene.currentScene);
    }, returnDelay);
  }

  _pickReaction(pool, lastIdx) {
    if (pool.length <= 1) return { idx: 0, reaction: pool[0] };
    let idx;
    do {
      idx = Math.floor(Math.random() * pool.length);
    } while (idx === lastIdx);
    return { idx, reaction: pool[idx] };
  }
}

// Single click reactions (mood-aware pools)
InteractionHandler.CLICK = {
  neutral: [
    { expr: 'surprise', text: '哇...突然摸人家干嘛', sound: 'わっ！' },
    { expr: 'surprise', text: '嗯？怎么了？', sound: 'ん？' },
    { expr: 'gesture', text: '在叫我吗～', sound: 'うぃ～' },
    { expr: 'smalleye', text: '嘿嘿...', sound: 'えへへ' },
    { expr: 'grin', text: '干嘛啦～', sound: 'ふふっ' },
    { expr: 'waku', text: '嗯嗯！我在！', sound: 'はいっ！' },
    { expr: 'surprise', text: '啊...被摸到了', sound: 'きゃっ' },
    { expr: 'grin', text: '嘻嘻，怎么啦', sound: 'えへっ' },
  ],
  happy: [
    { expr: 'waku', text: 'わくわく！再摸摸～', sound: 'わくわく！', particles: 'stars' },
    { expr: 'star', text: '最喜欢你了！', sound: 'えへへへ～', particles: 'hearts' },
    { expr: 'grin', text: '嘻嘻，好舒服', sound: 'ふふふ' },
    { expr: 'gesture', text: '还要还要～', sound: 'うんうん！' },
    { expr: 'smalleye', text: '唔...不要停', sound: 'んー...' },
    { expr: 'waku', text: '今天心情超好！', sound: 'きゃー！', particles: 'stars' },
    { expr: 'star', text: '有你在真好～', sound: 'えへっ♪', particles: 'hearts' },
  ],
  grumpy: [
    { expr: 'speechless', text: '...现在不想理你', sound: 'ふんっ' },
    { expr: 'angry', text: '哼，不要碰我', sound: 'むーっ！', particles: 'angry' },
    { expr: 'cry', text: '人家心情不好嘛...', sound: 'うぅ...' },
    { expr: 'gesture', text: '做什么啦...', sound: 'なに...' },
    { expr: 'smalleye', text: '...嗯', sound: 'はぁ...' },
  ],
  sleepy: [
    { expr: 'smalleye', text: '困了...别闹了', sound: 'ふあぁ...' },
    { expr: 'speechless', text: '都这么晚了...你也该睡了', sound: 'んー...' },
    { expr: 'grin', text: '打哈欠...你还不睡？', sound: 'ふぁ...' },
  ],
};

InteractionHandler.DOUBLE_CLICK = [
  { expr: 'star', text: 'わくわく！超开心！', sound: 'わーい！', particles: 'hearts' },
  { expr: 'waku', text: '哇——你好热情！', sound: 'きゃー！', particles: 'stars' },
  { expr: 'grin', text: '嘿嘿...人家会害羞的', sound: 'えへへ...', particles: 'hearts' },
  { expr: 'surprise', text: '啊！心跳加速了...', sound: 'どきどき...', particles: 'hearts' },
  { expr: 'star', text: '最喜欢这样了！', sound: 'やったー！', particles: 'confetti' },
  { expr: 'costume', text: 'じゃーん！看我変身！', sound: 'じゃーん！', particles: 'stars', motion: 'Scene1', idleDelay: 5000 },
  { expr: 'waku', text: '你是不是喜欢我！', sound: 'えっ！えへへ', particles: 'hearts' },
  { expr: 'grin', text: '被摸了两下...嘻嘻', sound: 'ふふ...えへへ' },
];

InteractionHandler.RAPID_CLICK = [
  { expr: 'angry', text: '够了够了！别戳了！', sound: 'もーっ！', particles: 'angry' },
  { expr: 'cry', text: '呜呜...你欺负我', sound: 'うぅぅ...', particles: 'tears' },
  { expr: 'shock', text: '哇你手速好快...', sound: 'きゃーっ！', particles: 'angry' },
  { expr: 'speechless', text: '...你是不是太无聊了', sound: 'はぁ...' },
  { expr: 'bigcry', text: '不要一直戳我啦！', sound: 'やだー！', particles: 'tears', motion: 'Scene3' },
];

InteractionHandler.DRAG_START = [
  { expr: 'surprise', text: '啊——你要带我去哪？', sound: 'わわわっ！' },
  { expr: 'shock', text: '哇哇哇！抓稳了！', sound: 'きゃー！' },
  { expr: 'waku', text: '出发～！', sound: 'しゅっぱーつ！' },
  { expr: 'surprise', text: '等等等等——！', sound: 'ちょっとー！' },
];

InteractionHandler.DRAG_DROP_GENTLE = [
  { expr: 'grin', text: '这里不错嘛～', sound: 'ふぅ' },
  { expr: 'surprise', text: '呼...到了吗？', sound: 'ふぅ...' },
  { expr: 'smalleye', text: '嗯...这里也行', sound: 'んー' },
  { expr: 'gesture', text: '到站了？', sound: 'うぃ' },
];

InteractionHandler.DRAG_DROP_ROUGH = [
  { expr: 'angry', text: '头好晕！你能不能温柔点！', sound: 'ぐるぐる...' },
  { expr: 'speechless', text: '...你是不是把我当球扔', sound: 'うぅ...' },
  { expr: 'shock', text: '呜...眼冒金星了', sound: 'めがまわる...' },
  { expr: 'cry', text: '好晕...你太粗暴了', sound: 'うぅ...ひどい' },
];
