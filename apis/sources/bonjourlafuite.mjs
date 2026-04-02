// bonjourlafuite.mjs — Fuites de données françaises (bonjourlafuite.eu.org)
// Source : flux RSS public, pas de clé requise

const FEED_URL = 'https://bonjourlafuite.eu.org/feed.xml';
const TIMEOUT  = 20000;

async function fetchXml(url) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    return await res.text();
  } catch (e) { return null; }
}

// Fiabilité depuis le préfixe emoji dans le titre
function parseReliability(title) {
  if (!title) return 'unknown';
  if (title.startsWith('🟢')) return 'confirmed';
  if (title.startsWith('🟠')) return 'credible';
  if (title.startsWith('🔴')) return 'unreliable';
  return 'unknown';
}

function parseItems(xml) {
  if (!xml) return [];
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  return items.slice(0, 10).map(item => {
    const rawTitle = (item.match(/<title><!\[CDATA\[(.*?)\]\]>/s) || item.match(/<title>(.*?)<\/title>/s))?.[1]?.trim() || '';
    const link     = (item.match(/<link>(.*?)<\/link>/s))?.[1]?.trim() || '';
    const date     = (item.match(/<pubDate>(.*?)<\/pubDate>/s))?.[1]?.trim() || '';
    const desc     = (item.match(/<description><!\[CDATA\[(.*?)\]\]>/s) || item.match(/<description>(.*?)<\/description>/s))?.[1]?.trim() || '';

    // Nettoie le titre (retire l'emoji de fiabilité)
    const title = rawTitle.replace(/^[\u{1F7E2}\u{1F7E0}\u{1F534}]\s*/u, '').trim();

    // Date courte
    const d = new Date(date);
    const dateShort = isNaN(d) ? '' : d.toISOString().substring(0, 10);

    // Champs exposés dans la description (données personnelles mentionnées)
    const fields = [];
    const descText = desc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const patterns = [
      [/nom|prénom/i, 'identité'],
      [/email|e-mail/i, 'emails'],
      [/mot de passe|password/i, 'mdp'],
      [/téléphone|phone/i, 'tél'],
      [/adresse postale|postal/i, 'adresse'],
      [/médical|santé/i, 'santé'],
      [/iban|bancaire|carte bancaire/i, 'bancaire'],
    ];
    for (const [re, label] of patterns) {
      if (re.test(descText)) fields.push(label);
    }

    return {
      title,
      reliability: parseReliability(rawTitle),
      date: dateShort,
      link,
      fields,
      sensitive: fields.includes('santé') || fields.includes('bancaire') || fields.includes('mdp'),
    };
  }).filter(i => i.title);
}

export async function briefing() {
  const xml = await fetchXml(FEED_URL);
  const leaks = parseItems(xml);

  const confirmed   = leaks.filter(l => l.reliability === 'confirmed').length;
  const credible    = leaks.filter(l => l.reliability === 'credible').length;
  const sensitiveN  = leaks.filter(l => l.sensitive).length;

  return {
    source: 'BonjourLaFuite (bonjourlafuite.eu.org)',
    timestamp: new Date().toISOString(),
    leaks,
    summary: { total: leaks.length, confirmed, credible, sensitive: sensitiveN },
    error: xml ? null : 'Feed unreachable',
  };
}

if (process.argv[1]?.endsWith('bonjourlafuite.mjs')) {
  const d = await briefing();
  console.log(JSON.stringify(d, null, 2));
}
