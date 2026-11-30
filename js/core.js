// core.js —— 纯逻辑层（不碰 DOM / 不碰网络），可在 Node 里直接跑测试。
// 负责：语言表、各翻译源的 URL 拼装、文本分块、LRU 缓存。

/**
 * 语言表。code 同时用于语音识别与语音合成（BCP-47），
 * google / mymemory 是各接口自己的方言，单独映射，避免踩坑。
 */
export const LANGS = [
  { code: 'zh-CN', label: '中文（普通话）', short: '中', google: 'zh-CN', mymemory: 'zh-CN', tts: 'zh-CN' },
  { code: 'zh-TW', label: '中文（台湾）', short: '繁', google: 'zh-TW', mymemory: 'zh-TW', tts: 'zh-TW' },
  { code: 'en-US', label: '英语 English', short: 'EN', google: 'en', mymemory: 'en-US', tts: 'en-US' },
  { code: 'ja-JP', label: '日语 日本語', short: '日', google: 'ja', mymemory: 'ja-JP', tts: 'ja-JP' },
  { code: 'ko-KR', label: '韩语 한국어', short: '한', google: 'ko', mymemory: 'ko-KR', tts: 'ko-KR' },
  { code: 'es-ES', label: '西班牙语 Español', short: 'ES', google: 'es', mymemory: 'es-ES', tts: 'es-ES' },
  { code: 'fr-FR', label: '法语 Français', short: 'FR', google: 'fr', mymemory: 'fr-FR', tts: 'fr-FR' },
  { code: 'de-DE', label: '德语 Deutsch', short: 'DE', google: 'de', mymemory: 'de-DE', tts: 'de-DE' },
  { code: 'ru-RU', label: '俄语 Русский', short: 'RU', google: 'ru', mymemory: 'ru-RU', tts: 'ru-RU' },
  { code: 'th-TH', label: '泰语 ไทย', short: 'TH', google: 'th', mymemory: 'th-TH', tts: 'th-TH' },
  { code: 'vi-VN', label: '越南语 Tiếng Việt', short: 'VI', google: 'vi', mymemory: 'vi-VN', tts: 'vi-VN' },
  { code: 'it-IT', label: '意大利语 Italiano', short: 'IT', google: 'it', mymemory: 'it-IT', tts: 'it-IT' },
  { code: 'pt-BR', label: '葡萄牙语 Português', short: 'PT', google: 'pt', mymemory: 'pt-BR', tts: 'pt-BR' },
  { code: 'ar-SA', label: '阿拉伯语 العربية', short: 'AR', google: 'ar', mymemory: 'ar-SA', tts: 'ar-SA', rtl: true },
];

const LANG_MAP = new Map(LANGS.map((l) => [l.code, l]));

/** 取语言配置，未知 code 回落到英语，保证 UI 永不炸。 */
export function langByCode(code) {
  return LANG_MAP.get(code) || LANG_MAP.get('en-US');
}

/** 语言显示名（短），用于按钮。 */
export function shortLabel(code) {
  return langByCode(code).short;
}

/**
 * Google 免费翻译接口（client=gtx，实测带 CORS 头，可浏览器直连）。
 * 语言参数用 Google 自己的代码，不能用 BCP-47 全称。
 */
export function googleUrl(from, to, text) {
  const sl = langByCode(from).google;
  const tl = langByCode(to).google;
  const q = encodeURIComponent(text);
  return `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${q}`;
}

/** 解析 Google gtx 的嵌套数组，拼接所有分段。 */
export function parseGoogle(data) {
  if (!Array.isArray(data) || !Array.isArray(data[0])) return '';
  return data[0]
    .map((seg) => (Array.isArray(seg) ? seg[0] : ''))
    .filter((s) => typeof s === 'string')
    .join('')
    .trim();
}

/** MyMemory 免费接口，单次请求不宜超过 ~500 字节。 */
export function myMemoryUrl(from, to, text) {
  const sl = langByCode(from).mymemory;
  const tl = langByCode(to).mymemory;
  return `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${sl}|${tl}`;
}

export function parseMyMemory(data) {
  const t = data?.responseData?.translatedText;
  if (typeof t !== 'string') return '';
  // 这个接口出错时会用 200 包一段英文提示，过滤掉，交给上层降级。
  if (/^(MYMEMORY WARNING|QUERY LENGTH LIMIT|PLEASE SELECT TWO DISTINCT)/i.test(t)) return '';
  return t.trim();
}

/**
 * 按句子边界切分长文本，尽量不切开句子。
 * maxChars 是每块上限（含空格），返回数组；空文本返回 []。
 */
export function splitText(text, maxChars = 1500) {
  const src = String(text ?? '').trim();
  if (!src) return [];
  if (src.length <= maxChars) return [src];

  const parts = [];
  const sentences = src.split(/(?<=[。！？!?；;.\n])\s*/);
  let buf = '';
  for (const s of sentences) {
    if (!s) continue;
    if (s.length > maxChars) {
      // 单句超长（没有说话停顿），只能硬切
      if (buf) {
        parts.push(buf);
        buf = '';
      }
      for (let i = 0; i < s.length; i += maxChars) parts.push(s.slice(i, i + maxChars));
      continue;
    }
    if ((buf + s).length > maxChars) {
      parts.push(buf);
      buf = s;
    } else {
      buf += s;
    }
  }
  if (buf) parts.push(buf);
  return parts.filter((p) => p.trim());
}

/** 中文一个字占 3 字节，按字节再切一刀（MyMemory 之类的接口按字节限长）。 */
export function splitByBytes(text, maxBytes = 450) {
  const src = String(text ?? '');
  if (!src) return [];
  const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  const size = (s) => (encoder ? encoder.encode(s).length : s.length);
  if (size(src) <= maxBytes) return [src];

  const out = [];
  let buf = '';
  for (const ch of src) {
    if (size(buf + ch) > maxBytes) {
      if (buf) out.push(buf);
      buf = ch;
    } else {
      buf += ch;
    }
  }
  if (buf) out.push(buf);
  return out;
}

/** 简单的双语点对点 LRU 缓存，避免同一句话反复打接口。 */
export function createCache(limit = 300) {
  const map = new Map();
  return {
    get(from, to, text) {
      const k = `${from}>${to}>${text}`;
      const hit = map.get(k);
      if (!hit) return null;
      map.delete(k);
      map.set(k, hit); // 刷新为最新
      return hit;
    },
    set(from, to, text, value) {
      const k = `${from}>${to}>${text}`;
      map.set(k, value);
      while (map.size > limit) map.delete(map.keys().next().value);
    },
    get size() {
      return map.size;
    },
    clear() {
      map.clear();
    },
  };
}

/** 语音未出结果时，判断是否值得翻译（避免空白、纯标点）。 */
export function isTranslatable(text) {
  const s = String(text ?? '').trim();
  if (!s) return false;
  return /[\p{L}\p{N}]/u.test(s);
}

/** 去掉识别结果里首尾空白与重复空格，保留标点。 */
export function tidy(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:，。！？；：])/g, '$1')
    .trim();
}
