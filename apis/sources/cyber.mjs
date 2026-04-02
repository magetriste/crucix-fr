// cyber.mjs — Surveillance mondiale des cybermenaces
// Sources : Feodo Tracker (CH), Ransomware.live, CIRCL CVE (LU), CERT-FR (ANSSI)
// Toutes gratuites, sans clé, à couverture internationale.

const TIMEOUT = 20000;

async function safeFetch(url, opts = {}) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT);
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return { error: `HTTP ${res.status}` };
    return await res.json();
  } catch (e) { return { error: e.message }; }
}

async function fetchText(url) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    return await res.text();
  } catch (e) { return null; }
}

// Parse RSS CERT-FR
function parseCertFR(xml) {
  if (!xml) return [];
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  return items.slice(0, 10).map(item => {
    const title = (item.match(/<title><!\[CDATA\[(.*?)\]\]>/s) || item.match(/<title>(.*?)<\/title>/s))?.[1]?.trim();
    const link  = (item.match(/<link>(.*?)<\/link>/s))?.[1]?.trim();
    const date  = (item.match(/<pubDate>(.*?)<\/pubDate>/s))?.[1]?.trim();
    return { title, link, date };
  }).filter(i => i.title);
}

// Groupe les victimes ransomware par pays (dernières 48h)
function recentVictims(data) {
  if (!Array.isArray(data)) return { total: 0, byCountry: {}, byGroup: {}, recent: [] };
  const cutoff = Date.now() - 48 * 3600_000;
  const recent = data.filter(v => {
    const d = v.discovered || v.published;
    return d && new Date(d).getTime() > cutoff;
  });
  const byCountry = {};
  const byGroup   = {};
  for (const v of recent) {
    if (v.country) byCountry[v.country] = (byCountry[v.country] || 0) + 1;
    if (v.group_name) byGroup[v.group_name] = (byGroup[v.group_name] || 0) + 1;
  }
  return {
    total: recent.length,
    byCountry,
    byGroup,
    recent: recent.slice(0, 5).map(v => ({
      target: v.post_title, group: v.group_name,
      country: v.country, sector: v.activity,
      date: (v.discovered || v.published)?.substring(0, 10),
    })),
  };
}

// Parse CIRCL CVE — extrait ID + description + score
function parseCVEs(data) {
  if (!Array.isArray(data)) return [];
  return data.slice(0, 8).map(c => {
    const id   = c.cveMetadata?.cveId || c.id || '?';
    const desc = c.containers?.cna?.descriptions?.find(d => d.lang === 'en')?.value
              || c.containers?.cna?.descriptions?.[0]?.value
              || c.summary || '';
    let score  = null;
    const metrics = c.containers?.cna?.metrics || [];
    for (const m of metrics) {
      score = m.cvssV3_1?.baseScore ?? m.cvssV4_0?.baseScore ?? m.cvssV3_0?.baseScore ?? score;
    }
    const published = c.cveMetadata?.datePublished?.substring(0, 10) || '';
    return { id, desc: desc.substring(0, 120), score, published };
  }).filter(c => c.id !== '?');
}

export async function briefing() {
  const [feodoRaw, ransomRaw, cveRaw, certFRXml] = await Promise.all([
    safeFetch('https://feodotracker.abuse.ch/downloads/ipblocklist.json'),
    safeFetch('https://api.ransomware.live/recentvictims'),
    safeFetch('https://cve.circl.lu/api/last/10'),
    fetchText('https://www.cert.ssi.gouv.fr/feed/'),
  ]);

  const signals = [];

  // --- Feodo Tracker (botnets C2) ---
  const botnets = { error: null, online: 0, families: {}, countries: {} };
  if (!feodoRaw.error && Array.isArray(feodoRaw)) {
    const online = feodoRaw.filter(b => b.status === 'online');
    botnets.online = online.length;
    botnets.total  = feodoRaw.length;
    for (const b of online) {
      botnets.families[b.malware] = (botnets.families[b.malware] || 0) + 1;
      if (b.country) botnets.countries[b.country] = (botnets.countries[b.country] || 0) + 1;
    }
    if (botnets.online > 3) signals.push(`${botnets.online} serveurs C2 de botnets actifs (${Object.keys(botnets.families).join(', ')})`);
  } else { botnets.error = feodoRaw.error; }

  // --- Ransomware.live ---
  const ransomware = { error: null };
  if (!ransomRaw.error) {
    Object.assign(ransomware, recentVictims(ransomRaw));
    if (ransomware.total > 0) {
      signals.push(`${ransomware.total} nouvelles victimes ransomware (48h)`);
      const frVictims = ransomware.byCountry?.FR || 0;
      if (frVictims > 0) signals.push(`FRANCE : ${frVictims} victime(s) ransomware détectée(s)`);
    }
  } else { ransomware.error = ransomRaw.error; }

  // --- CIRCL CVE (Luxembourg) ---
  const cves = { error: null, list: [] };
  if (!cveRaw.error) {
    cves.list    = parseCVEs(cveRaw);
    cves.critical = cves.list.filter(c => c.score >= 9.0).length;
    if (cves.critical > 0) signals.push(`${cves.critical} CVE critique(s) (score ≥ 9.0) publiée(s) récemment`);
  } else { cves.error = cveRaw.error; }

  // --- CERT-FR / ANSSI ---
  const certfr = { error: null, advisories: [] };
  if (certFRXml) {
    certfr.advisories = parseCertFR(certFRXml);
  } else { certfr.error = 'Unreachable'; }

  return {
    source: 'Cyber (Feodo/Ransomware.live/CIRCL/CERT-FR)',
    timestamp: new Date().toISOString(),
    botnets,
    ransomware,
    cves,
    certfr,
    signals,
  };
}

if (process.argv[1]?.endsWith('cyber.mjs')) {
  const d = await briefing();
  console.log(JSON.stringify(d, null, 2));
}
