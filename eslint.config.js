const prettier = require('eslint-config-prettier');

module.exports = [
  {
    files: ['**/*.js'],
    ignores: ['vendor/**', 'dist/**', 'node_modules/**'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        // Node.js
        require: 'readonly',
        module: 'readonly',
        exports: 'readonly',
        process: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        Buffer: 'readonly',
        URL: 'readonly',
        fetch: 'readonly',
        AbortController: 'readonly',
        // Browser (renderer)
        window: 'readonly',
        document: 'readonly',
        HTMLElement: 'readonly',
        MediaRecorder: 'readonly',
        // Electron / Node 18+
        PIXI: 'readonly',
        Blob: 'readonly',
        FormData: 'readonly',
      },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-undef': 'error',
      'no-const-assign': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-unreachable': 'warn',
      'eqeqeq': ['warn', 'smart'],
      'no-eval': 'error',
      'no-implied-eval': 'error',
    },
  },
  {
    files: ['renderer/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        // Browser APIs
        navigator: 'readonly',
        Audio: 'readonly',
        Blob: 'readonly',
        performance: 'readonly',
        requestAnimationFrame: 'readonly',
        cancelAnimationFrame: 'readonly',
        // i18n (loaded before all modules)
        i18n: 'readonly',
        // Renderer module globals (loaded via <script> tags)
        Live2DRenderer: 'writable',
        Bubble: 'writable',
        ParticleSystem: 'writable',
        TTSManager: 'writable',
        ParamAnimator: 'writable',
        MoodSystem: 'writable',
        SceneEngine: 'writable',
        InteractionHandler: 'writable',
        NotificationHandler: 'writable',
        AutonomousGaze: 'writable',
        StartupGreeting: 'writable',
        BehaviorChainEngine: 'writable',
      },
    },
  },
  {
    files: ['test/**/*.js'],
    languageOptions: {
      sourceType: 'module',
      globals: {
        describe: 'readonly',
        it: 'readonly',
        expect: 'readonly',
        vi: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly',
        // Renderer classes used in test files
        BehaviorChainEngine: 'readonly',
        InteractionHandler: 'readonly',
        MoodSystem: 'readonly',
      },
    },
  },
  {
    files: ['vitest.config.js', 'eslint.config.js'],
    languageOptions: {
      sourceType: 'module',
    },
  },
  prettier,
];
