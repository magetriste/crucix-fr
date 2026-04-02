// Safecast — Global radiation monitoring (150M+ readings)
// No auth required. CC0 public domain. Citizen-science network.

import { safeFetch } from '../utils/fetch.mjs';

const BASE = 'https://api.safecast.org';

// Get recent measurements in an area
export async function getMeasurements(opts = {}) {
  const {
    latitude = null,
    longitude = null,
    distance = 100, // km
    limit = 50,
    since = null,
  } = opts;

  const params = new URLSearchParams({ limit: String(limit) });
  if (latitude && longitude) {
    params.set('latitude', String(latitude));
    params.set('longitude', String(longitude));
    params.set('distance', String(distance * 1000)); // meters
  }
  if (since) params.set('since', since);

  return safeFetch(`${BASE}/measurements.json?${params}`);
}

// Key nuclear sites to monitor
const NUCLEAR_SITES = {
  zaporizhzhia: { lat: 47.51, lon: 34.58, label: 'Zaporizhzhia NPP (Ukraine)', radius: 100 },
  chernobyl:    { lat: 51.39, lon: 30.10, label: 'Chernobyl Exclusion Zone',   radius: 50  },
  bushehr:      { lat: 28.83, lon: 50.89, label: 'Bushehr NPP (Iran)',          radius: 100 },
  yongbyon:     { lat: 39.80, lon: 125.75,label: 'Yongbyon (North Korea)',      radius: 100 },
  fukushima:    { lat: 37.42, lon: 141.03,label: 'Fukushima Daiichi',           radius: 50  },
  dimona:       { lat: 31.00, lon: 35.15, label: 'Dimona (Israel)',             radius: 100 },
};

// Centrales nucléaires françaises (EDF)
const FRENCH_NUCLEAR_SITES = {
  flamanville:    { lat: 49.54, lon: -1.88, label: 'Flamanville' },
  paluel:         { lat: 49.86, lon:  0.63, label: 'Paluel' },
  penly:          { lat: 49.97, lon:  1.21, label: 'Penly' },
  gravelines:     { lat: 50.99, lon:  2.14, label: 'Gravelines' },
  cattenom:       { lat: 49.41, lon:  6.22, label: 'Cattenom' },
  fessenheim:     { lat: 47.90, lon:  7.56, label: 'Fessenheim (arrêtée)' },
  nogent:         { lat: 48.52, lon:  3.52, label: 'Nogent-sur-Seine' },
  chinon:         { lat: 47.24, lon:  0.17, label: 'Chinon' },
  saint_laurent:  { lat: 47.72, lon:  1.57, label: 'Saint-Laurent-des-Eaux' },
  dampierre:      { lat: 47.74, lon:  2.52, label: 'Dampierre-en-Burly' },
  belleville:     { lat: 47.51, lon:  2.87, label: 'Belleville-sur-Loire' },
  golfech:        { lat: 44.10, lon:  0.85, label: 'Golfech' },
  blayais:        { lat: 45.26, lon: -0.70, label: 'Blayais' },
  civaux:         { lat: 46.46, lon:  0.66, label: 'Civaux' },
  bugey:          { lat: 45.80, lon:  5.27, label: 'Bugey' },
  cruas:          { lat: 44.63, lon:  4.76, label: 'Cruas-Meysse' },
  saint_alban:    { lat: 45.41, lon:  4.81, label: 'Saint-Alban-du-Rhône' },
  tricastin:      { lat: 44.33, lon:  4.73, label: 'Tricastin' },
};

// Briefing — check radiation levels near key nuclear sites
export async function briefing() {
  const intlSites = Object.entries(NUCLEAR_SITES).map(([k,s]) => [k, {...s, country:'INT'}]);
  const frSites   = Object.entries(FRENCH_NUCLEAR_SITES).map(([k,s]) => [k, {...s, radius:30, country:'FR'}]);
  const allSites  = [...intlSites, ...frSites];

  const results = await Promise.all(
    allSites.map(async ([key, site]) => {
      const data = await getMeasurements({
        latitude: site.lat,
        longitude: site.lon,
        distance: site.radius,
        limit: 10,
      });

      const measurements = Array.isArray(data) ? data : [];
      const values = measurements.map(m => m.value).filter(v => typeof v === 'number');
      const avgCPM = values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null;

      return {
        site: site.label,
        key,
        lat: site.lat,
        lon: site.lon,
        country: site.country || 'INT',
        recentReadings: values.length,
        avgCPM,
        maxCPM: values.length > 0 ? Math.max(...values) : null,
        // Normal background: 10-80 CPM. >100 CPM warrants attention.
        // Only flag anomaly if data is fresh (< 180 days)
        stale: measurements[0]?.captured_at
          ? (Date.now() - new Date(measurements[0].captured_at).getTime()) > 180 * 86400_000
          : true,
        anomaly: avgCPM !== null && avgCPM > 100
          && !!measurements[0]?.captured_at
          && (Date.now() - new Date(measurements[0].captured_at).getTime()) < 180 * 86400_000,
        lastReading: measurements[0]?.captured_at || null,
      };
    })
  );

  const intlResults = results.filter(r => r.country === 'INT');
  const frResults   = results.filter(r => r.country === 'FR');
  const anomalies   = results.filter(r => r.anomaly);

  // France summary: status + sites with readings sorted by CPM desc
  const frWithData  = frResults.filter(r => r.recentReadings > 0).sort((a,b) => (b.avgCPM||0) - (a.avgCPM||0));
  const frAnomalies = frResults.filter(r => r.anomaly);
  const frSummary   = {
    total: frResults.length,
    withData: frWithData.length,
    anomalies: frAnomalies.length,
    allNormal: frAnomalies.length === 0,
    topReadings: frWithData.slice(0, 3),
  };

  return {
    source: 'Safecast',
    timestamp: new Date().toISOString(),
    sites: intlResults,
    france: { sites: frResults, summary: frSummary },
    signals: anomalies.length > 0
      ? anomalies.map(a => `ELEVATED RADIATION at ${a.site}: ${a.avgCPM?.toFixed(1)} CPM (normal: 10-80)`)
      : ['All monitored nuclear sites within normal radiation levels'],
  };
}

if (process.argv[1]?.endsWith('safecast.mjs')) {
  const data = await briefing();
  console.log(JSON.stringify(data, null, 2));
}
