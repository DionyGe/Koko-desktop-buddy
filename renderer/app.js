// Main orchestrator — wires all modules together
// All logic lives in individual modules; this file only instantiates and connects them.

(async function () {
  // Global error handlers — prevent silent crashes in renderer
  window.onerror = (msg, src, line, col, err) => {
    console.error(`[Renderer FATAL] ${msg} at ${src}:${line}:${col}`, err);
  };
  window.addEventListener('unhandledrejection', (e) => {
    console.error('[Renderer FATAL] Unhandled rejection:', e.reason);
  });

  // Initialize i18n before anything else
  if (window.i18n) {
    const lang = (window.aniya && window.aniya.getLanguage) ? await window.aniya.getLanguage() : 'en';
    await window.i18n.init(lang);
  }

  const container = document.getElementById('live2d-container');
  const bubbleContainer = document.getElementById('bubble-container');

  // Core systems (no dependencies on each other)
  const renderer = new Live2DRenderer();
  const bubble = new Bubble(bubbleContainer);
  const particles = new ParticleSystem();
  const tts = new TTSManager();
  tts.setBubble(bubble);
  const mood = new MoodSystem();

  // Scene engine (depends on renderer, particles, mood)
  const scene = new SceneEngine(renderer, particles, mood, bubble);

  // Subsystems (depend on core + scene)
  const notify = new NotificationHandler(renderer, bubble, particles, tts, mood, scene);
  const interaction = new InteractionHandler(renderer, particles, tts, mood, scene, bubble);
  const greeting = new StartupGreeting(renderer, bubble, tts, mood, particles);

  // Wire scene getter for sleep system
  greeting.setSceneGetter(() => scene.currentScene);

  // Initialize Live2D model with character config
  if (window.aniya && window.aniya.getCharacterConfig) {
    window.aniya.getCharacterConfig().then(charCfg => {
      window._characterName = charCfg.name || i18n.t('app.defaultName');
      window._characterId = charCfg.id || 'anya';
      window._charProfile = charCfg.profile || {};
      // Update UI text with character name
      document.title = `${window._characterName} Companion`;
      renderer.init(container, charCfg.modelPath, charCfg.hideZzzPart);
    }).catch(() => {
      renderer.init(container);
    });
  } else {
    renderer.init(container);
  }

  // IPC listeners — registered immediately so no messages are missed,
  // but handlers guard against uninitialized state internally
  // Reference to chainEngine — set in renderer.onReady
  let chainEngine = null;

  if (window.aniya && window.aniya.onSceneChanged) {
    window.aniya.onSceneChanged((data) => {
      // Buffer scene changes until renderer is ready
      if (!renderer.ready) {
        renderer.onReady(() => scene.onSceneChanged(data));
      } else {
        scene.onSceneChanged(data);
      }
      // Scene change resets drift phase → disable behavior chains
      if (chainEngine) chainEngine.disable();
    });
  }

  if (window.aniya && window.aniya.onNotify) {
    window.aniya.onNotify((data) => {
      // Special: force-trigger a specific behavior chain
      if (data.event === 'trigger-chain' && data.text && chainEngine) {
        chainEngine.triggerChain(data.text);
        return;
      }
      notify.handle(data);
      // Notifications interrupt behavior chains and reset interaction timer
      if (chainEngine) chainEngine.interrupt('notification');
      lastInteractionTime = Date.now();
    });
  }

  // Claude Code work state → expression weight overlay + ambient bubbles
  if (window.aniya && window.aniya.onClaudeStatus) {
    window.aniya.onClaudeStatus((data) => {
      mood.setClaudeStatus(data.status);
      scene.setClaudeStatus(data.status, data.isUserWatching, data.context);
    });
  }

  // Agent API: direct expression/bubble/particle control (from MCP, OpenClaw, or HTTP)
  if (window.aniya && window.aniya.onAgentExpress) {
    window.aniya.onAgentExpress((data) => {
      if (renderer.isAsleep) renderer.wake();
      if (renderer.isCostumed) renderer.exitCostume();
      if (data.expression) renderer.setExpression(data.expression);
      if (data.bubble) bubble.show(data.bubble, 5000);
      if (data.particle) particles.emit(data.particle);
      // Positive expressions nudge mood up, negative ones down
      const expr = data.expression;
      if (['waku', 'star', 'grin'].includes(expr)) mood.adjust(+0.5);
      else if (['cry', 'bigcry', 'angry', 'shock'].includes(expr)) mood.adjust(-0.3);
      scene.scheduleReturn(5000);
    });
  }

  // Helper: reset sleep timer (passed as callback to interaction handlers)
  const resetSleep = () => greeting.resetSleepTimer();

  // Drag state (spans canvas + window events, so lives here)
  let dragging = false;
  let dragMoved = false;
  let dragReacted = false;
  let dragDistance = 0;
  let lastMouseX = 0;
  let lastMouseY = 0;

  function _isOverCharacter(e) {
    const canvas = renderer.getCanvas();
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    return renderer.isPointOverCharacter(x, y);
  }

  // Track last interaction time for behavior chain context
  let lastInteractionTime = Date.now();
  let mouseInWindow = true; // assume mouse starts in window

  function _onUserInteraction() {
    lastInteractionTime = Date.now();
    resetSleep();
  }

  // On Live2D ready: wire canvas events, play greeting, start timers
  renderer.onReady(() => {
    particles.init(renderer.app);

    const canvas = renderer.getCanvas();
    if (!canvas) return;

    // --- New systems (depend on loaded model) ---
    const paramAnimator = new ParamAnimator(renderer.model);
    interaction.setParamAnimator(paramAnimator);
    scene.setParamAnimator(paramAnimator);

    chainEngine = new BehaviorChainEngine(paramAnimator, renderer, bubble, tts, mood);
    chainEngine.register(BehaviorChainEngine.DOZING_CHAIN);
    chainEngine.register(BehaviorChainEngine.CURIOUS_CHAIN);
    chainEngine.register(BehaviorChainEngine.STRETCHING_CHAIN);
    chainEngine.register(BehaviorChainEngine.BORED_CHAIN);
    chainEngine.register(BehaviorChainEngine.HUMMING_CHAIN);
    chainEngine.register(BehaviorChainEngine.SLEEPY_DROOL_CHAIN);
    chainEngine.register(BehaviorChainEngine.ACTIVE_AFFECTION_CHAIN);
    chainEngine.register(BehaviorChainEngine.MISSING_YOU_CHAIN);
    chainEngine.register(BehaviorChainEngine.SECRET_SHARING_CHAIN);
    chainEngine.register(BehaviorChainEngine.SECRET_DANCE_CHAIN);
    chainEngine.register(BehaviorChainEngine.DAYDREAM_CHAIN);
    chainEngine.register(BehaviorChainEngine.AIR_DOODLE_CHAIN);
    chainEngine.register(BehaviorChainEngine.FOCUSED_READING_CHAIN);
    chainEngine.register(BehaviorChainEngine.STUDY_EUREKA_CHAIN);
    chainEngine.register(BehaviorChainEngine.STUDY_FATIGUE_CHAIN);

    const gaze = new AutonomousGaze(paramAnimator);

    // Connect autonomous gaze to render loop
    renderer.app.ticker.add(() => gaze.update(renderer.app.ticker.deltaMS));

    // Wire scene drift → behavior chain enable
    scene.onDrift((driftScene) => {
      chainEngine.setContext({
        scene: driftScene,
        moodValue: mood.value,
        timeSinceInteraction: Date.now() - lastInteractionTime,
        hour: new Date().getHours(),
      });
      chainEngine.enable();
    });

    // Wire chain callbacks
    chainEngine.onSleep(() => {
      // Dozing chain ended in sleep → trigger sleep system
      renderer.transitionExpression('sleep');
      console.log('[App] Behavior chain → character fell asleep');
    });

    chainEngine.onChainStart(() => {
      // Pause scene expression cycling while chain runs
      clearTimeout(scene._sceneTimer);
    });

    // Rare chain IDs that get "special moment" treatment
    const RARE_CHAINS = ['secret-dance', 'daydream', 'air-doodle'];

    chainEngine.onChainEnd((chainId, wasInterrupted) => {
      // Resume scene expression cycling
      scene.startSceneCycle(scene.currentScene);
      // Rare chain completed naturally → special moment particles
      if (!wasInterrupted && RARE_CHAINS.includes(chainId)) {
        setTimeout(() => {
          particles.emit('stars', 3);
          const text = i18n.t('scene.rareChainEnd');
          bubble.show(text, 3500, null, 'rare');
        }, 800);
      }
    });

    // Update chain context periodically
    setInterval(() => {
      if (chainEngine.isRunning || !chainEngine._enabled) return;
      chainEngine.setContext({
        scene: scene.currentScene,
        moodValue: mood.value,
        timeSinceInteraction: Date.now() - lastInteractionTime,
        hour: new Date().getHours(),
      });
    }, 30000);

    // --- Canvas events ---

    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 2) return;
      if (_isOverCharacter(e)) {
        dragging = true;
        dragMoved = false;
        dragReacted = false;
        dragDistance = 0;
        lastMouseX = e.screenX;
        lastMouseY = e.screenY;
        if (window.aniya) window.aniya.setMousePassthrough(false);
        interaction.startLongPressTimer(resetSleep);
      }
    });

    canvas.addEventListener('mouseup', (e) => {
      if (e.button === 2) return;
      if (dragging && !dragMoved && _isOverCharacter(e)) {
        // If a behavior chain is running, interrupt it (plays its own reaction)
        // Otherwise, play normal click reaction
        if (chainEngine.isRunning) {
          chainEngine.interrupt('click');
        } else {
          interaction.handleClick(resetSleep);
        }
        _onUserInteraction();
      } else if (dragging && dragMoved) {
        if (chainEngine.isRunning) {
          chainEngine.interrupt('drag');
        }
        interaction.handleDragEnd(dragDistance, resetSleep);
        _onUserInteraction();
        dragMoved = false;
      }
      interaction.cancelLongPressTimer();
      dragging = false;
    });

    // --- Context menu (right-click popup) ---
    const ctxMenu = document.getElementById('context-menu');

    function _buildContextMenu() {
      ctxMenu.innerHTML = '';
      const peanutDisabled = interaction._peanutCooldown || renderer.isCostumed || renderer.isAsleep;
      const items = [
        {
          icon: '\u{1F95C}',
          label: i18n.t('app.contextMenu.feedPeanut'),
          action: () => {
            interaction.feedPeanut(resetSleep);
          },
          disabled: peanutDisabled,
        },
      ];
      for (const item of items) {
        const el = document.createElement('div');
        el.className = 'ctx-item';
        if (item.disabled) el.classList.add('ctx-disabled');
        el.innerHTML = `<span class="ctx-icon">${item.icon}</span><span>${item.label}</span>`;
        if (!item.disabled) {
          el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            _hideContextMenu();
            item.action();
          });
        }
        ctxMenu.appendChild(el);
      }
    }

    function _showContextMenu(x, y) {
      _buildContextMenu();
      // Position at mouse, clamped to window bounds
      const menuW = 140; // approximate; CSS min-width 120 + padding
      const menuH = 110;
      const clampedX = Math.min(x, window.innerWidth - menuW);
      const clampedY = Math.min(y, window.innerHeight - menuH);
      ctxMenu.style.left = clampedX + 'px';
      ctxMenu.style.top = clampedY + 'px';
      ctxMenu.classList.add('visible');
      if (window.aniya) window.aniya.setMousePassthrough(false);
    }

    function _hideContextMenu() {
      if (!ctxMenu.classList.contains('visible')) return;
      ctxMenu.classList.remove('visible');
      if (window.aniya) window.aniya.setMousePassthrough(true);
    }

    // Dismiss context menu on click-outside
    window.addEventListener('mousedown', (e) => {
      if (ctxMenu.classList.contains('visible') && !ctxMenu.contains(e.target)) {
        _hideContextMenu();
      }
    });

    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (!_isOverCharacter(e)) return;
      chainEngine.interrupt('click');
      _onUserInteraction();
      // Hide context menu if already visible (toggle behavior)
      if (ctxMenu.classList.contains('visible')) {
        _hideContextMenu();
        return;
      }
      _showContextMenu(e.clientX, e.clientY);
    });

    canvas.addEventListener('mousemove', (e) => {
      if (dragging) return;

      // Track mouse presence for PA/Gaze
      if (!mouseInWindow) {
        mouseInWindow = true;
        paramAnimator.pause();
        const caught = gaze.deactivate();
        if (caught) {
          // Caught sneaking → apply expression + bubble
          const cr = AutonomousGaze.CAUGHT_REACTION;
          renderer.setExpression(cr.expression);
          if (Math.random() < cr.bubble.probability) {
            bubble.show(cr.bubble.text, 3000);
          }
        }
      }

      const over = _isOverCharacter(e);
      if (window.aniya && window.aniya.setMousePassthrough) {
        const menuOpen = ctxMenu.classList.contains('visible');
        if (!menuOpen && !bubble.hasAction) window.aniya.setMousePassthrough(!over);
      }
    });

    canvas.addEventListener('mouseleave', () => {
      if (!dragging) {
        mouseInWindow = false;
        paramAnimator.resume();
        gaze.activate();
      }

      const menuOpen = ctxMenu.classList.contains('visible');
      if (!menuOpen && !bubble.hasAction && window.aniya && window.aniya.setMousePassthrough) {
        window.aniya.setMousePassthrough(true);
      }
    });

    // --- Mood persistence: restore + tier reactions + periodic save ---
    mood.onTierChanged = (oldTier, newTier) => {
      console.log(`[Mood] Tier changed: ${oldTier} → ${newTier}`);
      if (newTier === 'happy' && oldTier !== 'happy') {
        renderer.transitionExpression('star');
        particles.emit('stars', 5);
        bubble.show(i18n.t('app.mood.happy'), 4000);
        renderer.squish('medium');
      } else if (newTier === 'grumpy' && oldTier !== 'grumpy') {
        renderer.transitionExpression('speechless');
        bubble.show(i18n.t('app.mood.grumpy'), 3000);
      }
    };

    if (window.aniya && window.aniya.getLastMood) {
      window.aniya.getLastMood().then(saved => {
        if (saved) {
          mood.restore(saved);
          console.log(`[App] Restored mood: ${saved.value} → ${mood.value} (50% decay)`);
        }
      });
    }

    setInterval(() => {
      if (window.aniya && window.aniya.saveMood) {
        window.aniya.saveMood(mood.serialize());
      }
    }, 60000);

    // --- Startup ---
    greeting.play();
    greeting.resetSleepTimer();
    setTimeout(() => {
      scene.startSceneCycle(scene.currentScene);
    }, 5000);
  });

  // Window-level drag events
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const deltaX = e.screenX - lastMouseX;
    const deltaY = e.screenY - lastMouseY;
    if (Math.abs(deltaX) > 2 || Math.abs(deltaY) > 2) {
      dragMoved = true;
      dragDistance += Math.abs(deltaX) + Math.abs(deltaY);

      if (!dragReacted) {
        dragReacted = true;
        interaction.cancelLongPressTimer();
        interaction.handleDragStart(resetSleep);
      }

      if (dragDistance > 200 && renderer.currentExpression !== 'shock') {
        renderer.setExpression('shock');
      }
    }
    lastMouseX = e.screenX;
    lastMouseY = e.screenY;
    if (window.aniya && window.aniya.moveWindow) {
      window.aniya.moveWindow(deltaX, deltaY);
    }
  });

  window.addEventListener('mouseup', () => {
    if (dragging && dragMoved) {
      interaction.handleDragEnd(dragDistance, resetSleep);
    }
    dragging = false;
  });

})();
