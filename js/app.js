// app.js —— 界面与流程编排。
// 面对面双向：每侧一个大麦克风，说完自动断句 → 翻译 → 在另一侧显示并朗读。

import { LANGS, langByCode, isTranslatable, tidy } from './core.js';
import { translate, clearTranslationCache } from './translate.js';
import { SpeechEngine, asrSupported, bindVisibilityStop } from './asr.js';
import { speak, stopSpeaking, primeAudio, hasVoiceFor, setTtsTracer, voiceCount } from './tts.js';
import {
  PHRASE_CATEGORIES, PHRASE_LANGS, PHRASE_LANG_LABEL,
  searchPhrases, phraseText,
} from './phrases.js';

const PREF_KEY = 'dlt.prefs.v1';
const TURN_KEY = 'dlt.turns.v1';
const MAX_TURNS = 40;

const DEFAULTS = {
  langA: 'zh-CN',
  langB: 'en-US',
  faceToFace: true,
  autoSpeak: true,
  rate: 1,
  bigText: false,
  pauseAsrOnSpeak: true,   // 听译朗读时暂停识别（防回声）
};

const state = {
  prefs: { ...DEFAULTS },
  turns: [],
  live: { A: '', B: '' },
  listening: { A: false, B: false },
};

const engines = { A: new SpeechEngine(), B: new SpeechEngine() };
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/* ---------------- 调试日志（?debug=1 打开） ---------------- */

const APP_VERSION = 'v1.2.0';
const DEBUG = new URLSearchParams(location.search).has('debug');
let debugEl = null;
let debugHeadEl = null;
let debugBody = null;
let debugCount = 0;
let debugExpanded = false;

function applyDebugState() {
  if (!debugEl) return;
  const root = document.documentElement;
  if (debugExpanded) {
    debugEl.style.maxHeight = '45vh';
    debugBody.style.display = 'block';
    debugBody.style.maxHeight = 'calc(45vh - 44px)';
    root.style.setProperty('--debug-inset', '45vh');
  } else {
    debugEl.style.maxHeight = '36px';
    debugBody.style.display = 'none';
    root.style.setProperty('--debug-inset', '36px');
  }
  const title = debugHeadEl?.querySelector('#debugTitle');
  if (title) {
    title.textContent = debugExpanded
      ? `调试 ${APP_VERSION} · ${debugCount} 条 · 点这里收起`
      : `调试 ${APP_VERSION} · ${debugCount} 条 · 点这里看日志`;
  }
  const copy = debugHeadEl?.querySelector('button');
  if (copy) copy.style.display = debugExpanded ? 'inline-block' : 'none';
}

function toggleDebug() {
  debugExpanded = !debugExpanded;
  applyDebugState();
}

function ensureDebugPanel() {
  if (!DEBUG || debugEl) return;
  // 调试模式下把离线条拿掉，避免面板和它叠在一起
  document.getElementById('offlineBar')?.remove();

  debugEl = document.createElement('div');
  debugEl.id = 'debugPanel';
  debugEl.style.cssText = [
    'position:fixed', 'left:0', 'right:0', 'top:0', 'z-index:200',
    'overflow:hidden', 'background:rgba(0,0,0,.92)',
    'color:#7dd3fc', 'font:11px/1.45 ui-monospace,Menlo,monospace',
    'border-bottom:1px solid #164e63',
  ].join(';');

  debugHeadEl = document.createElement('div');
  debugHeadEl.id = 'debugHead';
  debugHeadEl.style.cssText = 'display:flex;align-items:center;gap:8px;'
    + 'padding:calc(8px + env(safe-area-inset-top)) 10px 6px';

  const title = document.createElement('div');
  title.id = 'debugTitle';
  title.style.cssText = 'flex:1 1 auto;min-width:0;color:#38bdf8;font-weight:600;'
    + 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
  title.addEventListener('click', toggleDebug);

  const copy = document.createElement('button');
  copy.textContent = '复制';
  copy.style.cssText = 'flex:0 0 auto;padding:3px 9px;border-radius:6px;'
    + 'background:#0e4a63;color:#bae6fd;font-size:11px;display:none';
  copy.addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(debugBody.textContent);
      copy.textContent = '已复制';
      setTimeout(() => { copy.textContent = '复制'; }, 900);
    } catch { /* 忽略 */ }
  });

  debugHeadEl.appendChild(title);
  debugHeadEl.appendChild(copy);

  debugBody = document.createElement('div');
  debugBody.style.cssText = 'padding:0 10px 8px;white-space:pre-wrap;overflow-y:auto';

  debugEl.appendChild(debugHeadEl);
  debugEl.appendChild(debugBody);
  document.body.appendChild(debugEl);
  applyDebugState();
}

function traceLine(side, event, detail) {
  if (!DEBUG) return;
  ensureDebugPanel();
  debugCount += 1;
  const t = new Date().toISOString().slice(11, 23);
  debugBody.appendChild(document.createTextNode(`${t} ${side} ${event} ${detail}\n`));
  if (debugExpanded) debugBody.scrollTop = debugBody.scrollHeight;
  while (debugBody.childNodes.length > 60) debugBody.removeChild(debugBody.firstChild);
  applyDebugState();
}

/* ---------------- 小工具 ---------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const uid = () => Math.random().toString(36).slice(2, 9);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const langOf = (side) => (side === 'A' ? state.prefs.langA : state.prefs.langB);
const otherSide = (side) => (side === 'A' ? 'B' : 'A');
const prefKeyOf = (side) => (side === 'A' ? 'langA' : 'langB');
const clock = (ts) => new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

/** http 环境下没有 clipboard API，用隐藏 textarea 兜底。 */
function copyText(text) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(
      () => toast('已复制'),
      () => toast('复制失败'),
    );
    return;
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast('已复制');
  } catch {
    toast('复制失败');
  }
}

/* ---------------- 持久化 ---------------- */

function loadPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    state.prefs = { ...DEFAULTS, ...raw };
  } catch {
    state.prefs = { ...DEFAULTS };
  }
  state.prefs.langA = langByCode(state.prefs.langA).code;
  state.prefs.langB = langByCode(state.prefs.langB).code;
  state.prefs.rate = Math.min(1.3, Math.max(0.7, Number(state.prefs.rate) || 1));
  state.prefs.faceToFace = Boolean(state.prefs.faceToFace);
  state.prefs.autoSpeak = state.prefs.autoSpeak !== false;
  state.prefs.bigText = Boolean(state.prefs.bigText);
  state.prefs.pauseAsrOnSpeak = state.prefs.pauseAsrOnSpeak !== false;
}

function savePrefs() {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(state.prefs));
  } catch { /* 隐私模式下忽略 */ }
}

function loadTurns() {
  try {
    const raw = JSON.parse(localStorage.getItem(TURN_KEY) || '[]');
    state.turns = Array.isArray(raw) ? raw.slice(-MAX_TURNS) : [];
  } catch {
    state.turns = [];
  }
}

function saveTurns() {
  try {
    localStorage.setItem(TURN_KEY, JSON.stringify(state.turns.slice(-MAX_TURNS)));
  } catch { /* 忽略 */ }
}

/* ---------------- Toast ---------------- */

let toastTimer = null;

function toast(message, ms = 2400) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('is-show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('is-show');
    setTimeout(() => { el.hidden = true; }, 240);
  }, ms);
}

/* ---------------- 渲染 ---------------- */

function textInLang(turn, lang) {
  if (turn.fromLang === lang) return turn.text;
  if (turn.toLang === lang) return turn.translated;
  return turn.translated || turn.text;
}

function otherText(turn, lang) {
  if (turn.fromLang === lang) return turn.translated;
  return turn.text;
}

function turnHtml(turn, panelLang) {
  const isPending = turn.status === 'pending';
  const isError = turn.status === 'error';
  const translated = turn.translated || '';
  let main;
  let sub;
  let cls = 'msg';

  if (isPending) {
    main = '翻译中…';
    sub = turn.text;
    cls += ' is-pending';
  } else if (isError) {
    main = '翻译失败，点这里重试';
    sub = turn.text;
    cls += ' is-error';
  } else {
    main = textInLang(turn, panelLang) || turn.text;
    sub = otherText(turn, panelLang) || '';
    if (sub === main) sub = '';
  }

  return `<div class="${cls}" data-turn="${turn.id}">
    <div class="msg-main">${esc(main)}</div>
    <div class="msg-sub">${esc(sub)}</div>
    <div class="msg-meta">
      <button class="mini" data-act="${isError ? 'retry' : 'speak'}">
        <svg class="ico"><use href="#i-${isError ? 'retry' : 'speaker'}"/></svg>
        <span>${isError ? '重试' : '再读'}</span>
      </button>
      <button class="mini" data-act="copy">
        <svg class="ico"><use href="#i-copy"/></svg>
        <span>复制</span>
      </button>
      <span class="msg-time">${clock(turn.ts)}</span>
    </div>
  </div>`;
}

function emptyHtml(side) {
  const mine = langByCode(langOf('A'));
  const theirs = langByCode(langOf('B'));
  if (side === 'A') {
    return `<div class="msg is-guide">
      <div class="msg-main">把手机放在两人中间</div>
      <div class="msg-sub">点下面这个麦克风说${esc(mine.label)}，说完停顿一下；译文会出现在上半屏，并自动念给对方听。</div>
    </div>`;
  }
  return `<div class="msg is-guide">
    <div class="msg-main">对方的话会翻译到这里</div>
    <div class="msg-sub">点上面这个麦克风，请对方说${esc(theirs.label)}。</div>
  </div>`;
}

function renderPanel(side) {
  const stream = $(`[data-stream="${side}"]`);
  if (!stream) return;
  const stick = stream.dataset.stick !== '0';
  const keepTop = stream.scrollTop;
  const lang = langOf(side);
  const hasTurns = state.turns.length > 0;
  // 空状态下给两侧各自的引导，避免中间大片留白
  stream.innerHTML = hasTurns
    ? state.turns.map((t) => turnHtml(t, lang)).join('')
    : emptyHtml(side);
  if (stick) stream.scrollTop = stream.scrollHeight;
  else stream.scrollTop = keepTop;
  renderLive(side);
}

function renderLive(side) {
  const stream = $(`[data-stream="${side}"]`);
  if (!stream) return;
  const text = state.live[side];
  let node = $('.msg.is-live', stream);
  if (!text) {
    node?.remove();
    return;
  }
  if (!node) {
    node = document.createElement('div');
    node.className = 'msg is-live';
    node.innerHTML = '<div class="msg-main"></div><div class="msg-sub">识别中…</div>';
    stream.appendChild(node);
  }
  $('.msg-main', node).textContent = text;
  stream.scrollTop = stream.scrollHeight;
}

function renderAllButLive() {
  renderPanel('A');
  renderPanel('B');
}

/* ---------------- 状态应用 ---------------- */

function applyPrefs() {
  document.body.classList.toggle('big-text', Boolean(state.prefs.bigText));
  document.body.classList.toggle('face-to-face', Boolean(state.prefs.faceToFace));
  $('#faceBtn')?.classList.toggle('is-on', Boolean(state.prefs.faceToFace));

  for (const side of ['A', 'B']) {
    const lang = langByCode(langOf(side));
    const shortEl = $(`[data-lang-short="${side}"]`);
    const nameEl = $(`[data-lang-name="${side}"]`);
    if (shortEl) shortEl.textContent = lang.short;
    if (nameEl) nameEl.textContent = lang.label;
    const hint = $(`[data-hint="${side}"]`);
    if (hint && !state.listening[side]) {
      hint.textContent = side === 'A' ? '点麦克风，说你的话' : '点麦克风，让对方说话';
    }
  }
}

function setListening(side, on) {
  state.listening[side] = on;
  const panel = $(`.panel[data-side="${side}"]`);
  const mic = $(`[data-mic="${side}"]`);
  const hint = $(`[data-hint="${side}"]`);
  panel?.classList.toggle('is-listening', on);
  mic?.classList.toggle('is-listening', on);
  mic?.setAttribute('aria-label', on ? '停止录音' : '开始说话');
  if (hint) {
    if (on) hint.textContent = '正在打开麦克风…';
    else hint.textContent = side === 'A' ? '点麦克风，说你的话' : '点麦克风，让对方说话';
  }
  if (!on) state.live[side] = '';
}

function setHint(side, text) {
  const hint = $(`[data-hint="${side}"]`);
  if (hint) hint.textContent = text;
}

function setBusy(side, on) {
  $(`[data-mic="${side}"]`)?.classList.toggle('is-busy', on);
}

function stopAllListening(except = null) {
  for (const side of ['A', 'B']) {
    if (side === except) continue;
    if (engines[side].listening) engines[side].abort();
    if (state.listening[side]) setListening(side, false);
    state.live[side] = '';
  }
}

/* ---------------- 翻译主流程 ---------------- */

async function runTranslation(turn) {
  turn.status = 'pending';
  turn.error = '';
  renderAllButLive();
  setBusy(turn.side === 'A' ? 'B' : 'A', true);

  try {
    const res = await translate(turn.text, turn.fromLang, turn.toLang);
    turn.translated = res.text;
    turn.provider = res.provider;
    turn.status = 'ok';
    setOfflineBanner(false);
  } catch (err) {
    turn.status = 'error';
    turn.error = err?.message || '翻译失败';
    if (err?.code === 'offline' || err?.code === 'network') setOfflineBanner(true);
  } finally {
    setBusy(turn.side === 'A' ? 'B' : 'A', false);
  }

  renderAllButLive();
  saveTurns();

  if (turn.status === 'ok') {
    if (state.prefs.autoSpeak) {
      const anyVoice = (window.speechSynthesis?.getVoices?.() || []).length > 0;
      if (anyVoice && !hasVoiceFor(turn.toLang)) toast('系统没装该语言的语音包，只显示文字');
      speak(turn.translated, turn.toLang, {
        rate: state.prefs.rate,
        onfail: () => toast('朗读被系统拦住了，点消息上的 🔊 可手动朗读'),
      });
    }
  } else {
    toast(turn.error);
  }
}

async function handleUtterance(side, raw) {
  const text = tidy(raw);
  if (!isTranslatable(text)) return;

  const turn = {
    id: uid(),
    side,
    fromLang: langOf(side),
    toLang: langOf(otherSide(side)),
    text,
    translated: '',
    status: 'pending',
    ts: Date.now(),
    provider: '',
    error: '',
  };
  state.turns.push(turn);
  if (state.turns.length > MAX_TURNS) state.turns = state.turns.slice(-MAX_TURNS);
  saveTurns();
  renderAllButLive();
  await runTranslation(turn);
}

/* ---------------- 语音 ---------------- */

function startListening(side) {
  if (!asrSupported) {
    toast('这个浏览器不支持语音识别，用键盘输入吧');
    openKeyboardSheet(side);
    return;
  }
  primeAudio();
  stopSpeaking();
  stopAllListening(side);
  const lang = langOf(side);
  setListening(side, true);
  // iOS 从 start() 到真正开麦有约 1 秒，先别骗人说"请说话"
  setHint(side, '正在打开麦克风…');
  engines[side].onTrace = (event, detail) => {
    traceLine(side, event, detail);
    if (event === 'onstart') setHint(side, '请说话');
    if (event === 'respawn') setHint(side, '麦克风断开了，正在重连…');
  };
  try {
    engines[side].start({
      lang,
      onInterim: (text) => {
        state.live[side] = text;
        renderLive(side);
      },
      onFinal: (text) => {
        state.live[side] = '';
        setListening(side, false);
        renderLive(side);
        handleUtterance(side, text);
      },
      onState: (s) => {
        if (s !== 'listening') setListening(side, false);
      },
      onError: (err, code) => {
        setListening(side, false);
        state.live[side] = '';
        renderLive(side);
        if (code === 'no-speech') toast('没听到声音，再点一次麦克风');
        else if (code === 'needtap') toast('请再点一下麦克风继续');
        else toast(err.message);
      },
    });
  } catch (err) {
    setListening(side, false);
    toast(err.message || '无法开始录音');
  }
}

function onMicTap(side) {
  if (navigator.vibrate) navigator.vibrate(8);
  const engine = engines[side];
  if (engine.listening) {
    engine.stop();
    return;
  }
  // 引擎和界面状态可能不同步（比如 iOS 后台把会话掐了），先归零再开
  if (state.listening[side]) setListening(side, false);
  startListening(side);
}

/* ---------------- 抽屉 ---------------- */

const sheet = $('#sheet');
const sheetTitle = $('#sheetTitle');
const sheetContent = $('#sheetContent');

function openSheet(title, html, onMount) {
  stopAllListening();
  sheetTitle.textContent = title;
  sheetContent.innerHTML = html;
  sheet.hidden = false;
  sheetContent.scrollTop = 0;
  onMount?.(sheetContent);
}

function closeSheet() {
  sheet.hidden = true;
  sheetContent.innerHTML = '';
}

/* ---------------- 语言选择 ---------------- */

function setLang(side, code) {
  if (!langByCode(code)) return;
  const other = otherSide(side);
  if (langOf(other) === code) {
    // 撞车了就两边互换，避免左右同语言
    state.prefs[prefKeyOf(other)] = langOf(side);
  }
  state.prefs[prefKeyOf(side)] = code;
  savePrefs();
  stopAllListening();
  applyPrefs();
  renderAllButLive();
}

function openLangSheet(side, returnToSettings = false) {
  const cur = langOf(side);
  const html = `<p class="field-note">选择这一侧「说话 + 显示」的语言</p>
    <div class="lang-grid">
      ${LANGS.map((l) => `<button class="lang-opt ${l.code === cur ? 'is-current' : ''}" data-lang="${l.code}">
        <span class="badge">${esc(l.short)}</span><span>${esc(l.label)}</span>
      </button>`).join('')}
    </div>`;
  openSheet(side === 'A' ? '我的语言' : '对方的语言', html, (root) => {
    $$('[data-lang]', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        setLang(side, btn.dataset.lang);
        if (returnToSettings) openSettingsSheet();
        else closeSheet();
      });
    });
  });
}

/* ---------------- 键盘输入 ---------------- */

function openKeyboardSheet(side) {
  const lang = langByCode(langOf(side));
  const html = `<textarea class="search" id="kbText" rows="3" placeholder="输入${esc(lang.label)}文字…"></textarea>
    <div style="display:flex;gap:8px;margin-top:12px">
      <button class="solid" id="kbSend" style="flex:1">翻译并朗读</button>
      <button class="ghost" data-close="1" style="width:auto;padding:0 16px;border:1px solid var(--line);border-radius:999px">取消</button>
    </div>
    <p class="field-note" style="margin-top:10px">适合对方说话太快、或环境太吵的时刻。</p>`;
  openSheet('键盘输入', html, (root) => {
    const area = $('#kbText', root);
    setTimeout(() => area?.focus(), 120);
    $('#kbSend', root)?.addEventListener('click', () => {
      const text = area.value.trim();
      if (!text) return;
      closeSheet();
      handleUtterance(side, text);
    });
  });
}

/* ---------------- 常用语 ---------------- */

let phraseLang = 'en';
let phraseCat = 'all';
let phraseQuery = '';

function phraseLangFor(side) {
  const base = langOf(side).split('-')[0];
  return PHRASE_LANGS.includes(base) ? base : 'en';
}

function openPhraseSheet(side) {
  phraseLang = phraseLangFor(otherSide(side)); // 默认翻成对方语言
  phraseCat = 'all';
  phraseQuery = '';

  const html = `<input class="search" id="phSearch" type="search" placeholder="搜索中文或目标语言…">
    <div class="cat-row" id="phCats"></div>
    <div class="phrase-lang-row" id="phLangs"></div>
    <div id="phList"></div>
    <p class="field-note" style="margin-top:14px">离线可用：点任意一条进入大字模式，把屏幕直接给对方看。</p>`;

  openSheet('离线常用语', html, (root) => {
    const list = $('#phList', root);
    const cats = $('#phCats', root);
    const langs = $('#phLangs', root);

    const paint = () => {
      cats.innerHTML = [{ id: 'all', label: '全部', icon: '✦' }, ...PHRASE_CATEGORIES]
        .map((c) => `<button class="cat ${c.id === phraseCat ? 'is-on' : ''}" data-cat="${c.id}">${c.icon} ${esc(c.label)}</button>`)
        .join('');
      langs.innerHTML = PHRASE_LANGS.map((l) => `<button class="phrase-lang ${l === phraseLang ? 'is-on' : ''}" data-plang="${l}">${PHRASE_LANG_LABEL[l]}</button>`).join('');

      let items = searchPhrases(phraseQuery, phraseLang);
      if (phraseCat !== 'all') items = items.filter((p) => p.catId === phraseCat);
      if (!items.length) {
        list.innerHTML = '<p class="empty">没有匹配的常用语</p>';
        return;
      }
      list.innerHTML = items.map((p) => `<button class="phrase-item" data-zh="${esc(p.zh)}" data-tr="${esc(phraseText(p, phraseLang))}">
        <span class="p-zh"><b>${esc(p.zh)}</b><small>${esc(phraseText(p, phraseLang))}</small></span>
        <span class="p-act"><svg class="ico"><use href="#i-speaker"/></svg></span>
      </button>`).join('');
    };

    paint();

    $('#phSearch', root).addEventListener('input', (e) => {
      phraseQuery = e.target.value;
      paint();
    });

    cats.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cat]');
      if (!btn) return;
      phraseCat = btn.dataset.cat;
      paint();
    });

    langs.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-plang]');
      if (!btn) return;
      phraseLang = btn.dataset.plang;
      paint();
    });

    list.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-zh]');
      if (!btn) return;
      openBigCard(btn.dataset.zh, btn.dataset.tr, phraseLang);
    });
  });
}

/* ---------------- 大字卡 ---------------- */

let bigCard = { text: '', lang: 'en' };

function openBigCard(orig, text, lang) {
  bigCard = { text, lang };
  $('#bcOrig').textContent = orig;
  $('#bcText').textContent = text;
  $('#bigcard').hidden = false;
  speak(text, lang, { rate: state.prefs.rate });
}

function closeBigCard() {
  $('#bigcard').hidden = true;
  stopSpeaking();
}

/* ---------------- 历史 ---------------- */

function openHistorySheet() {
  if (!state.turns.length) {
    openSheet('历史记录', '<p class="empty">还没有对话记录</p>');
    return;
  }
  const rows = state.turns.slice().reverse().map((t) => {
    const lang = langByCode(t.fromLang);
    return `<div class="phrase-item" style="align-items:flex-start">
      <span class="p-zh">
        <b>${esc(t.text)}</b>
        <small>${esc(t.translated || '（未翻译）')}</small>
        <small style="color:var(--faint)">${lang.short} · ${clock(t.ts)}</small>
      </span>
      <button class="p-act" data-act="hist-speak" data-id="${t.id}"><svg class="ico"><use href="#i-speaker"/></svg></button>
    </div>`;
  }).join('');

  const html = `${rows}
    <div style="display:flex;gap:8px;margin-top:16px">
      <button class="ghost" id="clearHist" style="flex:1;height:44px;border:1px solid rgba(251,113,133,.4);color:var(--danger);border-radius:12px">清空历史</button>
    </div>`;

  openSheet('历史记录', html, (root) => {
    root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act="hist-speak"]');
      if (!btn) return;
      const turn = state.turns.find((t) => t.id === btn.dataset.id);
      if (turn) speak(turn.translated || turn.text, turn.toLang || turn.fromLang, { rate: state.prefs.rate });
    });
    $('#clearHist', root)?.addEventListener('click', () => {
      state.turns = [];
      saveTurns();
      renderAllButLive();
      closeSheet();
      toast('历史已清空');
    });
  });
}

/* ---------------- 设置 ---------------- */

function openSettingsSheet() {
  const p = state.prefs;
  const a = langByCode(p.langA);
  const b = langByCode(p.langB);
  const html = `
    <div class="field" data-row="langA">
      <div><div class="field-label">我的语言</div><div class="field-note">下半屏，你说话用</div></div>
      <button class="field-value" data-pick="A">${esc(a.label)} ›</button>
    </div>
    <div class="field" data-row="langB">
      <div><div class="field-label">对方语言</div><div class="field-note">上半屏，对方说话用</div></div>
      <button class="field-value" data-pick="B">${esc(b.label)} ›</button>
    </div>
    <div class="field">
      <div><div class="field-label">对坐模式</div><div class="field-note">上半屏旋转 180°，方便对面的人看</div></div>
      <button class="switch ${p.faceToFace ? 'is-on' : ''}" data-toggle="faceToFace" aria-label="对坐模式"></button>
    </div>
    <div class="field">
      <div><div class="field-label">自动朗读</div><div class="field-note">翻译完直接用系统语音念出来</div></div>
      <button class="switch ${p.autoSpeak ? 'is-on' : ''}" data-toggle="autoSpeak" aria-label="自动朗读"></button>
    </div>
    <div class="field">
      <div><div class="field-label">试听朗读</div><div class="field-note">没声音时先看手机侧边静音开关和音量（系统语音数：${voiceCount()}）</div></div>
      <button class="field-value" data-test-tts="1">▶ 试听</button>
    </div>
    <div class="field">
      <div><div class="field-label">朗读语速</div><div class="field-note" id="rateNote">${p.rate.toFixed(2)}×</div></div>
      <input class="slider" type="range" min="0.7" max="1.3" step="0.05" value="${p.rate}" id="rateSlider">
    </div>
    <div class="field">
      <div><div class="field-label">大字模式</div><div class="field-note">对话文字更大，适合给对面看</div></div>
      <button class="switch ${p.bigText ? 'is-on' : ''}" data-toggle="bigText" aria-label="大字模式"></button>
    </div>
    <div class="field">
      <div>
        <div class="field-label">听译朗读时暂停识别</div>
        <div class="field-note">朗读总在对方停顿 3 秒后开始；开始朗读后暂停识别，避免把自己的声音收进去</div>
      </div>
      <button class="switch ${p.pauseAsrOnSpeak ? 'is-on' : ''}" data-toggle="pauseAsrOnSpeak" aria-label="朗读时暂停识别"></button>
    </div>

    <p class="section-title">关于</p>
    <div class="field">
      <div>
        <div class="field-label">翻译引擎</div>
        <div class="field-note">浏览器内置翻译 → Google → MyMemory，自动降级</div>
      </div>
    </div>
    <div class="field">
      <div>
        <div class="field-label">语音识别</div>
        <div class="field-note">${asrSupported ? '可用' : '当前浏览器不支持，请用键盘输入'}${isIOS ? ' · iOS 由 Safari 提供，需联网' : ''}</div>
      </div>
    </div>
    ${isIOS && !window.navigator.standalone ? `<div class="field"><div><div class="field-label">装到主屏幕</div><div class="field-note">Safari 点「分享」→「添加到主屏幕」，之后像 App 一样打开</div></div></div>` : ''}
    <div class="field">
      <div><div class="field-label">隐私</div><div class="field-note">对话只存在本机，不上传服务器</div></div>
    </div>
    <div style="display:flex;gap:8px;margin-top:16px">
      <button class="ghost" id="clearCache" style="flex:1;height:44px;border:1px solid var(--line);border-radius:12px">清空翻译缓存</button>
      <button class="ghost" id="clearAll" style="flex:1;height:44px;border:1px solid rgba(251,113,133,.4);color:var(--danger);border-radius:12px">清空对话</button>
    </div>
    <p class="field-note" style="margin-top:14px;text-align:center">双人对译 ${APP_VERSION} · 本地优先 · 免费引擎</p>`;

  openSheet('设置', html, (root) => {
    $$('[data-pick]', root).forEach((btn) => {
      btn.addEventListener('click', () => openLangSheet(btn.dataset.pick, true));
    });

    $$('[data-toggle]', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.toggle;
        state.prefs[key] = !state.prefs[key];
        savePrefs();
        applyPrefs();
        btn.classList.toggle('is-on', Boolean(state.prefs[key]));
      });
    });

    const slider = $('#rateSlider', root);
    slider?.addEventListener('input', () => {
      state.prefs.rate = Number(slider.value);
      const note = $('#rateNote', root);
      if (note) note.textContent = `${state.prefs.rate.toFixed(2)}×`;
      savePrefs();
    });
    slider?.addEventListener('change', () => {
      speak('语速已调整', langOf('B'), { rate: state.prefs.rate });
    });

    $('[data-test-tts]', root)?.addEventListener('click', () => {
      const lang = langOf('B');
      const base = lang.split('-')[0];
      const sample = phraseText(
        { zh: '你好！', en: 'Hello!', ja: 'こんにちは！', ko: '안녕하세요!', es: '¡Hola!' },
        PHRASE_LANGS.includes(base) ? base : 'en',
      );
      primeAudio();
      speak(sample, lang, { rate: state.prefs.rate });
      toast(`朗读测试：${sample}`);
    });

    $('#clearCache', root)?.addEventListener('click', () => {
      clearTranslationCache();
      toast('翻译缓存已清空');
    });

    $('#clearAll', root)?.addEventListener('click', () => {
      state.turns = [];
      saveTurns();
      renderAllButLive();
      closeSheet();
      toast('对话已清空');
    });
  });
}

/* ---------------- 连续听译 ---------------- */

const live = {
  engine: new SpeechEngine(),      // 正向：源语言 → 目标语言
  engineRev: new SpeechEngine(),   // 反向：目标语言 → 源语言（双向常驻）
  dual: false,                     // 是否处于双向模式
  revDead: false,                  // 反向识别启动失败（设备不支持双开）
  on: false,
  src: null,
  dst: null,
  speak: false,
  speaking: false,   // 正在朗读：这期间收到的识别结果一律丢弃，防自我循环
  ttsEndedAt: 0,     // 上一次朗读结束的时间，用来丢掉回声尾巴
  speakTimer: null,  // 停顿 3 秒后朗读的计时器
  activeSrc: null,   // 本次会话真正在用的方向（换语言不打断，停止后才生效）
  activeDst: null,
  items: [],
  interim: '',
  interimRev: '',
  cand: [],          // 双向模式下暂存候选，避免同一句话被两个引擎各记一遍
  candTimer: null,
  queue: Promise.resolve(),
  seq: 0,
};

/* ---- 语种脚本判定：挡掉"用英语模型听中文"这类明显串台的输出 ---- */

const SCRIPT_BY_LANG = { zh: 'cjk', ja: 'cjk', ko: 'hangul', ar: 'arabic', ru: 'cyrillic', th: 'thai' };
const SCRIPT_RE = {
  cjk: /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/g,
  hangul: /[\uac00-\ud7af]/g,
  arabic: /[\u0600-\u06ff]/g,
  cyrillic: /[\u0400-\u04ff]/g,
  thai: /[\u0e00-\u0e7f]/g,
  latin: /[A-Za-z\u00c0-\u024f]/g,
};
const scriptOf = (code) => SCRIPT_BY_LANG[String(code || 'en').split('-')[0]] || 'latin';

function matchesScript(text, script) {
  const letters = String(text).replace(/[\s\d\p{P}\p{S}]/gu, '');
  if (!letters) return false;
  const hits = (letters.match(SCRIPT_RE[script]) || []).length;
  return hits / letters.length >= 0.5;
}

function renderLiveList() {
  const body = $('#liveBody');
  if (!body) return;
  const stick = body.dataset.stick !== '0';

  if (!live.items.length && !live.interim && !live.interimRev) {
    body.innerHTML = live.on
      ? '<p class="live-empty">正在听…说一句试试<br><span class="live-sub">识别到的内容会立刻出现在这里</span></p>'
      : '<p class="live-empty">点下面的按钮开始<br>之后它会一直听，说一句翻一句</p>';
    return;
  }

  const rows = live.items.map((it) => {
    const cls = it.status === 'error' ? 'live-row is-error' : (it.dir === 'rev' ? 'live-row is-rev' : 'live-row');
    const dst = it.status === 'pending'
      ? '翻译中…'
      : (it.status === 'error' ? '这句没翻出来，已跳过' : it.translated);
    const tag = live.dual && it.from && it.to
      ? `<span class="dir">${liveChipName(it.from)} → ${liveChipName(it.to)}</span>`
      : '';
    return `<div class="${cls}">${tag}<p class="src">${esc(it.text)}</p><p class="dst">${esc(dst)}</p></div>`;
  });

  if (live.interim) {
    const tag = live.dual ? `<span class="dir">${liveChipName(live.activeSrc)} → ${liveChipName(live.activeDst)}</span>` : '';
    rows.push(`<div class="live-row is-live">${tag}<p class="src">${esc(live.interim)}</p><p class="dst">识别中</p></div>`);
  }
  if (live.interimRev) {
    const tag = live.dual ? `<span class="dir">${liveChipName(live.activeDst)} → ${liveChipName(live.activeSrc)}</span>` : '';
    rows.push(`<div class="live-row is-live is-rev">${tag}<p class="src">${esc(live.interimRev)}</p><p class="dst">识别中</p></div>`);
  }

  body.innerHTML = rows.join('');
  if (stick) body.scrollTop = body.scrollHeight;
}

const liveChipName = (code) => langByCode(code).label.replace('（普通话）', '').split(' ')[0];

function updateLiveUI() {
  $('#liveMode')?.classList.toggle('is-listening', live.on);

  const btn = $('#liveToggle');
  if (btn) {
    btn.textContent = live.on ? '停止听译' : '开始听译';
    btn.classList.toggle('is-on', live.on);
  }
  const hint = $('#liveHint');
  if (hint) {
    const pending = live.on
      && (live.src !== live.activeSrc || live.dst !== live.activeDst);
    if (pending) {
      hint.textContent = `本次仍是 ${liveChipName(live.activeSrc)} → ${liveChipName(live.activeDst)}；`
        + `停止后重新开始即切换为 ${liveChipName(live.src)} → ${liveChipName(live.dst)}`;
    } else if (live.on) {
      const dirs = live.dual
        ? `${liveChipName(live.activeSrc)} ↔ ${liveChipName(live.activeDst)} 双向`
        : `${liveChipName(live.activeSrc)} → ${liveChipName(live.activeDst)}`;
      hint.textContent = live.speak
        ? `正在听（${dirs}）…停顿 3 秒后朗读`
        : `正在听（${dirs}）…说一句翻一句`;
    } else {
      hint.textContent = '需联网 · 会持续占用麦克风，建议插着电用';
    }
  }
  const srcBtn = $('#liveSrcBtn');
  if (srcBtn) srcBtn.textContent = liveChipName(live.src || state.prefs.langA);
  const dstBtn = $('#liveDstBtn');
  if (dstBtn) dstBtn.textContent = liveChipName(live.dst || state.prefs.langB);
  $('#liveSpeakBtn')?.classList.toggle('is-on', live.speak);
}

function openLive() {
  stopAllListening();
  stopSpeaking();
  live.src = live.src || state.prefs.langA;
  live.dst = live.dst || state.prefs.langB;
  const el = $('#liveMode');
  if (el) el.hidden = false;
  renderLiveList();
  updateLiveUI();
}

function closeLive() {
  live.engine.abort();
  live.engineRev.abort();
  clearTimeout(live.speakTimer);
  clearTimeout(live.candTimer);
  live.speakTimer = null;
  live.candTimer = null;
  live.cand = [];
  stopSpeaking();
  live.speaking = false;
  live.on = false;
  live.interim = '';
  live.interimRev = '';
  live.items = [];
  renderLiveList();
  updateLiveUI();
  const el = $('#liveMode');
  if (el) el.hidden = true;
}

async function translateLiveItem(item) {
  try {
    const res = await translate(item.text, item.from, item.to);
    item.translated = res.text;
    item.status = 'ok';
  } catch (err) {
    item.status = 'error';
    item.error = err?.message || '';
  }
  renderLiveList();
  // 翻译完不立刻念，等"停顿计时"到点统一念（见 scheduleLiveSpeak）
  if (live.speak && item.status === 'ok') scheduleLiveSpeak();
}

const LIVE_SPEAK_PAUSE_MS = 3000;

/** 每来一句就重置计时：连续有人在说时一直不念，等真停了 3 秒才念。 */
function scheduleLiveSpeak() {
  if (!live.speak) return;
  clearTimeout(live.speakTimer);
  live.speakTimer = setTimeout(flushLiveSpeak, LIVE_SPEAK_PAUSE_MS);
}

/** 把「已翻译但还没念过」的句子一次性念出来；双向时按目标语言分组，依次念。 */
function flushLiveSpeak() {
  live.speakTimer = null;
  if (!live.speak) return;
  const pending = live.items.filter((it) => it.status === 'ok' && !it.spoken);
  if (!pending.length) return;

  pending.forEach((it) => { it.spoken = true; });

  const groups = new Map();
  for (const it of pending) {
    const key = it.to || live.activeDst || live.dst;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it.translated);
  }
  const entries = [...groups.entries()];
  traceLine('LIVE', 'speak-batch', `${pending.length} 句 / ${entries.length} 语种`);

  const speakGroup = (index) => {
    if (index >= entries.length) return;
    const [lang, texts] = entries[index];
    speak(texts.join(' '), lang, {
      rate: state.prefs.rate,
      volume: 0.7,
      onstart: () => { live.speaking = true; },
      onend: () => { live.speaking = false; live.ttsEndedAt = Date.now(); speakGroup(index + 1); },
      onerror: () => { live.speaking = false; live.ttsEndedAt = Date.now(); speakGroup(index + 1); },
      onfail: () => { live.speaking = false; live.ttsEndedAt = Date.now(); speakGroup(index + 1); },
    });
  };
  speakGroup(0);
}

/**
 * 收到一段识别结果。
 * dir='fwd'：识别的是源语言；dir='rev'：识别的是目标语言。
 * 双向模式下两个引擎会同时听到同一句话，所以先放进候选池，
 * 700ms 内只采纳第一个（后到的通常是把同一段声音用别的语种硬解出来的乱码）。
 */
function handleLiveSegment(text, dir = 'fwd') {
  const inSpeakWindow = live.speaking && state.prefs.pauseAsrOnSpeak;
  const inTail = !state.prefs.pauseAsrOnSpeak && Date.now() - live.ttsEndedAt < 350;
  if (inSpeakWindow || inTail) {
    traceLine('LIVE', 'drop-echo', text.slice(0, 16));
    return;
  }

  const from = dir === 'rev' ? live.activeDst : live.activeSrc;
  const to = dir === 'rev' ? live.activeSrc : live.activeDst;

  // 用错了语种模型硬解出来的结果，文字形态通常对不上，直接丢
  if (!matchesScript(text, scriptOf(from))) {
    traceLine('LIVE', 'drop-script', `${from} ${text.slice(0, 12)}`);
    return;
  }

  if (live.dual && dir === 'rev') {
    // 双向：走候选池，避免同一句话出现两条
    live.cand.push({ dir, text, from, to });
    clearTimeout(live.candTimer);
    live.candTimer = setTimeout(commitCandidates, 700);
    return;
  }
  commitSegment({ dir, text, from, to });
}

/** 攒一小会儿，只保留最早到达的那条（同一段声音只翻一次）。 */
function commitCandidates() {
  live.candTimer = null;
  const list = live.cand;
  live.cand = [];
  if (!list.length) return;
  commitSegment(list[0]);
}

function commitSegment({ dir, text, from, to }) {
  const item = {
    id: ++live.seq, dir, from, to, text, translated: '', status: 'pending', spoken: false,
  };
  live.items.push(item);
  if (live.items.length > 120) live.items = live.items.slice(-120);
  if (dir === 'rev') live.interimRev = '';
  else live.interim = '';
  renderLiveList();
  // 有人还在说：把"停顿后朗读"的计时重置掉
  scheduleLiveSpeak();
  // 串行翻译，避免一瞬间打爆免费接口
  live.queue = live.queue.then(() => translateLiveItem(item));
}

function updateLiveState() {
  live.on = live.engine.listening || live.engineRev.listening;
  if (!live.engine.listening) live.interim = '';
  if (!live.engineRev.listening) live.interimRev = '';
  updateLiveUI();
  renderLiveList();
}

function startLive({ keep = false } = {}) {
  if (live.src === live.dst) {
    toast('听译的两种语言不能相同');
    return;
  }
  // 开麦这一刻锁定方向：之后再换语言也不打断本次会话，停止后才生效
  live.activeSrc = live.src;
  live.activeDst = live.dst;
  // 两种语言脚本不同（中/英、中/俄…）才有双向的意义；同为拉丁字母的双向分不清，仍走单向
  live.dual = scriptOf(live.activeSrc) !== scriptOf(live.activeDst);
  live.revDead = false;

  // 先停朗读再开麦：prime 在 stopSpeaking 后面才不会被立刻取消掉
  stopSpeaking();
  stopAllListening();
  primeAudio();
  clearTimeout(live.speakTimer);
  clearTimeout(live.candTimer);
  live.speakTimer = null;
  live.candTimer = null;
  live.cand = [];
  live.speaking = false;
  live.interim = '';
  live.interimRev = '';
  if (!keep) {
    live.items = [];
    live.seq = 0;
    renderLiveList();
  }

  const startEngine = (engine, lang, dir) => engine.start({
    lang,
    mode: 'continuous',
    onSegment: (text) => handleLiveSegment(text, dir),
    onInterim: (text) => {
      if (dir === 'rev') live.interimRev = text;
      else live.interim = text;
      renderLiveList();
    },
    onState: updateLiveState,
    onError: (err) => {
      if (dir === 'rev') {
        // 反向引擎起不来（多数是系统不允许同时开两路）：退回单向，别影响正向
        live.revDead = true;
        live.dual = false;
        live.interimRev = '';
        updateLiveState();
        toast('这台设备不支持双向同时识别，已切回单向');
        traceLine('LIVE', 'rev-dead', err.message);
        return;
      }
      toast(err.message);
      updateLiveState();
    },
  });

  try {
    startEngine(live.engine, live.activeSrc, 'fwd');
    if (live.dual) {
      setTimeout(() => {
        if (!live.on) return;          // 正向都没起来就不折腾反向
        try {
          startEngine(live.engineRev, live.activeDst, 'rev');
        } catch (err) {
          live.revDead = true;
          live.dual = false;
          traceLine('LIVE', 'rev-fail', err.message);
          updateLiveState();
        }
      }, 350);
    }
  } catch (err) {
    toast(err.message || '无法开始听译');
    updateLiveState();
  }
}

/**
 * 一键互换：中文→英语 变成 英语→中文。
 * 正在听的时候**不打断识别**——本次会话仍按原方向继续，停止后重新开始才切换。
 */
function swapLiveLangs() {
  if (!live.src || !live.dst) {
    live.src = live.src || state.prefs.langA;
    live.dst = live.dst || state.prefs.langB;
  }
  const tmp = live.src;
  live.src = live.dst;
  live.dst = tmp;

  updateLiveUI();
  if (live.on) {
    toast(`已设为 ${liveChipName(live.src)} → ${liveChipName(live.dst)}，停止后重新开始生效`, 3000);
  } else {
    toast(`${liveChipName(live.src)} → ${liveChipName(live.dst)}`);
  }
}

function toggleLive() {
  if (live.on) {
    live.engine.stop('user');
    live.engineRev.stop('user');
  } else {
    startLive();
  }
}

function pickLiveLang(which) {
  const cur = which === 'src' ? live.src : live.dst;
  const html = `<p class="field-note">${which === 'src' ? '要听哪种语言' : '翻译成哪种语言'}</p>
    <div class="lang-grid">
      ${LANGS.map((l) => `<button class="lang-opt ${l.code === cur ? 'is-current' : ''}" data-lang="${l.code}">
        <span class="badge">${esc(l.short)}</span><span>${esc(l.label)}</span>
      </button>`).join('')}
    </div>`;
  openSheet(which === 'src' ? '听到的语言' : '翻译成', html, (root) => {
    $$('[data-lang]', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        const code = btn.dataset.lang;
        if (which === 'src') live.src = code;
        else live.dst = code;
        // 两侧撞车就自动换掉另一边，避免自己翻自己
        if (live.src === live.dst) {
          const fallback = state.prefs.langA === code ? state.prefs.langB : state.prefs.langA;
          if (which === 'src') live.dst = fallback;
          else live.src = fallback;
        }
        closeSheet();
        updateLiveUI();
        // 同样不打断正在进行的听译：新方向等停止后重新开始才生效
        if (live.on) {
          toast(`已设为 ${liveChipName(live.src)} → ${liveChipName(live.dst)}，停止后重新开始生效`, 3000);
        }
      });
    });
  });
}

/* ---------------- 事件绑定 ---------------- */

function bind() {
  $$('[data-mic]').forEach((el) => {
    el.addEventListener('click', () => onMicTap(el.dataset.mic));
  });

  $$('[data-lang-btn]').forEach((el) => {
    el.addEventListener('click', () => openLangSheet(el.dataset.langBtn));
  });

  $$('[data-kb-btn]').forEach((el) => {
    el.addEventListener('click', () => openKeyboardSheet(el.dataset.kbBtn));
  });

  $$('[data-phrase-btn]').forEach((el) => {
    el.addEventListener('click', () => openPhraseSheet(el.dataset.phraseBtn));
  });

  $('#swapBtn')?.addEventListener('click', () => {
    const a = state.prefs.langA;
    state.prefs.langA = state.prefs.langB;
    state.prefs.langB = a;
    savePrefs();
    stopAllListening();
    applyPrefs();
    renderAllButLive();
    toast(`${langByCode(state.prefs.langA).short} ⇄ ${langByCode(state.prefs.langB).short}`);
  });

  $('#faceBtn')?.addEventListener('click', () => {
    state.prefs.faceToFace = !state.prefs.faceToFace;
    savePrefs();
    applyPrefs();
    toast(state.prefs.faceToFace ? '对坐模式：上半屏朝向对方' : '对坐模式已关闭');
  });

  $('#histBtn')?.addEventListener('click', openHistorySheet);
  $('#setBtn')?.addEventListener('click', openSettingsSheet);

  // 连续听译
  $('#liveBtn')?.addEventListener('click', openLive);
  $('#liveClose')?.addEventListener('click', closeLive);
  $('#liveToggle')?.addEventListener('click', toggleLive);
  $('#liveSrcBtn')?.addEventListener('click', () => pickLiveLang('src'));
  $('#liveDstBtn')?.addEventListener('click', () => pickLiveLang('dst'));
  $('#liveSwapBtn')?.addEventListener('click', swapLiveLangs);
  $('#liveSpeakBtn')?.addEventListener('click', () => {
    live.speak = !live.speak;
    if (live.speak) {
      primeAudio();          // 在用户手势里解锁朗读
      scheduleLiveSpeak();   // 已经有译文的，3 秒后开念
    } else {
      clearTimeout(live.speakTimer);
      live.speakTimer = null;
      stopSpeaking();
      live.speaking = false;
    }
    updateLiveUI();
    toast(live.speak ? '已开启朗读：停顿 3 秒后念，戴耳机可避免回声' : '已关闭朗读');
  });
  const liveBody = $('#liveBody');
  liveBody?.addEventListener('scroll', () => {
    const nearBottom = liveBody.scrollHeight - liveBody.scrollTop - liveBody.clientHeight < 40;
    liveBody.dataset.stick = nearBottom ? '1' : '0';
  }, { passive: true });

  // 抽屉关闭
  sheet?.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closeSheet();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#bigcard')?.hidden) { closeBigCard(); return; }
    if (!$('#liveMode')?.hidden) { closeLive(); return; }
    if (!sheet.hidden) closeSheet();
  });

  // 对话流里的按钮
  for (const side of ['A', 'B']) {
    const stream = $(`[data-stream="${side}"]`);
    if (!stream) continue;

    stream.addEventListener('scroll', () => {
      const nearBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 40;
      stream.dataset.stick = nearBottom ? '1' : '0';
    }, { passive: true });

    stream.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      const msg = e.target.closest('[data-turn]');
      if (!msg) return;
      const turn = state.turns.find((t) => t.id === msg.dataset.turn);
      if (!turn) return;

      const act = btn?.dataset.act;
      if (act === 'retry') {
        runTranslation(turn);
        return;
      }
      if (act === 'speak') {
        speak(textInLang(turn, langOf(side)) || turn.text, langOf(side), { rate: state.prefs.rate });
        return;
      }
      if (act === 'copy') {
        copyText(turn.translated || turn.text);
        return;
      }
      // 点气泡本体：翻译失败时重试，否则重读
      if (turn.status === 'error') {
        runTranslation(turn);
      } else if (turn.status === 'ok') {
        speak(textInLang(turn, langOf(side)) || turn.text, langOf(side), { rate: state.prefs.rate });
      }
    });
  }

  // 大字卡
  $('#bcSpeak')?.addEventListener('click', (e) => {
    e.stopPropagation();
    speak(bigCard.text, bigCard.lang, { rate: state.prefs.rate });
  });
  $('#bcClose')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeBigCard();
  });
  $('#bigcard')?.addEventListener('click', (e) => {
    if (e.target.id === 'bigcard') closeBigCard();
  });

  // 离线条
  $('#offlinePhraseBtn')?.addEventListener('click', () => openPhraseSheet('B'));

  // 首次触摸解锁 iOS 音频
  document.addEventListener('pointerdown', () => primeAudio(), { once: true });

  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);

  bindVisibilityStop(engines.A);
  bindVisibilityStop(engines.B);
}

function setOfflineBanner(offline) {
  const bar = $('#offlineBar');
  if (bar) bar.hidden = !offline;
}

function updateOnline() {
  setOfflineBanner(navigator.onLine === false);
}

/* ---------------- 启动 ---------------- */

function seedDemo() {
  const now = Date.now();
  state.turns = [
    {
      id: uid(), side: 'A', fromLang: 'zh-CN', toLang: 'en-US',
      text: '你好，请问这附近有地铁站吗？', translated: 'Hello, is there a subway station near here?',
      status: 'ok', ts: now - 60000, provider: 'google', error: '',
    },
    {
      id: uid(), side: 'B', fromLang: 'en-US', toLang: 'zh-CN',
      text: 'Yes, go straight and turn left at the corner.', translated: '有的，直走然后在拐角左转。',
      status: 'ok', ts: now - 30000, provider: 'google', error: '',
    },
  ];
  renderAllButLive();
}

function boot() {
  loadPrefs();
  loadTurns();
  applyPrefs();
  bind();
  ensureDebugPanel();
  setTtsTracer((event, detail) => traceLine('TTS', event, detail));
  live.engine.onTrace = (event, detail) => traceLine('LIVE', event, detail);
  live.engineRev.onTrace = (event, detail) => traceLine('LIVE-R', event, detail);
  bindVisibilityStop(live.engine);
  bindVisibilityStop(live.engineRev);
  // iOS 上 navigator.onLine 启动瞬间可能误报离线，别据此显示横幅；
  // 只认真实发生的 offline 事件和翻译失败。
  setOfflineBanner(false);
  renderAllButLive();

  if (new URLSearchParams(location.search).has('demo')) seedDemo();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* http 下会失败，不影响使用 */ });
    });
  }

  if (!asrSupported) {
    setTimeout(() => toast('当前浏览器不支持语音识别，可用键盘输入或常用语'), 1200);
  }

  try {
    if (!localStorage.getItem('dlt.seen.v1')) {
      localStorage.setItem('dlt.seen.v1', '1');
      setTimeout(() => toast('上半屏已倒转，方便对面的人看；点「对坐」可关闭'), 2200);
    }
  } catch { /* 忽略 */ }

  // 字体/布局晚到时补一次滚动，避免最新一句被切在边缘
  window.addEventListener('load', () => {
    renderPanel('A');
    renderPanel('B');
  });
  document.fonts?.ready?.then(() => {
    for (const side of ['A', 'B']) {
      const stream = $(`[data-stream="${side}"]`);
      if (stream && stream.dataset.stick !== '0') stream.scrollTop = stream.scrollHeight;
    }
  });

  if (new URLSearchParams(location.search).has('debug')) {
    // 调试钩子：方便在控制台/自动化里驱动听译流程
    window.__duiyi = {
      live, state, handleLiveSegment, flushLiveSpeak, speak,
    };
    setTimeout(() => {
      const m = (el) => (el ? `${el.clientWidth}/${el.scrollWidth}/${el.offsetWidth}` : '-');
      document.title = `DBG vw=${window.innerWidth} dw=${document.documentElement.clientWidth} `
        + `app=${m($('.app'))} rail=${m($('.rail'))} `
        + `pB=${m($('.panel-b'))} sB=${m($('[data-stream="B"]'))} `
        + `pA=${m($('.panel-a'))} sA=${m($('[data-stream="A"]'))}`;
    }, 500);
  }
}

boot();
