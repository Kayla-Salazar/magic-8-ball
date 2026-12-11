(() => {
  'use strict';

  // ---------- Constants ----------
  const DEFAULT_ANSWERS = [
    // Positive
    'It is certain', 'It is decidedly so', 'Without a doubt', 'Yes definitely',
    'You may rely on it', 'As I see it, yes', 'Most likely', 'Outlook good',
    'Yes', 'Signs point to yes',
    // Neutral
    'Reply hazy, try again', 'Ask again later', 'Better not tell you now',
    'Cannot predict now', 'Concentrate and ask again',
    // Negative
    "Don't count on it", 'My reply is no', 'My sources say no',
    'Outlook not so good', 'Very doubtful'
  ];

  Object.freeze(DEFAULT_ANSWERS); // the classic list can never be changed by accident

  // The built-in set. It is "locked": people make their own copy to change it.
  const CLASSIC_ID = 'classic';
  const CLASSIC = { id: CLASSIC_ID, name: 'Classic 20', answers: DEFAULT_ANSWERS, locked: true };

  const KEYS = {
    legacyAnswers: 'm8b.answers', // the old single list, from before answer sets existed
    sets: 'm8b.sets',             // the custom sets people make
    active: 'm8b.active',         // which set the ball is using
    history: 'm8b.history',
    sound: 'm8b.sound'
  };

  const MAX_HISTORY = 50;
  const MAX_SETS = 20;
  const MAX_ANSWERS = 100;
  const MAX_NAME = 30;
  const MAX_ANSWER_LEN = 60;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SHAKE_MS = reduceMotion ? 700 : 1500;

  // ---------- Storage helpers ----------
  const store = {
    get(key) {
      try { return localStorage.getItem(key); } catch { return null; }
    },
    set(key, value) {
      try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
    }
  };

  // ---------- Answer sets: loading and saving ----------
  // A set is an object: { id, name, answers: [...] }.
  // Only custom sets are saved. Classic 20 is built into the code.

  function cleanAnswers(list) {
    return list
      .filter(a => typeof a === 'string' && a.trim())
      .map(a => a.trim().slice(0, MAX_ANSWER_LEN))
      .slice(0, MAX_ANSWERS);
  }

  function newId() {
    return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  // People who edited answers before sets existed keep them as a set called "My answers".
  function migrateOldAnswers() {
    try {
      const old = JSON.parse(store.get(KEYS.legacyAnswers));
      if (Array.isArray(old)) {
        const clean = cleanAnswers(old);
        if (clean.length && JSON.stringify(clean) !== JSON.stringify(DEFAULT_ANSWERS)) {
          const migrated = { id: newId(), name: 'My answers', answers: clean };
          store.set(KEYS.sets, JSON.stringify([migrated]));
          store.set(KEYS.active, migrated.id);
          return [migrated];
        }
      }
    } catch { /* nothing to migrate */ }
    return [];
  }

  function loadSets() {
    try {
      const parsed = JSON.parse(store.get(KEYS.sets));
      if (Array.isArray(parsed)) {
        return parsed
          .filter(s => s && typeof s.id === 'string' && typeof s.name === 'string' && Array.isArray(s.answers))
          .map(s => ({
            id: s.id,
            name: s.name.trim().slice(0, MAX_NAME) || 'Untitled',
            answers: cleanAnswers(s.answers)
          }))
          .slice(0, MAX_SETS);
      }
    } catch { /* fall through */ }
    return migrateOldAnswers();
  }

  function loadHistory() {
    try {
      const parsed = JSON.parse(store.get(KEYS.history));
      if (Array.isArray(parsed)) {
        return parsed
          .filter(h => h && typeof h.q === 'string' && typeof h.a === 'string')
          .slice(0, MAX_HISTORY);
      }
    } catch { /* fall through */ }
    return [];
  }

  // ---------- State ----------
  let sets = loadSets();                               // custom sets only
  let activeId = store.get(KEYS.active) || CLASSIC_ID; // the set the ball uses
  let history = loadHistory();
  let soundOn = store.get(KEYS.sound) !== 'off';
  let busy = false;
  let lastAnswer = null;
  let lastResult = null;
  let msgTimer = null;

  // ---------- Elements ----------
  const $ = id => document.getElementById(id);
  const ball = $('ball');
  const triangleText = $('triangleText');
  const caption = $('caption');
  const form = $('askForm');
  const input = $('question');
  const askBtn = $('askBtn');
  const msgEl = $('msg');
  const answerBox = $('answerBox');
  const answerQ = $('answerQ');
  const answerA = $('answerA');
  const shareBtn = $('shareBtn');
  const motionBtn = $('motionBtn');
  const soundBtn = $('soundBtn');
  const settingsBtn = $('settingsBtn');
  const settings = $('settings');
  const closeSettings = $('closeSettings');
  const answerList = $('answerList');
  const addForm = $('addForm');
  const newAnswer = $('newAnswer');
  const addBtn = $('addBtn');
  const answerCount = $('answerCount');
  const setLabelBtn = $('setLabelBtn');
  const setSelect = $('setSelect');
  const menuBtn = $('menuBtn');
  const setMenu = $('setMenu');
  const newSetBtn = $('newSetBtn');
  const renameSetBtn = $('renameSetBtn');
  const deleteSetBtn = $('deleteSetBtn');
  const setPanel = $('setPanel');
  const panelLabel = $('panelLabel');
  const setName = $('setName');
  const startSelect = $('startSelect');
  const panelOk = $('panelOk');
  const panelCancel = $('panelCancel');
  const setHint = $('setHint');
  const previewBall = $('previewBall');
  const previewText = $('previewText');
  const historyList = $('historyList');
  const clearHistoryBtn = $('clearHistory');

  const IDLE_CAPTION = 'Ask, and the 8 ball shall answer.';

  // ---------- Messages ----------
  function showMsg(text, kind = 'error') {
    clearTimeout(msgTimer);
    msgEl.textContent = text;
    msgEl.className = 'msg ' + kind;
    if (kind === 'info') {
      msgTimer = setTimeout(() => { msgEl.textContent = ''; msgEl.className = 'msg'; }, 3500);
    }
  }

  function clearMsg() {
    clearTimeout(msgTimer);
    msgEl.textContent = '';
    msgEl.className = 'msg';
  }

  // ---------- Sound (synthesized with Web Audio, no files needed) ----------
  const sound = (() => {
    let ctx = null;

    function getCtx() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
      }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }

    function shake(ms) {
      if (!soundOn) return;
      const c = getCtx();
      if (!c) return;
      const dur = ms / 1000;
      const len = Math.floor(c.sampleRate * dur);
      const buffer = c.createBuffer(1, len, c.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

      const src = c.createBufferSource();
      src.buffer = buffer;
      const filter = c.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1800;
      filter.Q.value = 0.8;
      const gain = c.createGain();
      const t = c.currentTime;
      const pulses = 6;
      const step = dur / pulses;
      gain.gain.setValueAtTime(0.0001, t);
      for (let i = 0; i < pulses; i++) {
        const s = t + i * step;
        gain.gain.linearRampToValueAtTime(0.35, s + 0.04);
        gain.gain.linearRampToValueAtTime(0.05, s + step * 0.8);
      }
      gain.gain.linearRampToValueAtTime(0.0001, t + dur);
      src.connect(filter).connect(gain).connect(c.destination);
      src.start(t);
    }

    function tone(c, freq, start, length, volume) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
      osc.connect(gain).connect(c.destination);
      osc.start(start);
      osc.stop(start + length + 0.05);
    }

    function reveal() {
      if (!soundOn) return;
      const c = getCtx();
      if (!c) return;
      const t = c.currentTime;
      tone(c, 523.25, t, 0.9, 0.18);        // C5
      tone(c, 783.99, t + 0.12, 1.1, 0.14); // G5
      tone(c, 1046.5, t + 0.24, 1.3, 0.08); // C6
    }

    return { shake, reveal };
  })();

  // ---------- Which set is active? ----------
  function findSet(id) {
    return id === CLASSIC_ID ? CLASSIC : sets.find(s => s.id === id);
  }

  // If the saved set no longer exists (deleted, cleared storage), fall back to Classic.
  function activeSet() {
    const found = findSet(activeId);
    if (found) return found;
    activeId = CLASSIC_ID;
    return CLASSIC;
  }

  function saveSets() { store.set(KEYS.sets, JSON.stringify(sets)); }
  function saveActive() { store.set(KEYS.active, activeId); }

  // ---------- Core: asking ----------
  function pickAnswer() {
    const answers = activeSet().answers;
    if (answers.length === 1) return answers[0];
    const candidates = answers.filter(a => a !== lastAnswer);
    const pool = candidates.length ? candidates : answers;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function ask() {
    if (busy) return;
    const question = input.value.trim();
    if (!question) {
      showMsg('Please type a question first.');
      input.focus();
      return;
    }
    if (!activeSet().answers.length) {
      showMsg('This answer set is empty. Add answers with the ⚙️ button.');
      return;
    }

    clearMsg();
    busy = true;
    askBtn.disabled = true;
    shareBtn.disabled = true;
    ball.classList.remove('revealed');
    ball.classList.add('shaking');
    caption.textContent = 'The spirits are stirring…';
    answerQ.textContent = question;
    answerA.textContent = '…';
    answerBox.classList.add('thinking');
    answerBox.hidden = false;

    // Sound and vibration are extras: if they fail, the answer must still appear.
    try { sound.shake(SHAKE_MS); } catch { /* ignore */ }
    try { if (navigator.vibrate && !reduceMotion) navigator.vibrate([120, 60, 120, 60, 120]); } catch { /* ignore */ }

    setTimeout(() => {
      try {
        reveal(question);
      } catch (err) {
        console.error(err);
        busy = false;
        askBtn.disabled = false;
      }
    }, SHAKE_MS);
  }

  function reveal(question) {
    const answer = pickAnswer();
    lastAnswer = answer;
    lastResult = { q: question, a: answer };

    triangleText.textContent = answer;
    triangleText.className = answer.length > 40 ? 'xlong' : answer.length > 24 ? 'long' : '';
    caption.textContent = 'The 8 ball has spoken.';
    answerQ.textContent = question;
    answerA.textContent = answer;
    answerBox.classList.remove('thinking');
    answerBox.hidden = false;

    ball.classList.remove('shaking');
    ball.classList.add('revealed');
    try { sound.reveal(); } catch { /* ignore */ }

    history.unshift({ q: question, a: answer, t: Date.now() });
    history = history.slice(0, MAX_HISTORY);
    store.set(KEYS.history, JSON.stringify(history));
    renderHistory();

    busy = false;
    askBtn.disabled = false;
    shareBtn.disabled = false;
  }

  // ---------- History ----------
  function renderHistory() {
    historyList.textContent = '';
    clearHistoryBtn.disabled = history.length === 0;

    if (!history.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No questions yet.';
      historyList.appendChild(li);
      return;
    }

    for (const item of history) {
      const li = document.createElement('li');

      const q = document.createElement('div');
      q.className = 'h-q';
      q.textContent = item.q;

      const a = document.createElement('div');
      a.className = 'h-a';
      a.textContent = '🎱 ' + item.a;

      li.append(q, a);

      if (item.t) {
        const t = document.createElement('div');
        t.className = 'h-t';
        t.textContent = new Date(item.t).toLocaleString([], {
          month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
        });
        li.appendChild(t);
      }
      historyList.appendChild(li);
    }
  }

  clearHistoryBtn.addEventListener('click', () => {
    if (!history.length) return;
    if (!confirm('Erase all past questions and answers?')) return;
    history = [];
    store.set(KEYS.history, JSON.stringify(history));
    renderHistory();
  });

  // ---------- Copy / share ----------
  async function shareResult() {
    if (!lastResult) return;
    const text = `🎱 "${lastResult.q}" — ${lastResult.a}`;

    if (navigator.share) {
      try {
        await navigator.share({ title: 'Magic 8 Ball', text });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return; // user cancelled
      }
    }

    try {
      await navigator.clipboard.writeText(text);
      showMsg('Copied to clipboard.', 'info');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showMsg('Copied to clipboard.', 'info');
      } catch {
        showMsg('Could not copy. Please copy it by hand.');
      }
      ta.remove();
    }
  }

  // ---------- Sound toggle ----------
  function applySound() {
    soundBtn.textContent = soundOn ? '🔊' : '🔇';
    soundBtn.setAttribute('aria-label', soundOn ? 'Turn sound off' : 'Turn sound on');
  }

  soundBtn.addEventListener('click', () => {
    soundOn = !soundOn;
    store.set(KEYS.sound, soundOn ? 'on' : 'off');
    applySound();
  });

  // ---------- Phone shake ----------
  let lastShakeAt = 0;
  let prev = null;

  function onMotion(e) {
    const g = e.accelerationIncludingGravity;
    if (!g || settings.open) return;
    const cur = { x: g.x || 0, y: g.y || 0, z: g.z || 0 };
    if (prev) {
      const delta = Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y) + Math.abs(cur.z - prev.z);
      const now = Date.now();
      if (delta > 35 && now - lastShakeAt > 2000) {
        lastShakeAt = now;
        ask();
      }
    }
    prev = cur;
  }

  function setupMotion() {
    if (typeof DeviceMotionEvent === 'undefined') return;

    if (typeof DeviceMotionEvent.requestPermission === 'function') {
      // iOS: needs an explicit tap to grant motion access (HTTPS required)
      motionBtn.hidden = false;
      motionBtn.addEventListener('click', async () => {
        try {
          const result = await DeviceMotionEvent.requestPermission();
          if (result === 'granted') {
            window.addEventListener('devicemotion', onMotion);
            motionBtn.hidden = true;
            showMsg('Shake enabled. Type a question, then shake your phone.', 'info');
          } else {
            showMsg('Motion access was denied.');
          }
        } catch {
          showMsg('Phone shake is not available here (it needs a secure https page).');
        }
      });
    } else if (window.matchMedia('(pointer: coarse)').matches) {
      window.addEventListener('devicemotion', onMotion);
    }
  }

  // ---------- Settings: live preview ----------
  // Shows the text inside a miniature ball, using the same size rules as the real triangle.
  function setPreview(text) {
    const t = (text || '').trim();
    previewText.textContent = t;
    previewText.className = t.length > 40 ? 'xlong' : t.length > 24 ? 'long' : '';
    previewBall.classList.toggle('has-text', t.length > 0);
  }

  // ---------- Settings: messages under the set picker ----------
  function setNotice(text, isError) {
    setHint.textContent = text;
    setHint.classList.toggle('error', !!isError);
  }

  // ---------- Settings: draw everything for the active set ----------
  function updateSetLabel() {
    setLabelBtn.textContent = activeSet().name;
  }

  function renderSetPicker() {
    setSelect.textContent = '';
    for (const s of [CLASSIC, ...sets]) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.name + ' (' + s.answers.length + ')';
      setSelect.appendChild(opt);
    }
    setSelect.value = activeSet().id;
  }

  function renderSettings() {
    const set = activeSet();
    const locked = !!set.locked;

    renderSetPicker();
    updateSetLabel();

    // Classic 20 can't be changed, so its edit controls switch off.
    renameSetBtn.disabled = locked;
    deleteSetBtn.disabled = locked;
    newSetBtn.disabled = sets.length >= MAX_SETS;
    newAnswer.disabled = locked;
    addBtn.disabled = locked;
    newAnswer.placeholder = locked ? 'Press New to make your own set' : 'Add a new answer…';

    setNotice(
      locked
        ? 'Classic 20 is built in and can’t be changed. Press New to make your own copy.'
        : 'Edit any answer, remove one with ✕, or add your own. Changes save on this device.',
      false
    );

    answerList.textContent = '';
    set.answers.forEach((text, i) => {
      const li = document.createElement('li');

      const field = document.createElement('input');
      field.type = 'text';
      field.value = text;
      field.maxLength = MAX_ANSWER_LEN;
      field.readOnly = locked;
      field.setAttribute('aria-label', 'Answer ' + (i + 1));
      field.addEventListener('focus', () => setPreview(field.value));
      field.addEventListener('input', () => setPreview(field.value));
      field.addEventListener('change', () => {
        if (locked) return;
        const value = field.value.trim();
        if (!value) {
          set.answers.splice(i, 1);
        } else {
          set.answers[i] = value;
        }
        saveSets();
        renderSettings();
      });
      li.appendChild(field);

      if (!locked) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'del';
        del.textContent = '✕';
        del.setAttribute('aria-label', 'Remove answer: ' + text);
        del.addEventListener('click', () => {
          set.answers.splice(i, 1);
          saveSets();
          renderSettings();
        });
        li.appendChild(del);
      }

      answerList.appendChild(li);
    });

    answerCount.textContent = set.answers.length + (set.answers.length === 1 ? ' answer' : ' answers');
  }

  // ---------- Settings: add an answer ----------
  newAnswer.addEventListener('input', () => setPreview(newAnswer.value));

  addForm.addEventListener('submit', e => {
    e.preventDefault();
    const set = activeSet();
    if (set.locked) return;
    const value = newAnswer.value.trim();
    if (!value) return;
    if (set.answers.length >= MAX_ANSWERS) {
      setNotice('This set is full (' + MAX_ANSWERS + ' answers). Remove one to add another.', true);
      return;
    }
    set.answers.push(value);
    saveSets();
    newAnswer.value = '';
    setPreview('');
    renderSettings();
    answerList.scrollTop = answerList.scrollHeight;
    newAnswer.focus();
  });

  // ---------- Settings: pick, create, rename and delete sets ----------
  let panelMode = null; // 'new', 'rename', 'delete' or null (closed)

  function closePanel() {
    panelMode = null;
    setPanel.hidden = true;
  }

  function openPanel(mode) {
    const set = activeSet();
    panelMode = mode;
    setPanel.hidden = false;

    setName.hidden = mode === 'delete';
    startSelect.hidden = mode !== 'new';

    if (mode === 'new') {
      panelLabel.textContent = 'Name your new set';
      panelOk.textContent = 'Create';
      setName.value = '';
      startSelect.options[0].textContent = 'Start with a copy of “' + set.name + '”';
      startSelect.value = 'copy';
      setName.focus();
    } else if (mode === 'rename') {
      panelLabel.textContent = 'Rename this set';
      panelOk.textContent = 'Save';
      setName.value = set.name;
      setName.focus();
      setName.select();
    } else {
      panelLabel.textContent = 'Delete “' + set.name + '”? This can’t be undone.';
      panelOk.textContent = 'Delete';
      panelOk.focus();
    }
  }

  setSelect.addEventListener('change', () => {
    activeId = setSelect.value;
    saveActive();
    closePanel();
    setPreview('');
    renderSettings();
  });

  // ---------- Settings: the ⋯ menu ----------
  function closeMenu() {
    setMenu.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
  }

  function openMenu() {
    setMenu.hidden = false;
    menuBtn.setAttribute('aria-expanded', 'true');
    const firstEnabled = [...setMenu.querySelectorAll('button')].find(b => !b.disabled);
    if (firstEnabled) firstEnabled.focus();
  }

  menuBtn.addEventListener('click', () => (setMenu.hidden ? openMenu() : closeMenu()));

  // Arrow keys move between menu items.
  setMenu.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...setMenu.querySelectorAll('button')].filter(b => !b.disabled);
    const at = items.indexOf(document.activeElement);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    items[(at + step + items.length) % items.length]?.focus();
  });

  // Clicking anywhere else in the window closes the menu.
  settings.addEventListener('click', e => {
    if (!setMenu.hidden && !setMenu.contains(e.target) && e.target !== menuBtn) closeMenu();
  });

  // Escape closes the menu first. Pressing it again closes the whole window.
  settings.addEventListener('cancel', e => {
    if (!setMenu.hidden) {
      e.preventDefault();
      closeMenu();
      menuBtn.focus();
    }
  });

  newSetBtn.addEventListener('click', () => { closeMenu(); openPanel('new'); });
  renameSetBtn.addEventListener('click', () => { closeMenu(); if (!activeSet().locked) openPanel('rename'); });
  deleteSetBtn.addEventListener('click', () => { closeMenu(); if (!activeSet().locked) openPanel('delete'); });
  panelCancel.addEventListener('click', () => { closePanel(); renderSettings(); });

  setPanel.addEventListener('submit', e => {
    e.preventDefault();
    const set = activeSet();

    if (panelMode === 'delete') {
      sets = sets.filter(s => s.id !== set.id);
      activeId = CLASSIC_ID; // go back to Classic 20
      saveSets();
      saveActive();
    } else {
      const name = setName.value.trim().slice(0, MAX_NAME);
      if (!name) {
        setNotice('Please give the set a name.', true);
        setName.focus();
        return;
      }
      const ownId = panelMode === 'rename' ? set.id : null;
      const taken = [CLASSIC, ...sets].some(s => s.id !== ownId && s.name.toLowerCase() === name.toLowerCase());
      if (taken) {
        setNotice('You already have a set with that name.', true);
        setName.focus();
        return;
      }

      if (panelMode === 'new') {
        if (sets.length >= MAX_SETS) {
          setNotice('You can have up to ' + MAX_SETS + ' sets. Delete one to make another.', true);
          return;
        }
        const created = {
          id: newId(),
          name,
          answers: startSelect.value === 'copy' ? [...set.answers] : []
        };
        sets.push(created);
        activeId = created.id; // switch to the new set right away
        saveSets();
        saveActive();
      } else {
        set.name = name;
        saveSets();
      }
    }

    closePanel();
    setPreview('');
    renderSettings();
  });

  // ---------- Settings: open and close the window ----------
  function openSettings() {
    closeMenu();
    closePanel();
    setPreview('');
    renderSettings();
    settings.showModal();
  }

  settingsBtn.addEventListener('click', openSettings);
  setLabelBtn.addEventListener('click', openSettings);
  closeSettings.addEventListener('click', () => settings.close());
  settings.addEventListener('click', e => {
    if (e.target === settings) settings.close(); // click on the backdrop
  });

  // ---------- Wire up ----------
  form.addEventListener('submit', e => {
    e.preventDefault(); // Enter key and the Ask button both land here
    ask();
  });

  input.addEventListener('input', () => {
    if (msgEl.classList.contains('error')) clearMsg();
  });

  shareBtn.addEventListener('click', shareResult);

  caption.textContent = IDLE_CAPTION;
  updateSetLabel();
  applySound();
  renderHistory();
  setupMotion();
})();
