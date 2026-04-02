// lib/translate.mjs — Traduction automatique des titres d'actu (FR)
// Moteur principal : DeepL API free (DEEPL_API_KEY dans .env)
// Fallback        : @vitalets/google-translate-api si pas de clé DeepL
// Stratégie : cache persistant MD5, batch DeepL (N textes = 1 requête),
//             timeout global, dégradation silencieuse.

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';

const __dirname      = dirname(fileURLToPath(import.meta.url));
const CACHE_PATH     = join(__dirname, '../runs/translate_cache.json');
const TARGET_LANG    = 'FR';
const TOTAL_TIMEOUT  = 25000;
const CACHE_MAX_AGE_MS = 7 * 24 * 3600_000;

// DeepL free tier endpoint
const DEEPL_ENDPOINT = 'https://api-free.deepl.com/v2/translate';

const FR_CHARS = /[àâäçéèêëîïôùûüœæ]/;
function isFrench(text) {
  if (!text) return true;
  const words = text.split(/\s+/).length;
  const frWords = (text.match(/\b(le|la|les|un|une|des|du|au|aux|de|en|est|sont|par|sur|dans|avec|pour|qui|que|ces|leur|leurs)\b/gi) || []).length;
  return (frWords / words > 0.20) || FR_CHARS.test(text);
}

function hashText(t) {
  return crypto.createHash('md5').update(t).digest('hex').slice(0, 16);
}

function loadCache() {
  try {
    if (!existsSync(CACHE_PATH)) return {};
    const raw = JSON.parse(readFileSync(CACHE_PATH, 'utf8'));
    const now = Date.now();
    for (const [k, v] of Object.entries(raw)) {
      if (v.ts && now - v.ts > CACHE_MAX_AGE_MS) delete raw[k];
    }
    return raw;
  } catch { return {}; }
}

function saveCache(cache) {
  try { writeFileSync(CACHE_PATH, JSON.stringify(cache)); } catch {}
}

// ── DeepL batch translate (1 requête HTTP pour N textes) ──────────────────
async function deeplBatch(texts, apiKey) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(DEEPL_ENDPOINT, {
      method: 'POST',
      headers: {
        'Authorization': `DeepL-Auth-Key ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: texts, target_lang: TARGET_LANG }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      const err = await res.text().catch(() => res.status);
      console.warn(`[translate] DeepL HTTP ${res.status}: ${String(err).substring(0, 80)}`);
      return null;
    }
    const data = await res.json();
    return data.translations.map(t => t.text);
  } catch (e) {
    clearTimeout(timer);
    console.warn('[translate] DeepL error:', e.message?.substring(0, 80));
    return null;
  }
}

// ── Google Translate fallback (1 requête / texte) ─────────────────────────
let _googleTranslate = null;
async function googleTranslateFallback(texts) {
  try {
    if (!_googleTranslate) {
      const mod = await import('@vitalets/google-translate-api');
      _googleTranslate = mod.translate;
    }
    const results = [];
    for (const text of texts) {
      try {
        const { text: fr } = await _googleTranslate(text, { to: 'fr' });
        results.push(fr);
      } catch {
        results.push(text);
      }
      await new Promise(r => setTimeout(r, 400));
    }
    return results;
  } catch {
    return texts;
  }
}

/**
 * Traduit un tableau de strings en français.
 * Utilise DeepL si DEEPL_API_KEY est défini, sinon Google Translate.
 * Les items déjà en français ou en cache sont court-circuités.
 * @param {string[]} texts
 * @returns {Promise<string[]>}
 */
export async function translateTexts(texts) {
  if (!texts || texts.length === 0) return texts;

  const apiKey = process.env.DEEPL_API_KEY;
  const cache  = loadCache();
  const results = [...texts];

  // Remplir depuis le cache
  texts.forEach((text, idx) => {
    if (text && cache[hashText(text)]) results[idx] = cache[hashText(text)].fr;
  });

  // Identifier les items à traduire (non-FR, hors cache)
  const todo = texts
    .map((text, idx) => ({ text, idx }))
    .filter(({ text }) => {
      if (!text || text.length < 4) return false;
      if (isFrench(text)) return false;
      if (cache[hashText(text)]) return false;
      return true;
    });

  if (todo.length === 0) return results;

  const deadline = Date.now() + TOTAL_TIMEOUT;
  const todoTexts = todo.map(t => t.text);
  let translated;

  if (apiKey) {
    // DeepL : batch de 50 max par appel
    translated = [];
    for (let i = 0; i < todoTexts.length; i += 50) {
      if (Date.now() > deadline) {
        console.warn(`[translate] Timeout — ${todoTexts.length - i} items non traduits`);
        translated.push(...todoTexts.slice(i)); // fallback original
        break;
      }
      const batch = todoTexts.slice(i, i + 50);
      const res = await deeplBatch(batch, apiKey);
      translated.push(...(res || batch));
    }
  } else {
    // Fallback Google Translate
    translated = await googleTranslateFallback(todoTexts);
  }

  // Mettre à jour résultats + cache
  todo.forEach(({ idx }, j) => {
    results[idx] = translated[j] ?? texts[idx];
    if (translated[j] && translated[j] !== texts[idx]) {
      cache[hashText(texts[idx])] = { fr: translated[j], ts: Date.now() };
    }
  });

  saveCache(cache);
  return results;
}

/**
 * Traduit les `headline` d'un tableau d'objets newsFeed.
 * Conserve l'original dans `headlineOrig` si traduit.
 */
export async function translateFeed(feed) {
  if (!feed || feed.length === 0) return feed;
  const headlines = feed.map(item => item.headline || '');
  const translated = await translateTexts(headlines);
  return feed.map((item, i) => ({
    ...item,
    headlineOrig: headlines[i] !== translated[i] ? headlines[i] : undefined,
    headline: translated[i] || item.headline,
  }));
}
