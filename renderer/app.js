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
  const mood = new MoodSystem();

  // Scene engine (depends on renderer, particles, mood)
  const scene = new SceneEngine(renderer, particles, mood, bubble);

  // Subsystems (depend on core + scene)
  const notify = new NotificationHandler(renderer, bubble, particles, tts, mood, scene);
  const interaction = new InteractionHandler(renderer, particles, tts, mood, scene, bubble);
  const voice = new VoiceInput(renderer, bubble, tts, mood);
  const chat = new ChatController(renderer, bubble, tts, mood, scene);
  const greeting = new StartupGreeting(renderer, bubble, tts, mood, particles);

  // Wire voice transcription → chat send
  voice.setOnTranscription((text) => chat.send(text));

  // Wire scene getter for sleep system
  greeting.setSceneGetter(() => scene.currentScene);

  // Initialize Live2D model
  renderer.init(container);

  // IPC listeners — registered immediately so no messages are missed,
  // but handlers guard against uninitialized state internally
  if (window.aniya && window.aniya.onSceneChanged) {
    window.aniya.onSceneChanged((data) => {
      // Buffer scene changes until renderer is ready
      if (!renderer.ready) {
        renderer.onReady(() => scene.onSceneChanged(data));
      } else {
        scene.onSceneChanged(data);
      }
    });
  }
  if (window.aniya && window.aniya.onNotify) {
    window.aniya.onNotify((data) => notify.handle(data));
  }
  if (window.aniya && window.aniya.onChatStream) {
    window.aniya.onChatStream((data) => chat.handleStreamChunk(data));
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

  // On Live2D ready: wire canvas events, play greeting, start timers
  renderer.onReady(() => {
    particles.init(renderer.app);

    const canvas = renderer.getCanvas();
    if (!canvas) return;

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
      }
    });

    canvas.addEventListener('mouseup', (e) => {
      if (e.button === 2) return;
      if (dragging && !dragMoved && _isOverCharacter(e)) {
        interaction.handleClick(resetSleep);
      } else if (dragging && dragMoved) {
        interaction.handleDragEnd(dragDistance, resetSleep);
        dragMoved = false;
      }
      dragging = false;
    });

    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (!_isOverCharacter(e)) return;
      chat.toggle();
    });

    canvas.addEventListener('mousemove', (e) => {
      if (dragging) return;
      const over = _isOverCharacter(e);
      if (window.aniya && window.aniya.setMousePassthrough) {
        const chatOpen = document.getElementById('chat-panel')?.classList.contains('visible');
        if (!chatOpen && !bubble.hasAction) window.aniya.setMousePassthrough(!over);
      }
    });

    canvas.addEventListener('mouseleave', () => {
      const chatOpen = document.getElementById('chat-panel')?.classList.contains('visible');
      if (!chatOpen && !bubble.hasAction && window.aniya && window.aniya.setMousePassthrough) {
        window.aniya.setMousePassthrough(true);
      }
    });

    // Startup
    greeting.play();
    greeting.resetSleepTimer();
    setTimeout(() => scene.startSceneCycle(scene.currentScene), 5000);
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
