// INSEE / Eurostat — Indicateurs macroéconomiques France
// Chômage mensuel (BIT) + Inflation IPCH (harmonisée)
// API Eurostat — données harmonisées, pas de clé requise.

const BASE = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data';
const TIMEOUT = 20000;

async function fetchEurostat(dataset, params) {
  const url = `${BASE}/${dataset}?${params}&format=JSON&lang=FR`;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return { error: `HTTP ${res.status}` };
    return await res.json();
  } catch (e) {
    return { error: e.message };
  }
}

// Reconstruit un tableau [{period, value}] trié chronologiquement
function timeSeries(data) {
  if (!data?.value || !data?.dimension?.time) return [];
  const posToTime = {};
  for (const [period, pos] of Object.entries(data.dimension.time.category.index)) {
    posToTime[pos] = period;
  }
  return Object.entries(data.value)
    .map(([k, v]) => ({ period: posToTime[parseInt(k)], value: v }))
    .filter(p => p.period && p.value != null)
    .sort((a, b) => a.period.localeCompare(b.period));
}

function momChange(series) {
  if (series.length < 2) return null;
  const curr = series[series.length - 1];
  const prev = series[series.length - 2];
  return +(curr.value - prev.value).toFixed(4);
}

function yoyChange(series) {
  if (series.length < 13) return null;
  const curr = series[series.length - 1];
  const prev = series[series.length - 13];
  return +(((curr.value - prev.value) / prev.value) * 100).toFixed(2);
}

export async function briefing() {
  const [chomageRaw, ipchRaw] = await Promise.all([
    fetchEurostat('une_rt_m', 'geo=FR&sex=T&age=TOTAL&s_adj=SA&unit=PC_ACT'),
    fetchEurostat('prc_hicp_midx', 'geo=FR&unit=I15&coicop=CP00&sinceTimePeriod=2023-M01'),
  ]);

  const indicators = [];
  const signals = [];

  // --- Chômage ---
  if (!chomageRaw.error) {
    const series = timeSeries(chomageRaw);
    if (series.length) {
      const latest = series[series.length - 1];
      const mom = momChange(series);
      indicators.push({
        id: 'FR_CHOMAGE',
        label: 'Chômage France (BIT)',
        value: latest.value,
        period: latest.period,
        momChange: mom,
        momChangePct: mom != null ? +(mom / (latest.value - mom) * 100).toFixed(2) : null,
      });
      if (latest.value > 8.5) signals.push(`Chômage France élevé : ${latest.value}%`);
      if (mom > 0.2) signals.push(`Chômage France en hausse : +${mom}pp MoM`);
      if (mom < -0.2) signals.push(`Chômage France en baisse : ${mom}pp MoM`);
    }
  }

  // --- Inflation IPCH ---
  if (!ipchRaw.error) {
    const series = timeSeries(ipchRaw);
    if (series.length) {
      const latest = series[series.length - 1];
      const mom = momChange(series);
      const yoy = yoyChange(series);
      if (mom != null) {
        const momPct = +(((latest.value - series[series.length - 2].value) / series[series.length - 2].value) * 100).toFixed(2);
        indicators.push({
          id: 'FR_IPCH_MOM',
          label: 'Inflation France MoM (IPCH)',
          value: momPct,
          period: latest.period,
          momChange: null,
          momChangePct: null,
        });
        if (momPct > 0.5) signals.push(`Inflation France accélère : IPCH +${momPct}% MoM`);
      }
      if (yoy != null) {
        indicators.push({
          id: 'FR_IPCH_YOY',
          label: 'Inflation France Ann. (IPCH)',
          value: yoy,
          period: latest.period,
          momChange: null,
          momChangePct: null,
        });
        if (yoy > 3.0) signals.push(`Inflation France persistante : IPCH +${yoy}% an/an`);
      }
    }
  }

  return {
    source: 'Eurostat/INSEE',
    timestamp: new Date().toISOString(),
    indicators,
    signals,
  };
}

if (process.argv[1]?.endsWith('insee.mjs')) {
  const data = await briefing();
  console.log(JSON.stringify(data, null, 2));
}
