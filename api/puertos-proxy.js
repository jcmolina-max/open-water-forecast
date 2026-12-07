// api/puertos-proxy.js
// Proxy Serverless Vercel para Puertos del Estado (Málaga: Boya 1514 y Estación Meteo 4505)
// Hito 52.1: Incorpora temperatura del aire real (AirTemp) del Dique 4505 y modo ligero ?mode=latest

function parsePortusNumericCell(cell) {
  if (cell === null || cell === undefined || cell === '-') return null;
  const raw = Array.isArray(cell) ? cell[0] : cell;
  if (raw === null || raw === undefined || raw === '-') return null;
  const num = Number(String(raw).replace(',', '.'));
  return Number.isFinite(num) ? num : null;
}

function formatMadridHour(epochSec) {
  if (!epochSec || !Number.isFinite(Number(epochSec))) return '';
  try {
    return new Intl.DateTimeFormat('es-ES', {
      timeZone: 'Europe/Madrid',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date(Number(epochSec) * 1000));
  } catch (e) {
    return '';
  }
}

function extractLatestFromStation(rawJson, columnMap) {
  if (!Array.isArray(rawJson) || rawJson.length < 2) return null;
  const cols = Array.isArray(rawJson[0]) ? rawJson[0] : [];
  const rows = Array.isArray(rawJson[1]) ? rawJson[1] : [];
  if (cols.length === 0 || rows.length === 0) return null;

  const colIndices = {};
  for (const [key, pattern] of Object.entries(columnMap)) {
    const idx = cols.findIndex((c) => String(c || '').toLowerCase().includes(pattern.toLowerCase()));
    if (idx !== -1) colIndices[key] = idx;
  }

  const out = {};
  let latestEpoch = null;
  // Frescura máxima estricta: 2h + 15 min de margen por lag de publicación de Puertos (135 min = 8100 s)
  const nowEpochSec = Math.floor(Date.now() / 1000);
  const MAX_FRESHNESS_SEC = 135 * 60;

  for (const [key, colIdx] of Object.entries(colIndices)) {
    out[key] = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      if (!Array.isArray(row) || row.length <= colIdx) continue;
      const ts = Number(row[0]);
      if (Number.isFinite(ts) && (nowEpochSec - ts) > MAX_FRESHNESS_SEC) {
        // Las filas están ordenadas ascendentemente: las anteriores son aún más antiguas
        break;
      }
      const val = parsePortusNumericCell(row[colIdx]);
      if (val !== null) {
        out[key] = val;
        if (Number.isFinite(ts) && (latestEpoch === null || ts > latestEpoch)) {
          latestEpoch = ts;
        }
        break;
      }
    }
  }

  out.timestampUtc = latestEpoch;
  out.horaStr = formatMadridHour(latestEpoch);
  return out;
}

async function fetchWithTimeout(url, headers, timeoutMs = 9000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    return response;
  } finally {
    clearTimeout(id);
  }
}

export default async function handler(req, res) {
  // Encabezados CORS
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
    'Referer': 'https://portus.puertos.es/',
    'Origin': 'https://portus.puertos.es'
  };

  try {
    const station = req.query.station || req.body?.station || 'all'; // '1514', '4505', o 'all'
    const mode = req.query.mode || req.body?.mode || 'full'; // 'latest' (ligero <1KB) o 'full' (compatible GAS)

    let result = { boya: null, meteo: null };
    const tasks = [];

    // 1. Boya 1514 (Oleaje y Temperatura de agua)
    if (station === '1514' || station === 'all') {
      const urlBoya = 'https://poem.puertos.es/portus/StationData?code=1514&params=Hm0,Tp,Tm02,MeanDir,WaterTemp';
      tasks.push(
        fetchWithTimeout(urlBoya, headers, 9000)
          .then(async (rBoya) => {
            if (rBoya.ok) {
              result.boya = await rBoya.json();
            } else {
              result.boyaError = `HTTP ${rBoya.status}`;
            }
          })
          .catch((eBoya) => {
            result.boyaError = eBoya.message;
          })
      );
    }

    // 2. Estación Meteo 4505 - Dique Levante Sur (Viento + Temperatura real del aire)
    if (station === '4505' || station === 'all') {
      const urlViento = 'https://poem.puertos.es/portus/StationData?code=4505&params=WindSpeed,WindDir,AirTemp';
      tasks.push(
        fetchWithTimeout(urlViento, headers, 9000)
          .then(async (rViento) => {
            if (rViento.ok) {
              result.meteo = await rViento.json();
            } else {
              result.meteoError = `HTTP ${rViento.status}`;
            }
          })
          .catch((eViento) => {
            result.meteoError = eViento.message;
          })
      );
    }

    await Promise.all(tasks);

    // Extracción blindada de última lectura válida independiente por sensor
    const latestBoyaRaw = extractLatestFromStation(result.boya, {
      altura: 'hm0',
      periodoPico: 'tp',
      periodoMedio: 'tm02',
      dirOleaje: 'meandir',
      tempAgua: 'watertemp'
    });

    const latestMeteoRaw = extractLatestFromStation(result.meteo, {
      vientoMs: 'windspeed',
      dirViento: 'winddir',
      tempAire: 'airtemp'
    });

    const latest = {
      boya: latestBoyaRaw
        ? {
            altura: latestBoyaRaw.altura,
            periodoPico: latestBoyaRaw.periodoPico,
            periodoMedio: latestBoyaRaw.periodoMedio,
            dirOleaje: latestBoyaRaw.dirOleaje,
            tempAgua: latestBoyaRaw.tempAgua,
            horaStr: latestBoyaRaw.horaStr,
            timestampUtc: latestBoyaRaw.timestampUtc
          }
        : null,
      meteo: latestMeteoRaw
        ? {
            vientoMs: latestMeteoRaw.vientoMs,
            vientoNudos:
              latestMeteoRaw.vientoMs !== null
                ? Number((latestMeteoRaw.vientoMs * 1.94384).toFixed(1))
                : null,
            dirViento: latestMeteoRaw.dirViento,
            tempAire: latestMeteoRaw.tempAire,
            horaStr: latestMeteoRaw.horaStr,
            timestampUtc: latestMeteoRaw.timestampUtc
          }
        : null
    };

    // Caché de borde en Vercel Edge: 5 minutos
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

    if (mode === 'latest') {
      return res.status(200).json({
        success: true,
        proxy: 'vercel-edge',
        mode: 'latest',
        latest,
        errors: {
          boya: result.boyaError || null,
          meteo: result.meteoError || null
        }
      });
    }

    return res.status(200).json({
      success: true,
      proxy: 'vercel-edge',
      latest,
      data: result
    });
  } catch (error) {
    console.error('[PuertosProxy Error]:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Error en proxy de Puertos del Estado'
    });
  }
}
