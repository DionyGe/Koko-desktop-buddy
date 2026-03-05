#!/usr/bin/env node
// Build script — transforms aniya-companion source into koko-desktop-buddy
// Usage:
//   node scripts/build-koko.js              → packages .app/.dmg/.zip
//   node scripts/build-koko.js --source     → exports clean source to dist/koko-source/

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const SOURCE_ONLY = process.argv.includes('--source');

// Directories/files to exclude from copy
const EXCLUDE = new Set([
  'node_modules', '.git', '.env', 'dist', 'out',
  '.DS_Store', '.claude', 'scripts', 'STATUS.md', 'CHANGELOG.md',
  'PRD.md', 'plan.md', 'CLAUDE.md', 'OPENSOURCE-PLAN.md',
  'features.html', 'notify.sh', 'package-lock.json',
]);

// Individual files to exclude
const EXCLUDE_FILES = new Set([
  'characters/anya.js',   // Spy×Family IP — not distributable
  'prompts/aniya.md',     // Spy×Family character prompt
]);

// Directories to exclude entirely (deep paths — checked against relPath from ROOT)
const EXCLUDE_DIRS = [
  path.join('assets', 'live2d', 'ANIYA-walk'),
  path.join('renderer', 'assets', 'live2d', 'ANIYA-walk'),
  path.join('assets', 'sprites'),
];

// Text replacements applied to .js and .html files
const TEXT_REPLACEMENTS = [
  // IPC namespace
  [/window\.aniya\b/g, 'window.koko'],
  [/aniyaDashboard/g, 'kokoDashboard'],
  [/chatWithAnya/g, 'chatWithKoko'],
  [/'aniya'/g, "'koko'"],  // contextBridge key in preload.js
  // Config/data file names
  [/\.aniya-config\.json/g, '.koko-config.json'],
  [/\.aniya-position\.json/g, '.koko-position.json'],
  [/\.aniya-memory\.json/g, '.koko-memory.json'],
  [/\.aniya-episodes\.json/g, '.koko-episodes.json'],
  [/\.aniya-chat-history\.json/g, '.koko-chat-history.json'],
  // TTS temp file prefix
  [/aniya-tts-/g, 'koko-tts-'],
  // Debug flag
  [/__ANIYA_DEBUG/g, '__KOKO_DEBUG'],
  // Internal identifiers
  [/aniya-companion/g, 'koko-desktop-buddy'],
  [/aniya-code/g, 'koko-code'],
  [/\/aniya\/i/g, '/koko/i'],  // regex literal in context-brain.js
  // UI text / comments (English)
  [/Aniya Companion/g, 'Koko Companion'],
  [/Anya Forger/g, 'Koko'],
  [/Spy x Family/g, 'your desktop'],
  [/\bAniya\b/g, 'Koko'],
  [/\bAnya\b/g, 'Koko'],
  [/\banya\b/g, 'koko'],  // lowercase in CSS classes, identifiers
  [/\baniya\b/g, 'koko'],  // "aniya" standalone (filenames in docs, CSS classes)
  // Chinese character name (dialogue + comments)
  [/阿尼亚|阿尼娅/g, '可可'],
  // Japanese character name
  [/アーニャ/g, '可可'],
  // Anya-specific traits → generic equivalents
  [/花生服/g, '特别造型'],
  [/花生/g, '点心'],
  // Fish Audio model ID fallback → empty (users configure their own)
  [/c3c5599aec5c45e1a4c826baae1e08f8/g, ''],
  // Model path: ANIYA-walk → hiyori default
  [/assets\/live2d\/ANIYA-walk\/ANIYA-walk\/ANIYA\.model3\.json/g, 'assets/live2d/hiyori_free_t08.model3.json'],
  [/ANIYA-walk/g, 'your-model'],  // any remaining ANIYA-walk references in docs
];

// File extensions to transform
const TRANSFORM_EXTS = new Set(['.js', '.html', '.md', '.json', '.css', '.sh']);
// Dotfiles with no extension that should also be transformed
const TRANSFORM_NAMES = new Set(['.gitignore', '.editorconfig', '.env.example']);

// Package.json for koko build
const KOKO_PACKAGE = {
  name: 'koko-desktop-buddy',
  version: '0.1.0',
  description: 'Koko - your AI desktop companion with Live2D, TTS, and context-aware reactions',
  main: 'main.js',
  private: true,
  scripts: {
    start: 'electron .',
  },
  engines: {
    node: '>=18.0.0',
  },
  keywords: [
    'desktop-pet', 'live2d', 'electron', 'ai-companion', 'tts', 'macos',
  ],
  author: 'Diony',
  license: 'MIT',
  devDependencies: {},  // electron bundled by electron-builder or installed by user
  repository: {
    type: 'git',
    url: 'https://github.com/diony-dev/koko-desktop-buddy',
  },
  homepage: 'https://github.com/diony-dev/koko-desktop-buddy#readme',
  bugs: {
    url: 'https://github.com/diony-dev/koko-desktop-buddy/issues',
  },
};

// electron-builder config (only used for --app mode)
const BUILDER_CONFIG = {
  appId: 'com.koko.desktop-buddy',
  productName: 'Koko Desktop Buddy',
  directories: { output: DIST_DIR },
  mac: {
    target: ['dmg', 'zip'],
    category: 'public.app-category.entertainment',
  },
  asar: true,
  files: [
    '**/*',
    '!.env', '!.env.*',
    '!scripts/**',
  ],
};

// ─── Helpers ─────────────────────────────────────────────

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  const basename = path.basename(src);
  const relPath = path.relative(ROOT, src);

  if (EXCLUDE.has(basename)) return;
  if (EXCLUDE_FILES.has(relPath)) return;
  if (EXCLUDE_DIRS.some(d => relPath.startsWith(d))) return;

  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const child of fs.readdirSync(src)) {
      copyRecursive(path.join(src, child), path.join(dest, child));
    }
  } else {
    fs.copyFileSync(src, dest);
  }
}

function transformFile(filePath) {
  const ext = path.extname(filePath);
  const basename = path.basename(filePath);
  if (!TRANSFORM_EXTS.has(ext) && !TRANSFORM_NAMES.has(basename)) return;

  let content = fs.readFileSync(filePath, 'utf-8');
  let changed = false;

  for (const [pattern, replacement] of TEXT_REPLACEMENTS) {
    const newContent = content.replace(pattern, replacement);
    if (newContent !== content) {
      content = newContent;
      changed = true;
    }
  }

  if (changed) {
    fs.writeFileSync(filePath, content);
  }
}

function walkAndTransform(dir) {
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      if (entry === 'node_modules' || entry === 'vendor') continue;
      walkAndTransform(full);
    } else {
      transformFile(full);
    }
  }
}

// ─── Source Export Mode ──────────────────────────────────

function exportSource() {
  const outDir = path.join(DIST_DIR, 'koko-source');

  console.log('=== Koko Source Export ===\n');

  // 1. Clean previous export
  if (fs.existsSync(outDir)) {
    fs.rmSync(outDir, { recursive: true });
  }
  fs.mkdirSync(outDir, { recursive: true });
  console.log(`[1/5] Output dir: ${outDir}`);

  // 2. Copy source files
  console.log('[2/5] Copying source files...');
  copyRecursive(ROOT, outDir);

  // 3. Apply text replacements
  console.log('[3/5] Applying koko branding replacements...');
  walkAndTransform(outDir);

  // 4. Write koko package.json (with electron as devDep for npm start)
  console.log('[4/5] Writing koko package.json...');
  const sourcePackage = {
    ...KOKO_PACKAGE,
    private: false,
    devDependencies: {
      electron: '^40.0.0',
    },
  };
  fs.writeFileSync(
    path.join(outDir, 'package.json'),
    JSON.stringify(sourcePackage, null, 2) + '\n'
  );

  // 5. Transform .env.example
  const envExample = path.join(outDir, '.env.example');
  if (fs.existsSync(envExample)) {
    let envContent = fs.readFileSync(envExample, 'utf-8');
    envContent = envContent
      .replace(/Aniya|aniya/g, 'Koko')
      .replace(/Anya/g, 'Koko');
    fs.writeFileSync(envExample, envContent);
  }

  console.log(`\n=== Source export complete! ===`);
  console.log(`Output: ${outDir}/`);
  console.log(`\nNext steps:`);
  console.log(`  cd ${outDir}`);
  console.log(`  npm install && npm start`);
  return outDir;
}

// ─── App Build Mode ─────────────────────────────────────

function buildApp() {
  const buildDir = path.join(os.tmpdir(), `koko-build-${Date.now()}`);

  console.log('=== Koko Build Script ===\n');

  // 1. Clean previous build
  if (fs.existsSync(buildDir)) {
    fs.rmSync(buildDir, { recursive: true });
  }
  fs.mkdirSync(buildDir, { recursive: true });
  console.log(`[1/6] Build dir: ${buildDir}`);

  // 2. Copy source files
  console.log('[2/6] Copying source files...');
  copyRecursive(ROOT, buildDir);

  // 3. Apply text replacements
  console.log('[3/6] Applying koko branding replacements...');
  walkAndTransform(buildDir);

  // 4. Write koko package.json
  console.log('[4/6] Writing koko package.json...');
  fs.writeFileSync(
    path.join(buildDir, 'package.json'),
    JSON.stringify(KOKO_PACKAGE, null, 2)
  );

  // Write builder config
  const configPath = path.join(buildDir, 'electron-builder.json');
  fs.writeFileSync(configPath, JSON.stringify(BUILDER_CONFIG, null, 2));

  // 5. Install dependencies
  console.log('[5/6] Installing production dependencies...');
  execSync('npm install electron --save-dev', {
    cwd: buildDir,
    stdio: 'pipe',
  });

  // 6. Run electron-builder
  console.log('[6/6] Building app with electron-builder...');
  fs.mkdirSync(DIST_DIR, { recursive: true });

  const builderBin = path.join(ROOT, 'node_modules', '.bin', 'electron-builder');
  execSync(`"${builderBin}" --mac --config "${configPath}"`, {
    cwd: buildDir,
    stdio: 'inherit',
    env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
  });

  // 7. Clean up
  console.log('\nCleaning up build directory...');
  fs.rmSync(buildDir, { recursive: true, force: true });

  console.log(`\n=== Build complete! ===`);
  console.log(`Output: ${DIST_DIR}/`);
}

// ─── Main ────────────────────────────────────────────────

try {
  if (SOURCE_ONLY) {
    exportSource();
  } else {
    buildApp();
  }
} catch (err) {
  console.error('\nBuild failed:', err.message);
  process.exit(1);
}
