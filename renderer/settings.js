// Settings UI — renders config form from schema, saves on change
(async function () {
  const root = document.getElementById('settings-root');

  // Init i18n
  const lang = await window.settingsAPI.getLanguage();
  await window.i18n.init(lang);

  // Load config
  const data = await window.settingsAPI.getConfigAll();
  if (!data) {
    root.textContent = 'Failed to load settings.';
    return;
  }

  const { schema, groups, values } = data;

  // Title
  const h1 = document.createElement('h1');
  h1.textContent = lang === 'zh' ? 'Settings' : 'Settings';
  root.appendChild(h1);

  // Saved indicator
  const savedEl = document.createElement('div');
  savedEl.className = 'saved-indicator';
  savedEl.textContent = 'Saved!';
  document.body.appendChild(savedEl);

  let savedTimeout;
  function flashSaved() {
    savedEl.classList.add('show');
    clearTimeout(savedTimeout);
    savedTimeout = setTimeout(() => savedEl.classList.remove('show'), 1200);
  }

  // Sort groups by order
  const sortedGroups = Object.entries(groups)
    .sort((a, b) => a[1].order - b[1].order);

  // Group entries by group
  const entriesByGroup = {};
  for (const [key, meta] of Object.entries(schema)) {
    if (!meta.group || !(meta.group in groups)) continue; // skip _internal
    if (!entriesByGroup[meta.group]) entriesByGroup[meta.group] = [];
    entriesByGroup[meta.group].push({ key, ...meta, value: values[key] });
  }

  for (const [groupId, groupMeta] of sortedGroups) {
    const entries = entriesByGroup[groupId];
    if (!entries || entries.length === 0) continue;

    const groupEl = document.createElement('div');
    groupEl.className = 'group';

    const header = document.createElement('div');
    header.className = 'group-header';
    header.textContent = `${groupMeta.icon || ''} ${groupMeta.label}`;
    groupEl.appendChild(header);

    for (const entry of entries) {
      const label = entry.label || entry.key;
      groupEl.appendChild(createField(entry, label));
    }

    root.appendChild(groupEl);
  }

  function createField(entry, label) {
    const field = document.createElement('div');
    field.className = 'field';

    const labelEl = document.createElement('span');
    labelEl.className = 'field-label';
    labelEl.textContent = label;
    if (entry.unit) {
      const unitEl = document.createElement('span');
      unitEl.className = 'field-unit';
      unitEl.textContent = `(${entry.unit})`;
      labelEl.appendChild(unitEl);
    }
    field.appendChild(labelEl);

    const control = document.createElement('div');
    control.className = 'field-control';

    if (entry.type === 'boolean') {
      const toggle = document.createElement('label');
      toggle.className = 'toggle';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = entry.value;
      input.addEventListener('change', () => {
        save(entry.key, input.checked);
      });
      const track = document.createElement('span');
      track.className = 'toggle-track';
      toggle.appendChild(input);
      toggle.appendChild(track);
      control.appendChild(toggle);
    } else if (entry.type === 'select') {
      const select = document.createElement('select');
      for (const opt of entry.options || []) {
        const option = document.createElement('option');
        option.value = opt;
        const DISPLAY_LABELS = { en: 'English', zh: '中文', ja: '日本語' };
        option.textContent = DISPLAY_LABELS[opt] || opt;
        if (opt === entry.value) option.selected = true;
        select.appendChild(option);
      }
      select.addEventListener('change', () => {
        save(entry.key, select.value);
      });
      control.appendChild(select);
    } else if (entry.type === 'number') {
      const input = document.createElement('input');
      input.type = 'number';
      input.value = entry.value;
      if (entry.min !== undefined) input.min = entry.min;
      if (entry.max !== undefined) input.max = entry.max;
      if (entry.max !== undefined && entry.max <= 1) input.step = '0.1';
      input.addEventListener('change', () => {
        save(entry.key, parseFloat(input.value));
      });
      control.appendChild(input);
    } else {
      // string
      const input = document.createElement('input');
      input.type = entry.key.toLowerCase().includes('apikey') || entry.key.toLowerCase().includes('api_key')
        ? 'password' : 'text';
      input.value = entry.value || '';
      input.placeholder = entry.default || '';
      let debounce;
      input.addEventListener('input', () => {
        clearTimeout(debounce);
        debounce = setTimeout(() => save(entry.key, input.value), 500);
      });
      control.appendChild(input);
    }

    if (entry.restart) {
      const note = document.createElement('span');
      note.className = 'restart-note';
      note.textContent = '* restart needed';
      control.appendChild(note);
    }

    field.appendChild(control);
    return field;
  }

  async function save(key, value) {
    await window.settingsAPI.setConfig(key, value);
    flashSaved();
  }
})();
