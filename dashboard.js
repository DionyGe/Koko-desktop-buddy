// Dashboard renderer — Profile + Settings tabs
// Communicates with main process via window.aniyaDashboard (preload-dashboard.js)

const api = window.aniyaDashboard;

// ─── Tab switching ───
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.add('hidden'));
    tab.classList.add('active');
    document.getElementById(`${tab.dataset.tab}-tab`).classList.remove('hidden');
  });
});

// Close button
document.getElementById('close-btn').addEventListener('click', () => {
  api.closeWindow();
});

// ─── Profile Tab ───

const MOOD_LABELS = {
  '-2': '很难过',
  '-1': '有点低落',
  '0': '普通',
  '1': '开心',
  '2': '超开心',
};

const SCENE_LABELS = {
  idle: '空闲',
  working: '工作中',
  working_music: '边听音乐边工作',
  browsing: '上网',
  gaming: '游戏中',
  music: '听音乐',
  chatting: '聊天中',
  video: '看视频',
};

function renderHearts(level) {
  const el = document.getElementById('hearts-display');
  let html = '';
  for (let i = 1; i <= 10; i++) {
    if (i <= level) {
      html += '<span style="color:#e8739a">&#10084;</span>';
    } else {
      html += '<span style="color:#ddd">&#10084;</span>';
    }
  }
  el.innerHTML = html;
}

function renderProfile(data) {
  if (!data) return;
  const { affinity, mood, scene, taskProgress, discoveries } = data;

  // Affinity
  if (affinity) {
    renderHearts(affinity.level);
    document.getElementById('level-number').textContent = `Lv.${affinity.level}`;
    document.getElementById('level-title').textContent = affinity.title;

    const pct = affinity.level >= 10 ? 100 : Math.round(affinity.xpProgress * 100);
    document.getElementById('xp-bar').style.width = `${pct}%`;
    document.getElementById('xp-text').textContent = affinity.level >= 10
      ? 'MAX' : `${affinity.xp} / ${affinity.xpToNext}`;

    document.getElementById('streak-info').textContent = affinity.streak > 1
      ? `连续登录 ${affinity.streak} 天` : '';

    // Today stats
    const todayXp = affinity.todayXp || {};
    document.getElementById('stat-interactions').textContent = todayXp.interaction || 0;
    document.getElementById('stat-time').textContent = todayXp.online || 0;
    document.getElementById('stat-chat').textContent = todayXp.chat || 0;
  }

  // Mood
  if (mood !== undefined && mood !== null) {
    const tier = typeof mood === 'object' ? mood.tier : Math.round(mood);
    document.getElementById('mood-value').textContent = MOOD_LABELS[String(tier)] || '普通';
  }

  // Scene
  if (scene) {
    document.getElementById('scene-value').textContent = SCENE_LABELS[scene] || scene;
  }

  // Task progress
  if (taskProgress && taskProgress.total > 0) {
    document.getElementById('task-value').textContent = `${taskProgress.done}/${taskProgress.total}`;
  }

  // Discoveries
  if (discoveries !== undefined) {
    const total = 6;
    const found = typeof discoveries === 'number' ? discoveries :
      (discoveries && typeof discoveries === 'object' ? Object.keys(discoveries).filter(k => discoveries[k]).length : 0);
    document.getElementById('discovery-bar').style.width = `${(found / total) * 100}%`;
    document.getElementById('discovery-text').textContent = `${found} / ${total}`;
  }
}

// ─── Settings Tab ───

function renderSettings(configData) {
  if (!configData) return;
  const { all, groups } = configData;

  // Group items by their group
  const grouped = {};
  for (const [key, item] of Object.entries(all)) {
    const group = item.group || 'other';
    if (!grouped[group]) grouped[group] = [];
    grouped[group].push({ key, ...item });
  }

  // Sort groups by order
  const sortedGroups = Object.entries(grouped)
    .sort((a, b) => {
      const orderA = groups[a[0]]?.order ?? 99;
      const orderB = groups[b[0]]?.order ?? 99;
      return orderA - orderB;
    });

  const container = document.getElementById('settings-groups');
  container.innerHTML = '';

  for (const [groupKey, items] of sortedGroups) {
    const groupMeta = groups[groupKey] || { label: groupKey, icon: '⚙️' };
    const groupEl = document.createElement('div');
    groupEl.className = 'settings-group';

    // Header
    const header = document.createElement('div');
    header.className = 'group-header';
    header.innerHTML = `
      <span class="group-icon">${groupMeta.icon}</span>
      <span class="group-label">${groupMeta.label}</span>
      <span class="group-chevron">&#9654;</span>
    `;

    // Items container
    const itemsEl = document.createElement('div');
    itemsEl.className = 'group-items';

    header.addEventListener('click', () => {
      header.classList.toggle('expanded');
      itemsEl.classList.toggle('expanded');
    });

    // Render each setting item
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'setting-item';
      row.dataset.key = item.key;

      const label = document.createElement('span');
      label.className = 'setting-label';
      label.textContent = item.label;
      if (item.restart) {
        const badge = document.createElement('span');
        badge.className = 'restart-badge';
        badge.textContent = '需重启';
        label.appendChild(badge);
      }
      row.appendChild(label);

      const control = createControl(item);
      row.appendChild(control);
      itemsEl.appendChild(row);
    }

    groupEl.appendChild(header);
    groupEl.appendChild(itemsEl);
    container.appendChild(groupEl);
  }
}

function createControl(item) {
  const { key, type, value } = item;

  if (type === 'boolean') {
    const wrapper = document.createElement('label');
    wrapper.className = 'toggle';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = value;
    input.addEventListener('change', () => {
      api.setConfig(key, input.checked);
    });
    const slider = document.createElement('span');
    slider.className = 'toggle-slider';
    wrapper.appendChild(input);
    wrapper.appendChild(slider);
    return wrapper;
  }

  if (type === 'number') {
    const wrapper = document.createElement('span');
    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'setting-number';
    input.value = value;
    if (item.min !== undefined) input.min = item.min;
    if (item.max !== undefined) input.max = item.max;
    let debounce;
    input.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        api.setConfig(key, Number(input.value));
      }, 500);
    });
    wrapper.appendChild(input);
    if (item.unit) {
      const unit = document.createElement('span');
      unit.className = 'setting-unit';
      unit.textContent = item.unit;
      wrapper.appendChild(unit);
    }
    return wrapper;
  }

  if (type === 'select') {
    const select = document.createElement('select');
    select.className = 'setting-select';
    for (const opt of (item.options || [])) {
      const option = document.createElement('option');
      option.value = opt;
      option.textContent = opt;
      if (opt === value) option.selected = true;
      select.appendChild(option);
    }
    select.addEventListener('change', () => {
      api.setConfig(key, select.value);
    });
    return select;
  }

  // Default: string input
  const input = document.createElement('input');
  input.type = key.toLowerCase().includes('apikey') || key.toLowerCase().includes('api_key')
    ? 'password' : 'text';
  input.className = 'setting-input';
  input.value = value || '';
  input.placeholder = item.default || '';
  let debounce;
  input.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      api.setConfig(key, input.value);
    }, 800);
  });
  return input;
}

// Update a single setting control when config changes externally
function updateSettingControl(key, value) {
  const row = document.querySelector(`.setting-item[data-key="${key}"]`);
  if (!row) return;
  const input = row.querySelector('input, select');
  if (!input) return;
  if (input.type === 'checkbox') {
    input.checked = value;
  } else {
    input.value = value;
  }
}

// ─── Init ───

async function init() {
  try {
    const [profileData, configData] = await Promise.all([
      api.getProfileData(),
      api.getConfigAll(),
    ]);
    renderProfile(profileData);
    renderSettings(configData);
  } catch (err) {
    console.error('[Dashboard] Init error:', err);
  }

  // Live updates
  api.onProfileUpdate((data) => {
    renderProfile(data);
  });

  api.onConfigChanged(({ key, value }) => {
    updateSettingControl(key, value);
  });
}

init();
