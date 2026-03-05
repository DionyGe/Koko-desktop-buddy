// Main orchestrator — wires all modules together
// All logic lives in individual modules; this file only instantiates and connects them.

(function () {
  // Global error handlers — prevent silent crashes in renderer
  window.onerror = (msg, src, line, col, err) => {
    console.error(`[Renderer FATAL] ${msg} at ${src}:${line}:${col}`, err);
  };
  window.addEventListener('unhandledrejection', (e) => {
    console.error('[Renderer FATAL] Unhandled rejection:', e.reason);
  });

  const container = document.getElementById('live2d-container');
  const bubbleContainer = document.getElementById('bubble-container');

  // Core systems (no dependencies on each other)
  const renderer = new Live2DRenderer();
  const bubble = new Bubble(bubbleContainer);
  const particles = new ParticleSystem();
  const tts = new TTSManager();
  tts.setBubble(bubble);
  const mood = new MoodSystem();
  const soul = new SoulEngine();

  // Scene engine (depends on renderer, particles, mood)
  const scene = new SceneEngine(renderer, particles, mood, bubble);

  // Discovery system (standalone, loads persisted state via IPC)
  const discovery = new DiscoverySystem();
  discovery.load();

  // Hint system (progressive feature discovery via ambient bubbles)
  const hintSystem = new HintSystem(discovery);
  scene.setHintSystem(hintSystem);

  // Subsystems (depend on core + scene)
  const notify = new NotificationHandler(renderer, bubble, particles, tts, mood, scene);
  const interaction = new InteractionHandler(renderer, particles, tts, mood, scene, bubble);
  interaction.setDiscovery(discovery);
  const voice = new VoiceInput(renderer, bubble, tts, mood);
  const chat = new ChatController(renderer, bubble, tts, mood, scene);
  const greeting = new StartupGreeting(renderer, bubble, tts, mood, particles);

  // Wire voice transcription → chat send
  voice.setOnTranscription((text) => chat.fillInput(text));

  // Wire scene getter for sleep system
  greeting.setSceneGetter(() => scene.currentScene);

  // Initialize Live2D model with character config
  if (window.aniya && window.aniya.getCharacterConfig) {
    window.aniya.getCharacterConfig().then(charCfg => {
      window._characterName = charCfg.name || '阿尼亚';
      window._characterId = charCfg.id || 'anya';
      window._charProfile = charCfg.profile || {};
      // Update UI text with character name
      document.title = `${window._characterName} Companion`;
      const chatTitle = document.querySelector('.chat-title');
      if (chatTitle) chatTitle.textContent = window._characterName;
      const chatInput = document.getElementById('chat-input');
      if (chatInput) chatInput.placeholder = `跟 ${window._characterName} 说点什么...`;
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
      // Feed soul engine
      if (soul.isActive) soul.onSceneChanged(data.scene);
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
      // Pause soul engine during notification, resume after
      // Clear any previous resume timer to prevent early resume from overlapping notifications
      if (soul.isActive) {
        soul.pause();
        if (_soulResumeTimer) clearTimeout(_soulResumeTimer);
        _soulResumeTimer = setTimeout(() => {
          _soulResumeTimer = null;
          soul.resume();
        }, 5000);
      }
      lastInteractionTime = Date.now();
    });
  }
  if (window.aniya && window.aniya.onChatStream) {
    window.aniya.onChatStream((data) => chat.handleStreamChunk(data));
  }

  // Claude Code work state → expression weight overlay + ambient bubbles
  if (window.aniya && window.aniya.onClaudeStatus) {
    window.aniya.onClaudeStatus((data) => {
      mood.setClaudeStatus(data.status);
      scene.setClaudeStatus(data.status);
    });
  }

  // Onboarding complete → play special welcome greeting
  if (window.aniya && window.aniya.onOnboardingComplete) {
    window.aniya.onOnboardingComplete(() => {
      const name = window._characterName || '阿尼亚';
      const welcomeTexts = [
        `太好了！现在${name}可以陪你聊天啦！`,
        `设置完成！${name}好开心，快来跟我说话吧！`,
        `准备好了！右键点击${name}就可以聊天哦~`,
      ];
      const text = welcomeTexts[Math.floor(Math.random() * welcomeTexts.length)];
      renderer.setExpression('waku');
      bubble.show(text, 6000);
      tts.speak(text);
      if (mood) mood.adjust(+2);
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
  let _soulResumeTimer = null; // guard against overlapping pause/resume

  function _onUserInteraction() {
    lastInteractionTime = Date.now();
    resetSleep();
    if (soul.isActive) soul.onUserInteraction('interaction');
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

    const gaze = new AutonomousGaze(paramAnimator);

    // Connect autonomous gaze to render loop
    renderer.app.ticker.add(() => gaze.update(renderer.app.ticker.deltaMS));

    // ─── Soul Engine initialization ───
    soul.init({
      renderer, paramAnimator, bubble, mood,
      sceneEngine: scene, chainEngine, particles,
    });
    scene.setSoulEngineActive(true);
    mood.setSoulEngine(soul);

    // Mouse position tracking → soul engine proximity sensing
    if (window.aniya && window.aniya.onMousePosition) {
      window.aniya.onMousePosition((data) => {
        if (soul.isActive) soul.onMousePosition(data.x, data.y);
      });
    }

    // Cached affinity level (updated periodically)
    let cachedAffinityLevel = 1;
    if (window.aniya && window.aniya.getAffinityLevel) {
      window.aniya.getAffinityLevel().then(lvl => {
        cachedAffinityLevel = lvl;
        soul.setAffinityLevel(lvl);
      });
      setInterval(() => {
        window.aniya.getAffinityLevel().then(lvl => {
          cachedAffinityLevel = lvl;
          soul.setAffinityLevel(lvl);
        });
      }, 60000);
    }

    // Wire scene drift → behavior chain enable (only when soul engine is inactive)
    scene.onDrift((driftScene) => {
      if (soul.isActive) return; // soul engine manages chain timing via agency
      chainEngine.setContext({
        scene: driftScene,
        moodValue: mood.value,
        timeSinceInteraction: Date.now() - lastInteractionTime,
        hour: new Date().getHours(),
        affinityLevel: cachedAffinityLevel,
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

    chainEngine.onChainEnd((chainId, wasInterrupted) => {
      // Resume scene expression cycling
      scene.startSceneCycle(scene.currentScene);
      // Record behavior chain completion as episode
      if (window.aniya && window.aniya.recordBehaviorChain) {
        window.aniya.recordBehaviorChain({ chainId: chainId || 'unknown', wasInterrupted: !!wasInterrupted });
      }
    });

    // Update chain context periodically (only when soul engine is inactive)
    setInterval(() => {
      if (soul.isActive) return; // soul engine manages chain context
      if (chainEngine.isRunning || !chainEngine._enabled) return;
      chainEngine.setContext({
        scene: scene.currentScene,
        moodValue: mood.value,
        timeSinceInteraction: Date.now() - lastInteractionTime,
        hour: new Date().getHours(),
        affinityLevel: cachedAffinityLevel,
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

    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (!_isOverCharacter(e)) return;
      chainEngine.interrupt('click');
      _onUserInteraction();
      // First-time right-click: play discovery reaction, then open chat after delay
      if (interaction.handleRightClickDiscovery()) {
        setTimeout(() => chat.toggle(), 2500);
        return;
      }
      chat.toggle();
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
        const chatOpen = document.getElementById('chat-panel')?.classList.contains('visible');
        if (!chatOpen && !bubble.hasAction) window.aniya.setMousePassthrough(!over);
      }
    });

    canvas.addEventListener('mouseleave', () => {
      if (!dragging) {
        mouseInWindow = false;
        paramAnimator.resume();
        gaze.activate();
      }

      const chatOpen = document.getElementById('chat-panel')?.classList.contains('visible');
      if (!chatOpen && !bubble.hasAction && window.aniya && window.aniya.setMousePassthrough) {
        window.aniya.setMousePassthrough(true);
      }
    });

    // --- Mood persistence: restore + tier reactions + periodic save (SC3) ---
    mood.onTierChanged = (oldTier, newTier) => {
      console.log(`[Mood] Tier changed: ${oldTier} → ${newTier}`);
      if (newTier === 'happy' && oldTier !== 'happy') {
        renderer.transitionExpression('star');
        particles.emit('stars', 5);
        bubble.show('心情好好呀！wakuwaku~', 4000);
        renderer.squish('medium');
      } else if (newTier === 'grumpy' && oldTier !== 'grumpy') {
        renderer.transitionExpression('speechless');
        bubble.show('哼...有点不开心', 3000);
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
      // Persist soul state alongside mood
      if (window.aniya && window.aniya.saveSoulState && soul.isActive) {
        window.aniya.saveSoulState(soul.serialize());
      }
    }, 60000);

    // Restore soul state
    if (window.aniya && window.aniya.getSoulState) {
      window.aniya.getSoulState().then(saved => {
        if (saved) soul.restore(saved);
      });
    }

    // --- Startup ---
    greeting.play();
    greeting.resetSleepTimer();
    setTimeout(() => {
      scene.startSceneCycle(scene.currentScene);
      soul.start();
    }, 5000);

    // --- Daily diary: show after startup greeting (SC2) ---
    if (window.aniya && window.aniya.getDailySummary) {
      setTimeout(async () => {
        try {
          const diaryText = await window.aniya.getDailySummary();
          if (diaryText) {
            bubble.show(diaryText, 8000);
            console.log(`[App] Daily diary: ${diaryText}`);
          }
        } catch (e) {
          console.error('[App] Daily diary failed:', e);
        }
      }, 8000);
    }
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

  // Cleanup on window unload — stop soul engine tick loop
  window.addEventListener('beforeunload', () => {
    soul.stop();
  });

  // Chat panel events (DOMContentLoaded)
  document.addEventListener('DOMContentLoaded', () => {
    chat.bindEvents();
    voice.bindButton();

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const panel = document.getElementById('chat-panel');
        if (panel && panel.classList.contains('visible')) {
          chat.toggle();
        }
      }
    });
  });
})();
