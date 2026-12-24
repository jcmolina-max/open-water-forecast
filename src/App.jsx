import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Waves, 
  MapPin, 
  Bot,
  Loader2,
  AlertTriangle,
  Activity,
  Thermometer,
  Sun,
  Clock,
  Droplets,
  ThumbsUp,
  ThumbsDown,
  CalendarDays,
  AlertCircle,
  Anchor,
  BookOpen, 
  X, 
  Wind, 
  ThermometerSun, 
  ShieldAlert,
  ArrowUpRight,
  Info,
  Compass,
  History,
  TestTubes,
  Zap,
  CloudFog,
  RefreshCw,
  Copy,
  Search,
  ChevronDown,
  ChevronUp,
  Users,
  Database,
  Video,
  Navigation,
  BellRing,
  BellOff,
  ShieldCheck,
  CheckCircle2,
  Send,
  Radio
} from 'lucide-react';
import { Analytics } from '@vercel/analytics/react';

// CONTROL DE VERSIÓN Y HITO ACTIVO EN CÓDIGO (Hito 53.12 - Comparador Real 7 Playas por Tramos en Tendencia)
const APP_BUILD_INFO = {
  version: "v9.4.53-12",
  hito: "HITO_53_12",
  nombreHito: "Comparador Real 7 Playas por Tramos (Batch Open-Meteo)",
  rama: "MEJORAS",
  fechaBuild: "2026-12-24"
};

const APPS_SCRIPT_WEBHOOK = "https://script.google.com/macros/s/AKfycbxj05C1DArK4ZQyQ16NNXlLnCWVbPdpLMz4TUOXhyA-6IEpALmofqfRzQ3fR7oJBsgd/exec";

/**
 * HITO 36: Evaluador de acierto no lineal adaptado a la sensibilidad del nadador en orilla.
 * @param {number} predHs - Altura de ola prevista o calibrada por la app (m)
 * @param {number} realHs - Altura de ola real medida por Boya o Nadador (m)
 * @returns {object|null} { isAccurate: boolean, allowedMargin: number, diff: number }
 */
const isForecastAccurate = (predHs, realHs) => {
  if (
    predHs === null || predHs === undefined || predHs === '' ||
    realHs === null || realHs === undefined || realHs === ''
  ) return null;
  const p = Number(predHs);
  const r = Number(realHs);
  if (!Number.isFinite(p) || !Number.isFinite(r)) return null;
  const diff = Math.abs(p - r);
  // Margen monótono (sin caídas bruscas al cruzar 0.11m, 0.21m o 0.46m)
  let allowedMargin = 0.10;
  if (p <= 0.40) {
    allowedMargin = 0.10;
  } else if (p <= 0.65) {
    allowedMargin = Math.max(0.10, p * 0.25);
  } else {
    allowedMargin = Math.max(0.16, p * 0.20);
  }

  return {
    isAccurate: diff <= allowedMargin,
    allowedMargin,
    diff
  };
};

/**
 * HITO 39 & HITO 47: Envío automático a la Caja Negra de Anomalías (LOG_ANOMALIAS_ATMOSFERICAS)
 */
const logAtmosphericAnomaly = async (data) => {
  if (!data || !data.playa) return;
  try {
    const payload = {
      action: 'log_anomalia',
      timestamp: new Date().toISOString(),
      fecha: data.fecha || getIsoDateString(),
      hora: data.hora || '12:00',
      playa: data.playa,
      origenDato: data.origenDato || 'Detección Automática',
      vientoSat: data.vientoSat !== undefined ? data.vientoSat : '',
      vientoReal: data.vientoReal !== undefined ? data.vientoReal : '',
      olaSat: data.olaSat !== undefined ? data.olaSat : '',
      olaReal: data.olaReal !== undefined ? data.olaReal : '',
      presionMSL: data.presionMSL !== undefined ? data.presionMSL : '',
      humidity: data.humidity !== undefined ? data.humidity : '',
      dewPoint: data.dewPoint !== undefined ? data.dewPoint : '',
      airTemp: data.airTemp !== undefined ? data.airTemp : '',
      cape: data.cape !== undefined ? data.cape : '',
      taroRisk: data.taroRisk || '',
      notas: data.notas || 'Divergencia telemétrica crítica registrada'
    };

    const targetUrl = APPS_SCRIPT_WEBHOOK;

    fetch(targetUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload)
    }).catch(e => console.error("Error al enviar anomalía a la Caja Negra:", e));
  } catch (err) {
    console.error("Error en logAtmosphericAnomaly:", err);
  }
};

/**
 * HITO 41 / HITO 52.2: Cálculo Vectorial de Deriva Litoral Oblicua + Nivel de Confianza
 * - Corrige convención oceanográfica (going-to) y unidades (km/h -> kt) de ocean_current_velocity/direction
 * - Calibra constante de arrastre de oleaje con periodo Tp y elimina inversión de signo pasado los 90°
 * - Calcula Nivel de Confianza (Alta / Media / Baja) según coherencia vectorial y ángulo crítico (±15°)
 */
const calculateLongshoreDrift = (swellH, swellDir, windSpeedKts, windDir, oceanCurrVel, oceanCurrDir, beachFacing = 115, swellPeriod = 5) => {
  const g = 9.81;
  const Hs = Math.max(0, parseFloat(swellH) || 0);
  const Tp = Math.max(2, parseFloat(swellPeriod) || 5);
  const facing = parseFloat(beachFacing) || 115;
  const sDir = swellDir !== undefined && swellDir !== null && !isNaN(parseFloat(swellDir)) ? parseFloat(swellDir) : facing;
  const wSpdKts = Math.max(0, parseFloat(windSpeedKts) || 0);
  const wDir = windDir !== undefined && windDir !== null && !isNaN(parseFloat(windDir)) ? parseFloat(windDir) : facing;

  const normAngleDeg = (deg) => (((deg % 360) + 540) % 360) - 180;

  // 1. Componente por Ola Oblicua (swellDir = DE DÓNDE VIENE)
  // Positivo = empuje a Levante (El Rincón, facing - 90°); Negativo = empuje a Poniente (Fuengirola, facing + 90°)
  const deltaWaveDeg = normAngleDeg(sDir - facing);
  const absDeltaWaveDeg = Math.abs(deltaWaveDeg);
  let signedOlaKts = 0;

  if (Hs > 0.01 && absDeltaWaveDeg < 115) {
    const deltaRadWave = (deltaWaveDeg * Math.PI) / 180;
    const microWaveRamp = Math.min(1, Hs / 0.12);
    const periodFactor = Math.max(0.7, Math.min(1.4, Tp / 5.0));

    let angularFactor = 0;
    if (absDeltaWaveDeg <= 90) {
      // Ley sen(delta)*cos(delta) física en zona de rompiente/orilla (sin inversión de signo)
      angularFactor = Math.sin(deltaRadWave) * Math.cos(deltaRadWave);
    } else {
      // Oleaje muy oblicuo refractado (90° a 115°): conserva el sentido de sin(delta) pero atenuado suavemente
      const decay = (115 - absDeltaWaveDeg) / 25;
      angularFactor = Math.sign(Math.sin(deltaRadWave)) * 0.22 * decay;
    }

    const vOlaMs = 0.18 * Math.sqrt(g * Hs) * microWaveRamp * periodFactor * angularFactor;
    signedOlaKts = vOlaMs * 1.94384;
  }
  const vOlaKts = Math.abs(signedOlaKts);

  // 2. Componente por Arrastre Superficial de Viento (windDir = DE DÓNDE VIENE)
  // Proyección del vector de flujo (windDir + 180°) sobre eje Levante (facing - 90°) = sin(windDir - facing)
  const deltaWindDeg = normAngleDeg(wDir - facing);
  const deltaRadWind = (deltaWindDeg * Math.PI) / 180;
  const isWindOffshore = Math.abs(deltaWindDeg) > 95;
  const windDragCoef = isWindOffshore ? 0.012 : 0.025;
  const vWindKtsComponent = wSpdKts * windDragCoef * Math.sin(deltaRadWind);

  // 3. Componente por Corriente Marina Satelital (Open-Meteo: km/h y convención GOING-TO = HACIA DÓNDE VA)
  // Proyección de dirección going-to (cDir) sobre eje Levante (facing - 90°) = cos(cDir - facing + 90°) = -sin(cDir - facing)
  let vCurrKtsComponent = 0;
  if (oceanCurrVel !== undefined && oceanCurrVel !== null && !isNaN(parseFloat(oceanCurrVel))) {
    const currVelKts = Math.max(0, parseFloat(oceanCurrVel)) / 1.852;
    const cDir = oceanCurrDir !== undefined && oceanCurrDir !== null && !isNaN(parseFloat(oceanCurrDir)) ? parseFloat(oceanCurrDir) : facing;
    const deltaRadCurr = (normAngleDeg(cDir - facing) * Math.PI) / 180;
    vCurrKtsComponent = -currVelKts * Math.sin(deltaRadCurr);
  }

  // Vector resultante lateral (positivo = empuje a Levante/El Rincón, negativo = empuje a Poniente/Fuengirola)
  const netLateralKts = signedOlaKts + vWindKtsComponent + vCurrKtsComponent;
  const absTotalKts = Math.abs(netLateralKts);
  const sumAbsKts = Math.abs(signedOlaKts) + Math.abs(vWindKtsComponent) + Math.abs(vCurrKtsComponent);

  // 4. Nivel de Confianza de la Deriva (Hito 53.4: umbral mínimo unificado en 0.12 kt entre Visor y Tabla)
  const DRIFT_MIN_KTS = 0.12;
  const coherence = sumAbsKts > 0.03 ? absTotalKts / sumAbsKts : 1;
  const isCriticalAngle = Hs >= 0.15 && absDeltaWaveDeg <= 15;
  const waveShare = sumAbsKts > 0.03 ? Math.abs(signedOlaKts) / sumAbsKts : 0;

  let confidence = "Alta";
  let confidenceIcon = "🟢";
  let confidenceBadge = "bg-emerald-50 text-emerald-700 border-emerald-200";
  let confidenceReason = "Ola, viento y corriente alineados";

  if (absTotalKts < DRIFT_MIN_KTS) {
    if (sumAbsKts >= 0.25) {
      confidence = "Baja";
      confidenceIcon = "⚪";
      confidenceBadge = "bg-slate-100 text-slate-600 border-slate-300";
      confidenceReason = "Vectores opuestos · Deriva variable";
    } else {
      confidence = "Alta";
      confidenceIcon = "🟢";
      confidenceBadge = "bg-emerald-50 text-emerald-700 border-emerald-200";
      confidenceReason = "Mar en calma · Sin arrastre apreciable";
    }
  } else if (coherence < 0.55 || (isCriticalAngle && waveShare >= 0.4)) {
    confidence = "Baja";
    confidenceIcon = "⚪";
    confidenceBadge = "bg-slate-100 text-slate-600 border-slate-300";
    confidenceReason = coherence < 0.55
      ? "Factores en contra · Confirmar en el agua"
      : "Ola casi frontal (±15°) · Deriva variable";
  } else if (coherence < 0.85 || isCriticalAngle) {
    confidence = "Media";
    confidenceIcon = "🟡";
    confidenceBadge = "bg-amber-50 text-amber-700 border-amber-200";
    confidenceReason = isCriticalAngle
      ? "Ángulo frontal · Pequeños giros alteran el sentido"
      : "Discrepancia parcial entre ola, viento y corriente";
  }

  let directionText = "Sin deriva definida";
  let arrowIcon = "↔️";
  if (netLateralKts >= DRIFT_MIN_KTS) {
    directionText = "Levante (El Rincón)";
    arrowIcon = "➡️";
  } else if (netLateralKts <= -DRIFT_MIN_KTS) {
    directionText = "Poniente (Fuengirola)";
    arrowIcon = "⬅️";
  } else {
    directionText = sumAbsKts >= 0.25 ? "Variable / Contraria" : "Nula / Despreciable";
    arrowIcon = sumAbsKts >= 0.25 ? "↔️" : "🟢";
  }

  let nivel = "Nula";
  let badgeClass = "bg-emerald-950/80 text-emerald-300 border-emerald-500/40";
  let statusColor = "text-emerald-600";

  if (absTotalKts >= 0.75) {
    nivel = "Fuerte";
    badgeClass = "bg-red-950/80 text-red-300 border-red-500/40";
    statusColor = "text-red-600";
  } else if (absTotalKts >= 0.35) {
    nivel = "Moderada";
    badgeClass = "bg-amber-950/80 text-amber-300 border-amber-500/40";
    statusColor = "text-amber-700";
  } else if (absTotalKts >= DRIFT_MIN_KTS) {
    nivel = "Leve";
    badgeClass = "bg-cyan-950/80 text-cyan-300 border-cyan-500/40";
    statusColor = "text-cyan-700";
  }

  let tacticaNado = "Sin deriva apreciable. Rumbo libre en ambas direcciones.";
  if (netLateralKts >= DRIFT_MIN_KTS) {
    tacticaNado = confidence === "Baja"
      ? "Ligero sesgo hacia El Rincón, pero confirma con referencias en tierra antes de alejarte."
      : "Empieza nadando a Poniente/Fuengirola (en contra) a la ida para volver a favor hacia El Rincón.";
  } else if (netLateralKts <= -DRIFT_MIN_KTS) {
    tacticaNado = confidence === "Baja"
      ? "Ligero sesgo hacia Fuengirola, pero confirma con referencias en tierra antes de alejarte."
      : "Empieza nadando a Levante/El Rincón (en contra) a la ida para volver a favor hacia Fuengirola.";
  } else if (sumAbsKts >= 0.25) {
    tacticaNado = "Fuerzas de ola, viento y corriente enfrentadas. Comprueba el sentido real en el agua.";
  }

  return {
    velocityKts: absTotalKts.toFixed(1),
    velocityKmh: (absTotalKts * 1.852).toFixed(1),
    directionText,
    arrowIcon,
    netLateralKts,
    nivel,
    badgeClass,
    statusColor,
    vOlaKts: vOlaKts.toFixed(1),
    tacticaNado,
    confidence,
    confidenceIcon,
    confidenceBadge,
    confidenceReason,
    isCriticalAngle,
    components: {
      olaKts: Number(signedOlaKts.toFixed(2)),
      vientoKts: Number(vWindKtsComponent.toFixed(2)),
      corrienteKts: Number(vCurrKtsComponent.toFixed(2))
    }
  };
};

/**
 * HITO 42: Detector de la "Ventana de Oro" (La Mejor Hora del Día para Nadar)
 */
const findGoldenSwimWindow = (hourlyData) => {
  if (!hourlyData || hourlyData.length < 2) return null;

  let bestWindow = null;
  let maxScoreAvg = -1;

  for (let i = 0; i < hourlyData.length - 1; i++) {
    const h1 = hourlyData[i];
    const h2 = hourlyData[i + 1];

    const h1HourNum = parseInt((h1.time || "00:00").split(':')[0], 10);
    // Excluir madrugada y noche (07:00 a 19:00 -> última franja 19:00-20:00) y riesgo de tormentas
    if (h1HourNum < 7 || h1HourNum > 19) continue;
    if (h1.localRule?.includes('Tormenta') || h2.localRule?.includes('Tormenta')) continue;

    const s1 = typeof h1.hourScore === 'number' ? h1.hourScore : 50;
    const s2 = typeof h2.hourScore === 'number' ? h2.hourScore : 50;
    const avgScore = (s1 + s2) / 2;

    const hasWind1 = h1.windS !== '-' && h1.windS !== undefined && h1.windS !== null && Number.isFinite(Number(h1.windS));
    const hasWind2 = h2.windS !== '-' && h2.windS !== undefined && h2.windS !== null && Number.isFinite(Number(h2.windS));
    const avgWindVal = (hasWind1 && hasWind2)
      ? ((Number(h1.windS) + Number(h2.windS)) / 2).toFixed(1)
      : (hasWind1 ? Number(h1.windS).toFixed(1) : (hasWind2 ? Number(h2.windS).toFixed(1) : '—'));

    const maxWavePair = Math.max(Number(h1.swellH) || 0, Number(h2.swellH) || 0).toFixed(2);
    const pairRule = (h1.localRule && h1.localRule !== 'Escudo Activo')
      ? h1.localRule
      : ((h2.localRule && h2.localRule !== 'Escudo Activo') ? h2.localRule : 'Mar Estable');

    if (avgScore > maxScoreAvg) {
      maxScoreAvg = avgScore;
      bestWindow = {
        startTime: h1.time,
        endTime: h2.time,
        avgScore: Math.round(avgScore),
        avgWind: avgWindVal,
        condition: pairRule,
        waveH: maxWavePair,
        driftText: h1.drift?.short || "Sin deriva"
      };
    }
  }

  // No anunciar "Ventana de Oro" si el mejor tramo del día está en temporal/riesgo alto (< 55)
  if (!bestWindow || bestWindow.avgScore < 55) return null;
  return bestWindow;
};

/**
 * HITO 43: Cálculo de Efemérides Solares Exactas (Amanecer, Ocaso y Crepúsculo Náutico -12°)
 */
const calculateSunTimes = (lat, lon, targetDate = new Date()) => {
  try {
    const d = new Date(targetDate);
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    const day = d.getDate();

    const N1 = Math.floor(275 * month / 9);
    const N2 = Math.floor((month + 9) / 12);
    const N3 = (1 + Math.floor((year - 4 * Math.floor(year / 4) + 2) / 3));
    const N = N1 - (N2 * N3) + day - 30;

    const lngHour = lon / 15;

    const calcTime = (zenith, isSunrise) => {
      const t = N + ((isSunrise ? 6 : 18) - lngHour) / 24;
      const M = (0.9856 * t) - 3.289;
      let L = M + (1.916 * Math.sin(M * Math.PI / 180)) + (0.020 * Math.sin(2 * M * Math.PI / 180)) + 282.634;
      L = (L + 360) % 360;

      let RA = Math.atan(0.91764 * Math.tan(L * Math.PI / 180)) * 180 / Math.PI;
      RA = (RA + 360) % 360;

      const Lquadrant = Math.floor(L / 90) * 90;
      const RAquadrant = Math.floor(RA / 90) * 90;
      RA = RA + (Lquadrant - RAquadrant);
      RA = RA / 15;

      const sinDec = 0.39782 * Math.sin(L * Math.PI / 180);
      const cosDec = Math.cos(Math.asin(sinDec));

      const cosH = (Math.cos(zenith * Math.PI / 180) - (sinDec * Math.sin(lat * Math.PI / 180))) / (cosDec * Math.cos(lat * Math.PI / 180));

      if (cosH > 1 || cosH < -1) return null;

      let H = isSunrise ? 360 - (Math.acos(cosH) * 180 / Math.PI) : Math.acos(cosH) * 180 / Math.PI;
      H = H / 15;

      const T = H + RA - (0.06571 * t) - 6.622;
      let UT = T - lngHour;
      UT = (UT + 24) % 24;

      const dateUtc = new Date(Date.UTC(year, month - 1, day, Math.floor(UT), Math.floor((UT % 1) * 60)));
      const timeStr = dateUtc.toLocaleTimeString('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hour12: false });
      const [hh, mm] = timeStr.split(':').map(Number);
      const totalMinutes = hh * 60 + mm;

      return { timeStr, totalMinutes, hh, mm };
    };

    const sunrise = calcTime(90.833, true);
    const sunset = calcTime(90.833, false);
    const nauticalMorning = calcTime(102.0, true);
    const nauticalEvening = calcTime(102.0, false);

    return { sunrise, sunset, nauticalMorning, nauticalEvening };
  } catch (err) {
    console.error("Error al calcular efemérides solares:", err);
    return null;
  }
};

/**
 * HITO 43: Generador de Alertas Inteligentes de Luz y Ventana de Nado Seguro
 */
const getSunAlertMessage = (sunTimes, currentTimeMinutes) => {
  if (!sunTimes || !sunTimes.sunrise || !sunTimes.sunset) return null;

  const sr = sunTimes.sunrise.totalMinutes;
  const ss = sunTimes.sunset.totalMinutes;
  const nm = sunTimes.nauticalMorning ? sunTimes.nauticalMorning.totalMinutes : sr - 30;
  const ne = sunTimes.nauticalEvening ? sunTimes.nauticalEvening.totalMinutes : ss + 30;

  if (currentTimeMinutes < sr) {
    if (currentTimeMinutes >= nm) {
      const remainingToSunrise = sr - currentTimeMinutes;
      return {
        type: 'warning',
        icon: '🔦',
        badge: 'Alba / Crepúsculo Náutico',
        title: 'Nado Temprano',
        text: `Faltan ${remainingToSunrise} min para el amanecer (${sunTimes.sunrise.timeStr}h). Visibilidad parcial. Lleva boya con luz LED estroboscópica.`
      };
    } else {
      return {
        type: 'danger',
        icon: '🌌',
        badge: 'Noche Náutica',
        title: 'Precaución Extrema',
        text: `El sol está por debajo del crepúsculo náutico (-12°). Sin luz solar difusa. Visibilidad nula en mar abierto.`
      };
    }
  } else if (currentTimeMinutes >= sr && currentTimeMinutes < ss) {
    const remainingDaylight = ss - currentTimeMinutes;
    if (remainingDaylight <= 45) {
      return {
        type: 'warning',
        icon: '⚠️',
        badge: 'Ocaso Próximo',
        title: 'Ventana de Sol Restante',
        text: `Atención: Te quedan ${remainingDaylight} minutos de luz solar directa. A las ${sunTimes.sunset.timeStr}h el sol se oculta y la visibilidad cae drásticamente.`
      };
    } else {
      const hours = Math.floor(remainingDaylight / 60);
      const mins = remainingDaylight % 60;
      const timeRemainingStr = hours > 0 ? `${hours}h ${mins}min` : `${mins} min`;
      return {
        type: 'success',
        icon: '☀️',
        badge: 'Luz Directa',
        title: 'Luz Solar Útil',
        text: `Dispones de ${timeRemainingStr} de luz solar directa hasta el ocaso (${sunTimes.sunset.timeStr}h).`
      };
    }
  } else {
    if (currentTimeMinutes <= ne) {
      const remainingTwilight = ne - currentTimeMinutes;
      return {
        type: 'warning',
        icon: '🌆',
        badge: 'Sol Poniente',
        title: 'Crepúsculo Náutico',
        text: `El sol se ha ocultado (${sunTimes.sunset.timeStr}h). Te quedan ${remainingTwilight} min de luz difusa crepuscular. Sal del agua o activa baliza de luz.`
      };
    } else {
      return {
        type: 'danger',
        icon: '🌌',
        badge: 'Noche Náutica',
        title: 'Visibilidad Nula',
        text: `Sol por debajo del crepúsculo náutico (${sunTimes.nauticalEvening ? sunTimes.nauticalEvening.timeStr : ''}h). Nado prohibido sin señalización nocturna.`
      };
    }
  }
};

/**
 * HITO 43: Recomendador Náutico de Traje de Neopreno y Equipamiento Térmico
 */
const getNeopreneRecommendation = (waterTemp) => {
  const temp = parseFloat(waterTemp);
  if (isNaN(temp)) {
    return {
      title: "Dato no disponible",
      badge: "Temperatura N/D",
      text: "Consulte la medición de boya más reciente.",
      gear: "Bañador y gorro estándar",
      colorClass: "bg-slate-900/80 text-slate-300 border-slate-700",
      badgeColor: "bg-slate-800 text-slate-300 border-slate-700"
    };
  }

  if (temp >= 21.0) {
    return {
      title: "Nado Libre / Bañador",
      badge: "Agua Cálida (≥ 21°C)",
      text: `Agua en excelente temperatura (${temp.toFixed(1)}°C). Condición muy confortable. Bañador estándar de competición. Neopreno sin mangas opcional para tiradas > 2h.`,
      gear: "🏊‍♂️ Bañador + Gorro de silicona + Gafas tintadas/polarizadas.",
      colorClass: "bg-emerald-950/80 text-emerald-300 border-emerald-500/40",
      badgeColor: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
    };
  } else if (temp >= 18.0) {
    return {
      title: "Neopreno Fino / Corto (2mm - 3/2mm)",
      badge: "Agua Templada (18-21°C)",
      text: `Temperatura a ${temp.toFixed(1)}°C. Bañador suficiente para nados cortos (< 30 min). Neopreno de 2mm o 3/2mm sin mangas recomendado para tiradas medias/largas.`,
      gear: "🩱 Neopreno 2mm / 3/2mm + Doble gorro de silicona + Vaselina en cuello.",
      colorClass: "bg-teal-950/80 text-teal-300 border-teal-500/40",
      badgeColor: "bg-teal-500/20 text-teal-300 border-teal-500/30"
    };
  } else if (temp >= 15.0) {
    return {
      title: "Neopreno Completo (3/2mm - 4/3mm)",
      badge: "Agua Fría (15-18°C)",
      text: `Agua fría (${temp.toFixed(1)}°C). Neopreno completo de manga larga (3/2mm o 4/3mm) recomendado para prevenir la pérdida progresiva de calor corporal e hipotermia leve.`,
      gear: "🦺 Neopreno 3/2mm o 4/3mm completo + Doble gorro o gorro térmico 2mm + Vaselina en axilas/cuello.",
      colorClass: "bg-blue-950/80 text-blue-300 border-blue-500/40",
      badgeColor: "bg-blue-500/20 text-blue-300 border-blue-500/30"
    };
  } else {
    return {
      title: "Neopreno Térmico 4/3mm + Equipamiento",
      badge: "Agua Muy Fría (< 15°C)",
      text: `Agua muy fría (${temp.toFixed(1)}°C). Riesgo alto de choque térmico al entrar. Neopreno térmico estanco 4/3mm o 5/3mm indispensable.`,
      gear: "❄️ Neopreno 4/3mm estanco + Gorro térmico con barbiquejo + Escarpines de neopreno (2-3mm).",
      colorClass: "bg-cyan-950/80 text-cyan-300 border-cyan-500/40",
      badgeColor: "bg-cyan-500/20 text-cyan-300 border-cyan-500/30"
    };
  }
};

/**
 * HITO 43: Gradiente Térmico Superficial y Detección de Termoclina en Orilla
 */
const calculateThermocline = (waterTemp, airTemp, windKnots, cloudCover, climateDown = false) => {
  const parsedW = parseFloat(waterTemp);
  const wTemp = Number.isFinite(parsedW) ? parsedW : 19;

  const isMissingClimate = climateDown || airTemp === '-' || airTemp === undefined || airTemp === null || windKnots === '-' || windKnots === undefined || windKnots === null;
  if (isMissingClimate) {
    return {
      type: 'unavailable',
      title: 'Gradiente no disponible (sin clima)',
      surfaceTemp: wTemp.toFixed(1),
      depthTemp: wTemp.toFixed(1),
      delta: '0.0',
      description: 'Sin datos de viento ni radiación solar del satélite de clima; se muestra la temperatura de referencia del agua.'
    };
  }

  const parsedA = parseFloat(airTemp);
  const aTemp = Number.isFinite(parsedA) ? parsedA : wTemp;
  const parsedWind = parseFloat(windKnots);
  const wind = Number.isFinite(parsedWind) ? parsedWind : 0;
  const parsedClouds = parseFloat(cloudCover);
  const clouds = Number.isFinite(parsedClouds) ? parsedClouds : 0;

  if (wind >= 14) {
    return {
      type: 'mixed',
      title: 'Mezcla Térmica Homogénea',
      surfaceTemp: wTemp.toFixed(1),
      depthTemp: wTemp.toFixed(1),
      delta: '0.0',
      description: `El viento de ${wind.toFixed(0)} kt mantiene la columna de agua batida. Temperatura uniforme desde la superficie hasta 1,5m.`
    };
  } else if (wind < 8 && clouds < 40 && aTemp > wTemp) {
    const delta = Math.min(2.8, (aTemp - wTemp) * 0.35 + (8 - wind) * 0.15);
    const surfTemp = wTemp + delta;
    return {
      type: 'stratified',
      title: 'Estratificación Térmica (Termoclina)',
      surfaceTemp: surfTemp.toFixed(1),
      depthTemp: wTemp.toFixed(1),
      delta: delta.toFixed(1),
      description: `Sol y viento suave (${wind.toFixed(0)} kt). La lámina superficial (0-20cm) alcanza ${surfTemp.toFixed(1)}°C, con contraste de +${delta.toFixed(1)}°C respecto al agua más fresca (${wTemp.toFixed(1)}°C) en la patada profunda a 1,5m.`
    };
  } else if (aTemp > wTemp) {
    return {
      type: 'normal',
      title: 'Gradiente Térmico Suave',
      surfaceTemp: (wTemp + 0.4).toFixed(1),
      depthTemp: wTemp.toFixed(1),
      delta: '0.4',
      description: `Columna de agua estable con pequeña variación de +0.4°C en lámina de superficie.`
    };
  } else {
    return {
      type: 'mixed',
      title: 'Columna Térmica Uniforme',
      surfaceTemp: wTemp.toFixed(1),
      depthTemp: wTemp.toFixed(1),
      delta: '0.0',
      description: `Aire fresco (${aTemp.toFixed(0)}°C) sin calentamiento superficial: temperatura homogénea al entrar y nadar.`
    };
  }
};

// Coordenadas reales de las playas y su orientación (grados respecto al Norte mirando al mar)
const BEACHES = {
  misericordia: { name: "La Misericordia, Málaga", lat: 36.6918, lon: -4.4385, facing: 115 },
  malagueta: { name: "La Malagueta, Málaga", lat: 36.7180, lon: -4.4070, facing: 140 },
  pedregalejo: { name: "Pedregalejo, Málaga", lat: 36.7215, lon: -4.3850, facing: 180 },
  los_alamos: { name: "Los Álamos, Torremolinos", lat: 36.6375, lon: -4.4840, facing: 120 },
  bajondillo: { name: "El Bajondillo, Torremolinos", lat: 36.6235, lon: -4.4960, facing: 120 },
  cala_del_moral: { name: "La Cala del Moral", lat: 36.7135, lon: -4.3115, facing: 180 },
  rincon_victoria: { name: "Rincón de la Victoria, Málaga", lat: 36.714417, lon: -4.287972, facing: 190 }
};

const BEACH_COASTAL_DEFS = {
  misericordia: {
    name: "La Misericordia, Málaga",
    lat: 36.6918,
    lon: -4.4385,
    facing: 115,
    ejeCostaInicio: 205,
    ejeCostaFin: 25,
    shelters: "Dique Levante (50º) al Este, Espigón Térmica/Sacaba al Oeste",
    sectors: {
      lev_anortado: { min: 1, max: 25, label: "Levante Anortado", color: "#f59e0b", desc: "Entrada cerrada tierra/mar. Poco oleaje en orilla." },
      levante:      { min: 26, max: 170, label: "Levante (Swell)", color: "#3b82f6", desc: "Mar de fondo / Rompiente orillera pesada." },
      sur:          { min: 171, max: 190, label: "Sur", color: "#8b5cf6", desc: "Amplificador térmico / Mar picado e incómodo." },
      poniente:     { min: 191, max: 205, label: "Poniente", color: "#10b981", desc: "Chop rápido / Boost térmico al mediodía." },
      terral:       { min: 206, max: 360, label: "Poniente-Terral", color: "#f97316", desc: "Orilla plato / balsa total. Precaución mar adentro." }
    }
  },
  malagueta: {
    name: "La Malagueta, Málaga",
    lat: 36.7180,
    lon: -4.4070,
    facing: 140,
    ejeCostaInicio: 230,
    ejeCostaFin: 50,
    shelters: "Encajada tras Dique de Levante del Puerto de Málaga",
    sectors: {
      lev_anortado: { min: 1, max: 49, label: "Levante Anortado", color: "#f59e0b", desc: "Entrada cerrada por la Farola." },
      levante:      { min: 50, max: 170, label: "Levante Franco", color: "#3b82f6", desc: "Entrada directa de Levante / Mar de fondo." },
      sur:          { min: 171, max: 190, label: "Sur", color: "#8b5cf6", desc: "Entrada oblicua al dique del puerto." },
      poniente:     { min: 191, max: 230, label: "Poniente Abrigado", color: "#10b981", desc: "Protegida por el Dique y Puerto." },
      terral:       { min: 231, max: 360, label: "Terral de Gibralfaro", color: "#f97316", desc: "Viento seco de tierra / balsa." }
    }
  },
  pedregalejo: {
    name: "Pedregalejo, Málaga",
    lat: 36.7215,
    lon: -4.3850,
    facing: 180,
    ejeCostaInicio: 270,
    ejeCostaFin: 90,
    shelters: "6 calas protegidas por espigones en T/Y",
    sectors: {
      lev_anortado: { min: 1, max: 89, label: "Levante Anortado", color: "#f59e0b", desc: "Entrada cerrada por El Morlaco." },
      levante:      { min: 90, max: 170, label: "Levante Calas", color: "#3b82f6", desc: "Espigones frenan el oleaje." },
      sur:          { min: 171, max: 190, label: "Sur Frontal", color: "#8b5cf6", desc: "Entrada directa por las bocanas." },
      poniente:     { min: 191, max: 270, label: "Poniente Calas", color: "#10b981", desc: "Calas tipo piscina por abrigo." },
      terral:       { min: 271, max: 360, label: "Terral / Viento Tierra", color: "#f97316", desc: "Mar plano absoluto en las calas." }
    }
  },
  los_alamos: {
    name: "Los Álamos, Torremolinos",
    lat: 36.6375,
    lon: -4.4840,
    facing: 120,
    ejeCostaInicio: 210,
    ejeCostaFin: 30,
    shelters: "Playa abierta rectilínea sin espigones",
    sectors: {
      lev_anortado: { min: 1, max: 29, label: "Levante Anortado", color: "#f59e0b", desc: "Viento de tierra-mar." },
      levante:      { min: 30, max: 170, label: "Levante Abierto", color: "#3b82f6", desc: "Olas con máxima energía y rompiente." },
      sur:          { min: 171, max: 190, label: "Sur Abierto", color: "#8b5cf6", desc: "Mar de fondo frontal sin abrigo." },
      poniente:     { min: 191, max: 210, label: "Poniente", color: "#10b981", desc: "Viento de costado / chop." },
      terral:       { min: 211, max: 360, label: "Terral", color: "#f97316", desc: "Viento de la sierra de Mijas / balsa." }
    }
  },
  bajondillo: {
    name: "El Bajondillo, Torremolinos",
    lat: 36.6235,
    lon: -4.4960,
    facing: 120,
    ejeCostaInicio: 210,
    ejeCostaFin: 30,
    shelters: "Punta de Torremolinos / Castillo Santa Clara",
    sectors: {
      lev_anortado: { min: 1, max: 29, label: "Levante Anortado", color: "#f59e0b", desc: "Entrada oblicua." },
      levante:      { min: 30, max: 170, label: "Levante", color: "#3b82f6", desc: "Entrada franca de Levante." },
      sur:          { min: 171, max: 190, label: "Sur", color: "#8b5cf6", desc: "Entrada de mar de fondo." },
      poniente:     { min: 191, max: 210, label: "Poniente Abrigado", color: "#10b981", desc: "Protegida por la Punta de Torremolinos." },
      terral:       { min: 211, max: 360, label: "Terral", color: "#f97316", desc: "Viento de tierra." }
    }
  },
  cala_del_moral: {
    name: "La Cala del Moral",
    lat: 36.7135,
    lon: -4.3115,
    facing: 180,
    ejeCostaInicio: 270,
    ejeCostaFin: 90,
    shelters: "Acantilados de El Cantal al Oeste",
    sectors: {
      lev_anortado: { min: 1, max: 89, label: "Levante Anortado", color: "#f59e0b", desc: "Viento de tierra de la Axarquía." },
      levante:      { min: 90, max: 170, label: "Levante Concha", color: "#3b82f6", desc: "Entrada franca de Levante." },
      sur:          { min: 171, max: 190, label: "Sur Frontal", color: "#8b5cf6", desc: "Entrada frontal a la concha." },
      poniente:     { min: 191, max: 270, label: "Poniente Abrigado", color: "#10b981", desc: "Protegida del Poniente por El Cantal." },
      terral:       { min: 271, max: 360, label: "Terral", color: "#f97316", desc: "Viento de tierra / orilla balsa." }
    }
  },
  rincon_victoria: {
    name: "Rincón de la Victoria",
    lat: 36.714417,
    lon: -4.287972,
    facing: 190,
    ejeCostaInicio: 280,
    ejeCostaFin: 100,
    shelters: "Gran playa rectilínea, montes de la Axarquía",
    sectors: {
      lev_anortado: { min: 1, max: 99, label: "Levante Anortado", color: "#f59e0b", desc: "Viento de tierra / abrigo." },
      levante:      { min: 100, max: 170, label: "Levante", color: "#3b82f6", desc: "Entrada franca de Levante." },
      sur:          { min: 171, max: 190, label: "Sur Frontal", color: "#8b5cf6", desc: "Entrada directa a la arena." },
      poniente:     { min: 191, max: 280, label: "Poniente", color: "#10b981", desc: "Protegida por El Cantal." },
      terral:       { min: 281, max: 360, label: "Terral", color: "#f97316", desc: "Viento de tierra." }
    }
  }
};

// Generador de etiquetas de fecha (Hito 51: soporte dinámico de días de semana)
function getDateLabel(offset, prefix) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const day = d.getDate();
  const monthStr = d.toLocaleString('es-ES', { month: 'short' });
  let labelPrefix = prefix;
  if (!labelPrefix) {
    if (offset === -1) labelPrefix = "Ayer";
    else if (offset === 0) labelPrefix = "Hoy";
    else if (offset === 1) labelPrefix = "Mañana";
    else if (offset === 2) labelPrefix = "Pasado";
    else {
      const weekday = d.toLocaleDateString('es-ES', { weekday: 'long' });
      labelPrefix = weekday.charAt(0).toUpperCase() + weekday.slice(1);
    }
  }
  return `${labelPrefix} (${day} ${monthStr})`;
};

// HITO 51.1: Metadatos meteorológicos humanizados (Cielo, WMO y Confort de Playa)
function getWeatherMeta(wCode, cloudCover, rainMm) {
  const code = Number(wCode);
  if (code === 95 || code === 96 || code === 99) {
    return { icon: "⛈️", text: "Tormenta eléctrica", color: "text-amber-600 font-bold" };
  }
  if (code >= 80 && code <= 82) {
    return { icon: "🌧️", text: "Chubascos", color: "text-blue-600 font-semibold" };
  }
  if (code >= 61 && code <= 65) {
    return { icon: "🌧️", text: code === 61 ? "Lluvia débil" : code === 65 ? "Lluvia fuerte" : "Lluvia moderada", color: "text-blue-600 font-semibold" };
  }
  if (code >= 51 && code <= 55) {
    return { icon: "🌦️", text: "Llovizna", color: "text-blue-500 font-medium" };
  }
  if (code === 45 || code === 48) {
    return { icon: "🌫️", text: "Niebla / Bruma", color: "text-slate-600 font-medium" };
  }
  if (rainMm > 0.5) {
    return { icon: "🌧️", text: "Lluvia", color: "text-blue-600 font-semibold" };
  }
  if (code === 3 || cloudCover > 75) {
    return { icon: "☁️", text: "Cielo cubierto", color: "text-slate-700 font-medium" };
  }
  if (code === 2 || (cloudCover > 30 && cloudCover <= 75)) {
    return { icon: "⛅", text: "Nubes y claros", color: "text-slate-700 font-medium" };
  }
  if (code === 1 || (cloudCover > 10 && cloudCover <= 30)) {
    return { icon: "🌤️", text: "Mayormente despejado", color: "text-slate-700 font-medium" };
  }
  return { icon: "☀️", text: "Despejado y soleado", color: "text-amber-600 font-medium" };
}

function getBeachWindComfort(windKnots, gustKnots) {
  const kmh = Math.round(windKnots * 1.852);
  const gustKmh = Math.round(gustKnots * 1.852);
  let comfortText = "Brisa suave (playa ideal)";
  let comfortColor = "text-emerald-700";
  let comfortBg = "bg-emerald-50 text-emerald-700 border border-emerald-100";
  
  if (kmh > 30 || gustKmh > 38) {
    comfortText = "Viento fuerte (vuela arena y sombrillas)";
    comfortColor = "text-red-700 font-bold";
    comfortBg = "bg-red-50 text-red-700 border border-red-200";
  } else if (kmh > 20 || gustKmh > 28) {
    comfortText = "Viento molesto en toalla (cuidado sombrillas)";
    comfortColor = "text-amber-700 font-semibold";
    comfortBg = "bg-amber-50 text-amber-700 border border-amber-200";
  } else if (kmh > 12) {
    comfortText = "Brisa moderada (agradable)";
    comfortColor = "text-blue-700";
    comfortBg = "bg-blue-50 text-blue-700 border border-blue-100";
  }
  return { kmh, gustKmh, comfortText, comfortColor, comfortBg };
}

/**
 * Coeficiente dinámico de energía de ola (v10.0 motor Kj).
 * Dirección en grados = procedencia del oleaje (convención Open-Meteo, desde el norte en sentido horario).
 * Energía ≈ altura² × periodo × coeficiente.
 * Bases: S+SSE 7.5 | SE 8.5 | SO 9.5 | resto 8.0. Periodo >5s +1.5 | <4s −0.5.
 */
function getDynamicWaveEnergyCoefficient(waveDirDeg, period) {
  const hasPeriod = period !== undefined && period !== null && period !== '' && !Number.isNaN(Number(period));
  const p = hasPeriod ? Number(period) : NaN;
  let base = 8.0;

  if (waveDirDeg !== undefined && waveDirDeg !== null && waveDirDeg !== '' && !Number.isNaN(Number(waveDirDeg))) {
    const d = ((Number(waveDirDeg) % 360) + 360) % 360;
    // Sur (S) + Sur-Sureste (SSE) + SSW (~146°–202.5°), Sureste (123.75°–146.25°), Suroeste (202.5°–247.5°)
    if (d >= 146.25 && d < 202.5) base = 7.5;
    else if (d >= 123.75 && d < 146.25) base = 8.5; // Sureste (SE)
    else if (d >= 202.5 && d < 247.5) base = 9.5; // Suroeste (SO)
    else base = 8.0;
  }

  let coef = base;
  if (hasPeriod && Number.isFinite(p) && p > 0) {
    if (p > 5) coef += 1.5;
    if (p < 4) coef -= 0.5;
  }
  return Math.round(coef * 100) / 100;
};

const WEBHOOK_URL = APPS_SCRIPT_WEBHOOK;

function HourlySvgChart({ hourlyData }) {
  const [hoveredIdx, setHoveredIdx] = useState(null);

  if (!hourlyData || hourlyData.length === 0) {
    return (
      <div className="flex items-center justify-center h-48 text-slate-400 text-xs font-semibold">
        No hay datos disponibles para graficar.
      </div>
    );
  }

  const realMaxSwell = Math.max(0, ...hourlyData.map(h => parseFloat(h.swellH) || 0));
  const realMaxWind = Math.max(0, ...hourlyData.map(h => parseFloat(h.windS) || 0));
  const maxSwell = Math.max(1.0, realMaxSwell);
  const maxWind = Math.max(20, realMaxWind);
  const lastIdx = Math.max(1, hourlyData.length - 1);

  const width = 500;
  const height = 180;
  const paddingLeft = 35;
  const paddingRight = 35;
  const paddingTop = 20;
  const paddingBottom = 25;

  const chartWidth = width - paddingLeft - paddingRight;
  const chartHeight = height - paddingTop - paddingBottom;

  function getX(index) {
    return paddingLeft + (index * (chartWidth / lastIdx));
  }
  function getYSwell(val) {
    const v = parseFloat(val) || 0;
    return height - paddingBottom - (v / maxSwell * chartHeight);
  }
  function getYWind(val) {
    const v = parseFloat(val) || 0;
    return height - paddingBottom - (v / maxWind * chartHeight);
  }

  let swellAreaPoints = `M ${getX(0)} ${height - paddingBottom}`;
  let swellLinePoints = "";
  
  hourlyData.forEach((h, idx) => {
    const x = getX(idx);
    const y = getYSwell(h.swellH);
    swellAreaPoints += ` L ${x} ${y}`;
    swellLinePoints += (idx === 0 ? "M" : " L") + ` ${x} ${y}`;
  });
  swellAreaPoints += ` L ${getX(hourlyData.length - 1)} ${height - paddingBottom} Z`;

  let windLinePoints = "";
  hourlyData.forEach((h, idx) => {
    const x = getX(idx);
    const y = getYWind(h.windS);
    windLinePoints += (idx === 0 ? "M" : " L") + ` ${x} ${y}`;
  });

  const safeHoveredIdx = (hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < hourlyData.length) ? hoveredIdx : null;
  const hoveredData = safeHoveredIdx !== null ? hourlyData[safeHoveredIdx] : null;

  return (
    <div className="relative bg-white p-4 rounded-xl border border-slate-100 shadow-inner flex flex-col items-center">
      <div className="flex justify-between items-center w-full text-[10px] font-bold text-slate-500 mb-3 px-2 border-b border-slate-100 pb-2">
        <div className="flex gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-blue-500 rounded-full inline-block"></span>
            Oleaje (máx: {realMaxSwell.toFixed(2)}m)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-orange-500 border-t border-orange-500 border-dashed inline-block"></span>
            Viento (máx: {realMaxWind.toFixed(1)}kt)
          </span>
        </div>
        <span className="text-slate-400">Toca o desliza para detalle</span>
      </div>

      <div className="w-full overflow-x-auto select-none">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[450px] overflow-visible">
          <defs>
            <linearGradient id="swellGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {[0, 0.25, 0.5, 0.75, 1.0].map((ratio, idx) => {
            const y = paddingTop + ratio * chartHeight;
            return (
              <line
                key={idx}
                x1={paddingLeft}
                y1={y}
                x2={width - paddingRight}
                y2={y}
                stroke="#f1f5f9"
                strokeWidth="1"
              />
            );
          })}

          <path d={swellAreaPoints} fill="url(#swellGrad)" />
          <path d={swellLinePoints} stroke="#3b82f6" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <path d={windLinePoints} stroke="#ea580c" strokeWidth="2" strokeDasharray="4 3" fill="none" strokeLinecap="round" strokeLinejoin="round" />

          {safeHoveredIdx !== null && (
            <line
              x1={getX(safeHoveredIdx)}
              y1={paddingTop}
              x2={getX(safeHoveredIdx)}
              y2={height - paddingBottom}
              stroke="#cbd5e1"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
          )}

          {hourlyData.map((h, idx) => {
            const x = getX(idx);
            const y = getYSwell(h.swellH);
            const isHovered = hoveredIdx === idx;
            return (
              <circle
                key={idx}
                cx={x}
                cy={y}
                r={isHovered ? 4.5 : 2}
                fill={isHovered ? "#1d4ed8" : "#3b82f6"}
                stroke="white"
                strokeWidth={isHovered ? 1.5 : 0.5}
                className="transition-all duration-100"
              />
            );
          })}

          {hourlyData.map((h, idx) => {
            const x = getX(idx);
            const y = getYWind(h.windS);
            const isHovered = hoveredIdx === idx;
            return (
              <circle
                key={idx}
                cx={x}
                cy={y}
                r={isHovered ? 4 : 1.5}
                fill={isHovered ? "#c2410c" : "#ea580c"}
                stroke="white"
                strokeWidth={isHovered ? 1.5 : 0.5}
                className="transition-all duration-100"
              />
            );
          })}

          {hourlyData.map((h, idx) => {
            if (idx % 3 !== 0) return null;
            return (
              <text
                key={idx}
                x={getX(idx)}
                y={height - 8}
                textAnchor="middle"
                fontSize="8"
                fontWeight="black"
                fill="#94a3b8"
              >
                {h.time}
              </text>
            );
          })}

          <text x={5} y={paddingTop + 5} fontSize="8" fontWeight="bold" fill="#3b82f6" textAnchor="start">
            {maxSwell.toFixed(1)}m
          </text>
          <text x={5} y={height - paddingBottom} fontSize="8" fontWeight="bold" fill="#3b82f6" textAnchor="start">
            0.0m
          </text>

          <text x={width - 5} y={paddingTop + 5} fontSize="8" fontWeight="bold" fill="#ea580c" textAnchor="end">
            {maxWind.toFixed(0)}kt
          </text>
          <text x={width - 5} y={height - paddingBottom} fontSize="8" fontWeight="bold" fill="#ea580c" textAnchor="end">
            0kt
          </text>

          {hourlyData.map((h, idx) => {
            const stepW = chartWidth / lastIdx;
            const x = getX(idx) - (stepW / 2);
            return (
              <rect
                key={idx}
                x={x}
                y={paddingTop}
                width={stepW}
                height={chartHeight}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseMove={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onClick={() => setHoveredIdx(prev => (prev === idx ? null : idx))}
                onTouchStart={() => setHoveredIdx(idx)}
              />
            );
          })}
        </svg>
      </div>

      {safeHoveredIdx !== null && hoveredData && (
        <div className="pointer-events-none absolute top-[48px] left-1/2 transform -translate-x-1/2 bg-slate-800/95 border border-slate-700 text-white rounded-xl py-2 px-3 shadow-xl flex items-center gap-3 animate-in zoom-in-95 duration-100 z-30">
          <div className="border-r border-slate-700 pr-2">
            <span className="block text-[8px] font-bold text-slate-400 uppercase">Hora</span>
            <span className="text-sm font-black text-white">{hoveredData.time}</span>
          </div>
          <div>
            <span className="block text-[8px] font-bold text-blue-400 uppercase">🌊 Ola</span>
            <span className="text-xs font-black">{hoveredData.swellH}m</span>
          </div>
          <div>
            <span className="block text-[8px] font-bold text-orange-400 uppercase">💨 Viento</span>
            <span className="text-xs font-black">{hoveredData.windS}kt</span>
          </div>
          <div>
            <span className="block text-[8px] font-bold text-emerald-400 uppercase">🎯 Score</span>
            <span className="text-xs font-black">{hoveredData.hourScore}</span>
          </div>
          {hoveredData.taroRisk && hoveredData.taroRisk !== 'Ninguno' && (
            <div className="border-l border-slate-700 pl-2">
              <span className="block text-[8px] font-bold text-slate-400 uppercase">🌫️ Taró</span>
              <span className={`text-[10px] font-black uppercase ${hoveredData.taroRisk === 'Alto' ? 'text-red-400' : 'text-slate-300'}`}>
                {hoveredData.taroRisk}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

function NauticalSpotCompass({ beachKey, hourlyData, selectedIdx, onSelectHour, customFacing, customSectors, targetDate }) {
  const [showVisorInfo, setShowVisorInfo] = useState(false);
  if (!hourlyData || hourlyData.length === 0) return null;

  const defaultIdx = (() => {
    const todayIso = getIsoDateString(new Date());
    if (!targetDate || targetDate === todayIso) {
      const nowH = new Date().getHours();
      const matchIdx = hourlyData.findIndex(h => parseInt(String(h.time || '').split(':')[0], 10) === nowH);
      if (matchIdx >= 0) return matchIdx;
    }
    const middayIdx = hourlyData.findIndex(h => String(h.time || '').startsWith('11:') || String(h.time || '').startsWith('12:'));
    return middayIdx >= 0 ? middayIdx : 0;
  })();
  const activeIdx = (selectedIdx !== null && selectedIdx >= 0 && selectedIdx < hourlyData.length) ? selectedIdx : defaultIdx;
  const currentHour = hourlyData[activeIdx] || hourlyData[0];
  const bObj = BEACHES[beachKey] || BEACHES.misericordia;
  const parsedCustomFacing = (customFacing !== undefined && customFacing !== null && customFacing !== '') ? Number(customFacing) : NaN;
  const facing = Number.isFinite(parsedCustomFacing) ? ((parsedCustomFacing % 360) + 360) % 360 : (bObj?.facing ?? 115);
  const ejeEste = (facing - 90 + 360) % 360;
  const ejeOeste = (facing + 90) % 360;

  const parseVisorNum = (primary, secondary, fallback) => {
    const raw = (primary !== undefined && primary !== null && primary !== '' && primary !== '-')
      ? primary
      : ((secondary !== undefined && secondary !== null && secondary !== '' && secondary !== '-') ? secondary : null);
    if (raw === null) return fallback;
    const n = parseFloat(String(raw).replace(',', '.'));
    return Number.isFinite(n) ? n : fallback;
  };
  const wSpd = parseVisorNum(currentHour.windS, currentHour.viento, 0);
  const wDir = parseVisorNum(currentHour.windDir, currentHour.vientoDir, 210);
  const sH = parseVisorNum(currentHour.swellH, currentHour.olas, 0);
  const sP = parseVisorNum(currentHour.period, currentHour.periodo, 0);
  const sDir = parseVisorNum(currentHour.swellDir, currentHour.olaDir, facing);

  let windColor = '#22d3ee'; // cyan
  if (wSpd >= 18) windColor = '#ef4444';
  else if (wSpd >= 13) windColor = '#f59e0b';
  else if (wSpd >= 7) windColor = '#10b981';

  let diagTitle = "Condición Estable";
  let diagDesc = "Mar calmo en orilla";
  let diagBadgeClass = "bg-blue-900/80 text-blue-200 border-blue-400/40";

  const isOffshore = ejeEste < ejeOeste
    ? (wDir > ejeOeste || wDir < ejeEste)
    : (wDir > ejeOeste && wDir < ejeEste);
  const isLevante = sDir >= Math.min(ejeEste, 85) && sDir <= 170;
  const isPonienteSwell = sDir >= 191 && sDir <= Math.max(ejeOeste, 275);
  const isPoniente = wDir >= 191 && wDir <= Math.max(ejeOeste, 275);
  const isSur = wDir >= 171 && wDir <= 190;

  // HITO 43 / 53.9: Efemérides solares sincronizadas con el día y la hora seleccionada en el Visor
  const sunTargetDate = (() => {
    if (targetDate && /^\d{4}-\d{2}-\d{2}$/.test(String(targetDate))) {
      const [yy, mm, dd] = String(targetDate).split('-').map(Number);
      return new Date(yy, mm - 1, dd, 12, 0, 0);
    }
    return new Date();
  })();
  const sunTimes = calculateSunTimes(bObj.lat, bObj.lon, sunTargetDate);
  const selectedHourNum = parseInt(String(currentHour.time || '').split(':')[0], 10);
  const selectedMinutes = Number.isFinite(selectedHourNum) ? selectedHourNum * 60 : (new Date().getHours() * 60 + new Date().getMinutes());
  const sunAlert = getSunAlertMessage(sunTimes, selectedMinutes);

  // HITO 41 / 53.9: Reutilizar currentHour.drift del motor (incluyendo Efecto Embudo Pedregalejo) si está presente
  const computedDrift = calculateLongshoreDrift(sH, sDir, wSpd, wDir, currentHour.currVel, currentHour.currDir, facing, sP);
  const drift = currentHour.drift
    ? {
        ...computedDrift,
        ...currentHour.drift,
        directionText: currentHour.drift.text || currentHour.drift.directionText || computedDrift.directionText,
        arrowIcon: currentHour.drift.arrow || currentHour.drift.arrowIcon || computedDrift.arrowIcon,
        velocityKts: currentHour.drift.velKts ?? currentHour.drift.velocityKts ?? computedDrift.velocityKts,
        velocityKmh: currentHour.drift.velKmh ?? currentHour.drift.velocityKmh ?? computedDrift.velocityKmh,
        nivel: currentHour.drift.nivel || computedDrift.nivel,
        tacticaNado: currentHour.drift.tactica || currentHour.drift.tacticaNado || computedDrift.tacticaNado,
        statusColor: currentHour.drift.color || currentHour.drift.statusColor || computedDrift.statusColor,
        badgeClass: currentHour.drift.badgeClass || computedDrift.badgeClass
      }
    : computedDrift;

  if (drift.nivel === "Fuerte" || drift.nivel === "Moderada") {
    diagTitle = `🧭 Deriva ${drift.nivel}: ${drift.directionText}`;
    diagDesc = `Empuje ${drift.velocityKts}kt (${drift.velocityKmh}km/h) · Confianza ${drift.confidenceIcon} ${drift.confidence}`;
    diagBadgeClass = drift.badgeClass;
  } else if (isOffshore && wSpd >= 8) {
    diagTitle = "🏔️ Terral / Viento Tierra";
    diagDesc = "Orilla plato / Balsa total";
    diagBadgeClass = "bg-emerald-950/80 text-emerald-300 border-emerald-500/50";
  } else if (isLevante && (sH >= 0.5 || sP >= 5.0)) {
    diagTitle = "🌊 Mar de Fondo Levante";
    diagDesc = "Rompiente orillera activa";
    diagBadgeClass = "bg-indigo-950/80 text-indigo-300 border-indigo-500/50";
  } else if (isPoniente && wSpd >= 9) {
    diagTitle = "💨 Poniente Costero";
    diagDesc = "Chop lateral y corriente a Levante";
    diagBadgeClass = "bg-teal-950/80 text-teal-300 border-teal-500/50";
  } else if (isSur) {
    diagTitle = "⚓ Sur / Virazón Térmica";
    diagDesc = "Mar picado e incómodo en la orilla";
    diagBadgeClass = "bg-purple-950/80 text-purple-300 border-purple-500/50";
  } else if (sH <= 0.25 && wSpd <= 6) {
    diagTitle = "🏊 Balsa / Mar Espejo";
    diagDesc = "Condiciones perfectas para nado";
    diagBadgeClass = "bg-emerald-950/80 text-emerald-300 border-emerald-500/50";
  }

  // Geometría SVG Overlay (Proporción áurea y límites anti-corte)
  const cx = 180, cy = 110, R = 80;
  const rad = Math.PI / 180;

  // Slippy Map OpenStreetMap Street Tile Mosaic (HD Pastel Street View 100% continuo)
  const zoom = 15;
  const nTiles = Math.pow(2, zoom);
  const exactTileX = (bObj.lon + 180.0) / 360.0 * nTiles;
  const latRad = bObj.lat * Math.PI / 180.0;
  const exactTileY = (1.0 - Math.log(Math.tan(latRad) + 1.0 / Math.cos(latRad)) / Math.PI) / 2.0 * nTiles;

  const centerTileX = Math.floor(exactTileX);
  const centerTileY = Math.floor(exactTileY);
  const subPixelX = (exactTileX - centerTileX) * 256;
  const subPixelY = (exactTileY - centerTileY) * 256;

  // Línea de Costa / Ejes
  const aCoast1 = (facing - 90) * rad;
  const xCoast1 = cx + R * Math.sin(aCoast1);
  const yCoast1 = cy - R * Math.cos(aCoast1);
  const aCoast2 = (facing + 90) * rad;
  const xCoast2 = cx + R * Math.sin(aCoast2);
  const yCoast2 = cy - R * Math.cos(aCoast2);

  // Vector Viento (Alargado, aerodinámico y con límite anti-corte)
  const aWindFlow = ((wDir + 180) % 360) * rad;
  const windLen = Math.min(R - 10, 38 + (wSpd / 20) * 32);
  const xWindStart = cx - (windLen * 0.6) * Math.sin(aWindFlow);
  const yWindStart = cy + (windLen * 0.6) * Math.cos(aWindFlow);
  const xWindEnd = cx + (windLen * 0.75) * Math.sin(aWindFlow);
  const yWindEnd = cy - (windLen * 0.75) * Math.cos(aWindFlow);

  // Vector Swell (Alargado, aerodinámico y con límite anti-corte)
  const aSwellFlow = ((sDir + 180) % 360) * rad;
  const swellLen = Math.min(R - 10, 38 + Math.min(sH, 1.5) * 30);
  const xSwellStart = cx - (swellLen * 0.6) * Math.sin(aSwellFlow);
  const ySwellStart = cy + (swellLen * 0.6) * Math.cos(aSwellFlow);
  const xSwellEnd = cx + (swellLen * 0.75) * Math.sin(aSwellFlow);
  const ySwellEnd = cy - (swellLen * 0.75) * Math.cos(aSwellFlow);

  return (
    <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 text-white p-3.5 sm:p-4 rounded-2xl border border-slate-700/80 shadow-md space-y-3 text-left max-w-3xl mx-auto">
      
      {/* 1. CABECERA: TÍTULO + DIAGNÓSTICO */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
        <div className="flex items-center gap-2">
          <div className="p-1.5 bg-indigo-500/20 border border-indigo-400/40 rounded-xl text-indigo-300 shrink-0">
            <Compass size={18} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-black text-sm text-white tracking-wide">
                🧭 Visor Náutico: {bObj.name.split(',')[0]}
              </span>
              <span className="text-[10px] font-bold bg-indigo-500/30 text-indigo-200 border border-indigo-400/40 px-2 py-0.5 rounded-full">
                Frente Marino: {facing}º
              </span>
              <button
                type="button"
                onClick={() => setShowVisorInfo(prev => !prev)}
                title="¿Cómo leer el Visor Náutico y sus flechas?"
                aria-label="Explicación del Visor Náutico"
                className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9.5px] font-black border transition-colors cursor-pointer shrink-0 ${
                  showVisorInfo
                    ? 'bg-indigo-400 text-slate-950 border-indigo-300'
                    : 'bg-slate-800 text-indigo-200 border-indigo-400/50 hover:bg-indigo-600 hover:text-white'
                }`}
              >
                i
              </button>
            </div>
            <p className="text-[10px] text-slate-400 font-medium">
              Eje Costa: {ejeEste}º (Este) ↔ {ejeOeste}º (Oeste)
            </p>
          </div>
        </div>

        <div className={`px-2.5 py-1 rounded-xl border text-xs font-bold shrink-0 ${diagBadgeClass}`}>
          <span>{diagTitle}</span>
        </div>
      </div>

      {/* HITO 53.6: Micro-ayuda (i) para neófitos del Visor Náutico */}
      {showVisorInfo && (
        <div className="bg-slate-950/90 border border-indigo-400/40 rounded-xl p-3 text-[11px] text-slate-200 flex items-start justify-between gap-3 animate-in fade-in duration-200">
          <div className="space-y-1 leading-snug">
            <strong className="text-indigo-300 block">💡 Cómo leer este mapa náutico:</strong>
            <p><strong className="text-white">• Frente Marino ({facing}º) y Eje Costa:</strong> indican hacia dónde mira la playa al mar abierto y la dirección de la arena (línea naranja).</p>
            <p><strong className="text-white">• Swell (oleaje) y Deriva Litoral:</strong> el swell es la ola que entra desde mar abierto; la deriva es la corriente lateral que te desplaza paralelo a la orilla.</p>
            <p><strong className="text-white">• Flechas:</strong> apuntan <em>hacia dónde empujan</em> el viento (flecha de color según fuerza) y la ola (flecha violeta), no de dónde vienen.</p>
          </div>
          <button
            type="button"
            onClick={() => setShowVisorInfo(false)}
            className="text-indigo-300 hover:text-white font-black px-1 cursor-pointer shrink-0"
            aria-label="Cerrar ayuda del visor"
          >
            ✕
          </button>
        </div>
      )}

      {/* 2. BARRA HUD LIMPIA (3 CHIPS EN HORIZONTAL CON DERIVA LITORAL) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-left">
        {/* Chip Viento */}
        <div className="bg-slate-800/90 p-2 sm:p-2.5 rounded-xl border border-slate-700 flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-700">
              <Wind size={15} style={{ color: windColor }} />
            </div>
            <div className="truncate">
              <span className="block text-[8.5px] font-black uppercase text-slate-400">Viento</span>
              <span className="text-xs sm:text-sm font-black text-white">
                {wSpd.toFixed(1)} <span className="text-[10px] font-normal text-slate-300">kt</span>
                <span className="text-[9.5px] font-semibold text-slate-400 ml-1">({Math.round(wSpd * 1.852)} km/h)</span>
              </span>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span className="text-[9px] font-bold bg-slate-700 px-1.5 py-0.5 rounded text-slate-200 block">
              {wDir}º
            </span>
            <span className="text-[8px] font-extrabold text-cyan-300 block mt-0.5">
              {isOffshore ? '🏔️ Terral' : '🌊 Mar'}
            </span>
          </div>
        </div>

        {/* Chip Swell */}
        <div className="bg-slate-800/90 p-2 sm:p-2.5 rounded-xl border border-slate-700 flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-700">
              <Waves size={15} className="text-indigo-400" />
            </div>
            <div className="truncate">
              <span className="block text-[8.5px] font-black uppercase text-slate-400">Oleaje (Swell)</span>
              <span className="text-xs sm:text-sm font-black text-white">
                {sH.toFixed(2)} <span className="text-[10px] font-normal text-slate-300">m</span> · {sP.toFixed(1)}<span className="text-[10px] font-normal text-slate-300">s</span>
              </span>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span className="text-[9px] font-bold bg-slate-700 px-1.5 py-0.5 rounded text-slate-200 block">
              {sDir}º
            </span>
            <span className="text-[8px] font-extrabold text-indigo-300 block mt-0.5">
              {isLevante ? '🌊 Levante' : isPonienteSwell ? '💨 Poniente' : '⚓ Mar'}
            </span>
          </div>
        </div>

        {/* Chip 3: Deriva Litoral (Longshore Drift) */}
        <div className="bg-slate-800/90 p-2 sm:p-2.5 rounded-xl border border-slate-700 flex items-center justify-between gap-1.5 shadow-xs">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 shrink-0">
              <Navigation size={15} className="text-cyan-400" />
            </div>
            <div className="min-w-0">
              <span className="block text-[8px] font-black uppercase text-slate-400 truncate">Deriva Litoral</span>
              <span className="text-xs sm:text-sm font-black text-white">
                {drift.arrowIcon} {drift.velocityKts} <span className="text-[10px] font-normal text-slate-300">kt</span>
              </span>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border inline-block ${drift.badgeClass}`}>
              {drift.nivel}
            </span>
            <span className={`text-[8px] font-extrabold ${drift.statusColor} block mt-0.5`}>
              {drift.directionText}
            </span>
          </div>
        </div>
      </div>

      {/* 2.1 BANNER DE ESTRATEGIA TÁCTICA DE RUMBO DE NADO (HITO 42) */}
      {drift.tacticaNado && drift.nivel !== "Nula" && (
        <div className="bg-indigo-950/90 border border-indigo-400/40 p-2.5 rounded-xl text-xs text-indigo-100 flex items-start gap-2 shadow-xs">
          <span className="text-sm shrink-0">💡</span>
          <div>
            <span className="font-bold text-indigo-200 block text-[11px]">Estrategia Táctica de Nado (Ida ↔ Vuelta):</span>
            <span className="text-[11px] text-slate-200">{drift.tacticaNado}</span>
          </div>
        </div>
      )}

      {/* 2.2 BANNER DE LUZ Y VENTANA DE NADO SEGURO (HITO 43) */}
      {sunTimes && (
        <div className="bg-slate-900/90 border border-amber-500/30 p-2.5 rounded-xl text-xs text-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base shrink-0">{sunAlert?.icon || '🌅'}</span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-bold text-amber-300 text-[11px]">{sunAlert?.title || 'Luz Solar'}:</span>
                <span className="text-[9.5px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-500/30">
                  {sunAlert?.badge || 'Efemérides'}
                </span>
              </div>
              <span className="text-[11px] text-slate-300 block mt-0.5 leading-tight">{sunAlert?.text}</span>
            </div>
          </div>
          <div className="text-[10px] text-slate-300 shrink-0 font-mono bg-slate-950/80 px-2 py-1 rounded border border-slate-800 text-right">
            <span>🌅 Amanecer: <strong className="text-white">{sunTimes.sunrise?.timeStr}h</strong></span> | 
            <span> 🌇 Ocaso: <strong className="text-white">{sunTimes.sunset?.timeStr}h</strong></span>
            {sunTimes.nauticalEvening && (
              <span className="hidden sm:inline"> | 🌌 Crepúsculo: <strong className="text-slate-300">{sunTimes.nauticalEvening.timeStr}h</strong></span>
            )}
          </div>
        </div>
      )}

      {/* 3. VENTANA DEL MAPA + ROSA DE LOS VIENTOS + FLECHAS (MOSAICO CONTINUO SIN BORDES NEGROS) */}
      <div className="relative w-full aspect-[16/10] sm:aspect-[16/9] min-h-[250px] sm:min-h-[280px] rounded-xl overflow-hidden border border-slate-700 shadow-inner bg-slate-950">
        {/* CAPA 1: MOSAICO DE CALLEJERO OPENSTREETMAP 100% CONTINUO (5x3 TESELAS) */}
        <div 
          className="absolute pointer-events-none select-none"
          style={{
            width: `${5 * 256}px`,
            height: `${3 * 256}px`,
            left: `calc(50% - ${2 * 256 + subPixelX}px)`,
            top: `calc(50% - ${1 * 256 + subPixelY}px)`
          }}
        >
          {[-1, 0, 1].map(dy => (
            <div key={dy} className="flex">
              {[-2, -1, 0, 1, 2].map(dx => (
                <img
                  key={`${dx}-${dy}`}
                  src={`https://tile.openstreetmap.org/${zoom}/${centerTileX + dx}/${centerTileY + dy}.png`}
                  alt="Callejero Costa"
                  className="w-[256px] h-[256px] block select-none"
                  style={{ filter: 'saturate(1.2) contrast(1.05)' }}
                  loading="eager"
                />
              ))}
            </div>
          ))}
        </div>
        {/* Overlay sutil para que las líneas SVG resalten sobre el mapa */}
        <div className="absolute inset-0 bg-slate-950/20 pointer-events-none" />

        {/* CAPA 2 (ROSA DE LOS VIENTOS SUTIL) + CAPA 3 (AGUJAS DE PRECISIÓN MICRO-PUNTA) */}
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <svg viewBox="0 0 360 220" className="w-full h-full max-w-lg">
            <defs>
              <filter id="vectorDropGlow" x="-30%" y="-30%" width="160%" height="160%">
                <feDropShadow dx="0" dy="1" stdDeviation="1.8" floodColor="#000000" floodOpacity="0.95" />
              </filter>
              {/* Puntas de flecha micro-estilizadas (Agujas de compás náutico) */}
              <marker id="arrowWindMicro" markerWidth="3.5" markerHeight="3.5" refX="3" refY="1.75" orient="auto">
                <path d="M0,0.4 L0,3.1 L3.1,1.75 z" fill={windColor} stroke="#0f172a" strokeWidth="0.4" />
              </marker>
              <marker id="arrowSwellMicro" markerWidth="3.5" markerHeight="3.5" refX="3" refY="1.75" orient="auto">
                <path d="M0,0.4 L0,3.1 L3.1,1.75 z" fill="#818cf8" stroke="#0f172a" strokeWidth="0.4" />
              </marker>
            </defs>

            {/* CAPA 2: ROSA DE LOS VIENTOS DE ALTO CONTRASTE CON HALOS SLATE */}
            <g opacity="0.90">
              {/* Sombra oscura posterior en líneas para que resalten sobre mapa claro u oscuro */}
              <circle cx={cx} cy={cy} r={R} fill="none" stroke="rgba(15,23,42,0.8)" strokeWidth="3" strokeDasharray="3 3" />
              <circle cx={cx} cy={cy} r={R} fill="none" stroke="#ffffff" strokeWidth="1.5" strokeDasharray="3 3" />
              <circle cx={cx} cy={cy} r={R * 0.5} fill="none" stroke="rgba(15,23,42,0.8)" strokeWidth="2.5" strokeDasharray="2 4" />
              <circle cx={cx} cy={cy} r={R * 0.5} fill="none" stroke="#ffffff" strokeWidth="1" strokeDasharray="2 4" />
              <line x1={cx} y1={cy - R - 6} x2={cx} y2={cy + R + 6} stroke="rgba(15,23,42,0.8)" strokeWidth="2.5" strokeDasharray="2 2" />
              <line x1={cx} y1={cy - R - 6} x2={cx} y2={cy + R + 6} stroke="#ffffff" strokeWidth="1.2" strokeDasharray="2 2" />
              <line x1={cx - R - 6} y1={cy} x2={cx + R + 6} y2={cy} stroke="rgba(15,23,42,0.8)" strokeWidth="2.5" strokeDasharray="2 2" />
              <line x1={cx - R - 6} y1={cy} x2={cx + R + 6} y2={cy} stroke="#ffffff" strokeWidth="1.2" strokeDasharray="2 2" />
              
              {/* Textos Cardinales con Borde Oscuro Slate #0f172a Hyper-Nítidos */}
              <text x={cx} y={cy - R + 14} fontSize="11" fontWeight="900" fill="#f87171" stroke="#0f172a" strokeWidth="3" style={{ paintOrder: 'stroke fill' }} textAnchor="middle">N (0º)</text>
              <text x={cx + R - 14} y={cy + 4} fontSize="10" fontWeight="900" fill="#38bdf8" stroke="#0f172a" strokeWidth="3" style={{ paintOrder: 'stroke fill' }} textAnchor="middle">E (90º)</text>
              <text x={cx} y={cy + R - 6} fontSize="10" fontWeight="900" fill="#c084fc" stroke="#0f172a" strokeWidth="3" style={{ paintOrder: 'stroke fill' }} textAnchor="middle">S (180º)</text>
              <text x={cx - R + 14} y={cy + 4} fontSize="10" fontWeight="900" fill="#34d399" stroke="#0f172a" strokeWidth="3" style={{ paintOrder: 'stroke fill' }} textAnchor="middle">O (270º)</text>
              
              {/* Línea Dorada de Costa */}
              <line x1={xCoast1} y1={yCoast1} x2={xCoast2} y2={yCoast2} stroke="#f59e0b" strokeWidth="3" strokeDasharray="4 2" filter="url(#vectorDropGlow)" />
            </g>

            {/* CAPA 3: VECTORES DE PRECISIÓN (TRAZO Y PUNTA MICRO) */}
            {/* Flecha Viento */}
            <g filter="url(#vectorDropGlow)">
              <line 
                x1={xWindStart} 
                y1={yWindStart} 
                x2={xWindEnd} 
                y2={yWindEnd} 
                stroke={windColor} 
                strokeWidth="2.6" 
                strokeLinecap="round"
                markerEnd="url(#arrowWindMicro)"
                className="transition-all duration-300"
              />
            </g>

            {/* Flecha Swell / Ola (Violeta sólido) */}
            <g filter="url(#vectorDropGlow)">
              <line 
                x1={xSwellStart} 
                y1={ySwellStart} 
                x2={xSwellEnd} 
                y2={ySwellEnd} 
                stroke="#818cf8" 
                strokeWidth="3" 
                strokeLinecap="round"
                markerEnd="url(#arrowSwellMicro)"
                className="transition-all duration-300"
              />
            </g>

            {/* Punto Central de Nadador (Faro Fijo Sin Parpadeos) */}
            <circle cx={cx} cy={cy} r="4" fill="#38bdf8" stroke="#ffffff" strokeWidth="1.8" filter="url(#vectorDropGlow)" />
          </svg>
        </div>
      </div>

      {/* 3.1 LEYENDA VISUAL RÁPIDA DEL MAPA (HITO 53.6: 1 renglón inequívoco para neófitos) */}
      <div className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1 px-2.5 py-1.5 rounded-xl bg-slate-950/75 border border-slate-800 text-[10px] text-slate-300 font-semibold">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3.5 h-0.5 border-t-2 border-dashed border-amber-400"></span>
          <span>Línea de costa</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3.5 h-1 rounded-full" style={{ backgroundColor: windColor }}></span>
          <span>Flecha viento (hacia dónde sopla)</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3.5 h-1 rounded-full bg-indigo-400"></span>
          <span>Flecha violeta: empuje de ola</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-2 h-2 rounded-full bg-sky-400 ring-1 ring-white"></span>
          <span>Tu orilla</span>
        </span>
      </div>

      {/* 4. BARRA HORARIA FLOTANTE INFERIOR */}
      <div className="pt-2 border-t border-slate-800">
        <div className="flex items-center justify-between mb-1.5 text-[10px] font-black uppercase text-slate-400 tracking-wider">
          <span>⏱️ Selecciona o desliza la hora del día:</span>
          <span className="text-indigo-400 font-bold">{currentHour.time} ({hourlyData.length} horas)</span>
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
          {hourlyData.map((hr, idx) => {
            const isSel = activeIdx === idx;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => onSelectHour(idx)}
                className={`py-1 px-2.5 rounded-lg text-[10px] font-black shrink-0 transition-all cursor-pointer ${
                  isSel
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/40 scale-105 border border-indigo-400'
                    : 'bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-white border border-slate-700'
                }`}
              >
                {hr.time}
              </button>
            );
          })}
        </div>
      </div>

    </div>
  );
};

function parseBoyaNum(val, min = -100, max = 500) {
  if (val === undefined || val === null || val === "") return null;
  
  // Si Google Sheets mutó un número decimal en fecha ISO de medianoche Madrid (ej: 18.5 -> 18 de mayo 00:00 Europe/Madrid)
  if (typeof val === 'string' && val.includes('T') && val.includes('Z')) {
    try {
      const d = new Date(val);
      if (!isNaN(d.getTime())) {
        const parts = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/Madrid',
          day: 'numeric',
          month: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        }).formatToParts(d);
        const getP = (t) => Number(parts.find(p => p.type === t)?.value);
        const hh = getP('hour');
        const mm = getP('minute');
        // Solo reconstruir si es una celda fecha pura de medianoche en Madrid (00:00 / 24:00), nunca timestamps reales del día
        if ((hh === 0 || hh === 24) && mm === 0) {
          const day = getP('day');
          const month = getP('month');
          if (day > 0 && month > 0 && month <= 12) {
            const reconstructed = parseFloat(`${day}.${month}`);
            if (!isNaN(reconstructed) && reconstructed >= min && reconstructed <= max) {
              return reconstructed;
            }
          }
        }
      }
    } catch (e) {}
    return null;
  }

  const str = String(val).trim();
  if (str.includes('T') || str.includes('Z') || str.includes('/') || str.length > 15) return null;
  const num = parseFloat(str.replace(',', '.'));
  if (isNaN(num) || num < min || num > max) return null;
  return num;
}

function parseBoyaDir(val) {
  if (val === undefined || val === null || val === "") return null;
  const str = String(val).trim().toUpperCase();
  const compass16 = {
    N: 0, NORTE: 0,
    NNE: 22.5,
    NE: 45, NORESTE: 45, NORDESTE: 45,
    ENE: 67.5,
    E: 90, ESTE: 90, LEVANTE: 90,
    ESE: 112.5,
    SE: 135, SURESTE: 135, SUDESTE: 135,
    SSE: 157.5,
    S: 180, SUR: 180,
    SSO: 202.5, SSW: 202.5,
    SO: 225, SW: 225, SUROESTE: 225, SUDOESTE: 225,
    OSO: 247.5, WSW: 247.5,
    O: 270, W: 270, OESTE: 270, PONIENTE: 270,
    ONO: 292.5, WNW: 292.5,
    NO: 315, NW: 315, NOROESTE: 315, TERRAL: 315,
    NNO: 337.5, NNW: 337.5
  };
  if (compass16[str] !== undefined) return compass16[str];
  return parseBoyaNum(val, 0, 360);
}

function parseBoyaTemp(val) {
  return parseBoyaNum(val, 5, 35);
}

function formatBoyaTemp(val) {
  const parsed = parseBoyaTemp(val);
  if (parsed === null) return '—';
  return `${parsed.toFixed(1)}`;
};

function getWindDirection(degrees) {
  if (degrees === undefined || degrees === null || (typeof degrees === "number" && Number.isNaN(degrees))) return "—";
  if (degrees === "-") return "-";
  const d = Number(degrees);
  if (Number.isNaN(d)) return "—";
  if (d > 337.5 || d <= 22.5) return '⬇️ N';
  if (d > 22.5 && d <= 67.5) return '↙️ NE';
  if (d > 67.5 && d <= 112.5) return '⬅️ E';
  if (d > 112.5 && d <= 157.5) return '↖️ SE';
  if (d > 157.5 && d <= 202.5) return '⬆️ S';
  if (d > 202.5 && d <= 247.5) return '↗️ SO';
  if (d > 247.5 && d <= 292.5) return '➡️ O';
  if (d > 292.5 && d <= 337.5) return '↘️ NO';
  return '-';
};

function getWindDirectionFullName(degrees) {
  const dirStr = getWindDirection(degrees);
  if (dirStr === "—" || dirStr === "-" || !dirStr) return dirStr;
  const cleanDir = dirStr.replace(/[^A-Z]/g, '').trim();
  const names = {
    'N': 'Norte',
    'NE': 'Nordeste',
    'E': 'Levante',
    'SE': 'Sureste',
    'S': 'Sur',
    'SO': 'Suroeste',
    'O': 'Poniente',
    'NO': 'Noroeste'
  };
  return names[cleanDir] ? `${dirStr} (${names[cleanDir]})` : dirStr;
};

function parseSwimmerSensaciones(textVal) {

  const text = textVal !== null && textVal !== undefined ? String(textVal) : '';
  if (!text) return { nombre: 'Anónimo', medusas: 'Ninguna', agua: 'Limpia', comentario: '' };
  
  const matchNew = text.match(/^\[Nombre:\s*([^|\]]+?)\s*\|\s*Medusas:\s*([^|\]]+?)\s*\|\s*Agua:\s*([^|\]]+?)(?:\s*\|[^\]]*)?\]\s*([\s\S]*)$/i);
  if (matchNew) {
    return {
      nombre: matchNew[1].trim(),
      medusas: matchNew[2].trim(),
      agua: matchNew[3].trim(),
      comentario: matchNew[4].trim()
    };
  }
  
  const matchOld = text.match(/^\[Medusas:\s*([^|\]]+?)\s*\|\s*Agua:\s*([^|\]]+?)(?:\s*\|[^\]]*)?\]\s*([\s\S]*)$/i);
  if (matchOld) {
    return {
      nombre: 'Anónimo',
      medusas: matchOld[1].trim(),
      agua: matchOld[2].trim(),
      comentario: matchOld[3].trim()
    };
  }
  
  return {
    nombre: 'Anónimo',
    medusas: 'Ninguna',
    agua: 'Limpia',
    comentario: text
  };
};

const parseSensacionesDetails = parseSwimmerSensaciones;

function getIsoDateString(dateObj = new Date()) {
  const d = new Date(dateObj);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getYesterdayIsoString() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return getIsoDateString(d);
}

function generateCanonicalSlotId(playaKey, dateStr, hourStr) {
  const cleanPlaya = (playaKey || 'mis').substring(0, 3).toUpperCase();
  const cleanDate = (dateStr || getIsoDateString()).replace(/-/g, '');
  const cleanHour = (hourStr || '11:00').replace(':', '').padStart(4, '0').substring(0, 4);
  return `${cleanPlaya}-${cleanDate}-${cleanHour}`;
}

function formatFriendlyDate(dateString) {
  if (!dateString) return 'Hoy';
  try {
    const regDate = new Date(dateString);
    if (isNaN(regDate.getTime())) return 'Hoy';
    
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    
    const isToday = regDate.toDateString() === today.toDateString();
    const isYesterday = regDate.toDateString() === yesterday.toDateString();
    
    const timeStr = regDate.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    
    if (isToday) return `Hoy, ${timeStr}`;
    if (isYesterday) return `Ayer, ${timeStr}`;
    
    const dayName = regDate.toLocaleDateString('es-ES', { weekday: 'long' });
    const capitalizedDay = dayName.charAt(0).toUpperCase() + dayName.slice(1);
    return `${capitalizedDay}, ${regDate.getDate()} ${regDate.toLocaleString('es-ES', { month: 'short' })}`;
  } catch (e) {
    return String(dateString) || "Hoy";
  }
}

function cleanHourString(raw) {
  if (!raw) return '';
  const str = String(raw).trim();
  if (str.includes('1899') || str.includes('GMT') || /\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(str)) {
    const d = new Date(raw);
    if (!isNaN(d.getTime())) {
      // Celdas solo-hora 1899 de Sheets: si segundos UTC === 0 no traen desplazamiento LMT (-14m44s), leer directo en UTC
      if (str.includes('1899') && d.getUTCSeconds() === 0) {
        return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
      }
      try {
        return new Intl.DateTimeFormat('es-ES', {
          timeZone: 'Europe/Madrid',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        }).format(d);
      } catch (e) {
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      }
    }
  }
  if (/^\d{4}-\d{2}-\d{2}[ T](\d{1,2}:\d{2})/.test(str)) {
    const m = str.match(/^\d{4}-\d{2}-\d{2}[ T](\d{1,2}:\d{2})/);
    if (m && m[1]) return m[1].padStart(5, '0');
  }
  if (/^\d{1,2}\/\d{1,2}\/\d{4}[ T]+(\d{1,2}:\d{2})/.test(str)) {
    const m = str.match(/^\d{1,2}\/\d{1,2}\/\d{4}[ T]+(\d{1,2}:\d{2})/);
    if (m && m[1]) return m[1].padStart(5, '0');
  }
  const timeOnly = str.match(/^(\d{1,2}:\d{2})/);
  if (timeOnly) return timeOnly[1].padStart(5, '0');
  return str.length >= 5 ? str.substring(0, 5) : str;
}

function formatSwimFriendly(dateVal, swimHourRaw) {
  let rawDateStr = String(dateVal || '').trim();
  const rawHourStr = String(swimHourRaw || '').trim();
  
  // Si swimHourRaw contiene fecha ISO con zona horaria o GMT, convertir a fecha local primero
  if (rawHourStr.includes('GMT') || /\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(rawHourStr)) {
    const dParsed = new Date(rawHourStr);
    if (!isNaN(dParsed.getTime()) && dParsed.getFullYear() > 1970) {
      rawDateStr = getIsoDateString(dParsed);
    }
  } else if (/^\d{4}-\d{2}-\d{2}/.test(rawHourStr)) {
    const yr = parseInt(rawHourStr.substring(0, 4), 10);
    if (yr > 1970) {
      rawDateStr = rawHourStr.split(' ')[0].split('T')[0];
    }
  } else if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(rawHourStr)) {
    const euMatch = rawHourStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (euMatch) {
      rawDateStr = `${euMatch[3]}-${euMatch[2].padStart(2, '0')}-${euMatch[1].padStart(2, '0')}`;
    }
  }

  // Normalizar rawDateStr europeo DD/MM/YYYY o ISO con zona horaria
  if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(rawDateStr)) {
    const euMatch = rawDateStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (euMatch) {
      rawDateStr = `${euMatch[3]}-${euMatch[2].padStart(2, '0')}-${euMatch[1].padStart(2, '0')}`;
    }
  } else if (rawDateStr.includes('GMT') || /^\d{4}-\d{2}-\d{2}T/.test(rawDateStr)) {
    const dParsed = new Date(rawDateStr);
    if (!isNaN(dParsed.getTime())) {
      rawDateStr = getIsoDateString(dParsed);
    }
  }

  const swimHour = cleanHourString(rawHourStr);
  if (!rawDateStr) return swimHour || '—';
  
  const hourSuffix = swimHour ? `, ${swimHour}` : '';
  const todayStr = getIsoDateString();
  const yestStr = getYesterdayIsoString();

  if (rawDateStr.startsWith(todayStr)) {
    return `Hoy${hourSuffix}`;
  } else if (rawDateStr.startsWith(yestStr)) {
    return `Ayer${hourSuffix}`;
  }

  try {
    let regDate;
    if (/^\d{4}-\d{2}-\d{2}/.test(rawDateStr)) {
      const parts = rawDateStr.split('T')[0].split(' ')[0].split('-');
      regDate = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    } else {
      regDate = new Date(rawDateStr);
    }
    
    if (isNaN(regDate.getTime())) return `${rawDateStr}${hourSuffix}`;

    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    
    if (regDate.toDateString() === today.toDateString()) {
      return `Hoy${hourSuffix}`;
    } else if (regDate.toDateString() === yesterday.toDateString()) {
      return `Ayer${hourSuffix}`;
    } else {
      const dayName = regDate.toLocaleDateString('es-ES', { weekday: 'long' });
      const capitalizedDay = dayName.charAt(0).toUpperCase() + dayName.slice(1);
      const dayNum = regDate.getDate();
      const monthName = regDate.toLocaleString('es-ES', { month: 'short' });
      return `${capitalizedDay} ${dayNum} ${monthName}${hourSuffix}`;
    }
  } catch (e) {
    return `${rawDateStr}${hourSuffix}`;
  }
}

function formatBoyaPeriod(raw) {
  if (!raw) return '—';
  const str = String(raw).trim();
  if (str.includes('T') || str.includes('Z') || str.length > 10) return '—';
  const num = parseFloat(str.replace(',', '.'));
  if (isNaN(num) || num <= 0 || num > 30) return '—';
  return `${num.toFixed(1)}s`;
}

function getRecordType(item) {
  if (!item) return 'swimmer_report';
  const orig = String(item.origenDato || "").trim();
  const notes = String(item.notas || item.notasCalibracion || "").trim();
  const sens = String(item.sensaciones || "").trim();
  const hasOlas = item.realOlas !== undefined && item.realOlas !== null && item.realOlas !== "";
  
  if (orig === 'Admin: Factor' || sens.includes('[FactorConfig:')) {
    return 'system_factor';
  }

  if (notes.includes('[ALERTA_OFICIAL]') || orig === 'Admin: Alerta' || orig.toLowerCase().includes('alerta')) {
    return 'admin_alert';
  }
  
  if (
    orig.startsWith('Boya:') ||
    orig.includes('Telemetría') ||
    orig.includes('Sincronización') ||
    orig.includes('Open-Meteo') ||
    notes.includes('Vercel Cron') ||
    (orig === 'Web Admin' && !hasOlas)
  ) {
    return 'buoy_sync';
  }
  
  if (orig === 'Nadador: Mensaje' || (orig === 'Nadador' && !hasOlas)) {
    return 'swimmer_msg';
  }
  
  if (orig === 'Admin: Calibración' || (orig === 'Web Admin' && hasOlas)) {
    return 'admin_report';
  }
  
  if (orig === 'Nadador: Reporte' || (orig === 'Nadador' && hasOlas)) {
    return 'swimmer_report';
  }
  
  return 'swimmer_report';
}

function swimmerScaleToMeters(v) {
  if (v === null || v === undefined || v === "" || v === 0 || v === "0") return null;
  const rawStr = String(v).trim();
  const hasDecimalSep = rawStr.includes('.') || rawStr.includes(',');
  const val = parseFloat(rawStr.replace(",", "."));
  if (isNaN(val)) return null;
  // Si viene explícitamente como decimal en metros (ej. "1.0", "0.35", "2,0"), tratar directo en metros
  if (hasDecimalSep && val > 0 && val <= 3.5) return val;
  if (val === 1) return 0.05;
  if (val === 2) return 0.20;
  if (val === 3) return 0.45;
  if (val === 4) return 0.80;
  if (val === 5) return 1.20;
  if (val > 0 && val <= 3.5) return val;
  return null;
};

/**
 * HITO 47 / 53.9: Consulta reactiva del pronóstico de la app para una playa, fecha y hora específicas
 */
function getForecastForSlot(beachKey, dateStr, hourStr, beachData, comparisonForecast, selectedBeach, cloudConfigSectores = null) {
  if (!hourStr) return null;
  const cleanH = cleanHourString(hourStr);
  const hourPrefix = cleanH.split(':')[0].padStart(2, '0');
  const todayStr = getIsoDateString();
  const yesterdayStr = getYesterdayIsoString();
  
  let targetDay = null;
  if (beachData && Array.isArray(beachData) && beachData.length > 0) {
    if (dateStr) {
      targetDay = beachData.find(d => d && d.isoDate === dateStr) || null;
      if (!targetDay) {
        if (dateStr === yesterdayStr) targetDay = beachData[0] || null;
        else if (dateStr === todayStr) targetDay = beachData[1] || null;
      }
    } else {
      targetDay = beachData[1] || beachData[0] || null;
    }
  }

  let hourItem = null;
  if (targetDay && Array.isArray(targetDay.hourly)) {
    hourItem = targetDay.hourly.find(h => (h.time || '').startsWith(hourPrefix));
  }

  if (hourItem) {
    const parsedRawSat = parseFloat(hourItem.rawSwellH ?? hourItem.swellH);
    const rawSat = Number.isFinite(parsedRawSat) ? parsedRawSat : 0.25;
    const parsedOurWave = parseFloat(hourItem.swellH);
    let ourWave = Number.isFinite(parsedOurWave) ? parsedOurWave : 0.20;
    if (beachKey && selectedBeach && beachKey !== selectedBeach) {
      const activeSecs = cloudConfigSectores && cloudConfigSectores[beachKey]?.sectors;
      const rawWDir = (hourItem.windDir !== '-' && hourItem.windDir !== null && hourItem.windDir !== undefined) ? hourItem.windDir : hourItem.swellDir;
      const parsedDir = Number(rawWDir);
      const wDirDeg = Number.isFinite(parsedDir) ? (Math.round(((parsedDir % 360) + 360) % 360) || 360) : 110;
      const parsedWindSpd = (hourItem.windS !== '-' && hourItem.windS !== null && hourItem.windS !== undefined) ? Number(hourItem.windS) : 6.5;
      const isFuerte = (Number.isFinite(parsedWindSpd) ? parsedWindSpd : 6.5) >= 12.0;
      const matchedSec = Array.isArray(activeSecs)
        ? (activeSecs.find(s => s.min !== null && s.max !== null && wDirDeg >= s.min && wDirDeg <= s.max) || activeSecs.find(s => s.id === 'levante'))
        : null;
      const rawSecFactor = matchedSec ? (isFuerte ? matchedSec.factor_fuerte : matchedSec.factor_suave) : null;
      const parsedSecFactor = (rawSecFactor !== null && rawSecFactor !== undefined && rawSecFactor !== '') ? Number(String(rawSecFactor).replace(',', '.').trim()) : NaN;
      const factorRatio = !isNaN(parsedSecFactor) ? parsedSecFactor : ((beachKey === 'malagueta' || beachKey === 'pedregalejo') ? 0.55 : 0.75);
      ourWave = parseFloat((rawSat * factorRatio).toFixed(2));
    }

    // Determinar sentido y nivel de deriva previsto (alineado con DRIFT_MIN_KTS = 0.12)
    let predictedDriftType = 'none';
    let driftObj = hourItem.drift || null;
    if (driftObj) {
      const dTxt = String(driftObj.short || driftObj.directionText || '').toLowerCase();
      const netKts = typeof driftObj.netLateralKts === 'number' ? driftObj.netLateralKts : 0;
      if (dTxt.includes('poniente') || netKts < -0.12) {
        predictedDriftType = 'poniente';
      } else if (dTxt.includes('levante') || netKts > 0.12) {
        predictedDriftType = 'levante';
      }
    } else {
      driftObj = {
        icon: '⚪',
        short: 'Sin Deriva Lateral',
        directionText: 'Nula / Despreciable',
        velKts: '0.0',
        nivel: 'Nula',
        tactica: 'Sin deriva apreciable.'
      };
    }

    // Convertir riesgo de resaca a escala aproximada 1-5
    const ripRiskText = hourItem.ripRisk || 'Nulo';
    let predictedResacaNum = 1;
    if (ripRiskText === 'Alta') predictedResacaNum = 4;
    else if (ripRiskText === 'Media') predictedResacaNum = 3;
    else if (ripRiskText === 'Baja') predictedResacaNum = 2;
    else predictedResacaNum = 1;

    // Convertir deriva a escala aproximada 1-5
    let predictedCorrienteNum = 1;
    const absKts = parseFloat(driftObj.velKts || 0) || 0;
    if (absKts >= 1.0) predictedCorrienteNum = 4;
    else if (absKts >= 0.6) predictedCorrienteNum = 3;
    else if (absKts >= 0.25) predictedCorrienteNum = 2;
    else predictedCorrienteNum = 1;

    const parsedWindVal = (hourItem.windS !== '-' && hourItem.windS !== undefined && hourItem.windS !== null) ? parseFloat(hourItem.windS) : NaN;
    const parsedWindDirVal = (hourItem.windDir !== '-' && hourItem.windDir !== undefined && hourItem.windDir !== null) ? Number(hourItem.windDir) : NaN;
    const parsedSwellDirVal = (hourItem.swellDir !== '-' && hourItem.swellDir !== undefined && hourItem.swellDir !== null) ? Number(hourItem.swellDir) : NaN;
    const parsedScoreVal = (hourItem.hourScore !== undefined && hourItem.hourScore !== null) ? Number(hourItem.hourScore) : NaN;

    return {
      swellH: ourWave,
      rawSwellH: rawSat,
      windS: Number.isFinite(parsedWindVal) ? parsedWindVal : 6.5,
      windDir: Number.isFinite(parsedWindDirVal) ? parsedWindDirVal : 110,
      hourScore: Number.isFinite(parsedScoreVal) ? parsedScoreVal : 75,
      waveEnergy: hourItem.waveEnergy || 'Baja',
      ripRisk: ripRiskText,
      ripColor: hourItem.ripColor || 'text-slate-600',
      predictedResacaNum: predictedResacaNum,
      drift: driftObj,
      driftType: predictedDriftType,
      predictedCorrienteNum: predictedCorrienteNum,
      period: hourItem.period || '4.5',
      swellDir: Number.isFinite(parsedSwellDirVal) ? parsedSwellDirVal : 110,
      presionMSL: hourItem.presionMSL || '',
      humidity: hourItem.humidity || '',
      dewPoint: hourItem.dewPoint || '',
      airTemp: hourItem.airTemp || '',
      cape: hourItem.cape || '',
      localRule: hourItem.localRule || ''
    };
  }

  // Fallback comparisonForecast solo válido si es HOY y la misma playa activa
  if ((!dateStr || dateStr === todayStr) && (!beachKey || !selectedBeach || beachKey === selectedBeach) && comparisonForecast && Array.isArray(comparisonForecast)) {
    const matchedHour = comparisonForecast.find(h => (h.time || '').startsWith(hourPrefix));
    if (matchedHour) {
      const parsedCompW = parseFloat(matchedHour.waveEcmwf ?? matchedHour.waveGfs);
      const wVal = Number.isFinite(parsedCompW) ? parsedCompW : 0.25;
      return {
        swellH: wVal,
        rawSwellH: wVal,
        windS: 6.5,
        windDir: 110,
        hourScore: 70,
        waveEnergy: 'Baja',
        ripRisk: 'Baja',
        ripColor: 'text-blue-600',
        predictedResacaNum: 2,
        drift: {
          icon: '⚪',
          short: 'Sin Deriva Definida',
          directionText: 'Nula / Despreciable',
          velKts: '0.0',
          nivel: 'Nula',
          tactica: 'Sin deriva apreciable.'
        },
        driftType: 'none',
        predictedCorrienteNum: 1,
        period: '4.5',
        swellDir: 110,
        presionMSL: '',
        humidity: '',
        dewPoint: '',
        airTemp: '',
        cape: '',
        localRule: ''
      };
    }
  }

  return null;
}

/**
 * Convierte clave VAPID Base64URL a Uint8Array estándar requerido por pushManager
 */
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, '+')
    .replace(/_/g, '/');

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * COMPONENTE: PushNotificationModal (Hito 44)
 * Gestión autónoma de suscripciones Web Push a 72h
 */
function PushNotificationModal({ 
  isOpen, 
  onClose, 
  onOpenOpportunities,
  vapidPublicKey = "BBd2zgCtf2M_SnXfMy4WC6QScpQEt1R2317LqJiAWQbc19LBSIXcSsxLgRoZiNwz2ZNTw0JedEFnxuPRTVBWKh0",
  webhookUrl = APPS_SCRIPT_WEBHOOK,
  currentBeach = "misericordia"
}) {
  const [permission, setPermission] = useState('default');
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [testLoading, setTestLoading] = useState(false);
  const [profile, setProfile] = useState(() => {
    try { return localStorage.getItem('openwater_push_profile') || 'nadador'; } catch (e) { return 'nadador'; }
  });
  const [selectedBeach, setSelectedBeach] = useState(() => {
    try { return localStorage.getItem('openwater_push_beach') || 'todas'; } catch (e) { return 'todas'; }
  });
  const [statusMessage, setStatusMessage] = useState(null);
  const [isSupported, setIsSupported] = useState(true);
  const testTimerRef = useRef(null);

  useEffect(() => {
    try { localStorage.setItem('openwater_push_profile', profile); } catch (e) {}
  }, [profile]);

  useEffect(() => {
    try { localStorage.setItem('openwater_push_beach', selectedBeach); } catch (e) {}
  }, [selectedBeach]);

  useEffect(() => {
    if (!isOpen) {
      if (testTimerRef.current) {
        clearTimeout(testTimerRef.current);
        testTimerRef.current = null;
      }
      return;
    }
    setStatusMessage(null);
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setIsSupported(false);
      return;
    }

    setPermission(Notification.permission);
    checkExistingSubscription();
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (testTimerRef.current) {
        clearTimeout(testTimerRef.current);
        testTimerRef.current = null;
      }
    };
  }, []);

  const checkExistingSubscription = async () => {
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      setIsSubscribed(!!sub);
    } catch (e) {
      console.warn("Error comprobando suscripción push previa:", e);
    }
  };

  const handleSubscribe = async () => {
    if (!isSupported) {
      setStatusMessage({ type: 'error', text: 'Tu navegador no soporta notificaciones Web Push.' });
      return;
    }

    setLoading(true);
    setStatusMessage(null);

    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);

      if (perm !== 'granted') {
        setStatusMessage({ 
          type: 'error', 
          text: 'Permiso denegado. Para recibir alertas, habilita las notificaciones en el icono de candado de tu navegador.' 
        });
        setLoading(false);
        return;
      }

      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();

      // Cancelar suscripción previa si existía para forzar renovación limpia emparejada con la clave VAPID actual
      if (sub) {
        try {
          await sub.unsubscribe();
        } catch (unsubErr) {
          console.warn("Aviso al cancelar suscripción push previa:", unsubErr);
        }
      }

      const convertedKey = urlBase64ToUint8Array(vapidPublicKey);
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedKey
      });

      const subJson = sub.toJSON();

      const payload = {
        action: 'subscribe_push',
        endpoint: sub.endpoint,
        p256dh: subJson.keys?.p256dh || '',
        auth: subJson.keys?.auth || '',
        perfil: profile,
        playa: selectedBeach,
        timestamp: new Date().toISOString()
      };

      try {
        const resp = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(payload)
        });
        if (!resp.ok) {
          throw new Error(`El servidor respondió HTTP ${resp.status}`);
        }
      } catch (serverErr) {
        // Revertir suscripción local si el servidor no pudo guardarla para evitar falsos "Activo"
        try { await sub.unsubscribe(); } catch (e) {}
        setIsSubscribed(false);
        throw serverErr;
      }

      setIsSubscribed(true);
      setStatusMessage({ 
        type: 'success', 
        text: '¡Alertas inteligentes a 5 días activadas! Solo te avisaremos cuando haya buena ventana, confirmación para mañana o cambio importante.' 
      });
    } catch (err) {
      console.error("Error al suscribir:", err);
      setStatusMessage({ 
        type: 'error', 
        text: 'Hubo un error al suscribir tu dispositivo: ' + (err.message || 'Error de red') 
      });
    } finally {
      setLoading(false);
    }
  };

  const handleUnsubscribe = async () => {
    setLoading(true);
    setStatusMessage(null);

    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();

      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe();

        try {
          await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'unsubscribe_push', endpoint })
          });
        } catch (e) {}
      }

      setIsSubscribed(false);
      setStatusMessage({ type: 'info', text: 'Alertas desactivadas correctamente.' });
    } catch (err) {
      console.error("Error al desuscribir:", err);
      setStatusMessage({ type: 'error', text: 'No se pudo desactivar: ' + err.message });
    } finally {
      setLoading(false);
    }
  };

  const handleSendTestNotification = async (delaySeconds = 0) => {
    if (testTimerRef.current) {
      clearTimeout(testTimerRef.current);
      testTimerRef.current = null;
    }
    setTestLoading(true);
    if (delaySeconds > 0) {
      setStatusMessage({ 
        type: 'info', 
        text: `⏳ ¡Bloquea tu móvil o apaga la pantalla ahora! La notificación saltará en ${delaySeconds} segundos.` 
      });
    }

    testTimerRef.current = setTimeout(async () => {
      testTimerRef.current = null;
      try {
        const reg = await navigator.serviceWorker.ready;
        if (reg && typeof reg.showNotification === 'function') {
          const testUrl = `/?alerta=5d&perfil=${encodeURIComponent(profile)}&playa=${encodeURIComponent(selectedBeach)}`;
          await reg.showNotification('🌊 OpenWater Tracker Málaga', {
            body: profile === 'nadador'
              ? '✨ ¡Mañana Mar Balsa en La Misericordia! 08:00-11:00 con ola 0.16m y viento 5kt (+2 días en 5d). Toca para ver 5 días.'
              : '🏄 ¡Mañana Swell Poniente/SO en Rincón de la Victoria! 0.78m · 6.2s (09:00-13:00). Toca para ver 5 días.',
            icon: '/icon-192.png',
            badge: '/badge-72.png',
            vibrate: [300, 100, 300, 100, 300],
            tag: 'openwater-alerta-5d',
            renotify: true,
            requireInteraction: true,
            data: { url: testUrl }
          });
          setStatusMessage({ 
            type: 'success', 
            text: delaySeconds > 0 ? '¡Alerta enviada mientras el móvil estaba en reposo!' : '¡Notificación de prueba enviada a tu pantalla!' 
          });
        } else {
          setStatusMessage({ type: 'error', text: 'Este navegador no soporta showNotification en el Service Worker.' });
        }
      } catch (e) {
        setStatusMessage({ type: 'error', text: 'Error en prueba: ' + (e?.message || 'permiso denegado') });
      } finally {
        setTestLoading(false);
      }
    }, delaySeconds * 1000);
  };

  const handleSendRealCloudPushTest = async () => {
    setTestLoading(true);
    setStatusMessage({ type: 'info', text: '📡 Enviando alerta real por Vercel y Google FCM a este dispositivo...' });
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) {
        setStatusMessage({ type: 'error', text: 'No se encontró suscripción activa en este navegador. Pulsa Activar Alertas.' });
        return;
      }
      const subJson = sub.toJSON();
      const payload = {
        subscriptions: [{
          endpoint: sub.endpoint,
          keys: {
            p256dh: subJson.keys?.p256dh || '',
            auth: subJson.keys?.auth || ''
          }
        }],
        payload: {
          title: '🌊 Prueba Real por la Nube (FCM)',
          body: '✨ ¡Conexión con Vercel y Google FCM 100% verificada! Tu dispositivo recibe alertas en la nube.',
          icon: '/icon-192.png',
          badge: '/badge-72.png',
          url: '/'
        }
      };

      const res = await fetch('/api/send-push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (data.sent > 0) {
        setStatusMessage({ 
          type: 'success', 
          text: '✅ ¡Entrega confirmada por Google FCM! La notificación ha sido despachada por la nube a tu dispositivo.' 
        });
      } else {
        const errObj = data.errors?.[0];
        const statusCode = errObj?.statusCode;
        let errDetail = errObj?.error || (data.deadEndpoints?.length > 0 ? "Clave caducada (HTTP 410 Gone)" : (data.error || "Error en servidor de notificaciones"));

        if (statusCode === 410 || statusCode === 404) {
          errDetail = "Tu suscripci\u00F3n previa en Google FCM estaba caducada (HTTP 410). Pulsa abajo en \"Desactivar Alertas\" y luego \"Activar\" para renovar tu token.";
        } else if (statusCode === 401) {
          errDetail = "Error de autorizaci\u00F3n VAPID (HTTP 401 Unauthorized): Las claves VAPID no coinciden con Google FCM.";
        }

        setStatusMessage({
          type: "error",
          text: "\u274C Google FCM rechaz\u00F3 tu suscripci\u00F3n: " + errDetail
        });
      }
    } catch (err) {
      setStatusMessage({ type: 'error', text: 'Error contactando con el despachador de Vercel: ' + err.message });
    } finally {
      setTestLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
      <div className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden">
        
        {/* Cabecera con degradado */}
        <div className="bg-gradient-to-r from-blue-600 via-indigo-600 to-cyan-500 p-6 text-white">
          <button 
            type="button"
            onClick={onClose}
            className="absolute top-5 right-5 p-2 text-white/80 hover:text-white rounded-full hover:bg-white/10 transition-colors"
          >
            <X size={20} />
          </button>
          
          <div className="flex items-center space-x-3 mb-2">
            <div className="p-2.5 bg-white/20 rounded-2xl backdrop-blur-md">
              <BellRing size={26} className="text-yellow-300 animate-pulse" />
            </div>
            <div>
              <h2 className="text-xl font-black tracking-tight">Alertas Inteligentes a 5 Días</h2>
              <p className="text-xs text-blue-100 font-medium">Sin spam: solo te avisamos si hay buena ventana o cambio real</p>
            </div>
          </div>
        </div>

        {/* Contenido del modal */}
        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          
          {/* Acceso rápido al Radar de Oportunidades a 5 días (Hito 52.4) */}
          {typeof onOpenOpportunities === 'function' && (
            <button
              type="button"
              onClick={() => onOpenOpportunities(profile, selectedBeach)}
              className="w-full p-3.5 rounded-2xl bg-gradient-to-r from-sky-50 via-blue-50 to-indigo-50 hover:from-sky-100 hover:to-indigo-100 border border-blue-200/80 flex items-center justify-between gap-3 text-left transition-all shadow-sm group"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="text-xl shrink-0">🔭</span>
                <div className="min-w-0">
                  <span className="block text-xs font-black text-blue-900">Ver Resumen de Oportunidades a 5 Días</span>
                  <span className="block text-[11px] text-blue-700/80 truncate">Consulta ahora el mejor día y la playa ganadora de esta semana</span>
                </div>
              </div>
              <ArrowUpRight size={18} className="text-blue-600 shrink-0 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            </button>
          )}

          {/* Mensajes de estado */}
          {statusMessage && (
            <div className={`p-3.5 rounded-2xl text-xs font-semibold flex items-center space-x-2 ${
              statusMessage.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' :
              statusMessage.type === 'error' ? 'bg-rose-50 text-rose-800 border border-rose-200' :
              'bg-blue-50 text-blue-800 border border-blue-200'
            }`}>
              {statusMessage.type === 'success' && <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />}
              {statusMessage.type === 'error' && <Info size={16} className="text-rose-600 shrink-0" />}
              {statusMessage.type === 'info' && <Info size={16} className="text-blue-600 shrink-0" />}
              <span>{statusMessage.text}</span>
            </div>
          )}

          {/* Garantía de Privacidad 100% Anónimo */}
          <div className="flex items-start space-x-3 p-3.5 bg-slate-50 border border-slate-200/80 rounded-2xl text-xs text-slate-600">
            <ShieldCheck size={20} className="text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <strong className="text-slate-800 block mb-0.5 font-bold">100% Anónimo y Sin Spam (Máx. 1 aviso/día)</strong>
              No recopilamos emails ni teléfonos. Solo enviamos aviso cuando aparece una nueva ventana en 5 días, se confirma mañana o cambia bruscamente el parte.
            </div>
          </div>

          {/* Selector de Perfil (Nadador vs Surfero) */}
          <div>
            <label className="block text-xs font-black uppercase tracking-wider text-slate-500 mb-2">
              1. Selecciona tu perfil de actividad:
            </label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setProfile('nadador')}
                className={`p-3.5 rounded-2xl border text-left transition-all ${
                  profile === 'nadador'
                    ? 'border-blue-500 bg-blue-50/60 ring-2 ring-blue-500/20'
                    : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                <div className="flex items-center space-x-2 mb-1">
                  <span className="text-lg">🏊‍♂️</span>
                  <span className="font-black text-xs text-slate-800">Nadador Aguas Abiertas</span>
                </div>
                <p className="text-[10.5px] text-slate-500 leading-tight">
                  Avisos de <strong>Mar Balsa</strong> (&le; 0.25m), <strong>Ventana de Oro</strong> y cambios de última hora a 5 días.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setProfile('surfero')}
                className={`p-3.5 rounded-2xl border text-left transition-all ${
                  profile === 'surfero'
                    ? 'border-indigo-500 bg-indigo-50/60 ring-2 ring-indigo-500/20'
                    : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                <div className="flex items-center space-x-2 mb-1">
                  <span className="text-lg">🏄‍♂️</span>
                  <span className="font-black text-xs text-slate-800">Surf / SUP / Tablón</span>
                </div>
                <p className="text-[10.5px] text-slate-500 leading-tight">
                  Radar dual de <strong>Levante y Poniente/SO</strong> con olas surfeables en Málaga (&ge; 0.45m, Tp &ge; 4.8s).
                </p>
              </button>
            </div>
          </div>

          {/* Selector de Playa (Orden Geográfico Oficial Hito 52.3/52.4) */}
          <div>
            <label className="block text-xs font-black uppercase tracking-wider text-slate-500 mb-2">
              2. Playa de seguimiento preferida:
            </label>
            <div className="relative">
              <select
                value={selectedBeach}
                onChange={(e) => setSelectedBeach(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                <option value="todas">🌊 Toda la Bahía de Málaga (Recomendado)</option>
                <option value="misericordia">🏖️ La Misericordia</option>
                <option value="malagueta">🏖️ La Malagueta</option>
                <option value="pedregalejo">🏖️ Pedregalejo</option>
                <option value="cala_del_moral">🏖️ La Cala del Moral</option>
                <option value="rincon_victoria">🏖️ Rincón de la Victoria</option>
                <option value="los_alamos">🏖️ Los Álamos</option>
                <option value="bajondillo">🏖️ El Bajondillo</option>
              </select>
            </div>
          </div>

          {/* Botonera de Acción */}
          <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row gap-2.5">
            {!isSubscribed ? (
              <button
                type="button"
                onClick={handleSubscribe}
                disabled={loading || !isSupported}
                className="flex-1 py-3 px-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded-2xl font-black text-xs tracking-wide shadow-lg shadow-blue-500/20 flex items-center justify-center space-x-2 transition-all disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>Conectando navegador...</span>
                  </>
                ) : (
                  <>
                    <BellRing size={16} />
                    <span>Activar Alertas a 5 Días Gratis</span>
                  </>
                )}
              </button>
            ) : (
              <div className="flex-1 flex flex-col gap-2">
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={handleSubscribe}
                    disabled={loading || testLoading}
                    className="w-full py-2.5 px-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded-2xl font-bold text-xs flex items-center justify-center space-x-1.5 transition-all shadow-sm disabled:opacity-50"
                    title="Guarda tu nuevo perfil (Nadador/Surf) o playa preferida en el servidor"
                  >
                    {loading ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                    <span>💾 Guardar Perfil y Playa Preferida</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSendRealCloudPushTest}
                    disabled={loading || testLoading}
                    className="w-full py-2.5 px-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white rounded-2xl font-bold text-xs flex items-center justify-center space-x-1.5 transition-all shadow-sm disabled:opacity-50"
                    title="Envía una notificación real a través de Vercel y Google FCM para comprobar que este dispositivo está 100% conectado"
                  >
                    {testLoading ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                    <span>🧪 Probar Envío Real por la Nube (FCM)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSendTestNotification(5)}
                    disabled={loading || testLoading}
                    className="w-full py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl font-semibold text-xs flex items-center justify-center space-x-1.5 transition-colors border border-slate-200 disabled:opacity-50"
                    title="Pulsa aquí y bloquea tu móvil inmediatamente para probar en reposo"
                  >
                    <span>⏱️ Probar Local en 5s (Bloquea móvil para comprobar pantalla)</span>
                  </button>
                </div>

                {/* Ayuda para pantalla de bloqueo y sonido */}
                <div className="p-3 bg-amber-50/80 border border-amber-200/90 rounded-2xl text-[11px] text-amber-950 space-y-1 mt-1">
                  <div className="flex items-center gap-1 font-black text-amber-900">
                    <span>💡 ¿No suena o no enciende la pantalla al estar bloqueado?</span>
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 text-slate-600">
                    <li><strong>Android:</strong> Mantén pulsado el icono de Chrome &gt; <em>Info de app</em> &gt; <em>Notificaciones</em> &gt; <em>Alertas</em> &gt; Activa <strong>"Emergente en pantalla"</strong> y <strong>"Permitir sonido"</strong>.</li>
                    <li><strong>PC (Windows):</strong> Comprueba que no tienes activo el modo <em>"No molestar / Asistente de concentración"</em> junto al reloj.</li>
                    <li><strong>iPhone:</strong> Debes añadir la web a la pantalla de inicio desde Safari (<em>Compartir &gt; Añadir a pantalla de inicio</em>).</li>
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={handleUnsubscribe}
                  disabled={loading || testLoading}
                  className="w-full py-2 px-3 bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-500 rounded-2xl font-bold text-xs flex items-center justify-center space-x-1.5 transition-colors border border-slate-200 mt-1"
                >
                  <BellOff size={14} />
                  <span>Desactivar Alertas en este dispositivo</span>
                </button>
              </div>
            )}
          </div>

        </div>

        {/* Pie de modal */}
        <div className="bg-slate-50 px-6 py-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
          <span>Estado del navegador: <strong className="font-semibold text-slate-700">{permission === 'granted' ? 'Permitido ✅' : permission === 'denied' ? 'Bloqueado ❌' : 'Sin activar ⚪'}</strong></span>
          <button type="button" onClick={onClose} className="font-bold text-blue-600 hover:underline">
            Cerrar
          </button>
        </div>

      </div>
    </div>
  );
}

/**
 * MODAL DE RESUMEN DE OPORTUNIDADES A 5 DÍAS — "OPCIÓN C INTELIGENTE" (Hito 52.4)
 * - Se abre al pulsar una notificación Push (?alerta=5d&perfil=...&playa=...) o desde el modal de Alertas.
 * - Prioridad 1: Foto oficial de las 7 playas desde Google Sheets (ESTADO_OPORTUNIDADES_5D).
 * - Prioridad 2: Vista previa en vivo calculada desde beachData de la playa activa si aún no hay foto en la nube.
 */
function Opportunities5dModal({
  isOpen,
  onClose,
  cloudOportunidades5d,
  beachData,
  selectedBeach,
  initialProfile = 'nadador',
  initialBeach = 'todas',
  onJumpToBeachDay,
  onOpenPushConfig
}) {
  const [activeProfile, setActiveProfile] = useState(initialProfile || 'nadador');
  const [activeBeach, setActiveBeach] = useState(initialBeach || 'todas');

  useEffect(() => {
    if (isOpen) {
      if (initialProfile) setActiveProfile(initialProfile);
      if (initialBeach) setActiveBeach(initialBeach);
    }
  }, [isOpen, initialProfile, initialBeach]);

  const PLAYA_OPTIONS = [
    { key: 'todas', label: '🌊 Toda la Bahía de Málaga' },
    { key: 'misericordia', label: '🏖️ La Misericordia' },
    { key: 'malagueta', label: '🏖️ La Malagueta' },
    { key: 'pedregalejo', label: '🏖️ Pedregalejo' },
    { key: 'cala_del_moral', label: '🏖️ La Cala del Moral' },
    { key: 'rincon_victoria', label: '🏖️ Rincón de la Victoria' },
    { key: 'los_alamos', label: '🏖️ Los Álamos' },
    { key: 'bajondillo', label: '🏖️ El Bajondillo' }
  ];

  const resolvedData = useMemo(() => {
    const todayIso = getIsoDateString(new Date());
    const groupKey = `${activeProfile}|${activeBeach}`;
    const cloudGroup = cloudOportunidades5d?.grupos?.[groupKey] || null;
    if (cloudGroup && Array.isArray(cloudGroup.oportunidades)) {
      // Hito 52.4b: Descartar fechas pasadas si la foto es de ayer y recalcular mejorDia si hace falta
      const validOpps = cloudGroup.oportunidades.filter(o => !o?.dateStr || String(o.dateStr).substring(0, 10) >= todayIso);
      let validBest = (cloudGroup.mejorDia && (!cloudGroup.mejorDia.dateStr || String(cloudGroup.mejorDia.dateStr).substring(0, 10) >= todayIso))
        ? cloudGroup.mejorDia
        : null;
      if (!validBest && validOpps.length > 0) {
        validOpps.forEach(o => {
          if (!validBest || o.score > validBest.score || (o.score === validBest.score && String(o.dateStr) < String(validBest.dateStr))) {
            validBest = o;
          }
        });
      }
      return {
        source: 'cloud',
        actualizado: cloudGroup.actualizado || cloudOportunidades5d?.actualizado || null,
        mejorDia: validBest,
        oportunidades: validOpps
      };
    }

    // Fallback en vivo desde beachData (para que el modal nunca salga vacío antes del primer cron de las 20:00h)
    const localOpps = [];
    if (Array.isArray(beachData) && beachData.length > 0) {
      const futureDays = beachData.filter(d => d && Number(d.offset) >= 1);
      const bName = BEACHES[selectedBeach]?.name || selectedBeach;
      const fmtH = (h) => `${String(Math.max(0, Math.min(23, h))).padStart(2, '0')}:00`;

      futureDays.forEach(day => {
        const hrs = (day.hourly || []).map(h => {
          const hourNum = parseInt(String(h.time || '0').split(':')[0], 10);
          return {
            hour: isNaN(hourNum) ? 0 : hourNum,
            wave: Number(h.swellH || 0),
            tp: Number(h.period || 0),
            dirOla: h.swellDir !== null && h.swellDir !== undefined ? Number(h.swellDir) : 0,
            windKn: (h.windS === '-' || h.windS === null || h.windS === undefined) ? null : Number(h.windS)
          };
        }).filter(h => h.hour >= 7 && h.hour <= 19);

        if (hrs.length === 0) return;

        if (activeProfile === 'nadador') {
          const validWindHrs = hrs.filter(h => h.windKn !== null && Number.isFinite(h.windKn));
          if (validWindHrs.length === 0) return; // No inventar calma si el satélite de viento está caído
          let curRun = [], bestRun = [];
          validWindHrs.forEach(h => {
            if (h.wave <= 0.25 && h.windKn <= 8.5) {
              if (curRun.length === 0 || h.hour === curRun[curRun.length - 1].hour + 1) curRun.push(h);
              else { if (curRun.length > bestRun.length) bestRun = [...curRun]; curRun = [h]; }
            } else if (curRun.length > 0) {
              if (curRun.length > bestRun.length) bestRun = [...curRun]; curRun = [];
            }
          });
          if (curRun.length > bestRun.length) bestRun = [...curRun];
          const avgWAll = validWindHrs.reduce((s, x) => s + x.wave, 0) / validWindHrs.length;
          const minWAll = Math.min(...validWindHrs.map(x => x.wave));
          const avgWnAll = validWindHrs.reduce((s, x) => s + x.windKn, 0) / validWindHrs.length;
          if (bestRun.length >= 2 || (minWAll <= 0.20 && avgWAll <= 0.25 && avgWnAll <= 9.0)) {
            const run = bestRun.length >= 2 ? bestRun : validWindHrs.filter(x => x.hour >= 8 && x.hour <= 13);
            const useRun = run.length > 0 ? run : validWindHrs;
            const avgW = useRun.reduce((s, x) => s + x.wave, 0) / useRun.length;
            const avgWn = useRun.reduce((s, x) => s + x.windKn, 0) / useRun.length;
            const startH = useRun[0].hour;
            const endH = Math.min(20, useRun[useRun.length - 1].hour + 1);
            const rawScore = 54 + Math.max(0, (0.28 - avgW) * 115) + Math.max(0, (9.5 - avgWn) * 2.2) + Math.min(10, Math.max(0, useRun.length - 2) * 3) + (startH <= 11 ? 5 : 0);
            const score = Math.max(45, Math.min(100, Math.round(rawScore)));
            localOpps.push({
              offset: day.offset,
              dateStr: day.isoDate,
              diaNombre: (day.dayLabel || '').split('(')[0].split(',')[0].trim() || `Día +${day.offset}`,
              dayLabel: day.dayLabel || `Día +${day.offset}`,
              playa: selectedBeach,
              playaName: bName,
              score,
              rating: score >= 85 ? 'Excelente' : (score >= 70 ? 'Muy buena' : 'Favorable'),
              startHour: startH,
              endHour: endH,
              franja: `${fmtH(startH)}-${fmtH(endH)}`,
              wave: Number(avgW.toFixed(2)),
              avgWind: Number(avgWn.toFixed(1)),
              waterTemp: day.temps?.water || 18
            });
          }
        } else {
          let curRun = [], bestRun = [];
          hrs.forEach(h => {
            const isLev = h.dirOla >= 60 && h.dirOla <= 140;
            const isPon = h.dirOla >= 190 && h.dirOla <= 260;
            if (h.wave >= 0.45 && h.tp >= 4.8 && (isLev || isPon)) {
              const tagged = { ...h, swellTipo: isLev ? 'Levante' : 'Poniente/SO' };
              if (curRun.length === 0 || h.hour === curRun[curRun.length - 1].hour + 1) curRun.push(tagged);
              else { if (curRun.length > bestRun.length) bestRun = [...curRun]; curRun = [tagged]; }
            } else if (curRun.length > 0) {
              if (curRun.length > bestRun.length) bestRun = [...curRun]; curRun = [];
            }
          });
          if (curRun.length > bestRun.length) bestRun = [...curRun];
          if (bestRun.length > 0) {
            const maxW = Math.max(...bestRun.map(x => x.wave));
            const maxTp = Math.max(...bestRun.map(x => x.tp));
            const validSurfWind = bestRun.filter(x => x.windKn !== null && Number.isFinite(x.windKn));
            const avgWn = validSurfWind.length > 0 ? (validSurfWind.reduce((s, x) => s + x.windKn, 0) / validSurfWind.length) : 0;
            const levC = bestRun.filter(x => x.swellTipo === 'Levante').length;
            const swellTipo = levC >= (bestRun.length - levC) ? 'Levante' : 'Poniente/SO';
            const startH = bestRun[0].hour;
            const endH = Math.min(20, bestRun[bestRun.length - 1].hour + 1);
            const score = Math.max(45, Math.min(100, Math.round(50 + Math.min(28, Math.max(0, maxW - 0.40) * 35) + Math.min(18, Math.max(0, maxTp - 4.5) * 4.5) + Math.min(8, Math.max(0, bestRun.length - 1) * 2.5))));
            localOpps.push({
              offset: day.offset,
              dateStr: day.isoDate,
              diaNombre: (day.dayLabel || '').split('(')[0].split(',')[0].trim() || `Día +${day.offset}`,
              dayLabel: day.dayLabel || `Día +${day.offset}`,
              playa: selectedBeach,
              playaName: bName,
              score,
              rating: score >= 84 ? 'Potente' : (score >= 68 ? 'Buena' : 'Surfeable'),
              startHour: startH,
              endHour: endH,
              franja: `${fmtH(startH)}-${fmtH(endH)}`,
              wave: Number(maxW.toFixed(2)),
              maxWave: Number(maxW.toFixed(2)),
              maxTp: Number(maxTp.toFixed(1)),
              avgWind: Number(avgWn.toFixed(1)),
              waterTemp: day.temps?.water || 18,
              swellTipo
            });
          }
        }
      });
    }

    let bestLocal = null;
    localOpps.forEach(o => {
      if (!bestLocal || o.score > bestLocal.score || (o.score === bestLocal.score && o.offset < bestLocal.offset)) {
        bestLocal = o;
      }
    });

    return {
      source: 'local',
      actualizado: null,
      mejorDia: bestLocal,
      oportunidades: localOpps
    };
  }, [isOpen, activeProfile, activeBeach, cloudOportunidades5d, beachData, selectedBeach]);

  if (!isOpen) return null;

  const isSurf = activeProfile === 'surfero';
  const { source, actualizado, mejorDia, oportunidades } = resolvedData;

  const formatShortDate = (iso) => {
    if (!iso || iso.length < 10) return '';
    const [y, m, d] = iso.substring(0, 10).split('-');
    return `${d}/${m}`;
  };

  // Hito 52.4b: Calcula «Hoy / Mañana / día» en vivo contra la fecha actual (evita mostrar «Mañana» en fotos de ayer noche)
  const getDynamicDayHeading = (opp) => {
    const iso = String(opp?.dateStr || '').substring(0, 10);
    if (iso.length === 10) {
      const nowD = new Date();
      const todayIso = getIsoDateString(nowD);
      const tomD = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate() + 1);
      const tomorrowIso = getIsoDateString(tomD);
      if (iso === todayIso) return 'Hoy';
      if (iso === tomorrowIso) return 'Mañana';
    }
    return opp?.diaNombre || 'Próximo día';
  };

  const getRatingBadgeCls = (rating) => {
    if (rating === 'Excelente' || rating === 'Potente') return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    if (rating === 'Muy buena' || rating === 'Buena') return 'bg-sky-100 text-sky-800 border-sky-200';
    return 'bg-amber-100 text-amber-800 border-amber-200';
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div className={`p-5 text-white bg-gradient-to-r ${isSurf ? 'from-indigo-600 via-violet-600 to-cyan-600' : 'from-sky-600 via-blue-600 to-indigo-600'}`}>
          <button
            type="button"
            onClick={onClose}
            className="absolute top-4 right-4 p-2 text-white/80 hover:text-white rounded-full hover:bg-white/10 transition-colors"
            aria-label="Cerrar resumen"
          >
            <X size={20} />
          </button>
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-white/20 rounded-2xl backdrop-blur-md text-xl">
              {isSurf ? '🏄‍♂️' : '🔭'}
            </div>
            <div>
              <h2 className="text-lg font-black tracking-tight">Radar de Oportunidades · 5 Días</h2>
              <p className="text-[11px] text-blue-100 font-medium">
                {source === 'cloud'
                  ? `Foto oficial de las 7 playas · Actualizado ${actualizado ? actualizado.substring(0, 16) : 'hoy'}`
                  : `Vista previa en vivo (${BEACHES[selectedBeach]?.name || selectedBeach}) · Radar completo a las 20:00h`}
              </p>
            </div>
          </div>
        </div>

        {/* Filtros Perfil + Playa */}
        <div className="px-5 pt-4 pb-3 bg-slate-50 border-b border-slate-200/80 space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setActiveProfile('nadador')}
              className={`py-2 px-3 rounded-xl text-xs font-black border transition-all flex items-center justify-center gap-1.5 ${
                !isSurf
                  ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
              }`}
            >
              <span>🏊‍♂️</span>
              <span>Nadador</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveProfile('surfero')}
              className={`py-2 px-3 rounded-xl text-xs font-black border transition-all flex items-center justify-center gap-1.5 ${
                isSurf
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
              }`}
            >
              <span>🏄‍♂️</span>
              <span>Surf (Levante + Poniente)</span>
            </button>
          </div>
          <select
            value={activeBeach}
            onChange={(e) => setActiveBeach(e.target.value)}
            className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            {PLAYA_OPTIONS.map(opt => (
              <option key={opt.key} value={opt.key}>{opt.label}</option>
            ))}
          </select>
        </div>

        {/* Cuerpo scrollable */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {source === 'local' && activeBeach !== selectedBeach && (
            <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200/80 text-[11px] text-amber-900 flex items-start gap-2">
              <Info size={15} className="shrink-0 mt-0.5 text-amber-600" />
              <span>
                Mostrando vista previa local de <strong>{BEACHES[selectedBeach]?.name || selectedBeach}</strong> (sin foto nocturna aún para <strong>{activeBeach === 'todas' ? 'toda la bahía' : (BEACHES[activeBeach]?.name || activeBeach)}</strong>). El ranking automático de las <strong>7 playas</strong> aparecerá tras la próxima sincronización.
              </span>
            </div>
          )}

          {/* Tarjeta destacada: Mejor Día */}
          {mejorDia ? (
            <div className={`p-4 rounded-2xl border-2 shadow-sm ${isSurf ? 'bg-indigo-50/70 border-indigo-200' : 'bg-emerald-50/70 border-emerald-200'}`}>
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full ${isSurf ? 'bg-indigo-600 text-white' : 'bg-emerald-600 text-white'}`}>
                  ⭐ Mejor día en 5 días
                </span>
                <span className={`text-[11px] font-black px-2 py-0.5 rounded-full border ${getRatingBadgeCls(mejorDia.rating)}`}>
                  {mejorDia.rating} · {mejorDia.score}/100
                </span>
              </div>

              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2.5">
                <h3 className="text-base font-black text-slate-900 capitalize">
                  {getDynamicDayHeading(mejorDia)} {formatShortDate(mejorDia.dateStr)} · {mejorDia.playaName}
                </h3>
                <span className="text-xs font-extrabold text-slate-700 bg-white px-2.5 py-1 rounded-lg border border-slate-200">
                  🕒 {mejorDia.franja}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center mb-3">
                <div className="bg-white/90 p-2 rounded-xl border border-slate-200/70">
                  <span className="text-[9.5px] font-bold text-slate-400 uppercase block">Ola orilla</span>
                  <strong className="text-xs font-black text-slate-800">
                    {Number.isFinite(Number(mejorDia.maxWave ?? mejorDia.wave)) ? `${Number(mejorDia.maxWave ?? mejorDia.wave).toFixed(2)} m` : '—'}
                  </strong>
                </div>
                <div className="bg-white/90 p-2 rounded-xl border border-slate-200/70">
                  <span className="text-[9.5px] font-bold text-slate-400 uppercase block">{isSurf ? 'Periodo / Swell' : 'Viento medio'}</span>
                  <strong className="text-xs font-black text-slate-800">
                    {isSurf ? `${mejorDia.maxTp ?? '—'}s · ${mejorDia.swellTipo || 'Swell'}` : `${mejorDia.avgWind ?? '—'} kt`}
                  </strong>
                </div>
                <div className="bg-white/90 p-2 rounded-xl border border-slate-200/70">
                  <span className="text-[9.5px] font-bold text-slate-400 uppercase block">Agua aprox.</span>
                  <strong className="text-xs font-black text-slate-800">{mejorDia.waterTemp ?? '—'}°C</strong>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onJumpToBeachDay && onJumpToBeachDay(mejorDia.playa, mejorDia.dateStr, mejorDia.offset)}
                className={`w-full py-2.5 px-4 rounded-xl text-xs font-black text-white shadow-sm flex items-center justify-center gap-1.5 transition-all ${
                  isSurf ? 'bg-indigo-600 hover:bg-indigo-700' : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                <span>Ir a {mejorDia.playaName} ({getDynamicDayHeading(mejorDia)})</span>
                <ArrowUpRight size={15} />
              </button>
            </div>
          ) : (
            <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 text-center space-y-2">
              <div className="text-3xl">{isSurf ? '🌊' : '🌬️'}</div>
              <h3 className="text-sm font-black text-slate-800">Sin ventanas óptimas en los próximos 5 días</h3>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                {isSurf
                  ? 'No se detecta entrada limpia de Levante ni Poniente/SO (≥ 0.45m y Tp ≥ 4.8s). Te avisaremos en cuanto aparezca una marejada.'
                  : 'Se espera algo de oleaje o viento en los próximos 5 días. Con las alertas activadas te avisaremos al instante en cuanto entre calma.'}
              </p>
            </div>
          )}

          {/* Lista completa de oportunidades 5D */}
          {oportunidades.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                  Días favorables detectados ({oportunidades.length})
                </h4>
                <span className="text-[10px] text-slate-400 font-medium">Orden cronológico (+1 a +5 días)</span>
              </div>

              {oportunidades.map((opp, idx) => (
                <div
                  key={`${opp.dateStr}-${opp.playa}-${idx}`}
                  className="p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-blue-300 transition-colors flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-black text-slate-900 capitalize">
                          {getDynamicDayHeading(opp)} {formatShortDate(opp.dateStr)}
                        </span>
                        <span className="text-[10px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-100">
                          {opp.playaName}
                        </span>
                        {opp.offset === 5 && (
                          <span className="text-[9.5px] font-bold text-violet-700 bg-violet-50 px-1.5 py-0.5 rounded border border-violet-200">
                            +5d radar
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        🕒 <strong>{opp.franja}</strong> · 🌊 {Number(opp.maxWave || opp.wave).toFixed(2)}m · {isSurf ? `⏱️ ${opp.maxTp}s (${opp.swellTipo})` : `💨 ${opp.avgWind} kt`}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${getRatingBadgeCls(opp.rating)}`}>
                        {opp.score}
                      </span>
                      <button
                        type="button"
                        onClick={() => onJumpToBeachDay && onJumpToBeachDay(opp.playa, opp.dateStr, opp.offset)}
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-blue-100 text-slate-700 hover:text-blue-700 transition-colors"
                        title="Abrir esta playa y día en la previsión"
                      >
                        <ArrowUpRight size={15} />
                      </button>
                    </div>
                  </div>

                  {Array.isArray(opp.alternativas) && opp.alternativas.length > 0 && (
                    <div className="text-[10px] text-slate-500 pt-1.5 border-t border-slate-100 flex flex-wrap gap-1.5 items-center">
                      <span className="font-bold text-slate-400">Otras buenas playas:</span>
                      {opp.alternativas.map((alt, aIdx) => (
                        <button
                          key={`${alt.playa}-${aIdx}`}
                          type="button"
                          onClick={() => onJumpToBeachDay && onJumpToBeachDay(alt.playa, opp.dateStr, opp.offset)}
                          className="px-2 py-0.5 rounded-md bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-200 text-slate-700 font-semibold transition-colors"
                        >
                          {alt.playaName} ({Number(alt.wave).toFixed(2)}m)
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Pie del modal */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => { onClose(); onOpenPushConfig && onOpenPushConfig(); }}
            className="text-xs font-bold text-blue-700 hover:text-blue-800 flex items-center gap-1.5"
          >
            <BellRing size={14} />
            <span>Configurar Alertas 5d</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold transition-colors"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [selectedBeach, setSelectedBeach] = useState(() => {
    try {
      const saved = localStorage.getItem('openwater_active_beach');
      if (saved && BEACHES[saved]) return saved;
    } catch(e) {}
    return 'misericordia';
  });
  // Por defecto seleccionamos "Hoy" (Índice 1, ya que Ayer es 0)
  const [selectedDay, setSelectedDay] = useState(1); 
  const pendingJumpDayRef = useRef(null);
  const prevBeachRef = useRef(selectedBeach);
  const [beachData, setBeachData] = useState(null); 
  const [rawMarineData, setRawMarineData] = useState(null);
  const [rawWeatherData, setRawWeatherData] = useState(null);
  const [currentNowData, setCurrentNowData] = useState(null); // Datos del momento exacto actual
  const [isLoading, setIsLoading] = useState(true);
  const [selectedSpotHourIdx, setSelectedSpotHourIdx] = useState(null);

  const handleSelectBeach = (beachKey) => {
    setSelectedBeach(beachKey);
    setVisibleReportsCount(3);
    setSelectedSpotHourIdx(null);
    setExpandedHourIdx(null);
    setActiveInfoTip(null);
    try {
      localStorage.setItem('openwater_active_beach', beachKey);
    } catch(e) {}
  };
  
  // Estados de calibración y administración (Fase 2)
  const [activeTab, setActiveTab] = useState('forecast'); // 'forecast' | 'comparison'
  const [expandedHourIdx, setExpandedHourIdx] = useState(null);
  const [activeInfoTip, setActiveInfoTip] = useState(null); // Hito 53.1: 'orientacion' | 'energia' | 'deriva' | null
  const [viewMode, setViewMode] = useState('table'); // 'table' | 'chart'
  const [bayBatchData, setBayBatchData] = useState(null); // Hito 53.12: Batch Open-Meteo real de las 7 playas en segundo plano
  const [isBayBatchLoading, setIsBayBatchLoading] = useState(false);

  // HITO 53.1: Helpers de Traducción Simultánea (mantienen 100% de los datos técnicos + etiqueta humana clara)
  const getWaveHumanLabel = (swellH) => {
    const h = Number(swellH);
    if (!Number.isFinite(h)) return '';
    if (h <= 0.18) return 'Mar plato';
    if (h <= 0.28) return 'Olas pequeñas';
    if (h <= 0.40) return 'Olas suaves';
    if (h <= 0.55) return 'Rompiente molesta';
    return 'Mar duro';
  };

  const getScoreHumanLabel = (score, localRule) => {
    if (localRule === 'Tormenta ⚡') return 'Tormenta';
    if (localRule === 'Niebla 🌫️') return 'Niebla';
    const s = Number(score);
    if (!Number.isFinite(s)) return '';
    if (s >= 90) return 'Excelente';
    if (s >= 75) return 'Muy bueno';
    if (s > 70) return 'Bueno';
    if (s >= 55) return 'Algo movido';
    if (s > 40) return 'Agitado';
    return 'No recomendado';
  };

  const getFacingCardinal = (deg) => {
    const d = ((Number(deg || 0) % 360) + 360) % 360;
    const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
    return dirs[Math.round(d / 22.5) % 16];
  };

  // HITO 53.6: Traductores humanos de Índice UV y Periodo de ola para neófitos
  const getUvHumanLabel = (uvVal) => {
    const u = Number(uvVal);
    if (!Number.isFinite(u)) return '';
    if (u < 3) return 'Bajo';
    if (u < 6) return 'Moderado';
    if (u < 8) return 'Alto';
    if (u < 11) return 'Muy alto';
    return 'Extremo';
  };

  const getPeriodHumanLabel = (tpVal) => {
    const p = parseFloat(String(tpVal || '').replace(',', '.'));
    if (!Number.isFinite(p) || p <= 0) return '';
    if (p < 4.0) return 'Mar corto';
    if (p < 6.5) return 'Ola media';
    return 'Mar de fondo';
  };

  const getHourlyTacticSummary = (hour) => {
    if (!hour) return '';
    if (hour.localRule === 'Tormenta ⚡') {
      return 'Riesgo de tormenta eléctrica: no entres al agua bajo ningún concepto.';
    }
    const hVal = Number(hour.swellH || 0);
    const waveLabel = getWaveHumanLabel(hVal).toLowerCase();
    const parts = [];
    if (hour.hourScore >= 85) {
      parts.push(`Condiciones muy cómodas (${hour.swellH}m, ${waveLabel})`);
    } else if (hour.hourScore > 70) {
      parts.push(`Nado agradable (${hour.swellH}m, ${waveLabel})`);
    } else if (hour.hourScore > 40) {
      parts.push(`Precaución en la entrada (${hour.swellH}m, ${waveLabel})`);
    } else {
      parts.push(`Mar exigente (${hour.swellH}m, ${waveLabel}): solo nadadores muy experimentados o evitar el baño`);
    }
    if (hour.ripRisk === 'Alta') {
      parts.push('resaca fuerte en orilla');
    } else if (hour.ripRisk === 'Media' || hour.ripRisk === 'Moderada') {
      parts.push('resaca moderada');
    } else if (hour.hourScore >= 75) {
      parts.push('sin resaca');
    }
    const baseText = `${parts.join(' · ')}.`;
    if (hour.drift?.tactica) {
      return `${baseText} ${hour.drift.tactica}`;
    }
    return baseText;
  };
  const [totalVisits, setTotalVisits] = useState(0);
  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [adminPin, setAdminPin] = useState('');
  const [isAdminAuthorized, setIsAdminAuthorized] = useState(false);
  const [calibrationHistory, setCalibrationHistory] = useState([]);
  const [boyaRealHourlyHistory, setBoyaRealHourlyHistory] = useState([]);
  const [isCalHistoryLoading, setIsCalHistoryLoading] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);

  const [latestBuoyHeight, setLatestBuoyHeight] = useState(null);
  const [latestBuoyPeriod, setLatestBuoyPeriod] = useState(null);
  const [latestBuoyDir, setLatestBuoyDir] = useState(null);
  const [latestBuoyTemp, setLatestBuoyTemp] = useState(null);
  const [latestBuoyWindSpeed, setLatestBuoyWindSpeed] = useState(null);
  const [latestBuoyWindDir, setLatestBuoyWindDir] = useState(null);
  const [latestBuoyDate, setLatestBuoyDate] = useState(null);
  const [latestBuoySource, setLatestBuoySource] = useState(null);
  const [showPuertosIframe, setShowPuertosIframe] = useState(false);
  const [isPushModalOpen, setIsPushModalOpen] = useState(false);
  // Hito 52.4: Modal de Resumen de Oportunidades 5 Días (Opción C Inteligente) + deep-link desde Push
  const [isOpportunitiesModalOpen, setIsOpportunitiesModalOpen] = useState(false);
  const [oppModalProfile, setOppModalProfile] = useState(() => {
    try { return localStorage.getItem('openwater_push_profile') || 'nadador'; } catch (e) { return 'nadador'; }
  });
  const [oppModalBeach, setOppModalBeach] = useState(() => {
    try { return localStorage.getItem('openwater_push_beach') || 'todas'; } catch (e) { return 'todas'; }
  });
  const [cloudOportunidades5d, setCloudOportunidades5d] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('openwater_oportunidades_5d') || 'null');
    } catch (e) { return null; }
  });
  const [portusRealData, setPortusRealData] = useState(null);
  // Hito 52.1: Telemetría directa en vivo desde Vercel Edge Proxy (/api/puertos-proxy?mode=latest) con AirTemp 4505
  const [livePuertosData, setLivePuertosData] = useState(null);

  // DEEP-LINK DESDE NOTIFICACIÓN PUSH (?alerta=5d&perfil=nadador&playa=todas) (Hito 52.4)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search || '');
      const alertaParam = params.get('alerta');
      if (alertaParam === '5d' || alertaParam === '72h') {
        const pParam = (params.get('perfil') || '').toLowerCase();
        const bParam = (params.get('playa') || '').toLowerCase();
        if (pParam === 'surfero' || pParam === 'nadador') setOppModalProfile(pParam);
        if (bParam === 'todas' || BEACHES[bParam]) setOppModalBeach(bParam);
        setIsOpportunitiesModalOpen(true);
        if (window.history && typeof window.history.replaceState === 'function') {
          window.history.replaceState({}, document.title, window.location.pathname);
        }
      }
    } catch (e) {}
  }, []);

  // REGISTRO DE SERVICE WORKER PARA NOTIFICACIONES WEB PUSH (Hito 44)
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js')
        .then((reg) => {
          console.log('[OpenWater Push] Service Worker activo en alcance:', reg.scope);
        })
        .catch((err) => {
          console.warn('[OpenWater Push] Fallo registrando Service Worker:', err);
        });
    }
  }, []);

  useEffect(() => {
    const sortedNewestFirst = [...calibrationHistory].sort((a, b) => {
      const tsA = parseLogTimestamp(a);
      const tsB = parseLogTimestamp(b);
      return tsB - tsA;
    });

    // 1. Filtrar reportes de calibración física y telemetría del Admin (descartar sincronizaciones y alertas de texto)
    const adminLog = sortedNewestFirst.find(item => {
      const orig = String(item.origenDato || '').trim();
      const notas = String(item.notas || item.notasCalibracion || '');
      const sens = String(item.sensaciones || '');

      // Excluir sincronizaciones automáticas
      if (orig.indexOf('Sincronizaci') !== -1 || notas.indexOf('Sincronizaci') !== -1 || sens.indexOf('Sincronizaci') !== -1) {
        return false;
      }

      // Excluir estrictamente Alertas informativas de texto, Copérnico residual y avisos oficiales
      if (orig.indexOf('Alerta') !== -1 || orig.indexOf('Copernicus') !== -1 || notas.indexOf('[ALERTA_OFICIAL]') !== -1) {
        return false;
      }

      return (
        orig.indexOf('Admin: Telemetría Boya') !== -1 ||
        orig.indexOf('Telemetría') !== -1 ||
        orig.indexOf('Admin: Calibración') !== -1 ||
        orig.indexOf('Web Admin') !== -1 ||
        orig === 'Admin' ||
        (orig.indexOf('Calibración') !== -1 && (item.boyaAltura || item.boyaTemp))
      );
    });

    if (adminLog) {
      const parsedBoyaH = parseBoyaNum(adminLog.boyaAltura, 0.01, 15);
      const h = parsedBoyaH !== null ? parsedBoyaH.toFixed(2) : null;
      const t = parseBoyaNum(adminLog.boyaPeriodo, 1, 30) !== null ? parseBoyaNum(adminLog.boyaPeriodo, 1, 30).toFixed(1) : null;
      const d = parseBoyaDir(adminLog.boyaDireccion);
      const temp = parseBoyaNum(adminLog.boyaTemp, 5, 35) !== null ? parseBoyaNum(adminLog.boyaTemp, 5, 35).toFixed(1) : null;
      const windSpd = adminLog.realVientoFza || (adminLog.boyaVientoKnots ? `${adminLog.boyaVientoKnots} kt` : (adminLog.appVientoNudos ? `${adminLog.appVientoNudos} kt` : null));
      const windDirection = adminLog.realVientoDir || (adminLog.boyaVientoDir ? `${adminLog.boyaVientoDir}º` : (adminLog.appVientoDir ? `${adminLog.appVientoDir}º` : null));

      if (h) setLatestBuoyHeight(h);
      if (t) setLatestBuoyPeriod(t);
      if (d !== null) setLatestBuoyDir(d);
      if (temp) setLatestBuoyTemp(temp);
      if (windSpd) setLatestBuoyWindSpeed(windSpd);
      if (windDirection) setLatestBuoyWindDir(windDirection);

      const logTs = parseLogTimestamp(adminLog);
      const dObj = logTs > 0 ? new Date(logTs) : new Date();
      setLatestBuoyDate(dObj);
      const isTelemetry = (adminLog.origenDato || '').indexOf('Telemetría') !== -1;
      setLatestBuoySource(isTelemetry ? '⚓ Telemetría Boya (Admin)' : '✏️ Calibración Manual Admin');
    }
  }, [calibrationHistory]);

  // Sincronización Inteligente de Boya Real al abrir la App (Smart Throttle 15 min)
  useEffect(() => {
    const THROTTLE_MS = 15 * 60 * 1000; // 15 Minutos
    const LAST_SYNC_KEY = 'openwater_buoy_smart_sync_ts';
    const lastSync = localStorage.getItem(LAST_SYNC_KEY);
    const now = Date.now();

    if (!lastSync || (now - parseInt(lastSync, 10) > THROTTLE_MS)) {
      fetch('https://portus.puertos.es/portussvr/api/lastData/station/1070084?locale=es', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(["O","M"])
      })
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (data && data.datos && data.datos.length > 0) {
            localStorage.setItem(LAST_SYNC_KEY, now.toString());
            const hsItem = data.datos.find(d => d.nombreParametro && d.nombreParametro.includes('Altura'));
            const tpItem = data.datos.find(d => d.nombreParametro && d.nombreParametro.includes('Periodo'));
            const dirItem = data.datos.find(d => d.nombreParametro && d.nombreParametro.includes('Direccion'));
            const tempItem = data.datos.find(d => d.nombreParametro && d.nombreParametro.includes('Temperatura'));

            const hVal = hsItem && hsItem.valor ? parseFloat(hsItem.valor).toFixed(2) : null;
            const tVal = tpItem && tpItem.valor ? parseFloat(tpItem.valor).toFixed(1) : null;
            const dVal = dirItem && dirItem.valor ? parseFloat(dirItem.valor) : null;
            const tempVal = tempItem && tempItem.valor ? parseFloat(tempItem.valor).toFixed(1) : null;

            if (hVal) setLatestBuoyHeight(hVal);
            if (tVal) setLatestBuoyPeriod(tVal);
            if (dVal) setLatestBuoyDir(dVal);
            if (tempVal) setLatestBuoyTemp(tempVal);

            setLatestBuoyDate(new Date());
            setLatestBuoySource('Puertos del Estado (Estación 2056 - Málaga)');
          }
        })
        .catch(() => {});
    }
  }, []);
  
  // Formulario del Administrador
  const [adminPlaya, setAdminPlaya] = useState('misericordia');
  const [adminFechaNado, setAdminFechaNado] = useState(() => getIsoDateString());
  const [adminHoraNado, setAdminHoraNado] = useState('11:00');
  const [adminRealOlas, setAdminRealOlas] = useState(3);
  const [adminRealResaca, setAdminRealResaca] = useState(1);
  const [adminRealCorriente, setAdminRealCorriente] = useState(1);
  const [adminRealVientoFza, setAdminRealVientoFza] = useState('Suave');
  const [adminRealVientoDir, setAdminRealVientoDir] = useState('S/SO');
  const [adminSensaciones, setAdminSensaciones] = useState('');
  const [adminNotas, setAdminNotas] = useState('');
  const [isSendingReport, setIsSendingReport] = useState(false);
  const [reportStatus, setReportStatus] = useState(null);

  // Estados del selector histórico y diagnóstico (Fase 4)
  const [selectedHistoryLog, setSelectedHistoryLog] = useState(null);
  const [adminBoyaAltura, setAdminBoyaAltura] = useState('');
  const [adminBoyaPeriodo, setAdminBoyaPeriodo] = useState('');
  const [adminBoyaDireccion, setAdminBoyaDireccion] = useState('');
  const [adminBoyaTemp, setAdminBoyaTemp] = useState('');
  const [showAdminPortusWidget, setShowAdminPortusWidget] = useState(false);
  const [adminVientoMs, setAdminVientoMs] = useState('');
  const [adminSentidoDeriva, setAdminSentidoDeriva] = useState('none'); // 'poniente' | 'none' | 'levante' (Hito 47)
  const [adminAutoLoadStatus, setAdminAutoLoadStatus] = useState(null); // { type, text } (Hito 47)

  // Estados para el reporte público de nadadores (Comunidad)
  const [isSwimmerModalOpen, setIsSwimmerModalOpen] = useState(false);
  const [swimmerPlaya, setSwimmerPlaya] = useState('misericordia');
  const [swimmerFechaNado, setSwimmerFechaNado] = useState(() => getIsoDateString());
  const [swimmerHoraNado, setSwimmerHoraNado] = useState('11:00');
  const [swimmerRealOlas, setSwimmerRealOlas] = useState(null);
  const [swimmerRealResaca, setSwimmerRealResaca] = useState(1);
  const [swimmerRealCorriente, setSwimmerRealCorriente] = useState(1);
  const [swimmerSentidoDeriva, setSwimmerSentidoDeriva] = useState('none'); // 'poniente' | 'none' | 'levante' (Hito 47)
  const [swimmerBiasChip, setSwimmerBiasChip] = useState(null); // 'over' | 'accurate' | 'under' | null (Hito 47)
  const [swimmerSensaciones, setSwimmerSensaciones] = useState('');
  const [isSendingSwimmerReport, setIsSendingSwimmerReport] = useState(false);
  const [swimmerReportStatus, setSwimmerReportStatus] = useState(null);
  const [swimmerMedusas, setSwimmerMedusas] = useState('Ninguna');
  const [swimmerAgua, setSwimmerAgua] = useState('Limpia');
  const [swimmerName, setSwimmerName] = useState('');
  const [isSyncingBuoy, setIsSyncingBuoy] = useState(false);
  const [swimmerIsOnlyMessage, setSwimmerIsOnlyMessage] = useState(false);
  const [adminIsAlert, setAdminIsAlert] = useState(false);
  const [adminReportMode, setAdminReportMode] = useState('full'); // 'full' | 'buoy_only' | 'alert'
  const [adminWavePropDir, setAdminWavePropDir] = useState('');
  const [adminAlertSeverity, setAdminAlertSeverity] = useState('warning'); // 'warning' | 'danger' | 'info'
  const [visibleReportsCount, setVisibleReportsCount] = useState(3);

  // Previsiones detalladas (comparador)
  const [comparisonForecast, setComparisonForecast] = useState(null);
  const [isCompLoading, setIsCompLoading] = useState(false);
  
  const [errorDetails, setErrorDetails] = useState(null);
  const [isClimateDown, setIsClimateDown] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  // HITO 53.7: Secciones desplegables de la Guía Local (acordeón + índice rápido)
  const [guideOpenSections, setGuideOpenSections] = useState(['semaforo']);

  // Estados para el Socorrista IA
  const [expertAdvice, setExpertAdvice] = useState("");
  const [expertAdviceIsError, setExpertAdviceIsError] = useState(false);
  const [copiedAdvice, setCopiedAdvice] = useState(false);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [hasRequestedAi, setHasRequestedAi] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [dataRefreshKey, setDataRefreshKey] = useState(0);

  // Estado para las pestañas del Modal Admin ('factors', 'chart', 'compass', 'telemetry', 'reeval_lab' o 'report')
  const [adminTab, setAdminTab] = useState('factors');
  const [compassBeachKey, setCompassBeachKey] = useState('misericordia');
  const [compassCustomFacing, setCompassCustomFacing] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('openwater_compass_facing') || '{}');
    } catch(e) { return {}; }
  });
  const [compassCustomSectors, setCompassCustomSectors] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('openwater_compass_sectors') || '{}');
    } catch(e) { return {}; }
  });
  const [compassZoom, setCompassZoom] = useState(16);
  const [compassOffsets, setCompassOffsets] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('openwater_compass_offsets') || '{}');
    } catch(e) { return {}; }
  });
  const [compassCopiedToast, setCompassCopiedToast] = useState(false);
  const [compassSavedToast, setCompassSavedToast] = useState(false);
  const [isSavingToSheets, setIsSavingToSheets] = useState(false);
  const [cloudConfigPlayas, setCloudConfigPlayas] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('openwater_config_playas') || '{}');
    } catch(e) { return {}; }
  });
  const [cloudConfigSectores, setCloudConfigSectores] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('openwater_config_sectores') || '{}');
    } catch(e) { return {}; }
  });
  const [cloudCalibracionSectores, setCloudCalibracionSectores] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('openwater_calibracion_sectores') || 'null');
    } catch(e) { return null; }
  });
  const [cloudReportStats, setCloudReportStats] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('openwater_report_stats') || 'null');
    } catch(e) { return null; }
  });
  const [isBeachDropdownOpen, setIsBeachDropdownOpen] = useState(false);
  const [isAdminCalibMapExpanded, setIsAdminCalibMapExpanded] = useState(true);
  const [cloudConfigAlertas, setCloudConfigAlertas] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('openwater_config_alertas') || '[]');
    } catch(e) { return []; }
  });
  const [telemetryEngineMode, setTelemetryEngineMode] = useState('v2');
  const [telemetryBeachFilter, setTelemetryBeachFilter] = useState('misericordia');
  const [expandedSectorAudit, setExpandedSectorAudit] = useState({});
  const [discardedReportIds, setDiscardedReportIds] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('openwater_discarded_reports') || '[]');
    } catch(e) {
      return [];
    }
  });

  const toggleDiscardReport = (repId) => {
    setDiscardedReportIds(prev => {
      let updated;
      if (prev.includes(repId)) {
        updated = prev.filter(id => id !== repId);
      } else {
        updated = [...prev, repId];
      }
      localStorage.setItem('openwater_discarded_reports', JSON.stringify(updated));
      return updated;
    });
  };
  const [factorFeedbackMsg, setFactorFeedbackMsg] = useState(null);

  // Estado para los Factores de Escala Ajustados/Aprobados manualmente por el Administrador (PIN 6611)
  const [adminManualScaleFactors, setAdminManualScaleFactors] = useState(() => {
    try {
      const saved = localStorage.getItem('openwater_admin_scale_factors');
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      return {};
    }
  });

  // Estado para las marcas de tiempo de aprobación/ajuste de factores
  const [adminFactorApprovalTimes, setAdminFactorApprovalTimes] = useState(() => {
    try {
      const saved = localStorage.getItem('openwater_admin_approval_times');
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      return {};
    }
  });

  // Estado para los Factores de Sesgo del Satélite (F_sesgo) ajustados manualmente por el Administrador
  const [adminManualSesgoFactors, setAdminManualSesgoFactors] = useState(() => {
    try {
      const saved = localStorage.getItem('openwater_admin_sesgo_factors');
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      return {};
    }
  });

  // Estados para la pestaña de Análisis Cruzado Cuádruple por Hora y Playa (Hito 48)
  const [crossBeach, setCrossBeach] = useState('misericordia');
  const [crossDateFilter, setCrossDateFilter] = useState('last_3d'); // 'today' | 'yesterday' | 'last_3d' | 'last_7d' | 'all'
  const [crossOnlyWithReports, setCrossOnlyWithReports] = useState(false);
  const [crossOnlyAnomalies, setCrossOnlyAnomalies] = useState(false);
  const [crossMetric, setCrossMetric] = useState('waves'); // 'waves' | 'temp' | 'wind'

  // Estados para el Dashboard de Triangulación de 4 Curvas (Hito 47)
  const [chartBeach, setChartBeach] = useState('misericordia');
  const [chartMetric, setChartMetric] = useState('waves'); // 'waves' | 'temp' | 'wind'
  const [chartRange, setChartRange] = useState('3d'); // '24h' | '3d' | '7d' | 'all'
  const [hoveredChartIndex, setHoveredChartIndex] = useState(null);
  const [chartLayers, setChartLayers] = useState({
    satellite: true,
    app: true,
    buoy: true,
    swimmers: true
  });
  const toggleChartLayer = (layerKey) => {
    setChartLayers(prev => ({ ...prev, [layerKey]: !prev[layerKey] }));
  };
  const chartScrollRef = React.useRef(null);
  const [chartViewportWidth, setChartViewportWidth] = useState(560);
  const [chartSnapTick, setChartSnapTick] = useState(0);

  useEffect(() => {
    if (!isAdminModalOpen || !isAdminAuthorized || adminTab !== 'chart') return;
    const el = chartScrollRef.current;
    if (!el) return;

    const measureAndSnap = () => {
      if (!chartScrollRef.current) return;
      const w = chartScrollRef.current.clientWidth;
      if (w > 0) {
        setChartViewportWidth(prev => (Math.abs(w - prev) > 3 ? w : prev));
      }
      chartScrollRef.current.scrollLeft = Math.max(0, chartScrollRef.current.scrollWidth - chartScrollRef.current.clientWidth);
    };

    const raf = requestAnimationFrame(measureAndSnap);
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (!chartScrollRef.current) return;
        const w = chartScrollRef.current.clientWidth;
        if (w > 0) {
          setChartViewportWidth(prev => (Math.abs(w - prev) > 3 ? w : prev));
        }
      });
      ro.observe(el);
    }
    return () => {
      cancelAnimationFrame(raf);
      if (ro) ro.disconnect();
    };
  }, [isAdminModalOpen, isAdminAuthorized, adminTab, chartRange, chartBeach, chartSnapTick, beachData, rawMarineData]);

  // Pronóstico contextual reactivo para los formularios de reporte (Hito 47)
  const swimmerForecast = useMemo(() => getForecastForSlot(swimmerPlaya, swimmerFechaNado, swimmerHoraNado, beachData, comparisonForecast, selectedBeach, cloudConfigSectores), [swimmerPlaya, swimmerFechaNado, swimmerHoraNado, beachData, comparisonForecast, selectedBeach, cloudConfigSectores]);
  const adminForecast = useMemo(() => getForecastForSlot(adminPlaya, adminFechaNado, adminHoraNado, beachData, comparisonForecast, selectedBeach, cloudConfigSectores), [adminPlaya, adminFechaNado, adminHoraNado, beachData, comparisonForecast, selectedBeach, cloudConfigSectores]);

  // Telemetría activa resuelta de Boya y Estación Meteorológica (Fail-safe contra lecturas parciales / lags de publicación)
  // Hito 52.1 + 52.3b: Prioridad 1 = Proxy Edge en vivo (/api/puertos-proxy?mode=latest con AirTemp 4505);
  // Fallback = Sheets (portusRealData) -> recuperación independiente sensor a sensor en boyaRealHourlyHistory.
  // REGLA ESTRICTA DE FRESCURA: Máximo 2h + 15 min de margen (135 min). Si un sensor supera 135 min -> null (sin dato).
  const activeBuoyReading = useMemo(() => {
    const MAX_FRESHNESS_MS = 135 * 60 * 1000;
    const nowMs = Date.now();

    const parseNumSafe = (v) => {
      if (v === null || v === undefined || v === '' || String(v).toLowerCase().includes('parcial') || String(v).trim() === '-') return null;
      const n = Number(String(v).replace(',', '.'));
      return Number.isFinite(n) ? n : null;
    };

    const isEpochFresh = (epochSec) => {
      const n = Number(epochSec);
      if (!Number.isFinite(n) || n <= 0) return false;
      return (nowMs - n * 1000) <= MAX_FRESHNESS_MS;
    };

    const isRecordFresh = (rec) => {
      if (!rec) return false;
      if (rec.estado === 'SIN_DATOS_RECIENTES') return false;
      const rawIso = rec.iso || rec.fechaHora || '';
      if (rawIso) {
        const sIso = String(rawIso).trim();
        const euMatch = sIso.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T]+(\d{1,2}):(\d{2}))?/);
        if (euMatch) {
          const dtEu = new Date(
            parseInt(euMatch[3], 10),
            parseInt(euMatch[2], 10) - 1,
            parseInt(euMatch[1], 10),
            parseInt(euMatch[4] || '0', 10),
            parseInt(euMatch[5] || '0', 10),
            0
          );
          if (!isNaN(dtEu.getTime())) {
            return (nowMs - dtEu.getTime()) <= MAX_FRESHNESS_MS;
          }
        }
        const normalized = sIso.replace(' ', 'T');
        const dt = new Date(normalized);
        if (!isNaN(dt.getTime())) {
          return (nowMs - dt.getTime()) <= MAX_FRESHNESS_MS;
        }
      }
      if (rec.id && String(rec.id).length >= 13 && String(rec.id).includes('-')) {
        const s = String(rec.id);
        const dt = new Date(
          parseInt(s.substring(0, 4), 10),
          parseInt(s.substring(4, 6), 10) - 1,
          parseInt(s.substring(6, 8), 10),
          parseInt(s.substring(9, 11), 10),
          parseInt(s.substring(11, 13), 10),
          0
        );
        if (!isNaN(dt.getTime())) {
          return (nowMs - dt.getTime()) <= MAX_FRESHNESS_MS;
        }
      }
      return false;
    };

    const rawLiveBoya = livePuertosData?.boya || null;
    const rawLiveMeteo = livePuertosData?.meteo || null;
    const hasLiveBoyaVals = Boolean(rawLiveBoya && (parseNumSafe(rawLiveBoya.altura) !== null || parseNumSafe(rawLiveBoya.tempAgua) !== null || parseNumSafe(rawLiveBoya.periodoPico) !== null || parseNumSafe(rawLiveBoya.periodoMedio) !== null));
    const hasLiveMeteoVals = Boolean(rawLiveMeteo && (parseNumSafe(rawLiveMeteo.vientoNudos) !== null || parseNumSafe(rawLiveMeteo.vientoMs) !== null || parseNumSafe(rawLiveMeteo.tempAire) !== null));
    const liveBoya = (hasLiveBoyaVals && isEpochFresh(rawLiveBoya.timestampUtc)) ? rawLiveBoya : null;
    const liveMeteo = (hasLiveMeteoVals && isEpochFresh(rawLiveMeteo.timestampUtc)) ? rawLiveMeteo : null;
    const freshPortus = (portusRealData && isRecordFresh(portusRealData)) ? portusRealData : null;

    // Búsqueda inversa independiente sensor a sensor en historial horario (máximo últimas 3 filas y <= 135 min)
    const findLastValidInHistory = (getter) => {
      if (!Array.isArray(boyaRealHourlyHistory) || boyaRealHourlyHistory.length === 0) return null;
      const minIdx = Math.max(0, boyaRealHourlyHistory.length - 3);
      for (let i = boyaRealHourlyHistory.length - 1; i >= minIdx; i--) {
        const item = boyaRealHourlyHistory[i];
        if (!item || !isRecordFresh(item)) break;
        const val = parseNumSafe(getter(item));
        if (val !== null) return val;
      }
      return null;
    };

    let histMetaItem = null;
    if (Array.isArray(boyaRealHourlyHistory) && boyaRealHourlyHistory.length > 0) {
      const minIdx = Math.max(0, boyaRealHourlyHistory.length - 3);
      for (let i = boyaRealHourlyHistory.length - 1; i >= minIdx; i--) {
        const item = boyaRealHourlyHistory[i];
        if (item && isRecordFresh(item)) {
          histMetaItem = item;
          break;
        }
      }
    }

    const altura = parseNumSafe(liveBoya?.altura)
      ?? parseNumSafe(freshPortus?.altura)
      ?? findLastValidInHistory(item => item?.altura);

    const periodo = parseNumSafe(liveBoya?.periodoPico)
      ?? parseNumSafe(liveBoya?.periodoMedio)
      ?? parseNumSafe(freshPortus?.periodoPico)
      ?? parseNumSafe(freshPortus?.periodoMedio)
      ?? findLastValidInHistory(item => item?.periodo ?? item?.periodoPico ?? item?.periodoMedio);

    const dirOleaje = parseNumSafe(liveBoya?.dirOleaje)
      ?? parseNumSafe(freshPortus?.dirOleaje)
      ?? findLastValidInHistory(item => item?.dirOla ?? item?.dirOleaje);

    const tempAgua = parseNumSafe(liveBoya?.tempAgua)
      ?? parseNumSafe(freshPortus?.tempAgua)
      ?? findLastValidInHistory(item => item?.tempAgua);

    const vientoNudos = parseNumSafe(liveMeteo?.vientoNudos)
      ?? parseNumSafe(freshPortus?.vientoNudos)
      ?? findLastValidInHistory(item => item?.vientoKnots ?? item?.vientoNudos);

    const vientoMs = parseNumSafe(liveMeteo?.vientoMs)
      ?? parseNumSafe(freshPortus?.vientoMs)
      ?? findLastValidInHistory(item => item?.vientoMs)
      ?? (vientoNudos !== null ? Number((vientoNudos / 1.94384).toFixed(1)) : null);

    const dirViento = parseNumSafe(liveMeteo?.dirViento)
      ?? parseNumSafe(freshPortus?.dirViento)
      ?? findLastValidInHistory(item => item?.dirViento);

    const tempAire = parseNumSafe(liveMeteo?.tempAire)
      ?? parseNumSafe(freshPortus?.tempAire)
      ?? findLastValidInHistory(item => item?.tempAire);

    const horaMeteo = liveMeteo?.horaStr || '';
    const horaBoya = liveBoya?.horaStr || '';
    const horaStr = horaMeteo || horaBoya || freshPortus?.hora || freshPortus?.fechaHora || histMetaItem?.hora || histMetaItem?.fechaHora || '';

    const hasLiveProxy = Boolean(liveBoya || liveMeteo);
    const hasOfficial = hasLiveProxy || Boolean(altura !== null || vientoNudos !== null || tempAgua !== null || tempAire !== null);

    return {
      altura,
      periodo,
      dirOleaje,
      tempAgua,
      tempAire,
      vientoNudos,
      vientoMs,
      dirViento,
      horaStr,
      horaBoya,
      horaMeteo,
      isLiveProxy: hasLiveProxy,
      hasOfficial,
      fuente: hasLiveProxy
        ? '📡 Boya 1514 + Dique 4505 (En vivo)'
        : hasOfficial
          ? '📡 Boya 1514 + Dique 4505'
          : 'Sin lectura reciente (>2h)'
    };
  }, [livePuertosData, portusRealData, boyaRealHourlyHistory]);

  // Helper para interpretar marcas de tiempo de logs en diversos formatos, priorizando la fecha y hora REAL de la sesión
  function parseLogTimestamp(log) {
    if (!log) return 0;
    
    // 1. Prioridad: ¿Viene la fecha completa en horaNado o fechaHora? (Formato habitual en Google Sheets: "YYYY-MM-DD HH:mm")
    const rawHora = String(log.horaNado || log.hora || log.fechaHora || '').trim();
    if (rawHora.includes('GMT') || /^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(rawHora)) {
      const parsedIso = Date.parse(rawHora);
      if (!isNaN(parsedIso) && new Date(parsedIso).getFullYear() > 1970) return parsedIso;
    }
    if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(rawHora)) {
      const euM = rawHora.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T]+(\d{1,2}):(\d{2}))?/);
      if (euM) {
        return new Date(parseInt(euM[3], 10), parseInt(euM[2], 10) - 1, parseInt(euM[1], 10), parseInt(euM[4] || '12', 10), parseInt(euM[5] || '0', 10)).getTime();
      }
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(rawHora)) {
      const parts = rawHora.split(/[ T]/);
      const datePart = parts[0];
      const timePart = parts[1] || '12:00';
      const dp = datePart.split('-');
      const tp = timePart.split(':');
      const y = parseInt(dp[0], 10);
      const m = parseInt(dp[1], 10) - 1;
      const d = parseInt(dp[2], 10);
      const h = parseInt(tp[0] || '12', 10);
      const min = parseInt(tp[1] || '0', 10);
      if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
        return new Date(y, m, d, h, min).getTime();
      }
    }

    // 2. Prioridad: fechaNado o fecha explícita combinada con horaNado
    const sessionDate = log.fechaNado || log.fecha;
    const sessionHour = log.horaNado || log.hora;
    if (sessionDate) {
      const dateStr = String(sessionDate).trim();
      const timeStr = String(sessionHour || '12:00').trim();
      const p = dateStr.split(/[-/]/);
      if (p.length === 3) {
        let year, month, day;
        if (p[0].length === 4) { // YYYY-MM-DD
          year = parseInt(p[0], 10);
          month = parseInt(p[1], 10) - 1;
          day = parseInt(p[2], 10);
        } else { // DD/MM/YYYY
          day = parseInt(p[0], 10);
          month = parseInt(p[1], 10) - 1;
          year = parseInt(p[2], 10);
        }
        const timeParts = timeStr.replace(/.*[ T]/, '').split(':');
        const hour = timeParts[0] ? parseInt(timeParts[0], 10) : 12;
        const min = timeParts[1] ? parseInt(timeParts[1], 10) : 0;
        if (!isNaN(day) && !isNaN(month) && !isNaN(year)) {
          return new Date(year, month, day, hour, min).getTime();
        }
      }
    }

    // 3. Fallback a timestamp, fechaRegistro o fechaHora
    const raw = log.timestamp || log.fechaRegistro || log.fechaHora || "";
    if (!raw) return 0;
    if (!isNaN(Number(raw)) && Number(raw) > 1000000000) return Number(raw);

    if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(String(raw).trim())) {
      const euF = String(raw).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[, T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
      if (euF) {
        return new Date(parseInt(euF[3], 10), parseInt(euF[2], 10) - 1, parseInt(euF[1], 10), parseInt(euF[4] || '0', 10), parseInt(euF[5] || '0', 10), parseInt(euF[6] || '0', 10)).getTime();
      }
    }
    const direct = Date.parse(raw);
    if (!isNaN(direct)) return direct;

    const p = String(raw).split(/[/, :\-T]+/);
    if (p.length >= 3) {
      let year, month, day;
      if (p[0].length === 4) { // YYYY-MM-DD
        year = parseInt(p[0], 10);
        month = parseInt(p[1], 10) - 1;
        day = parseInt(p[2], 10);
      } else {
        day = parseInt(p[0], 10);
        month = parseInt(p[1], 10) - 1;
        year = parseInt(p[2], 10);
      }
      const hour = p[3] ? parseInt(p[3], 10) : 0;
      const min = p[4] ? parseInt(p[4], 10) : 0;
      const sec = p[5] ? parseInt(p[5], 10) : 0;
      if (!isNaN(day) && !isNaN(month) && !isNaN(year)) {
        return new Date(year, month, day, hour, min, sec).getTime();
      }
    }
    return 0;
  }

  // Helper para rescatar la lectura física real de la boya en la fecha y HORA EXACTA DEL NADO
  function getBuoyReadingForLog(log) {
    if (!log) return { height: null, period: null, dir: null };

    // 1. Resolver dirección de oleaje histórica por la fecha y hora exacta del nado (Idea 3)
    let historicalSwellDir = null;

    // 1. PASO 1 (Prioridad Máxima): Buscar en el mapa satelital marino histórico (rawMarineData) por la fecha y hora exacta del nado
    if (rawMarineData && rawMarineData.hourly && rawMarineData.hourly.time) {
      const logTs = parseLogTimestamp(log);
      if (logTs > 0) {
        const dObj = new Date(logTs);
        const yyyy = dObj.getFullYear();
        const mm = String(dObj.getMonth() + 1).padStart(2, '0');
        const dd = String(dObj.getDate()).padStart(2, '0');
        const hh = (log.horaNado || "12").split(":")[0].padStart(2, '0');
        const targetIsoTime = `${yyyy}-${mm}-${dd}T${hh}:00`;
        const matchedIdx = rawMarineData.hourly.time.findIndex(t => t.startsWith(targetIsoTime));
        if (matchedIdx !== -1 && rawMarineData.hourly.wave_direction?.[matchedIdx] != null) {
          historicalSwellDir = rawMarineData.hourly.wave_direction[matchedIdx];
        }
      }
    }

    // 2. PASO 2: Si el satélite marino no tuviera dato para esa fecha, consultar la dirección de viento del formulario (realVientoDir)
    if (!historicalSwellDir && log.realVientoDir && log.realVientoDir !== "") {
      const vUpper = String(log.realVientoDir).toUpperCase().trim();
      if (vUpper === "E" || vUpper === "LEVANTE") historicalSwellDir = 90;
      else if (vUpper === "SE" || vUpper === "SUDESTE") historicalSwellDir = 135;
      else if (vUpper === "ENE") historicalSwellDir = 67.5;
      else if (vUpper === "ESE") historicalSwellDir = 112.5;
      else if (vUpper === "S" || vUpper === "SUR") historicalSwellDir = 180;
      else if (vUpper === "SO" || vUpper === "SW" || vUpper === "SUDOESTE" || vUpper === "PONIENTE") historicalSwellDir = 225;
      else if (vUpper === "O" || vUpper === "W" || vUpper === "OESTE") historicalSwellDir = 270;
      else if (vUpper === "NO" || vUpper === "NW" || vUpper === "NOROESTE") historicalSwellDir = 315;
      else if (vUpper === "N" || vUpper === "NORTE") historicalSwellDir = 0;
    }

    // 3. PASO 3: Fallback de seguridad para nados anteriores a agosto sin boya ni satélite ni viento: 110º (Levante)
    if (!historicalSwellDir) {
      const logTs = parseLogTimestamp(log);
      const isBeforeAug3 = logTs > 0 && logTs < new Date("2026-08-03T00:00:00").getTime();
      historicalSwellDir = isBeforeAug3 ? 110 : ((currentDayData && currentDayData.hourly && currentDayData.hourly[0]) ? currentDayData.hourly[0].swellDir : 110);
    }

    function cleanDir(raw) {
      if (raw === undefined || raw === null || raw === "") return historicalSwellDir;
      const num = Number(raw);
      if (isNaN(num) || num === 110) return historicalSwellDir;
      return num;
    }

    // 1. Buscar en calibrationHistory un registro de 'Admin: Calibración' o 'Web Admin' del MISMO DÍA y a la HORA MÁS CERCANA del nado
    const logDateTs = parseLogTimestamp(log);

    let closestBuoyLog = null;
    let minDiffMs = Infinity;

    calibrationHistory.forEach(item => {
      const orig = String(item.origenDato || "").trim();
      const notas = String(item.notas || item.notasCalibracion || "");
      
      // Excluir alertas y sincronizaciones satelitales
      if (orig.includes('Alerta') || notas.includes('[ALERTA_OFICIAL]') || orig.includes('Open-Meteo')) {
        return;
      }

      // Priorizar calibraciones del Admin con datos físicos de boya verificados
      const hParsed = parseBoyaNum(item.boyaAltura, 0.01, 15);
      const isAdminCal = (orig.includes('Admin') || orig.includes('Calibración')) && hParsed !== null;
      if (isAdminCal) {
        const buoyTs = parseLogTimestamp(item);
        if (logDateTs > 0 && buoyTs > 0) {
          const d1 = new Date(logDateTs).toDateString();
          const d2 = new Date(buoyTs).toDateString();
          if (d1 === d2) {
            const diff = Math.abs(buoyTs - logDateTs);
            if (diff < minDiffMs) {
              minDiffMs = diff;
              closestBuoyLog = item;
            }
          }
        }
      }
    });

    if (closestBuoyLog) {
      const hVal = parseBoyaNum(closestBuoyLog.boyaAltura, 0.01, 15);
      return {
        height: hVal !== null ? hVal.toFixed(2) : null,
        period: formatBoyaPeriod(closestBuoyLog.boyaPeriodo),
        dir: cleanDir(closestBuoyLog.boyaDireccion)
      };
    }

    // 2. Si el propio registro ya tiene guardada una altura de boya física válida (> 0) distinta de appOlas
    const rawHNum = parseBoyaNum(log.boyaAltura, 0.01, 15);
    const appHNum = parseBoyaNum(log.appOlas, 0.01, 15);
    if (rawHNum !== null && rawHNum !== appHNum && rawHNum > 0) {
      return {
        height: rawHNum.toFixed(2),
        period: formatBoyaPeriod(log.boyaPeriodo),
        dir: cleanDir(log.boyaDireccion)
      };
    }

    // 3. Si no hay boya física calibrada ese día, no inventar satélite en esta tarjeta
    return {
      height: null,
      period: null,
      dir: cleanDir(log.boyaDireccion)
    };
  }

  // Helper para filtrar lecturas anómalas (outliers) utilizando filtro de banda ±1.5σ
  function filterOutliers(ratios) {
    if (!ratios || ratios.length === 0) return [];
    const valid = ratios.filter(r => typeof r === "number" && !isNaN(r) && isFinite(r) && r > 0);
    if (valid.length < 3) return valid;
    const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
    const variance = valid.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / valid.length;
    const stdDev = Math.sqrt(variance);
    if (stdDev === 0) return valid;
    const filtered = valid.filter(r => Math.abs(r - mean) <= 1.5 * stdDev);
    return filtered.length > 0 ? filtered : valid;
  }

  // Calculador de Tendencia Panorámica del Día (Hito 29 - 3 Tramos: Mañana, Tarde, Noche)
  function getDayTrendSummary(hourlyData) {
    if (!hourlyData || hourlyData.length === 0) return null;

    const parseHourNum = (hStr) => parseInt(String(hStr || '00:00').split(':')[0], 10);

    const morningHours = hourlyData.filter(h => {
      const hNum = parseHourNum(h.time);
      return hNum >= 6 && hNum <= 11;
    });

    const afternoonHours = hourlyData.filter(h => {
      const hNum = parseHourNum(h.time);
      return hNum >= 12 && hNum <= 17;
    });

    const eveningHours = hourlyData.filter(h => {
      const hNum = parseHourNum(h.time);
      return hNum >= 18 && hNum <= 21;
    });

    function evaluateSegment(hours, defaultRangeName) {
      if (!hours || hours.length === 0) {
        return { label: 'Sin datos', score: 100, bg: 'bg-slate-800 border-slate-700 text-slate-300', icon: '⚪' };
      }

      const avgScore = Math.round(
        hours.reduce((acc, h) => acc + (h.hourScore !== undefined && h.hourScore !== null && !Number.isNaN(Number(h.hourScore)) ? Number(h.hourScore) : 100), 0) / hours.length
      );
      const avgWave = (hours.reduce((acc, h) => acc + (Number.isFinite(Number(h.swellH)) ? Number(h.swellH) : 0.1), 0) / hours.length).toFixed(2);
      const avgWind = Math.round(hours.reduce((acc, h) => acc + (Number.isFinite(Number(h.windS)) ? Number(h.windS) : 0), 0) / hours.length);

      const validWindDirs = hours.map(h => Number(h.windDir)).filter(d => Number.isFinite(d) && d >= 0);
      let windTag = '';
      if (validWindDirs.length > 0) {
        // Media circular (vectorial sin/cos) para evitar invertir Norte/Terral (350º+10º -> 0º, no 180º)
        const sumSin = validWindDirs.reduce((acc, deg) => acc + Math.sin((deg * Math.PI) / 180), 0);
        const sumCos = validWindDirs.reduce((acc, deg) => acc + Math.cos((deg * Math.PI) / 180), 0);
        const avgDir = (Math.round((Math.atan2(sumSin, sumCos) * 180) / Math.PI) + 360) % 360;
        let wCompIcon = '💨';
        let wCompName = 'Poniente';
        if (avgDir >= 45 && avgDir <= 155) {
          wCompIcon = '🌊';
          wCompName = 'Levante';
        } else if (avgDir >= 156 && avgDir <= 195) {
          wCompIcon = '⚓';
          wCompName = 'Sur';
        } else if (avgDir >= 196 && avgDir <= 284) {
          wCompIcon = '💨';
          wCompName = 'Poniente';
        } else {
          wCompIcon = '🏔️';
          wCompName = 'Terral';
        }
        const dirClean = getWindDirection(avgDir);
        const dirShort = dirClean ? dirClean.replace(/[^A-Z]/g, '') : '';
        windTag = ` · ${wCompIcon} ${wCompName} (${dirShort} ${avgWind}kt)`;
      }

      const activeRules = hours.map(h => h.localRule).filter(r => r && r !== 'Normal' && r !== 'Escudo Activo');
      const hasLavadora = activeRules.some(r => String(r).includes('Lavadora'));
      const hasMarPicado = activeRules.some(r => String(r).includes('Mar Picado') || String(r).includes('Incómodo'));
      const hasFalsaCalma = activeRules.some(r => String(r).includes('Falsa Calma'));
      const hasTaroReal = activeRules.some(r => String(r).includes('Taró'));
      const fogHoursCount = activeRules.filter(r => String(r).includes('Niebla') || String(r).includes('Bruma')).length;
      const hasTormenta = activeRules.some(r => String(r).includes('Tormenta'));

      let waterLabel = 'Mar Calmo';
      let icon = '☀️';
      let bg = 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300';

      if (hasTormenta) {
        waterLabel = 'Riesgo Tormenta';
        icon = '⚡';
        bg = 'bg-yellow-950/90 border-yellow-500/50 text-yellow-300';
      } else if (hasTaroReal) {
        waterLabel = 'Riesgo Taró';
        icon = '🌫️';
        bg = 'bg-slate-900 border-slate-600 text-slate-200';
      } else if (fogHoursCount >= 2 || (fogHoursCount >= 1 && avgScore < 80)) {
        waterLabel = 'Bruma / Niebla';
        icon = '🌫️';
        bg = 'bg-slate-900 border-slate-600 text-slate-200';
      } else if (hasLavadora) {
        waterLabel = 'Lavadora';
        icon = '🚨';
        bg = 'bg-red-950/90 border-red-500/50 text-red-300';
      } else if (hasMarPicado || avgScore < 65) {
        waterLabel = 'Mar Picado';
        icon = '⚠️';
        bg = 'bg-amber-950/90 border-amber-500/50 text-amber-300';
      } else if (hasFalsaCalma) {
        waterLabel = 'Falsa Calma';
        icon = '⚠️';
        bg = 'bg-amber-950/90 border-amber-500/50 text-amber-300';
      } else if (fogHoursCount === 1 && avgScore >= 80) {
        waterLabel = 'Calmo · Bruma puntual';
        icon = '🌤️';
        bg = 'bg-emerald-950/75 border-emerald-500/40 text-emerald-200';
      } else if (avgScore >= 85) {
        waterLabel = avgWave <= 0.15 ? 'Balsa' : 'Calmo';
        icon = '🟢';
        bg = 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300';
      } else {
        waterLabel = 'Rizado';
        icon = '🟡';
        bg = 'bg-amber-950/80 border-amber-500/40 text-amber-200';
      }

      const combinedLabel = `${waterLabel}${windTag}`;

      return {
        label: combinedLabel,
        waterLabel,
        windTag,
        score: avgScore,
        avgWave,
        avgWind,
        icon,
        bg
      };
    }

    return {
      morning: evaluateSegment(morningHours, '06-11h'),
      afternoon: evaluateSegment(afternoonHours, '12-17h'),
      evening: evaluateSegment(eveningHours, '18-21h')
    };
  }

  // Comparador Real de Mejor Playa por Tramos (Hito 53.12 - Opción 1 + B: Batch Open-Meteo real de las 7 coordenadas GPS)
  function getBayBestBeachesByTramo(dayData) {
    if (!dayData || !Array.isArray(dayData.hourly) || dayData.hourly.length === 0) return null;
    if (!bayBatchData || !bayBatchData.marineByBeach) return null;

    const targetIso = dayData.isoDate;
    if (!targetIso) return null;
    const parseHourNum = (hStr) => parseInt(String(hStr || '00:00').split(':')[0], 10);

    const dynFalsaCalmaMinHs = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['falsa_calma_hs_min'] || cloudConfigAlertas['FALSA_CALMA_MIN_HS'])))
      ? Number(cloudConfigAlertas['falsa_calma_hs_min'] || cloudConfigAlertas['FALSA_CALMA_MIN_HS']) : 0.20;
    const dynTaroDeltaT = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['taro_delta_t'] || cloudConfigAlertas['TARO_DELTAT'])))
      ? Number(cloudConfigAlertas['taro_delta_t'] || cloudConfigAlertas['TARO_DELTAT']) : 2.5;
    const dynTaroHum = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['taro_humidity_min'] || cloudConfigAlertas['TARO_HUMIDITY'])))
      ? Number(cloudConfigAlertas['taro_humidity_min'] || cloudConfigAlertas['TARO_HUMIDITY']) : 75;
    const dynWindTerral = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['wind_terral_min'] || cloudConfigAlertas['WIND_TERRAL_MIN'])))
      ? Number(cloudConfigAlertas['wind_terral_min'] || cloudConfigAlertas['WIND_TERRAL_MIN']) : 15;
    const dynWindLavadora = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['wind_lavadora_min'] || cloudConfigAlertas['WIND_LAVADORA_MIN'])))
      ? Number(cloudConfigAlertas['wind_lavadora_min'] || cloudConfigAlertas['WIND_LAVADORA_MIN']) : 12;
    const dynEmbudoMinHs = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['embudo_min_hs'] || cloudConfigAlertas['EMBUDO_MIN_HS'])))
      ? Number(cloudConfigAlertas['embudo_min_hs'] || cloudConfigAlertas['EMBUDO_MIN_HS']) : 0.30;

    // Evaluar cada playa usando sus propios datos reales de Open-Meteo (coordenada GPS exacta)
    const evaluateBeachForDate = (bKey) => {
      // Para la playa ya abierta, usar sus horas exactas para coherencia 100% con la tarjeta Tendencia
      if (bKey === selectedBeach) {
        return dayData.hourly.map((h) => ({
          hour: parseHourNum(h.time),
          score: Number.isFinite(Number(h.hourScore)) ? Number(h.hourScore) : 100,
          wave: Number.isFinite(Number(h.swellH)) ? Number(h.swellH) : 0.1,
          wind: Number.isFinite(Number(h.windS)) ? Number(h.windS) : 0,
          hasEscudo: h.localRule === 'Escudo Activo',
          hasEmbudo: String(h.localRule || '').includes('Embudo')
        }));
      }

      const mObj = bayBatchData.marineByBeach[bKey];
      const wObj = bayBatchData.weatherByBeach?.[bKey] || null;
      const mTimes = mObj?.hourly?.time;
      const wTimes = wObj?.hourly?.time;
      if (!Array.isArray(mTimes) || mTimes.length === 0) return [];

      const marineBaseIndex = mTimes.findIndex((t) => String(t).startsWith(targetIso));
      if (marineBaseIndex === -1) return [];
      const weatherBaseIndex = Array.isArray(wTimes) ? wTimes.findIndex((t) => String(t).startsWith(targetIso)) : -1;
      const hasWeather = weatherBaseIndex !== -1;

      const waveArr = mObj.hourly.wave_height_marine_best_match || mObj.hourly.wave_height || [];
      const bDef = BEACH_COASTAL_DEFS[bKey] || BEACH_COASTAL_DEFS.misericordia;
      const bInfo = BEACHES[bKey] || BEACHES.misericordia;
      const facing = bInfo?.facing || bDef?.facing || 115;
      const maxThermalAngle = bDef.ejeCostaInicio || (facing + 90);

      // Pleamar diaria de esta playa para Rompiente/Resaca
      let dailyMaxSeaLevel = -10;
      for (let hr = 0; hr < 24; hr++) {
        const sl = mObj.hourly?.sea_level_height_msl?.[marineBaseIndex + hr];
        if (sl !== undefined && sl !== null && Number(sl) > dailyMaxSeaLevel) {
          dailyMaxSeaLevel = Number(sl);
        }
      }

      const getKnotsAtWeatherIdx = (wIdx) => {
        if (!hasWeather || wIdx < 0 || wIdx >= (wObj.hourly?.wind_speed_10m?.length || 0)) return 0;
        const kmh = wObj.hourly.wind_speed_10m[wIdx] || 0;
        let kn = Math.round(kmh / 1.852);
        const hNum = wIdx % 24;
        const hDir = wObj.hourly?.wind_direction_10m?.[wIdx] || 0;
        if (hNum >= 12 && hNum <= 18 && hDir >= 170 && hDir <= maxThermalAngle) {
          kn += 10;
        }
        return kn;
      };

      const evaluated = [];
      for (let hr = 6; hr <= 21; hr++) {
        const mI = marineBaseIndex + hr;
        if (mI >= waveArr.length) break;
        const wI = hasWeather ? (weatherBaseIndex + hr) : -1;

        const rawWave = waveArr[mI] !== null && waveArr[mI] !== undefined ? Number(waveArr[mI]) : 0.1;
        const period = Number(mObj.hourly?.wave_period?.[mI]) || 4;
        const waveDir = mObj.hourly?.wave_direction?.[mI] !== null && mObj.hourly?.wave_direction?.[mI] !== undefined
          ? Number(mObj.hourly.wave_direction[mI])
          : 110;
        const hourSeaLevel = mObj.hourly?.sea_level_height_msl?.[mI] !== undefined ? Number(mObj.hourly.sea_level_height_msl[mI]) : 0.0;
        const isHighTideHour = hourSeaLevel >= (dailyMaxSeaLevel - 0.08);

        const windDir = hasWeather ? (Number(wObj.hourly?.wind_direction_10m?.[wI]) || 0) : 0;
        let windKnots = hasWeather ? Math.round((wObj.hourly?.wind_speed_10m?.[wI] || 0) / 1.852) : 0;
        let gustKnots = hasWeather ? Math.round((wObj.hourly?.wind_gusts_10m?.[wI] || 0) / 1.852) : 0;
        if (hasWeather && hr >= 12 && hr <= 18 && windDir >= 170 && windDir <= maxThermalAngle) {
          windKnots += 10;
          gustKnots += 10;
        }

        const airTemp = hasWeather ? (wObj.hourly?.temperature_2m?.[wI] ?? 26) : 26;
        const scaleFactor = getBoyaScaleFactor(bKey, waveDir, hasWeather ? windDir : null, hasWeather ? windKnots : 6.5, airTemp);
        const effWave = rawWave * scaleFactor;

        const hasEscudo = (bKey === 'malagueta' || bKey === 'pedregalejo') && waveDir >= 200 && waveDir <= 300;
        const hasEmbudo = bKey === 'pedregalejo' && waveDir >= 60 && waveDir <= 120 && effWave >= dynEmbudoMinHs;

        const energyCoef = getDynamicWaveEnergyCoefficient(waveDir, period);
        const waveEnergy = Math.round(Math.pow(effWave, 2) * period * energyCoef);
        const waveFacingDelta = Math.abs((((waveDir - facing) % 360) + 540) % 360 - 180);
        const isFrontalWave = waveFacingDelta <= 20;

        let ripRisk = 'Nulo';
        if (effWave >= 0.85 || (effWave >= 0.65 && period >= 5.5) || waveEnergy >= 25 || (isFrontalWave && waveEnergy >= 20)) {
          ripRisk = 'Alta';
        } else if (effWave >= 0.50 || (effWave >= 0.40 && period >= 5.0) || waveEnergy >= 12) {
          ripRisk = 'Media';
        } else if (effWave >= 0.25 || (effWave >= 0.20 && period >= 5.0) || waveEnergy >= 4) {
          ripRisk = 'Baja';
        }

        let score = 100;
        if (effWave > 0.2) score -= (effWave * 20);
        if (effWave > 0.6) score -= (Math.pow(effWave, 2) * 25);
        if (period < 4.5 && effWave > 0.5) score -= 15;
        if (period < 3.5 && effWave > 0.6) score -= 25;

        const isLevanteComponent = (waveDir >= 60 && waveDir <= 120) || (hasWeather && windDir >= 60 && windDir <= 120);
        const isCalmSurface = hasWeather ? windKnots < 8 : true;
        if (isLevanteComponent && isCalmSurface && period > 4.0 && effWave >= dynFalsaCalmaMinHs && effWave < 0.50) {
          score = Math.max(0, score - 10);
        }

        if (hasWeather) {
          const avg3hWind = (getKnotsAtWeatherIdx(wI - 1) + windKnots + getKnotsAtWeatherIdx(wI + 1)) / 3.0;
          if (avg3hWind > 8) score -= Math.round((avg3hWind - 8) * 3.5);
          if (gustKnots > 15) score -= ((gustKnots - 15) * 2);

          if (effWave >= 0.4 && effWave <= 0.5 && windKnots < 8 && avg3hWind <= 8 && gustKnots <= 15 && period > 5.5 && ripRisk !== 'Alta') {
            score = 100 - (effWave * 10);
          }

          if (windDir > 202.5 && windDir <= 292.5 && hr >= 12 && hr <= 18 && avg3hWind > dynWindLavadora) {
            score -= 25;
          }
          if ((windDir > 315 || windDir <= 45) && windKnots > dynWindTerral) {
            score -= 25;
          }
          if (avg3hWind >= 10) {
            const maxAllowed = avg3hWind > 12
              ? Math.max(35, Math.round(75 - (avg3hWind - 12) * 5))
              : Math.round(88 - (avg3hWind - 10) * 6);
            if (score > maxAllowed) score = maxAllowed;
          }
        }

        if (effWave > 0.5) {
          score -= (isHighTideHour ? 25 : 15);
          if (score > 50) score = 50;
        }
        if (ripRisk === 'Alta') {
          score -= (isHighTideHour ? 35 : 30);
          if (score > 45) score = 45;
        }

        if (hasWeather) {
          const wCode = wObj.hourly?.weather_code?.[wI] || 0;
          const isThunderstorm = (wCode === 95 || wCode === 96 || wCode === 99);
          const visibility = wObj.hourly?.visibility?.[wI] !== undefined ? Number(wObj.hourly.visibility[wI]) : 10000;
          const dewPoint = wObj.hourly?.dew_point_2m?.[wI];
          const humidity = wObj.hourly?.relative_humidity_2m?.[wI] || 0;
          const rainMm = wObj.hourly?.precipitation?.[wI] || 0;
          const rainProb = wObj.hourly?.precipitation_probability?.[wI] || 0;
          const sst = mObj.hourly?.sea_surface_temperature?.[mI];
          let taroRisk = null;
          let isSaturatedFogDrizzle = false;

          if (dewPoint !== undefined && sst !== undefined && sst !== null) {
            const deltaT = dewPoint - Number(sst);
            const deltaDewAir = Math.abs((airTemp || 20) - dewPoint);
            const isSeaBreezeWind = windDir >= 80 && windDir <= 220;
            const isLandOrCalmWind = windDir >= 250 || windDir <= 40 || windKnots <= 5;
            const isGentleWind = windKnots >= 3 && windKnots <= 12;
            const isFogOrDrizzleCode = (wCode === 45 || wCode === 48 || (wCode >= 51 && wCode <= 57));

            if (humidity >= 85 && deltaDewAir <= 2.0 && isLandOrCalmWind && hr >= 5 && hr <= 10 &&
                (visibility < 5000 || isFogOrDrizzleCode || rainMm >= 0.1 || Number(rainProb) >= 40)) {
              isSaturatedFogDrizzle = true;
              taroRisk = 'SaturadaLlovizna';
            } else if (deltaT >= dynTaroDeltaT && isSeaBreezeWind && isGentleWind && (humidity >= dynTaroHum || visibility < 2500)) {
              taroRisk = visibility < 1000 ? 'Alto' : 'Moderado';
            } else if (deltaT >= (dynTaroDeltaT - 1.0) && isSeaBreezeWind && isGentleWind && humidity >= dynTaroHum && visibility < 4000) {
              taroRisk = 'Bruma';
            }
          }

          if (isSaturatedFogDrizzle) {
            score -= 20;
            if (score > 70) score = 70;
          } else if (taroRisk === 'Alto') {
            score -= 40;
            if (score > 50) score = 50;
          } else if (taroRisk === 'Moderado') {
            score -= 20;
            if (score > 70) score = 70;
          } else if (taroRisk === 'Bruma') {
            score -= 10;
            if (score > 80) score = 80;
          }

          if (isThunderstorm) {
            score = 0;
          } else if (visibility < 2000 && !isSaturatedFogDrizzle && !taroRisk) {
            score = Math.max(0, score - 40);
          }
        }

        // Penalización práctica en ranking si Pedregalejo sufre Efecto Embudo activo
        if (hasEmbudo) score -= 8;

        evaluated.push({
          hour: hr,
          score: Math.max(0, Math.min(100, Math.round(score))),
          wave: effWave,
          wind: windKnots,
          hasEscudo,
          hasEmbudo
        });
      }

      return evaluated;
    };

    const beachSeriesMap = {};
    CALIBRATION_BEACHES_LIST.forEach((b) => {
      beachSeriesMap[b.key] = evaluateBeachForDate(b.key);
    });

    const tramos = [
      { id: 'morning', label: '06-11h', shortLabel: 'Mañana', minH: 6, maxH: 11 },
      { id: 'afternoon', label: '12-17h', shortLabel: 'Tarde', minH: 12, maxH: 17 },
      { id: 'evening', label: '18-21h', shortLabel: 'Noche', minH: 18, maxH: 21 }
    ];

    const ADVANTAGE_THRESHOLD = 6; // Solo sugerir desplazamiento si otra playa supera en >= 6 pts
    const ALREADY_GREAT_SCORE = 85; // Si tu playa actual ya es >= 85 (muy buena/excelente), no recomendar conducir a otra

    const results = tramos.map((t) => {
      const rankings = CALIBRATION_BEACHES_LIST.map((b) => {
        const hrs = (beachSeriesMap[b.key] || []).filter((x) => x.hour >= t.minH && x.hour <= t.maxH);
        if (hrs.length === 0) return null;
        const avgScore = Math.round(hrs.reduce((s, x) => s + x.score, 0) / hrs.length);
        const avgWave = hrs.reduce((s, x) => s + x.wave, 0) / hrs.length;
        const avgWind = Math.round(hrs.reduce((s, x) => s + x.wind, 0) / hrs.length);
        const hasEscudo = hrs.some((x) => x.hasEscudo);
        const hasEmbudo = hrs.some((x) => x.hasEmbudo);
        const totalReps = calibrationMatrix7x5?.totalsByBeach?.[b.key] || 0;
        return {
          key: b.key,
          label: b.label,
          score: avgScore,
          avgWave,
          avgWind,
          hasEscudo,
          hasEmbudo,
          totalReps
        };
      }).filter(Boolean);

      if (rankings.length === 0) return null;

      const currentBeachStats = rankings.find((r) => r.key === selectedBeach) || rankings[0];

      // Ordenar por mayor score; en empates (±1 pt) priorizar menor ola y mayor calibración
      const sorted = [...rankings].sort((a, b) => {
        if (Math.abs(b.score - a.score) > 1) return b.score - a.score;
        if (Math.abs(a.avgWave - b.avgWave) > 0.03) return a.avgWave - b.avgWave;
        return b.totalReps - a.totalReps;
      });

      const best = sorted[0];
      const scoreDiff = best.score - currentBeachStats.score;
      const shouldSuggestSwitch =
        best.key !== selectedBeach &&
        currentBeachStats.score < ALREADY_GREAT_SCORE &&
        scoreDiff >= ADVANTAGE_THRESHOLD;

      let reasonTag = '';
      if (shouldSuggestSwitch) {
        if (best.hasEscudo) reasonTag = '🛡️ Escudo';
        else if (currentBeachStats.hasEmbudo && !best.hasEmbudo) reasonTag = 'Sin embudo';
        else if (best.avgWave + 0.05 < currentBeachStats.avgWave) reasonTag = 'Menos ola';
        else if (best.avgWind + 2 < currentBeachStats.avgWind) reasonTag = 'Menos viento';
        else reasonTag = 'Más abrigo';
      }

      return {
        ...t,
        current: currentBeachStats,
        best,
        scoreDiff,
        shouldSuggestSwitch,
        reasonTag
      };
    }).filter(Boolean);

    if (results.length === 0) return null;
    const anyBetterElsewhere = results.some((r) => r.shouldSuggestSwitch);
    return {
      tramos: results,
      anyBetterElsewhere
    };
  }

  // Calculador de Resumen General de Clima, Paseo y Playa (Hito 51 - Opción 3)
  function getDayBeachWeatherSummary(hourlyData) {
    if (!hourlyData || hourlyData.length === 0) return null;

    let minTemp = 99;
    let maxTemp = -99;
    let maxRainProb = 0;
    let totalRainMm = 0;
    let maxWindKmh = 0;
    let maxGustKmh = 0;
    let maxUv = 0;
    const weatherCounts = {};

    for (const h of hourlyData) {
      if (typeof h.airTemp === 'number') {
        if (h.airTemp < minTemp) minTemp = h.airTemp;
        if (h.airTemp > maxTemp) maxTemp = h.airTemp;
      }
      const rProb = Number(h.rainProb);
      if (!isNaN(rProb) && rProb > maxRainProb) maxRainProb = rProb;
      const rMm = Number(h.rainMm);
      if (!isNaN(rMm)) totalRainMm += rMm;

      const wKmh = Number(h.windKmh || Math.round(Number(h.windS || 0) * 1.852));
      if (!isNaN(wKmh) && wKmh > maxWindKmh) maxWindKmh = wKmh;
      const gKmh = Number(h.gustKmh || Math.round(Number(h.gust || 0) * 1.852));
      if (!isNaN(gKmh) && gKmh > maxGustKmh) maxGustKmh = gKmh;

      const uvNum = Number(h.uv);
      if (!isNaN(uvNum) && uvNum > maxUv) maxUv = uvNum;

      const wText = h.weatherMeta?.text || (h.cloudCover <= 25 ? "Despejado y soleado" : "Nubes y claros");
      weatherCounts[wText] = (weatherCounts[wText] || 0) + 1;
    }

    if (minTemp === 99) minTemp = 16;
    if (maxTemp === -99) maxTemp = 22;

    // Clima predominante
    let dominantWeather = "Despejado y soleado";
    let maxCount = 0;
    for (const [wKey, count] of Object.entries(weatherCounts)) {
      if (count > maxCount) {
        maxCount = count;
        dominantWeather = wKey;
      }
    }

    // Icono representativo (priorizando el mediodía si existe)
    let dominantIcon = "☀️";
    const noonHour = hourlyData.find(h => (h.time || '').startsWith('12') || (h.time || '').startsWith('13')) || hourlyData[Math.floor(hourlyData.length / 2)];
    if (noonHour && noonHour.weatherMeta?.icon && noonHour.weatherMeta.icon !== "-") {
      dominantIcon = noonHour.weatherMeta.icon;
    } else if (dominantWeather.includes("Tormenta")) dominantIcon = "⛈️";
    else if (dominantWeather.includes("Lluvia") || dominantWeather.includes("Chubascos")) dominantIcon = "🌧️";
    else if (dominantWeather.includes("Llovizna")) dominantIcon = "🌦️";
    else if (dominantWeather.includes("cubierto")) dominantIcon = "☁️";
    else if (dominantWeather.includes("Nubes")) dominantIcon = "⛅";

    // Evaluación de Confort para Playa / Paseo (Toalla y Sombrilla)
    let beachComfort = {
      title: "Playa y Paseo Ideales",
      desc: "Brisa suave, sin molestias en toalla ni sombrillas.",
      badge: "bg-emerald-100 text-emerald-800 border-emerald-300",
      icon: "🏖️"
    };

    if (maxWindKmh > 30 || maxGustKmh > 38) {
      beachComfort = {
        title: "Viento Fuerte en la Costa",
        desc: "Levanta arena y pueden volar sombrillas. Mejor paseo abrigado.",
        badge: "bg-red-100 text-red-800 border-red-300",
        icon: "🚩"
      };
    } else if (maxWindKmh > 20 || maxGustKmh > 28) {
      beachComfort = {
        title: "Brisa Intensa (Cuidado sombrillas)",
        desc: "Viento en la arena. Asegurar toallas y sombrillas.",
        badge: "bg-amber-100 text-amber-800 border-amber-300",
        icon: "⛱️"
      };
    } else if (maxWindKmh > 12) {
      beachComfort = {
        title: "Brisa Agradable",
        desc: "Sensación fresca y agradable en la arena sin molestias.",
        badge: "bg-blue-100 text-blue-800 border-blue-300",
        icon: "🌤️"
      };
    }

    // Evaluación de Lluvia
    let rainBadge = "text-slate-600 font-semibold";
    if (maxRainProb >= 50 || totalRainMm > 1.0) {
      rainBadge = "text-blue-700 font-black";
    } else if (maxRainProb >= 25 || totalRainMm > 0.2) {
      rainBadge = "text-blue-600 font-bold";
    }

    return {
      minTemp: Math.round(minTemp),
      maxTemp: Math.round(maxTemp),
      dominantWeather,
      dominantIcon,
      maxRainProb,
      totalRainMm: totalRainMm.toFixed(1),
      rainBadge,
      maxWindKmh,
      maxGustKmh,
      maxUv: maxUv.toFixed(1),
      beachComfort
    };
  }

  // Traductor Unificado de Dirección de Viento/Ola (Texto o Número ➔ Grados 0º-360º)
  function parseWindDirToDegrees(val) {
    if (val === undefined || val === null || val === "") return null;
    if (typeof val === 'number' && !isNaN(val)) {
      return ((val % 360) + 360) % 360;
    }
    const str = String(val).trim().toUpperCase();
    const num = parseFloat(str.replace(',', '.'));
    if (!isNaN(num)) return ((num % 360) + 360) % 360;

    // Comprobar rumbos compuestos y OESTE antes de ESTE/NORTE/SUR para evitar colisión de subcadena ("OESTE".includes("ESTE"))
    if (str.includes("NORESTE") || str.includes("NORDESTE") || str === "NE" || /\bNE\b/.test(str)) return 45;
    if (str.includes("SURESTE") || str.includes("SUDESTE") || str === "SE" || /\bSE\b/.test(str)) return 135;
    if (str.includes("SUROESTE") || str.includes("SUDOESTE") || str === "SO" || str === "SW" || /\b(SO|SW)\b/.test(str)) return 225;
    if (str.includes("NOROESTE") || str.includes("TERRAL") || str === "NO" || str === "NW" || /\b(NO|NW)\b/.test(str)) return 315;
    if (str === "O" || str === "W" || str.includes("OESTE") || str.includes("PONIENTE")) return 270;
    if (str === "E" || str.includes("ESTE") || str.includes("LEVANTE")) return 90;
    if (str === "N" || str.includes("NORTE")) return 0;
    if (str === "S" || str.includes("SUR")) return 180;

    return null;
  }

  // Búsqueda segura de sector en cloudConfigSectores (evita colisión 'levante' vs 'lev_anortado' / 'Levante Anortado')
  function findCloudSectorById(sectors, secBaseKey) {
    if (!Array.isArray(sectors) || !secBaseKey) return null;
    const normKey = String(secBaseKey).toLowerCase().trim();
    const exact = sectors.find((s) => {
      const sid = String(s.id || '').toLowerCase().trim();
      if (sid === normKey) return true;
      if (normKey === 'lev_anortado' && sid === 'levante_anortado') return true;
      if (normKey === 'levante_anortado' && sid === 'lev_anortado') return true;
      return false;
    });
    if (exact) return exact;
    return sectors.find((s) => {
      const nm = String(s.name || '').toLowerCase();
      if (normKey === 'levante') return nm.includes('levante') && !nm.includes('anortado');
      if (normKey === 'lev_anortado' || normKey === 'levante_anortado') return nm.includes('anortado');
      return nm.includes(normKey);
    }) || null;
  }

  // Clasificador Físico de los 5 Sectores Meteorológicos Unificado por Playa
  function getSectorKeyForHour(beachKey, waveDir, windDir, windKnots, tempAire) {
    const parsedWind = parseWindDirToDegrees(windDir);
    const parsedWave = parseWindDirToDegrees(waveDir);
    const rawDir = parsedWind !== null ? parsedWind : (parsedWave !== null ? parsedWave : 110);
    // Normalizar 0º -> 360º y redondear decimales fronterizos (ej. 170.5º) para eliminar huecos entre sectores enteros
    const wDir = Math.round(rawDir) === 0 ? 360 : Math.round(rawDir);
    const wSpd = (windKnots !== undefined && windKnots !== null && windKnots !== '' && !Number.isNaN(Number(windKnots))) ? Number(windKnots) : 6.5;
    const temp = (tempAire !== undefined && tempAire !== null && tempAire !== '' && !Number.isNaN(Number(tempAire))) ? Number(tempAire) : 26;
    const isFuerte = wSpd >= 12.0;

    // Terral por temperatura extrema de tierra
    if (temp >= 27.5 && wDir >= 260) {
      return isFuerte ? 'terral_fuerte' : 'terral_suave';
    }

    const bKey = beachKey || 'misericordia';

    // 1. Si tenemos cargada la configuración dinámica de sectores desde Google Sheets (cloudConfigSectores)
    if (cloudConfigSectores && cloudConfigSectores[bKey] && Array.isArray(cloudConfigSectores[bKey].sectors)) {
      const cloudSecs = cloudConfigSectores[bKey].sectors;
      const matched = cloudSecs.find(s => s.min !== null && s.max !== null && wDir >= s.min && wDir <= s.max);
      if (matched && matched.id) {
        const canonicalId = matched.id === 'levante_anortado' ? 'lev_anortado' : matched.id;
        return isFuerte ? `${canonicalId}_fuerte` : `${canonicalId}_suave`;
      }
    }

    // 2. Si tenemos la definición geométrica en BEACH_COASTAL_DEFS
    const bDef = BEACH_COASTAL_DEFS[bKey] || BEACH_COASTAL_DEFS.misericordia;
    if (bDef && bDef.sectors) {
      for (const sKey of ['lev_anortado', 'levante', 'sur', 'poniente', 'terral']) {
        const s = bDef.sectors[sKey];
        if (s && wDir >= s.min && wDir <= s.max) {
          return isFuerte ? `${sKey}_fuerte` : `${sKey}_suave`;
        }
      }
    }

    // Fallback de seguridad por grados
    if (wDir >= 1 && wDir <= 49) return isFuerte ? 'lev_anortado_fuerte' : 'lev_anortado_suave';
    if (wDir >= 50 && wDir <= 170) return isFuerte ? 'levante_fuerte' : 'levante_suave';
    if (wDir >= 171 && wDir <= 190) return isFuerte ? 'sur_fuerte' : 'sur_suave';
    if (wDir >= 191 && wDir <= 230) return isFuerte ? 'poniente_fuerte' : 'poniente_suave';
    return isFuerte ? 'terral_fuerte' : 'terral_suave';
  }

  // Dynamic Buoy Scale Factor por 5 Sectores (Conexión Directa Panel Admin ↔ Portada)
  function getBoyaScaleFactor(beachKey, waveDir, windDir, windKnots, tempAire) {
    const sectorKey = getSectorKeyForHour(beachKey, waveDir, windDir, windKnots, tempAire);
    const storageKey = `${beachKey}_${sectorKey}`;

    // 1. Google Sheets cloud config (Prioridad #1: Fuente de verdad oficial)
    if (cloudConfigSectores && cloudConfigSectores[beachKey] && Array.isArray(cloudConfigSectores[beachKey].sectors)) {
      const wSpd = (windKnots !== undefined && windKnots !== null && windKnots !== '' && !Number.isNaN(Number(windKnots))) ? Number(windKnots) : 6.5;
      const isFuerte = wSpd >= 12.0;
      const secBaseKey = sectorKey.replace(/_(suave|fuerte)$/, '');
      const cloudSec = findCloudSectorById(cloudConfigSectores[beachKey].sectors, secBaseKey);
      if (cloudSec) {
        const cloudFactor = isFuerte ? cloudSec.factor_fuerte : cloudSec.factor_suave;
        if (cloudFactor !== null && cloudFactor !== undefined && cloudFactor !== '') {
          const parsed = Number(String(cloudFactor).replace(',', '.').trim());
          if (!isNaN(parsed)) return parsed;
        }
      }
    }

    // 2. Si el Administrador fijó un factor manual en esta sesión del navegador (Prioridad #2)
    if (adminManualScaleFactors && adminManualScaleFactors[storageKey] !== undefined && adminManualScaleFactors[storageKey] !== null) {
      return parseFloat(adminManualScaleFactors[storageKey]);
    }

    // 3. Compatibilidad retroactiva si hay fijado un factor antiguo de 2 sectores
    const isLevante = (windDir || waveDir || 110) >= 45 && (windDir || waveDir || 110) <= 165;
    const legacyStorageKey = `${beachKey}_${isLevante ? 'levante' : 'poniente'}`;
    if (adminManualScaleFactors && adminManualScaleFactors[legacyStorageKey] !== undefined && adminManualScaleFactors[legacyStorageKey] !== null) {
      return parseFloat(adminManualScaleFactors[legacyStorageKey]);
    }
    if (adminManualScaleFactors && adminManualScaleFactors[beachKey] !== undefined && adminManualScaleFactors[beachKey] !== null) {
      return parseFloat(adminManualScaleFactors[beachKey]);
    }

    // 3. Factores de fábrica calibrados por playa y sector (Matriz Oficial de Reset Base)
    const defaultFactoryMap = {
      misericordia: {
        lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
        levante_suave: 0.45, levante_fuerte: 0.85,
        sur_suave: 0.50, sur_fuerte: 0.70,
        poniente_suave: 0.50, poniente_fuerte: 0.65,
        terral_suave: 0.25, terral_fuerte: 0.20,
        terral: 0.25
      },
      malagueta: {
        lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
        levante_suave: 0.60, levante_fuerte: 0.85,
        sur_suave: 0.50, sur_fuerte: 0.70,
        poniente_suave: 0.45, poniente_fuerte: 0.60,
        terral_suave: 0.25, terral_fuerte: 0.20,
        terral: 0.25
      },
      pedregalejo: {
        lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
        levante_suave: 0.60, levante_fuerte: 0.85,
        sur_suave: 0.50, sur_fuerte: 0.70,
        poniente_suave: 0.60, poniente_fuerte: 0.70,
        terral_suave: 0.25, terral_fuerte: 0.20,
        terral: 0.25
      },
      los_alamos: {
        lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
        levante_suave: 0.70, levante_fuerte: 0.85,
        sur_suave: 0.50, sur_fuerte: 0.70,
        poniente_suave: 0.60, poniente_fuerte: 0.70,
        terral_suave: 0.25, terral_fuerte: 0.20,
        terral: 0.25
      },
      bajondillo: {
        lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
        levante_suave: 0.70, levante_fuerte: 0.85,
        sur_suave: 0.50, sur_fuerte: 0.70,
        poniente_suave: 0.60, poniente_fuerte: 0.70,
        terral_suave: 0.25, terral_fuerte: 0.20,
        terral: 0.25
      },
      cala_del_moral: {
        lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
        levante_suave: 0.70, levante_fuerte: 0.85,
        sur_suave: 0.50, sur_fuerte: 0.70,
        poniente_suave: 0.90, poniente_fuerte: 0.90,
        terral_suave: 0.25, terral_fuerte: 0.20,
        terral: 0.25
      },
      rincon_victoria: {
        lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
        levante_suave: 0.70, levante_fuerte: 0.85,
        sur_suave: 0.50, sur_fuerte: 0.70,
        poniente_suave: 1.00, poniente_fuerte: 1.00,
        terral_suave: 0.25, terral_fuerte: 0.20,
        terral: 0.25
      }
    };

    const bMap = defaultFactoryMap[beachKey] || defaultFactoryMap.misericordia;
    return bMap[sectorKey] !== undefined ? bMap[sectorKey] : 0.50;
  }

  // HITO 52.3: Matriz de Calibración 7 Playas × 5 Sectores (Desplegable Opción 3 + Barra Horaria Idea A + Mapa 7x5 en Panel Admin)
  const CALIBRATION_BEACHES_LIST = [
    { key: 'misericordia', label: 'La Misericordia', fullLabel: 'La Misericordia' },
    { key: 'malagueta', label: 'La Malagueta', fullLabel: 'La Malagueta' },
    { key: 'pedregalejo', label: 'Pedregalejo', fullLabel: 'Pedregalejo' },
    { key: 'cala_del_moral', label: 'La Cala del Moral', fullLabel: 'La Cala del Moral' },
    { key: 'rincon_victoria', label: 'Rincón de la Victoria', fullLabel: 'Rincón de la Victoria' },
    { key: 'los_alamos', label: 'Los Álamos', fullLabel: 'Los Álamos (Torremolinos)' },
    { key: 'bajondillo', label: 'El Bajondillo', fullLabel: 'El Bajondillo (Torremolinos)' }
  ];

  const CALIBRATION_SECTORS_LIST = [
    { id: 'lev_anortado', label: 'Lev. Anortado', shortLabel: 'Lev. Anort.' },
    { id: 'levante', label: 'Levante', shortLabel: 'Levante' },
    { id: 'sur', label: 'Sur', shortLabel: 'Sur' },
    { id: 'poniente', label: 'Poniente', shortLabel: 'Poniente' },
    { id: 'terral', label: 'Tierra/Terral', shortLabel: 'Tierra/Terral' }
  ];

  const calibrationMatrix7x5 = useMemo(() => {
    const factoryDefaults = {
      misericordia: { lev_anortado: [0.40, 0.60], levante: [0.45, 0.85], sur: [0.50, 0.70], poniente: [0.50, 0.65], terral: [0.25, 0.20] },
      malagueta: { lev_anortado: [0.40, 0.60], levante: [0.60, 0.85], sur: [0.50, 0.70], poniente: [0.45, 0.60], terral: [0.25, 0.20] },
      pedregalejo: { lev_anortado: [0.40, 0.60], levante: [0.60, 0.85], sur: [0.50, 0.70], poniente: [0.60, 0.70], terral: [0.25, 0.20] },
      los_alamos: { lev_anortado: [0.40, 0.60], levante: [0.70, 0.85], sur: [0.50, 0.70], poniente: [0.60, 0.70], terral: [0.25, 0.20] },
      bajondillo: { lev_anortado: [0.40, 0.60], levante: [0.70, 0.85], sur: [0.50, 0.70], poniente: [0.60, 0.70], terral: [0.25, 0.20] },
      cala_del_moral: { lev_anortado: [0.40, 0.60], levante: [0.70, 0.85], sur: [0.50, 0.70], poniente: [0.90, 0.90], terral: [0.25, 0.20] },
      rincon_victoria: { lev_anortado: [0.40, 0.60], levante: [0.70, 0.85], sur: [0.50, 0.70], poniente: [1.00, 1.00], terral: [0.25, 0.20] }
    };

    const hasStatsSummary = !!(cloudReportStats && cloudReportStats.por_sector && Object.keys(cloudReportStats.por_sector).length > 0);
    const hasSheetsSummary = !!(cloudCalibracionSectores && typeof cloudCalibracionSectores === 'object' && Object.keys(cloudCalibracionSectores).length > 0);
    const fallbackCounts = {};

    if (!hasStatsSummary && !hasSheetsSummary && Array.isArray(calibrationHistory) && calibrationHistory.length > 0) {
      calibrationHistory.forEach((l, idx) => {
        if (!l || !l.playa) return;
        if (l.realOlas === undefined || l.realOlas === null || l.realOlas === '') return;
        if (l.origenDato && String(l.origenDato).indexOf('Sincronizaci') !== -1) return;
        const orig = String(l.origenDato || '').trim().toLowerCase();
        if (orig.includes('alerta') || orig.includes('mensaje') || String(l.notasCalibracion || '').includes('[ALERTA_OFICIAL]')) return;
        const repId = String(l.idRegistro || l.timestamp || l.horaNado || idx);
        if (discardedReportIds.includes(repId)) return;
        const audit = String(l.auditStatus || l.origenDato || l.notas || '').toUpperCase();
        if (audit.includes('DESCARTADO') || audit.includes('PRUEBA') || audit.includes('TEST')) return;

        const rWDir = parseWindDirToDegrees(l.realVientoDirGrados || l.realVientoDir || l.boyaVientoDir || l.appVientoDir || l.boyaDireccion);
        const rWaveDir = parseWindDirToDegrees(l.boyaDireccion || l.realVientoDir);
        const rKnots = l.realVientoKnots || l.appVientoNudos || 6.5;
        const rTemp = l.tempAire || 26;
        const fullSec = getSectorKeyForHour(l.playa, rWaveDir, rWDir, rKnots, rTemp);
        const isF = fullSec.endsWith('_fuerte');
        const secId = fullSec.replace(/_(suave|fuerte)$/, '');
        const ck = `${l.playa}__${secId}`;
        if (!fallbackCounts[ck]) fallbackCounts[ck] = { total: 0, suave: 0, fuerte: 0 };
        fallbackCounts[ck].total += 1;
        if (isF) fallbackCounts[ck].fuerte += 1;
        else fallbackCounts[ck].suave += 1;
      });
    }

    const matrix = {};
    const totalsByBeach = {};
    let totalCalibrated = 0;
    let totalPartial = 0;
    let totalGlobal = 0;

    CALIBRATION_BEACHES_LIST.forEach(b => {
      matrix[b.key] = {};
      totalsByBeach[b.key] = 0;
      CALIBRATION_SECTORS_LIST.forEach(sec => {
        const statCell = hasStatsSummary ? cloudReportStats?.por_sector?.[b.key]?.[sec.id] : null;
        const sheetCell = hasSheetsSummary ? cloudCalibracionSectores?.[b.key]?.[sec.id] : null;

        if (statCell || sheetCell) {
          const statTotal = statCell ? (Number(statCell.total) || 0) : 0;
          const sheetTotal = sheetCell ? (Number(sheetCell.nados) || 0) : 0;
          const nados = Math.max(statTotal, sheetTotal);
          const suave = statCell ? (Number(statCell.suave) || 0) : (sheetCell?.suave !== undefined ? Number(sheetCell.suave) : null);
          const fuerte = statCell ? (Number(statCell.fuerte) || 0) : (sheetCell?.fuerte !== undefined ? Number(sheetCell.fuerte) : null);
          const verified = !!(sheetCell?.verified || nados >= 3);
          const adjusted = !!(sheetCell?.adjusted);
          const st = verified || nados >= 3 ? 'calibrated' : (nados >= 1 || adjusted ? 'partial' : 'theoretical');
          matrix[b.key][sec.id] = {
            status: st,
            nados,
            suave,
            fuerte,
            verified,
            adjusted,
            factory: sheetCell?.factory ?? null,
            active: sheetCell?.active ?? null
          };
        } else {
          const fb = fallbackCounts[`${b.key}__${sec.id}`] || { total: 0, suave: 0, fuerte: 0 };
          const nados = fb.total;
          let adjusted = false;
          let activeVal = null;
          const defPair = factoryDefaults[b.key]?.[sec.id] || [0.50, 0.70];
          const cloudSecs = cloudConfigSectores?.[b.key]?.sectors;
          if (Array.isArray(cloudSecs)) {
            const cSec = findCloudSectorById(cloudSecs, sec.id);
            if (cSec) {
              const fs = cSec.factor_suave !== undefined && cSec.factor_suave !== '' ? Number(String(cSec.factor_suave).replace(',', '.')) : null;
              const ff = cSec.factor_fuerte !== undefined && cSec.factor_fuerte !== '' ? Number(String(cSec.factor_fuerte).replace(',', '.')) : null;
              if (fs !== null && !isNaN(fs)) {
                activeVal = fs;
                if (Math.abs(fs - defPair[0]) > 0.005) adjusted = true;
              }
              if (ff !== null && !isNaN(ff) && Math.abs(ff - defPair[1]) > 0.005) {
                adjusted = true;
              }
            }
          }
          const st = nados >= 3 ? 'calibrated' : (nados >= 1 || adjusted ? 'partial' : 'theoretical');
          matrix[b.key][sec.id] = {
            status: st,
            nados,
            suave: fb.suave,
            fuerte: fb.fuerte,
            verified: false,
            adjusted,
            factory: defPair[0],
            active: activeVal !== null ? activeVal : defPair[0]
          };
        }
        totalsByBeach[b.key] += (matrix[b.key][sec.id].nados || 0);
        totalGlobal += (matrix[b.key][sec.id].nados || 0);
        if (matrix[b.key][sec.id].status === 'calibrated') totalCalibrated += 1;
        else if (matrix[b.key][sec.id].status === 'partial') totalPartial += 1;
      });
    });

    if (hasStatsSummary && Number.isFinite(Number(cloudReportStats.total_global)) && Number(cloudReportStats.total_global) > totalGlobal) {
      totalGlobal = Number(cloudReportStats.total_global);
    }

    return {
      matrix,
      totalsByBeach,
      totalGlobal,
      totalCalibrated,
      totalPartial,
      totalCells: CALIBRATION_BEACHES_LIST.length * CALIBRATION_SECTORS_LIST.length,
      source: hasStatsSummary ? 'contadores' : (hasSheetsSummary ? 'sheets' : 'fallback')
    };
  }, [cloudReportStats, cloudCalibracionSectores, cloudConfigSectores, calibrationHistory, discardedReportIds]);

  function getSectorCalibrationMeta(beachKey, sectorId) {
    const cleanSec = String(sectorId || 'levante').replace(/_(suave|fuerte)$/, '');
    const secDef = CALIBRATION_SECTORS_LIST.find(s => s.id === cleanSec) || { id: cleanSec, label: 'Levante', shortLabel: 'Levante' };
    const cell = calibrationMatrix7x5.matrix?.[beachKey]?.[cleanSec] || { status: 'theoretical', nados: 0, verified: false, adjusted: false };

    if (cell.status === 'calibrated') {
      return {
        ...cell,
        sectorId: secDef.id,
        sectorLabel: secDef.label,
        shortSectorLabel: secDef.shortLabel,
        dot: '✓',
        shortBadge: cell.nados > 0 ? `${cell.nados} rep.` : 'Calibrado',
        pillText: cell.nados > 0
          ? `Ajustada con ${cell.nados} reportes · Sector ${secDef.label}`
          : `Ajustada por el club · Sector ${secDef.label}`,
        pillClass: 'bg-emerald-50/90 text-emerald-700 border-emerald-200/80',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200'
      };
    }
    if (cell.status === 'partial') {
      return {
        ...cell,
        sectorId: secDef.id,
        sectorLabel: secDef.label,
        shortSectorLabel: secDef.shortLabel,
        dot: '🟡',
        shortBadge: cell.nados > 0 ? `${cell.nados}/3 rep.` : 'En ajuste',
        pillText: cell.nados > 0
          ? `En ajuste (${cell.nados}/3 reportes en ${secDef.label}) · ¿Nadas hoy?`
          : `En ajuste preliminar (${secDef.label}) · ¿Nadas hoy?`,
        pillClass: 'bg-amber-50/90 hover:bg-amber-100/90 text-amber-800 border-amber-200/80',
        badgeClass: 'bg-amber-50 text-amber-700 border-amber-200'
      };
    }
    return {
      ...cell,
      sectorId: secDef.id,
      sectorLabel: secDef.label,
      shortSectorLabel: secDef.shortLabel,
      dot: '🧪',
      shortBadge: 'Teórico',
      pillText: `Modelo teórico en ${secDef.label} · ¿Nadas hoy?`,
      pillClass: 'bg-slate-50 hover:bg-indigo-50/70 text-slate-600 hover:text-indigo-700 border-slate-200/90',
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200'
    };
  }

  function getBeachCalibrationTag(beachKey) {
    const bRow = calibrationMatrix7x5.matrix?.[beachKey];
    if (!bRow) return { label: 'Teórica', badgeClass: 'bg-slate-100 text-slate-500 border-slate-200' };
    let calCount = 0;
    let partCount = 0;
    let totalNados = 0;
    Object.values(bRow).forEach(c => {
      if (c.status === 'calibrated') calCount += 1;
      else if (c.status === 'partial') partCount += 1;
      totalNados += (c.nados || 0);
    });
    if (calCount >= 2 || totalNados >= 10) {
      return { label: 'Calibrada', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    }
    if (calCount >= 1 || partCount >= 1 || totalNados >= 1) {
      return { label: 'En ajuste', badgeClass: 'bg-amber-50 text-amber-700 border-amber-200' };
    }
    return { label: 'Teórica', badgeClass: 'bg-slate-100 text-slate-500 border-slate-200' };
  }

  function openSwimmerReportPrefilled(beachKey, dateIso, timeStr) {
    setSwimmerPlaya(beachKey || selectedBeach);
    setSwimmerFechaNado(dateIso || getIsoDateString());
    if (timeStr) {
      setSwimmerHoraNado(timeStr);
    } else {
      const clampedHour = Math.max(6, Math.min(21, new Date().getHours()));
      setSwimmerHoraNado(`${clampedHour.toString().padStart(2, '0')}:00`);
    }
    setSwimmerRealOlas(null);
    setSwimmerRealResaca(1);
    setSwimmerRealCorriente(1);
    setSwimmerMedusas('Ninguna');
    setSwimmerAgua('Limpia');
    setSwimmerIsOnlyMessage(false);
    setSwimmerSentidoDeriva('none');
    setSwimmerBiasChip(null);
    setSwimmerSensaciones('');
    setSwimmerReportStatus(null);
    setIsSwimmerModalOpen(true);
  }

  function getDominantSectorForDay(hourlyArr, beachKey) {
    const list = Array.isArray(hourlyArr) ? hourlyArr : [];
    const daytime = list.filter(h => {
      const hr = parseInt(String(h.time || '').split(':')[0], 10);
      return !isNaN(hr) && hr >= 7 && hr <= 20;
    });
    const sample = daytime.length > 0 ? daytime : list;
    const counts = {};
    sample.forEach(h => {
      const wSpd = h.windS === '-' || h.windS === undefined ? 6.5 : Number(h.windS);
      const tAir = h.airTemp === '-' || h.airTemp === undefined ? 20 : Number(h.airTemp);
      const wDir = h.windDir === '-' ? null : h.windDir;
      const secId = getSectorKeyForHour(beachKey, h.swellDir, wDir, wSpd, tAir).replace(/_(suave|fuerte)$/, '');
      counts[secId] = (counts[secId] || 0) + 1;
    });
    let bestSec = 'levante';
    let maxC = -1;
    Object.keys(counts).forEach(k => {
      if (counts[k] > maxC) {
        maxC = counts[k];
        bestSec = k;
      }
    });
    return getSectorCalibrationMeta(beachKey, bestSec);
  }

  // Dynamic Sector Satellite Bias Factor (F_sesgo = Boya Real / Satélite Promedio)
  function getSectorSesgoFactor(beachKey, isLevante) {
    const sectorKey = isLevante ? 'levante' : 'poniente';
    const storageKey = `${beachKey}_${sectorKey}`;

    if (adminManualSesgoFactors && adminManualSesgoFactors[storageKey] !== undefined && adminManualSesgoFactors[storageKey] !== null) {
      return parseFloat(adminManualSesgoFactors[storageKey]);
    }

    const buoyRealH = latestBuoyHeight ? parseFloat(latestBuoyHeight) : null;
    if (buoyRealH !== null && buoyRealH > 0) {
      return buoyRealH / 0.24;
    }
    return 1.0;
  }

  useEffect(() => {
    const anyOverlayOpen = isBeachDropdownOpen || showPuertosIframe || isModalOpen || isAdminModalOpen || isSwimmerModalOpen || isPushModalOpen || isOpportunitiesModalOpen;
    if (!anyOverlayOpen) return;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (isBeachDropdownOpen) { setIsBeachDropdownOpen(false); return; }
      if (showPuertosIframe) { setShowPuertosIframe(false); return; }
      if (isPushModalOpen) { setIsPushModalOpen(false); return; }
      if (isOpportunitiesModalOpen) { setIsOpportunitiesModalOpen(false); return; }
      if (isSwimmerModalOpen) { setIsSwimmerModalOpen(false); return; }
      if (isAdminModalOpen) { setIsAdminModalOpen(false); return; }
      if (isModalOpen) { setIsModalOpen(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isBeachDropdownOpen, showPuertosIframe, isModalOpen, isAdminModalOpen, isSwimmerModalOpen, isPushModalOpen, isOpportunitiesModalOpen]);

  useEffect(() => {
    let cancelled = false;
    const effectController = new AbortController();
    const beachChanged = prevBeachRef.current !== selectedBeach;
    prevBeachRef.current = selectedBeach;

    const fetchRealData = async () => {
      setIsLoading(true);
      setErrorDetails(null);
      setIsClimateDown(false);
      setHasRequestedAi(false);
      setExpertAdvice("");
      if (beachChanged && !pendingJumpDayRef.current) {
        setSelectedDay(1);
      }
      setCurrentNowData(null);
      
      const beach = BEACHES[selectedBeach];
      
      // Temperatura real de la boya calculada localmente (sin depender de la ISO fecha)
      const buoyReport = calibrationHistory.find(item => {
        return parseBoyaTemp(item.boyaTemp) !== null;
      });
      const buoyTempForToday = buoyReport ? parseBoyaTemp(buoyReport.boyaTemp) : null;
      
      let marineJson = null;
      let weatherJson = null;
      let localClimateDown = false;

      const fetchWithTimeout = async (url, ms = 10000) => {
        const controller = new AbortController();
        const onParentAbort = () => controller.abort();
        if (effectController.signal.aborted) {
          controller.abort();
        } else {
          effectController.signal.addEventListener('abort', onParentAbort, { once: true });
        }
        const timeoutId = setTimeout(() => controller.abort(), ms);
        try {
          const response = await fetch(url, { signal: controller.signal });
          clearTimeout(timeoutId);
          effectController.signal.removeEventListener('abort', onParentAbort);
          
          if (!response.ok) {
             const errData = await response.json().catch(() => ({}));
             throw new Error(errData.reason || `Error HTTP ${response.status}`);
          }
          return await response.json();
          
        } catch (e) {
          clearTimeout(timeoutId);
          effectController.signal.removeEventListener('abort', onParentAbort);
          if (cancelled || effectController.signal.aborted) throw new Error('CANCELLED');
          if (e.name === 'AbortError') throw new Error('Timeout (>10s)');
          if (e.message.includes('Failed to fetch') || e.message.includes('NetworkError')) throw new Error('Conexión bloqueada.');
          throw e; 
        }
      };

      // 1 y 2. SATÉLITE CLIMA + MARINO EN PARALELO (reduce latencia a la mitad y evita race conditions)
      const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${beach.lat}&longitude=${beach.lon}&hourly=temperature_2m,apparent_temperature,dew_point_2m,relative_humidity_2m,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation_probability,precipitation,weather_code,uv_index,cloud_cover,visibility,cape&timezone=Europe%2FMadrid&past_days=2&forecast_days=7`;
      const marineUrl = `https://marine-api.open-meteo.com/v1/marine?latitude=${beach.lat}&longitude=${beach.lon}&hourly=wave_height,wave_period,wave_direction,sea_surface_temperature,sea_level_height_msl,ocean_current_velocity,ocean_current_direction&models=best_match&timezone=Europe%2FMadrid&past_days=14&forecast_days=7`;

      const [weatherSettled, marineSettled] = await Promise.allSettled([
        fetchWithTimeout(weatherUrl),
        fetchWithTimeout(marineUrl)
      ]);
      if (cancelled) return;

      if (weatherSettled.status === 'fulfilled') {
        weatherJson = weatherSettled.value;
        setRawWeatherData(weatherJson);
      } else {
        console.warn("Satélite de clima caído. Activando auto-rescate.", weatherSettled.reason);
        localClimateDown = true;
        setIsClimateDown(true);
      }

      if (marineSettled.status === 'fulfilled') {
        marineJson = marineSettled.value;
        setRawMarineData(marineJson);
      } else {
        setErrorDetails({ general: `El satélite marino no responde: ${marineSettled.reason?.message || 'Error de red'}` });
        setIsLoading(false);
        return;
      }

      // 3. PROCESAMOS LOS DATOS
      try {
        const daysProcessed = []; 
        // HITO 51: 5 días de previsión (Hoy + 4 días hacia delante) + 1 día histórico (Ayer)
        const dayOffsets = [-1, 0, 1, 2, 3, 4];
        const dayPrefixes = dayOffsets.map(off => {
          if (off === -1) return "Ayer";
          if (off === 0) return "Hoy";
          if (off === 1) return "Mañana";
          if (off === 2) return "Pasado";
          const d = new Date();
          d.setDate(d.getDate() + off);
          const weekday = d.toLocaleDateString('es-ES', { weekday: 'long' });
          return weekday.charAt(0).toUpperCase() + weekday.slice(1);
        });
        
        let tempCurrentNow = null;
        const currentSystemHour = new Date().getHours();

        // 3.1 CÁLCULO DE INERCIA DE PONIENTE (Afloramiento de Bolsas de Agua Fría a 200m)
        let recentPonienteHours = 0;
        if (!localClimateDown && weatherJson?.hourly?.wind_direction_10m) {
          // Analizar las 48 horas de histórico previo en la consulta (índices 0 a 47)
          for (let k = 0; k < 48; k++) {
            const wDir = weatherJson.hourly.wind_direction_10m[k];
            const wSpd = weatherJson.hourly.wind_speed_10m[k] || 0;
            if (wDir !== undefined && wDir >= 200 && wDir <= 340 && wSpd >= 8) {
              recentPonienteHours++;
            }
          }
        }
        const hasUpwellingMemory = recentPonienteHours >= 6; // 6+ horas de poniente reciente
        const upwellingOffset = hasUpwellingMemory ? 3.5 : 0; // Descuento de 3.5°C por bolsas frías de afloramiento, o 0°C en días de mar calmo/templado sin poniente

        // Comprobar si algún nadador o admin reportó agua fría recientemente en la comunidad
        const recentColdWaterReport = calibrationHistory.find(log => {
          if (!log.sensaciones && !log.notasCalibracion) return false;
          const textSens = (log.sensaciones || "").toLowerCase();
          const textNotes = (log.notasCalibracion || "").toLowerCase();
          return textSens.includes('fría') || textSens.includes('fria') || textNotes.includes('fría') || textNotes.includes('fria');
        });

        for (let d = 0; d < dayOffsets.length; d++) {
          const offset = dayOffsets[d];
          
          const weatherBaseIndex = (offset + 2) * 24; 
          const marineBaseIndex = (offset + 14) * 24; 
          const startIndex = weatherBaseIndex + 6;
          const endIndex = weatherBaseIndex + 21;

          // ----- CÁLCULO DE TEMPERATURA DEL AGUA (Predicción + Boya Real) -----
          const noonIndex = marineBaseIndex + 12;
          const sstNoon = marineJson?.hourly?.sea_surface_temperature?.[noonIndex];
          const predictedWaterTemp =
            sstNoon !== undefined && sstNoon !== null && !Number.isNaN(Number(sstNoon))
              ? Math.round(Number(sstNoon) * 10) / 10
              : 21.5;

          let waterTemp = predictedWaterTemp;

          // ----- CÁLCULO DE CALIDAD DEL AGUA (Memoria de 48h de Depuración + Textos Prudentes) -----
          let rainSum = 0;
          if (!localClimateDown && weatherJson?.hourly?.precipitation) {
              // Ventana de 48 horas hacia atrás desde este día para memoria de depuración marina
              for (let k = Math.max(0, weatherBaseIndex - 48); k <= weatherBaseIndex + 21; k++) {
                  if (k >= 0 && k < weatherJson.hourly.precipitation.length) {
                      rainSum += weatherJson.hourly.precipitation[k] || 0;
                  }
              }
          }
          
          let wqStatus = "Presumiblemente Limpia";
          let wqColor = "text-blue-600";
          let wqBg = "bg-blue-50 border-blue-100";
          let wqDesc = `Sin lluvias fuertes recientes (${rainSum.toFixed(1)}mm).`;

          if (localClimateDown) {
              wqStatus = "Desconocida";
              wqColor = "text-slate-500";
              wqBg = "bg-slate-100 border-slate-200";
              wqDesc = "Satélite desconectado.";
          } else if (rainSum >= 2.0) {
              wqStatus = "Riesgo Alto / Posibilidad Aliviaderos";
              wqColor = "text-red-600 font-bold";
              wqBg = "bg-red-50 border-red-200";
              wqDesc = `Arrastre fluvial activo, posibilidad de aliviaderos abiertos y de contaminación de aguas en ${beach.name.split(',')[0]} (Lluvia 48h: ${rainSum.toFixed(1)}mm).`;
          } else if (rainSum >= 0.5) {
              wqStatus = "Precaución / Posible Arrastre";
              wqColor = "text-amber-600 font-bold";
              wqBg = "bg-amber-50 border-amber-200";
              wqDesc = `Posibilidad de turbidez por arrastre fluvial ligero (${rainSum.toFixed(1)}mm en 48h).`;
          }

          // ----- DETECCION DE MAREAS DEL DIA (24 HORAS DE ESTE OFFSET) -----
          let dayTides = [];
          for (let hourOffset = 0; hourOffset < 24; hourOffset++) {
            const idx = marineBaseIndex + hourOffset;
            const val = marineJson?.hourly?.sea_level_height_msl?.[idx];
            const valNum = val !== undefined && val !== null ? Number(val) : 0.0;
            dayTides.push({ time: `${hourOffset.toString().padStart(2, '0')}:00`, height: valNum });
          }

          let detectedTides = [];
          for (let j = 0; j < 24; j++) {
            const curr = dayTides[j].height;
            const prevRaw = marineJson?.hourly?.sea_level_height_msl?.[marineBaseIndex - 1];
            const nextRaw = marineJson?.hourly?.sea_level_height_msl?.[marineBaseIndex + 24];
            const prev = j > 0 ? dayTides[j - 1].height : (prevRaw !== undefined && prevRaw !== null ? Number(prevRaw) : curr);
            const next = j < 23 ? dayTides[j + 1].height : (nextRaw !== undefined && nextRaw !== null ? Number(nextRaw) : curr);

            const isPeak = curr >= prev && curr >= next && (curr > prev || curr > next);
            const isTrough = curr <= prev && curr <= next && (curr < prev || curr < next);

            if (isPeak) {
              const duplicate = detectedTides.find(t => t.type === 'Pleamar' && Math.abs(parseInt(t.time.split(':')[0]) - j) <= 2);
              if (!duplicate) {
                detectedTides.push({ type: 'Pleamar', time: dayTides[j].time, height: curr });
              }
            } else if (isTrough) {
              const duplicate = detectedTides.find(t => t.type === 'Bajamar' && Math.abs(parseInt(t.time.split(':')[0]) - j) <= 2);
              if (!duplicate) {
                detectedTides.push({ type: 'Bajamar', time: dayTides[j].time, height: curr });
              }
            }
          }

          let tideState = null;
          if (offset === 0) {
            const currTideRaw = marineJson?.hourly?.sea_level_height_msl?.[marineBaseIndex + currentSystemHour];
            const nextTideRaw = marineJson?.hourly?.sea_level_height_msl?.[marineBaseIndex + currentSystemHour + 1];
            const currentHourVal = (currTideRaw !== undefined && currTideRaw !== null) ? Number(currTideRaw) : 0;
            const nextHourVal = (nextTideRaw !== undefined && nextTideRaw !== null) ? Number(nextTideRaw) : currentHourVal;
            const diff = nextHourVal - currentHourVal;
            if (diff > 0.01) {
              tideState = "Subiendo (Llenante) 📈";
            } else if (diff < -0.01) {
              tideState = "Bajando (Vaciante) 📉";
            } else {
              tideState = "Marea Parada (Estacionaria) ⏸️";
            }

            // Sincronización automática de telemetría de boya (06:00 a 21:00) blindada con try/catch
            if (currentSystemHour >= 6 && currentSystemHour <= 21) {
              try {
                const syncKey = `openwater_telem_synced_${currentSystemHour}_${selectedBeach}`;
                if (typeof window !== 'undefined' && !sessionStorage.getItem(syncKey)) {
                  const curMarineI = marineBaseIndex + currentSystemHour;
                  const curSatH = marineJson?.hourly?.wave_height_marine_best_match?.[curMarineI] ?? marineJson?.hourly?.wave_height?.[curMarineI];
                  const curSatDir = marineJson?.hourly?.wave_direction?.[curMarineI];
                  const curWindSpd = weatherJson?.hourly?.wind_speed_10m?.[weatherBaseIndex + currentSystemHour];
                  const curWindDir = weatherJson?.hourly?.wind_direction_10m?.[weatherBaseIndex + currentSystemHour];
                  const bH = latestBuoyHeight ? parseFloat(latestBuoyHeight) : null;
                  
                  if (curSatH && bH) {
                    sessionStorage.setItem(syncKey, 'true');
                  const fSesgoVal = (bH / curSatH).toFixed(2);
                  const telemPayload = {
                    action: 'registrar_telemetria',
                    fechaHora: new Date().toLocaleString('es-ES'),
                    playaSector: `${selectedBeach}_${(curSatDir >= 45 && curSatDir <= 165) ? 'levante' : 'poniente'}`,
                    prevOlaSat: curSatH,
                    prevDirOlaSat: curSatDir || '',
                    prevVientoKnots: curWindSpd ? Math.round(curWindSpd / 1.852) : '',
                    prevVientoDir: curWindDir || '',
                    boyaOlaReal: bH,
                    boyaDirOlaReal: latestBuoyDir || '',
                    boyaVientoKnots: '',
                    boyaVientoDir: '',
                    orillaOlaNadador: '',
                    fSesgo: fSesgoVal,
                    fRefraccion: '',
                    fCombinado: ''
                  };
                  try {
                    fetch(WEBHOOK_URL, {
                      method: 'POST',
                      mode: 'no-cors',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(telemPayload)
                    }).catch(() => {});
                  } catch(e) {}
                }
              }
              } catch (storageErr) {}
            }
          }
          
          const dailyMaxSeaLevel = Math.max(...dayTides.map(t => t.height));

          let translatedHourlyData = [];
          let totalScore = 0;
          let maxScore = -1;
          let minScore = 101;
          let bestHourTime = "";
          let worstHourTime = "";
          
          let eastWindCount = 0;
          let maxEastWind = 0;
          let validHoursCount = 0;
          let hasStormRiskToday = false;
          // 🚀 MOTOR DOBLE DESACOPLADO: Factor de Sesgo del Satélite (F_sesgo) & Factor de Refracción (F_refraccion)
          let todaySatHeights = [];
          const todayBaseStart = marineBaseIndex + 6;
          const todayBaseEnd = marineBaseIndex + 21;
          for (let k = todayBaseStart; k <= todayBaseEnd; k++) {
            const rawH = marineJson?.hourly?.wave_height_marine_best_match?.[k] ?? marineJson?.hourly?.wave_height?.[k];
            if (rawH != null) {
              todaySatHeights.push(Number(rawH));
            }
          }
          const avgTodaySatH = todaySatHeights.length > 0
            ? (todaySatHeights.reduce((a, b) => a + b, 0) / todaySatHeights.length)
            : 0.24;

          const buoyRealH = latestBuoyHeight ? parseFloat(latestBuoyHeight) : null;
          
          // Factor de Sesgo del Satélite (F_sesgo = Boya Real Física / Satélite Promedio)
          let fSesgo = 1.0;
          if (buoyRealH !== null && buoyRealH > 0 && avgTodaySatH > 0) {
            fSesgo = buoyRealH / avgTodaySatH;
          }

          const waveArr = marineJson?.hourly?.wave_height_marine_best_match || marineJson?.hourly?.wave_height;

          for (let i = startIndex; i <= endIndex; i++) {
            if (!waveArr) break;
            const marineI = marineBaseIndex + (i % 24);
            if (marineI >= waveArr.length) break;

            const waveHeightStr = waveArr[marineI];
            const waveHeight = waveHeightStr !== null && waveHeightStr !== undefined ? Number(waveHeightStr) : 0.1;
            const period = marineJson.hourly?.wave_period?.[marineI] || 4;
            const waveDir = marineJson.hourly?.wave_direction?.[marineI];
            
            const displayHour = i % 24;
            const hourSeaLevel = marineJson?.hourly?.sea_level_height_msl?.[marineI] !== undefined ? Number(marineJson.hourly.sea_level_height_msl[marineI]) : 0.0;
            const isHighTideHour = hourSeaLevel >= (dailyMaxSeaLevel - 0.08);
            const windKmh = localClimateDown ? 0 : (weatherJson?.hourly?.wind_speed_10m?.[i] || 0);
            const rawWindKnots = localClimateDown ? null : Math.round(windKmh / 1.852);
            const rawGustKnots = localClimateDown ? null : Math.round((weatherJson?.hourly?.wind_gusts_10m?.[i] || 0) / 1.852);
            let windKnots = rawWindKnots !== null ? rawWindKnots : 0;
            let gustKnots = rawGustKnots !== null ? rawGustKnots : 0;
            const windDir = localClimateDown ? 0 : (weatherJson?.hourly?.wind_direction_10m?.[i] || 0);
            const cloudCover = localClimateDown ? "-" : (weatherJson?.hourly?.cloud_cover?.[i] || 0);
            const wCode = localClimateDown ? 0 : (weatherJson?.hourly?.weather_code?.[i] || 0);
            const visibility = localClimateDown ? 10000 : (weatherJson?.hourly?.visibility?.[i] || 10000);
            const rainMm = localClimateDown ? 0 : (weatherJson?.hourly?.precipitation?.[i] || 0);
            const rainProb = localClimateDown ? "-" : (weatherJson?.hourly?.precipitation_probability?.[i] || 0);
            const dewPoint = localClimateDown ? 0 : (weatherJson?.hourly?.dew_point_2m?.[i] || 0);
            
            // Regla: Multiplicador Térmico Universal Dinámico por Eje de Costa (Hito 33)
            if (!localClimateDown) {
                const bDef = BEACH_COASTAL_DEFS[selectedBeach] || BEACH_COASTAL_DEFS.misericordia;
                const maxThermalAngle = bDef.ejeCostaInicio || (bDef.facing + 90);
                const isNoonWindow = displayHour >= 12 && displayHour <= 18;
                const isThermalWindWindow = windDir >= 170 && windDir <= maxThermalAngle;
                if (isNoonWindow && isThermalWindWindow) {
                    windKnots += 10;
                    gustKnots += 10;
                }
            }

            // Detección de tormenta eléctrica
            const isThunderstorm = (wCode === 95 || wCode === 96 || wCode === 99);
            if (isThunderstorm) hasStormRiskToday = true;

            // Ola Satélite de cada hora multiplicada por el Factor Activo del Sector (F_orilla)
            let effectiveWaveHeight = waveHeight;
            let localRule = null;
            let ruleColor = "";

            // Dynamic Scale Factor por 5 Sectores (F_orilla): si el satélite de clima cae o falta viento, pasa null para usar waveDir
            const hourAirTemp = localClimateDown ? 26 : (weatherJson?.hourly?.temperature_2m?.[i] ?? 26);
            const hourApparentTemp = localClimateDown ? hourAirTemp : (weatherJson?.hourly?.apparent_temperature?.[i] ?? hourAirTemp);
            const effectiveWindDirForSector = localClimateDown ? null : (weatherJson?.hourly?.wind_direction_10m?.[i] ?? null);
            const scaleFactor = getBoyaScaleFactor(selectedBeach, waveDir, effectiveWindDirForSector, windKnots, hourAirTemp);
            
            // La clasificación del sector y el factor de escala aplicado dependen 100% EXCLUSIVAMENTE de la dirección real de la ola (waveDir)
            if ((selectedBeach === 'malagueta' || selectedBeach === 'pedregalejo') && waveDir >= 200 && waveDir <= 300) {
                effectiveWaveHeight = waveHeight * scaleFactor;
                localRule = "Escudo Activo";
                ruleColor = "text-indigo-500";
            } else {
                effectiveWaveHeight = waveHeight * scaleFactor;
            }
            
            // HITO 41 / HITO 52.2: Cálculo Vectorial de Deriva Litoral Oblicua + Confianza
            const oceanCurrVel = marineJson?.hourly?.ocean_current_velocity?.[marineI];
            const oceanCurrDir = marineJson?.hourly?.ocean_current_direction?.[marineI];
            const longshoreDrift = calculateLongshoreDrift(effectiveWaveHeight, waveDir, windKnots, windDir, oceanCurrVel, oceanCurrDir, beach.facing, period);

            let driftInfo = { 
              icon: longshoreDrift.arrowIcon, 
              color: longshoreDrift.statusColor, 
              short: longshoreDrift.directionText,
              velKts: longshoreDrift.velocityKts,
              velKmh: longshoreDrift.velocityKmh,
              netLateralKts: longshoreDrift.netLateralKts,
              nivel: longshoreDrift.nivel,
              tactica: longshoreDrift.tacticaNado,
              confidence: longshoreDrift.confidence,
              confidenceIcon: longshoreDrift.confidenceIcon,
              confidenceBadge: longshoreDrift.confidenceBadge,
              confidenceReason: longshoreDrift.confidenceReason,
              components: longshoreDrift.components
            };

            const isLevanteMar = waveDir !== undefined && waveDir !== null && waveDir >= 60 && waveDir <= 120;
            const isPedregalejo = selectedBeach === 'pedregalejo';

            const dynEmbudoMinHs = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['embudo_min_hs'] || cloudConfigAlertas['EMBUDO_MIN_HS'])))
              ? Number(cloudConfigAlertas['embudo_min_hs'] || cloudConfigAlertas['EMBUDO_MIN_HS']) : 0.30;

            if (isPedregalejo && isLevanteMar && effectiveWaveHeight >= dynEmbudoMinHs) {
                driftInfo = {
                  icon: "⬅️",
                  color: "text-red-600 font-bold bg-red-50 border-red-200",
                  short: "Embudo: Fuengirola",
                  velKts: longshoreDrift.velocityKts,
                  velKmh: longshoreDrift.velocityKmh,
                  netLateralKts: -Math.abs(longshoreDrift.netLateralKts || 0.6),
                  nivel: "Fuerte",
                  tactica: "Efecto embudo entre espigones hacia Fuengirola. Sal primero hacia El Rincón (en contra).",
                  confidence: "Alta",
                  confidenceIcon: "🟢",
                  confidenceBadge: "bg-emerald-50 text-emerald-700 border-emerald-200",
                  confidenceReason: "Patrón local verificado (Levante en Pedregalejo)"
                };
                localRule = "Efecto Embudo: Alta resistencia";
                ruleColor = "text-red-700 font-bold bg-red-100 border border-red-300 shadow-sm";
            }
            
            if (!localClimateDown && windDir > 45 && windDir < 135) {
                eastWindCount++;
                if (windKnots > maxEastWind) maxEastWind = windKnots;
            }

            // Traductor visual de nubosidad y clima humanizado (Hito 51)
            const weatherMeta = localClimateDown ? { icon: "-", text: "Dato no disp.", color: "text-slate-400" } : getWeatherMeta(wCode, cloudCover, rainMm);
            const skyIcon = weatherMeta.icon;
            const windComfort = getBeachWindComfort(windKnots, gustKnots);

            const energyCoef = getDynamicWaveEnergyCoefficient(waveDir, period);
            const waveEnergy = Math.round(Math.pow(effectiveWaveHeight, 2) * period * energyCoef);
            
            // HITO 52.2: Evaluación física de Resaca (Altura + Periodo Tp + Energía Kj + Entrada Frontal ±20°)
            const waveFacingDelta = (waveDir !== undefined && waveDir !== null && !isNaN(Number(waveDir)))
              ? Math.abs((((Number(waveDir) - (beach.facing || 115)) % 360) + 540) % 360 - 180)
              : 90;
            const isFrontalWave = waveFacingDelta <= 20;

            let ripRisk = "Nulo";
            let ripColor = "text-slate-400 font-medium";
            if (
              effectiveWaveHeight >= 0.85 ||
              (effectiveWaveHeight >= 0.65 && period >= 5.5) ||
              waveEnergy >= 25 ||
              (isFrontalWave && waveEnergy >= 20)
            ) {
              ripRisk = "Alta";
              ripColor = "text-red-600 font-bold bg-red-50 px-2 py-0.5 rounded";
            } else if (
              effectiveWaveHeight >= 0.50 ||
              (effectiveWaveHeight >= 0.40 && period >= 5.0) ||
              waveEnergy >= 12
            ) {
              ripRisk = "Media";
              ripColor = "text-amber-600 font-bold bg-amber-50 px-2 py-0.5 rounded";
            } else if (
              effectiveWaveHeight >= 0.25 ||
              (effectiveWaveHeight >= 0.20 && period >= 5.0) ||
              waveEnergy >= 4
            ) {
              ripRisk = "Baja";
              ripColor = "text-blue-600 font-medium";
            }

            let hourScore = 100;
            
            if (effectiveWaveHeight > 0.2) hourScore -= (effectiveWaveHeight * 20);
            if (effectiveWaveHeight > 0.6) hourScore -= (Math.pow(effectiveWaveHeight, 2) * 25); 
            if (period < 4.5 && effectiveWaveHeight > 0.5) hourScore -= 15;
            if (period < 3.5 && effectiveWaveHeight > 0.6) hourScore -= 25;

            // Umbrales dinámicos de alerta (desde CONFIG_ALERTAS_REGLAS con fallback seguro)
            const dynFalsaCalmaMinHs = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['falsa_calma_hs_min'] || cloudConfigAlertas['FALSA_CALMA_MIN_HS'])))
              ? Number(cloudConfigAlertas['falsa_calma_hs_min'] || cloudConfigAlertas['FALSA_CALMA_MIN_HS']) : 0.20;
            const dynTaroDeltaT = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['taro_delta_t'] || cloudConfigAlertas['TARO_DELTAT'])))
              ? Number(cloudConfigAlertas['taro_delta_t'] || cloudConfigAlertas['TARO_DELTAT']) : 2.5;
            const dynTaroHum = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['taro_humidity_min'] || cloudConfigAlertas['TARO_HUMIDITY'])))
              ? Number(cloudConfigAlertas['taro_humidity_min'] || cloudConfigAlertas['TARO_HUMIDITY']) : 75;
            const dynCapeMin = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['cape_min'] || cloudConfigAlertas['CAPE_MIN'])))
              ? Number(cloudConfigAlertas['cape_min'] || cloudConfigAlertas['CAPE_MIN']) : 1200;
            const dynWindTerral = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['wind_terral_min'] || cloudConfigAlertas['WIND_TERRAL_MIN'])))
              ? Number(cloudConfigAlertas['wind_terral_min'] || cloudConfigAlertas['WIND_TERRAL_MIN']) : 15;
            const dynWindLavadora = (cloudConfigAlertas && !isNaN(Number(cloudConfigAlertas['wind_lavadora_min'] || cloudConfigAlertas['WIND_LAVADORA_MIN'])))
              ? Number(cloudConfigAlertas['wind_lavadora_min'] || cloudConfigAlertas['WIND_LAVADORA_MIN']) : 12;

            // Regla: La Trampa del Levante (v10.x - Calibrada en Hito 19 / Dinámica en Hito 21)
            // Excluir olas < dynFalsaCalmaMinHs (baño plácido real); exigir Tp > 4.0s y viento suave < 8kt de Levante
            const isLevanteComponent = (waveDir >= 60 && waveDir <= 120) || (!localClimateDown && windDir >= 60 && windDir <= 120);
            const isCalmSurface = localClimateDown ? true : windKnots < 8;
            const hasUnderlyingSwell = period > 4.0 && effectiveWaveHeight >= dynFalsaCalmaMinHs && effectiveWaveHeight < 0.50;

            if (isLevanteComponent && isCalmSurface && hasUnderlyingSwell) {
                hourScore = Math.max(0, hourScore - 10);
                if (!localRule || localRule === "Escudo Activo" || localRule === "Magón") {
                    localRule = "Falsa Calma: Corriente de Fondo";
                    ruleColor = "text-amber-600 bg-amber-50 border border-amber-200 shadow-sm";
                }
            }
            
            function getKnotsForIndex(idx) {
              if (idx < 0 || !weatherJson?.hourly?.wind_speed_10m || idx >= weatherJson.hourly.wind_speed_10m.length) return windKnots;
              const kmh = weatherJson.hourly.wind_speed_10m[idx] || 0;
              let knots = Math.round(kmh / 1.852);
              const hNum = idx % 24;
              const hDir = weatherJson?.hourly?.wind_direction_10m?.[idx] || 0;
              const bDef = BEACH_COASTAL_DEFS[selectedBeach] || BEACH_COASTAL_DEFS.misericordia;
              const maxThermalAngle = bDef.ejeCostaInicio || (bDef.facing + 90);
              if (hNum >= 12 && hNum <= 18 && hDir >= 170 && hDir <= maxThermalAngle) {
                knots += 10;
              }
              return knots;
            }

            const prevKnots = getKnotsForIndex(i - 1);
            const currKnots = windKnots;
            const nextKnots = getKnotsForIndex(i + 1);
            const avg3hWindKnots = (prevKnots + currKnots + nextKnots) / 3.0;

            if (!localClimateDown) {
                // Viento genérico con suavizado por inercia de 3 horas (Hito 30)
                if (avg3hWindKnots > 8) {
                    hourScore -= Math.round((avg3hWindKnots - 8) * 3.5);
                }
                
                // Rachas penalizan extra
                if (gustKnots > 15) {
                    hourScore -= ((gustKnots - 15) * 2);
                }
                
                // MAGÓN (Estrictamente limitado a olas <=0.5m limpias, sin alertas previas graves ni rachas fuertes)
                if (effectiveWaveHeight >= 0.4 && effectiveWaveHeight <= 0.5 && windKnots < 8 && avg3hWindKnots <= 8 && gustKnots <= 15 && period > 5.5 && ripRisk !== 'Alta' && (!localRule || localRule === "Escudo Activo")) {
                    hourScore = 100 - (effectiveWaveHeight * 10); 
                    localRule = "Magón";
                    ruleColor = "text-emerald-600";
                }

                // Lavadora
                const isPoniente = windDir > 202.5 && windDir <= 292.5;
                if (isPoniente && displayHour >= 12 && displayHour <= 18 && avg3hWindKnots > dynWindLavadora) {
                    hourScore -= 25;
                    localRule = "Lavadora";
                    ruleColor = "text-amber-600";
                }

                // Riesgo Deriva Terral
                const isNorte = windDir > 315 || windDir <= 45;
                if (isNorte && windKnots > dynWindTerral) {
                    hourScore -= 25;
                    localRule = "Riesgo Deriva";
                    ruleColor = "text-red-600";
                }

                // Regla: Batalla Térmica en Misericordia (v9.5)
                const isWestOrNorthWestWind = windDir >= 247.5 && windDir <= 337.5;
                const isNoonWindow = displayHour >= 12 && displayHour <= 18;
                const isMisericordia = selectedBeach === 'misericordia';
                if (isMisericordia && isNoonWindow && isWestOrNorthWestWind && windKnots < 15) {
                    if (!localRule || localRule === "Escudo Activo" || localRule === "Magón") {
                        localRule = "Batalla Térmica ⚔️";
                        ruleColor = "text-yellow-800 bg-yellow-100 border border-yellow-300 shadow-sm";
                    }
                }

                // Regla: Incomodidad por Viento Sostenido (Hito 30/32 - Suavizado Progresivo 3h Universal)
                if (avg3hWindKnots >= 10) {
                    if (avg3hWindKnots > 12) {
                        // Sostenido >12kt: Mar Picado Real
                        const maxAllowedScore = Math.max(35, Math.round(75 - (avg3hWindKnots - 12) * 5));
                        if (hourScore > maxAllowedScore) hourScore = maxAllowedScore;
                        if (!localRule || localRule === "Escudo Activo" || localRule === "Magón" || localRule === "Batalla Térmica ⚔️" || localRule === "Falsa Calma: Corriente de Fondo") {
                            localRule = "Mar Picado / Incómodo";
                            ruleColor = "text-amber-800 bg-amber-100 border border-amber-300 font-bold shadow-sm";
                        }
                    } else {
                        // Sostenido 10kt - 12kt: Brisa Sostenida / Rizado Suave (Transición Amarilla)
                        const maxAllowedScore = Math.round(88 - (avg3hWindKnots - 10) * 6);
                        if (hourScore > maxAllowedScore) hourScore = maxAllowedScore;
                        if (!localRule || localRule === "Escudo Activo" || localRule === "Magón") {
                            localRule = "Brisa Sostenida / Mar Rizado";
                            ruleColor = "text-amber-700 bg-amber-50 border border-amber-200 shadow-sm";
                        }
                    }
                }
            }

            // EL MURO DE LA ROMPIENTE (Olas > 0.5m son muy incómodas/peligrosas para entrar al agua)
            if (effectiveWaveHeight > 0.5) {
                let rompientePenalty = 15;
                if (isHighTideHour) {
                    rompientePenalty = 25; // Penalización extra por rompiente en orilla inclinada durante Pleamar
                    if (!localRule || localRule === "Rompiente Dura") {
                        localRule = "Rompiente Dura (Pleamar) ⚠️";
                        ruleColor = "text-orange-800 font-bold bg-orange-100 border border-orange-300 shadow-sm animate-pulse";
                    }
                } else {
                    if (!localRule || localRule === "Magón" || localRule === "Escudo Activo" || localRule === "Batalla Térmica ⚔️" || localRule === "Falsa Calma: Corriente de Fondo" || localRule === "Mar Picado / Incómodo") {
                        localRule = "Rompiente Dura";
                        ruleColor = "text-orange-700 font-bold bg-orange-100 border border-orange-300 shadow-sm";
                    }
                }
                hourScore -= rompientePenalty;
                if (hourScore > 50) hourScore = 50; // Muro estricto: nunca pasa de 50
            }

            // HACHAZO POR RESACA ALTA (Freno de Emergencia vital)
            if (ripRisk === "Alta") {
                let resacaPenalty = 30;
                if (isHighTideHour) {
                    resacaPenalty = 40; // Mayor peligro de succión por resaca a marea llena
                    if (!localRule || localRule === "Resaca Fuerte") {
                        localRule = "Resaca Fuerte (Pleamar) 🚨";
                        ruleColor = "text-red-700 font-black bg-red-100 border border-red-300 shadow-sm";
                    }
                } else {
                    if (!localRule || localRule === "Magón" || localRule === "Escudo Activo" || localRule === "Batalla Térmica ⚔️" || localRule === "Falsa Calma: Corriente de Fondo" || localRule === "Mar Picado / Incómodo" || localRule === "Rompiente Dura" || localRule === "Efecto Embudo: Alta resistencia") {
                        localRule = "Resaca Fuerte";
                        ruleColor = "text-red-600 font-bold bg-red-50 border border-red-200 shadow-sm";
                    }
                }
                hourScore -= resacaPenalty;
                if (hourScore > 50) hourScore = 50; // Cap estricto a 50 (Peligro)
            }

            // DETECCION DE TARÓ MARÍTIMO vs NIEBLA DE SATURACIÓN CON LLOVIZNA (Hito 38)
            let taroRisk = "Ninguno";
            let isSaturatedFogDrizzle = false;
            
            // Calculamos la temperatura efectiva del agua en la franja marina (200m) aplicando el descuento por inercia de poniente
            let taroEffectiveWaterTemp = waterTemp - upwellingOffset;
            
            if (offset === 0) {
              if (recentColdWaterReport) {
                // Si la comunidad o el admin reportó agua fría, forzamos la masa fría en orilla (~18.5°C)
                taroEffectiveWaterTemp = Math.min(taroEffectiveWaterTemp, 18.5);
              } else if (buoyTempForToday !== null && !isNaN(buoyTempForToday)) {
                // Con boya activa, descontamos el gradiente térmico de la franja costera
                taroEffectiveWaterTemp = buoyTempForToday - upwellingOffset;
              }
            }

            if (!localClimateDown && dewPoint !== undefined && taroEffectiveWaterTemp !== undefined) {
              const deltaT = dewPoint - taroEffectiveWaterTemp;
              const deltaDewAir = Math.abs((hourAirTemp || 20) - dewPoint);
              const isSeaBreezeWind = windDir >= 80 && windDir <= 220; // Vientos de componente marítima (Levante, Sur, Sudeste)
              const isLandOrCalmWind = windDir >= 250 || windDir <= 40 || windKnots <= 5; // Viento de tierra o calma chicha
              const isGentleWind = windKnots >= 3 && windKnots <= 12; // Viento suave que empuja pero no dispersa la niebla
              const humidity = weatherJson?.hourly?.relative_humidity_2m?.[i] || 0;
              const vis = visibility !== undefined ? visibility : 10000;
              const isEarlyMorning = displayHour >= 5 && displayHour <= 10;

              const isFogOrDrizzleCode = (wCode === 45 || wCode === 48 || (wCode >= 51 && wCode <= 57));

              // CASO A (Hito 38 / afinado 53.8): NIEBLA SATURADA DE RADIACIÓN / LLOVIZNA EN ORILLA ("Calabobos")
              // Exige evidencia real en visibilidad (<5 km), código meteo de niebla/llovizna o precipitación para evitar falsos positivos en mañanas húmedas claras
              if (
                humidity >= 85 &&
                deltaDewAir <= 2.0 &&
                isLandOrCalmWind &&
                isEarlyMorning &&
                (vis < 5000 || isFogOrDrizzleCode || rainMm >= 0.1 || (Number(rainProb) || 0) >= 40)
              ) {
                isSaturatedFogDrizzle = true;
                taroRisk = "SaturadaLlovizna";
              }
              // CASO B: TARÓ MARÍTIMO TRADICIONAL DE ADVECCIÓN POR AGUA FRÍA
              else if (deltaT >= dynTaroDeltaT && isSeaBreezeWind && isGentleWind && (humidity >= dynTaroHum || vis < 2500)) {
                if (vis < 1000) {
                  taroRisk = "Alto";
                } else {
                  taroRisk = "Moderado";
                }
              } else if (deltaT >= (dynTaroDeltaT - 1.0) && isSeaBreezeWind && isGentleWind && humidity >= dynTaroHum && vis < 4000) {
                taroRisk = "Bruma";
              }
            }

            // Aplicar penalizaciones al Score de Seguridad y asignación de Regla Local
            if (isSaturatedFogDrizzle) {
                hourScore -= 20; // Penalización por mojado y visibilidad reducida
                if (hourScore > 70) hourScore = 70; // Cap a 70
                
                if (!localRule || localRule === "Magón" || localRule === "Escudo Activo" || localRule === "Batalla Térmica ⚔️" || localRule === "Falsa Calma: Corriente de Fondo" || localRule === "Mar Picado / Incómodo") {
                    localRule = "Niebla Saturada / Llovizna 🌧️🌫️";
                    ruleColor = "text-slate-800 font-bold bg-slate-100 border border-slate-300 shadow-sm";
                }
            } else if (taroRisk === "Alto") {
                hourScore -= 40; // Penalización severa por falta de visibilidad
                if (hourScore > 50) hourScore = 50; // Cap estricto a 50 (Peligro)
                
                if (!localRule || localRule === "Magón" || localRule === "Escudo Activo" || localRule === "Batalla Térmica ⚔️" || localRule === "Falsa Calma: Corriente de Fondo" || localRule === "Mar Picado / Incómodo" || localRule === "Rompiente Dura" || localRule === "Resaca Fuerte" || localRule === "Rompiente Dura (Pleamar) ⚠️" || localRule === "Resaca Fuerte (Pleamar) 🚨") {
                    localRule = hasUpwellingMemory ? "Riesgo de Taró (Bolsas 200m) 🌫️🚨" : "Riesgo de Taró 🌫️🚨";
                    ruleColor = "text-slate-800 font-black bg-slate-100 border border-slate-300 shadow-sm animate-pulse";
                }
            } else if (taroRisk === "Moderado") {
                hourScore -= 20; // Penalización moderada
                if (hourScore > 70) hourScore = 70; // Cap a 70
                
                if (!localRule || localRule === "Magón" || localRule === "Escudo Activo" || localRule === "Batalla Térmica ⚔️" || localRule === "Falsa Calma: Corriente de Fondo" || localRule === "Mar Picado / Incómodo") {
                    localRule = hasUpwellingMemory ? "Bruma / Taró (Bolsas 200m) 🌫️⚠️" : "Bruma / Taró Leve 🌫️⚠️";
                    ruleColor = "text-slate-600 font-bold bg-slate-50 border border-slate-200 shadow-sm";
                }
            } else if (taroRisk === "Bruma") {
                hourScore -= 10; // Penalización ligera por bruma anclada en horizonte
                if (hourScore > 80) hourScore = 80;
                
                if (!localRule || localRule === "Magón" || localRule === "Escudo Activo" || localRule === "Batalla Térmica ⚔️" || localRule === "Falsa Calma: Corriente de Fondo") {
                    localRule = "Bruma Mar Adentro 🌫️";
                    ruleColor = "text-slate-600 font-medium bg-slate-50 border border-slate-200 shadow-sm";
                }
            }

            // DETECCION DE INESTABILIDAD CONVECTIVA ESTIVAL (Índice CAPE + Disparador Obligatorio de Nubes/Lluvia)
            const hourCape = localClimateDown ? 0 : (weatherJson?.hourly?.cape?.[i] || 0);
            const isSummerSeason = (new Date().getMonth() >= 5 && new Date().getMonth() <= 9); // Junio - Octubre
            const hasCloudOrRainTrigger = (!localClimateDown && (cloudCover >= 40 || rainProb >= 20));
            const hasHighCapeRisk = isSummerSeason && hourCape >= dynCapeMin && hasCloudOrRainTrigger;

            // SOBRESCRITURAS POR PELIGRO MÁXIMO (Rayos, Niebla sin doble castigo sobre Taró, y CAPE Convectivo)
            if (isThunderstorm) {
                hourScore = 0;
                localRule = "Tormenta ⚡";
                ruleColor = "text-yellow-700 bg-yellow-300 border-yellow-500 shadow-sm";
            } else if (!localClimateDown && visibility < 2000 && !isSaturatedFogDrizzle && !taroRisk) {
                hourScore = Math.max(0, hourScore - 40); // Castigo severo por pérdida de visibilidad (evita doble castigo si ya aplicó Taró/Niebla Saturada)
                localRule = "Niebla 🌫️";
                ruleColor = "text-slate-600 bg-slate-200 border-slate-300 shadow-sm";
            } else if (hasHighCapeRisk && (!localRule || localRule === "Escudo Activo" || localRule === "Magón")) {
                localRule = "Riesgo Tormenta Convectiva ⚡";
                ruleColor = "text-amber-900 bg-amber-100 border border-amber-300 shadow-sm";
            }

            hourScore = Math.max(0, Math.min(100, Math.round(hourScore)));
            totalScore += hourScore;
            validHoursCount++;

            const formattedTime = `${displayHour.toString().padStart(2, '0')}:00`;

            // CAPTURAR EL "AHORA MISMO"
            if (offset === 0 && displayHour === currentSystemHour) {
               tempCurrentNow = {
                  wave: effectiveWaveHeight.toFixed(2),
                  wind: windKnots,
                  temp: localClimateDown ? "-" : Math.round(weatherJson?.hourly?.temperature_2m?.[i]),
                  dirStr: getWindDirection(windDir)
               };
            }

            if (hourScore > maxScore) { maxScore = hourScore; bestHourTime = formattedTime; }
            if (hourScore < minScore) { minScore = hourScore; worstHourTime = formattedTime; }

            // CÁLCULO DE VISIBILIDAD EFECTIVA (Adecuación por Taró y Niebla)
            let visText = "Excelente";
            let visColor = "text-slate-800 font-bold";
            if (localClimateDown) {
                visText = "Dato no disp.";
                visColor = "text-slate-400 font-medium";
            } else if (taroRisk === "Alto" || (!localClimateDown && visibility < 1000)) {
                visText = "Mala (< 1 km)";
                visColor = "text-red-600 font-black animate-pulse";
            } else if (taroRisk === "Moderado" || (!localClimateDown && visibility < 3000)) {
                visText = "Reducida (1-3 km)";
                visColor = "text-amber-600 font-bold";
            } else if (taroRisk === "SaturadaLlovizna") {
                visText = visibility < 5000 ? "Moderada (Bruma/Llovizna)" : "Húmeda (Llovizna/Bruma)";
                visColor = "text-amber-600 font-bold";
            } else if (taroRisk === "Bruma" || (!localClimateDown && visibility < 6000)) {
                visText = "Moderada (3-6 km)";
                visColor = "text-slate-600 font-semibold";
            } else if (visibility !== undefined && visibility < 10000) {
                visText = `${(visibility / 1000).toFixed(1)} km`;
                visColor = "text-slate-700 font-semibold";
            }

            const uvVal = localClimateDown ? "-" : (weatherJson?.hourly?.uv_index?.[i]);

            translatedHourlyData.push({
              time: formattedTime,
              swellH: effectiveWaveHeight.toFixed(2),
              rawSwellH: waveHeight.toFixed(2),
              period: period.toFixed(1),
              windS: localClimateDown ? "-" : windKnots,
              rawWindS: rawWindKnots,
              gust: localClimateDown ? "-" : gustKnots,
              rawGust: rawGustKnots,
              isHighTideHour: isHighTideHour,
              windDir: localClimateDown ? "-" : windDir,
              windKmh: windComfort ? windComfort.kmh : Math.round(windKnots * 1.852),
              gustKmh: windComfort ? windComfort.gustKmh : Math.round(gustKnots * 1.852),
              windComfort: windComfort,
              cloudCover: cloudCover,
              skyIcon: skyIcon,
              weatherMeta: weatherMeta,
              airTemp: hourAirTemp,
              apparentTemp: hourApparentTemp,
              uv: uvVal === undefined || uvVal === null ? "-" : uvVal,
              rainProb: rainProb,
              rainMm: rainMm,
              hourScore: hourScore,
              waveEnergy: waveEnergy,
              energyCoef: energyCoef,
              swellDir: waveDir === undefined || waveDir === null ? null : waveDir,
              currVel: oceanCurrVel === undefined || oceanCurrVel === null ? null : oceanCurrVel,
              currDir: oceanCurrDir === undefined || oceanCurrDir === null ? null : oceanCurrDir,
              ripRisk: ripRisk,
              ripColor: ripColor,
              drift: driftInfo,
              localRule: localRule,
              ruleColor: ruleColor,
              seaLevel: hourSeaLevel,
              presionMSL: localClimateDown ? "" : (weatherJson?.hourly?.pressure_msl?.[i] || ""),
              humidity: localClimateDown ? "" : (weatherJson?.hourly?.relative_humidity_2m?.[i] || ""),
              dewPoint: dewPoint,
              taroRisk: taroRisk,
              visText: visText,
              visColor: visColor,
              cape: hourCape
            });
          }

          let jRisk = "Bajo";
          let jColor = "text-emerald-600";
          let jBg = "bg-emerald-50 border-emerald-100";

          if (localClimateDown) {
              jRisk = "Dato no disp.";
              jColor = "text-slate-500";
              jBg = "bg-slate-100 border-slate-200";
          } else if (eastWindCount >= 4) {
              if (maxEastWind >= 10) {
                  jRisk = "Alto";
                  jColor = "text-red-600";
                  jBg = "bg-red-50 border-red-100";
              } else {
                  jRisk = "Medio";
                  jColor = "text-amber-600";
                  jBg = "bg-amber-50 border-amber-100";
              }
          }

          const avgScore = validHoursCount > 0 ? Math.round(totalScore / validHoursCount) : 0;

          const targetDateObj = new Date();
          targetDateObj.setDate(targetDateObj.getDate() + offset);
          const dayIsoStr = getIsoDateString(targetDateObj);

          daysProcessed.push({
            dayIndex: d,
            offset: offset,
            isoDate: dayIsoStr,
            dayLabel: getDateLabel(offset, dayPrefixes[d]),
            name: beach.name,
            score: avgScore,
            temps: { 
                air: localClimateDown ? "-" : Math.round(weatherJson?.hourly?.temperature_2m?.[weatherBaseIndex + 12] ?? (new Date().getMonth() >= 4 && new Date().getMonth() <= 8 ? 29 : 18)), 
                water: waterTemp
            },
            hourly: translatedHourlyData,
            best: { time: bestHourTime, score: maxScore },
            worst: { time: worstHourTime, score: minScore },
            jellyfish: { risk: jRisk, color: jColor, bgColor: jBg },
            waterQuality: { status: wqStatus, color: wqColor, bgColor: wqBg, desc: wqDesc },
            hasStormRisk: hasStormRiskToday,
            tides: {
              extremes: detectedTides,
              currentState: tideState
            }
          });
        }

        if (cancelled) return;
        setBeachData(daysProcessed);
        setCurrentNowData(tempCurrentNow);
        if (pendingJumpDayRef.current) {
          const { dateStr, offset } = pendingJumpDayRef.current;
          pendingJumpDayRef.current = null;
          const matchIdx = dateStr ? daysProcessed.findIndex(d => d && d.isoDate === dateStr) : -1;
          if (matchIdx !== -1) {
            setSelectedDay(matchIdx);
          } else if (offset !== undefined && offset !== null) {
            setSelectedDay(Math.max(1, Math.min(daysProcessed.length - 1, Number(offset) + 1)));
          }
        }
        setLastUpdatedAt(new Date());
        setIsLoading(false);

      } catch (err) {
        if (cancelled) return;
        console.error(err);
        setErrorDetails({ general: err.message });
        setIsLoading(false);
      }
    };

    fetchRealData();
    return () => {
      cancelled = true;
      effectController.abort();
    };
  }, [selectedBeach, dataRefreshKey, calibrationHistory, cloudConfigSectores, adminManualScaleFactors]);

  // HITO 53.12 (Opción B): Carga en segundo plano de las 7 coordenadas GPS en solo 2 peticiones batch a Open-Meteo (no bloquea la portada)
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);

    const fetchBayBatch = async () => {
      setIsBayBatchLoading(true);
      try {
        const keys = CALIBRATION_BEACHES_LIST.map((b) => b.key);
        const lats = keys.map((k) => BEACHES[k]?.lat).join(',');
        const lons = keys.map((k) => BEACHES[k]?.lon).join(',');

        const batchWeatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&hourly=temperature_2m,dew_point_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,precipitation_probability,weather_code,visibility,cape&timezone=Europe%2FMadrid&past_days=1&forecast_days=6`;
        const batchMarineUrl = `https://marine-api.open-meteo.com/v1/marine?latitude=${lats}&longitude=${lons}&hourly=wave_height,wave_period,wave_direction,sea_surface_temperature,sea_level_height_msl&models=best_match&timezone=Europe%2FMadrid&past_days=1&forecast_days=6`;

        const [wRes, mRes] = await Promise.allSettled([
          fetch(batchWeatherUrl, { signal: controller.signal }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
          fetch(batchMarineUrl, { signal: controller.signal }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        ]);

        clearTimeout(timeoutId);
        if (cancelled) return;

        if (mRes.status === 'fulfilled' && Array.isArray(mRes.value)) {
          const marineByBeach = {};
          const weatherByBeach = {};
          keys.forEach((k, idx) => {
            if (mRes.value[idx]) marineByBeach[k] = mRes.value[idx];
            if (wRes.status === 'fulfilled' && Array.isArray(wRes.value) && wRes.value[idx]) {
              weatherByBeach[k] = wRes.value[idx];
            }
          });
          setBayBatchData({ marineByBeach, weatherByBeach });
        }
      } catch (err) {
        clearTimeout(timeoutId);
        if (!cancelled) console.warn('Aviso: batch 7 playas en segundo plano no disponible:', err?.message || err);
      } finally {
        if (!cancelled) setIsBayBatchLoading(false);
      }
    };

    fetchBayBatch();
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [dataRefreshKey]);

  function handleDayChange(index) {
    setSelectedDay(index);
    setHasRequestedAi(false);
    setExpertAdvice("");
    setExpandedHourIdx(null);
    setActiveInfoTip(null);
    setSelectedSpotHourIdx(null);
  };

  async function handleAskExpert() {
    const currentDayData = beachData?.[selectedDay];
    if (!currentDayData || !Array.isArray(currentDayData.hourly) || currentDayData.hourly.length === 0) return;

    const reqBeach = selectedBeach;
    const reqDay = selectedDay;
    setHasRequestedAi(true);
    setIsAiLoading(true);
    setExpertAdviceIsError(false);
    setCopiedAdvice(false);

    try {
      const daytimeHours = currentDayData.hourly.filter(h => {
        const hr = parseInt(String(h.time || '').split(':')[0], 10);
        return !isNaN(hr) && hr >= 8 && hr <= 19;
      });
      const sample = daytimeHours.length > 0 ? daytimeHours : currentDayData.hourly;
      const avgWave = (sample.reduce((acc, h) => acc + (Number(h.swellH) || 0), 0) / sample.length).toFixed(2);
      const maxWave = Math.max(...sample.map(h => Number(h.swellH) || 0)).toFixed(2);
      const validWinds = sample.map(h => Number(h.windS)).filter(n => Number.isFinite(n));
      const validGusts = sample.map(h => Number(h.gust)).filter(n => Number.isFinite(n));
      const avgWind = validWinds.length > 0 ? Math.round(validWinds.reduce((a, b) => a + b, 0) / validWinds.length) : null;
      const maxGust = validGusts.length > 0 ? Math.max(...validGusts) : null;
      const middaySlot = sample[Math.floor(sample.length / 2)] || sample[0];

      const stormWarning = currentDayData.hasStormRisk ? " ¡HAY RIESGO DE TORMENTA ELÉCTRICA (RAYOS) HOY!" : "";
      const windText = isClimateDown
        ? "(Ignora el viento porque el satélite de clima está caído)"
        : `Viento medio diurno: ${avgWind ?? '—'} nudos (rachas máximas: ${maxGust ?? '—'} nudos). Cielo: ${middaySlot?.cloudCover ?? '—'}% nublado. Calidad del agua: ${currentDayData.waterQuality?.status || 'Desconocida'}.`;
      const extraMarine = `Medusas (heurístico): ${currentDayData.jellyfish?.risk || 'Bajo'}. Temperatura agua: ${currentDayData.temps?.water ?? '—'}ºC.`;
      
      let termoclinaAlert = "";
      const isLevante = Number(middaySlot?.swellDir) >= 60 && Number(middaySlot?.swellDir) <= 120;
      if ((reqBeach === 'malagueta' || reqBeach === 'pedregalejo') && isLevante) {
        termoclinaAlert = " ADVERTENCIA ADICIONAL PARA LA IA: Advierte al nadador de que puede encontrar bloques de agua fría repentinos (termoclinas) y sensación de agua 'pesada' al cruzar la zona del Morlaco debido al relieve del fondo marino.";
      }

      const prompt = `Eres un experto nadador de aguas abiertas y socorrista en Málaga. 
      Analiza los siguientes datos MARINOS de ${currentDayData.dayLabel.toLowerCase()} para la playa ${currentDayData.name}:
      Puntuación media de seguridad: ${currentDayData.score}/100.
      Olas diurnas: media ${avgWave}m (pico ${maxWave}m). ${windText} ${extraMarine}${stormWarning}${termoclinaAlert}
      Mejor hora para nadar: ${currentDayData.best?.time || '—'}. Peor hora: ${currentDayData.worst?.time || '—'}.
      IMPORTANTE: Si la puntuación media es menor a 70 o las rachas máximas superan los 12 nudos, DEBES empezar tu consejo obligatoriamente con una advertencia seria de peligro en MAYÚSCULAS.
      Escribe un consejo corto y directo (máximo 3 frases) dirigido a un nadador de aguas abiertas. Usa un tono cercano.`;

      let adviceText = null;
      // 1. Intentar primero el proxy serverless seguro /api/lifeguard-ai (oculta la API Key en Vercel)
      try {
        const proxyRes = await fetch('/api/lifeguard-ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt })
        });
        if (proxyRes.ok) {
          const proxyJson = await proxyRes.json();
          if (proxyJson?.success && proxyJson?.text) {
            adviceText = proxyJson.text;
          }
        } else if (proxyRes.status !== 404) {
          const errJson = await proxyRes.json().catch(() => ({}));
          throw new Error(errJson?.error || `Error HTTP ${proxyRes.status} en proxy IA`);
        }
      } catch (proxyErr) {
        // Si el proxy no existe aún (404 o entorno local sin API), continuar al fallback solo si hay VITE_GEMINI_API_KEY
        if (!import.meta.env.VITE_GEMINI_API_KEY) throw proxyErr;
      }

      // 2. Fallback transitorio mientras VITE_GEMINI_API_KEY siga configurada en cliente
      if (!adviceText) {
        const apiKey = import.meta.env.VITE_GEMINI_API_KEY;
        if (!apiKey) {
          throw new Error("Falta configurar GEMINI_API_KEY en Vercel.");
        }
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(result?.error?.message || `Error ${response.status} de la API de Google`);
        }
        adviceText = result?.candidates?.[0]?.content?.parts?.[0]?.text || null;
      }

      if (!adviceText) throw new Error("La IA no devolvió el formato esperado.");
      // Ignorar si el usuario cambió de playa o día mientras respondía
      if (prevBeachRef.current !== reqBeach) return;
      setExpertAdvice(adviceText);
      setExpertAdviceIsError(false);
    } catch (err) {
      setExpertAdvice(`No se pudo consultar el Socorrista Virtual: ${err.message}`);
      setExpertAdviceIsError(true);
    } finally {
      setIsAiLoading(false);
    }
  };

  async function fetchCalibrationHistory(limitOverride = null) {
    setIsCalHistoryLoading(true);
    try {
      const targetUrl = limitOverride
        ? `${WEBHOOK_URL}${WEBHOOK_URL.includes('?') ? '&' : '?'}limit=${limitOverride}`
        : WEBHOOK_URL;
      const response = await fetch(targetUrl);
      const text = await response.text();
      const json = JSON.parse(text);
      const isArr = Array.isArray(json);
      if (isArr || json.status === 'success' || json.status === 'empty') {
        const fetchedLogs = isArr ? json : (json.data || []);
        const sortedLogs = [...fetchedLogs].sort((a, b) => parseLogTimestamp(b) - parseLogTimestamp(a));
        setCalibrationHistory(sortedLogs);
        if (!isArr) {
          const vCount = json.total_visitas !== undefined ? json.total_visitas : (json.totalVisitas !== undefined ? json.totalVisitas : json.visitasTotales);
          if (vCount !== undefined && vCount !== null) {
            setTotalVisits(Number(vCount));
          }
          if (json.ultima_boya_real) {
            setPortusRealData(json.ultima_boya_real);
            if (json.ultima_boya_real.tempAgua) {
              setLatestBuoyTemp(json.ultima_boya_real.tempAgua);
            }
          }
          if (json.boya_real_horaria && Array.isArray(json.boya_real_horaria)) {
            setBoyaRealHourlyHistory(json.boya_real_horaria);
          }
        }

        // Cargar Configuración Dinámica de Google Sheets (Data-Driven con Tolerancia 100% a Fallos)
        const incomingPlayas = (json && json.config && json.config.playas) || null;
        if (incomingPlayas && Object.keys(incomingPlayas).length > 0) {
          setCloudConfigPlayas(incomingPlayas);
          try { localStorage.setItem('openwater_config_playas', JSON.stringify(incomingPlayas)); } catch(e) {}
        }

        const incomingReportStats = (json && json.estadisticas_reportes) || null;
        if (incomingReportStats && typeof incomingReportStats === 'object') {
          setCloudReportStats(incomingReportStats);
          try { localStorage.setItem('openwater_report_stats', JSON.stringify(incomingReportStats)); } catch(e) {}
        }

        const incomingOpps5d = (json && json.oportunidades_5d) || null;
        if (incomingOpps5d && typeof incomingOpps5d === 'object') {
          setCloudOportunidades5d(incomingOpps5d);
          try { localStorage.setItem('openwater_oportunidades_5d', JSON.stringify(incomingOpps5d)); } catch(e) {}
        }

        const incomingCalibSectores = (json && json.calibracion_sectores) || null;
        if (incomingCalibSectores && typeof incomingCalibSectores === 'object' && Object.keys(incomingCalibSectores).length > 0) {
          setCloudCalibracionSectores(incomingCalibSectores);
          try { localStorage.setItem('openwater_calibracion_sectores', JSON.stringify(incomingCalibSectores)); } catch(e) {}
        }

        const incomingSectores = (json && (json.config_sectores || json.configSectores)) || (json && json.config && json.config.sectores) || null;
        if (incomingSectores && Object.keys(incomingSectores).length > 0) {
          setCloudConfigSectores(incomingSectores);
          try { localStorage.setItem('openwater_config_sectores', JSON.stringify(incomingSectores)); } catch(e) {}

          // Sincronizar rumbos de costa (facing) y sectores personalizados si vienen desde Sheets
          const newFacing = {};
          const newSectors = {};
          Object.keys(incomingSectores).forEach(bKey => {
            const bConf = incomingSectores[bKey];
            if (bConf && bConf.facing !== null && bConf.facing !== undefined && !isNaN(Number(bConf.facing))) {
              newFacing[bKey] = Number(bConf.facing);
            }
            if (bConf && Array.isArray(bConf.sectors) && bConf.sectors.length > 0) {
              const secObj = {};
              bConf.sectors.forEach(s => {
                const sName = String(s.name || '').toLowerCase();
                if (sName.includes('anortado') && s.max !== null && s.max !== undefined) secObj.lev_anortado = Number(s.max);
                else if (sName.includes('levante') && s.max !== null && s.max !== undefined) secObj.levante = Number(s.max);
                else if (sName.includes('sur') && s.max !== null && s.max !== undefined) secObj.sur = Number(s.max);
                else if (sName.includes('poniente') && s.max !== null && s.max !== undefined) secObj.poniente = Number(s.max);
              });
              if (Object.keys(secObj).length > 0) {
                newSectors[bKey] = secObj;
              }
            }
          });

          if (Object.keys(newFacing).length > 0) {
            setCompassCustomFacing(prev => ({ ...newFacing, ...prev }));
          }
          if (Object.keys(newSectors).length > 0) {
            setCompassCustomSectors(prev => ({ ...newSectors, ...prev }));
          }
        }

        const incomingAlertas = (json && (json.config_alertas || json.configAlertas)) || (json && json.config && json.config.alertas) || null;
        if (incomingAlertas && (typeof incomingAlertas === 'object') && Object.keys(incomingAlertas).length > 0) {
          setCloudConfigAlertas(incomingAlertas);
          try { localStorage.setItem('openwater_config_alertas', JSON.stringify(incomingAlertas)); } catch(e) {}
        }

        // 1. Cargar factores y marcas de tiempo locales guardadas en localStorage
        let localFactors = {};
        let localTimes = {};
        try {
          localFactors = JSON.parse(localStorage.getItem('openwater_admin_scale_factors') || '{}');
          localTimes = JSON.parse(localStorage.getItem('openwater_admin_approval_times') || '{}');
        } catch (e) {}

        const mergedFactors = { ...localFactors };
        const mergedTimes = { ...localTimes };

        // 2. Extraer marcas de tiempo y factores guardados por el supervisor desde Google Sheets en orden cronológico
        const chronoLogs = [...fetchedLogs].sort((a, b) => parseLogTimestamp(a) - parseLogTimestamp(b));
        chronoLogs.forEach(item => {
          const itemOrig = String(item.origenDato || "");
          const itemSens = String(item.sensaciones || "");
          if (itemOrig === 'Admin: Factor' || itemSens.startsWith('[FactorConfig:')) {
            try {
              const match = itemSens.match(/\[FactorConfig:\s*({.*?})\]/);
              if (match && match[1]) {
                const parsed = JSON.parse(match[1]);
                if (parsed.storageKey) {
                  const cloudTs = Number(parsed.timestamp || 0);
                  const currentTs = Math.max(Number(localTimes[parsed.storageKey] || 0), Number(mergedTimes[parsed.storageKey] || 0));
                  // Solo aceptar la actualización de la nube si es más reciente o igual a la marca de tiempo más reciente
                  if (cloudTs >= currentTs) {
                    if (parsed.factor !== undefined && parsed.factor !== null && !isNaN(Number(parsed.factor))) {
                      mergedFactors[parsed.storageKey] = parseFloat(parsed.factor);
                      mergedTimes[parsed.storageKey] = cloudTs;
                    } else {
                      // RESET A FÁBRICA: Eliminar la sobreescritura manual
                      delete mergedFactors[parsed.storageKey];
                      mergedTimes[parsed.storageKey] = cloudTs;
                    }
                  }
                }
              }
            } catch (e) {}
          }
        });

        setAdminManualScaleFactors(mergedFactors);
        setAdminFactorApprovalTimes(mergedTimes);
        try {
          localStorage.setItem('openwater_admin_scale_factors', JSON.stringify(mergedFactors));
          localStorage.setItem('openwater_admin_approval_times', JSON.stringify(mergedTimes));
        } catch (e) {}
      } else {
        console.error("Error reading sheets history:", json.message);
      }
    } catch (err) {
      console.error("Connection error to sheets webhook:", err);
    } finally {
      setIsCalHistoryLoading(false);
    }
  };

  useEffect(() => {
    fetchCalibrationHistory(isAdminAuthorized ? 500 : null);
  }, [dataRefreshKey, isAdminAuthorized]);

  // Hito 52.1: Carga ligera en vivo de Boya 1514 + Estación Meteo Dique 4505 (incluye AirTemp real minuto a minuto)
  useEffect(() => {
    let isMounted = true;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    const fetchLivePuertos = async () => {
      try {
        const resp = await fetch('/api/puertos-proxy?mode=latest', { signal: controller.signal });
        if (!resp.ok) return;
        const json = await resp.json();
        if (isMounted && json && json.success && json.latest) {
          setLivePuertosData(json.latest);
        }
      } catch (e) {
        // Fallback silencioso a datos de Google Sheets (portusRealData) si el proxy no está disponible
      } finally {
        clearTimeout(timeoutId);
      }
    };

    fetchLivePuertos();
    return () => {
      isMounted = false;
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [dataRefreshKey]);

  useEffect(() => {
    const registerVisit = async () => {
      try {
        const lastVisit = localStorage.getItem('ow_last_visit');
        const now = new Date().getTime();
        if (!lastVisit || (now - Number(lastVisit)) > 86400000) {
          localStorage.setItem('ow_last_visit', now.toString());
          await fetch(WEBHOOK_URL, {
            method: 'POST',
            mode: 'no-cors',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'registrar_visita', origen: 'Web Client' })
          });
        }
      } catch (err) {
        console.error("Error registering visit:", err);
      }
    };
    registerVisit();
  }, []);

  useEffect(() => {
    if (activeTab !== 'comparison') return;
    let cancelled = false;
    const controller = new AbortController();
    
    const fetchComparisonData = async () => {
      setIsCompLoading(true);
      const beach = BEACHES[selectedBeach];
      try {
        const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${beach.lat}&longitude=${beach.lon}&hourly=wind_speed_10m,wind_direction_10m&models=gfs_seamless,ecmwf_ifs&timezone=Europe%2FMadrid`;
        const marineUrl = `https://marine-api.open-meteo.com/v1/marine?latitude=${beach.lat}&longitude=${beach.lon}&hourly=wave_height,wave_period,wave_direction&models=best_match,ncep_gfswave016&timezone=Europe%2FMadrid`;
        
        const [wResp, mResp] = await Promise.all([
          fetch(weatherUrl, { signal: controller.signal }),
          fetch(marineUrl, { signal: controller.signal })
        ]);
        if (!wResp.ok || !mResp.ok) throw new Error(`HTTP ${wResp.status}/${mResp.status}`);
        const [wRes, mRes] = await Promise.all([wResp.json(), mResp.json()]);
        if (cancelled) return;
        
        const hourlyList = [];
        const times = (wRes?.hourly?.time || []).slice(0, 24); // Hoy
        for (let i = 0; i < times.length; i++) {
          const timeStr = String(times[i] || '').split('T')[1] || `${String(i).padStart(2, '0')}:00`;
          const wGfs = wRes?.hourly?.wind_speed_10m_gfs_seamless?.[i];
          const wEcmwf = wRes?.hourly?.wind_speed_10m_ecmwf_ifs?.[i];
          hourlyList.push({
            time: timeStr,
            windGfs: wGfs !== undefined && wGfs !== null ? Math.round(wGfs / 1.852) : null,
            windDirGfs: wRes?.hourly?.wind_direction_10m_gfs_seamless?.[i] ?? null,
            windEcmwf: wEcmwf !== undefined && wEcmwf !== null ? Math.round(wEcmwf / 1.852) : null,
            windDirEcmwf: wRes?.hourly?.wind_direction_10m_ecmwf_ifs?.[i] ?? null,
            waveEcmwf: mRes?.hourly?.wave_height_marine_best_match?.[i] ?? mRes?.hourly?.wave_height?.[i] ?? null,
            periodEcmwf: mRes?.hourly?.wave_period_marine_best_match?.[i] ?? mRes?.hourly?.wave_period?.[i] ?? null,
            waveGfs: mRes?.hourly?.wave_height_ncep_gfswave016?.[i] ?? null,
            periodGfs: mRes?.hourly?.wave_period_ncep_gfswave016?.[i] ?? null
          });
        }
        setComparisonForecast(hourlyList);
      } catch (err) {
        if (cancelled || err?.name === 'AbortError') return;
        console.error("Error loading comparison data:", err);
        setComparisonForecast(null);
      } finally {
        if (!cancelled) setIsCompLoading(false);
      }
    };
    
    fetchComparisonData();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeTab, selectedBeach]);

  function handleVerifyPin(e) {
    e.preventDefault();
    let encodedPin = '';
    try {
      encodedPin = btoa(adminPin.trim());
    } catch (err) {
      encodedPin = '';
    }
    if (encodedPin === "NjYxMQ==") {
      setIsAdminAuthorized(true);
      setReportStatus(null);
    } else {
      setReportStatus({ type: 'error', text: 'Código PIN de administrador incorrecto.' });
    }
  };

  /**
   * HITO 47 / 53.10: Carga asistida inteligente en 1 clic de los datos oficiales de Boya Real Portus
   */
  const handleAdminAutoFillBuoy = () => {
    setAdminAutoLoadStatus(null);
    const isNumVal = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
    const cleanH = cleanHourString(adminHoraNado);
    const targetTs = new Date(`${adminFechaNado}T${cleanH}:00`).getTime();
    
    // 1. Buscar en historial horario de boya real (lectura más cercana en ±120 min)
    let matched = null;
    let minDiff = Infinity;
    
    if (Array.isArray(boyaRealHourlyHistory) && boyaRealHourlyHistory.length > 0) {
      for (const b of boyaRealHourlyHistory) {
        const hasValidData = isNumVal(b.altura) || isNumVal(b.tempAgua);
        if (!hasValidData) continue;

        let bTs = 0;
        if (b.iso) {
          bTs = new Date(b.iso).getTime();
        } else if (b.fechaHora) {
          const cleanFh = String(b.fechaHora).trim().replace(' ', 'T');
          bTs = new Date(cleanFh.length === 16 ? `${cleanFh}:00` : cleanFh).getTime();
        } else if (b.fecha && b.hora) {
          const hClean = cleanHourString(b.hora);
          bTs = new Date(`${b.fecha}T${hClean}:00`).getTime();
        }
        if (!isNaN(bTs) && bTs > 0) {
          const diff = Math.abs(bTs - targetTs);
          if (diff < minDiff && diff <= 120 * 60 * 1000) {
            minDiff = diff;
            matched = b;
          }
        }
      }
    }

    if (matched) {
      const bAlt = isNumVal(matched.altura)
        ? Number(matched.altura).toFixed(2)
        : (isNumVal(activeBuoyReading?.altura) ? Number(activeBuoyReading.altura).toFixed(2) : (isNumVal(portusRealData?.altura) ? String(portusRealData.altura) : (latestBuoyHeight ? String(latestBuoyHeight) : '')));
      if (bAlt) setAdminBoyaAltura(bAlt);

      const bTemp = isNumVal(matched.tempAgua)
        ? Number(matched.tempAgua).toFixed(1)
        : (isNumVal(activeBuoyReading?.tempAgua) ? Number(activeBuoyReading.tempAgua).toFixed(1) : (isNumVal(portusRealData?.tempAgua) ? String(portusRealData.tempAgua) : (latestBuoyTemp ? String(latestBuoyTemp) : '')));
      if (bTemp) setAdminBoyaTemp(bTemp);

      const bDir = isNumVal(matched.dirOla)
        ? Math.round(Number(matched.dirOla))
        : (isNumVal(activeBuoyReading?.dirOleaje) ? Math.round(Number(activeBuoyReading.dirOleaje)) : (isNumVal(portusRealData?.dirOleaje) ? Math.round(Number(portusRealData.dirOleaje)) : (isNumVal(latestBuoyDir) ? Math.round(Number(latestBuoyDir)) : null)));
      if (bDir !== null) {
        setAdminBoyaDireccion(String(bDir));
        setAdminWavePropDir(String(((bDir + 180) % 360)));
      }

      if (isNumVal(matched.periodo)) {
        setAdminBoyaPeriodo(Number(matched.periodo).toFixed(1));
      } else if (isNumVal(activeBuoyReading?.periodo)) {
        setAdminBoyaPeriodo(Number(activeBuoyReading.periodo).toFixed(1));
      } else if (portusRealData && (isNumVal(portusRealData.periodoPico) || isNumVal(portusRealData.periodoMedio))) {
        setAdminBoyaPeriodo(String(portusRealData.periodoPico ?? portusRealData.periodoMedio));
      }

      let loadedWindTxt = '—';
      if (isNumVal(matched.vientoKnots)) {
        const kts = Number(matched.vientoKnots).toFixed(1);
        const ms = (Number(matched.vientoKnots) / 1.94384).toFixed(1);
        setAdminRealVientoFza(`${kts} kts (${ms} m/s)`);
        setAdminVientoMs(ms);
        loadedWindTxt = `${kts} kt`;
      } else if (isNumVal(activeBuoyReading?.vientoNudos)) {
        const kts = Number(activeBuoyReading.vientoNudos).toFixed(1);
        setAdminRealVientoFza(`${kts} kts`);
        if (isNumVal(activeBuoyReading.vientoMs)) setAdminVientoMs(String(activeBuoyReading.vientoMs));
        loadedWindTxt = `${kts} kt`;
      } else if (isNumVal(portusRealData?.vientoNudos)) {
        setAdminRealVientoFza(`${portusRealData.vientoNudos} kts`);
        if (isNumVal(portusRealData.vientoMs)) setAdminVientoMs(String(portusRealData.vientoMs));
        loadedWindTxt = `${portusRealData.vientoNudos} kt`;
      }

      const rawWDir = isNumVal(matched.dirViento)
        ? Number(matched.dirViento)
        : (isNumVal(activeBuoyReading?.dirViento) ? Number(activeBuoyReading.dirViento) : (isNumVal(portusRealData?.dirViento) ? Number(portusRealData.dirViento) : null));
      if (rawWDir !== null) {
        const card = getWindDirection(rawWDir).replace(/[^A-Z]/g, '').trim();
        setAdminRealVientoDir(card || `${Math.round(rawWDir)}º`);
      }

      setAdminAutoLoadStatus({
        type: 'success',
        text: `⚡ Datos cargados de Boya (${matched.hora || cleanH}): Hs ${bAlt ? bAlt + 'm' : '—'}, ${bTemp ? bTemp + 'ºC' : '—'}, ${loadedWindTxt}`
      });
    } else if (activeBuoyReading?.hasOfficial || portusRealData || latestBuoyHeight) {
      // Fallback a última telemetría viva disponible (priorizando Proxy Edge 1514/4505)
      let loadedAlt = null;
      if (isNumVal(activeBuoyReading?.altura)) {
        loadedAlt = Number(activeBuoyReading.altura).toFixed(2);
        setAdminBoyaAltura(loadedAlt);
      } else if (isNumVal(portusRealData?.altura)) {
        loadedAlt = String(portusRealData.altura);
        setAdminBoyaAltura(loadedAlt);
      } else if (latestBuoyHeight) {
        loadedAlt = String(latestBuoyHeight);
        setAdminBoyaAltura(loadedAlt);
      }

      if (isNumVal(activeBuoyReading?.tempAgua)) setAdminBoyaTemp(Number(activeBuoyReading.tempAgua).toFixed(1));
      else if (isNumVal(portusRealData?.tempAgua)) setAdminBoyaTemp(String(portusRealData.tempAgua));
      else if (latestBuoyTemp) setAdminBoyaTemp(String(latestBuoyTemp));

      if (isNumVal(activeBuoyReading?.periodo)) setAdminBoyaPeriodo(Number(activeBuoyReading.periodo).toFixed(1));
      else if (portusRealData && (isNumVal(portusRealData.periodoPico) || isNumVal(portusRealData.periodoMedio))) setAdminBoyaPeriodo(String(portusRealData.periodoPico ?? portusRealData.periodoMedio));
      else if (latestBuoyPeriod) setAdminBoyaPeriodo(String(latestBuoyPeriod));

      const liveDir = isNumVal(activeBuoyReading?.dirOleaje)
        ? Math.round(Number(activeBuoyReading.dirOleaje))
        : (isNumVal(portusRealData?.dirOleaje) ? Math.round(Number(portusRealData.dirOleaje)) : (isNumVal(latestBuoyDir) ? Math.round(Number(latestBuoyDir)) : null));
      if (liveDir !== null) {
        setAdminBoyaDireccion(String(liveDir));
        setAdminWavePropDir(String(((liveDir + 180) % 360)));
      }

      if (isNumVal(activeBuoyReading?.vientoNudos)) {
        setAdminRealVientoFza(`${Number(activeBuoyReading.vientoNudos).toFixed(1)} kts`);
        if (isNumVal(activeBuoyReading.vientoMs)) setAdminVientoMs(String(activeBuoyReading.vientoMs));
      } else if (isNumVal(portusRealData?.vientoNudos)) {
        setAdminRealVientoFza(`${portusRealData.vientoNudos} kts`);
        if (isNumVal(portusRealData.vientoMs)) setAdminVientoMs(String(portusRealData.vientoMs));
      }

      const liveWDir = isNumVal(activeBuoyReading?.dirViento)
        ? Number(activeBuoyReading.dirViento)
        : (isNumVal(portusRealData?.dirViento) ? Number(portusRealData.dirViento) : null);
      if (liveWDir !== null) {
        const card = getWindDirection(liveWDir).replace(/[^A-Z]/g, '').trim();
        setAdminRealVientoDir(card || `${Math.round(liveWDir)}º`);
      }

      setAdminAutoLoadStatus({
        type: 'info',
        text: `⚡ Cargada última telemetría en vivo disponible de Boya (Hs: ${loadedAlt || '—'}m)`
      });
    } else {
      setAdminAutoLoadStatus({
        type: 'error',
        text: `⚠️ No se encontraron lecturas horarias oficiales para esa fecha y hora (${adminFechaNado} ${cleanH}).`
      });
    }
  };

  const handleTriggerArchiveSheets = async () => {
    if (!window.confirm("¿Deseas archivar los registros con más de 60 días a las hojas 'HISTORICO_CALIBRACION' y 'HISTORICO_BOYA_REAL'?\n\nTus datos se conservarán al 100% y las hojas activas quedarán más ligeras y rápidas.")) {
      return;
    }
    setIsArchiving(true);
    try {
      const targetUrl = typeof APPS_SCRIPT_WEBHOOK !== 'undefined' ? APPS_SCRIPT_WEBHOOK : (typeof WEBHOOK_URL !== 'undefined' ? WEBHOOK_URL : '');
      const res = await fetch(`${targetUrl}?action=archivar_datos&dias=60`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data && (data.status === 'error' || data.success === false)) {
        alert(`⚠️ Error al archivar:\n\n${data.message || data.mensaje || 'Error devuelto por Google Apps Script.'}`);
      } else {
        alert(`✅ Archivado completado:\n\n${data?.mensaje || 'Registros archivados con éxito.'}`);
        fetchCalibrationHistory();
      }
    } catch (err) {
      alert("Aviso: Solicitud enviada. Si tu navegador bloquea la lectura directa por CORS, recuerda que también puedes ejecutar el archivado desde el menú '🌊 OpenWater Admin' en Google Sheets.");
    } finally {
      setIsArchiving(false);
    }
  };

  async function handleSendReport(e) {
    e.preventDefault();
    if (isSendingReport) return;
    setIsSendingReport(true);
    setReportStatus(null);
    
    const todayIso = getIsoDateString();
    const isAdminToday = !adminFechaNado || adminFechaNado === todayIso;
    const hourForecast = adminForecast || getForecastForSlot(adminPlaya, adminFechaNado, adminHoraNado, beachData, comparisonForecast, selectedBeach, cloudConfigSectores);
    
    // Buscar previsiones de modelos brutos para esa playa, fecha y hora exactas
    let ecmwfVal = "";
    let gfsVal = "";
    let todoSurfVal = "";
    
    const searchHour = cleanHourString(adminHoraNado || "12:00").split(':')[0].trim().padStart(2, '0');
    let foundInMemory = false;
    if (comparisonForecast && isAdminToday && adminPlaya === selectedBeach) {
      const matchedHour = comparisonForecast.find(h => (h.time || '').startsWith(searchHour));
      if (matchedHour) {
        ecmwfVal = matchedHour.waveEcmwf ?? "";
        gfsVal = matchedHour.waveGfs ?? "";
        todoSurfVal = ecmwfVal;
        foundInMemory = true;
      }
    }

    if (!foundInMemory && adminPlaya !== 'todas') {
      try {
        const beach = BEACHES[adminPlaya] || BEACHES.misericordia;
        const marineUrl = `https://marine-api.open-meteo.com/v1/marine?latitude=${beach.lat}&longitude=${beach.lon}&hourly=wave_height&models=best_match,ncep_gfswave016&timezone=Europe%2FMadrid&past_days=2`;
        const resp = await fetch(marineUrl);
        if (resp.ok) {
          const res = await resp.json();
          const targetPrefix = `${adminFechaNado || todayIso}T${searchHour}`;
          const matchedIdx = (res?.hourly?.time || []).findIndex(t => String(t).startsWith(targetPrefix));
          if (matchedIdx !== -1) {
            ecmwfVal = res.hourly.wave_height_marine_best_match?.[matchedIdx] ?? res.hourly.wave_height?.[matchedIdx] ?? "";
            gfsVal = res.hourly.wave_height_ncep_gfswave016?.[matchedIdx] ?? "";
            todoSurfVal = ecmwfVal;
          }
        }
      } catch (err) {
        console.error("Error al rescatar previsiones satélite para Admin:", err);
      }
    }

    const isAlertMode = adminReportMode === 'alert' || adminIsAlert;
    const isBuoyOnlyMode = adminReportMode === 'buoy_only';

    const originLabel = isAlertMode 
      ? "Admin: Alerta" 
      : isBuoyOnlyMode 
        ? "Admin: Telemetría Boya" 
        : "Admin: Calibración";

    const slotId = generateCanonicalSlotId(adminPlaya, adminFechaNado, adminHoraNado);
    const payload = {
      idRegistro: slotId,
      fechaHora: `${adminFechaNado} ${adminHoraNado}`,
      fecha: adminFechaNado,
      fechaNado: adminFechaNado,
      horaNado: adminHoraNado,
      playa: adminPlaya,
      realOlas: (isAlertMode || isBuoyOnlyMode) ? "" : adminRealOlas,
      realResaca: (isAlertMode || isBuoyOnlyMode) ? "" : adminRealResaca,
      realCorriente: (isAlertMode || isBuoyOnlyMode) ? "" : adminRealCorriente,
      realVientoFza: adminRealVientoFza,
      realVientoDir: adminRealVientoDir,
      sensaciones: adminSensaciones 
        ? `${adminSensaciones}${adminSentidoDeriva === 'poniente' ? ' | Deriva: Poniente (Torremolinos)' : adminSentidoDeriva === 'levante' ? ' | Deriva: Levante (Puerto)' : ''}`
        : (adminSentidoDeriva === 'poniente' ? 'Deriva: Poniente (Torremolinos)' : adminSentidoDeriva === 'levante' ? 'Deriva: Levante (Puerto)' : ''),
      origenDato: originLabel,
      appScore: hourForecast ? hourForecast.hourScore : "",
      appOlas: hourForecast ? hourForecast.swellH : "",
      appEnergia: hourForecast ? hourForecast.waveEnergy : "",
      appVientoNudos: hourForecast ? hourForecast.windS : "",
      appVientoDir: hourForecast ? hourForecast.windDir : "",
      notasCalibracion: isAlertMode ? `[ALERTA_OFICIAL] [${(adminAlertSeverity || 'warning').toUpperCase()}] ${adminNotas}` : adminNotas,
      boyaAltura: adminBoyaAltura || (isAdminToday && latestBuoyHeight ? latestBuoyHeight : (ecmwfVal || "")), 
      boyaPeriodo: adminBoyaPeriodo || (isAdminToday ? (latestBuoyPeriod || "") : ""),
      boyaDireccion: adminBoyaDireccion || (isAdminToday && latestBuoyDir !== null && latestBuoyDir !== undefined && Number(latestBuoyDir) !== 110 ? latestBuoyDir : (hourForecast && hourForecast.swellDir !== undefined ? hourForecast.swellDir : "")),
      boyaTemp: adminBoyaTemp || (isAdminToday ? (latestBuoyTemp || "") : ""),
      modelEcmwfOlas: ecmwfVal,
      modelGfsOlas: gfsVal,
      modelTodoSurfOlas: todoSurfVal
    };

    try {
      // Con mode: 'no-cors' evitamos la validación estricta de CORS en la redirección 302 de Google
      await fetch(WEBHOOK_URL, {
        method: 'POST',
        mode: 'no-cors', 
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(payload)
      });

      // HITO 39 / 53.9: Detección automática de anomalía telemétrica SOLO en modo calibración física
      if (!isAlertMode && !isBuoyOnlyMode && hourForecast) {
        const parsedRealW = parseFloat(String(adminRealVientoFza || '').replace(',', '.'));
        const realW = Number.isFinite(parsedRealW) ? parsedRealW : 0;
        const appW = Number(hourForecast.windS || 0);
        const realH = swimmerScaleToMeters(adminRealOlas) || 0;
        const appH = Number(hourForecast.swellH || 0);

        if ((realW > 0 && Math.abs(realW - appW) >= 6.0) || (realH > 0 && Math.abs(realH - appH) / realH > 0.30)) {
          logAtmosphericAnomaly({
            fecha: adminFechaNado,
            hora: adminHoraNado,
            playa: adminPlaya,
            origenDato: originLabel,
            vientoSat: appW,
            vientoReal: realW,
            olaSat: appH,
            olaReal: realH,
            presionMSL: hourForecast.presionMSL || '',
            humidity: hourForecast.humidity || '',
            dewPoint: hourForecast.dewPoint || '',
            airTemp: hourForecast.airTemp || '',
            cape: hourForecast.cape || '',
            taroRisk: hourForecast.localRule || '',
            notas: `Anomalía telemétrica registrada por Admin: ${adminNotas}`
          });
        }
      }

      // Actualización Inmediata en Pantalla (Solo si la sesión es de hoy o más reciente que la lectura actual)
      if (!isAlertMode) {
        const eventTs = parseLogTimestamp({ fechaNado: adminFechaNado, horaNado: adminHoraNado });
        const currentTs = latestBuoyDate ? new Date(latestBuoyDate).getTime() : 0;

        // Solo sobreescribir la tarjeta viva si el evento enviado es de hoy o más reciente que la lectura visible
        if (eventTs >= currentTs || !currentTs) {
          if (adminBoyaAltura) setLatestBuoyHeight(parseFloat(adminBoyaAltura.replace(',', '.')).toFixed(2));
          if (adminBoyaPeriodo) setLatestBuoyPeriod(adminBoyaPeriodo);
          if (adminBoyaDireccion) setLatestBuoyDir(Number(adminBoyaDireccion));
          if (adminBoyaTemp) setLatestBuoyTemp(adminBoyaTemp);
          if (adminRealVientoFza) setLatestBuoyWindSpeed(adminRealVientoFza);
          if (adminRealVientoDir) setLatestBuoyWindDir(adminRealVientoDir);
          setLatestBuoyDate(eventTs > 0 ? new Date(eventTs) : new Date());
          setLatestBuoySource(isBuoyOnlyMode ? '⚓ Telemetría Boya (Admin)' : '✏️ Calibración Manual Admin');
        }
      }
      
      const successMsg = isAlertMode 
        ? '¡Alerta oficial publicada con éxito en la web!' 
        : isBuoyOnlyMode 
          ? '¡Telemetría de boya actualizada en vivo con éxito!' 
          : '¡Calibración de nado + boya enviada con éxito a Google Sheets!';
      setReportStatus({ type: 'success', text: successMsg });
      setAdminSensaciones('');
      setAdminNotas('');
      setAdminIsAlert(false);
      setAdminBoyaAltura('');
      setAdminBoyaPeriodo('');
      setAdminBoyaDireccion('');
      setAdminBoyaTemp('');
      setAdminVientoMs('');
      setAdminWavePropDir('');
      setAdminSentidoDeriva('none');
      setAdminAutoLoadStatus(null);
      
      // Mantener bloqueado el botón hasta cerrar para evitar envíos duplicados
      setTimeout(() => {
        fetchCalibrationHistory();
        setIsAdminModalOpen(false);
        setReportStatus(null);
        setIsSendingReport(false);
      }, 2500);
    } catch (err) {
      setReportStatus({ type: 'error', text: `Error de conexión: ${err.message}` });
      setIsSendingReport(false);
    }
  };

  async function handleSendSwimmerReport(e) {
    e.preventDefault();
    if (isSendingSwimmerReport) return;
    if (!swimmerIsOnlyMessage && (swimmerRealOlas === null || swimmerRealOlas === undefined)) {
      setSwimmerReportStatus({ 
        type: 'error', 
        text: '⚠️ Por favor, selecciona la altura de olas observada (del 1 al 5) para enviar tu reporte.' 
      });
      return;
    }
    setIsSendingSwimmerReport(true);
    setSwimmerReportStatus(null);
    
    const todayIso = getIsoDateString();
    const isSwimmerToday = !swimmerFechaNado || swimmerFechaNado === todayIso;
    const hourForecast = swimmerForecast || getForecastForSlot(swimmerPlaya, swimmerFechaNado, swimmerHoraNado, beachData, comparisonForecast, selectedBeach, cloudConfigSectores);
    
    // Buscar previsiones de modelos brutos para esa playa, fecha y hora exactas
    let ecmwfVal = "";
    let gfsVal = "";
    let todoSurfVal = "";
    
    const searchHour = cleanHourString(swimmerHoraNado || "12:00").split(':')[0].trim().padStart(2, '0');
    let foundInMemory = false;
    if (comparisonForecast && isSwimmerToday && swimmerPlaya === selectedBeach) {
      const matchedHour = comparisonForecast.find(h => (h.time || '').startsWith(searchHour));
      if (matchedHour) {
        ecmwfVal = matchedHour.waveEcmwf ?? "";
        gfsVal = matchedHour.waveGfs ?? "";
        todoSurfVal = ecmwfVal;
        foundInMemory = true;
      }
    }

    if (!foundInMemory) {
      try {
        const beach = BEACHES[swimmerPlaya] || BEACHES.misericordia;
        const marineUrl = `https://marine-api.open-meteo.com/v1/marine?latitude=${beach.lat}&longitude=${beach.lon}&hourly=wave_height&models=best_match,ncep_gfswave016&timezone=Europe%2FMadrid&past_days=2`;
        const resp = await fetch(marineUrl);
        if (resp.ok) {
          const res = await resp.json();
          const targetPrefix = `${swimmerFechaNado || todayIso}T${searchHour}`;
          const matchedIdx = (res?.hourly?.time || []).findIndex(t => String(t).startsWith(targetPrefix));
          if (matchedIdx !== -1) {
            ecmwfVal = res.hourly.wave_height_marine_best_match?.[matchedIdx] ?? res.hourly.wave_height?.[matchedIdx] ?? "";
            gfsVal = res.hourly.wave_height_ncep_gfswave016?.[matchedIdx] ?? "";
            todoSurfVal = ecmwfVal;
          }
        }
      } catch (err) {
        console.error("Error al rescatar previsiones satélite para Nadador:", err);
      }
    }

    const derivaSuffix = swimmerSentidoDeriva === 'poniente' ? ' | Deriva: Poniente (Torremolinos)' : swimmerSentidoDeriva === 'levante' ? ' | Deriva: Levante (Puerto)' : '';
    let sesgoAutomatico = '';
    if (!swimmerIsOnlyMessage && swimmerRealOlas && hourForecast) {
      const swimmerObsWave = swimmerScaleToMeters(swimmerRealOlas) || 0.45;
      const swimmerAppWave = Number(hourForecast.swellH);
      if (Number.isFinite(swimmerAppWave)) {
        const waveDiff = Math.abs(swimmerObsWave - swimmerAppWave);
        if (waveDiff <= 0.10) {
          sesgoAutomatico = ` | Sesgo: Clavada (Δ ${waveDiff.toFixed(2)}m)`;
        } else if (swimmerAppWave > swimmerObsWave) {
          sesgoAutomatico = ` | Sesgo: Sobredimensionada (Δ ${waveDiff.toFixed(2)}m)`;
        } else {
          sesgoAutomatico = ` | Sesgo: Subdimensionada (Δ ${waveDiff.toFixed(2)}m)`;
        }
      }
    }
    const sesgoSuffix = swimmerBiasChip === 'over' ? ' | Sesgo: Sobredimensionada' : swimmerBiasChip === 'under' ? ' | Sesgo: Subdimensionada' : swimmerBiasChip === 'accurate' ? ' | Sesgo: Clavada' : sesgoAutomatico;

    const slotId = generateCanonicalSlotId(swimmerPlaya, swimmerFechaNado, swimmerHoraNado);
    const payload = {
      idRegistro: slotId,
      fechaHora: `${swimmerFechaNado} ${swimmerHoraNado}`,
      fecha: swimmerFechaNado,
      fechaNado: swimmerFechaNado,
      horaNado: swimmerHoraNado,
      playa: swimmerPlaya,
      realOlas: swimmerIsOnlyMessage ? "" : swimmerRealOlas,
      realResaca: swimmerIsOnlyMessage ? "" : swimmerRealResaca,
      realCorriente: swimmerIsOnlyMessage ? "" : swimmerRealCorriente,
      realVientoFza: "",
      realVientoDir: "",
      sensaciones: swimmerIsOnlyMessage 
        ? `[Nombre: ${swimmerName.trim() || 'Anónimo'} | Medusas: - | Agua: -] ${swimmerSensaciones}`
        : `[Nombre: ${swimmerName.trim() || 'Anónimo'} | Medusas: ${swimmerMedusas} | Agua: ${swimmerAgua}${derivaSuffix}${sesgoSuffix}] ${swimmerSensaciones}`,
      origenDato: swimmerIsOnlyMessage ? "Nadador: Mensaje" : "Nadador: Reporte",
      appScore: hourForecast ? hourForecast.hourScore : "",
      appOlas: hourForecast ? hourForecast.swellH : "",
      appEnergia: hourForecast ? hourForecast.waveEnergy : "",
      appVientoNudos: hourForecast ? hourForecast.windS : "",
      appVientoDir: hourForecast ? hourForecast.windDir : "",
      notasCalibracion: swimmerIsOnlyMessage ? "Mensaje libre de nadador" : `Reporte público de nadador${derivaSuffix}${sesgoSuffix}`,
      boyaAltura: (isSwimmerToday && latestBuoyHeight) ? latestBuoyHeight : (ecmwfVal || (hourForecast ? hourForecast.swellH : "")), 
      boyaPeriodo: isSwimmerToday ? (latestBuoyPeriod || "") : "",
      boyaDireccion: (isSwimmerToday && latestBuoyDir !== null && latestBuoyDir !== undefined) ? latestBuoyDir : (hourForecast && hourForecast.swellDir !== undefined ? hourForecast.swellDir : ""),
      boyaTemp: isSwimmerToday ? (latestBuoyTemp || "") : "",
      modelEcmwfOlas: ecmwfVal,
      modelGfsOlas: gfsVal,
      modelTodoSurfOlas: todoSurfVal
    };

    try {
      await fetch(WEBHOOK_URL, {
        method: 'POST',
        mode: 'no-cors', 
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(payload)
      });
      
      setSwimmerReportStatus({ type: 'success', text: '¡Tu reporte ha sido enviado con éxito! Muchas gracias.' });
      setSwimmerSensaciones('');
      setSwimmerName('');
      setSwimmerSentidoDeriva('none');
      setSwimmerBiasChip(null);
      setSwimmerRealOlas(null);
      
      setTimeout(() => {
        fetchCalibrationHistory();
        setIsSwimmerModalOpen(false);
        setSwimmerIsOnlyMessage(false);
        setSwimmerRealResaca(1);
        setSwimmerRealCorriente(1);
        setSwimmerMedusas('Ninguna');
        setSwimmerAgua('Limpia');
        setSwimmerReportStatus(null);
        setIsSendingSwimmerReport(false);
      }, 2500);
    } catch (err) {
      setSwimmerReportStatus({ type: 'error', text: `Error de conexión: ${err.message}` });
      setIsSendingSwimmerReport(false);
    }
  };

  async function handleSyncBuoy() {
    setIsSyncingBuoy(true);
    const now = new Date();
    const currentHourStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
    
    const payload = {
      horaNado: currentHourStr,
      playa: selectedBeach,
      realOlas: "",
      realResaca: "",
      realCorriente: "",
      realVientoFza: "",
      realVientoDir: "",
      sensaciones: "Sincronización automática de boya",
      origenDato: "Boya: Sincronización",
      appScore: "",
      appOlas: "",
      appEnergia: "",
      appVientoNudos: "",
      appVientoDir: "",
      notasCalibracion: "Actualización forzada de boya real",
      boyaAltura: latestBuoyHeight || "", 
      boyaPeriodo: latestBuoyPeriod || "",
      boyaDireccion: (latestBuoyDir && Number(latestBuoyDir) !== 110) ? String(latestBuoyDir) : (currentDayData && currentDayData.hourly && currentDayData.hourly[0] ? String(Math.round(currentDayData.hourly[0].swellDir)) : ""),
      boyaTemp: latestBuoyTemp || "",
      modelEcmwfOlas: "",
      modelGfsOlas: "",
      modelTodoSurfOlas: ""
    };

    try {
      await fetch(WEBHOOK_URL, {
        method: 'POST',
        mode: 'no-cors', 
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(payload)
      });
      setTimeout(() => {
        fetchCalibrationHistory();
        setIsSyncingBuoy(false);
      }, 2000);
    } catch (err) {
      console.error("Error al sincronizar boya:", err);
      setIsSyncingBuoy(false);
    }
  };



  const currentDayData = beachData?.[selectedDay] ?? null;

  // Renderizador de Widgets de Utilidad (Estado Real, Webcams en Directo y Socorrista Virtual)
  const renderExternalLinksCards = () => (
    <>
      {/* Tarjeta: Estado Real (Lectura Física) */}
      <div className="bg-white p-5 rounded-2xl shadow-sm border border-slate-200">
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-slate-500 font-bold flex items-center gap-2 uppercase tracking-wide text-xs">
            <Anchor size={16} className="text-blue-500"/> Estado Real
          </h3>
          <span className="text-[10px] text-slate-400 font-medium">Lectura Física</span>
        </div>
        
        <div className="space-y-3">
          <a 
            href="https://portus.puertos.es/#/" 
            target="_blank" 
            rel="noreferrer"
            className="flex items-center justify-between p-3 rounded-xl border border-slate-100 hover:border-blue-200 hover:bg-blue-50 transition-all group cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <span className="relative flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500"></span>
              </span>
              <span className="font-bold text-slate-700 text-sm group-hover:text-blue-700">Boya de Málaga</span>
            </div>
            <ArrowUpRight size={16} className="text-slate-400 group-hover:text-blue-500" />
          </a>

          <a 
            href="https://tablademareas.com/es/malaga/malaga" 
            target="_blank" 
            rel="noreferrer"
            className="flex items-center justify-between p-3 rounded-xl border border-slate-100 hover:border-blue-200 hover:bg-blue-50 transition-all group cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <Droplets size={16} className="text-blue-400" />
              <span className="font-bold text-slate-700 text-sm group-hover:text-blue-700">Tabla de Mareas</span>
            </div>
            <ArrowUpRight size={16} className="text-slate-400 group-hover:text-blue-500" />
          </a>
        </div>
      </div>

      {/* Tarjeta: Webcams en Directo */}
      <div className="bg-white p-5 rounded-2xl shadow-sm border border-slate-200">
        <div className="flex justify-between items-center mb-3.5">
          <h3 className="text-slate-500 font-bold flex items-center gap-2 uppercase tracking-wide text-xs">
            <Video size={16} className="text-rose-500"/> Webcams en Directo
          </h3>
          <span className="text-[10px] text-rose-600 font-bold flex items-center gap-1.5 bg-rose-50 px-2.5 py-0.5 rounded-full border border-rose-100 animate-pulse">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span> EN VIVO
          </span>
        </div>
        
        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-2.5">
          <a 
            href="https://meteo365.es/livecams/malaga-misericordia.php" 
            target="_blank" 
            rel="noreferrer"
            className="flex items-center justify-between p-2.5 rounded-xl border border-slate-100 hover:border-rose-200 hover:bg-rose-50/40 transition-all group cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <span className="text-base">📹</span>
              <div>
                <span className="font-bold text-slate-700 text-xs block group-hover:text-rose-700">La Misericordia</span>
                <span className="text-[9px] text-slate-400 block">Málaga • Paseo Antonio Banderas</span>
              </div>
            </div>
            <ArrowUpRight size={15} className="text-slate-400 group-hover:text-rose-500 shrink-0" />
          </a>

          <a 
            href="https://meteo365.es/livecams/malaga.php" 
            target="_blank" 
            rel="noreferrer"
            className="flex items-center justify-between p-2.5 rounded-xl border border-slate-100 hover:border-rose-200 hover:bg-rose-50/40 transition-all group cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <span className="text-base">📹</span>
              <div>
                <span className="font-bold text-slate-700 text-xs block group-hover:text-rose-700">La Malagueta</span>
                <span className="text-[9px] text-slate-400 block">Málaga • Bahía de Málaga</span>
              </div>
            </div>
            <ArrowUpRight size={15} className="text-slate-400 group-hover:text-rose-500 shrink-0" />
          </a>

          <a 
            href="https://meteo365.es/livecams/torremolinos-bajondillo.php" 
            target="_blank" 
            rel="noreferrer"
            className="flex items-center justify-between p-2.5 rounded-xl border border-slate-100 hover:border-rose-200 hover:bg-rose-50/40 transition-all group cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <span className="text-base">📹</span>
              <div>
                <span className="font-bold text-slate-700 text-xs block group-hover:text-rose-700">El Bajondillo</span>
                <span className="text-[9px] text-slate-400 block">Torremolinos • Costa del Sol</span>
              </div>
            </div>
            <ArrowUpRight size={15} className="text-slate-400 group-hover:text-rose-500 shrink-0" />
          </a>
        </div>
      </div>
    </>
  );

  // HITO 53.5 / 53.6: Socorrista Virtual a ancho completo bajo Playa/Clima en PC (sin huecos) + descripción para neófitos
  const renderVirtualLifeguardCard = () => (
    <div className="bg-gradient-to-br from-blue-50 to-indigo-50 p-5 rounded-2xl border border-blue-200 shadow-sm relative overflow-hidden">
      <div className="absolute top-0 right-0 p-4 opacity-5 pointer-events-none">
        <Bot size={80} />
      </div>
      <div className={`relative z-10 flex flex-col gap-3.5 ${!hasRequestedAi ? 'sm:flex-row sm:items-center sm:justify-between' : ''}`}>
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-bold text-blue-900 flex items-center gap-2 text-sm">
              <Bot className="text-blue-600 shrink-0" size={20} />
              Socorrista Virtual
            </h3>
            <span className="text-[10px] text-blue-600 font-semibold bg-blue-100/80 border border-blue-200/70 px-2 py-0.5 rounded-md shrink-0">IA Generativa</span>
          </div>
          <p className="text-xs text-slate-600 font-medium leading-snug max-w-xl">
            Resumen en lenguaje sencillo del estado del mar hoy y consejos prácticos antes de entrar al agua.
          </p>
        </div>

        <div className={!hasRequestedAi ? 'shrink-0' : 'w-full'}>
          {!hasRequestedAi ? (
            <button 
              onClick={handleAskExpert}
              className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 text-white font-bold py-2.5 px-5 rounded-xl transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer text-sm"
            >
              <Bot size={18} /> Consultar previsión 
            </button>
          ) : isAiLoading ? (
            <div className="flex items-center gap-2 text-blue-600/70 p-2">
              <Loader2 size={18} className="animate-spin" />
              <span className="text-sm font-bold">El experto está evaluando la playa...</span>
            </div>
          ) : expertAdviceIsError ? (
            <div className="space-y-2">
              <p className="text-amber-900 text-xs leading-relaxed font-semibold bg-amber-50 p-3.5 rounded-xl border border-amber-200">
                ⚠️ {expertAdvice}
              </p>
              <button
                type="button"
                onClick={handleAskExpert}
                className="w-full sm:w-auto text-xs font-bold text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <RefreshCw size={14} /> Reintentar consulta
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-blue-900 text-sm leading-relaxed font-medium bg-white/70 p-4 rounded-xl border border-blue-100/70 shadow-sm">
                "{expertAdvice}"
              </p>
              <button
                type="button"
                onClick={async () => {
                  if (!expertAdvice) return;
                  try {
                    await navigator.clipboard?.writeText(expertAdvice);
                    setCopiedAdvice(true);
                    setTimeout(() => setCopiedAdvice(false), 2000);
                  } catch (e) {}
                }}
                className="w-full sm:w-auto text-xs font-bold text-blue-700 bg-white/80 hover:bg-white border border-blue-200 rounded-lg px-3 py-2 flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Copy size={14} /> {copiedAdvice ? '✓ ¡Consejo copiado!' : 'Copiar consejo'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  // HITO 53.4: Helper unificado de temperatura del agua activa (Boya en vivo > Portus > Histórica > Satélite)
  const getActiveWaterTempValue = () => {
    const liveWaterNum = activeBuoyReading && activeBuoyReading.tempAgua !== null && activeBuoyReading.tempAgua !== undefined
      ? Number(activeBuoyReading.tempAgua)
      : null;
    if (liveWaterNum !== null && !isNaN(liveWaterNum)) return liveWaterNum;
    const portusTempNum = portusRealData && portusRealData.tempAgua !== null && portusRealData.tempAgua !== undefined && portusRealData.tempAgua !== ''
      ? parseFloat(String(portusRealData.tempAgua).replace(',', '.'))
      : null;
    if (portusTempNum !== null && !isNaN(portusTempNum)) return portusTempNum;
    const buoyTempNum = latestBuoyTemp !== null && latestBuoyTemp !== undefined && latestBuoyTemp !== ''
      ? parseFloat(String(latestBuoyTemp).replace(',', '.'))
      : null;
    if (buoyTempNum !== null && !isNaN(buoyTempNum)) return buoyTempNum;
    return parseFloat(currentDayData?.temps?.water) || 19;
  };

  // HITO 53.4: Feed de Comunidad OpenWater como bloque reutilizable (en móvil sale justo tras las horas; en PC abajo a ancho completo)
  const renderCommunityFeed = (spacingClass = "mt-8") => (
    <div id="comunidad-openwater-feed" className={`${spacingClass} scroll-mt-4 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-sm space-y-6`}>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-100 pb-4 gap-4">
        <div>
          <h2 className="text-lg font-black text-slate-800 flex items-center gap-2">
            <Waves className="text-blue-600 animate-pulse" size={22} />
            Comunidad OpenWater: ¿Cómo está el mar hoy?
          </h2>
          <p className="text-slate-500 text-xs font-semibold mt-1">
            Reportes en tiempo real y sensaciones de los propios nadadores en la orilla.
          </p>
          <span className="inline-flex items-center gap-1.5 mt-2 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600">
            📏 Escala reportes: 1/5 = Calma · 5/5 = Muy fuerte
          </span>
        </div>
        <button
          onClick={() => openSwimmerReportPrefilled(selectedBeach, getIsoDateString())}
          className="w-full md:w-auto bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 px-5 rounded-xl transition-all shadow-md hover:shadow-lg text-xs flex items-center justify-center gap-2 shrink-0"
        >
          <Bot size={16} />
          ¿Has nadado hoy? Reportar estado
        </button>
      </div>

      {/* Feed de reportes */}
      {(() => {
        const latestAlert = calibrationHistory.find(item => {
          const p = String(item.playa || '').toLowerCase().trim();
          const isMatch = !p || p === 'todas' || p === selectedBeach.toLowerCase() || p.includes(selectedBeach.toLowerCase()) || selectedBeach.toLowerCase().includes(p);
          return isMatch && getRecordType(item) === 'admin_alert';
        });
        
        const filteredReports = calibrationHistory.filter(item => {
          const itemPlaya = (item.playa || '').toString().toLowerCase().trim();
          const targetPlaya = selectedBeach.toLowerCase();
          const isBeachMatch = !item.playa || itemPlaya === 'todas' || itemPlaya.includes(targetPlaya) || targetPlaya.includes(itemPlaya);
          const type = getRecordType(item);
          return isBeachMatch && (type === 'swimmer_report' || type === 'swimmer_msg' || type === 'admin_report');
        });

        let alertSeverityBadge = "bg-rose-100 text-rose-700 border-rose-200";
        let alertContainerClass = "bg-rose-50 border-rose-200 border-l-4 border-l-rose-500";
        let alertIcon = "⚠️";
        let alertText = "";

        if (latestAlert) {
          const rawNotes = String(latestAlert.notas || latestAlert.notasCalibracion || latestAlert.sensaciones || "").trim();
          alertText = rawNotes.replace('[ALERTA_OFICIAL]', '').replace(/\[(INFO|WARNING|DANGER|CRITICAL)\]/gi, '').trim() || 'Aviso oficial de seguridad';
          
          if (rawNotes.includes('[DANGER]') || rawNotes.includes('[CRITICAL]')) {
            alertSeverityBadge = "bg-red-100 text-red-700 border border-red-300";
            alertContainerClass = "bg-red-50 border-red-200 border-l-4 border-l-red-600";
            alertIcon = "🚨";
          } else if (rawNotes.includes('[INFO]')) {
            alertSeverityBadge = "bg-blue-100 text-blue-700 border border-blue-300";
            alertContainerClass = "bg-blue-50 border-blue-200 border-l-4 border-l-blue-500";
            alertIcon = "ℹ️";
          } else {
            alertSeverityBadge = "bg-amber-100 text-amber-800 border border-amber-300";
            alertContainerClass = "bg-amber-50 border-amber-200 border-l-4 border-l-amber-500";
            alertIcon = "⚠️";
          }
        }

        return (
          <>
            {latestAlert && (
              <div className={`mb-5 rounded-2xl p-4 shadow-sm text-left flex items-start gap-3 w-full border ${alertContainerClass}`}>
                <span className="text-xl shrink-0">{alertIcon}</span>
                <div className="flex-grow">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <span className={`inline-block text-[8px] font-black px-2 py-0.5 rounded-full uppercase tracking-wider ${alertSeverityBadge}`}>
                      Alerta Oficial del Administrador
                    </span>
                    {String(latestAlert.playa || '').toLowerCase() === 'todas' && (
                      <span className="text-[8px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md">
                        🌎 Toda la costa
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-bold text-slate-800 leading-tight">
                    {alertText}
                  </p>
                  <span className="block text-[8px] text-slate-400 font-semibold mt-1">
                    Registrado: {formatFriendlyDate(latestAlert.timestamp || latestAlert.fechaRegistro || latestAlert.fecha)}
                  </span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {isCalHistoryLoading ? (
                <div className="col-span-full flex items-center justify-center py-10 gap-2 text-slate-400">
                  <Loader2 className="animate-spin" size={18} />
                  <span className="text-xs font-bold">Cargando reportes de la comunidad...</span>
                </div>
              ) : filteredReports.length === 0 ? (
                <div className="col-span-full text-center py-10 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                  <p className="text-xs text-slate-400 font-bold">No hay reportes de nadadores hoy para esta playa.</p>
                  <p className="text-[11px] text-slate-400 mt-1">Sé el primero en informar a la comunidad sobre el estado del agua.</p>
                </div>
              ) : (
                filteredReports
                  .slice(0, visibleReportsCount)
                  .map((item, idx) => {
                    const recType = getRecordType(item);
                    const parsed = parseSwimmerSensaciones(item.sensaciones);
                    
                    let bgClass = "bg-slate-50 border-slate-200/60 hover:bg-blue-50/10 hover:border-blue-100";
                    let typeBadge = null;
                    
                    if (recType === 'buoy_sync') {
                      bgClass = "bg-blue-50/20 border-blue-100/50 hover:bg-blue-50/35 hover:border-blue-200";
                      typeBadge = (
                        <span className="inline-block text-[8px] font-black text-blue-600 bg-blue-100/60 px-2 py-0.5 rounded-full uppercase tracking-wider">
                          ⚓ Lectura Boya
                        </span>
                      );
                    } else if (recType === 'swimmer_msg') {
                      bgClass = "bg-indigo-50/10 border-indigo-100/50 hover:bg-indigo-50/20 hover:border-indigo-200";
                      typeBadge = (
                        <span className="inline-block text-[8px] font-black text-indigo-500 bg-indigo-50 px-2 py-0.5 rounded-full uppercase tracking-wider">
                          💬 Mensaje
                        </span>
                      );
                    } else if (recType === 'admin_report') {
                      bgClass = "bg-violet-50/10 border-violet-100/50 hover:bg-violet-50/20 hover:border-violet-200";
                      typeBadge = (
                        <span className="inline-block text-[8px] font-black text-violet-600 bg-violet-100/60 px-2 py-0.5 rounded-full uppercase tracking-wider">
                          📋 Calibración
                        </span>
                      );
                    } else {
                      bgClass = "bg-slate-50 border-slate-200/60 hover:bg-blue-50/10 hover:border-blue-100";
                      typeBadge = (
                        <span className="inline-block text-[8px] font-black text-emerald-600 bg-emerald-100/60 px-2 py-0.5 rounded-full uppercase tracking-wider">
                          👤 Reporte Nado
                        </span>
                      );
                    }

                    return (
                      <div key={idx} className={`${bgClass} p-4 rounded-xl border shadow-sm flex flex-col justify-between transition-all text-left`}>
                        <div className="space-y-3">
                          <div className="flex justify-between items-center text-xs">
                            <div className="flex items-center gap-1.5 font-bold text-slate-700">
                              <span className="text-sm">
                                {recType === 'buoy_sync' ? '⚓' : recType === 'admin_report' ? '📋' : recType === 'swimmer_msg' ? '💬' : '👤'}
                              </span>
                              <span>
                                {recType === 'buoy_sync' ? 'Boya Real Málaga' : (String(item.origenDato || '').startsWith('Admin') ? 'Admin' : (parsed.nombre && parsed.nombre !== 'Anónimo' ? parsed.nombre : 'Nadador Anónimo'))}
                              </span>
                              {typeBadge}
                            </div>
                            <span className="text-[10px] font-bold text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded-full">
                              Nado: {formatSwimFriendly(item.fechaNado || item.fechaRegistro || item.timestamp || item.fecha, item.horaNado)}
                            </span>
                          </div>

                          {recType === 'buoy_sync' ? (
                            <div className="grid grid-cols-3 gap-2 border-y border-blue-100/60 py-2 my-2 text-center text-xs bg-white/50 rounded-lg">
                              <div>
                                <span className="block text-[8px] font-bold text-slate-400 uppercase">Altura</span>
                                <span className="font-black text-blue-600">{parseBoyaNum(item.boyaAltura, 0.05, 15) !== null ? `${parseBoyaNum(item.boyaAltura, 0.05, 15).toFixed(2)}m` : '—'}</span>
                              </div>
                              <div>
                                <span className="block text-[8px] font-bold text-slate-400 uppercase">Periodo</span>
                                <span className="font-black text-slate-600">{formatBoyaPeriod(item.boyaPeriodo)}</span>
                              </div>
                              <div>
                                <span className="block text-[8px] font-bold text-slate-400 uppercase">Temp</span>
                                <span className="font-black text-indigo-600">{formatBoyaTemp(item.boyaTemp) !== '—' ? `${formatBoyaTemp(item.boyaTemp)}ºC` : '—'}</span>
                              </div>
                            </div>
                          ) : (recType === 'swimmer_msg') ? (
                            null
                          ) : recType === 'swimmer_report' ? (
                            <div className="flex flex-wrap gap-1.5">
                              <span className="px-2 py-0.5 bg-blue-50 border border-blue-100 text-[10px] font-bold text-blue-700 rounded-md">
                                🌊 Olas: {item.realOlas}/5
                              </span>
                              <span className="px-2 py-0.5 bg-red-50 border border-red-100 text-[10px] font-bold text-red-700 rounded-md">
                                🔄 Resaca: {item.realResaca}/5
                              </span>
                              <span className="px-2 py-0.5 bg-indigo-50 border border-indigo-100 text-[10px] font-bold text-indigo-700 rounded-md">
                                🧭 Deriva: {item.realCorriente}/5
                              </span>
                              <span className="px-2 py-0.5 bg-rose-50 border border-rose-100 text-[10px] font-bold text-rose-700 rounded-md">
                                🪼 Medusas: {parsed.medusas}
                              </span>
                              <span className="px-2 py-0.5 bg-emerald-50 border border-emerald-100 text-[10px] font-bold text-emerald-700 rounded-md">
                                🧼 Agua: {parsed.agua}
                              </span>
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              <span className="px-2 py-0.5 bg-blue-50 border border-blue-100 text-[10px] font-bold text-blue-700 rounded-md">
                                🌊 Olas: {item.realOlas}/5
                              </span>
                              <span className="px-2 py-0.5 bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-700 rounded-md">
                                💨 Viento: {item.realVientoFza || '—'}
                              </span>
                              <span className="px-2 py-0.5 bg-indigo-50 border border-indigo-100 text-[10px] font-bold text-indigo-700 rounded-md">
                                🧭 Deriva: {item.realCorriente}/5
                              </span>
                            </div>
                          )}

                          {(() => {
                            const isSwimmerType = recType === 'swimmer_report' || recType === 'swimmer_msg';
                            const displayComment = isSwimmerType ? parsed.comentario : String(item.sensaciones !== null && item.sensaciones !== undefined ? item.sensaciones : '');
                            
                            if (displayComment && recType !== 'buoy_sync') {
                              return (
                                <p className="text-xs text-slate-600 font-medium leading-relaxed italic border-l-2 border-blue-200 pl-2">
                                  "{displayComment}"
                                </p>
                              );
                            }
                            return null;
                          })()}
                        </div>

                        <div className="mt-3 pt-3 border-t border-slate-200/40 flex justify-between items-center text-[9px] text-slate-400 font-semibold">
                          <span>Origen: <strong className="text-indigo-500 font-semibold">{item.origenDato}</strong></span>
                          <span>
                            Reportado: <strong>{formatFriendlyDate(item.timestamp || item.fechaRegistro || item.fecha)}</strong>
                          </span>
                        </div>
                      </div>
                    );
                  })
              )}
            </div>

            {filteredReports.length > visibleReportsCount && (
              <div className="flex justify-center mt-6">
                <button
                  type="button"
                  onClick={() => setVisibleReportsCount(prev => prev + 3)}
                  className="bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-800 font-bold py-2 px-5 rounded-xl border border-slate-200 shadow-sm transition-all text-xs flex items-center gap-1.5"
                >
                  <span>Mostrar más comentarios</span>
                  <ChevronDown size={14} />
                </button>
              </div>
            )}
          </>
        );
      })()}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-100 font-sans flex flex-col">
      
      {/* BANNER BETA */}
      <div className="bg-slate-900 text-amber-400 text-xs text-center py-2 px-4 font-medium flex items-center justify-center gap-2">
        <AlertTriangle size={14} />
        <span>🚧 <strong>App en Fase Beta:</strong> Datos experimentales. Por favor, danos feedback tras tus nados usando el formulario de abajo.</span>
      </div>

      <div className="p-4 md:p-8 flex-grow w-full max-w-6xl mx-auto space-y-6">
        
        <header className="flex flex-col md:flex-row justify-between items-center bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
          <div className="flex items-center gap-3 mb-4 md:mb-0">
            <div className="bg-blue-600 p-3 rounded-xl text-white shadow-md">
              <Waves size={28} />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-800 tracking-tight">OpenWater Tracker</h1>
              <p className="text-slate-500 text-sm font-medium">Pronóstico en tiempo real para nadadores</p>
              {lastUpdatedAt && (
                <p className="text-[11px] text-slate-400 mt-1 font-medium" title="Última lectura correcta de satélites">
                  Actualizado: {lastUpdatedAt.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-row items-center gap-2 md:gap-3 w-full md:w-auto">
            <button 
              type="button"
              onClick={() => setIsPushModalOpen(true)}
              className="shrink-0 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold py-2.5 px-3 md:px-4 rounded-xl transition-colors border border-blue-200 flex items-center justify-center gap-2 shadow-sm"
              title="Alertas Inteligentes Web Push a 5 Días"
              aria-label="Alertas inteligentes a 5 días"
            >
              <BellRing size={18} className="text-blue-600 animate-pulse" />
              <span className="hidden sm:inline">Alertas 5d</span>
            </button>

            <button 
              type="button"
              onClick={() => setIsModalOpen(true)}
              className="shrink-0 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold py-2.5 px-3 md:px-4 rounded-xl transition-colors border border-indigo-100 flex items-center justify-center gap-2"
              title="Guía Local del Mar"
              aria-label="Guía Local del Mar"
            >
              <BookOpen size={18} />
              <span className="hidden sm:inline">Guía Local</span>
            </button>

            <button
              type="button"
              onClick={() => setDataRefreshKey((k) => k + 1)}
              disabled={isLoading}
              className="shrink-0 bg-white hover:bg-slate-50 text-slate-700 font-bold py-2.5 px-3 rounded-xl transition-colors border border-slate-200 flex items-center justify-center gap-2 disabled:opacity-50"
              title="Volver a pedir datos a los satélites"
              aria-label="Actualizar datos del satélite"
            >
              <RefreshCw size={18} className={isLoading ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">Actualizar</span>
            </button>

            {/* HITO 52.3: Desplegable Personalizado de Playas (Opción 3: limpio cerrado + etiqueta discreta al abrir + orden geográfico) */}
            <div className="relative flex-1 md:flex-none w-full md:w-auto">
              <button
                type="button"
                onClick={() => setIsBeachDropdownOpen(prev => !prev)}
                aria-haspopup="listbox"
                aria-expanded={isBeachDropdownOpen}
                className="flex items-center justify-between gap-2 bg-slate-100 hover:bg-slate-200/70 transition-colors p-2 px-3 rounded-xl w-full md:min-w-[16rem] md:max-w-[22rem] border border-slate-200 cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <MapPin className="text-slate-400 shrink-0" size={19} />
                  <span className="font-bold text-slate-700 py-1 truncate text-sm">
                    {(CALIBRATION_BEACHES_LIST.find(b => b.key === selectedBeach)?.fullLabel) || 'La Misericordia'}
                  </span>
                </span>
                <ChevronDown
                  size={17}
                  className={`text-slate-400 shrink-0 transition-transform duration-150 ${isBeachDropdownOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {isBeachDropdownOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setIsBeachDropdownOpen(false)}
                  />
                  <div
                    role="listbox"
                    className="absolute right-0 mt-1.5 w-full min-w-[260px] bg-white rounded-2xl shadow-xl border border-slate-200 py-1.5 z-50 overflow-hidden animate-in fade-in slide-in-from-top-1 duration-150"
                  >
                    {CALIBRATION_BEACHES_LIST.map(b => {
                      const isSel = b.key === selectedBeach;
                      const bTag = getBeachCalibrationTag(b.key);
                      return (
                        <button
                          key={b.key}
                          type="button"
                          role="option"
                          aria-selected={isSel}
                          onClick={() => {
                            handleSelectBeach(b.key);
                            setIsBeachDropdownOpen(false);
                          }}
                          className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${isSel ? 'bg-blue-50/80 text-blue-800 font-black' : 'text-slate-700 font-semibold hover:bg-slate-50'}`}
                        >
                          <span className="truncate">{b.fullLabel}</span>
                          <span className={`shrink-0 px-2 py-0.5 rounded-full border text-[10px] font-bold ${bTag.badgeClass}`}>
                            {bTag.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* BARRA DUAL DE ESTADO ACTUAL: PREVISIÓN AHORA VS. LECTURA REAL IN SITU (HITO 52.1) */}
        {!isLoading && currentNowData && (() => {
          const shortBeachName = (BEACHES[selectedBeach]?.name || '').split(',')[0];
          const realTimeLabel = (() => {
            const cleaned = cleanHourString(activeBuoyReading?.horaStr || '');
            return cleaned ? `${cleaned}h` : '';
          })();
          const hasAnyRealSensor = activeBuoyReading && (
            activeBuoyReading.altura !== null ||
            activeBuoyReading.vientoNudos !== null ||
            activeBuoyReading.tempAire !== null ||
            activeBuoyReading.tempAgua !== null
          );

          const nowWaveHuman = getWaveHumanLabel(currentNowData.wave);
          const nowWindKmh = Number.isFinite(Number(currentNowData.wind)) ? Math.round(Number(currentNowData.wind) * 1.852) : null;

          return (
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden animate-in fade-in zoom-in duration-300">
              {/* Fila 1: Previsión para la hora actual en la playa seleccionada */}
              <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-center md:justify-start gap-x-5 gap-y-1.5 text-sm">
                <span className="inline-flex items-center gap-1.5 font-extrabold text-indigo-700 bg-indigo-50 border border-indigo-200/70 px-2 py-0.5 rounded-lg uppercase tracking-wide text-[11px] shrink-0">
                  🔮 Previsión ahora · {shortBeachName}
                </span>
                <div className="flex items-center gap-1.5 font-bold text-slate-700">
                  <Waves size={15} className="text-blue-500"/> Orilla {currentNowData.wave}m
                  {nowWaveHuman && <span className="text-xs text-slate-500 font-semibold">({nowWaveHuman})</span>}
                </div>
                <div className="flex items-center gap-1.5 font-bold text-slate-700">
                  <Wind size={15} className="text-slate-400"/> Viento {currentNowData.wind} kts
                  <span className="text-xs text-slate-400 font-medium">
                    ({nowWindKmh !== null ? `${nowWindKmh} km/h · ` : ''}{currentNowData.dirStr})
                  </span>
                </div>
                <div className="flex items-center gap-1.5 font-bold text-slate-700">
                  <Thermometer size={15} className="text-orange-500"/> Aire {currentNowData.temp}ºC
                </div>
              </div>

              {/* Fila 2: Lectura Real In Situ de Puertos del Estado (Boya 1514 + Dique Levante 4505) */}
              <div className="px-3.5 py-2.5 bg-emerald-50/45 border-t border-slate-100 flex flex-wrap items-center justify-center md:justify-between gap-x-5 gap-y-1.5 text-sm">
                <div className="flex flex-wrap items-center justify-center md:justify-start gap-x-5 gap-y-1.5">
                  <span className="inline-flex items-center gap-1.5 font-extrabold text-emerald-800 bg-emerald-100/90 border border-emerald-300/70 px-2 py-0.5 rounded-lg uppercase tracking-wide text-[11px] shrink-0">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                    Lectura real · Puerto{realTimeLabel ? ` (${realTimeLabel})` : ''}
                  </span>
                  {hasAnyRealSensor ? (
                    <>
                      {activeBuoyReading.altura !== null && (
                        <div className="flex items-center gap-1.5 font-bold text-slate-800" title="Altura significativa (Hm0) medida en mar abierto por la Boya 1514">
                          <Anchor size={14} className="text-cyan-600"/> Boya {activeBuoyReading.altura.toFixed(2)}m
                          <span className="text-[11px] text-slate-500 font-medium hidden sm:inline">(mar abierto)</span>
                        </div>
                      )}
                      {activeBuoyReading.vientoNudos !== null && (
                        <div className="flex items-center gap-1.5 font-bold text-slate-800" title="Viento real en Estación Meteo Dique Levante Sur (4505)">
                          <Wind size={15} className="text-cyan-600"/> Viento {activeBuoyReading.vientoNudos} kts
                          {activeBuoyReading.dirViento !== null && activeBuoyReading.dirViento !== undefined && (
                            <span className="text-xs text-slate-500 font-medium">({getWindDirection(Number(activeBuoyReading.dirViento))})</span>
                          )}
                        </div>
                      )}
                      {activeBuoyReading.tempAire !== null && (
                        <div className="flex items-center gap-1.5 font-bold text-slate-800" title="Temperatura del aire medida in situ en Dique Levante Sur (4505)">
                          <Thermometer size={15} className="text-amber-600"/> Aire {activeBuoyReading.tempAire.toFixed(1)}ºC
                        </div>
                      )}
                      {activeBuoyReading.tempAgua !== null && (
                        <div className="flex items-center gap-1.5 font-bold text-slate-800" title="Temperatura superficial del agua medida por la Boya 1514">
                          <Droplets size={15} className="text-blue-600"/> Agua {activeBuoyReading.tempAgua.toFixed(1)}ºC
                        </div>
                      )}
                    </>
                  ) : (
                    <span className="text-xs text-slate-500 font-medium">Sincronizando sensores reales de Puertos del Estado...</span>
                  )}
                </div>

                {/* Hito 53.2: Micro-ayuda (i) explicando la diferencia Orilla vs Boya */}
                <button
                  type="button"
                  onClick={() => setActiveInfoTip(activeInfoTip === 'orillaBoya' ? null : 'orillaBoya')}
                  className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded-full border transition-colors cursor-pointer shrink-0 ${
                    activeInfoTip === 'orillaBoya'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white/90 text-slate-600 border-slate-200 hover:border-blue-300 hover:text-blue-700'
                  }`}
                  title="¿Por qué la ola de la Boya y la de la Orilla suelen ser distintas?"
                >
                  <span>Orilla vs Boya</span>
                  <span className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9.5px] font-black ${
                    activeInfoTip === 'orillaBoya' ? 'bg-white text-blue-700' : 'bg-slate-100 text-slate-700'
                  }`}>i</span>
                </button>
              </div>

              {activeInfoTip === 'orillaBoya' && (
                <div className="px-3.5 py-2.5 bg-blue-50/90 border-t border-blue-200 text-xs text-slate-700 flex items-start justify-between gap-3 animate-in fade-in duration-200">
                  <div>
                    <strong className="text-blue-900 block mb-0.5">💡 ¿Por qué difieren la Ola en Orilla y la Boya del Puerto?</strong>
                    <span>La Boya 1514 mide mar abierto a varias millas de la costa. Al acercarse a tu playa, la forma de la bahía, los espigones y el viento de tierra amortiguan la ola. «Orilla» es la altura estimada real que encontrarás al entrar al agua.</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveInfoTip(null)}
                    className="text-blue-600 hover:text-blue-800 font-black px-1 cursor-pointer shrink-0"
                    aria-label="Cerrar explicación"
                  >
                    ✕
                  </button>
                </div>
              )}
            </div>
          );
        })()}

        {/* ALERTA DE TORMENTA GENERAL */}
        {!isLoading && !errorDetails && currentDayData?.hasStormRisk && (
          <div className="bg-yellow-400 border border-yellow-500 p-4 rounded-2xl shadow-md flex items-start gap-3 animate-pulse">
            <Zap className="text-yellow-900 shrink-0 mt-0.5" size={24} />
            <div>
              <h3 className="font-black text-yellow-900 uppercase">Peligro: Tormenta Eléctrica</h3>
              <p className="text-sm text-yellow-800 font-medium mt-1">
                El satélite detecta riesgo de caída de rayos en la costa durante el día de hoy. El agua es un conductor eléctrico letal. Se prohíbe terminantemente el baño en horas de tormenta.
              </p>
            </div>
          </div>
        )}

        {!isLoading && !errorDetails && isClimateDown && (
          <div className="bg-amber-50 border border-amber-200 p-4 rounded-2xl shadow-sm flex items-start gap-3 animate-in fade-in slide-in-from-top-4 duration-500">
            <AlertTriangle className="text-amber-500 shrink-0 mt-0.5" size={24} />
            <div>
              <h3 className="font-bold text-amber-800">Modo de Emergencia Activo</h3>
              <p className="text-sm text-amber-700 mt-1">
                El satélite global de clima está temporalmente fuera de servicio. Estamos mostrando <strong>solo las previsiones de oleaje y corrientes</strong>. Los datos de viento, temperatura y alertas volverán solos cuando el servidor se restaure.
              </p>
            </div>
          </div>
        )}

        {errorDetails && (
          <div className="bg-white p-6 rounded-2xl shadow-sm border-2 border-red-200 flex flex-col gap-4">
            <div className="flex items-center gap-3 text-red-600 border-b border-red-100 pb-4">
              <AlertTriangle size={28} className="shrink-0" />
              <div>
                <h2 className="font-bold text-lg">Error Crítico de Conexión</h2>
                <p className="text-sm text-red-500 font-medium">Ni siquiera el satélite de olas está respondiendo en este momento.</p>
              </div>
            </div>
            {errorDetails.general && (
              <p className="text-xs text-slate-500 font-mono mt-2 text-center border-t pt-4">
                Detalles: {errorDetails.general}
              </p>
            )}
            <button 
              onClick={() => window.location.reload()}
              className="mt-2 bg-red-100 hover:bg-red-200 text-red-700 font-bold py-3 rounded-xl transition-colors"
            >
              Reintentar Conexión
            </button>
          </div>
        )}

        {isLoading && !errorDetails ? (
          <div className="flex flex-col items-center justify-center py-24 bg-white rounded-2xl shadow-sm border border-slate-200">
            <Loader2 className="animate-spin text-blue-600 mb-4" size={48} />
            <p className="text-slate-500 font-medium animate-pulse text-lg">Conectando con satélites...</p>
          </div>
        ) : currentDayData && !errorDetails && (
          <>
            {/* Hito 53.2: Fila pura de días (sin Boya vs Previsiones mezclado) + Píldora-reclamo a Reportes de la Comunidad */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 mb-2">
              <div className="flex flex-wrap gap-2">
                {beachData.map((day, idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      setActiveTab('forecast');
                      handleDayChange(idx);
                    }}
                    className={`px-3.5 py-2 sm:px-5 sm:py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center gap-1.5 sm:gap-2 cursor-pointer ${
                      activeTab === 'forecast' && selectedDay === idx 
                        ? 'bg-blue-600 text-white shadow-md' 
                        : idx === 0 
                          ? 'bg-slate-200 text-slate-600 hover:bg-slate-300 border border-slate-300' 
                          : 'bg-white text-slate-500 border border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {idx === 0 ? <History size={16} /> : <CalendarDays size={16} />}
                    {day.dayLabel}
                  </button>
                ))}
              </div>

              {(() => {
                const todayIso = getIsoDateString(new Date());
                const shortBeachName = (BEACHES[selectedBeach]?.name || '').split(',')[0];
                const targetPlaya = selectedBeach.toLowerCase();
                const beachReports = calibrationHistory.filter(item => {
                  const itemPlaya = (item.playa || '').toString().toLowerCase().trim();
                  const isBeachMatch = !item.playa || itemPlaya === 'todas' || itemPlaya.includes(targetPlaya) || targetPlaya.includes(itemPlaya);
                  const type = getRecordType(item);
                  return isBeachMatch && (type === 'swimmer_report' || type === 'swimmer_msg' || type === 'admin_report');
                });
                const todayReports = beachReports.filter(item => {
                  const ts = parseLogTimestamp(item);
                  if (!ts) return false;
                  return getIsoDateString(new Date(ts)) === todayIso;
                });

                const scrollToCommunityFeed = () => {
                  const target = document.getElementById('comunidad-openwater-feed');
                  if (target) {
                    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }
                };

                if (todayReports.length > 0) {
                  const latestTs = parseLogTimestamp(todayReports[0]);
                  const diffMins = latestTs ? Math.max(1, Math.round((Date.now() - latestTs) / 60000)) : null;
                  const agoTxt = diffMins !== null
                    ? (diffMins < 60 ? `hace ${diffMins} min` : `hace ${Math.floor(diffMins / 60)}h`)
                    : '';
                  return (
                    <button
                      type="button"
                      onClick={scrollToCommunityFeed}
                      className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300/80 text-emerald-800 text-xs font-extrabold flex items-center justify-between lg:justify-center gap-2 transition-colors shadow-xs cursor-pointer shrink-0"
                      title="Bajar directamente a los reportes reales de los nadadores"
                    >
                      <span>
                        💬 {todayReports.length} reporte{todayReports.length > 1 ? 's' : ''} hoy en {shortBeachName}{agoTxt ? ` · ${agoTxt}` : ''}
                      </span>
                      <span className="underline text-emerald-700">Leer ↓</span>
                    </button>
                  );
                }

                return (
                  <button
                    type="button"
                    onClick={scrollToCommunityFeed}
                    className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 hover:text-blue-700 text-xs font-bold flex items-center justify-between lg:justify-center gap-2 transition-colors cursor-pointer shrink-0"
                    title="Ir a los reportes reales de la comunidad"
                  >
                    <span>
                      💬 Reportes en {shortBeachName}{beachReports.length > 0 ? ` (${beachReports.length})` : ''}
                    </span>
                    <span className="text-blue-600 font-extrabold">↓</span>
                  </button>
                );
              })()}
            </div>

            {/* BARRA PANORÁMICA DE TENDENCIA GENERAL DEL DÍA (HITO 29 / HITO 53.3 / HITO 53.12: Mejor Playa por Tramos) */}
            {!isLoading && currentDayData && (() => {
              const dayTrend = getDayTrendSummary(currentDayData.hourly);
              if (!dayTrend) return null;
              const bayBest = getBayBestBeachesByTramo(currentDayData);
              const segments = [
                { range: '06-11h', data: dayTrend.morning },
                { range: '12-17h', data: dayTrend.afternoon },
                { range: '18-21h', data: dayTrend.evening }
              ];
              return (
                <div className="bg-slate-900 text-white p-3 sm:p-3.5 rounded-2xl shadow-sm border border-slate-800 mb-4 animate-in fade-in duration-300">
                  <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="p-1 rounded-lg bg-indigo-500/20 text-indigo-300 border border-indigo-400/30">
                        <Compass size={16} className="text-amber-400 animate-spin" style={{ animationDuration: '15s' }} />
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-black uppercase text-amber-300 tracking-wider">
                            🧭 Tendencia {currentDayData.dayLabel.split(' ')[0]}:
                          </span>
                          <button
                            type="button"
                            onClick={() => setActiveInfoTip(activeInfoTip === 'tendencia' ? null : 'tendencia')}
                            title="¿Qué significan los vientos de Málaga y la sugerencia de mejor playa?"
                            aria-label="Explicación de vientos, tendencia y mejor playa"
                            className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9.5px] font-black border transition-colors cursor-pointer shrink-0 ${
                              activeInfoTip === 'tendencia'
                                ? 'bg-amber-400 text-slate-950 border-amber-300'
                                : 'bg-slate-800 text-amber-300 border-amber-400/50 hover:bg-amber-400 hover:text-slate-950'
                            }`}
                          >
                            i
                          </button>
                        </div>
                        <span className="text-[9px] text-slate-400 font-medium block">3 tramos (06-21h · Ola y viento)</span>
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 w-full text-[11px] font-bold">
                      {segments.map(({ range, data }) => (
                        <div key={range} className={`px-2.5 py-2 rounded-xl border flex flex-col gap-1 shadow-2xs ${data.bg}`}>
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-extrabold">
                              {data.icon} {range}: {data.waterLabel || data.label}
                            </span>
                            <span className="text-[9.5px] font-black px-1.5 py-0.5 rounded bg-black/30 shrink-0">
                              Score {data.score}
                            </span>
                          </div>
                          {(data.avgWave !== undefined || data.windTag) && (
                            <div className="text-[10px] font-semibold opacity-90 leading-snug flex flex-wrap items-center gap-x-1.5">
                              {data.avgWave !== undefined && <span>🌊 {data.avgWave}m</span>}
                              {data.windTag && <span>{String(data.windTag).replace(/^\s*·\s*/, '· ')}</span>}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* HITO 53.12: Comparador Real de Mejor Playa por Tramos (Opción 1 + B: 7 GPS reales en segundo plano) */}
                  {(bayBest || isBayBatchLoading) && (
                    <div className="mt-2.5 pt-2.5 border-t border-slate-800/90 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[10.5px]">
                      {!bayBest ? (
                        <div className="flex items-center gap-1.5 text-slate-400 font-semibold">
                          <span className="text-amber-300 font-black uppercase tracking-wider text-[10px] shrink-0">🏆 Bahía (7 playas):</span>
                          <span>Comprobando condiciones reales de las 7 playas…</span>
                        </div>
                      ) : !bayBest.anyBetterElsewhere ? (
                        <div className="flex items-center gap-1.5 text-emerald-300/95 font-semibold">
                          <span className="text-amber-300 font-black uppercase tracking-wider text-[10px] shrink-0">🏆 Bahía (7 playas):</span>
                          <span>✅ Estás en una de las mejores playas de la bahía en todos los tramos.</span>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full">
                          <span className="text-amber-300 font-black uppercase tracking-wider text-[10px] shrink-0">
                            🏆 Mejor playa por tramos:
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {bayBest.tramos.map((t) => (
                              t.shouldSuggestSwitch ? (
                                <button
                                  key={t.id}
                                  type="button"
                                  onClick={() => {
                                    pendingJumpDayRef.current = { dateStr: currentDayData.isoDate, offset: currentDayData.offset };
                                    handleSelectBeach(t.best.key);
                                  }}
                                  title={`Cambiar a ${t.best.label} (+${t.scoreDiff} pts reales sobre tu playa en ${t.label}) manteniendo el día seleccionado`}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-100 font-bold transition-colors cursor-pointer"
                                >
                                  <span className="text-sky-300 font-extrabold">{t.label}:</span>
                                  <span>{t.best.label}</span>
                                  <span className="text-[9.5px] font-black text-emerald-300">({t.best.score} · {t.best.avgWave.toFixed(2)}m{t.reasonTag ? ` · ${t.reasonTag}` : ''})</span>
                                  <span className="text-sky-300 font-black" aria-hidden="true">→</span>
                                </button>
                              ) : (
                                <span
                                  key={t.id}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-950/60 border border-emerald-500/30 text-emerald-300/90 font-semibold"
                                >
                                  <span className="font-extrabold">{t.label}:</span>
                                  <span>✅ Tu playa ({t.current.score})</span>
                                </span>
                              )
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {activeInfoTip === 'tendencia' && (
                    <div className="mt-2.5 p-2.5 rounded-xl bg-slate-950/90 border border-amber-400/40 text-[11px] text-slate-200 flex items-start justify-between gap-3 animate-in fade-in duration-200">
                      <div className="leading-snug space-y-1">
                        <strong className="text-amber-300 block">💡 Guía rápida de vientos y comparador de bahía:</strong>
                        <span className="block">🏔️ <strong>Terral (N/NO):</strong> sopla desde tierra y suele dejar la orilla plana. · 🌊 <strong>Levante (E/SE):</strong> entra del mar y trae ola y corriente hacia Fuengirola. · 💨 <strong>Poniente (O/SO):</strong> riza el agua y empuja hacia El Rincón. · ⚓ <strong>Sur (S):</strong> el más incómodo en la orilla.</span>
                        <span className="block text-slate-300">🏆 <strong>Mejor playa por tramos:</strong> consulta los datos reales GPS de las 7 playas y aplica sus factores y reglas (Escudo/Embudo). Solo te sugiere moverte si tu playa baja de <strong>Score 85</strong> y otra la supera en al menos <strong>+6 puntos</strong>; pulsa su nombre para verla en el mismo día.</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveInfoTip(null)}
                        className="text-amber-300 hover:text-white font-black px-1 cursor-pointer shrink-0"
                        aria-label="Cerrar guía de vientos"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

            {activeTab === 'forecast' ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 lg:grid-rows-[auto_1fr_auto] gap-6 items-start">
              
              {/* BLOQUE 1 (HITO 53.4): Veredicto Rápido (Móvil 1º · PC col izquierda arriba) */}
              <div className="order-1 lg:order-none lg:col-span-4 lg:col-start-1 lg:row-start-1 space-y-5">
                
                {/* Tarjeta 1: Score de Seguridad */}
                <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 flex flex-col items-center justify-center text-center relative">
                  <div className="absolute top-3 left-3 text-[8px] text-slate-300 font-semibold uppercase tracking-widest opacity-70">
                    Algoritmo matemático
                  </div>
                  <h2 className="text-slate-500 font-bold mb-4 flex items-center gap-2 uppercase tracking-wide text-sm">
                    <Activity size={18} className="text-blue-500"/> Seguridad Media {isClimateDown && "(Solo Olas)"}
                    <button
                      type="button"
                      onClick={() => setActiveInfoTip(activeInfoTip === 'seguridad' ? null : 'seguridad')}
                      title="¿Cómo se calcula la nota /100 y qué significa calibrado con reportes?"
                      aria-label="Explicación de Seguridad Media"
                      className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9.5px] font-black border transition-colors cursor-pointer shrink-0 ${
                        activeInfoTip === 'seguridad'
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-blue-50 hover:text-blue-700'
                      }`}
                    >
                      i
                    </button>
                  </h2>
                  {activeInfoTip === 'seguridad' && (
                    <div className="mb-4 p-3 rounded-xl bg-blue-50/90 border border-blue-200 text-[11px] text-slate-700 text-left flex items-start justify-between gap-2 w-full animate-in fade-in duration-200">
                      <div className="space-y-1 leading-snug">
                        <strong className="text-blue-900 block">💡 Cómo leer el semáforo (/100):</strong>
                        <p><strong>🟢 &gt;70:</strong> cómodo para la mayoría. · <strong>🟡 41–70:</strong> mar movido, requiere soltura. · <strong>🔴 ≤40:</strong> no recomendable.</p>
                        <p>Combina altura y periodo de ola, viento, resaca y tormentas. Cuando indica <em>"Ajustada con reportes"</em>, las mediciones reales del club corrigen el modelo para esta playa.</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveInfoTip(null)}
                        className="text-blue-600 hover:text-blue-800 font-black px-1 cursor-pointer shrink-0"
                        aria-label="Cerrar explicación"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                  <div className="relative">
                    <svg viewBox="0 0 160 160" className="w-40 h-40 transform -rotate-90" aria-hidden="true">
                      <circle cx="80" cy="80" r="70" stroke="currentColor" strokeWidth="14" fill="transparent" className="text-slate-100" />
                      <circle 
                        cx="80" cy="80" r="70" stroke="currentColor" strokeWidth="14" fill="transparent" 
                        strokeDasharray="439.8" 
                        strokeDashoffset={439.8 - (439.8 * currentDayData.score) / 100}
                        className={currentDayData.score > 70 ? 'text-emerald-500' : currentDayData.score > 40 ? 'text-amber-500' : 'text-red-500'} 
                      />
                    </svg>
                    <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 flex flex-col items-center">
                      <span className="text-5xl font-black text-slate-800">{currentDayData.score}</span>
                      <span className="text-xs font-bold text-slate-400">/ 100</span>
                    </div>
                  </div>
                  <p className={`mt-5 font-black text-lg ${currentDayData.score > 70 ? 'text-emerald-600' : currentDayData.score > 40 ? 'text-amber-600' : 'text-red-600'}`}>
                    {currentDayData.score > 70 ? 'Nado Seguro' : currentDayData.score > 40 ? 'Precaución: Mar Agitado' : 'No Recomendado Nadar'}
                  </p>
                  {/* HITO 52.3: Píldora discreta de fiabilidad y reportes del sector dominante */}
                  {(() => {
                    const domCalib = getDominantSectorForDay(currentDayData.hourly, selectedBeach);
                    if (domCalib.status === 'calibrated') {
                      return (
                        <span
                          title="Previsión ajustada con reportes reales del club en orilla"
                          className={`mt-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-bold ${domCalib.pillClass}`}
                        >
                          <span aria-hidden="true">{domCalib.dot}</span>
                          <span>{domCalib.pillText}</span>
                        </span>
                      );
                    }
                    return (
                      <button
                        type="button"
                        onClick={() => openSwimmerReportPrefilled(selectedBeach)}
                        title="Envía un reporte real en orilla para ayudar a calibrar este sector"
                        className={`mt-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-bold transition-all cursor-pointer shadow-xs ${domCalib.pillClass}`}
                      >
                        <span aria-hidden="true">{domCalib.dot}</span>
                        <span>{domCalib.pillText}</span>
                      </button>
                    );
                  })()}
                  {/* HITO 53.4: Píldora rápida de Neopreno (acceso directo a detalle térmico) */}
                  {(() => {
                    const quickWaterTemp = getActiveWaterTempValue();
                    const quickNeo = getNeopreneRecommendation(quickWaterTemp);
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          const el = document.getElementById('asistencia-termica-neopreno');
                          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        title="Ver recomendación completa de neopreno y termoclina"
                        className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-[10px] font-bold text-slate-700 transition-colors cursor-pointer"
                      >
                        <span>💧 {Number(quickWaterTemp).toFixed(1)}°C</span>
                        <span className="text-slate-400">·</span>
                        <span>{quickNeo.title}</span>
                      </button>
                    );
                  })()}
                </div>

                {/* Tarjeta 2: Resumen del Día y Ventana de Oro */}
                <div className="bg-white p-5 rounded-2xl shadow-sm border border-slate-200 space-y-3">
                  <div className="flex justify-between items-center mb-1">
                    <h3 className="text-slate-500 font-bold flex items-center gap-2 uppercase tracking-wide text-xs">
                      <Clock size={16} className="text-indigo-500"/> Horas Clave
                      <button
                        type="button"
                        onClick={() => setActiveInfoTip(activeInfoTip === 'horasClave' ? null : 'horasClave')}
                        title="¿Qué es la Ventana de Oro?"
                        aria-label="Explicación de Horas Clave"
                        className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9.5px] font-black border transition-colors cursor-pointer shrink-0 ${
                          activeInfoTip === 'horasClave'
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-indigo-50 hover:text-indigo-700'
                        }`}
                      >
                        i
                      </button>
                    </h3>
                    <span className="text-[10px] text-slate-400 font-medium">Cálculo Propio</span>
                  </div>

                  {activeInfoTip === 'horasClave' && (
                    <div className="p-2.5 rounded-xl bg-indigo-50/90 border border-indigo-200 text-[11px] text-slate-700 text-left flex items-start justify-between gap-2 animate-in fade-in duration-200">
                      <div className="leading-snug">
                        <strong className="text-indigo-900">💡 Ventana de Oro vs Mejor hora:</strong> La <em>Ventana de Oro</em> es la franja continua más estable y agradable para hacer un entreno completo; <em>Mejor / Peor</em> marca las horas punta del día.
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveInfoTip(null)}
                        className="text-indigo-600 hover:text-indigo-800 font-black px-1 cursor-pointer shrink-0"
                        aria-label="Cerrar explicación"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                  
                  {/* BANNER VENTANA DE ORO (LA MEJOR HORA DEL DÍA PARA NADAR) */}
                  {(() => {
                    const goldenWin = findGoldenSwimWindow(currentDayData.hourly);
                    if (!goldenWin) return null;
                    const goldenWindKmh = Number.isFinite(Number(goldenWin.avgWind)) ? Math.round(Number(goldenWin.avgWind) * 1.852) : null;
                    return (
                      <div className="bg-gradient-to-r from-amber-500/10 via-amber-500/20 to-yellow-500/10 border border-amber-400/50 p-3 rounded-xl shadow-xs space-y-1 text-left">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-black text-xs text-amber-800">
                            <span className="text-amber-500 text-sm">⭐</span>
                            <span>VENTANA DE ORO ({currentDayData.dayLabel.split(' ')[0].toUpperCase()})</span>
                          </div>
                          <span className="text-[10px] font-bold bg-amber-500 text-white px-2 py-0.5 rounded-full shrink-0">
                            Score: {goldenWin.avgScore}/100
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-slate-700 font-medium pt-0.5">
                          <span>Franja: <strong>{goldenWin.startTime} - {goldenWin.endTime}</strong> ({goldenWin.condition})</span>
                          <span className="text-[10px] font-bold text-amber-700">
                            Viento: {goldenWin.avgWind} kt{goldenWindKmh !== null ? ` (${goldenWindKmh} km/h)` : ''} · Ola: {goldenWin.waveH}m
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                  
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="flex justify-between items-center bg-emerald-50 p-3 rounded-xl border border-emerald-100">
                      <div className="flex items-center gap-1.5">
                        <ThumbsUp className="text-emerald-500 shrink-0" size={16} />
                        <span className="font-bold text-xs text-emerald-800">Mejor</span>
                      </div>
                      <div className="text-right">
                        <p className="font-black text-sm text-emerald-700 leading-none">{currentDayData.best.time}</p>
                        <p className="text-[10px] font-bold text-emerald-600/80 mt-0.5">Score {currentDayData.best.score}</p>
                      </div>
                    </div>

                    <div className="flex justify-between items-center bg-red-50 p-3 rounded-xl border border-red-100">
                      <div className="flex items-center gap-1.5">
                        <ThumbsDown className="text-red-500 shrink-0" size={16} />
                        <span className="font-bold text-xs text-red-800">Peor</span>
                      </div>
                      <div className="text-right">
                        <p className="font-black text-sm text-red-700 leading-none">{currentDayData.worst.time}</p>
                        <p className="text-[10px] font-bold text-red-600/80 mt-0.5">Score {currentDayData.worst.score}</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* BLOQUE 3 (HITO 53.5): Asistencia Térmica + Enlaces/Webcams (Móvil 3º · PC col izquierda fila 2, pegado debajo de Horas Clave) */}
              <div className="order-3 lg:order-none lg:col-span-4 lg:col-start-1 lg:row-start-2 space-y-5">

                {/* FUSIÓN C (HITO 53.3 / 53.4): ASISTENCIA TÉRMICA UNIFICADA (Neopreno & Equipamiento + Termoclina Oficial — 0 DATOS PERDIDOS) */}
                {(() => {
                  const activeWaterTemp = getActiveWaterTempValue();
                  const neopreneRec = getNeopreneRecommendation(activeWaterTemp);
                  // Seleccionar hora actual (si Hoy y dentro de 06-21h) o mediodía (13:00) en lugar de siempre las 06:00 AM
                  const refHourObj = (() => {
                    const hrs = currentDayData?.hourly || [];
                    if (hrs.length === 0) return null;
                    if (selectedDay === 1) {
                      const nowHr = new Date().getHours();
                      const matchNow = hrs.find(h => parseInt(String(h.time || '').split(':')[0], 10) === nowHr);
                      if (matchNow) return matchNow;
                    }
                    return hrs.find(h => String(h.time || '').startsWith('13:')) || hrs[Math.floor(hrs.length / 2)] || hrs[0];
                  })();
                  const activeAirTemp = isClimateDown ? '-' : (refHourObj?.airTemp ?? 22);
                  const activeWindKts = isClimateDown ? '-' : (refHourObj?.windS !== undefined && refHourObj?.windS !== null ? refHourObj.windS : 5);
                  const activeClouds = isClimateDown ? '-' : (refHourObj?.cloudCover !== undefined && refHourObj?.cloudCover !== null ? refHourObj.cloudCover : 0);
                  const thermo = calculateThermocline(activeWaterTemp, activeAirTemp, activeWindKts, activeClouds, isClimateDown);

                  return (
                    <div id="asistencia-termica-neopreno" className="scroll-mt-4 bg-slate-900 text-slate-100 p-5 rounded-2xl shadow-sm border border-slate-800 space-y-4">
                      {/* Sección 1: Neopreno & Equipamiento */}
                      <div>
                        <div className="flex justify-between items-center mb-2.5">
                          <h3 className="text-amber-400 font-bold flex items-center gap-2 uppercase tracking-wide text-xs">
                            <Thermometer size={15} className="text-amber-400"/> Neopreno & Equipamiento
                          </h3>
                          <span className="text-[10px] text-amber-200 font-bold bg-amber-950/60 border border-amber-700/40 px-2 py-0.5 rounded-full">
                            💧 {typeof activeWaterTemp === 'number' ? activeWaterTemp.toFixed(1) : activeWaterTemp}°C
                          </span>
                        </div>
                        <div className={`p-3 rounded-xl border ${neopreneRec.colorClass}`}>
                          <div className="flex justify-between items-center gap-2 mb-1">
                            <span className="font-bold text-sm text-white">{neopreneRec.title}</span>
                            <span className={`text-[9.5px] font-black uppercase px-2 py-0.5 rounded border shrink-0 ${neopreneRec.badgeColor}`}>
                              {neopreneRec.badge}
                            </span>
                          </div>
                          <p className="text-xs text-slate-300 leading-snug mt-1">{neopreneRec.text}</p>
                          <div className="mt-2 pt-2 border-t border-slate-700/60 flex items-center gap-1.5 text-xs text-amber-200 font-medium">
                            <span>{neopreneRec.gear}</span>
                          </div>
                        </div>
                      </div>

                      {/* Sección 2: Termoclina & Capa Superficial */}
                      <div className="pt-3 border-t border-slate-800">
                        <div className="flex justify-between items-center mb-2.5 gap-2">
                          <h3 className="text-cyan-400 font-bold flex items-center gap-1.5 uppercase tracking-wide text-xs">
                            <Waves size={15} className="text-cyan-400 shrink-0"/> Termoclina & Capa Superficial
                            <button
                              type="button"
                              onClick={() => setActiveInfoTip(activeInfoTip === 'termoclina' ? null : 'termoclina')}
                              title="¿Qué es la termoclina y la diferencia 0-20cm vs 1.5m?"
                              aria-label="Explicación de Termoclina"
                              className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9.5px] font-black border transition-colors cursor-pointer shrink-0 ${
                                activeInfoTip === 'termoclina'
                                  ? 'bg-cyan-400 text-slate-950 border-cyan-300'
                                  : 'bg-slate-800 text-cyan-300 border-cyan-500/50 hover:bg-cyan-400 hover:text-slate-950'
                              }`}
                            >
                              i
                            </button>
                          </h3>
                          <span className="text-[10px] text-cyan-300 font-mono shrink-0">0-20cm vs 1.5m</span>
                        </div>

                        {activeInfoTip === 'termoclina' && (
                          <div className="mb-2.5 p-2.5 rounded-xl bg-slate-950/95 border border-cyan-500/40 text-[11px] text-slate-200 flex items-start justify-between gap-2 animate-in fade-in duration-200">
                            <div className="leading-snug">
                              <strong className="text-cyan-300 block mb-0.5">💡 ¿Qué es la Termoclina?</strong>
                              <span>En días de sol y poco viento, los primeros 20 cm de agua se calientan más que a 1,5 m (donde van tus manos y pies), dando sensación de capas frías. Si indica <strong>"Mezclado"</strong>, la temperatura es uniforme al entrar y nadar.</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setActiveInfoTip(null)}
                              className="text-cyan-300 hover:text-white font-black px-1 cursor-pointer shrink-0"
                              aria-label="Cerrar explicación"
                            >
                              ✕
                            </button>
                          </div>
                        )}

                        <div className="bg-slate-950/80 p-3 rounded-xl border border-slate-800">
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-xs font-bold text-slate-200">{thermo.title}</span>
                            {thermo.type === 'stratified' ? (
                              <span className="text-[9px] font-black text-amber-400 bg-amber-950/80 px-2 py-0.5 rounded border border-amber-500/40">
                                +{thermo.delta}°C Contraste
                              </span>
                            ) : thermo.type === 'normal' ? (
                              <span className="text-[9px] font-bold text-sky-300 bg-sky-950/80 px-2 py-0.5 rounded border border-sky-500/40">
                                Ligero +{thermo.delta}°C
                              </span>
                            ) : thermo.type === 'unavailable' ? (
                              <span className="text-[9px] font-bold text-slate-300 bg-slate-800 px-2 py-0.5 rounded border border-slate-600">
                                Sin clima
                              </span>
                            ) : (
                              <span className="text-[9px] font-bold text-emerald-400 bg-emerald-950/80 px-2 py-0.5 rounded border border-emerald-500/40">
                                Mezclado
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-2 my-2 text-center">
                            <div className="bg-slate-900 p-2 rounded-lg border border-slate-800">
                              <span className="block text-[9px] uppercase text-slate-400 font-bold">Lámina Superficial (0-20cm)</span>
                              <span className="text-sm font-black text-amber-300">{thermo.surfaceTemp}°C</span>
                            </div>
                            <div className="bg-slate-900 p-2 rounded-lg border border-slate-800">
                              <span className="block text-[9px] uppercase text-slate-400 font-bold">Patada Profunda (1.5m)</span>
                              <span className="text-sm font-black text-cyan-300">{thermo.depthTemp}°C</span>
                            </div>
                          </div>
                          <p className="text-[11px] text-slate-300 leading-tight">{thermo.description}</p>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Enlaces Oficiales y Webcams en Directo (Hito 53.5: en col izquierda PC y debajo de Neopreno en Móvil) */}
                <div className="flex flex-col gap-5">
                  {renderExternalLinksCards()}
                </div>

              </div>

              {/* BLOQUE 2 (HITO 53.5): Telemetría Puertos + Evolución del mar (16h) + Playa/Clima & Socorrista Virtual (Móvil 2º · PC col derecha) */}
              <div className="order-2 lg:order-none lg:col-span-8 lg:col-start-5 lg:row-start-1 lg:row-span-2 space-y-5">

                {/* 2A. FUSIÓN A (HITO 53.5 / 53.6): TELEMETRÍA OFICIAL PUERTOS + PREVISIÓN VS REAL (con etiquetas humanas + (i) neófito) */}
                <div className="bg-gradient-to-br from-slate-900 via-sky-950 to-slate-900 text-white p-4 sm:p-5 rounded-2xl shadow-md border border-cyan-500/30 space-y-3 relative overflow-hidden">
                  <div className="flex flex-wrap justify-between items-center border-b border-cyan-800/40 pb-2.5 gap-2">
                    <div className="flex items-center gap-1.5">
                      <h3 className="text-cyan-200 font-extrabold flex items-center gap-2 uppercase tracking-wider text-xs">
                        <Radio size={15} className="text-cyan-400 animate-pulse shrink-0" />
                        <span>Telemetría Puertos · Real vs Modelo</span>
                      </h3>
                      <button
                        type="button"
                        onClick={() => setActiveInfoTip(activeInfoTip === 'telemetria' ? null : 'telemetria')}
                        title="¿Qué significan Boya 1514, Hm0, Tp y Meteo 4505?"
                        aria-label="Explicación de Telemetría Puertos"
                        className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9.5px] font-black border transition-colors cursor-pointer shrink-0 ${
                          activeInfoTip === 'telemetria'
                            ? 'bg-cyan-400 text-slate-950 border-cyan-300'
                            : 'bg-cyan-950/80 text-cyan-300 border-cyan-600/70 hover:bg-cyan-400 hover:text-slate-950'
                        }`}
                      >
                        i
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowPuertosIframe(!showPuertosIframe)}
                        className="text-[9.5px] font-extrabold text-cyan-300 hover:text-white bg-cyan-950/80 border border-cyan-700/60 px-2.5 py-0.5 rounded-md transition-all flex items-center gap-1 shadow-sm cursor-pointer"
                      >
                        {showPuertosIframe ? '📊 Ficha' : '🏛️ Widget'}
                      </button>
                      <span className="text-[9.5px] font-black text-cyan-300 bg-cyan-950/80 border border-cyan-700/60 px-2 py-0.5 rounded-full flex items-center gap-1 shadow-sm">
                        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse"></span> EN VIVO
                      </span>
                    </div>
                  </div>

                  {activeInfoTip === 'telemetria' && (
                    <div className="p-3 rounded-xl bg-slate-950/90 border border-cyan-500/40 text-[11px] text-slate-200 flex items-start justify-between gap-3 animate-in fade-in duration-200">
                      <div className="space-y-1 leading-snug">
                        <strong className="text-cyan-300 block">💡 Cómo interpretar estos sensores reales:</strong>
                        <p><strong className="text-white">• Boya 1514 y Hm0:</strong> boya oficial en mar abierto (por eso marca más ola que <em>Orilla est.</em>). <strong>Hm0</strong> es la altura media significativa de las olas.</p>
                        <p><strong className="text-white">• Periodo (Tp / Tm):</strong> segundos entre crestas de ola (&lt;4s mar corto/picado; 4–6.5s ola media; &gt;6.5s mar de fondo con más empuje).</p>
                        <p><strong className="text-white">• Meteo 4505:</strong> estación meteorológica del Dique de Levante del Puerto que mide el viento y la temperatura real del aire.</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveInfoTip(null)}
                        className="text-cyan-300 hover:text-white font-black px-1 cursor-pointer shrink-0"
                        aria-label="Cerrar explicación"
                      >
                        ✕
                      </button>
                    </div>
                  )}

                  {showPuertosIframe ? (
                    <div className="w-full h-[290px] rounded-xl overflow-hidden border border-slate-700/60 shadow-inner bg-slate-950">
                      <iframe
                        src="https://portus.puertos.es/#/locationsWidget?code=35218&theme=dark&locale=es"
                        className="w-full h-full border-none"
                        title="Puertos del Estado - La Misericordia"
                      ></iframe>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-0.5 text-left">
                      <div className="bg-slate-800/60 p-2.5 rounded-xl border border-slate-700/70">
                        <span className="text-[9px] font-bold text-slate-400 uppercase block">Altura Boya (Hm0)</span>
                        <strong className="text-lg font-black text-cyan-300 block mt-0.5">
                          {activeBuoyReading && activeBuoyReading.altura !== null
                            ? `${activeBuoyReading.altura.toFixed(2)}m`
                            : '—'}
                        </strong>
                        {currentNowData?.wave && (
                          <span className="text-[9.5px] text-slate-300/90 font-semibold block mt-0.5">
                            Orilla est.: <strong className="text-sky-200">{currentNowData.wave}m</strong>
                          </span>
                        )}
                      </div>

                      <div className="bg-slate-800/60 p-2.5 rounded-xl border border-slate-700/70">
                        <span className="text-[9px] font-bold text-slate-400 uppercase block">Periodo (Tp / Tm)</span>
                        <div className="flex items-baseline gap-1.5 flex-wrap mt-0.5">
                          <strong className="text-lg font-black text-indigo-300">
                            {activeBuoyReading && activeBuoyReading.periodo
                              ? `${activeBuoyReading.periodo}s`
                              : '—'}
                          </strong>
                          {activeBuoyReading?.periodo && getPeriodHumanLabel(activeBuoyReading.periodo) && (
                            <span className="text-[9px] font-bold text-indigo-200/80">
                              · {getPeriodHumanLabel(activeBuoyReading.periodo)}
                            </span>
                          )}
                        </div>
                        <span className="text-[9.5px] text-amber-300/95 font-bold block mt-0.5 truncate">
                          {activeBuoyReading && activeBuoyReading.dirOleaje !== null
                            ? `Viene del ${getWindDirection(activeBuoyReading.dirOleaje)} (${Math.round(activeBuoyReading.dirOleaje)}°)`
                            : 'Dirección: —'}
                        </span>
                      </div>

                      {/* Agua Real vs Satélite */}
                      <div className="bg-slate-800/60 p-2.5 rounded-xl border border-slate-700/70">
                        <span className="text-[9px] font-bold text-slate-400 uppercase block">💧 Agua Real vs Satélite</span>
                        <strong className="text-lg font-black text-emerald-300 block mt-0.5">
                          {activeBuoyReading && activeBuoyReading.tempAgua !== null
                            ? `${activeBuoyReading.tempAgua.toFixed(1)}°C`
                            : '—'}
                        </strong>
                        <span className="text-[9.5px] text-slate-300/90 font-semibold block mt-0.5">
                          🛰️ Satélite: <strong className="text-blue-200">{currentDayData.temps.water}°C</strong>
                        </span>
                      </div>

                      {/* Aire Real 4505 vs Previsión del día */}
                      <div className="bg-slate-800/60 p-2.5 rounded-xl border border-slate-700/70">
                        <span className="text-[9px] font-bold text-slate-400 uppercase block">🌡️ Aire Real vs {currentDayData.dayLabel.split(' ')[0]}</span>
                        <strong className="text-lg font-black text-amber-300 block mt-0.5">
                          {activeBuoyReading && activeBuoyReading.tempAire !== null
                            ? `${activeBuoyReading.tempAire.toFixed(1)}°C`
                            : '—'}
                        </strong>
                        <span className="text-[9.5px] text-slate-300/90 font-semibold block mt-0.5">
                          ☀️ Prev. día: <strong className="text-orange-200">{currentDayData.temps.air === "-" ? "—" : `${currentDayData.temps.air}°C`}</strong>
                        </span>
                      </div>

                      {/* Viento Real en Dique de Levante Sur (Meteo 4505 - ancho completo con km/h y sin recorte) */}
                      <div className="col-span-2 lg:col-span-4 bg-slate-800/60 p-2.5 rounded-xl border border-slate-700/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5">
                            <Wind size={14} className="text-cyan-400 shrink-0" />
                            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wide">Viento Real · Dique Levante:</span>
                          </div>
                          <strong className="text-xs font-black text-cyan-300 leading-snug">
                            {activeBuoyReading && activeBuoyReading.vientoNudos !== null
                              ? `${activeBuoyReading.vientoNudos} kts · ${Math.round(Number(activeBuoyReading.vientoNudos) * 1.852)} km/h (${activeBuoyReading.vientoMs ? activeBuoyReading.vientoMs : Math.round(activeBuoyReading.vientoNudos / 1.944 * 10)/10} m/s)`
                              : '— (Sin señal reciente >2h)'}
                            {activeBuoyReading && activeBuoyReading.dirViento !== null && activeBuoyReading.dirViento !== undefined
                              ? ` · Viene del ${getWindDirection(Number(activeBuoyReading.dirViento))} (${Math.round(Number(activeBuoyReading.dirViento))}°)`
                              : ''}
                          </strong>
                        </div>
                        <span className="text-[8.5px] font-bold text-cyan-200 bg-cyan-950/80 px-2 py-0.5 rounded-md border border-cyan-800/60 shrink-0 self-start sm:self-auto">
                          Meteo 4505
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap justify-between items-center gap-2 pt-2 border-t border-cyan-800/40">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[9.5px] text-slate-400">
                      <span>
                        Origen: {showPuertosIframe ? '📡 Puertos del Estado (Boya 1514 / Widget 35218 - Málaga)' : activeBuoyReading?.fuente || '📡 Boya 1514 + Dique 4505'}
                      </span>
                      <span className="font-medium text-slate-300">
                        Última lectura: {(() => {
                          const cleaned = cleanHourString(activeBuoyReading?.horaStr || '');
                          return cleaned ? `Hoy, ${cleaned}h` : 'Sin señal reciente (>2h)';
                        })()}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] text-slate-400 font-medium">Auditoría de modelos:</span>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('comparison');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="text-[11px] font-extrabold text-indigo-200 hover:text-white bg-indigo-900/60 hover:bg-indigo-800/80 border border-indigo-500/40 px-3 py-1.5 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-xs shrink-0"
                      >
                        <Anchor size={13} className="text-cyan-300" />
                        <span>Boya vs Previsiones</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* 2B. EVOLUCIÓN DEL MAR: Visor Náutico + Tabla 16h (06:00-21:00) / Gráfico */}
                <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden flex flex-col h-fit">
                
                <div className="p-5 border-b border-slate-100 bg-slate-50/50 space-y-2.5">
                  <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="font-black text-slate-800 text-base sm:text-lg flex items-center gap-1.5">
                        <span>{selectedDay === 0 ? "Registro de ayer" : "Evolución del mar"}</span>
                        <span className="text-indigo-600 font-extrabold">— 🏖️ {BEACHES[selectedBeach]?.name.split(',')[0]}</span>
                      </h3>
                      <span className="text-[10.5px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200/80 pl-2.5 pr-1.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
                        <Compass size={11} className="text-indigo-500 shrink-0" />
                        <span>
                          Orientación costa: {getFacingCardinal(BEACHES[selectedBeach]?.facing)} ({BEACHES[selectedBeach]?.facing}º)
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveInfoTip(activeInfoTip === 'orientacion' ? null : 'orientacion')}
                          title="¿Qué significa Orientación de la costa (antes Facing)?"
                          aria-label="Explicación de Orientación de la costa"
                          className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9.5px] font-black border transition-colors cursor-pointer ${
                            activeInfoTip === 'orientacion'
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-indigo-700 border-indigo-300 hover:bg-indigo-100'
                          }`}
                        >
                          i
                        </button>
                      </span>
                    </div>
                    <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-end">
                      {/* Botones Switcher de Vista */}
                      <div className="bg-slate-100 p-0.5 rounded-lg border border-slate-200/50 flex gap-0.5 text-[10px] font-bold">
                        <button
                          type="button"
                          onClick={() => setViewMode('table')}
                          className={`px-2.5 py-1 rounded transition-all cursor-pointer ${viewMode === 'table' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                        >
                          Tabla (06–21h) 📋
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewMode('chart')}
                          className={`px-2.5 py-1 rounded transition-all cursor-pointer ${viewMode === 'chart' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                        >
                          Gráfico 📈
                        </button>
                      </div>

                      <span className={`text-xs px-3 py-1.5 rounded-full font-bold flex items-center gap-1 shadow-sm shrink-0 ${selectedDay === 0 ? 'bg-slate-200 text-slate-700' : 'bg-emerald-100 text-emerald-700'}`}>
                        <CalendarDays size={14}/> {currentDayData.dayLabel.split(' ')[0]}
                      </span>
                    </div>
                  </div>

                  {activeInfoTip === 'orientacion' && (
                    <div className="p-3 rounded-xl bg-indigo-50/90 border border-indigo-200 text-xs text-slate-700 flex items-start justify-between gap-3 animate-in fade-in duration-200">
                      <div>
                        <strong className="text-indigo-900 block mb-0.5">💡 Orientación de la costa (antes «Facing»): {getFacingCardinal(BEACHES[selectedBeach]?.facing)} ({BEACHES[selectedBeach]?.facing}°)</strong>
                        <span>Indica hacia qué punto cardinal mira la arena de esta playa. Las olas que llegan de frente a ese rumbo golpean con más fuerza; las laterales o con viento desde tierra se amortiguan.</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveInfoTip(null)}
                        className="text-indigo-600 hover:text-indigo-800 font-black px-1 cursor-pointer shrink-0"
                        aria-label="Cerrar explicación"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                </div>

                {/* BANNER TRAMPA PARA "AYER" */}
                {selectedDay === 0 && (
                  <div className="bg-indigo-50 border-b border-indigo-100 p-4 animate-in fade-in slide-in-from-top-4 duration-500">
                     <div className="flex flex-col sm:flex-row items-center gap-4 justify-between">
                         <div className="flex items-center gap-3">
                           <div className="bg-white p-2 rounded-full shadow-sm shrink-0">
                             <Activity className="text-indigo-600" size={20} />
                           </div>
                           <div className="text-left">
                             <p className="font-bold text-indigo-900 text-sm">💡 ¿Estuviste en el agua ayer?</p>
                             <p className="text-xs text-indigo-700 font-medium mt-0.5">Comprueba esta tabla y ayúdanos a calibrar el algoritmo.</p>
                           </div>
                         </div>
                          <button
                            onClick={() => openSwimmerReportPrefilled(selectedBeach, getYesterdayIsoString())}
                            className="shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2.5 px-4 rounded-xl transition-colors shadow-sm flex items-center justify-center gap-2 text-xs w-full sm:w-auto cursor-pointer"
                          >
                            📝 ¿Nadaste ayer? Reportar estado
                          </button>
                     </div>
                     <p className="text-[11px] font-bold text-indigo-500 mt-3 text-center sm:text-left w-full">
                       O si lo prefieres, cuéntanoslo directamente por el grupo de WhatsApp del club.
                     </p>
                  </div>
                )}

                {/* NUEVO VISOR NÁUTICO DE ORILLA Y FLECHAS (ESTILO WINDY) */}
                {currentDayData && currentDayData.hourly && currentDayData.hourly.length > 0 && (
                  <div className="p-3 sm:p-4 bg-slate-900/95 border-b border-slate-800 animate-in fade-in duration-300">
                    <NauticalSpotCompass
                      beachKey={selectedBeach}
                      hourlyData={currentDayData.hourly}
                      selectedIdx={selectedSpotHourIdx}
                      onSelectHour={(idx) => setSelectedSpotHourIdx(idx)}
                      customFacing={compassCustomFacing ? compassCustomFacing[selectedBeach] : undefined}
                      customSectors={compassCustomSectors ? compassCustomSectors[selectedBeach] : undefined}
                      targetDate={currentDayData.isoDate}
                    />
                  </div>
                )}
                
                  {viewMode === 'chart' ? (
                    <div className="p-5 animate-in fade-in duration-300">
                      <HourlySvgChart hourlyData={currentDayData.hourly} />
                    </div>
                  ) : (
                    <>
                      {/* Cabecera del acordeón horario (visible en PC y móvil) */}
                      <div className="flex px-4 py-2.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-100 bg-slate-50/50 rounded-t-2xl mb-1.5">
                    <span className="min-w-[110px] md:min-w-[140px]">Hora / Clima</span>
                    <span className="flex-grow pl-2 md:pl-4">Score</span>
                    <span className="w-[65px] md:w-[110px] text-right">Oleaje</span>
                    <span className="w-[85px] md:w-[140px] text-right pr-6 md:pr-10">Viento</span>
                  </div>

                  {/* Listado en acordeón interactivo completo 06:00 a 21:00 (Hito 53.1 - sin recorte max-h) */}
                  <div className="px-2.5 sm:px-3.5 pb-4 pt-1 space-y-2.5">
                    {currentDayData.hourly.map((hour, idx) => {
                      const isExpanded = expandedHourIdx === idx;
                      const waveHumanTxt = getWaveHumanLabel(hour.swellH);
                      const scoreHumanTxt = getScoreHumanLabel(hour.hourScore, hour.localRule);
                      const tacticBannerTxt = getHourlyTacticSummary(hour);
                      return (
                        <div 
                          key={idx} 
                          className={`bg-white border rounded-2xl shadow-sm transition-all overflow-hidden ${
                            isExpanded ? 'border-indigo-400 ring-1 ring-indigo-400/30' : 'border-slate-200 hover:border-slate-300'
                          } ${selectedDay === 0 ? 'opacity-80' : ''}`}
                        >
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => {
                              setExpandedHourIdx(isExpanded ? null : idx);
                              setSelectedSpotHourIdx(idx);
                            }}
                            className="w-full px-3.5 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between hover:bg-slate-50/50 transition-colors text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-2 sm:gap-2.5 flex-grow flex-wrap sm:flex-nowrap min-w-0">
                              {/* Hora */}
                              <span className="font-bold text-slate-800 text-sm md:text-base min-w-[44px]">{hour.time}</span>
                              
                              {/* Chip Clima + Temperatura (Opción 2) */}
                              {!isClimateDown && (
                                <div className="inline-flex items-center gap-1 bg-amber-50/80 border border-amber-200/70 px-2 py-0.5 rounded-lg text-xs font-bold text-slate-800 shadow-2xs shrink-0" title={`${hour.weatherMeta?.text || 'Clima'} | Temp: ${hour.airTemp !== undefined ? Math.round(hour.airTemp) : '-'}°C`}>
                                  <span className="text-sm leading-none">{hour.weatherMeta?.icon || hour.skyIcon}</span>
                                  <span>{hour.airTemp !== undefined ? `${Math.round(hour.airTemp)}°` : ''}</span>
                                </div>
                              )}

                              {/* Score con traducción simultánea y alerta local */}
                              <div className="flex items-center gap-1 md:gap-2 flex-wrap">
                                <span className={`inline-flex items-center justify-center px-2.5 py-0.5 rounded-full font-bold text-[10px] md:text-xs
                                  ${hour.hourScore > 70 ? 'bg-emerald-100 text-emerald-700' : 
                                    hour.hourScore > 40 ? 'bg-amber-100 text-amber-700' : 
                                    hour.localRule === "Tormenta ⚡" ? 'bg-yellow-100 text-yellow-700' :
                                    hour.localRule === "Niebla 🌫️" ? 'bg-slate-200 text-slate-600' :
                                    'bg-red-100 text-red-700'}`}>
                                  Score: {hour.hourScore}{scoreHumanTxt ? ` · ${scoreHumanTxt}` : ''}
                                </span>
                                {hour.localRule && (
                                  <span className={`text-[8px] md:text-[9px] font-black uppercase tracking-wide px-1.5 py-0.5 rounded ${hour.ruleColor}`}>
                                    {hour.localRule}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2.5 sm:gap-5 md:gap-7 shrink-0">
                              {/* Olas con traducción simultánea */}
                              <div className="text-right min-w-[68px] md:min-w-[140px]">
                                <div className="flex items-baseline justify-end gap-1 flex-wrap">
                                  <span className={`font-black text-sm md:text-base ${hour.swellH > 0.8 ? 'text-red-500' : 'text-blue-600'}`}>
                                    {hour.swellH}m
                                  </span>
                                  {waveHumanTxt && (
                                    <span className="text-[10px] font-semibold text-slate-500 hidden sm:inline">
                                      · {waveHumanTxt}
                                    </span>
                                  )}
                                </div>
                                <span className="text-[9px] font-semibold text-slate-400 block tracking-wide">
                                  Per. {hour.period}s
                                </span>
                              </div>

                              {/* Viento */}
                              {!isClimateDown && (
                                <div className="text-right min-w-[70px] md:min-w-[130px]">
                                  <div className="flex items-baseline justify-end gap-1">
                                    <span className={`font-black text-xs md:text-sm ${hour.windS > 15 ? 'text-amber-500' : 'text-slate-700'}`}>
                                      {hour.windS} kts
                                    </span>
                                    <span className="text-[10px] font-semibold text-slate-400 hidden sm:inline">
                                      ({hour.windKmh || Math.round(hour.windS * 1.852)} km/h)
                                    </span>
                                  </div>
                                  <span className="text-[9px] font-semibold text-slate-400 block truncate max-w-[80px] md:max-w-none">
                                    {getWindDirection(hour.windDir)}
                                  </span>
                                </div>
                              )}

                              {/* Icono de estado */}
                              <div className="text-slate-400 pr-0.5 md:pr-2">
                                {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                              </div>
                            </div>
                          </button>

                          {/* Detalles desplegables (Hito 53.1: Banner Consejo + 4 tarjetas completas sin huecos + micro-ayudas (i)) */}
                          {isExpanded && (
                            <div className="px-3.5 sm:px-4 pb-4 pt-3 border-t border-slate-100 bg-slate-50/50 text-xs text-slate-600 space-y-3 animate-in slide-in-from-top-2 duration-200">
                              {/* Banner táctico humano para esta hora */}
                              {tacticBannerTxt && (
                                <div className="px-3 py-2.5 rounded-xl bg-blue-50/90 border border-blue-200/80 text-[11.5px] text-slate-800 leading-snug">
                                  <strong className="text-blue-900">🏊 Consejo para las {hour.time}:</strong>{' '}
                                  <span>{tacticBannerTxt}</span>
                                </div>
                              )}

                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-stretch">
                                {/* Tarjeta 1: Energía y Oleaje (enriquecida con Orilla + Periodo Tp + botón (i)) */}
                                <div className="bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm flex flex-col gap-2">
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wide">🌊 Energía y Oleaje</span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveInfoTip(activeInfoTip === 'energia' ? null : 'energia');
                                      }}
                                      title="¿Qué significan el periodo Tp y la energía kJ?"
                                      aria-label="Explicación de Energía y Oleaje"
                                      className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9.5px] font-black border transition-colors cursor-pointer shrink-0 ${
                                        activeInfoTip === 'energia'
                                          ? 'bg-blue-600 text-white border-blue-600'
                                          : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-blue-50 hover:text-blue-700'
                                      }`}
                                    >
                                      i
                                    </button>
                                  </div>
                                  <div className="space-y-1 font-semibold text-slate-700">
                                    <div className="text-sm font-black text-slate-800 leading-tight">
                                      {hour.swellH} m{' '}
                                      {waveHumanTxt && (
                                        <span className="text-[11px] font-semibold text-slate-500">({waveHumanTxt})</span>
                                      )}
                                    </div>
                                    <span className="text-[10.5px] text-slate-600 block">
                                      Periodo Tp: <strong className="text-slate-800">{hour.period} s</strong>
                                    </span>
                                    <span className="text-[10.5px] text-slate-600 block">
                                      Energía: <strong className="text-slate-800">{hour.waveEnergy} kJ</strong>{' '}
                                      <span className="text-[9.5px] text-slate-400">· Coef. ×{hour.energyCoef}</span>
                                    </span>
                                    {hour.swellDir != null && !Number.isNaN(Number(hour.swellDir)) && (
                                      <span className="text-[10px] text-slate-500 block">
                                        Dirección: <strong className="text-slate-700">{getWindDirection(Number(hour.swellDir))} ({Math.round(Number(hour.swellDir))}°)</strong>
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {/* Tarjeta 2: Corrientes y Resaca (Hito 52.2 + botón (i) Hito 53.1) */}
                                <div className="bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm flex flex-col gap-2">
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wide">🧭 Corrientes y Resaca</span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveInfoTip(activeInfoTip === 'deriva' ? null : 'deriva');
                                      }}
                                      title="¿Qué significan la deriva lateral y la resaca?"
                                      aria-label="Explicación de Corrientes y Resaca"
                                      className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9.5px] font-black border transition-colors cursor-pointer shrink-0 ${
                                        activeInfoTip === 'deriva'
                                          ? 'bg-blue-600 text-white border-blue-600'
                                          : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-blue-50 hover:text-blue-700'
                                      }`}
                                    >
                                      i
                                    </button>
                                  </div>
                                  <div className="space-y-1.5">
                                    <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${hour.ripColor}`}>
                                      Resaca: {hour.ripRisk}
                                    </span>
                                    <div className={`flex flex-col gap-0.5 px-2 py-1.5 rounded-lg text-[10px] font-bold ${hour.drift.color}`}>
                                      <div className="flex items-center gap-1 flex-wrap">
                                        <span>{hour.drift.icon}</span>
                                        <span>{hour.drift.short}</span>
                                        {hour.drift.velKts && <span className="font-semibold text-slate-500">({hour.drift.velKts} kt)</span>}
                                      </div>
                                      {hour.drift.confidence && (
                                        <div className="flex items-center gap-1 flex-wrap mt-0.5">
                                          <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9px] font-bold ${hour.drift.confidenceBadge || 'bg-slate-100 text-slate-600 border-slate-200'}`} title={hour.drift.confidenceReason || ''}>
                                            {hour.drift.confidenceIcon || '🟢'} Confianza {hour.drift.confidence}
                                          </span>
                                          {hour.drift.confidenceReason && (
                                            <span className="text-[9px] font-medium text-slate-500 leading-tight">{hour.drift.confidenceReason}</span>
                                          )}
                                        </div>
                                      )}
                                      {hour.drift.tactica && (
                                        <span className="text-[9.5px] font-normal text-slate-600 block mt-0.5 leading-tight">{hour.drift.tactica}</span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                {/* Tarjeta 3: Viento y Confort (alineada arriba sin hueco vacío) */}
                                <div className="bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm flex flex-col gap-2">
                                  <span className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wide">💨 Viento y Confort</span>
                                  <div className="space-y-1 font-semibold text-slate-700">
                                    {isClimateDown ? (
                                      <span className="text-slate-400">—</span>
                                    ) : (
                                      <>
                                        <div className="flex items-baseline gap-1.5 flex-wrap">
                                          <span className="font-black text-slate-800 text-sm">{hour.windS} kts</span>
                                          <span className="text-xs font-bold text-slate-500">({hour.windKmh || Math.round(hour.windS * 1.852)} km/h)</span>
                                        </div>
                                        <span className="text-[10px] text-slate-500 block">
                                          Rachas: <strong className="text-slate-700">{hour.gust} kts</strong> ({hour.gustKmh || Math.round(hour.gust * 1.852)} km/h)
                                        </span>
                                        <span className="text-[10px] text-slate-500 block leading-snug">
                                          Procedencia: {getWindDirectionFullName(hour.windDir)} ({hour.windDir}°)
                                        </span>
                                        {hour.windComfort && (
                                          <span className={`text-[10px] font-bold inline-block mt-1 px-2 py-0.5 rounded-md ${hour.windComfort.comfortBg}`}>
                                            {hour.windComfort.comfortText}
                                          </span>
                                        )}
                                      </>
                                    )}
                                  </div>
                                </div>

                                {/* Tarjeta 4: Cielo, Temperatura y Lluvia (alineada arriba y sin truncar el texto del cielo) */}
                                <div className="bg-white p-3 rounded-xl border border-slate-200/70 shadow-sm flex flex-col gap-2">
                                  <span className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wide">☀️ Cielo, Temp y Lluvia</span>
                                  <div className="font-semibold text-slate-700 flex items-start gap-2.5">
                                    {isClimateDown ? (
                                      <span className="text-slate-400">—</span>
                                    ) : (
                                      <>
                                        <span className="text-2xl shrink-0 leading-none mt-0.5" title={hour.weatherMeta?.text || `Nubosidad: ${hour.cloudCover}%`}>
                                          {hour.weatherMeta?.icon || hour.skyIcon}
                                        </span>
                                        <div className="flex-grow min-w-0 space-y-1">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className="font-black text-slate-800 text-sm">
                                              🌡️ {hour.airTemp !== undefined ? `${Math.round(hour.airTemp)}°C` : '-'}
                                            </span>
                                            {hour.apparentTemp !== undefined && Math.round(hour.apparentTemp) !== Math.round(hour.airTemp) && (
                                              <span className="text-[10px] text-slate-400 font-semibold">
                                                (Sens. {Math.round(hour.apparentTemp)}°)
                                              </span>
                                            )}
                                          </div>
                                          <span className="text-[10.5px] text-slate-600 font-semibold block leading-snug">
                                            {hour.weatherMeta?.text || (hour.cloudCover <= 25 ? 'Soleado' : 'Nuboso')} ({hour.cloudCover}% nubes)
                                          </span>
                                          <span className={`text-[10.5px] block font-semibold leading-snug ${hour.rainProb > 25 ? 'text-blue-600 font-bold' : 'text-slate-500'}`}>
                                            🌧️ Lluvia: {hour.rainProb}% {hour.rainMm > 0 ? `(${hour.rainMm} mm)` : '(Sin precipitación)'}
                                          </span>
                                        </div>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Micro-ayudas (i) desplegables de Energía/Tp o Deriva/Resaca */}
                              {(activeInfoTip === 'energia' || activeInfoTip === 'deriva') && (
                                <div className="p-3 rounded-xl bg-blue-50/90 border border-blue-200 text-[11.5px] text-slate-700 flex items-start justify-between gap-3 animate-in fade-in duration-200">
                                  <div>
                                    {activeInfoTip === 'energia' ? (
                                      <>
                                        <strong className="text-blue-900 block mb-0.5">💡 Periodo (Tp), Energía (kJ) y Coeficiente (×)</strong>
                                        <span>El periodo (Tp) son los segundos entre ola y ola: por debajo de 4 s es mar de viento corto; por encima de 6.5 s es mar de fondo más ordenado pero con mayor empuje. La energía (kJ) y su coeficiente (×) miden cuánto se amplifica la fuerza real de la rompiente al combinarse altura y periodo.</span>
                                      </>
                                    ) : (
                                      <>
                                        <strong className="text-blue-900 block mb-0.5">💡 Deriva lateral, Resaca y Confianza</strong>
                                        <span>La deriva es la corriente paralela a la playa que te desplaza lateralmente mientras nadas; la resaca es el reflujo de agua hacia dentro en la rompiente. La etiqueta de <strong>Confianza (Alta / Media / Baja)</strong> indica cuánto coinciden entre sí ola, viento y corriente satelital. Regla de oro: empieza siempre nadando en contra de la deriva para volver a favor.</span>
                                      </>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); setActiveInfoTip(null); }}
                                    className="text-blue-600 hover:text-blue-800 font-black px-1 cursor-pointer shrink-0"
                                    aria-label="Cerrar explicación"
                                  >
                                    ✕
                                  </button>
                                </div>
                              )}

                              {/* Tarjeta inferior para UV, Fiabilidad/Reportes del Sector (Idea A - Hito 52.3) y Visibilidad */}
                              {(() => {
                                const hWSpd = hour.windS === '-' || hour.windS === undefined ? 6.5 : Number(hour.windS);
                                const hTAir = hour.airTemp === '-' || hour.airTemp === undefined ? 20 : Number(hour.airTemp);
                                const hWDir = hour.windDir === '-' ? null : hour.windDir;
                                const hSecId = getSectorKeyForHour(selectedBeach, hour.swellDir, hWDir, hWSpd, hTAir).replace(/_(suave|fuerte)$/, '');
                                const hCal = getSectorCalibrationMeta(selectedBeach, hSecId);
                                const windCardinalShort = (hWDir !== null && hWDir !== undefined && !isNaN(Number(hWDir)))
                                  ? String(getWindDirection(Number(hWDir))).replace(/[^A-Z]/gi, '').trim()
                                  : '';
                                const sectorWithWind = windCardinalShort
                                  ? `Sector ${hCal.sectorLabel} (viento ${windCardinalShort})`
                                  : `Sector ${hCal.sectorLabel}`;
                                const hrNum = parseInt(String(hour.time || '').split(':')[0], 10);
                                const nowHr = new Date().getHours();
                                const canQuickReportHour = hCal.status !== 'calibrated' && (selectedDay === 0 || (selectedDay === 1 && !isNaN(hrNum) && hrNum <= nowHr));
                                const targetDateIso = selectedDay === 0 ? getYesterdayIsoString() : getIsoDateString();

                                return (
                                  <div className="bg-white p-2.5 sm:px-3.5 rounded-xl border border-slate-100 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 col-span-2 lg:col-span-4">
                                    <div className="flex items-center justify-between sm:contents">
                                      {!isClimateDown && (
                                        <div className="sm:order-1">
                                          <span className="text-[8px] font-bold text-slate-400 uppercase tracking-wide block">Índice UV</span>
                                          <span className={`font-black text-sm ${hour.uv >= 6 ? 'text-amber-600' : 'text-slate-700'}`}>
                                            {hour.uv === '-' || hour.uv === undefined || hour.uv === null
                                              ? '-'
                                              : `${Number(hour.uv).toFixed(1)}${getUvHumanLabel(hour.uv) ? ` · ${getUvHumanLabel(hour.uv)}` : ''}`}
                                          </span>
                                        </div>
                                      )}
                                      {!isClimateDown && (
                                        <div className="text-right sm:order-3">
                                          <span className="text-[8px] font-bold text-slate-400 uppercase tracking-wide block">Visibilidad</span>
                                          <span className={`text-xs ${hour.visColor || 'font-bold text-slate-700'}`}>
                                            {hour.visText || 'Excelente'}
                                          </span>
                                        </div>
                                      )}
                                    </div>

                                    {/* Centro: Sello de fiabilidad basado en reportes del club + botón directo en horas sin calibrar */}
                                    <div className="sm:order-2 flex flex-wrap items-center justify-start sm:justify-center gap-1.5 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                                      {hCal.status === 'calibrated' ? (
                                        <span
                                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-bold bg-emerald-50 text-emerald-700 border-emerald-200"
                                          title="Ajuste de altura en orilla contrastado con reportes reales de nadadores"
                                        >
                                          <span aria-hidden="true">✓</span>
                                          <span>
                                            {hCal.nados > 0 ? `Ajustada con ${hCal.nados} reportes` : 'Ajustada por el club'} · {sectorWithWind}
                                          </span>
                                        </span>
                                      ) : (
                                        <>
                                          <span
                                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-bold ${hCal.badgeClass}`}
                                            title="Este sector aún necesita reportes reales de nadadores para fijar el ajuste en orilla"
                                          >
                                            <span aria-hidden="true">{hCal.dot}</span>
                                            <span>
                                              {hCal.status === 'partial'
                                                ? (hCal.nados > 0 ? `En ajuste (${hCal.nados}/3 rep.)` : 'En ajuste preliminar')
                                                : 'Modelo teórico (0 rep.)'} · {sectorWithWind}
                                            </span>
                                          </span>
                                          {canQuickReportHour && (
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                openSwimmerReportPrefilled(selectedBeach, targetDateIso, hour.time);
                                              }}
                                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-bold transition-colors shadow-xs cursor-pointer"
                                              title={`Enviar reporte real en orilla para las ${hour.time}`}
                                            >
                                              <Send size={10} />
                                              <span>Reportar {hour.time}</span>
                                            </button>
                                          )}
                                        </>
                                      )}
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
                </div>

                {/* 2C. DEBAJO DE EVOLUCIÓN DEL MAR (HITO 53.6): Playa, Clima y Entorno (2 cols internas en PC, 0 huecos) + Socorrista Virtual IA a ancho completo */}
                <div className="space-y-5">
                  {/* FUSIÓN B: PLAYA, CLIMA Y ENTORNO MARINO (Sol + Calidad Agua + Medusas/Oceanaria + Mareas — 0 DATOS PERDIDOS) */}
                  {(() => {
                    const beachWeather = getDayBeachWeatherSummary(currentDayData.hourly);
                    const tideExtremes = currentDayData?.tides?.extremes || [];
                    const tideHeights = tideExtremes.map(t => Number(t.height)).filter(n => Number.isFinite(n));
                    const tideAmplitude = tideHeights.length >= 2
                      ? Math.max(...tideHeights) - Math.min(...tideHeights)
                      : null;
                    return (
                      <div className={`bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-slate-200 space-y-4 ${isClimateDown ? 'opacity-70' : ''}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                          <div className="flex items-center gap-2">
                            <div className="p-1.5 rounded-xl bg-amber-50 text-amber-600 border border-amber-200/70 shrink-0">
                              <Sun size={16} />
                            </div>
                            <div>
                              <h3 className="text-xs font-black text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                                <span>Playa, Clima y Entorno</span>
                                <span className="text-[10px] text-amber-800 bg-amber-100/90 px-2 py-0.5 rounded-full font-bold">
                                  {currentDayData.dayLabel.split(' ')[0]}
                                </span>
                              </h3>
                              <p className="text-[10px] text-slate-400 font-medium">Sol, paseo, calidad del agua, medusas y mareas</p>
                            </div>
                          </div>
                          {!isClimateDown && beachWeather?.beachComfort && (
                            <span className={`px-2.5 py-1 rounded-xl border text-[10.5px] font-extrabold flex items-center gap-1 shrink-0 ${beachWeather.beachComfort.badge}`}>
                              <span>{beachWeather.beachComfort.icon}</span>
                              <span>{beachWeather.beachComfort.title}</span>
                            </span>
                          )}
                        </div>

                        {/* Layout 2 columnas internas en PC (izq: Clima + Agua + Medusas · der: Mareas), 1 columna limpia en Móvil */}
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                          {/* Subcolumna izquierda (7 cols en PC): Clima en Arena + Calidad + Medusas */}
                          <div className="lg:col-span-7 space-y-3.5">
                            {/* Bloque 1: Clima en Arena */}
                            {isClimateDown ? (
                              <div className="p-3 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-600 font-semibold flex items-center gap-2">
                                <span>📡</span>
                                <span>Satélite de clima temporalmente desconectado · Mostrando datos marinos y mareas.</span>
                              </div>
                            ) : beachWeather && (
                              <div className="grid grid-cols-2 gap-2 text-left">
                                <div className="bg-slate-50/90 p-2.5 rounded-xl border border-slate-200/70 flex items-center gap-2">
                                  <span className="text-xl shrink-0 leading-none">{beachWeather.dominantIcon}</span>
                                  <div className="min-w-0">
                                    <span className="text-[8px] font-bold text-slate-400 uppercase block">
                                      Cielo · UV Máx {beachWeather.maxUv}{getUvHumanLabel(beachWeather.maxUv) ? ` (${getUvHumanLabel(beachWeather.maxUv)})` : ''}
                                    </span>
                                    <span className="text-xs font-black text-slate-800 block leading-snug" title={beachWeather.dominantWeather}>{beachWeather.dominantWeather}</span>
                                  </div>
                                </div>

                                <div className="bg-slate-50/90 p-2.5 rounded-xl border border-slate-200/70 flex items-center gap-2">
                                  <span className="text-lg shrink-0 leading-none">🌡️</span>
                                  <div className="min-w-0">
                                    <span className="text-[8px] font-bold text-slate-400 uppercase block">Temp. Aire</span>
                                    <span className="text-xs font-black text-orange-700 block">
                                      {beachWeather.minTemp}°C <span className="text-slate-400 font-medium">a</span> {beachWeather.maxTemp}°C
                                    </span>
                                  </div>
                                </div>

                                <div className="bg-slate-50/90 p-2.5 rounded-xl border border-slate-200/70 flex items-center gap-2">
                                  <span className="text-lg shrink-0 leading-none">🌧️</span>
                                  <div className="min-w-0">
                                    <span className="text-[8px] font-bold text-slate-400 uppercase block">Lluvia</span>
                                    <span className={`text-xs block leading-snug ${beachWeather.rainBadge}`}>
                                      {beachWeather.maxRainProb > 0 ? `${beachWeather.maxRainProb}% prob.` : 'Sin lluvia (0%)'}
                                    </span>
                                    <span className="text-[9px] text-slate-400 font-medium block">
                                      {Number(beachWeather.totalRainMm) > 0 ? `${beachWeather.totalRainMm} mm acum.` : 'Día seco'}
                                    </span>
                                  </div>
                                </div>

                                <div className="bg-slate-50/90 p-2.5 rounded-xl border border-slate-200/70 flex items-center gap-2">
                                  <span className="text-lg shrink-0 leading-none">💨</span>
                                  <div className="min-w-0">
                                    <span className="text-[8px] font-bold text-slate-400 uppercase block">Viento en Playa</span>
                                    <span className="text-xs font-black text-slate-800 block leading-snug">
                                      Hasta {beachWeather.maxWindKmh} km/h
                                    </span>
                                    <span className="text-[9px] text-slate-400 font-medium block">
                                      Rachas: {beachWeather.maxGustKmh} km/h
                                    </span>
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* Bloque 2: Calidad del Agua */}
                            <div className="pt-2 border-t border-slate-100 space-y-1.5">
                              <div className="flex justify-between items-center gap-2">
                                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
                                  <TestTubes size={14} className={isClimateDown ? 'text-slate-400' : 'text-emerald-500'}/> Calidad del Agua
                                  <button
                                    type="button"
                                    onClick={() => setActiveInfoTip(activeInfoTip === 'aguaMedusas' ? null : 'aguaMedusas')}
                                    title="¿Cómo se estiman la calidad del agua y las medusas (Oceanaria)?"
                                    aria-label="Explicación de Calidad del Agua y Medusas"
                                    className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9.5px] font-black border transition-colors cursor-pointer shrink-0 ${
                                      activeInfoTip === 'aguaMedusas'
                                        ? 'bg-emerald-600 text-white border-emerald-600'
                                        : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-emerald-50 hover:text-emerald-700'
                                    }`}
                                  >
                                    i
                                  </button>
                                </span>
                                <span className="text-[9.5px] text-slate-400 font-medium">Satélite + Deriva</span>
                              </div>
                              {activeInfoTip === 'aguaMedusas' && (
                                <div className="p-2.5 rounded-xl bg-emerald-50/90 border border-emerald-200 text-[11px] text-slate-700 flex items-start justify-between gap-2 animate-in fade-in duration-200">
                                  <div className="leading-snug space-y-0.5">
                                    <strong className="text-emerald-900 block">💡 Calidad del Agua y Medusas:</strong>
                                    <span>La calidad cruza lluvias recientes (escorrentías de arroyos) y viento/deriva. <strong>Oceanaria</strong> es la red ciudadana y científica de avistamientos reales de medusas en Málaga.</span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setActiveInfoTip(null)}
                                    className="text-emerald-700 hover:text-emerald-900 font-black px-1 cursor-pointer shrink-0"
                                    aria-label="Cerrar explicación"
                                  >
                                    ✕
                                  </button>
                                </div>
                              )}
                              <div className={`flex flex-col p-2.5 rounded-xl border ${currentDayData.waterQuality.bgColor}`}>
                                <div className="flex justify-between items-center mb-0.5">
                                  <span className={`font-black uppercase text-xs ${currentDayData.waterQuality.color}`}>
                                    {currentDayData.waterQuality.status}
                                  </span>
                                  {String(currentDayData.waterQuality.status || '').includes("Riesgo Alto") && <AlertTriangle size={15} className="text-red-500" />}
                                </div>
                                <span className="text-[11px] font-medium text-slate-600 leading-snug">
                                  {currentDayData.waterQuality.desc}
                                </span>
                              </div>
                            </div>

                            {/* Bloque 3: Medusas (conservando enlace a Oceanaria) */}
                            <div className="pt-2 border-t border-slate-100 space-y-1.5">
                              <div className="flex justify-between items-center">
                                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
                                  <AlertCircle size={14} className={isClimateDown ? 'text-slate-400' : 'text-purple-500'}/> Medusas
                                </span>
                                <span className="text-[9.5px] text-slate-400 font-medium">Algoritmo</span>
                              </div>
                              <div className={`flex justify-between items-center p-2.5 rounded-xl border ${currentDayData.jellyfish.bgColor}`}>
                                <span className={`font-black uppercase text-xs ${currentDayData.jellyfish.color}`}>
                                  {currentDayData.jellyfish.risk.includes("Dato") ? currentDayData.jellyfish.risk : `Nivel ${currentDayData.jellyfish.risk}`}
                                </span>
                                <a href="https://oceanaria.es/" target="_blank" rel="noreferrer" className="text-xs font-bold text-blue-600 hover:text-blue-800 underline underline-offset-2 text-right">
                                  Oceanaria ↗
                                </a>
                              </div>
                            </div>
                          </div>

                          {/* Subcolumna derecha (5 cols en PC): Mareas (con amplitud humana + Pleamar/Bajamar traducidos + (i) sobre alturas negativas) */}
                          <div className="lg:col-span-5 pt-2 lg:pt-0 border-t lg:border-t-0 lg:border-l border-slate-100 lg:pl-4 space-y-2.5">
                            <div className="flex justify-between items-center gap-2">
                              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
                                <Waves size={14} className={isClimateDown ? 'text-slate-400' : 'text-blue-500'}/> Mareas
                                <button
                                  type="button"
                                  onClick={() => setActiveInfoTip(activeInfoTip === 'mareas' ? null : 'mareas')}
                                  title="¿Por qué las alturas de marea pueden salir negativas?"
                                  aria-label="Explicación de Mareas"
                                  className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9.5px] font-black border transition-colors cursor-pointer shrink-0 ${
                                    activeInfoTip === 'mareas'
                                      ? 'bg-blue-600 text-white border-blue-600'
                                      : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-blue-50 hover:text-blue-700'
                                  }`}
                                >
                                  i
                                </button>
                              </span>
                              <span className="text-[9.5px] text-slate-400 font-medium">Satélite + REDMAR</span>
                            </div>

                            {activeInfoTip === 'mareas' && (
                              <div className="p-2.5 rounded-xl bg-blue-50/90 border border-blue-200 text-[11px] text-slate-700 flex items-start justify-between gap-2 animate-in fade-in duration-200">
                                <div className="leading-snug">
                                  <strong className="text-blue-900 block mb-0.5">💡 ¿Por qué salen metros en negativo?</strong>
                                  <span>Las cotas se miden respecto al <em>nivel medio del mar</em>; con anticiclón (alta presión) el mar baja unos centímetros por debajo de 0. En Málaga la marea es suave (~30–60 cm entre Pleamar y Bajamar).</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setActiveInfoTip(null)}
                                  className="text-blue-600 hover:text-blue-800 font-black px-1 cursor-pointer shrink-0"
                                  aria-label="Cerrar explicación"
                                >
                                  ✕
                                </button>
                              </div>
                            )}

                            {currentDayData?.tides?.currentState && (
                              <div className="flex items-center justify-between p-2 rounded-xl border border-blue-100 bg-blue-50/50 gap-2">
                                <span className="text-[10px] font-bold text-slate-500">Estado actual:</span>
                                <span className="text-[10px] font-black text-blue-700 bg-blue-100 px-2 py-0.5 rounded-full">
                                  {currentDayData.tides.currentState}
                                </span>
                              </div>
                            )}

                            {tideAmplitude !== null && (
                              <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl border border-slate-200/80 bg-slate-50 text-[10px] font-semibold text-slate-600">
                                <span>{selectedDay === 1 ? 'Desnivel hoy:' : 'Desnivel del día:'}</span>
                                <strong className="text-slate-800">
                                  ~{tideAmplitude.toFixed(2)}m ({tideAmplitude < 0.35 ? 'marea muy suave' : tideAmplitude < 0.65 ? 'marea suave' : 'marea viva'})
                                </strong>
                              </div>
                            )}

                            <div className="grid grid-cols-2 gap-2 text-center">
                              {tideExtremes.length > 0 ? (
                                tideExtremes.map((t, idx) => (
                                  <div key={idx} className="bg-slate-50 border border-slate-100 p-2 rounded-xl flex flex-col justify-center">
                                    <span className={`text-[9px] font-black uppercase tracking-wide ${t.type === 'Pleamar' ? 'text-indigo-600' : 'text-slate-500'}`}>
                                      {t.type === 'Pleamar' ? '📈 Pleamar' : '📉 Bajamar'}
                                    </span>
                                    <span className="text-[8.5px] font-semibold text-slate-400">
                                      {t.type === 'Pleamar' ? 'Marea alta' : 'Marea baja'}
                                    </span>
                                    <span className="text-xs font-black text-slate-700 mt-0.5">{t.time}</span>
                                    <span className="text-[9px] font-bold text-slate-400">{t.height.toFixed(2)}m</span>
                                  </div>
                                ))
                              ) : (
                                <div className="col-span-2 text-[10px] text-slate-400 font-medium py-2">
                                  Mareas no disponibles
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Socorrista Virtual IA a ancho completo (remate limpio en PC sin huecos + justo debajo en Móvil) */}
                  {renderVirtualLifeguardCard()}
                </div>

              </div>

            {/* BLOQUE 4 (HITO 53.5): Comunidad OpenWater (Móvil 4º · PC abajo a ancho completo) */}
            <div className="order-4 lg:order-none lg:col-span-12 lg:col-start-1 lg:row-start-3">
              {renderCommunityFeed("mt-0 lg:mt-2")}
            </div>

          </div>
        ) : (
              <div className="space-y-6 text-left w-full">
                {/* Hito 53.2: Cabecera clara con botón de retorno cuando el usuario abre Boya vs Previsiones */}
                <div className="bg-indigo-50/90 border border-indigo-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-indigo-900">
                    <Anchor size={17} className="text-indigo-600 shrink-0" />
                    <span className="font-extrabold text-xs sm:text-sm">Comparativa Técnica: Boya Real vs Previsiones (GFS / ECMWF)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('forecast')}
                    className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors cursor-pointer shadow-xs"
                  >
                    ← Volver a la previsión
                  </button>
                </div>

                {/* Selector de Nado Histórico y Ficha de Análisis */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-4">
                    <div>
                      <h4 className="font-bold text-slate-800 text-sm flex items-center gap-1.5 uppercase tracking-wide">
                        <Search size={16} className="text-indigo-600" />
                        Análisis Retrospectivo (A Toro Pasado)
                      </h4>
                      <p className="text-xs text-slate-500 mt-1">Selecciona una sesión real para auditar qué falló o acertó en los modelos satelitales.</p>
                    </div>
                    {(() => {
                      const calibrationLogsOnly = [...calibrationHistory]
                        .filter(item => {
                          const type = getRecordType(item);
                          const hasOlas = item.realOlas !== undefined && item.realOlas !== null && item.realOlas !== "";
                          return (type === 'swimmer_report' || type === 'admin_report') && hasOlas;
                        })
                        .sort((a, b) => parseLogTimestamp(b) - parseLogTimestamp(a));
                      return (
                        <select
                          value={selectedHistoryLog ? calibrationLogsOnly.indexOf(selectedHistoryLog) : ''}
                          onChange={(e) => {
                            const idx = e.target.value;
                            setSelectedHistoryLog(idx !== '' ? calibrationLogsOnly[idx] : null);
                          }}
                          className="border border-slate-300 rounded-xl px-4 py-2 text-xs font-bold text-slate-700 bg-white shadow-sm focus:border-indigo-500 outline-none w-full"
                        >
                          <option value="">-- Seleccionar Sesión Guardada --</option>
                          {calibrationLogsOnly.map((item, idx) => {
                            const cleanSens = String(item.sensaciones || "").replace(/^\[.*?\]\s*/, '').trim();
                            const sensPreview = cleanSens ? ` - "${cleanSens}"` : '';
                            return (
                              <option key={idx} value={idx}>
                                {formatSwimFriendly(item.fechaNado || item.fechaRegistro || item.timestamp || item.fecha, item.horaNado)} - {BEACHES[item.playa]?.name.split(',')[0] || item.playa || 'Misericordia'}{sensPreview}
                              </option>
                            );
                          })}
                        </select>
                      );
                    })()}
                  </div>

                  {selectedHistoryLog ? (() => {
                    const parsedDetails = parseSwimmerSensaciones(selectedHistoryLog.sensaciones);
                    const logType = getRecordType(selectedHistoryLog);
                    const isSwimmer = logType === 'swimmer_report';
                    
                    const parseSafeMetric = (val) => {
                      if (val === undefined || val === null || val === '' || val === '-' || val === '—') return null;
                      const n = parseFloat(String(val).replace(',', '.'));
                      return Number.isFinite(n) ? n : null;
                    };
                    const appOlasNum = parseSafeMetric(selectedHistoryLog.appOlas);
                    const appOlas = appOlasNum !== null ? appOlasNum : 0;
                    const swimmerRealM = swimmerScaleToMeters(selectedHistoryLog.realOlas);
                    const hasValidComparison = appOlasNum !== null && Number.isFinite(swimmerRealM) && swimmerRealM > 0;
                    
                    let diffPercent = null;
                    if (hasValidComparison) {
                      diffPercent = Math.round((Math.abs(appOlas - swimmerRealM) / swimmerRealM) * 100);
                    }
                    
                    let badgeColor = "bg-slate-50 text-slate-600 border-slate-200";
                    let badgeText = "Sin datos suficientes para desvío";
                    let suggestion = "Falta la previsión de la app o la observación real de oleaje en este registro.";
                    
                    if (diffPercent !== null) {
                      if (diffPercent > 35) {
                        badgeColor = "bg-red-50 text-red-700 border-red-200";
                        badgeText = `Desviación Alta (Desvío ${diffPercent}%)`;
                        suggestion = appOlas > swimmerRealM 
                          ? "Nuestra App estimó olas demasiado altas. Considera reducir manualmente el factor de escala." 
                          : "Nuestra App estimó olas demasiado bajas. Considera elevar el factor de escala.";
                      } else if (diffPercent > 15) {
                        badgeColor = "bg-amber-50 text-amber-700 border-amber-200";
                        badgeText = `Ajuste Ligero (Desvío ${diffPercent}%)`;
                        suggestion = "La estimación local es aceptable, dentro del umbral de precisión ordinario.";
                      } else {
                        badgeColor = "bg-emerald-50 text-emerald-700 border-emerald-200";
                        badgeText = `Calibración Óptima (Desvío ${diffPercent}%)`;
                        suggestion = "El factor de escala dinámica de la boya se está adaptando correctamente a la orilla.";
                      }
                    }

                    return (
                      <div className="bg-gradient-to-br from-slate-50 to-indigo-50/20 border border-indigo-100 rounded-2xl p-5 mt-4">
                        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center border-b border-slate-200/60 pb-4 mb-4 gap-4">
                          <div>
                            <h4 className="text-sm font-black text-slate-800 flex items-center gap-2">
                              🏖️ {BEACHES[selectedHistoryLog.playa]?.name || selectedHistoryLog.playa} ({cleanHourString(selectedHistoryLog.horaNado) || 'Hora no registrada'})
                            </h4>
                            <p className="text-[11px] text-slate-400 font-semibold mt-0.5">
                              Sesión registrada el {formatFriendlyDate(selectedHistoryLog.timestamp || selectedHistoryLog.fechaRegistro || selectedHistoryLog.fecha)}
                            </p>
                          </div>
                          
                          <div className="flex flex-col items-end gap-1">
                            <span className={`text-[10px] font-black px-2.5 py-1 rounded-full border ${badgeColor}`}>
                              {badgeText}
                            </span>
                            <p className="text-[10px] text-slate-500 font-medium italic max-w-sm text-right mt-1">
                              💡 {suggestion}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                          <div className="bg-white p-3.5 rounded-xl border border-slate-200 text-center flex flex-col justify-center">
                            <span className="text-[9px] font-bold text-slate-400 uppercase">Windy (ECMWF)</span>
                            <span className="text-sm font-black text-indigo-600 mt-1">
                              {parseSafeMetric(selectedHistoryLog.modelEcmwfOlas) !== null ? `${parseSafeMetric(selectedHistoryLog.modelEcmwfOlas).toFixed(2)}m` : '—'}
                            </span>
                            <span className="text-[9px] text-slate-400 font-semibold mt-1">Modelo Satélite Bruto</span>
                          </div>
                          
                          <div className="bg-white p-3.5 rounded-xl border border-slate-200 text-center flex flex-col justify-center">
                            <span className="text-[9px] font-bold text-slate-400 uppercase">Windy (GFS)</span>
                            <span className="text-sm font-black text-sky-600 mt-1">
                              {parseSafeMetric(selectedHistoryLog.modelGfsOlas) !== null ? `${parseSafeMetric(selectedHistoryLog.modelGfsOlas).toFixed(2)}m` : '—'}
                            </span>
                            <span className="text-[9px] text-slate-400 font-semibold mt-1">Modelo Satélite Bruto</span>
                          </div>

                          <div className="bg-white p-3.5 rounded-xl border border-slate-200 text-center flex flex-col justify-center">
                            <span className="text-[9px] font-bold text-slate-400 uppercase">TodoSurf</span>
                            <span className="text-sm font-black text-emerald-600 mt-1">
                              {parseSafeMetric(selectedHistoryLog.modelTodoSurfOlas) !== null ? `${parseSafeMetric(selectedHistoryLog.modelTodoSurfOlas).toFixed(2)}m` : '—'}
                            </span>
                            <span className="text-[9px] text-slate-400 font-semibold mt-1">Copernicus/NOAA</span>
                          </div>

                          <div className="bg-white p-3.5 rounded-xl border border-indigo-100 bg-indigo-50/10 text-center flex flex-col justify-center">
                            <span className="text-[9px] font-bold text-indigo-600 uppercase">Nuestra App (Orilla)</span>
                            <span className="text-sm font-black text-blue-600 mt-1">
                              {appOlasNum !== null ? `${appOlasNum.toFixed(2)}m` : '—'}
                            </span>
                            <span className="text-[9px] font-black text-slate-600 mt-1">Score: {selectedHistoryLog.appScore ?? '—'}/100</span>
                          </div>

                          <div className="bg-white p-3.5 rounded-xl border border-slate-200 text-center flex flex-col justify-center col-span-2 md:col-span-1">
                            <span className="text-[9px] font-bold text-slate-400 uppercase">Boya Real (Hora Nado)</span>
                            <span className="text-sm font-black text-slate-800 mt-1">
                              {(() => {
                                const buoyData = getBuoyReadingForLog(selectedHistoryLog);
                                return buoyData.height ? `${buoyData.height}m` : '—';
                              })()}
                            </span>
                            <span className="text-[9px] text-slate-500 font-semibold mt-1">
                              {(() => {
                                const buoyData = getBuoyReadingForLog(selectedHistoryLog);
                                const rawDir = (buoyData.dir !== null && buoyData.dir !== undefined && buoyData.dir !== '') ? buoyData.dir : selectedHistoryLog.boyaDireccion;
                                const dirNum = parseSafeMetric(rawDir);
                                const dirText = dirNum !== null ? `${getWindDirection(dirNum)} (${Math.round(dirNum)}º)` : '';
                                const periodText = (buoyData.period && buoyData.period !== '—') ? buoyData.period : '';
                                if (dirText && periodText) return `${dirText} • ${periodText}`;
                                return dirText || periodText || '—';
                              })()}
                            </span>
                          </div>
                        </div>

                        <div className="bg-white border border-slate-200/60 rounded-xl p-4 mt-3.5 flex flex-col md:flex-row gap-4 items-start md:items-center justify-between shadow-sm">
                          <div className="flex-grow text-left">
                            <span className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">
                              Sensaciones de: <strong className="text-indigo-500 font-bold">
                                {isSwimmer && parsedDetails.nombre !== 'Anónimo' ? parsedDetails.nombre : 
                                 (logType.startsWith('admin') ? 'Administrador' : 'Nadador')}
                              </strong>
                            </span>
                            <p className="text-xs text-slate-700 italic font-medium mt-1">
                              "{isSwimmer ? parsedDetails.comentario : (selectedHistoryLog.sensaciones || 'Sin comentarios registrados.')}"
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2 shrink-0 text-center text-xs w-full md:w-auto justify-between md:justify-end">
                            <div className="bg-slate-50 border border-slate-100 rounded-lg p-1.5 min-w-[70px] flex flex-col justify-between">
                              <span className="block text-[8px] font-bold text-slate-400 uppercase">Ola</span>
                              <span className="font-black text-blue-600">{selectedHistoryLog.realOlas}/5</span>
                              <span className="block text-[8px] text-slate-400 font-semibold mt-0.5">
                                {Number(selectedHistoryLog.realOlas) === 1 && "0.05m"}
                                {Number(selectedHistoryLog.realOlas) === 2 && "0.20m"}
                                {Number(selectedHistoryLog.realOlas) === 3 && "0.45m"}
                                {Number(selectedHistoryLog.realOlas) === 4 && "0.80m"}
                                {Number(selectedHistoryLog.realOlas) === 5 && "1.20m"}
                              </span>
                            </div>

                            <div className="bg-slate-50 border border-slate-100 rounded-lg p-1.5 min-w-[70px] flex flex-col justify-between">
                              <span className="block text-[8px] font-bold text-slate-400 uppercase">Resaca</span>
                              <span className="font-black text-red-500">{selectedHistoryLog.realResaca}/5</span>
                              <span className="block text-[8px] text-slate-400 font-semibold mt-0.5">
                                {Number(selectedHistoryLog.realResaca) === 1 && "Ninguna"}
                                {Number(selectedHistoryLog.realResaca) === 2 && "Leve"}
                                {Number(selectedHistoryLog.realResaca) === 3 && "Moderada"}
                                {Number(selectedHistoryLog.realResaca) === 4 && "Fuerte"}
                                {Number(selectedHistoryLog.realResaca) === 5 && "Extrema"}
                              </span>
                            </div>

                            <div className="bg-slate-50 border border-slate-100 rounded-lg p-1.5 min-w-[70px] flex flex-col justify-between">
                              <span className="block text-[8px] font-bold text-slate-400 uppercase">Deriva</span>
                              <span className="font-black text-indigo-600">{selectedHistoryLog.realCorriente}/5</span>
                              <span className="block text-[8px] text-slate-400 font-semibold mt-0.5">
                                {Number(selectedHistoryLog.realCorriente) === 1 && "Ninguna"}
                                {Number(selectedHistoryLog.realCorriente) === 2 && "Leve"}
                                {Number(selectedHistoryLog.realCorriente) === 3 && "Moderada"}
                                {Number(selectedHistoryLog.realCorriente) === 4 && "Fuerte"}
                                {Number(selectedHistoryLog.realCorriente) === 5 && "Extrema"}
                              </span>
                            </div>

                            {isSwimmer && (
                              <>
                                <div className="bg-slate-50 border border-slate-100 rounded-lg p-1.5 min-w-[70px] flex flex-col justify-between">
                                  <span className="block text-[8px] font-bold text-slate-400 uppercase font-semibold">Medusas</span>
                                  <span className="font-black text-rose-500 font-semibold">
                                    {parsedDetails.medusas}
                                  </span>
                                  <span className="block text-[8px] text-slate-400 font-semibold mt-0.5">Reportado</span>
                                </div>
                                <div className="bg-slate-50 border border-slate-100 rounded-lg p-1.5 min-w-[70px] flex flex-col justify-between">
                                  <span className="block text-[8px] font-bold text-slate-400 uppercase font-semibold">Agua</span>
                                  <span className="font-black text-emerald-600 font-semibold">
                                    {parsedDetails.agua}
                                  </span>
                                  <span className="block text-[8px] text-slate-400 font-semibold mt-0.5">Reportado</span>
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })() : (
                    <p className="text-xs text-slate-400 font-medium text-center py-6">Selecciona uno de los nados históricos arriba para ver la comparativa de desvíos.</p>
                  )}
                </div>

                {/* Dos columnas del Comparador de Hoy */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-in fade-in duration-300">
                  {/* Columna Izquierda: Historial de Calibraciones de Google Sheets */}
                  <div className="lg:col-span-4 bg-white p-6 rounded-2xl shadow-sm border border-slate-200 flex flex-col h-fit gap-4">
                    <div className="flex justify-between items-center border-b border-slate-100 pb-3">
                      <h3 className="font-bold text-slate-800 flex items-center gap-2 text-sm uppercase tracking-wide">
                        <History size={16} className="text-indigo-600" />
                        Historial Real (Sheets)
                      </h3>
                      <span className="text-[10px] text-slate-400 font-semibold uppercase bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
                        Google Sheets
                      </span>
                    </div>
                    
                    <div className="space-y-4 max-h-[700px] overflow-y-auto pr-1">
                      {isCalHistoryLoading ? (
                        <div className="flex items-center justify-center py-10 gap-2 text-slate-400">
                          <Loader2 className="animate-spin" size={16} />
                          <span className="text-xs font-semibold">Cargando base de datos...</span>
                        </div>
                      ) : calibrationHistory.length === 0 ? (
                        <p className="text-xs text-slate-400 font-medium text-center py-10">No hay registros de nado en la base de datos.</p>
                      ) : (
                        calibrationHistory.map((item, idx) => {
                          const recType = getRecordType(item);
                          if (recType === 'system_factor' || recType === 'buoy_sync') return null;
                          const parsed = parseSwimmerSensaciones(item.sensaciones);
                          let bgClass = "bg-slate-50 hover:bg-slate-100/80 border-slate-200/60";
                          let typeBadge = null;
                          
                          if (recType === 'system_factor') {
                            bgClass = "bg-amber-50/20 hover:bg-amber-50/40 border-amber-100/60";
                            typeBadge = (
                              <span className="text-[8px] font-black text-amber-700 bg-amber-100/70 px-1.5 py-0.5 rounded">
                                🔒 Factor Admin
                              </span>
                            );
                          } else if (recType === 'buoy_sync') {
                            bgClass = "bg-blue-50/20 hover:bg-blue-50/45 border-blue-100/60";
                            typeBadge = (
                              <span className="text-[8px] font-black text-blue-600 bg-blue-100/70 px-1.5 py-0.5 rounded">
                                ⚓ Boya Real
                              </span>
                            );
                          } else if (recType === 'swimmer_msg') {
                            bgClass = "bg-indigo-50/25 hover:bg-indigo-50/45 border-indigo-100/60";
                            typeBadge = (
                              <span className="text-[8px] font-black text-indigo-600 bg-indigo-100/60 px-1.5 py-0.5 rounded">
                                💬 Mensaje
                              </span>
                            );
                          } else if (recType === 'admin_alert') {
                            bgClass = "bg-rose-50/45 hover:bg-rose-50/70 border-rose-100/80 border-l-4 border-l-rose-500 animate-pulse";
                            typeBadge = (
                              <span className="text-[8px] font-black text-rose-600 bg-rose-100/70 px-1.5 py-0.5 rounded">
                                ⚠️ Alerta Admin
                              </span>
                            );
                          } else if (recType === 'admin_report') {
                            bgClass = "bg-violet-50/15 hover:bg-violet-50/30 border-violet-100/60";
                            typeBadge = (
                              <span className="text-[8px] font-black text-violet-600 bg-violet-100/70 px-1.5 py-0.5 rounded">
                                📋 Calibración
                              </span>
                            );
                          } else {
                            typeBadge = (
                              <span className="text-[8px] font-black text-emerald-600 bg-emerald-100/70 px-1.5 py-0.5 rounded">
                                👤 Reporte Nado
                              </span>
                            );
                          }

                          return (
                            <div key={idx} className={`${bgClass} p-4 rounded-xl border shadow-sm transition-all text-left`}>
                              <div className="flex justify-between items-start mb-2.5">
                                <div className="flex flex-col gap-1">
                                  <span className="text-xs font-bold text-slate-800 uppercase tracking-tight leading-none">
                                    🏖️ {BEACHES[item.playa]?.name.split(',')[0] || item.playa}
                                  </span>
                                  <div className="mt-0.5 flex gap-1 items-center">
                                    {typeBadge}
                                  </div>
                                </div>
                                <span className="text-[10px] font-bold text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded leading-none shrink-0" title="Día y hora de la sesión de nado">
                                  Nado: {formatSwimFriendly(item.fechaNado || item.fechaRegistro || item.timestamp || item.fecha, item.horaNado)}
                                </span>
                              </div>

                              {recType === 'buoy_sync' ? (
                                <div className="grid grid-cols-4 gap-1 border-y border-blue-100/60 py-2 my-2 text-center text-xs">
                                  <div>
                                    <span className="block text-[8px] font-bold text-slate-400 uppercase">Altura</span>
                                    <span className="font-black text-blue-600">{parseBoyaNum(item.boyaAltura, 0.05, 15) !== null ? `${parseBoyaNum(item.boyaAltura, 0.05, 15).toFixed(2)}m` : '—'}</span>
                                  </div>
                                  <div>
                                    <span className="block text-[8px] font-bold text-slate-400 uppercase">Periodo</span>
                                    <span className="font-black text-slate-600">{formatBoyaPeriod(item.boyaPeriodo)}</span>
                                  </div>
                                  <div>
                                    <span className="block text-[8px] font-bold text-slate-400 uppercase">Dir</span>
                                    <span className="font-extrabold text-amber-600">
                                      {(() => {
                                        const rawDir = item.boyaDireccion;
                                        const dirVal = (rawDir && Number(rawDir) !== 110)
                                          ? rawDir
                                          : (currentDayData && currentDayData.hourly && currentDayData.hourly[0] ? currentDayData.hourly[0].swellDir : null);
                                        return dirVal ? getWindDirection(dirVal) : '—';
                                      })()}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="block text-[8px] font-bold text-slate-400 uppercase">Temp</span>
                                    <span className="font-black text-indigo-600">{item.boyaTemp ? `${formatBoyaTemp(item.boyaTemp)}ºC` : '—'}</span>
                                  </div>
                                </div>
                              ) : (recType === 'swimmer_msg' || recType === 'admin_alert') ? (
                                // No rating grid for message-only / alerts
                                null
                              ) : recType === 'swimmer_report' ? (
                                <div className="grid grid-cols-3 gap-2 border-y border-slate-200/60 py-2 my-2 text-center text-xs">
                                  <div>
                                    <span className="block text-[9px] font-bold text-slate-400 uppercase font-semibold">Ola</span>
                                    <span className="font-black text-blue-600">{item.realOlas}/5</span>
                                  </div>
                                  <div>
                                    <span className="block text-[9px] font-bold text-slate-400 uppercase font-semibold">Medusas</span>
                                    <span className={`font-black ${/muchas|abund/i.test(parsed.medusas || '') ? 'text-red-600' : /pocas|algun/i.test(parsed.medusas || '') ? 'text-amber-600' : 'text-emerald-600'}`}>
                                      {parsed.medusas || 'Ninguna'}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="block text-[9px] font-bold text-slate-400 uppercase font-semibold">Agua</span>
                                    <span className={`font-black ${/sucia|espuma|basura/i.test(parsed.agua || '') ? 'text-red-600' : /turbia|algo/i.test(parsed.agua || '') ? 'text-amber-600' : 'text-indigo-600'}`}>
                                      {parsed.agua || 'Limpia'}
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                <div className="grid grid-cols-3 gap-2 border-y border-slate-200/60 py-2 my-2 text-center text-xs">
                                  <div>
                                    <span className="block text-[9px] font-bold text-slate-400 uppercase">Ola</span>
                                    <span className="font-black text-blue-600">{item.realOlas}/5</span>
                                  </div>
                                  <div>
                                    <span className="block text-[9px] font-bold text-slate-400 uppercase">Viento</span>
                                    <span className="font-black text-slate-600">{item.realVientoFza || '—'}</span>
                                  </div>
                                  <div>
                                    <span className="block text-[9px] font-bold text-slate-400 uppercase">Deriva</span>
                                    <span className="font-black text-indigo-600">{item.realCorriente}/5</span>
                                  </div>
                                </div>
                              )}

                              {(() => {
                                const isSwimmerType = recType === 'swimmer_report' || recType === 'swimmer_msg';
                                const displayComment = isSwimmerType 
                                  ? parsed.comentario 
                                  : (recType === 'admin_alert' 
                                      ? String(item.notas || item.notasCalibracion || item.sensaciones || '').replace('[ALERTA_OFICIAL]', '').replace(/\[(INFO|WARNING|DANGER|CRITICAL)\]/gi, '').trim() 
                                      : String(item.sensaciones !== null && item.sensaciones !== undefined ? item.sensaciones : ''));
                                
                                if (displayComment && recType !== 'buoy_sync') {
                                  return (
                                    <div className="space-y-1">
                                      {isSwimmerType && parsed.nombre && parsed.nombre !== 'Anónimo' && (
                                        <p className="text-[10px] font-bold text-slate-500 text-left">👤 {parsed.nombre}</p>
                                      )}
                                      <p className="text-xs text-slate-600 italic leading-tight mb-2 text-left">
                                        "{displayComment}"
                                      </p>
                                    </div>
                                  );
                                }
                                return null;
                              })()}

                              {item.boyaAltura && recType !== 'buoy_sync' && (
                                <div className="mt-2 pt-2 border-t border-slate-200/40 text-[9px] font-semibold text-slate-400 flex justify-between">
                                  <span>⚓ Boya Real: {item.boyaAltura}m</span>
                                  <span>🌡️ Agua: {formatBoyaTemp(item.boyaTemp)}ºC</span>
                                </div>
                              )}

                              <div className="mt-2 pt-2 border-t border-slate-200/20 flex justify-between items-center text-[9px] text-slate-400 font-medium">
                                <span>Origen: <strong className="text-indigo-500 font-semibold">{String(item.origenDato || 'Comunidad').split(':')[0]}</strong></span>
                                <span>
                                  Reportado: <strong>{formatFriendlyDate(item.timestamp || item.fechaRegistro || item.fecha)}</strong>
                                </span>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Columna Derecha: Comparador de Modelos (GFS vs ECMWF vs Boya) */}
                  <div className="lg:col-span-8 bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden flex flex-col h-fit">
                    <div className="p-5 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                      <div className="flex items-center gap-3">
                        <h3 className="font-bold text-slate-800 text-lg">Comparador de Previsiones</h3>
                        <span className="text-[10px] text-indigo-600 font-semibold border border-indigo-200 bg-indigo-50 px-2 py-0.5 rounded-full">
                          GFS vs ECMWF
                        </span>
                      </div>
                      <span className="text-xs text-slate-500 font-bold bg-white border border-slate-200 px-3 py-1.5 rounded-full shadow-sm flex items-center gap-1.5">
                        <Anchor size={14} className="text-blue-500" /> Hoy ({new Date().getDate()} {new Date().toLocaleString('es-ES', { month: 'short' })})
                      </span>
                    </div>
                    
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse min-w-[800px]">
                        <thead>
                          <tr className="text-slate-400 text-xs uppercase tracking-wider border-b border-slate-200 bg-slate-50/30">
                            <th className="px-5 py-4 font-bold border-r border-slate-100">Hora</th>
                            <th className="px-4 py-4 font-bold text-center border-r border-slate-100 bg-indigo-50/30" colSpan="2">Windy (ECMWF)</th>
                            <th className="px-4 py-4 font-bold text-center border-r border-slate-100 bg-sky-50/30" colSpan="2">Windy (GFS)</th>
                            <th className="px-4 py-4 font-bold text-center bg-emerald-50/30" colSpan="2">TodoSurf (NOAA/Cope)</th>
                          </tr>
                          <tr className="text-slate-400 text-[10px] uppercase border-b border-slate-100 bg-slate-50/10">
                            <th className="px-5 py-2 border-r border-slate-100"></th>
                            <th className="px-4 py-2 text-center bg-indigo-50/10">Ola</th>
                            <th className="px-4 py-2 text-center border-r border-slate-100 bg-indigo-50/10">Viento</th>
                            <th className="px-4 py-2 text-center bg-sky-50/10">Ola</th>
                            <th className="px-4 py-2 text-center border-r border-slate-100 bg-sky-50/10">Viento</th>
                            <th className="px-4 py-2 text-center bg-emerald-50/10">Ola (m)</th>
                            <th className="px-4 py-2 text-center bg-emerald-50/10">Periodo</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {isCompLoading ? (
                            <tr>
                              <td colSpan="7" className="py-20 text-center">
                                <div className="flex items-center justify-center gap-2 text-slate-400">
                                  <Loader2 className="animate-spin" size={24} />
                                  <span className="font-bold">Calculando desvíos de satélites...</span>
                                </div>
                              </td>
                            </tr>
                          ) : comparisonForecast ? (
                            comparisonForecast.map((hour, idx) => (
                              <tr key={idx} className="hover:bg-slate-50/55 transition-colors">
                                <td className="px-5 py-3 font-bold text-slate-700 border-r border-slate-100">{hour.time}</td>
                                
                                {/* ECMWF */}
                                <td className="px-4 py-3 text-center font-black text-blue-600 bg-indigo-50/5">
                                  {Number.isFinite(Number(hour.waveEcmwf)) && hour.waveEcmwf !== null ? `${Number(hour.waveEcmwf).toFixed(2)}m` : '—'}
                                </td>
                                <td className="px-4 py-3 text-center border-r border-slate-100 bg-indigo-50/5 font-semibold text-slate-700">
                                  {hour.windEcmwf !== null && hour.windEcmwf !== undefined ? `${hour.windEcmwf} kts` : '—'} <span className="text-[10px] text-slate-400">({getWindDirection(hour.windDirEcmwf)})</span>
                                </td>
                                
                                {/* GFS */}
                                <td className="px-4 py-3 text-center font-black text-blue-600 bg-sky-50/5">
                                  {Number.isFinite(Number(hour.waveGfs)) && hour.waveGfs !== null ? `${Number(hour.waveGfs).toFixed(2)}m` : '—'}
                                </td>
                                <td className="px-4 py-3 text-center border-r border-slate-100 bg-sky-50/5 font-semibold text-slate-700">
                                  {hour.windGfs !== null && hour.windGfs !== undefined ? `${hour.windGfs} kts` : '—'} <span className="text-[10px] text-slate-400">({getWindDirection(hour.windDirGfs)})</span>
                                </td>
                                
                                {/* TodoSurf (Representado por Copernicus/NOAA) */}
                                <td className="px-4 py-3 text-center font-black text-emerald-600 bg-emerald-50/5">
                                  {Number.isFinite(Number(hour.waveEcmwf)) && hour.waveEcmwf !== null ? `${Number(hour.waveEcmwf).toFixed(2)}m` : '—'}
                                </td>
                                <td className="px-4 py-3 text-center bg-emerald-50/5 font-semibold text-slate-700">
                                  {hour.periodEcmwf !== null && hour.periodEcmwf !== undefined ? `${hour.periodEcmwf}s` : '—'}
                                </td>
                              </tr>
                            ))
                          ) : (
                            <tr>
                              <td colSpan="7" className="py-10 text-center text-slate-400">Error al cargar el comparador.</td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

              </div>
            )}
          </>
        )}

        {/* COMUNIDAD OPENWATER (HITO 53.4): Solo se pinta aquí si estamos cargando o en pestaña Comparativa; en Previsión va integrada en Bloque 3 con orden móvil prioritario */}
        {(isLoading || !currentDayData || activeTab !== 'forecast') && renderCommunityFeed("mt-8")}
        
        {/* AVISO LEGAL Y ACCESO ADMINISTRADOR */}
        <div role="note" aria-label="Aviso legal y acceso administrador" className="mt-8 border-t border-slate-200 pt-6 pb-2 text-center w-full space-y-4">
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => {
                setIsAdminAuthorized(false);
                setAdminPin('');
                setIsAdminModalOpen(true);
                setReportStatus(null);
              }}
              className="text-xs font-bold text-slate-400 hover:text-indigo-600 transition-colors flex items-center gap-1 bg-slate-100 hover:bg-indigo-50 border border-slate-200 px-3 py-1.5 rounded-lg"
            >
              <ShieldAlert size={12} />
              Acceso Administrador (PIN)
            </button>
          </div>
          <div className="bg-slate-200/50 rounded-xl p-4 inline-block max-w-4xl text-left">
            <p className="text-xs text-slate-500 leading-relaxed flex items-start gap-2">
              <AlertTriangle className="shrink-0 text-slate-400 mt-0.5" size={14} />
              <span>
                <strong className="text-slate-700">Aviso Legal y Descargo de Responsabilidad:</strong> OpenWater Tracker proporciona estimaciones matemáticas basadas en modelos meteorológicos satelitales globales y algoritmos heurísticos locales. Los datos mostrados son puramente informativos y <strong>no garantizan la seguridad real</strong> en el agua. Las condiciones oceánicas pueden cambiar repentinamente. El uso de esta aplicación para planificar actividades acuáticas se realiza bajo la exclusiva responsabilidad del usuario. Ante cualquier duda, bandera roja o mala apariencia del mar en la orilla, no entre al agua.
              </span>
            </p>
          </div>
        </div>

      </div>

      {/* MODAL DE NOTIFICACIONES WEB PUSH A 5 DÍAS (HITO 52.4) */}
      <PushNotificationModal
        isOpen={isPushModalOpen}
        onClose={() => setIsPushModalOpen(false)}
        currentBeach={selectedBeach}
        onOpenOpportunities={(prefProfile, prefBeach) => {
          if (prefProfile) setOppModalProfile(prefProfile);
          if (prefBeach) setOppModalBeach(prefBeach);
          setIsPushModalOpen(false);
          setIsOpportunitiesModalOpen(true);
        }}
      />

      {/* MODAL DE RESUMEN DE OPORTUNIDADES A 5 DÍAS (HITO 52.4 - OPCIÓN C INTELIGENTE) */}
      <Opportunities5dModal
        isOpen={isOpportunitiesModalOpen}
        onClose={() => setIsOpportunitiesModalOpen(false)}
        cloudOportunidades5d={cloudOportunidades5d}
        beachData={beachData}
        selectedBeach={selectedBeach}
        initialProfile={oppModalProfile}
        initialBeach={oppModalBeach}
        onOpenPushConfig={() => setIsPushModalOpen(true)}
        onJumpToBeachDay={(playaKey, dateStr, offset) => {
          if (playaKey && BEACHES[playaKey] && playaKey !== selectedBeach) {
            pendingJumpDayRef.current = { dateStr, offset };
            handleSelectBeach(playaKey);
          } else if (Array.isArray(beachData) && beachData.length > 0) {
            const matchIdx = dateStr ? beachData.findIndex(d => d && d.isoDate === dateStr) : -1;
            if (matchIdx !== -1) {
              handleDayChange(matchIdx);
            } else if (offset !== undefined && offset !== null) {
              const clamped = Math.max(1, Math.min(beachData.length - 1, Number(offset) + 1));
              handleDayChange(clamped);
            }
          }
          setIsOpportunitiesModalOpen(false);
          setActiveTab('forecast');
        }}
      />

      {isModalOpen && (() => {
        const GUIDE_SECTIONS = [
          { id: 'semaforo', short: 'Semáforo', num: '1', title: 'El Semáforo de Seguridad (Score 0 a 100)', icon: <Activity size={18} className="text-emerald-600 shrink-0" /> },
          { id: 'vientos', short: 'Vientos', num: '2', title: 'Los 4 Vientos de Málaga y Reglas Locales', icon: <Wind size={18} className="text-sky-600 shrink-0" /> },
          { id: 'visor', short: 'Visor y Deriva', num: '3', title: 'Visor Náutico, Deriva Lateral y Luz Solar', icon: <Compass size={18} className="text-indigo-600 shrink-0" /> },
          { id: 'telemetria', short: 'Boya y Olas', num: '4', title: 'Telemetría Real (Boya 1514), Periodo y Energía (kJ)', icon: <Radio size={18} className="text-cyan-600 shrink-0" /> },
          { id: 'calibracion', short: 'Calibración', num: '5', title: 'Calibración del Club y Reportes (1/5–5/5)', icon: <Users size={18} className="text-emerald-600 shrink-0" /> },
          { id: 'agua', short: 'Agua y Neopreno', num: '6', title: 'Temperatura del Agua, Termoclina y Neopreno', icon: <Thermometer size={18} className="text-blue-600 shrink-0" /> },
          { id: 'mareas', short: 'Mareas', num: '7', title: 'Mareas en Málaga (y por qué salen metros negativos)', icon: <Waves size={18} className="text-blue-500 shrink-0" /> },
          { id: 'riesgos', short: 'Taró y Riesgos', num: '8', title: 'Taró (Niebla), Tormentas (CAPE), Agua y Medusas', icon: <CloudFog size={18} className="text-amber-600 shrink-0" /> },
          { id: 'extras', short: 'IA y Seguridad', num: '9', title: 'Socorrista Virtual IA, Alertas 5d y Seguridad Básica', icon: <ShieldCheck size={18} className="text-indigo-600 shrink-0" /> }
        ];
        const allIds = GUIDE_SECTIONS.map((s) => s.id);
        const allOpen = guideOpenSections.length >= allIds.length;
        const toggleSection = (id) => {
          setGuideOpenSections((prev) =>
            prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
          );
        };
        const jumpToSection = (id) => {
          setGuideOpenSections((prev) => (prev.includes(id) ? prev : [...prev, id]));
          setTimeout(() => {
            const el = document.getElementById(`guia-sec-${id}`);
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 40);
        };
        const toggleAllSections = () => {
          setGuideOpenSections(allOpen ? ['semaforo'] : allIds);
        };

        return (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm transition-opacity"
          role="presentation"
          onClick={() => setIsModalOpen(false)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl overflow-hidden relative flex flex-col max-h-[92vh] animate-in fade-in zoom-in duration-200"
            role="dialog"
            aria-modal="true"
            aria-labelledby="guia-nadadores-titulo"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Cabecera fija + Índice rápido clicable */}
            <div className="px-5 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-slate-100 bg-slate-50/90 sticky top-0 z-10 space-y-3">
              <div className="flex justify-between items-center gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="bg-indigo-100 p-2 rounded-xl text-indigo-600 shrink-0">
                    <BookOpen size={22} />
                  </div>
                  <div className="min-w-0">
                    <h3 id="guia-nadadores-titulo" className="text-base sm:text-lg font-extrabold text-slate-800 tracking-tight truncate">
                      Guía Local para Nadadores
                    </h3>
                    <p className="text-[11px] sm:text-xs text-slate-500 font-medium">
                      Cómo leer OpenWater Málaga · Pulsa un tema para desplegar
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={toggleAllSections}
                    className="text-[10px] sm:text-[11px] font-bold px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 transition-colors cursor-pointer"
                  >
                    {allOpen ? 'Contraer' : 'Abrir todo'}
                  </button>
                  <button 
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="p-2 hover:bg-slate-200 rounded-full text-slate-500 transition-colors cursor-pointer"
                    aria-label="Cerrar guía"
                  >
                    <X size={22} />
                  </button>
                </div>
              </div>

              {/* Índice rápido en píldoras */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-thin">
                {GUIDE_SECTIONS.map((sec) => {
                  const isOpen = guideOpenSections.includes(sec.id);
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => jumpToSection(sec.id)}
                      className={`shrink-0 text-[10.5px] font-bold px-2.5 py-1 rounded-full border transition-colors cursor-pointer ${
                        isOpen
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200'
                      }`}
                    >
                      {sec.num}. {sec.short}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto space-y-3.5">
              
              <p className="text-slate-600 leading-relaxed text-xs sm:text-sm bg-slate-50 border border-slate-100 rounded-2xl p-3.5">
                Hemos pasado los datos satelitales, la <strong>Boya 1514 de Málaga</strong> y la estación <strong>Meteo 4505</strong> por el <strong>"filtro de la experiencia local malagueña"</strong> y los reportes reales del club. Usa el índice superior o toca cualquier apartado para profundizar.
              </p>

              {/* 1. EL SEMÁFORO DE SEGURIDAD (SCORE 0-100) */}
              <section id="guia-sec-semaforo" className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs">
                <button
                  type="button"
                  onClick={() => toggleSection('semaforo')}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                  aria-expanded={guideOpenSections.includes('semaforo')}
                >
                  <span className="font-bold text-slate-800 text-sm sm:text-base flex items-center gap-2">
                    <Activity size={18} className="text-emerald-600 shrink-0" />
                    <span>1. El Semáforo de Seguridad (Score 0 a 100)</span>
                  </span>
                  {guideOpenSections.includes('semaforo') ? <ChevronUp size={18} className="text-slate-400 shrink-0" /> : <ChevronDown size={18} className="text-slate-400 shrink-0" />}
                </button>
                {guideOpenSections.includes('semaforo') && (
                  <div className="px-4 pb-4 pt-1 border-t border-slate-100 space-y-3">
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                      El <strong>Score OpenWater</strong> resume de un vistazo el estado de la playa combinando altura de ola calibrada en orilla, energía en kJ, fuerza y dirección del viento, deriva lateral, visibilidad (Taró) y riesgo de tormenta o lluvia reciente:
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                      <div className="bg-emerald-50 p-3.5 rounded-2xl border border-emerald-200">
                        <div className="flex items-center gap-2 mb-1.5">
                          <span className="text-xs font-black px-2 py-0.5 rounded-full bg-emerald-600 text-white">71 - 100</span>
                          <strong className="text-xs font-bold text-emerald-900">🟢 Óptimo / Excelente</strong>
                        </div>
                        <p className="text-[11px] text-emerald-800 leading-snug">
                          Mar apacible, balsa o rizado muy cómodo. Condiciones idóneas para cualquier nivel de natación.
                        </p>
                      </div>

                      <div className="bg-amber-50 p-3.5 rounded-2xl border border-amber-200">
                        <div className="flex items-center gap-2 mb-1.5">
                          <span className="text-xs font-black px-2 py-0.5 rounded-full bg-amber-600 text-white">41 - 70</span>
                          <strong className="text-xs font-bold text-amber-900">🟡 Precaución / Técnico</strong>
                        </div>
                        <p className="text-[11px] text-amber-800 leading-snug">
                          Mar de fondo o brisa picada. Requiere buena técnica de respiración, atención a la deriva y experiencia previa.
                        </p>
                      </div>

                      <div className="bg-rose-50 p-3.5 rounded-2xl border border-rose-200">
                        <div className="flex items-center gap-2 mb-1.5">
                          <span className="text-xs font-black px-2 py-0.5 rounded-full bg-rose-600 text-white">0 - 40</span>
                          <strong className="text-xs font-bold text-rose-900">🔴 Riesgo Alto / Adverso</strong>
                        </div>
                        <p className="text-[11px] text-rose-800 leading-snug">
                          Rompiente orillera fuerte, mar cruzado, rayos (CAPE), Taró espeso o agua sucia post-lluvia. Mejor buscar alternativa o piscina.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* 2. LOS 4 VIENTOS DE MÁLAGA Y REGLAS LOCALES */}
              <section id="guia-sec-vientos" className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs">
                <button
                  type="button"
                  onClick={() => toggleSection('vientos')}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                  aria-expanded={guideOpenSections.includes('vientos')}
                >
                  <span className="font-bold text-slate-800 text-sm sm:text-base flex items-center gap-2">
                    <Wind size={18} className="text-sky-600 shrink-0" />
                    <span>2. Los 4 Vientos de Málaga y Reglas Locales</span>
                  </span>
                  {guideOpenSections.includes('vientos') ? <ChevronUp size={18} className="text-slate-400 shrink-0" /> : <ChevronDown size={18} className="text-slate-400 shrink-0" />}
                </button>
                {guideOpenSections.includes('vientos') && (
                  <div className="px-4 pb-4 pt-2 border-t border-slate-100 space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      <div className="bg-rose-50/70 p-3.5 rounded-2xl border border-rose-200/80">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <strong className="text-xs sm:text-sm font-black text-rose-900">🏔️ Terral (Norte / NO)</strong>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">De tierra a mar</span>
                        </div>
                        <p className="text-xs text-slate-700 leading-snug">
                          <strong>La Trampa del Terral:</strong> deja la orilla como un plato de aceite, pero si sopla con fuerza te empuja mar adentro y puede enfriar el agua superficial. Nada siempre paralelo a la orilla.
                        </p>
                      </div>

                      <div className="bg-indigo-50/70 p-3.5 rounded-2xl border border-indigo-200/80">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <strong className="text-xs sm:text-sm font-black text-indigo-900">🌊 Levante (Este / SE)</strong>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">Trae mar de fondo</span>
                        </div>
                        <p className="text-xs text-slate-700 leading-snug">
                          Levanta ola más larga con rompiente en orilla, genera deriva hacia el Oeste (Fuengirola) y, si es sostenido, suele arrastrar enjambres de medusas hacia las playas.
                        </p>
                      </div>

                      <div className="bg-amber-50/70 p-3.5 rounded-2xl border border-amber-200/80">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <strong className="text-xs sm:text-sm font-black text-amber-900">💨 Poniente (Oeste / SO)</strong>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">Chop + agua fría</span>
                        </div>
                        <p className="text-xs text-slate-700 leading-snug">
                          <strong>La "Lavadora" Térmica:</strong> suele arreciar a mediodía (&gt;12 kt) levantando mar picado incómodo para respirar, deriva hacia el Este (Rincón) y aflora agua fría de fondo.
                        </p>
                      </div>

                      <div className="bg-purple-50/70 p-3.5 rounded-2xl border border-purple-200/80">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <strong className="text-xs sm:text-sm font-black text-purple-900">⚓ Sur / Virazón Térmica</strong>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700">Frontal a costa</span>
                        </div>
                        <p className="text-xs text-slate-700 leading-snug">
                          Entra de frente contra la bahía generando ola corta, desordenada e incómoda en la orilla, especialmente a partir de mediodía en meses cálidos.
                        </p>
                      </div>
                    </div>

                    <div className="pt-1">
                      <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-400 mb-2">
                        🧠 Reglas locales del "Cerebro Malagueño"
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                        <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/80">
                          <h5 className="font-bold text-slate-800 text-xs mb-1">🌊 El "Magón" (Swell Limpio)</h5>
                          <p className="text-[11px] text-slate-600 leading-snug">Ola tendida sin viento. Aunque ronde 0.5m, la app no castiga en exceso porque el mar de fondo ordenado se nada bien.</p>
                        </div>
                        <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/80">
                          <h5 className="font-bold text-slate-800 text-xs mb-1">🛡️ Efecto Embudo (Pedregalejo)</h5>
                          <p className="text-[11px] text-slate-600 leading-snug">Con Levante &gt;0.30m, las bahías en U de Pedregalejo encajonan el oleaje aumentando el rebote y turbulencia en las bocanas.</p>
                        </div>
                        <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/80">
                          <h5 className="font-bold text-slate-800 text-xs mb-1">⚠️ Falsa Calma (Corriente Fondo)</h5>
                          <p className="text-[11px] text-slate-600 leading-snug">Superficie aparentemente lisa pero con periodo largo (&gt;4.0s) empujando por abajo. La app detecta este desbalance para no bajar la guardia.</p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* 3. VISOR NÁUTICO, DERIVA LATERAL Y LUZ SOLAR */}
              <section id="guia-sec-visor" className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs">
                <button
                  type="button"
                  onClick={() => toggleSection('visor')}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                  aria-expanded={guideOpenSections.includes('visor')}
                >
                  <span className="font-bold text-slate-800 text-sm sm:text-base flex items-center gap-2">
                    <Compass size={18} className="text-indigo-600 shrink-0" />
                    <span>3. Visor Náutico, Deriva Lateral y Luz Solar</span>
                  </span>
                  {guideOpenSections.includes('visor') ? <ChevronUp size={18} className="text-slate-400 shrink-0" /> : <ChevronDown size={18} className="text-slate-400 shrink-0" />}
                </button>
                {guideOpenSections.includes('visor') && (
                  <div className="px-4 pb-4 pt-2 border-t border-slate-100 space-y-3 text-xs sm:text-sm text-slate-600">
                    <div className="bg-slate-900 text-slate-200 p-3.5 rounded-2xl border border-slate-700 space-y-2">
                      <strong className="text-indigo-300 text-xs uppercase tracking-wide block">🧭 Qué ves en el mapa del Visor Náutico</strong>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11.5px] leading-snug">
                        <p><strong className="text-amber-300">• Línea naranja discontinua:</strong> trazado real de la arena (<em>Eje Costa</em>). El <em>Frente Marino</em> indica hacia dónde mira la playa a mar abierto.</p>
                        <p><strong className="text-sky-300">• Punto azul con halo blanco:</strong> tu punto de entrada en la orilla.</p>
                        <p><strong className="text-cyan-300">• Flecha de viento (color según fuerza):</strong> apunta <em>hacia dónde sopla</em> el viento, no de dónde viene.</p>
                        <p><strong className="text-indigo-300">• Flecha violeta:</strong> apunta <em>hacia dónde empuja la ola (Swell)</em>.</p>
                      </div>
                    </div>

                    <div className="space-y-2.5 bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                      <div className="flex gap-2.5 items-start">
                        <Navigation className="text-indigo-600 shrink-0 mt-0.5" size={18} />
                        <div>
                          <strong className="text-slate-800">Deriva Lateral (Este · Rincón/Nerja vs Oeste · Fuengirola):</strong>
                          <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                            Combinando el ángulo de la costa con el oleaje y el viento, calculamos hacia dónde te desplaza la corriente paralela a la playa: hacia el <strong>Este (Rincón/Nerja)</strong> o hacia el <strong>Oeste (Fuengirola)</strong>.
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2.5 items-start">
                        <span className="text-base shrink-0">💡</span>
                        <div>
                          <strong className="text-slate-800">Regla de oro — Estrategia Táctica (Ida ↔ Vuelta):</strong>
                          <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                            Empieza siempre nadando <strong>en contra de la deriva</strong> cuando tienes fuerzas, para hacer el regreso <strong>a favor de corriente</strong> cuando estés más cansado.
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2.5 items-start">
                        <AlertTriangle className="text-red-500 shrink-0 mt-0.5" size={18} />
                        <div>
                          <strong className="text-slate-800">La Resaca (succión hacia mar abierto):</strong>
                          <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                            Cuando entra oleaje fuerte, el agua acumulada busca salida creando canales de retorno. Si te atrapa una resaca, <strong>no luches de frente</strong>: nada paralelo a la orilla hasta salir del canal.
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2.5 items-start">
                        <Sun className="text-amber-500 shrink-0 mt-0.5" size={18} />
                        <div>
                          <strong className="text-slate-800">Luz Solar Útil (Ocaso vs Crepúsculo):</strong>
                          <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                            El <strong>Ocaso</strong> es cuando se pone el sol; el <strong>Crepúsculo</strong> marca el límite de luz residual. Planifica salir del agua antes del ocaso para que barcos y acompañantes te vean siempre.
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* 4. TELEMETRÍA REAL (BOYA 1514 + DIQUE 4505), PERIODO Y ENERGÍA */}
              <section id="guia-sec-telemetria" className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs">
                <button
                  type="button"
                  onClick={() => toggleSection('telemetria')}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                  aria-expanded={guideOpenSections.includes('telemetria')}
                >
                  <span className="font-bold text-slate-800 text-sm sm:text-base flex items-center gap-2">
                    <Radio size={18} className="text-cyan-600 shrink-0" />
                    <span>4. Telemetría Real (Boya 1514), Periodo y Energía (kJ)</span>
                  </span>
                  {guideOpenSections.includes('telemetria') ? <ChevronUp size={18} className="text-slate-400 shrink-0" /> : <ChevronDown size={18} className="text-slate-400 shrink-0" />}
                </button>
                {guideOpenSections.includes('telemetria') && (
                  <div className="px-4 pb-4 pt-2 border-t border-slate-100 space-y-3 text-xs sm:text-sm text-slate-600">
                    <div className="space-y-2.5 bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                      <div className="flex gap-2.5 items-start">
                        <Anchor className="text-cyan-600 shrink-0 mt-0.5" size={18} />
                        <div>
                          <strong className="text-slate-800">Boya Costera 1514 + Estación Meteo 4505 (Puertos del Estado):</strong>
                          <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                            La <strong>Boya 1514</strong> flota frente a Málaga midiendo altura real de ola (<strong>Hm0</strong>: media del tercio de olas más altas, lo que tú percibes nadando), periodo y temperatura del mar. La <strong>Meteo 4505</strong> (Dique de Levante) mide viento y aire reales. Como cada playa tiene su propio abrigo, la <strong>Orilla estimada</strong> suele ser inferior a la boya.
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2.5 items-start">
                        <Activity className="text-indigo-600 shrink-0 mt-0.5" size={18} />
                        <div>
                          <strong className="text-slate-800">Auditoría de modelos ("Boya vs Previsiones"):</strong>
                          <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                            En la tarjeta de Telemetría puedes pulsar <strong>Boya vs Previsiones</strong> para comparar en tiempo real qué modelo satelital está acertando más hoy frente a la boya real.
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Tabla rápida de Periodo */}
                    <div>
                      <strong className="text-slate-800 text-xs block mb-1.5">⏱️ Cómo interpretar el Periodo de ola (Tp / Tm · segundos entre crestas):</strong>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80">
                          <span className="text-[11px] font-black text-amber-800 block">&lt; 4s · Mar corto / picado</span>
                          <p className="text-[11px] text-amber-900/80 mt-0.5 leading-snug">Olas muy seguidas por viento local. Menos potencia, pero incómodo para coger aire.</p>
                        </div>
                        <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200/80">
                          <span className="text-[11px] font-black text-blue-800 block">4s – 6.5s · Oleaje medio</span>
                          <p className="text-[11px] text-blue-900/80 mt-0.5 leading-snug">Mar más organizado. Permite llevar ritmo constante si la altura es moderada.</p>
                        </div>
                        <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200/80">
                          <span className="text-[11px] font-black text-indigo-800 block">≥ 6.5s · Mar de fondo</span>
                          <p className="text-[11px] text-indigo-900/80 mt-0.5 leading-snug">Olas espaciadas con mucha energía interna. Aunque parezca limpio, empuja fuerte en orilla.</p>
                        </div>
                      </div>
                    </div>

                    <div className="bg-orange-50 p-3.5 rounded-xl border border-orange-200 text-xs text-orange-900 font-medium flex items-start gap-2.5">
                      <Info className="shrink-0 text-orange-600 mt-0.5" size={18} />
                      <p className="leading-snug">
                        <strong>La regla al cuadrado de la Energía (kJ) y Coef. ×:</strong> una ola de 0.8m no tiene el doble de fuerza que una de 0.4m... <strong>¡tiene 4 veces más energía!</strong> El <strong>Coef. ×</strong> que ves al desplegar cada hora ajusta esa energía según la dirección y el periodo del oleaje.
                      </p>
                    </div>
                  </div>
                )}
              </section>

              {/* 5. CALIBRACIÓN DEL CLUB, REPORTES (1/5-5/5) Y COEF. × */}
              <section id="guia-sec-calibracion" className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs">
                <button
                  type="button"
                  onClick={() => toggleSection('calibracion')}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                  aria-expanded={guideOpenSections.includes('calibracion')}
                >
                  <span className="font-bold text-slate-800 text-sm sm:text-base flex items-center gap-2">
                    <Users size={18} className="text-emerald-600 shrink-0" />
                    <span>5. Calibración del Club y Reportes (1/5–5/5)</span>
                  </span>
                  {guideOpenSections.includes('calibracion') ? <ChevronUp size={18} className="text-slate-400 shrink-0" /> : <ChevronDown size={18} className="text-slate-400 shrink-0" />}
                </button>
                {guideOpenSections.includes('calibracion') && (
                  <div className="px-4 pb-4 pt-2 border-t border-slate-100 space-y-3 text-xs sm:text-sm text-slate-600">
                    <p className="text-xs leading-relaxed">
                      Cada playa responde distinto según de dónde venga el mar. Con tus reportes reales tras el nado (botón <strong>📝 Reportar estado</strong>), la app calibra el factor de abrigo en orilla para cada sector de viento/oleaje:
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                        <span className="text-[11px] font-black text-emerald-800 block">✓ Ajustada por el club</span>
                        <p className="text-[11px] text-emerald-900/80 mt-0.5 leading-snug">Sector respaldado por 3 o más reportes reales. Máxima fiabilidad en orilla.</p>
                      </div>
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                        <span className="text-[11px] font-black text-amber-800 block">● En ajuste (1–2/3 rep.)</span>
                        <p className="text-[11px] text-amber-900/80 mt-0.5 leading-snug">Ya tiene referencias reales pero sigue afinándose con nuevos reportes.</p>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                        <span className="text-[11px] font-black text-slate-700 block">○ Modelo teórico (0 rep.)</span>
                        <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">Aún sin reportes en esa combinación concreta; usa física teórica + abrigo estimado.</p>
                      </div>
                    </div>

                    <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80 space-y-1.5">
                      <strong className="text-slate-800 text-xs block">📏 Escala de reportes comunitarios (1/5 a 5/5):</strong>
                      <div className="grid grid-cols-1 sm:grid-cols-5 gap-1.5 text-[11px]">
                        <div className="bg-white p-2 rounded-lg border border-slate-200"><strong className="text-emerald-700 block">1/5 · Calma</strong>Plato / balsa total</div>
                        <div className="bg-white p-2 rounded-lg border border-slate-200"><strong className="text-emerald-600 block">2/5 · Suave</strong>Rizado cómodo</div>
                        <div className="bg-white p-2 rounded-lg border border-slate-200"><strong className="text-amber-600 block">3/5 · Moderado</strong>Técnico / movido</div>
                        <div className="bg-white p-2 rounded-lg border border-slate-200"><strong className="text-orange-600 block">4/5 · Fuerte</strong>Rompiente dura</div>
                        <div className="bg-white p-2 rounded-lg border border-slate-200"><strong className="text-rose-600 block">5/5 · Muy fuerte</strong>Temporal / no nadar</div>
                      </div>
                      <p className="text-[11px] text-slate-500 pt-1">
                        Además, las alertas publicadas por Administradores aparecen destacadas en el feed de Comunidad.
                      </p>
                    </div>
                  </div>
                )}
              </section>

              {/* 6. TEMPERATURA DEL AGUA, TERMOCLINA Y NEOPRENO */}
              <section id="guia-sec-agua" className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs">
                <button
                  type="button"
                  onClick={() => toggleSection('agua')}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                  aria-expanded={guideOpenSections.includes('agua')}
                >
                  <span className="font-bold text-slate-800 text-sm sm:text-base flex items-center gap-2">
                    <Thermometer size={18} className="text-blue-600 shrink-0" />
                    <span>6. Temperatura del Agua, Termoclina y Neopreno</span>
                  </span>
                  {guideOpenSections.includes('agua') ? <ChevronUp size={18} className="text-slate-400 shrink-0" /> : <ChevronDown size={18} className="text-slate-400 shrink-0" />}
                </button>
                {guideOpenSections.includes('agua') && (
                  <div className="px-4 pb-4 pt-2 border-t border-slate-100 space-y-3 text-xs sm:text-sm text-slate-600">
                    <div className="space-y-2.5 bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                      <div className="flex gap-2.5 items-start">
                        <ThermometerSun className="text-amber-500 shrink-0 mt-0.5" size={18} />
                        <div>
                          <strong className="text-slate-800">Boya Real (1514) vs Satélite:</strong>
                          <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                            La Boya 1514 mide la temperatura real sumergida. El satélite mide la película superficial y suele marcar <strong>2ºC o 3ºC más</strong> de lo que notas al meterte en la playa.
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2.5 items-start">
                        <Droplets className="text-cyan-600 shrink-0 mt-0.5" size={18} />
                        <div>
                          <strong className="text-slate-800">Termoclina (0–20 cm vs 1.5 m) y Bolsas Frías:</strong>
                          <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                            Comparamos la superficie con el agua a 1.5m (donde va tu cuerpo al nadar). Si indica <strong>"Mezclado"</strong> la temperatura es uniforme; si hay salto térmico notarás capas frías. Tras varios días de Poniente, el mar "escupe" agua profunda a 17ºC–18ºC incluso en verano.
                          </p>
                        </div>
                      </div>
                    </div>

                    <div>
                      <strong className="text-slate-800 text-xs block mb-1.5">🏊 Referencia orientativa de Neopreno (según tolerancia personal):</strong>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80">
                          <strong className="text-amber-800 block">≥ 21ºC</strong>
                          <span>Bañador (agua agradable)</span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200/80">
                          <strong className="text-emerald-800 block">18ºC – 21ºC</strong>
                          <span>Bañador o neopreno corto / sin mangas</span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200/80">
                          <strong className="text-sky-800 block">15ºC – 18ºC</strong>
                          <span>Neopreno completo (3/2mm o 4/3mm)</span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200/80">
                          <strong className="text-indigo-800 block">&lt; 15ºC</strong>
                          <span>Completo + gorro térmico y escarpines</span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* 7. MAREAS EN MÁLAGA */}
              <section id="guia-sec-mareas" className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs">
                <button
                  type="button"
                  onClick={() => toggleSection('mareas')}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                  aria-expanded={guideOpenSections.includes('mareas')}
                >
                  <span className="font-bold text-slate-800 text-sm sm:text-base flex items-center gap-2">
                    <Waves size={18} className="text-blue-500 shrink-0" />
                    <span>7. Mareas en Málaga (y por qué salen metros negativos)</span>
                  </span>
                  {guideOpenSections.includes('mareas') ? <ChevronUp size={18} className="text-slate-400 shrink-0" /> : <ChevronDown size={18} className="text-slate-400 shrink-0" />}
                </button>
                {guideOpenSections.includes('mareas') && (
                  <div className="px-4 pb-4 pt-2 border-t border-slate-100 space-y-2.5 text-xs text-slate-600 leading-relaxed">
                    <p>
                      A diferencia del Atlántico, en el Mediterráneo malagueño tenemos <strong>micromareas</strong>: entre la <strong>Pleamar (Marea alta)</strong> y la <strong>Bajamar (Marea baja)</strong> suele haber solo <strong>30 a 60 cm de desnivel</strong> (lo ves resumido en <em>"Desnivel hoy"</em>).
                    </p>
                    <div className="bg-blue-50 p-3.5 rounded-xl border border-blue-200/80 text-blue-950">
                      <strong className="block mb-1">💡 ¿Por qué aparecen cifras como -0.35m o -0.77m?</strong>
                      <p className="leading-snug">
                        El satélite y REDMAR expresan la altura respecto al <em>nivel medio del mar</em> (0.00m). Cuando hay <strong>anticiclón (alta presión atmosférica)</strong>, el peso del aire "empuja" la superficie del mar unos centímetros hacia abajo, haciendo que la cota sea negativa. Lo importante para ti es la diferencia entre Pleamar y Bajamar, no el signo negativo.
                      </p>
                    </div>
                  </div>
                )}
              </section>

              {/* 8. TARÓ, TORMENTAS (CAPE), AGUA Y MEDUSAS */}
              <section id="guia-sec-riesgos" className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs">
                <button
                  type="button"
                  onClick={() => toggleSection('riesgos')}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                  aria-expanded={guideOpenSections.includes('riesgos')}
                >
                  <span className="font-bold text-slate-800 text-sm sm:text-base flex items-center gap-2">
                    <CloudFog size={18} className="text-amber-600 shrink-0" />
                    <span>8. Taró (Niebla), Tormentas (CAPE), Agua y Medusas</span>
                  </span>
                  {guideOpenSections.includes('riesgos') ? <ChevronUp size={18} className="text-slate-400 shrink-0" /> : <ChevronDown size={18} className="text-slate-400 shrink-0" />}
                </button>
                {guideOpenSections.includes('riesgos') && (
                  <div className="px-4 pb-4 pt-2 border-t border-slate-100 space-y-2.5 bg-slate-50/60 text-xs text-slate-600">
                    <div className="flex gap-2.5 items-start">
                      <span className="text-base shrink-0">🌫️</span>
                      <div>
                        <strong className="text-slate-800">El Taró (Niebla marina de advección):</strong>
                        <p className="mt-0.5 leading-snug">
                          Típico del verano cuando aire cálido de Levante pasa sobre agua fría de Poniente. <strong>Severo (&lt; 1 km):</strong> peligro real de desorientación pasadas las boyas amarillas. <strong>Moderado (1 a 3 km):</strong> visibilidad reducida hacia barcos y espigones; nada pegado a las boyas.
                        </p>
                      </div>
                    </div>
                    <div className="flex gap-2.5 items-start">
                      <Zap className="text-amber-500 shrink-0 mt-0.5" size={18} />
                      <div>
                        <strong className="text-slate-800">Índice Convectivo CAPE (Tormentas eléctricas):</strong>
                        <p className="mt-0.5 leading-snug">
                          Cuando CAPE supera 800–1200 J/kg se activa el aviso preventivo de rayos. En el mar, la cabeza del nadador es el punto más elevado: ante riesgo eléctrico, fuera del agua.
                        </p>
                      </div>
                    </div>
                    <div className="flex gap-2.5 items-start">
                      <TestTubes className="text-emerald-600 shrink-0 mt-0.5" size={18} />
                      <div>
                        <strong className="text-slate-800">Memoria de Contaminación 48 horas:</strong>
                        <p className="mt-0.5 leading-snug">
                          Tras lluvias intensas o arrastres del Río Guadalhorce y arroyos, la app mantiene aviso prudente durante 48 horas hasta que las corrientes renuevan el agua de orilla.
                        </p>
                      </div>
                    </div>
                    <div className="flex gap-2.5 items-start">
                      <span className="text-base shrink-0">🪼</span>
                      <div>
                        <strong className="text-slate-800">Riesgo de Medusas (+ enlace Oceanaria):</strong>
                        <p className="mt-0.5 leading-snug">
                          Estimado por vientos sostenidos de Levante que empujan enjambres a la costa. Puedes contrastarlo en 1 toque con los avistamientos de <strong>Oceanaria ↗</strong> dentro de la tarjeta de Playa.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* 9. SOCORRISTA VIRTUAL IA, ALERTAS 5D Y SEGURIDAD BÁSICA */}
              <section id="guia-sec-extras" className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs">
                <button
                  type="button"
                  onClick={() => toggleSection('extras')}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                  aria-expanded={guideOpenSections.includes('extras')}
                >
                  <span className="font-bold text-slate-800 text-sm sm:text-base flex items-center gap-2">
                    <ShieldCheck size={18} className="text-indigo-600 shrink-0" />
                    <span>9. Socorrista Virtual IA, Alertas 5d y Seguridad Básica</span>
                  </span>
                  {guideOpenSections.includes('extras') ? <ChevronUp size={18} className="text-slate-400 shrink-0" /> : <ChevronDown size={18} className="text-slate-400 shrink-0" />}
                </button>
                {guideOpenSections.includes('extras') && (
                  <div className="px-4 pb-4 pt-2 border-t border-slate-100 space-y-2.5 text-xs text-slate-600">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                      <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200/80">
                        <strong className="text-blue-900 flex items-center gap-1.5 mb-1"><Bot size={15} /> Socorrista Virtual IA</strong>
                        <p className="text-[11px] text-slate-700 leading-snug">Genera un briefing claro en lenguaje natural cruzando mar, viento, neopreno y mejor franja de tu playa elegida.</p>
                      </div>
                      <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200/80">
                        <strong className="text-indigo-900 flex items-center gap-1.5 mb-1"><BellRing size={15} /> Alertas 5d</strong>
                        <p className="text-[11px] text-slate-700 leading-snug">Activa notificaciones automáticas para que la app te avise cuando se abra una ventana óptima en los próximos 5 días.</p>
                      </div>
                      <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/80">
                        <strong className="text-emerald-900 flex items-center gap-1.5 mb-1"><ShieldCheck size={15} /> Básicos en el mar</strong>
                        <p className="text-[11px] text-slate-700 leading-snug">Usa siempre <strong>boya de señalización</strong> y gorro visible, respeta la línea de boyas amarillas, no nades solo con mar técnico y protege tu piel (el agua multiplica el <strong>Índice UV</strong>).</p>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* ADVERTENCIA DE SENTIDO COMÚN (SIEMPRE VISIBLE) */}
              <div className="bg-amber-50 p-3.5 sm:p-4 rounded-2xl border border-amber-200 text-xs sm:text-sm text-amber-900 font-medium flex items-start gap-2.5">
                <Info className="shrink-0 text-amber-600 mt-0.5" size={19} />
                <p className="leading-snug">
                  <strong>El sentido común manda:</strong> Estas previsiones son modelos y cálculos. Si la app indica un score verde pero al llegar a la playa ves bandera roja, rompiente excesiva o tienes dudas, <strong>no te metas al agua</strong>. Tu instinto es el mejor satélite.
                </p>
              </div>

            </div>
          </div>
        </div>
        );
      })()}
      {isAdminModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm transition-opacity"
          role="presentation"
          onClick={() => setIsAdminModalOpen(false)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl w-full max-w-lg md:max-w-2xl overflow-hidden relative flex flex-col max-h-[92vh] animate-in fade-in zoom-in duration-200"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-5 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
              <div className="flex items-center gap-2">
                <ShieldAlert className="text-indigo-600" size={20} />
                <h3 className="text-base font-bold text-slate-800">Panel de Calibración Rápida</h3>
              </div>
              <button 
                type="button"
                onClick={() => setIsAdminModalOpen(false)}
                className="p-2 hover:bg-slate-200 rounded-full text-slate-500 transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            
            <div className="p-6 overflow-y-auto">
              {!isAdminAuthorized ? (
                /* FORMULARIO DE PIN */
                <form onSubmit={handleVerifyPin} className="space-y-4">
                  <p className="text-xs text-slate-500 font-medium">Introduce el código PIN de administración para registrar tu sesión de nado.</p>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase mb-2">PIN Administrador</label>
                    <input 
                      type="password"
                      value={adminPin}
                      onChange={(e) => setAdminPin(e.target.value)}
                      placeholder="****"
                      className="w-full border border-slate-300 rounded-xl px-4 py-3 text-center font-bold tracking-widest text-lg outline-none focus:border-indigo-500"
                    />
                  </div>
                  {reportStatus && (
                    <div className="bg-red-50 text-red-600 p-3 rounded-lg text-xs font-bold text-center border border-red-100">
                      {reportStatus.text}
                    </div>
                  )}
                  <button 
                    type="submit"
                    className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 rounded-xl transition-colors shadow-md text-sm"
                  >
                    Verificar Acceso
                  </button>
                </form>
              ) : (
                <>
                  {/* HITO 37/50: Indicador Visual de Versión, Entorno y Utilidades en Panel de Admin */}
                  <div className="bg-slate-900 text-white px-3.5 py-2.5 rounded-2xl mb-4 flex flex-wrap items-center justify-between gap-2 shadow-md border border-slate-800">
                    <div className="flex items-center gap-2 text-xs font-black tracking-wide">
                      <span className="bg-emerald-400 text-slate-950 px-2 py-0.5 rounded text-[10px] uppercase font-black tracking-wider">
                        ENTORNO {APP_BUILD_INFO.rama}
                      </span>
                      <span className="text-slate-200">🛠️ {APP_BUILD_INFO.hito} — {APP_BUILD_INFO.nombreHito}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleTriggerArchiveSheets}
                        disabled={isArchiving}
                        className="bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 border border-sky-400/30 px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-all"
                        title="Archivar registros antiguos (>60 días) en HISTORICO_CALIBRACION y HISTORICO_BOYA_REAL"
                      >
                        {isArchiving ? <Loader2 className="w-3 h-3 animate-spin" /> : <span>📦</span>}
                        {isArchiving ? 'Archivando...' : 'Archivar Hojas (>60d)'}
                      </button>
                      <span className="text-[10px] text-slate-400 font-mono hidden sm:inline">
                        Build: {APP_BUILD_INFO.fechaBuild} ({APP_BUILD_INFO.version})
                      </span>
                    </div>
                  </div>

                  {/* PESTAÑAS NAVEGACIÓN ADMIN */}
                  <div className="flex border-b border-slate-200 mb-5 bg-slate-100/80 p-1 rounded-2xl gap-1 overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => setAdminTab('factors')}
                      className={`flex-1 py-2 px-2 rounded-xl font-extrabold text-[11px] transition-all flex items-center justify-center gap-1 shrink-0 cursor-pointer ${adminTab === 'factors' ? 'bg-white text-indigo-700 shadow-sm border border-slate-200/60' : 'text-slate-500 hover:text-slate-800'}`}
                    >
                      ⚙️ Factores y Sectores
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdminTab('cross_analysis')}
                      className={`flex-1 py-2 px-2 rounded-xl font-extrabold text-[11px] transition-all flex items-center justify-center gap-1 shrink-0 cursor-pointer ${adminTab === 'cross_analysis' ? 'bg-white text-indigo-700 shadow-sm border border-slate-200/60' : 'text-slate-500 hover:text-slate-800'}`}
                    >
                      🔀 Análisis Cruzado
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdminTab('chart')}
                      className={`flex-1 py-2 px-2 rounded-xl font-extrabold text-[11px] transition-all flex items-center justify-center gap-1 shrink-0 cursor-pointer ${adminTab === 'chart' ? 'bg-white text-indigo-700 shadow-sm border border-slate-200/60' : 'text-slate-500 hover:text-slate-800'}`}
                    >
                      📈 Triangulación
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdminTab('compass')}
                      className={`flex-1 py-2 px-2 rounded-xl font-extrabold text-[11px] transition-all flex items-center justify-center gap-1 shrink-0 cursor-pointer ${adminTab === 'compass' ? 'bg-white text-indigo-700 shadow-sm border border-slate-200/60' : 'text-slate-500 hover:text-slate-800'}`}
                    >
                      🧭 Brújula Costera
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdminTab('report')}
                      className={`flex-1 py-2 px-2 rounded-xl font-extrabold text-[11px] transition-all flex items-center justify-center gap-1 shrink-0 cursor-pointer ${adminTab === 'report' ? 'bg-white text-indigo-700 shadow-sm border border-slate-200/60' : 'text-slate-500 hover:text-slate-800'}`}
                    >
                      📝 Registrar / Alerta
                    </button>
                  </div>

                  {/* PESTAÑA 1: REGISTRAR NADO, TELEMETRÍA BOYA O ALERTA OFICIAL */}
                  {adminTab === 'report' && (
                    <form onSubmit={handleSendReport} className="space-y-3.5 text-left">
                      
                      {/* SELECTOR SUPERIOR DE LOS 3 MODOS */}
                      <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-2xl border border-slate-200/90 shadow-2xs">
                        <button
                          type="button"
                          onClick={() => {
                            setAdminReportMode('full');
                            setAdminIsAlert(false);
                            if (adminPlaya === 'todas') setAdminPlaya(selectedBeach);
                          }}
                          className={`py-2 px-1.5 rounded-xl text-[11px] font-black transition-all flex items-center justify-center gap-1 cursor-pointer text-center ${
                            adminReportMode === 'full' 
                              ? 'bg-indigo-600 text-white shadow-sm border border-indigo-700' 
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          🏊 Nado + Boya
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAdminReportMode('buoy_only');
                            setAdminIsAlert(false);
                            if (adminPlaya === 'todas') setAdminPlaya(selectedBeach);
                          }}
                          className={`py-2 px-1.5 rounded-xl text-[11px] font-black transition-all flex items-center justify-center gap-1 cursor-pointer text-center ${
                            adminReportMode === 'buoy_only' 
                              ? 'bg-blue-600 text-white shadow-sm border border-blue-700' 
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          ⚓ Solo Boya (En Vivo)
                        </button>
                        <button
                          type="button"
                          onClick={() => { setAdminReportMode('alert'); setAdminIsAlert(true); }}
                          className={`py-2 px-1.5 rounded-xl text-[11px] font-black transition-all flex items-center justify-center gap-1 cursor-pointer text-center ${
                            adminReportMode === 'alert' 
                              ? 'bg-rose-600 text-white shadow-sm border border-rose-700' 
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          📢 Publicar Alerta
                        </button>
                      </div>

                      {/* SELECTOR TÁCTIL DE FECHA (ADMIN) */}
                      <div className="space-y-1.5 bg-slate-50 p-2.5 rounded-xl border border-slate-200/80">
                        <div className="flex justify-between items-center text-[10px] font-black text-slate-600 uppercase">
                          <span>📅 Fecha de la Sesión / Registro</span>
                          <span className="text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-200">
                            {adminFechaNado === getIsoDateString() ? '☀️ Hoy' : adminFechaNado === getYesterdayIsoString() ? '⛅ Ayer' : adminFechaNado}, {adminHoraNado}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setAdminFechaNado(getIsoDateString())}
                            className={`py-1.5 px-2 rounded-xl text-xs font-black transition-all border text-center cursor-pointer ${adminFechaNado === getIsoDateString() ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs' : 'bg-white text-slate-600 hover:bg-slate-50 border-slate-200'}`}
                          >
                            ☀️ Hoy
                          </button>
                          <button
                            type="button"
                            onClick={() => setAdminFechaNado(getYesterdayIsoString())}
                            className={`py-1.5 px-2 rounded-xl text-xs font-black transition-all border text-center cursor-pointer ${adminFechaNado === getYesterdayIsoString() ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs' : 'bg-white text-slate-600 hover:bg-slate-50 border-slate-200'}`}
                          >
                            ⛅ Ayer
                          </button>
                          <div className="relative">
                            <input
                              type="date"
                              value={adminFechaNado}
                              onChange={(e) => setAdminFechaNado(e.target.value)}
                              max={getIsoDateString()}
                              className="w-full bg-white border border-slate-300 rounded-xl px-2 py-1 text-xs font-extrabold text-indigo-700 outline-none cursor-pointer text-center"
                            />
                          </div>
                        </div>

                        {/* Aviso inteligente de hora futura */}
                        {adminFechaNado === getIsoDateString() && parseInt((adminHoraNado || '').split(':')[0]) > new Date().getHours() && (
                          <div className="bg-amber-50 border border-amber-200 text-amber-900 px-2.5 py-1.5 rounded-lg text-[10px] font-bold flex items-center justify-between mt-1">
                            <span>⚠️ {adminHoraNado} es una hora futura de hoy. ¿Nado de ayer?</span>
                            <button
                              type="button"
                              onClick={() => setAdminFechaNado(getYesterdayIsoString())}
                              className="bg-amber-600 hover:bg-amber-700 text-white text-[9px] font-black px-2 py-0.5 rounded ml-1.5 shrink-0 cursor-pointer"
                            >
                              ⛅ Cambiar a Ayer
                            </button>
                          </div>
                        )}
                      </div>

                      {/* SELECTOR DE PLAYA Y HORA CON DESPLEGABLE Y BOTÓN ACTUAL */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Playa</label>
                          <select 
                            value={adminPlaya}
                            onChange={(e) => setAdminPlaya(e.target.value)}
                            className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 bg-white"
                          >
                            {adminReportMode === 'alert' && (
                              <option value="todas">🚨 Todas las playas de Málaga</option>
                            )}
                            <option value="misericordia">La Misericordia</option>
                            <option value="malagueta">La Malagueta</option>
                            <option value="pedregalejo">Pedregalejo</option>
                            <option value="los_alamos">Los Álamos</option>
                            <option value="bajondillo">El Bajondillo</option>
                            <option value="rincon_victoria">Rincón de la Victoria</option>
                            <option value="cala_del_moral">La Cala del Moral</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Hora de Registro</label>
                          <div className="flex items-center gap-1.5">
                            <select
                              value={adminHoraNado}
                              onChange={(e) => {
                                const newH = e.target.value;
                                setAdminHoraNado(newH);
                                const hourNum = parseInt((newH || '').split(':')[0]);
                                if (!isNaN(hourNum) && hourNum > new Date().getHours() && adminFechaNado === getIsoDateString()) {
                                  setAdminFechaNado(getYesterdayIsoString());
                                }
                              }}
                              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 bg-white"
                            >
                              {[
                                '06:00', '06:30', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30',
                                '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30',
                                '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30',
                                '18:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00', '21:30'
                              ].map(h => (
                                <option key={h} value={h}>{h}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => {
                                const now = new Date();
                                const h = now.getHours().toString().padStart(2, '0');
                                const m = now.getMinutes() < 30 ? '00' : '30';
                                setAdminHoraNado(`${h}:${m}`);
                                setAdminFechaNado(getIsoDateString());
                              }}
                              className="px-2.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-black rounded-xl border border-slate-300 shrink-0 cursor-pointer shadow-2xs"
                              title="Fijar a la hora actual"
                            >
                              ⏱️ Actual
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* --- MODO A: OBSERVACIÓN REAL EN PLAYA (SOLO EN MODO NADO COMPLETO) --- */}
                      {adminReportMode === 'full' && (
                        <div className="space-y-3 bg-slate-50 p-3 rounded-xl border border-slate-200/60 animate-in fade-in duration-200">
                          <span className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-2">Observación Real en Orilla (1 al 5)</span>

                          {/* Panel Cabecera de Previsión de la Sesión de Nado (Admin) */}
                          {adminForecast && (
                            <div className="p-2.5 rounded-xl bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white shadow-sm border border-indigo-700/40 mb-2.5">
                              <div className="flex items-center justify-between text-[10px] font-bold text-cyan-300 pb-1.5 border-b border-white/10">
                                <span className="flex items-center gap-1">
                                  🔮 <span>Previsión app para las {adminHoraNado}</span>
                                </span>
                                <span className="text-[9px] font-normal text-slate-300">
                                  {adminPlaya === 'misericordia' ? 'La Misericordia' : adminPlaya === 'malagueta' ? 'La Malagueta' : adminPlaya === 'pedregalejo' ? 'Pedregalejo' : adminPlaya === 'los_alamos' ? 'Los Álamos' : adminPlaya === 'bajondillo' ? 'El Bajondillo' : adminPlaya}
                                </span>
                              </div>
                              <div className="grid grid-cols-3 gap-1.5 pt-2 text-center">
                                <div className="bg-white/10 p-1.5 rounded-lg backdrop-blur-xs">
                                  <span className="text-[8px] font-bold text-cyan-200 block uppercase">Ola prevista</span>
                                  <strong className="text-xs font-black text-white block mt-0.5">{adminForecast.swellH.toFixed(2)}m</strong>
                                  <span className="text-[7.5px] text-cyan-300/80 block truncate">{adminForecast.waveEnergy || 'Baja'}</span>
                                </div>
                                <div className="bg-white/10 p-1.5 rounded-lg backdrop-blur-xs">
                                  <span className="text-[8px] font-bold text-rose-200 block uppercase">Resaca</span>
                                  <strong className="text-xs font-black text-rose-300 block mt-0.5">{adminForecast.ripRisk}</strong>
                                  <span className="text-[7.5px] text-slate-300 block truncate">{adminForecast.predictedResacaNum}/5 aprox.</span>
                                </div>
                                <div className="bg-white/10 p-1.5 rounded-lg backdrop-blur-xs">
                                  <span className="text-[8px] font-bold text-indigo-200 block uppercase">Deriva lateral</span>
                                  <strong className="text-xs font-black text-indigo-200 block mt-0.5 truncate">
                                    {adminForecast.drift?.icon} {adminForecast.driftType === 'poniente' ? 'Poniente' : adminForecast.driftType === 'levante' ? 'Levante' : 'Sin Deriva'}
                                  </strong>
                                  <span className="text-[7.5px] text-indigo-300/80 block truncate">
                                    {adminForecast.drift?.velKts ? `${adminForecast.drift.velKts} kt` : 'Nula'}
                                  </span>
                                </div>
                              </div>
                            </div>
                          )}
                          
                          <div className="space-y-1">
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-bold text-slate-700">Olas:</span>
                              <div className="flex gap-1.5">
                                {[1,2,3,4,5].map(v => (
                                  <button 
                                    type="button" key={v}
                                    onClick={() => setAdminRealOlas(v)}
                                    className={`w-6 h-6 rounded-full font-bold text-xs flex items-center justify-center transition-colors ${adminRealOlas === v ? 'bg-blue-600 text-white shadow' : 'bg-white text-slate-400 border border-slate-200 hover:bg-slate-100'}`}
                                  >
                                    {v}
                                  </button>
                                ))}
                              </div>
                            </div>
                            {adminRealOlas && (
                              <div className="text-[10px] text-right font-bold text-blue-600 italic">
                                {adminRealOlas === 1 && "1/5 (0.05m) • Plato: Mar balsa, nadas sin turbulencia alguna"}
                                {adminRealOlas === 2 && "2/5 (0.20m) • Rizado suave: Mar rizado, no interrumpe la respiración"}
                                {adminRealOlas === 3 && "3/5 (0.45m) • Marejada / Incómodo: Salpica al respirar, girar cabeza"}
                                {adminRealOlas === 4 && "4/5 (0.80m) • Fuerte / Oleaje: Dificultad para orientarse, picado"}
                                {adminRealOlas === 5 && "5/5 (1.20m) • Muy Duro / Rompiente: Impide nadar con normalidad"}
                              </div>
                            )}

                            {/* Semáforo de Desvío en Vivo (Hito 47) */}
                            {(() => {
                              const adminObsWave = swimmerScaleToMeters(adminRealOlas) || 0.45;
                              const adminAppWave = adminForecast ? adminForecast.swellH : 0.25;
                              const waveDiff = Math.abs(adminObsWave - adminAppWave);
                              const waveDiffPct = adminObsWave > 0 ? (waveDiff / adminObsWave) * 100 : 0;
                              return (
                                <div className="mt-2 p-2 rounded-xl border flex flex-col gap-1 transition-all bg-white border-slate-200/90 shadow-2xs">
                                  <div className="flex items-center justify-between text-[10px] font-black">
                                    <span className="text-slate-600">📊 Previsión app ({adminAppWave.toFixed(2)}m):</span>
                                    {waveDiff <= 0.10 ? (
                                      <span className="text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                                        🟢 Muy precisa (Δ {waveDiff.toFixed(2)}m)
                                      </span>
                                    ) : waveDiff <= 0.20 ? (
                                      <span className="text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                        🟡 Desvío moderado (Δ {waveDiff.toFixed(2)}m)
                                      </span>
                                    ) : (
                                      <span className="text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse"></span>
                                        🟠 Discrepancia notable (Δ {waveDiff.toFixed(2)}m • {waveDiffPct.toFixed(0)}%)
                                      </span>
                                    )}
                                  </div>
                                  {waveDiff > 0.20 && (
                                    <p className="text-[8.5px] text-rose-600 font-bold">
                                      ⚠️ Al guardar, se enviará automáticamente a la Caja Negra (LOG_ANOMALIAS_ATMOSFERICAS).
                                    </p>
                                  )}
                                </div>
                              );
                            })()}
                          </div>

                          <div className="space-y-1">
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-bold text-slate-700">Resaca:</span>
                              <div className="flex gap-1.5">
                                {[1,2,3,4,5].map(v => (
                                  <button 
                                    type="button" key={v}
                                    onClick={() => setAdminRealResaca(v)}
                                    className={`w-6 h-6 rounded-full font-bold text-xs flex items-center justify-center transition-colors ${adminRealResaca === v ? 'bg-red-500 text-white shadow' : 'bg-white text-slate-400 border border-slate-200 hover:bg-slate-100'}`}
                                  >
                                    {v}
                                  </button>
                                ))}
                              </div>
                            </div>
                            {adminRealResaca && (
                              <div className="text-[10px] text-right font-bold text-red-500 italic">
                                {adminRealResaca === 1 && "1/5 = Sin resaca"}
                                {adminRealResaca === 2 && "2/5 = Resaca leve"}
                                {adminRealResaca === 3 && "3/5 = Resaca moderada"}
                                {adminRealResaca === 4 && "4/5 = Resaca fuerte"}
                                {adminRealResaca === 5 && "5/5 = Resaca extrema"}
                              </div>
                            )}

                            {/* Previsión Contextual de Resaca (Admin) */}
                            {adminForecast && (
                              <div className="mt-1.5 p-2 rounded-xl bg-rose-50/70 border border-rose-200/60 flex items-center justify-between text-[10px]">
                                <span className="flex items-center gap-1 font-bold text-rose-900">
                                  💡 <span>Previsión app:</span>
                                  <span className="font-black text-rose-700 bg-white px-2 py-0.5 rounded-full border border-rose-200 shadow-2xs">
                                    {adminForecast.ripRisk} ({adminForecast.predictedResacaNum}/5)
                                  </span>
                                </span>
                                {adminRealResaca && (
                                  <span className="text-[9px] font-bold">
                                    {adminRealResaca === adminForecast.predictedResacaNum ? (
                                      <span className="text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded-full border border-emerald-300">
                                        🎯 Coincide con previsión
                                      </span>
                                    ) : adminRealResaca > adminForecast.predictedResacaNum ? (
                                      <span className="text-rose-700 bg-rose-100/80 px-2 py-0.5 rounded-full border border-rose-300">
                                        ⚠️ Mayor resaca (+{adminRealResaca - adminForecast.predictedResacaNum})
                                      </span>
                                    ) : (
                                      <span className="text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded-full border border-blue-300">
                                        📉 Menor resaca (-{adminForecast.predictedResacaNum - adminRealResaca})
                                      </span>
                                    )}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="space-y-1">
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-bold text-slate-700">Corriente (Deriva):</span>
                              <div className="flex gap-1.5">
                                {[1,2,3,4,5].map(v => (
                                  <button 
                                    type="button" key={v}
                                    onClick={() => setAdminRealCorriente(v)}
                                    className={`w-6 h-6 rounded-full font-bold text-xs flex items-center justify-center transition-colors ${adminRealCorriente === v ? 'bg-indigo-600 text-white shadow' : 'bg-white text-slate-400 border border-slate-200 hover:bg-slate-100'}`}
                                  >
                                    {v}
                                  </button>
                                ))}
                              </div>
                            </div>
                            {adminRealCorriente && (
                              <div className="text-[10px] text-right font-bold text-indigo-600 italic">
                                {adminRealCorriente === 1 && "1/5 = Sin deriva / corriente"}
                                {adminRealCorriente === 2 && "2/5 = Deriva leve"}
                                {adminRealCorriente === 3 && "3/5 = Deriva moderada"}
                                {adminRealCorriente === 4 && "4/5 = Deriva fuerte"}
                                {adminRealCorriente === 5 && "5/5 = Deriva extrema"}
                              </div>
                            )}

                            {/* Previsión Contextual de Deriva (Admin) */}
                            {adminForecast && adminForecast.drift && (
                              <div className="mt-1.5 p-2 rounded-xl bg-indigo-50/70 border border-indigo-200/60 flex items-center justify-between text-[10px]">
                                <span className="flex items-center gap-1 font-bold text-indigo-900">
                                  💡 <span>Previsión app:</span>
                                  <span className="font-black text-indigo-700 bg-white px-2 py-0.5 rounded-full border border-indigo-200 shadow-2xs">
                                    {adminForecast.drift.icon} {adminForecast.driftType === 'poniente' ? 'Poniente' : adminForecast.driftType === 'levante' ? 'Levante' : 'Sin Deriva'} {adminForecast.drift.velKts ? `(${adminForecast.drift.velKts} kt • ${adminForecast.drift.nivel})` : ''}
                                  </span>
                                </span>
                                {adminRealCorriente && (
                                  <span className="text-[9px] font-bold">
                                    {adminRealCorriente === adminForecast.predictedCorrienteNum ? (
                                      <span className="text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded-full border border-emerald-300">
                                        🎯 Nivel coincide
                                      </span>
                                    ) : adminRealCorriente > adminForecast.predictedCorrienteNum ? (
                                      <span className="text-indigo-700 bg-indigo-100/80 px-2 py-0.5 rounded-full border border-indigo-300">
                                        📈 Mayor corriente
                                      </span>
                                    ) : (
                                      <span className="text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
                                        📉 Menor corriente
                                      </span>
                                    )}
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Sentido de la Corriente Admin (Hito 47) */}
                            <div className="mt-2 pt-2 border-t border-slate-200/60">
                              <div className="flex items-center justify-between mb-1.5">
                                <span className="text-[9.5px] font-black text-slate-600 uppercase">🧭 Sentido del arrastre / deriva:</span>
                                <span className="text-[9px] font-extrabold text-indigo-700">
                                  {adminSentidoDeriva === 'poniente' && '⬅️ Hacia Poniente (Torremolinos)'}
                                  {adminSentidoDeriva === 'levante' && '➡️ Hacia Levante (Málaga/Puerto)'}
                                  {adminSentidoDeriva === 'none' && '⚪ Sin deriva lateral'}
                                </span>
                              </div>
                              <div className="grid grid-cols-3 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setAdminSentidoDeriva(adminSentidoDeriva === 'poniente' ? 'none' : 'poniente')}
                                  className={`py-2 px-1 rounded-xl text-[9.5px] font-black transition-all border text-center cursor-pointer relative flex flex-col items-center justify-center gap-0.5 ${
                                    adminSentidoDeriva === 'poniente'
                                      ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs ring-2 ring-indigo-400/50'
                                      : adminForecast?.driftType === 'poniente'
                                      ? 'bg-indigo-50/80 text-indigo-700 hover:bg-indigo-100 border-indigo-300 ring-1 ring-indigo-400'
                                      : 'bg-white text-slate-600 hover:bg-indigo-50 border-slate-200'
                                  }`}
                                >
                                  <span>⬅️ Poniente</span>
                                  {adminForecast?.driftType === 'poniente' && (
                                    <span className="text-[7.5px] font-black bg-indigo-200/90 text-indigo-900 px-1 py-0.2 rounded-full border border-indigo-300">
                                      ⚡ Previsto
                                    </span>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAdminSentidoDeriva('none')}
                                  className={`py-2 px-1 rounded-xl text-[9.5px] font-black transition-all border text-center cursor-pointer relative flex flex-col items-center justify-center gap-0.5 ${
                                    adminSentidoDeriva === 'none'
                                      ? 'bg-slate-700 text-white border-slate-800 shadow-xs ring-2 ring-slate-400/50'
                                      : adminForecast?.driftType === 'none'
                                      ? 'bg-slate-100 text-slate-800 hover:bg-slate-200 border-slate-300 ring-1 ring-slate-400'
                                      : 'bg-white text-slate-600 hover:bg-slate-100 border-slate-200'
                                  }`}
                                >
                                  <span>⚪ Sin Deriva</span>
                                  {adminForecast?.driftType === 'none' && (
                                    <span className="text-[7.5px] font-black bg-slate-200 text-slate-800 px-1 py-0.2 rounded-full border border-slate-300">
                                      ⚡ Previsto
                                    </span>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAdminSentidoDeriva(adminSentidoDeriva === 'levante' ? 'none' : 'levante')}
                                  className={`py-2 px-1 rounded-xl text-[9.5px] font-black transition-all border text-center cursor-pointer relative flex flex-col items-center justify-center gap-0.5 ${
                                    adminSentidoDeriva === 'levante'
                                      ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs ring-2 ring-indigo-400/50'
                                      : adminForecast?.driftType === 'levante'
                                      ? 'bg-indigo-50/80 text-indigo-700 hover:bg-indigo-100 border-indigo-300 ring-1 ring-indigo-400'
                                      : 'bg-white text-slate-600 hover:bg-indigo-50 border-slate-200'
                                  }`}
                                >
                                  <span>➡️ Levante</span>
                                  {adminForecast?.driftType === 'levante' && (
                                    <span className="text-[7.5px] font-black bg-indigo-200/90 text-indigo-900 px-1 py-0.2 rounded-full border border-indigo-300">
                                      ⚡ Previsto
                                    </span>
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* --- MODO B: BANNER INFORMATIVO TELEMETRÍA BOYA --- */}
                      {adminReportMode === 'buoy_only' && (
                        <div className="bg-blue-50/90 border border-blue-200 text-blue-900 p-3 rounded-xl text-xs space-y-1 animate-in fade-in duration-200">
                          <div className="font-black flex items-center gap-1.5 text-blue-800">
                            <Anchor size={14} className="text-blue-600" />
                            <span>Modo Telemetría en Vivo (Sin reporte de orilla)</span>
                          </div>
                          <p className="text-[11px] text-slate-600">
                            Este registro actualizará la temperatura real del agua, el oleaje y el viento en la portada <strong>sin generar observaciones ficticias de orilla ni contaminar el histórico de calibración</strong>.
                          </p>
                        </div>
                      )}

                      {/* --- SECCIÓN ASISTIDA DE BOYA REAL (PORTUS + CONVERSORES) (MODOS A Y B) --- */}
                      {adminReportMode !== 'alert' && (
                        <div className="bg-gradient-to-br from-blue-50/70 to-indigo-50/40 p-3.5 rounded-2xl border border-blue-200/70 space-y-3 text-left shadow-xs">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5">
                              <Anchor size={14} className="text-blue-600 shrink-0" />
                              <span className="text-[10px] font-black text-blue-800 uppercase tracking-wider">
                                ⚓ Datos de Boya Real Portus (Málaga 2056)
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={handleAdminAutoFillBuoy}
                                className="text-[9px] font-black bg-blue-600 hover:bg-blue-700 text-white border border-blue-700 px-2 py-1 rounded-lg transition-all flex items-center gap-1 cursor-pointer shadow-2xs"
                                title="Auto-rellena altura, periodo, temperatura y viento con la lectura oficial de la Boya para esa hora"
                              >
                                <Zap size={11} className="text-amber-300" />
                                <span>⚡ Cargar Datos Oficiales</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowAdminPortusWidget(!showAdminPortusWidget)}
                                className="text-[9px] font-black bg-white hover:bg-blue-50 text-blue-700 border border-blue-300 px-2.5 py-1 rounded-lg transition-all flex items-center gap-1 cursor-pointer shadow-2xs"
                              >
                                {showAdminPortusWidget ? '▲ Ocultar' : '👁️ Ver Portus'}
                              </button>
                            </div>
                          </div>

                          {/* FEEDBACK STATUS DE CARGA ASISTIDA */}
                          {adminAutoLoadStatus && (
                            <div className={`p-2 rounded-xl text-[10px] font-bold border transition-all animate-in fade-in duration-150 ${
                              adminAutoLoadStatus.type === 'success' 
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300' 
                                : adminAutoLoadStatus.type === 'info' 
                                  ? 'bg-blue-50 text-blue-800 border-blue-300' 
                                  : 'bg-amber-50 text-amber-800 border-amber-300'
                            }`}>
                              {adminAutoLoadStatus.text}
                            </div>
                          )}

                          {/* VISOR PLEGABLE PORTUS EN VIVO */}
                          {showAdminPortusWidget && (
                            <div className="rounded-xl overflow-hidden border border-blue-200 bg-white shadow-inner animate-in fade-in zoom-in duration-200">
                              <div className="bg-slate-900 text-white px-3 py-1.5 text-[9px] font-bold flex justify-between items-center">
                                <span>🏛️ Puertos del Estado - Estación Málaga 35218</span>
                                <span className="text-[8px] text-emerald-400 font-mono flex items-center gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                                  EN VIVO
                                </span>
                              </div>
                              <iframe
                                src="https://portus.puertos.es/#/locationsWidget?code=35218"
                                title="Widget Oficial Portus Málaga"
                                className="w-full h-72 md:h-80 border-0"
                                loading="lazy"
                              />
                            </div>
                          )}

                          {/* CAMPOS NUMÉRICOS DE BOYA */}
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            <div>
                              <label className="block text-[8.5px] font-extrabold text-slate-600 uppercase mb-1">🌊 Altura (Hs m)</label>
                              <input 
                                type="text" 
                                value={adminBoyaAltura}
                                onChange={(e) => setAdminBoyaAltura(e.target.value)}
                                placeholder="Ej: 0.22"
                                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-black text-blue-700 bg-white shadow-2xs focus:border-blue-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[8.5px] font-extrabold text-slate-600 uppercase mb-1">⏱️ Periodo (Tp s)</label>
                              <input 
                                type="text" 
                                value={adminBoyaPeriodo}
                                onChange={(e) => setAdminBoyaPeriodo(e.target.value)}
                                placeholder="Ej: 3.1"
                                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-black text-indigo-700 bg-white shadow-2xs focus:border-indigo-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[8.5px] font-extrabold text-slate-600 uppercase mb-1">🌡️ Temp Agua (ºC)</label>
                              <input 
                                type="text" 
                                value={adminBoyaTemp}
                                onChange={(e) => setAdminBoyaTemp(e.target.value)}
                                placeholder="Ej: 20.4"
                                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-black text-cyan-700 bg-white shadow-2xs focus:border-cyan-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[8.5px] font-extrabold text-slate-600 uppercase mb-1">🧭 Rumbo Boya (º)</label>
                              <input 
                                type="text" 
                                value={adminBoyaDireccion}
                                onChange={(e) => setAdminBoyaDireccion(e.target.value)}
                                placeholder="Ej: 115"
                                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-black text-slate-800 bg-white shadow-2xs focus:border-indigo-500 outline-none text-center"
                              />
                            </div>
                          </div>

                          {/* BOTONERA RÁPIDA DE RUMBOS (ROSA DE LOS VIENTOS TOUCH) */}
                          <div>
                            <span className="block text-[8px] font-black text-slate-500 uppercase mb-1">⚡ Selector Rápido de Rumbo (Toca para fijar):</span>
                            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1">
                              {[
                                { code: 'ESE', deg: '115', label: '🌊 Levante (115º)' },
                                { code: 'E', deg: '90', label: '⬅️ E (90º)' },
                                { code: 'SE', deg: '135', label: '↖️ SE (135º)' },
                                { code: 'SO', deg: '225', label: '💨 Poniente (225º)' },
                                { code: 'S', deg: '180', label: '⚓ Sur (180º)' },
                                { code: 'O', deg: '270', label: '➡️ O (270º)' },
                                { code: 'NE', deg: '45', label: '🧭 NE (45º)' },
                                { code: 'NO', deg: '315', label: '🏔️ Terral (315º)' }
                              ].map(r => (
                                <button
                                  key={r.code}
                                  type="button"
                                  onClick={() => {
                                    setAdminBoyaDireccion(r.deg);
                                    setAdminRealVientoDir(r.code);
                                  }}
                                  className={`py-1 px-1 rounded-lg text-[8.5px] font-extrabold transition-all border text-center cursor-pointer ${adminBoyaDireccion === r.deg ? 'bg-blue-600 text-white border-blue-700 shadow-xs' : 'bg-white text-slate-600 hover:bg-blue-50 border-slate-200'}`}
                                >
                                  {r.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* 💨 AUTO-CONVERSOR DE VIENTO: M/S A NUDOS */}
                          <div className="bg-white/90 p-2.5 rounded-xl border border-blue-100/80 space-y-1.5">
                            <div className="flex justify-between items-center">
                              <span className="text-[8.5px] font-black text-slate-600 uppercase">💨 Conversor de Viento (m/s ➔ Nudos)</span>
                              {adminVientoMs && !isNaN(parseFloat(adminVientoMs.replace(',', '.'))) && (
                                <span className="text-[9px] font-black text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                                  ≈ {(parseFloat(adminVientoMs.replace(',', '.')) * 1.94384).toFixed(1)} nudos
                                </span>
                              )}
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <input 
                                  type="text" 
                                  value={adminVientoMs}
                                  onChange={(e) => {
                                    const vMs = e.target.value;
                                    setAdminVientoMs(vMs);
                                    const num = parseFloat(vMs.replace(',', '.'));
                                    if (!isNaN(num)) {
                                      const kts = (num * 1.94384).toFixed(1);
                                      setAdminRealVientoFza(`${kts} kts (${vMs} m/s)`);
                                    }
                                  }}
                                  placeholder="Viento Portus (Ej: 3.5 m/s)"
                                  className="w-full border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700 bg-white"
                                />
                              </div>
                              <div>
                                <input 
                                  type="text" 
                                  value={adminRealVientoFza}
                                  onChange={(e) => setAdminRealVientoFza(e.target.value)}
                                  placeholder="Fuerza en nudos calculada"
                                  className="w-full border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700 bg-white"
                                />
                              </div>
                            </div>
                          </div>

                          {/* 🌊 AUTO-CONVERSOR DE DIRECCIÓN DE OLEAJE: PROPAGACIÓN A PROCEDENCIA */}
                          <div className="bg-white/90 p-2.5 rounded-xl border border-blue-100/80 space-y-1.5">
                            <div className="flex justify-between items-center">
                              <span className="text-[8.5px] font-black text-slate-600 uppercase">
                                🧭 Conversor de Oleaje (Propagación ➔ De dónde viene)
                              </span>
                              {adminWavePropDir && !isNaN(parseFloat(adminWavePropDir)) && (
                                <span className="text-[9px] font-black text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-200">
                                  Viene de: {((parseFloat(adminWavePropDir) + 180) % 360).toFixed(0)}º {((parseFloat(adminWavePropDir) + 180) % 360) >= 45 && ((parseFloat(adminWavePropDir) + 180) % 360) <= 170 ? '🌊 Levante' : ((parseFloat(adminWavePropDir) + 180) % 360) >= 191 && ((parseFloat(adminWavePropDir) + 180) % 360) <= 230 ? '💨 Poniente' : '⚓ Mar'}
                                </span>
                              )}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div>
                                <input 
                                  type="number"
                                  min="0"
                                  max="360"
                                  value={adminWavePropDir}
                                  onChange={(e) => {
                                    const pDir = e.target.value;
                                    setAdminWavePropDir(pDir);
                                    const num = parseFloat(pDir);
                                    if (!isNaN(num)) {
                                      const originDir = ((num + 180) % 360).toFixed(0);
                                      setAdminBoyaDireccion(originDir);
                                    }
                                  }}
                                  placeholder="Propagación (Hacia dónde viaja: ej. 295º)"
                                  className="w-full border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700 bg-white"
                                />
                              </div>
                              <div className="flex items-center justify-between text-[11px] font-black text-indigo-700 bg-indigo-50/60 px-3 py-1.5 rounded-xl border border-indigo-100">
                                <span>{adminBoyaDireccion ? `➡️ Rumbo fijado: ${adminBoyaDireccion}º` : 'Esperando grados...'}</span>
                                {adminBoyaDireccion && (
                                  <span className="text-[9px] font-bold text-slate-500">Auto-asignado</span>
                                )}
                              </div>
                            </div>
                            <p className="text-[8px] text-slate-400">
                              * Si una tabla te da hacia dónde viaja la ola (ej. 295º), calcula automáticamente el rumbo de origen (115º Levante) y lo fija en la boya.
                            </p>
                          </div>

                        </div>
                      )}

                      {/* --- MODO C: CAMPOS EXCLUSIVOS DE ALERTA OFICIAL --- */}
                      {adminReportMode === 'alert' && (
                        <div className="space-y-3 bg-rose-50/70 p-3.5 rounded-2xl border border-rose-200 animate-in fade-in duration-200">
                          <span className="block text-[10px] font-black text-rose-800 uppercase tracking-wider">
                            📢 Configuración de Alerta Oficial Destacada
                          </span>

                          <div>
                            <label className="block text-[9px] font-extrabold text-slate-600 uppercase mb-1">Nivel de Gravedad / Tipo:</label>
                            <div className="grid grid-cols-3 gap-1.5">
                              {[
                                { id: 'warning', label: '🟡 Precaución', color: 'bg-amber-600 text-white' },
                                { id: 'danger', label: '🔴 Peligro / Temporal', color: 'bg-red-600 text-white' },
                                { id: 'info', label: 'ℹ️ Aviso Informativo', color: 'bg-blue-600 text-white' }
                              ].map(s => (
                                <button
                                  key={s.id}
                                  type="button"
                                  onClick={() => setAdminAlertSeverity(s.id)}
                                  className={`py-1.5 px-2 rounded-xl text-xs font-black transition-all border text-center cursor-pointer ${adminAlertSeverity === s.id ? `${s.color} shadow-xs` : 'bg-white text-slate-600 border-slate-200'}`}
                                >
                                  {s.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div>
                            <label className="block text-[9px] font-extrabold text-slate-600 uppercase mb-1">Mensaje de la Alerta (Visible en portada):</label>
                            <textarea 
                              value={adminNotas}
                              onChange={(e) => setAdminNotas(e.target.value)}
                              placeholder="Ej. 'Presencia abundante de medusas carabela portuguesa en la orilla de La Misericordia. Se desaconseja el baño hoy.'"
                              className="w-full border border-rose-300 rounded-xl px-3 py-2 text-xs font-medium text-slate-800 bg-white h-20 outline-none focus:border-rose-500 shadow-2xs"
                              required
                            />
                          </div>
                        </div>
                      )}

                      {/* CAMPOS COMUNES DE TEXTO (MODOS A Y B) */}
                      {adminReportMode !== 'alert' && (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Viento Dirección (Texto)</label>
                              <input 
                                type="text" 
                                value={adminRealVientoDir}
                                onChange={(e) => setAdminRealVientoDir(e.target.value)}
                                placeholder="S/SO, Levante, Poniente..."
                                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 bg-white"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Comentario del nadador / WhatsApp</label>
                            <textarea 
                              value={adminSensaciones}
                              onChange={(e) => setAdminSensaciones(e.target.value)}
                              placeholder="Ej. 'Agua a 21.5ºC muy limpia, algo de resaca al salir pero perfecta para nadar...'"
                              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 h-16 outline-none focus:border-indigo-500"
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Notas Internas Calibración</label>
                            <input 
                              type="text" 
                              value={adminNotas}
                              onChange={(e) => setAdminNotas(e.target.value)}
                              placeholder="Ej. 'Windy daba 12kt y entraron 18kt térmicos.'"
                              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-medium text-slate-700"
                            />
                          </div>
                        </div>
                      )}

                      {reportStatus && (
                        <div className={`p-3 rounded-xl text-xs font-bold text-center border ${reportStatus.type === 'success' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-600 border-red-200'}`}>
                          {reportStatus.text}
                        </div>
                      )}

                      <button 
                        type="submit"
                        disabled={isSendingReport}
                        className={`w-full text-white font-black py-3 rounded-xl transition-all shadow-md text-xs flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer ${
                          adminReportMode === 'alert'
                            ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-200'
                            : adminReportMode === 'buoy_only'
                              ? 'bg-blue-600 hover:bg-blue-700 shadow-blue-200'
                              : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-200'
                        }`}
                      >
                        {isSendingReport && <Loader2 size={14} className="animate-spin" />}
                        {adminReportMode === 'alert' 
                          ? '📢 Publicar Alerta Oficial en la Web' 
                          : adminReportMode === 'buoy_only' 
                            ? '⚓ Guardar Telemetría de Boya (En Vivo)' 
                            : '🚀 Guardar Reporte de Nado + Boya'}
                      </button>
                    </form>
                  )}

                  {/* PESTAÑA 2: PANEL PRIVADO DE CONTROL DIRECTO DE FACTORES DE ESCALA */}
                  {adminTab === 'factors' && (
                    <div className="text-left space-y-4">
                      {/* HITO 52.3: Mapa Global de Calibración (7 Playas × 5 Sectores) para supervisión del Administrador */}
                      {(() => {
                        const progressPct = Math.round((calibrationMatrix7x5.totalCalibrated / calibrationMatrix7x5.totalCells) * 100);
                        return (
                          <div className="bg-slate-50 border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                            <button
                              type="button"
                              onClick={() => setIsAdminCalibMapExpanded(prev => !prev)}
                              className="w-full px-4 py-3 flex items-center justify-between gap-2 bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                <ShieldCheck size={16} className="text-emerald-400 shrink-0" />
                                <span className="text-xs font-black tracking-tight truncate">
                                  Mapa Global de Calibración (7 Playas × 5 Sectores)
                                </span>
                                <span className="text-[10px] font-extrabold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 px-2 py-0.5 rounded-full shrink-0">
                                  {calibrationMatrix7x5.totalCalibrated}/{calibrationMatrix7x5.totalCells} ({progressPct}%)
                                </span>
                                <span className="text-[10px] font-extrabold bg-sky-500/20 text-sky-200 border border-sky-400/30 px-2 py-0.5 rounded-full shrink-0">
                                  📊 {calibrationMatrix7x5.totalGlobal} reportes totales
                                </span>
                              </div>
                              {isAdminCalibMapExpanded ? <ChevronUp size={16} className="text-slate-300 shrink-0" /> : <ChevronDown size={16} className="text-slate-300 shrink-0" />}
                            </button>

                            {isAdminCalibMapExpanded && (
                              <div className="p-3.5 space-y-3">
                                <div>
                                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                                    <div
                                      className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all duration-500"
                                      style={{ width: `${Math.max(4, progressPct)}%` }}
                                    />
                                  </div>
                                  <div className="flex items-center justify-between mt-1 text-[10px] font-semibold text-slate-500">
                                    <span>{calibrationMatrix7x5.totalCalibrated} calibrados · {calibrationMatrix7x5.totalPartial} en curso · {calibrationMatrix7x5.totalCells - calibrationMatrix7x5.totalCalibrated - calibrationMatrix7x5.totalPartial} teóricos</span>
                                    <span className="text-slate-400">
                                      {calibrationMatrix7x5.source === 'contadores'
                                        ? 'Contadores totales (Calibración + Histórico)'
                                        : calibrationMatrix7x5.source === 'sheets'
                                          ? 'Sincronizado con ANALISIS_CUADRILATERO'
                                          : 'Estimación local'}
                                    </span>
                                  </div>
                                </div>

                                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                                  <table className="w-full text-left border-collapse min-w-[480px]">
                                    <thead>
                                      <tr className="bg-slate-100/90 text-[9px] font-extrabold text-slate-500 uppercase tracking-wider border-b border-slate-200">
                                        <th className="py-2 px-2.5">Playa (Total rep.)</th>
                                        {CALIBRATION_SECTORS_LIST.map(sec => (
                                          <th key={sec.id} className="py-2 px-1.5 text-center">{sec.shortLabel}</th>
                                        ))}
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 text-[11px]">
                                      {CALIBRATION_BEACHES_LIST.map(b => {
                                        const isCurrent = b.key === selectedBeach;
                                        const beachTotalRep = calibrationMatrix7x5.totalsByBeach?.[b.key] || 0;
                                        return (
                                          <tr key={b.key} className={isCurrent ? 'bg-blue-50/70' : 'hover:bg-slate-50/80'}>
                                            <td className="py-2 px-2.5 font-bold text-slate-800 whitespace-nowrap">
                                              <button
                                                type="button"
                                                onClick={() => handleSelectBeach(b.key)}
                                                className="hover:text-blue-700 transition-colors cursor-pointer flex items-center gap-1.5"
                                                title="Cambiar playa activa en la app"
                                              >
                                                <span className={isCurrent ? 'text-blue-700 font-black' : ''}>{b.label}</span>
                                                <span className="text-[9px] font-extrabold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-full">
                                                  {beachTotalRep}
                                                </span>
                                                {isCurrent && <span className="text-[8px] uppercase px-1 py-0.5 rounded bg-blue-100 text-blue-700 font-black">Activa</span>}
                                              </button>
                                            </td>
                                            {CALIBRATION_SECTORS_LIST.map(sec => {
                                              const cell = calibrationMatrix7x5.matrix?.[b.key]?.[sec.id] || { status: 'theoretical', nados: 0 };
                                              return (
                                                <td key={sec.id} className="py-1.5 px-1 text-center">
                                                  {cell.status === 'calibrated' ? (
                                                    <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                      ✓ {cell.nados > 0 ? `${cell.nados} n.` : 'OK'}
                                                    </span>
                                                  ) : cell.status === 'partial' ? (
                                                    <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                                      {cell.nados > 0 ? `${cell.nados}/3` : 'Ajuste'}
                                                    </span>
                                                  ) : (
                                                    <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-slate-50 text-slate-400 border border-slate-200/80">
                                                      Teórico
                                                    </span>
                                                  )}
                                                </td>
                                              );
                                            })}
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      <div className="flex justify-between items-center mb-1">
                        <h4 className="text-xs font-black uppercase text-indigo-700 tracking-wider flex items-center gap-1.5">
                          <ShieldAlert size={14} className="text-indigo-600" />
                          <span>Control por Dirección de Ola</span>
                        </h4>
                        <span className="bg-indigo-100 text-indigo-700 text-[9px] font-black px-2.5 py-0.5 rounded-full">🔒 Acceso Supervisor</span>
                      </div>
                      <p className="text-[11px] text-slate-500 font-medium">
                        Supervisa y modifica los factores directamente sin enviar reportes. El algoritmo evalúa la <strong>ventana móvil de los últimos 5 nados más recientes</strong>.
                      </p>

                      {/* BANNER DE NOTIFICACIÓN DE CAMBIO APLICADO */}
                      {factorFeedbackMsg && (
                        <div className="bg-emerald-50 text-emerald-800 border border-emerald-300 p-3 rounded-xl text-xs font-bold flex items-center justify-between shadow-sm animate-in fade-in slide-in-from-top-2 duration-200">
                          <span>{factorFeedbackMsg}</span>
                          <span className="text-[9px] bg-emerald-200 text-emerald-900 px-2 py-0.5 rounded-full font-black uppercase shrink-0 ml-2">Aplicado en vivo</span>
                        </div>
                      )}
                      
                      <div className="space-y-4">
                        {CALIBRATION_BEACHES_LIST.map(b => b.key).map(bKey => {
                          const bName = BEACHES[bKey]?.name.split(',')[0] || bKey;

                          function scaleToMeters(val) {
                            const m = swimmerScaleToMeters(val);
                            return m !== null ? m : 0.3;
                          }

                          function saveFactorChangeToCloud(bKey, secKey, fixedVal, nowTs, bName, extraTelem = {}) {
                            // 1. Actualizar el estado de cloudConfigSectores en vivo (clon inmutable) para que la UI muestre el nuevo factor de inmediato
                            const isFuerte = secKey.endsWith('_fuerte');
                            const secBaseKey = secKey.replace(/_(suave|fuerte)$/, '');

                            if (cloudConfigSectores && cloudConfigSectores[bKey] && Array.isArray(cloudConfigSectores[bKey].sectors)) {
                              const targetSec = findCloudSectorById(cloudConfigSectores[bKey].sectors, secBaseKey);
                              const clonedSectors = cloudConfigSectores[bKey].sectors.map((s) => {
                                if (s !== targetSec) return s;
                                return isFuerte
                                  ? { ...s, factor_fuerte: fixedVal }
                                  : { ...s, factor_suave: fixedVal };
                              });
                              const updatedCloud = {
                                ...cloudConfigSectores,
                                [bKey]: { ...cloudConfigSectores[bKey], sectors: clonedSectors }
                              };
                              setCloudConfigSectores(updatedCloud);
                              try { localStorage.setItem('openwater_config_sectores', JSON.stringify(updatedCloud)); } catch (e) {}
                            }

                            const storageKey = `${bKey}_${secKey}`;
                            const nowStr = new Date().toLocaleString('es-ES');
                            const payload = {
                              action: 'save_sector_factor',
                              playa: bKey,
                              sectorId: secBaseKey,
                              isFuerte: isFuerte,
                              factor: fixedVal,
                              fechaHora: nowStr,
                              playaSector: storageKey,
                              prevOlaSat: extraTelem.prevOlaSat !== undefined ? extraTelem.prevOlaSat : '',
                              prevDirOlaSat: extraTelem.prevDirOlaSat !== undefined ? extraTelem.prevDirOlaSat : '',
                              prevVientoKnots: extraTelem.prevVientoKnots !== undefined ? extraTelem.prevVientoKnots : '',
                              prevVientoDir: extraTelem.prevVientoDir !== undefined ? extraTelem.prevVientoDir : '',
                              boyaOlaReal: extraTelem.boyaOlaReal !== undefined ? extraTelem.boyaOlaReal : '',
                              boyaDirOlaReal: extraTelem.boyaDirOlaReal !== undefined ? extraTelem.boyaDirOlaReal : '',
                              boyaVientoKnots: extraTelem.boyaVientoKnots !== undefined ? extraTelem.boyaVientoKnots : '',
                              boyaVientoDir: extraTelem.boyaVientoDir !== undefined ? extraTelem.boyaVientoDir : '',
                              orillaOlaNadador: extraTelem.orillaOlaNadador !== undefined ? extraTelem.orillaOlaNadador : '',
                              fSesgo: extraTelem.fSesgo !== undefined ? extraTelem.fSesgo : '',
                              fRefraccion: extraTelem.fRefraccion !== undefined ? extraTelem.fRefraccion : '',
                              fCombinado: fixedVal !== null ? fixedVal : '',
                              origenDato: 'Admin: Factor',
                              horaNado: new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }),
                              sensaciones: `[FactorConfig: ${JSON.stringify({ storageKey, factor: fixedVal, timestamp: nowTs })}]`,
                              notas: `Ajuste de calibración para ${bName} ${secKey.toUpperCase()}`
                            };
                            try {
                              fetch(WEBHOOK_URL, {
                                method: 'POST',
                                mode: 'no-cors',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify(payload)
                              }).catch(() => {});
                            } catch(e) {}
                          }

                          const defaultFactoryMap = {
                            misericordia: {
                              lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
                              levante_suave: 0.45, levante_fuerte: 0.85,
                              sur_suave: 0.50, sur_fuerte: 0.70,
                              poniente_suave: 0.50, poniente_fuerte: 0.65,
                              terral_suave: 0.25, terral_fuerte: 0.20
                            },
                            malagueta: {
                              lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
                              levante_suave: 0.60, levante_fuerte: 0.85,
                              sur_suave: 0.50, sur_fuerte: 0.70,
                              poniente_suave: 0.45, poniente_fuerte: 0.60,
                              terral_suave: 0.25, terral_fuerte: 0.20
                            },
                            pedregalejo: {
                              lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
                              levante_suave: 0.60, levante_fuerte: 0.85,
                              sur_suave: 0.50, sur_fuerte: 0.70,
                              poniente_suave: 0.60, poniente_fuerte: 0.70,
                              terral_suave: 0.25, terral_fuerte: 0.20
                            },
                            los_alamos: {
                              lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
                              levante_suave: 0.70, levante_fuerte: 0.85,
                              sur_suave: 0.50, sur_fuerte: 0.70,
                              poniente_suave: 0.60, poniente_fuerte: 0.70,
                              terral_suave: 0.25, terral_fuerte: 0.20
                            },
                            bajondillo: {
                              lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
                              levante_suave: 0.70, levante_fuerte: 0.85,
                              sur_suave: 0.50, sur_fuerte: 0.70,
                              poniente_suave: 0.60, poniente_fuerte: 0.70,
                              terral_suave: 0.25, terral_fuerte: 0.20
                            },
                            cala_del_moral: {
                              lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
                              levante_suave: 0.70, levante_fuerte: 0.85,
                              sur_suave: 0.50, sur_fuerte: 0.70,
                              poniente_suave: 0.90, poniente_fuerte: 0.90,
                              terral_suave: 0.25, terral_fuerte: 0.20
                            },
                            rincon_victoria: {
                              lev_anortado_suave: 0.40, lev_anortado_fuerte: 0.60,
                              levante_suave: 0.70, levante_fuerte: 0.85,
                              sur_suave: 0.50, sur_fuerte: 0.70,
                              poniente_suave: 1.00, poniente_fuerte: 1.00,
                              terral_suave: 0.25, terral_fuerte: 0.20
                            }
                          };

                          const bDef = BEACH_COASTAL_DEFS[bKey] || BEACH_COASTAL_DEFS.misericordia;
                          const bFact = defaultFactoryMap[bKey] || defaultFactoryMap.misericordia;
                          
                          const secKeys = ['lev_anortado', 'levante', 'sur', 'poniente', 'terral'];
                          const sectors = [];

                          secKeys.forEach(sKey => {
                            const sDef = bDef.sectors[sKey] || { min: 1, max: 360, label: sKey };
                            const suaveKey = `${sKey}_suave`;
                            const fuerteKey = `${sKey}_fuerte`;

                            sectors.push({
                              key: suaveKey,
                              title: `🟢 ${sDef.label} SUAVE (${sDef.min}º-${sDef.max}º / < 12 kn)`,
                              defaultFactor: bFact[suaveKey] !== undefined ? bFact[suaveKey] : 0.50,
                              beachKey: bKey,
                              secBaseKey: sKey,
                              isFuerte: false
                            });
                            sectors.push({
                              key: fuerteKey,
                              title: `🔴 ${sDef.label} FUERTE (${sDef.min}º-${sDef.max}º / ≥ 12 kn)`,
                              defaultFactor: bFact[fuerteKey] !== undefined ? bFact[fuerteKey] : 0.70,
                              beachKey: bKey,
                              secBaseKey: sKey,
                              isFuerte: true
                            });
                          });

                          return (
                            <div key={bKey} className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 space-y-2.5">
                              <div className="border-b border-slate-200 pb-1.5 flex justify-between items-center gap-2">
                                <div className="flex items-center gap-2">
                                  <strong className="text-slate-900 font-black text-sm">{bName}</strong>
                                  <span className="text-[9px] font-extrabold text-sky-700 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-full">
                                    📊 {calibrationMatrix7x5.totalsByBeach?.[bKey] || 0} rep. totales
                                  </span>
                                </div>
                                <span className="text-[9px] font-bold text-slate-400 uppercase">10 Sectores (5 × 2 Intensidades / 12 kn)</span>
                              </div>

                              <div className="grid grid-cols-1 gap-2.5">
                                {sectors.map(sec => {
                                  const storageKey = `${bKey}_${sec.key}`;
                                  
                                  // 1. Obtener todos los reportes del sector clasificados por la playa activa
                                  const allSectorLogs = calibrationHistory.filter(l => {
                                    if (l.playa !== bKey) return false;
                                    if (l.realOlas === undefined || l.realOlas === null || l.realOlas === "") return false;
                                    if (l.origenDato && String(l.origenDato).indexOf("Sincronizaci") !== -1) return false;

                                    // EXCLUIR ALERTAS DE TEXTO
                                    const orig = String(l.origenDato || '').trim().toLowerCase();
                                    if (orig.includes("alerta") || orig.includes("mensaje") || String(l.notasCalibracion || '').includes("[ALERTA_OFICIAL]")) return false;

                                    const rWDir = parseWindDirToDegrees(l.realVientoDirGrados || l.realVientoDir || l.boyaVientoDir || l.appVientoDir || l.boyaDireccion);
                                    const rWaveDir = parseWindDirToDegrees(l.boyaDireccion || l.realVientoDir);
                                    const rKnots = l.realVientoKnots || l.appVientoNudos || 6.5;
                                    const rTemp = l.tempAire || 26;

                                    const logSec = getSectorKeyForHour(bKey, rWaveDir, rWDir, rKnots, rTemp);
                                    return logSec === sec.key;
                                  });

                                   // Filtrar los nados válidos excluyendo los descartados
                                   const validSectorLogs = allSectorLogs.filter((l, idx) => {
                                     const repId = String(l.idRegistro || l.timestamp || l.horaNado || idx);
                                     if (discardedReportIds.includes(repId)) return false;
                                     const audit = String(l.auditStatus || l.origenDato || l.notas || '').toUpperCase();
                                     if (audit.includes("DESCARTADO") || audit.includes("PRUEBA") || audit.includes("TEST")) return false;
                                     return true;
                                   });
                                   const totalLogsCount = validSectorLogs.length;

                                   // Helper Cuadrilátero: Previsión del satélite bruto (H_sat) registrada a la hora del nado
                                   function getLogSatHeight(l) {
                                     // 1. Modelo numérico satelital bruto registrado (ECMWF / Open-Meteo)
                                     const rawModel = parseFloat((l.modelEcmwfOlas || "").toString().replace(",", "."));
                                     if (!isNaN(rawModel) && rawModel > 0) return rawModel;

                                     // 2. Previsión telemétrica directa de satélite
                                     const telemSat = parseFloat((l.prevOlaSat || "").toString().replace(",", "."));
                                     if (!isNaN(telemSat) && telemSat > 0) return telemSat;

                                     // 3. Reversión matemática si solo se guardó appOlas (que ya venía multiplicada por el factor anterior)
                                     const appH = parseFloat((l.appOlas || "").toString().replace(",", "."));
                                     if (!isNaN(appH) && appH > 0) {
                                       const fBase = (sec.defaultFactor && sec.defaultFactor > 0) ? sec.defaultFactor : 0.50;
                                       return appH / fBase;
                                     }

                                     // 4. Altura de boya real como referencia física en altamar
                                     const buoyInfo = getBuoyReadingForLog(l);
                                     const bH = parseFloat((buoyInfo.height || l.boyaAltura || "").toString().replace(",", "."));
                                     if (!isNaN(bH) && bH > 0) return bH;

                                     return 0.35;
                                   }

                                  // A) CALCULO HISTÓRICO GLOBAL (Sugerencia progresiva desde el Nado #1, con filtro ±1.5σ si hay >=5 nados)
                                  let suggestedGlobalFactor = null;
                                  let cleanGlobalCount = 0;
                                  if (totalLogsCount >= 1) {
                                    const allRatios = validSectorLogs.map(l => {
                                      return scaleToMeters(l.realOlas) / getLogSatHeight(l);
                                    }).filter(r => !isNaN(r) && isFinite(r) && r > 0);
                                    const cleanRatios = totalLogsCount >= 5 ? filterOutliers(allRatios) : allRatios;
                                    cleanGlobalCount = cleanRatios.length;
                                    if (cleanRatios.length > 0) {
                                      const sumGlobal = cleanRatios.reduce((a, b) => a + b, 0);
                                      suggestedGlobalFactor = Math.max(0.1, Math.min(1.5, sumGlobal / cleanRatios.length));
                                    }
                                  }

                                  // B) CALCULO RECIENTE (Sugerencia progresiva desde el Nado #1 post-ajuste)
                                  const approvalTime = adminFactorApprovalTimes && adminFactorApprovalTimes[storageKey] ? Number(adminFactorApprovalTimes[storageKey]) : 0;
                                  
                                  const postApprovalLogs = validSectorLogs.filter(l => {
                                    if (approvalTime > 0) {
                                      const logTs = parseLogTimestamp(l);
                                      if (logTs === 0 || logTs <= approvalTime) return false;
                                    }
                                    return true;
                                  });

                                  // postApprovalLogs está ordenado más reciente primero (índice 0) -> tomar los 5 MÁS RECIENTES
                                  const recentLogs = postApprovalLogs.slice(0, 5);
                                  const countRecent = recentLogs.length;

                                  let suggestedRecentFactor = null;
                                  if (countRecent >= 1) {
                                    const recentRatios = recentLogs.map(l => {
                                      return scaleToMeters(l.realOlas) / getLogSatHeight(l);
                                    }).filter(r => !isNaN(r) && isFinite(r) && r > 0);
                                    const cleanRecentRatios = countRecent >= 5 ? filterOutliers(recentRatios) : recentRatios;
                                    if (cleanRecentRatios.length > 0) {
                                      const sumRecent = cleanRecentRatios.reduce((a, b) => a + b, 0);
                                      suggestedRecentFactor = Math.max(0.1, Math.min(1.5, sumRecent / cleanRecentRatios.length));
                                    }
                                  }

                                  // C) CALCULO DE DESVÍO (%) ENTRE SUGERENCIA RECIENTE E HISTÓRICA
                                  let devPercentText = null;
                                  if (suggestedRecentFactor !== null && suggestedGlobalFactor !== null && suggestedGlobalFactor > 0) {
                                    const diffPct = ((suggestedRecentFactor - suggestedGlobalFactor) / suggestedGlobalFactor) * 100;
                                    devPercentText = `${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(0)}%`;
                                  }

                                  let cloudFactorVal = null;
                                  if (cloudConfigSectores && cloudConfigSectores[bKey] && Array.isArray(cloudConfigSectores[bKey].sectors)) {
                                    const cloudSec = findCloudSectorById(cloudConfigSectores[bKey].sectors, sec.secBaseKey);
                                    if (cloudSec) {
                                      const cVal = sec.isFuerte ? cloudSec.factor_fuerte : cloudSec.factor_suave;
                                      if (cVal !== null && cVal !== undefined && cVal !== '') {
                                        const parsedVal = Number(String(cVal).replace(',', '.').trim());
                                        if (!isNaN(parsedVal)) cloudFactorVal = parsedVal;
                                      }
                                    }
                                  }

                                  const isCloudOverridden = cloudFactorVal !== null;
                                  const isLocalOverridden = adminManualScaleFactors && adminManualScaleFactors[storageKey] !== undefined && adminManualScaleFactors[storageKey] !== null;

                                  // Cuadrilátero: Priorizar ventana reciente cuando hay >=3 nados post-aprobación; si no, histórico global
                                  const cuadrilateroProposedFactor = (countRecent >= 3 && suggestedRecentFactor !== null)
                                    ? suggestedRecentFactor
                                    : (suggestedGlobalFactor !== null ? suggestedGlobalFactor : suggestedRecentFactor);

                                  const persistentSecCell = calibrationMatrix7x5.matrix?.[bKey]?.[sec.secBaseKey];
                                  const persistentSubCount = persistentSecCell
                                    ? (sec.isFuerte ? persistentSecCell.fuerte : persistentSecCell.suave)
                                    : null;
                                  const showPersistentBadge = persistentSubCount !== null && persistentSubCount !== undefined && persistentSubCount > 0;
                                  const effectiveSectorTotal = Math.max(totalLogsCount, persistentSubCount || 0);

                                  const isVerificado = effectiveSectorTotal >= 3;
                                  const isEnObservacion = effectiveSectorTotal >= 1 && effectiveSectorTotal < 3;

                                  const activeFactor = isCloudOverridden 
                                    ? cloudFactorVal 
                                    : (isLocalOverridden ? adminManualScaleFactors[storageKey] : sec.defaultFactor);

                                  const activeBadgeLabel = isCloudOverridden 
                                    ? '🔒 (Google Sheets)' 
                                    : (isLocalOverridden ? '🔒 (Aprobado Admin)' : '(Default Fábrica)');

                                  let devVsActiveText = null;
                                  let devVsActiveNum = 0;
                                  if (cuadrilateroProposedFactor !== null && Number(activeFactor) > 0) {
                                    devVsActiveNum = ((cuadrilateroProposedFactor - Number(activeFactor)) / Number(activeFactor)) * 100;
                                    devVsActiveText = `${devVsActiveNum >= 0 ? '+' : ''}${Math.round(devVsActiveNum)}%`;
                                  }

                                  return (
                                    <div key={sec.key} className="bg-white p-3 rounded-xl border border-slate-200/60 shadow-sm space-y-2.5">
                                      <div className="flex justify-between items-center gap-2 flex-wrap text-xs">
                                        <strong className="text-slate-800 font-extrabold">{sec.title}</strong>
                                        <div className="flex items-center gap-1.5">
                                          {showPersistentBadge && (
                                            <span
                                              className="text-[9px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full"
                                              title="Total histórico acumulado en este sub-sector (Calibración + Histórico archivado)"
                                            >
                                              📚 Hist: {persistentSubCount}
                                            </span>
                                          )}
                                          <button 
                                            type="button"
                                            onClick={() => setExpandedSectorAudit(prev => ({ ...prev, [storageKey]: !prev[storageKey] }))}
                                            className="text-[9px] font-extrabold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-2 py-0.5 rounded-full flex items-center gap-1 cursor-pointer transition-all shadow-2xs"
                                            title="Click para ver y auditar los nados recientes descargados en el lote actual (hasta 500 filas en modo Admin)"
                                          >
                                            <span>{totalLogsCount} rec. ({allSectorLogs.length} lote)</span>
                                            <ChevronDown size={11} className={expandedSectorAudit && expandedSectorAudit[storageKey] ? "rotate-180 transition-transform" : "transition-transform"} />
                                          </button>
                                        </div>
                                      </div>

                                      <div className="flex justify-between items-center text-xs bg-slate-50 p-2 rounded-lg border border-slate-100">
                                        <span className="text-slate-500 font-medium">Activo en Web:</span>
                                        <strong className={`font-black text-sm ${(isCloudOverridden || isLocalOverridden) ? 'text-emerald-700' : 'text-indigo-600'}`}>
                                          {Number(activeFactor).toFixed(2)}x {activeBadgeLabel}
                                        </strong>
                                      </div>

                                      {/* BLOQUE CUADRILÁTERO: FACTOR PROPUESTO, ESTADO Y DESVÍO */}
                                      <div className={`p-2.5 rounded-xl border space-y-1.5 transition-all ${
                                        isVerificado 
                                          ? 'bg-emerald-50/80 border-emerald-200 shadow-2xs' 
                                          : (isEnObservacion ? 'bg-amber-50/70 border-amber-200' : 'bg-slate-50 border-slate-200')
                                      }`}>
                                        <div className="flex justify-between items-center text-xs">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-700">
                                              🎯 Factor Propuesto:
                                            </span>
                                            {isVerificado ? (
                                              <span className="text-[9px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300 px-1.5 py-0.5 rounded-full flex items-center gap-0.5 shadow-2xs">
                                                🟢 Verificado ({effectiveSectorTotal} hist.{totalLogsCount > 0 ? ` · ${totalLogsCount} rec.` : ''})
                                              </span>
                                            ) : isEnObservacion ? (
                                              <span className="text-[9px] font-black bg-amber-100 text-amber-800 border border-amber-300 px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
                                                🟡 En Observación ({effectiveSectorTotal} nado{effectiveSectorTotal > 1 ? 's' : ''})
                                              </span>
                                            ) : (
                                              <span className="text-[9px] font-semibold text-slate-400 italic">
                                                ⚪ Sin nados (Fábrica)
                                              </span>
                                            )}
                                          </div>

                                          {cuadrilateroProposedFactor !== null ? (
                                            <div className="flex items-center gap-1.5">
                                              <strong className="text-sm font-black text-slate-900">
                                                {cuadrilateroProposedFactor.toFixed(2)}x
                                              </strong>
                                              {devVsActiveText && (
                                                <span className={`text-[10px] font-black px-1.5 py-0.5 rounded ${
                                                  devVsActiveNum > 0 ? 'bg-amber-100 text-amber-900 border border-amber-200' : (devVsActiveNum < 0 ? 'bg-sky-100 text-sky-900 border border-sky-200' : 'bg-slate-100 text-slate-700')
                                                }`}>
                                                  Desvío: {devVsActiveText}
                                                </span>
                                              )}
                                            </div>
                                          ) : (
                                            <span className="text-xs text-slate-400 font-bold">—</span>
                                          )}
                                        </div>

                                        {/* Desglose Algorítmico: Reciente vs Histórico Global */}
                                        <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px] text-slate-600 border-t border-slate-200/60">
                                          <div className="flex justify-between items-center bg-white/80 px-2 py-1 rounded-lg border border-slate-100">
                                            <span className="text-[9px] font-bold text-slate-500">⚡ Reciente ({countRecent}/5):</span>
                                            <strong className="text-[11px] font-black text-slate-800">{suggestedRecentFactor !== null ? `${suggestedRecentFactor.toFixed(2)}x` : '—'}</strong>
                                          </div>
                                          <div className="flex justify-between items-center bg-white/80 px-2 py-1 rounded-lg border border-slate-100">
                                            <span className="text-[9px] font-bold text-slate-500">📜 Histórico ({cleanGlobalCount} vál.):</span>
                                            <strong className="text-[11px] font-black text-slate-800">{suggestedGlobalFactor !== null ? `${suggestedGlobalFactor.toFixed(2)}x` : '—'}</strong>
                                          </div>
                                        </div>
                                      </div>

                                      {/* BOTONES DE ACCIÓN: APROBAR PROPUESTO + CALIBRACIÓN MANUAL + RESET */}
                                      <div className="space-y-1.5 pt-1">
                                        {/* 1. Botón Principal de Aprobación de Toda la App */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const targetVal = cuadrilateroProposedFactor !== null ? cuadrilateroProposedFactor : Number(activeFactor);
                                            const fixedVal = parseFloat(targetVal.toFixed(2));
                                            const nowTs = Date.now();
                                            const updated = { ...adminManualScaleFactors, [storageKey]: fixedVal };
                                            const updatedTimes = { ...adminFactorApprovalTimes, [storageKey]: nowTs };
                                            setAdminManualScaleFactors(updated);
                                            setAdminFactorApprovalTimes(updatedTimes);
                                            localStorage.setItem('openwater_admin_scale_factors', JSON.stringify(updated));
                                            localStorage.setItem('openwater_admin_approval_times', JSON.stringify(updatedTimes));
                                            saveFactorChangeToCloud(bKey, sec.key, fixedVal, nowTs, bName);
                                            setDataRefreshKey(k => k + 1);
                                            setFactorFeedbackMsg(`🟢 ¡Factor Propuesto (${fixedVal}x) Aprobado y Aplicado para ${bName}! Sincronizado.`);
                                            setTimeout(() => setFactorFeedbackMsg(null), 4000);
                                          }}
                                          className={`w-full py-2 px-3 rounded-xl text-xs font-black transition-all shadow-sm flex items-center justify-center gap-1.5 cursor-pointer ${
                                            isVerificado
                                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-200 active:scale-[0.99]'
                                              : 'bg-emerald-700/85 hover:bg-emerald-700 text-white'
                                          }`}
                                        >
                                          <span>✅ Aprobar y Aplicar a Toda la App ({cuadrilateroProposedFactor !== null ? `${cuadrilateroProposedFactor.toFixed(2)}x` : `${Number(activeFactor).toFixed(2)}x`})</span>
                                          {devVsActiveText && <span className="opacity-90 font-medium">({devVsActiveText})</span>}
                                        </button>

                                        {/* 2. Fila Secundaria: Calibración Manual Personalizada y Reset */}
                                        <div className="grid grid-cols-2 gap-1.5">
                                          {/* BOTÓN CALIBRACIÓN MANUAL: SIEMPRE DISPONIBLE */}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const current = activeFactor;
                                              const promptText = `✏️ CALIBRACIÓN MANUAL PERSONALIZADA\n\nPlaya: ${bName}\nSector: ${sec.title}\nFactor Activo: ${Number(current).toFixed(2)}x\nFactor Propuesto: ${cuadrilateroProposedFactor !== null ? cuadrilateroProposedFactor.toFixed(2) + 'x' : '—'}\n\nIntroduce el factor que deseas forzar (0.1 a 3.0):`;
                                              const input = prompt(promptText, current.toString());
                                              if (input !== null && input.trim() !== "") {
                                                const parsed = parseFloat(input.replace(",", "."));
                                                if (!isNaN(parsed) && parsed > 0 && parsed <= 3.0) {
                                                  const nowTs = Date.now();
                                                  const updated = { ...adminManualScaleFactors, [storageKey]: parsed };
                                                  const updatedTimes = { ...adminFactorApprovalTimes, [storageKey]: nowTs };
                                                  setAdminManualScaleFactors(updated);
                                                  setAdminFactorApprovalTimes(updatedTimes);
                                                  localStorage.setItem('openwater_admin_scale_factors', JSON.stringify(updated));
                                                  localStorage.setItem('openwater_admin_approval_times', JSON.stringify(updatedTimes));
                                                  saveFactorChangeToCloud(bKey, sec.key, parsed, nowTs, bName);
                                                  setDataRefreshKey(k => k + 1);
                                                  setFactorFeedbackMsg(`✏️ ¡Factor Manual fijado en ${parsed}x para ${bName}! Sincronizado.`);
                                                  setTimeout(() => setFactorFeedbackMsg(null), 4000);
                                                } else {
                                                  alert("Por favor, introduce un número válido entre 0.1 y 3.0");
                                                }
                                              }
                                            }}
                                            className="bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 px-2.5 py-1.5 rounded-lg text-[10px] font-extrabold transition-all text-center flex items-center justify-center gap-1 cursor-pointer"
                                            title="Fija libremente cualquier factor manual si no te cuadra ni el activo ni el propuesto"
                                          >
                                            ✏️ Calibración Manual
                                          </button>

                                          {/* BOTÓN RESET A FÁBRICA */}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const nowTs = Date.now();
                                              const resetVal = parseFloat(Number(sec.defaultFactor).toFixed(2));
                                              const updated = { ...adminManualScaleFactors };
                                              delete updated[storageKey];
                                              const updatedTimes = { ...adminFactorApprovalTimes };
                                              delete updatedTimes[storageKey];
                                              setAdminManualScaleFactors(updated);
                                              setAdminFactorApprovalTimes(updatedTimes);
                                              try {
                                                localStorage.setItem('openwater_admin_scale_factors', JSON.stringify(updated));
                                                localStorage.setItem('openwater_admin_approval_times', JSON.stringify(updatedTimes));
                                              } catch (e) {}
                                              saveFactorChangeToCloud(bKey, sec.key, resetVal, nowTs, bName);
                                              setDataRefreshKey(k => k + 1);
                                              setFactorFeedbackMsg(`🔄 ¡Reset a Fábrica (${resetVal.toFixed(2)}x) para ${bName}! Sincronizado en nube y local.`);
                                              setTimeout(() => setFactorFeedbackMsg(null), 4000);
                                            }}
                                            className="bg-rose-50 text-rose-700 hover:bg-rose-100 px-2.5 py-1.5 rounded-lg text-[10px] font-extrabold border border-rose-200 transition-all text-center flex items-center justify-center gap-1 cursor-pointer"
                                          >
                                            🔄 Reset ({sec.defaultFactor.toFixed(2)}x)
                                          </button>
                                        </div>
                                      </div>

                                      {expandedSectorAudit && expandedSectorAudit[storageKey] && (
                                        <div className="mt-2.5 pt-2.5 border-t border-slate-200 space-y-1.5 bg-slate-100/80 p-2.5 rounded-xl text-left">
                                          <div className="flex justify-between items-center mb-1">
                                            <span className="text-[9px] font-extrabold text-slate-700 uppercase tracking-wider">
                                              📋 Auditoría de Nados ({totalLogsCount} válidos / {allSectorLogs.length} tot.)
                                            </span>
                                            <span className="text-[8px] text-slate-500 font-semibold">Click para descartar/activar</span>
                                          </div>
                                          <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                                            {allSectorLogs.map((l, lIdx) => {
                                              const repId = String(l.idRegistro || l.timestamp || l.horaNado || lIdx);
                                              const isDiscarded = discardedReportIds.includes(repId) || String(l.auditStatus || l.origenDato || l.notas || '').toUpperCase().includes("DESCARTADO");
                                              const waveVal = swimmerScaleToMeters(l.realOlas);
                                              const swimTime = formatSwimFriendly(l.fechaNado || l.fechaRegistro || l.timestamp, l.horaNado);
                                              const author = l.sensaciones ? l.sensaciones : (l.origenDato || 'Reporte');

                                              const orig = String(l.origenDato || '').trim().toLowerCase();
                                              let badgeLabel = '👤 Nadador';
                                              let badgeStyle = 'bg-emerald-50 text-emerald-700 border-emerald-200';
                                              if (orig.includes('admin: calibraci') || orig.includes('web admin') || orig.includes('admin: factor')) {
                                                badgeLabel = '⚙️ Admin Calibración';
                                                badgeStyle = 'bg-purple-50 text-purple-700 border-purple-200';
                                              } else if (orig.includes('alerta')) {
                                                badgeLabel = '📢 Alerta';
                                                badgeStyle = 'bg-amber-50 text-amber-700 border-amber-200';
                                              }

                                              const waveDisplay = (waveVal !== null && !isNaN(waveVal)) ? `${waveVal.toFixed(2)}m` : '—';
                                              const logWDir = parseWindDirToDegrees(l.realVientoDirGrados || l.realVientoDir || l.boyaVientoDir || l.appVientoDir || l.boyaDireccion);
                                              const logWaveDir = parseWindDirToDegrees(l.boyaDireccion || l.realVientoDir);
                                              const computed5S = getSectorKeyForHour(bKey, logWaveDir, logWDir, l.realVientoKnots || l.appVientoNudos || 6.5, l.tempAire || 26);
                                              const label5S = computed5S.replace(/_(suave|fuerte)$/, '').toUpperCase();

                                              return (
                                                <div key={repId + lIdx} className={'flex justify-between items-center p-2 rounded-lg border text-left transition-all ' + (isDiscarded ? 'bg-rose-50/60 border-rose-200 opacity-60' : 'bg-white border-slate-200 shadow-2xs')}>
                                                  <div className="space-y-0.5 flex-1 mr-2 min-w-0">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                      <span className="text-[9px] font-black text-slate-800">{swimTime}</span>
                                                      <span className={'text-[7.5px] font-extrabold px-1.5 py-0.2 rounded border ' + badgeStyle}>{badgeLabel}</span>
                                                      <span className="text-[8px] font-extrabold text-cyan-700 bg-cyan-50 px-1.5 py-0.2 rounded border border-cyan-100">Ola: {waveDisplay}</span>
                                                      <span className="text-[7.5px] font-black text-indigo-700 bg-indigo-50 px-1.5 py-0.2 rounded border border-indigo-100/80">5S: {label5S}</span>
                                                    </div>
                                                    <p className="text-[9px] text-slate-600 truncate font-medium">{author}</p>
                                                  </div>
                                                  <button
                                                    type="button"
                                                    onClick={() => toggleDiscardReport(repId)}
                                                    className={'text-[8px] font-extrabold px-2 py-1 rounded-md transition-all shrink-0 cursor-pointer ' + (isDiscarded ? 'bg-rose-100 text-rose-800 hover:bg-emerald-100 hover:text-emerald-800 border border-rose-300' : 'bg-emerald-100 text-emerald-800 hover:bg-rose-100 hover:text-rose-800 border border-emerald-300')}
                                                  >
                                                    {isDiscarded ? '🔴 Descartado' : '🟢 Válido'}
                                                  </button>
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* PESTAÑA: DASHBOARD VISUAL DE TRIANGULACIÓN (FASE 4 - 4 CURVAS) */}
                  {adminTab === 'chart' && (
                    <div className="text-left space-y-4">
                      {/* Cabecera y selectores */}
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-200 pb-3">
                        <div>
                          <h4 className="text-xs font-black uppercase text-indigo-800 tracking-wider flex items-center gap-1.5">
                            <Activity size={16} className="text-indigo-600" />
                            <span>Triangulación Temporal Cuádruple</span>
                          </h4>
                          <p className="text-[10px] text-slate-500 font-medium mt-0.5">
                            Compara la Previsión Satélite vs Nuestra App Calibrada vs Boya Real vs Nadadores
                          </p>
                        </div>

                        {/* Selector de Rango Temporal */}
                        <div className="flex bg-slate-100 p-0.5 rounded-xl gap-0.5 self-stretch sm:self-auto">
                          {[
                            { id: '24h', label: '24 Horas' },
                            { id: '3d',  label: '3 Días' },
                            { id: '7d',  label: '7 Días' },
                            { id: 'all', label: 'Todo' }
                          ].map(r => (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => { setChartRange(r.id); setHoveredChartIndex(null); }}
                              className={`flex-1 sm:flex-none px-2 py-1 rounded-lg text-[9.5px] font-black transition-all cursor-pointer ${chartRange === r.id ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
                            >
                              {r.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Selectores de Playa y Variable */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {/* Selector de Playa */}
                        <div className="bg-slate-50 p-2 rounded-xl border border-slate-200/80">
                          <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">Playa a Inspeccionar</label>
                          <select
                            value={chartBeach}
                            onChange={(e) => { setChartBeach(e.target.value); setHoveredChartIndex(null); }}
                            className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-800 outline-none focus:border-indigo-500 cursor-pointer"
                          >
                            <option value="misericordia">La Misericordia (Málaga)</option>
                            <option value="malagueta">La Malagueta (Málaga)</option>
                            <option value="pedregalejo">Pedregalejo (Málaga)</option>
                            <option value="los_alamos">Los Álamos (Torremolinos)</option>
                            <option value="bajondillo">El Bajondillo (Torremolinos)</option>
                            <option value="cala_del_moral">La Cala del Moral</option>
                            <option value="rincon_victoria">Rincón de la Victoria</option>
                          </select>
                        </div>

                        {/* Selector de Variable Métrica */}
                        <div className="bg-slate-50 p-2 rounded-xl border border-slate-200/80">
                          <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">Variable Oceanográfica</label>
                          <div className="grid grid-cols-3 gap-1">
                            <button
                              type="button"
                              onClick={() => setChartMetric('waves')}
                              className={`py-1.5 px-1 rounded-lg text-[10px] font-extrabold transition-all text-center flex items-center justify-center gap-1 cursor-pointer ${chartMetric === 'waves' ? 'bg-indigo-600 text-white shadow-xs' : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'}`}
                            >
                              🌊 Oleaje
                            </button>
                            <button
                              type="button"
                              onClick={() => setChartMetric('temp')}
                              className={`py-1.5 px-1 rounded-lg text-[10px] font-extrabold transition-all text-center flex items-center justify-center gap-1 cursor-pointer ${chartMetric === 'temp' ? 'bg-blue-600 text-white shadow-xs' : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'}`}
                            >
                              🌡️ Agua
                            </button>
                            <button
                              type="button"
                              onClick={() => setChartMetric('wind')}
                              className={`py-1.5 px-1 rounded-lg text-[10px] font-extrabold transition-all text-center flex items-center justify-center gap-1 cursor-pointer ${chartMetric === 'wind' ? 'bg-cyan-600 text-white shadow-xs' : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'}`}
                            >
                              💨 Viento
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* PROCESAMIENTO Y RENDERIZADO DEL GRÁFICO SVG CONTINUO CON SCROLL HISTÓRICO Y AHORA CLAVADO AL 75% (HITO 49) */}
                      {(() => {
                        const nowTs = Date.now();
                        const rangeCfg = chartRange === '24h'
                          ? { pastHours: 18, futureHours: 6, stepHours: 1, labelDesc: '-18h Pasado + 6h Futuro' }
                          : chartRange === '3d'
                            ? { pastHours: 72, futureHours: 12, stepHours: 2, labelDesc: '3 Días Pasado (Deslizable) + 12h Futuro' }
                            : chartRange === '7d'
                              ? { pastHours: 168, futureHours: 12, stepHours: 3, labelDesc: '7 Días Pasado (Deslizable) + 12h Futuro' }
                              : { pastHours: 336, futureHours: 18, stepHours: 3, labelDesc: '14 Días Pasado (Deslizable) + 18h Futuro' };

                        const { pastHours, futureHours, stepHours } = rangeCfg;
                        const pastStartTs = nowTs - pastHours * 3600000;
                        const futureEndTs = nowTs + futureHours * 3600000;

                        const relevantLogs = calibrationHistory.filter(l => {
                          const orig = String(l.origenDato || '').trim();
                          if (orig.includes('Admin: Factor') || orig.includes('Alerta') || orig.includes('Copernicus') || orig.includes('[ALERTA_OFICIAL]')) return false;
                          const bNorm = String(l.playa || '').toLowerCase().replace(/_/g, '').replace(/ /g, '');
                          const targetNorm = chartBeach.replace(/_/g, '').replace(/ /g, '');
                          if (!bNorm || (!bNorm.includes(targetNorm) && !targetNorm.includes(bNorm))) return false;
                          return true;
                        });

                        const validSwimmerLogs = relevantLogs.filter(l => {
                          const origLower = String(l.origenDato || '').toLowerCase();
                          const isSw = origLower.includes('nadador') || origLower.includes('admin') || origLower.includes('calibraci') || (l.sensaciones && String(l.sensaciones).includes('[Nombre:'));
                          if (!isSw) return false;
                          const sId = String(l.idRegistro || l.timestamp || l.horaNado || l.fechaHora || '');
                          if (discardedReportIds.includes(sId) || String(l.auditStatus || l.origenDato || l.notas || '').toUpperCase().includes('DESCARTADO')) return false;
                          const rawW = l.realOlas || l.orillaOlaNadador;
                          return rawW ? swimmerScaleToMeters(rawW) !== null : false;
                        });

                        // Mapa rápido de beachData por YYYY-MM-DD HH:00 para enriquecer últimos 4 días
                        const beachHourMap = {};
                        if (beachData && Array.isArray(beachData)) {
                          const dayDates = [
                            getYesterdayIsoString(),
                            getIsoDateString(),
                            getIsoDateString(new Date(nowTs + 86400000)),
                            getIsoDateString(new Date(nowTs + 2 * 86400000))
                          ];
                          beachData.forEach((dayObj, dIdx) => {
                            const dKey = dayDates[dIdx];
                            if (dKey && dayObj && Array.isArray(dayObj.hourly)) {
                              dayObj.hourly.forEach((hItem, hIdx) => {
                                const hC = cleanHourString(hItem.time || `${hIdx}:00`);
                                beachHourMap[`${dKey}T${hC}`] = { item: hItem, dayWaterTemp: dayObj.temps?.water };
                              });
                            }
                          });
                        }

                        // 1. Generar rejilla horaria uniforme + puntos exactos de reportes de nadadores
                        const gridAnchor = new Date(pastStartTs);
                        gridAnchor.setMinutes(0, 0, 0);
                        const hourRem = gridAnchor.getHours() % stepHours;
                        if (hourRem !== 0) gridAnchor.setHours(gridAnchor.getHours() - hourRem);

                        const slotTsList = [];
                        for (let ts = gridAnchor.getTime(); ts <= futureEndTs; ts += stepHours * 3600000) {
                          if (ts >= pastStartTs) slotTsList.push(ts);
                        }

                        // Asegurar presencia del punto más cercano a Ahora si queda entre saltos de 3h
                        const nowRoundedHour = Math.round(nowTs / 3600000) * 3600000;
                        if (nowRoundedHour >= pastStartTs && nowRoundedHour <= futureEndTs && !slotTsList.some(t => Math.abs(t - nowRoundedHour) < 30 * 60000)) {
                          slotTsList.push(nowRoundedHour);
                        }

                        // Insertar marcas de tiempo exactas de reportes reales dentro de la ventana y emparejar cada uno a un único slot
                        const validSwimmerWithTs = validSwimmerLogs
                          .map(sl => ({ log: sl, ts: parseLogTimestamp(sl) }))
                          .filter(entry => entry.ts > 0 && entry.ts >= pastStartTs && entry.ts <= futureEndTs);

                        validSwimmerWithTs.forEach(entry => {
                          if (!slotTsList.some(t => Math.abs(t - entry.ts) <= 25 * 60000)) {
                            slotTsList.push(entry.ts);
                          }
                        });

                        slotTsList.sort((a, b) => a - b);

                        const slotSwimmerMap = {};
                        validSwimmerWithTs.forEach(entry => {
                          let bestIdx = -1;
                          let bestDiff = Infinity;
                          slotTsList.forEach((sTs, sIdx) => {
                            const diff = Math.abs(sTs - entry.ts);
                            if (diff <= 45 * 60000 && diff < bestDiff) {
                              bestDiff = diff;
                              bestIdx = sIdx;
                            }
                          });
                          if (bestIdx !== -1) {
                            if (!slotSwimmerMap[bestIdx]) slotSwimmerMap[bestIdx] = [];
                            slotSwimmerMap[bestIdx].push(entry.log);
                          }
                        });

                        const dayNamesShort = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
                        const todayIso = getIsoDateString();
                        const yestIso = getYesterdayIsoString();
                        const tomIso = getIsoDateString(new Date(nowTs + 86400000));

                        const chartPoints = slotTsList.map((slotTs, idx) => {
                          const dObj = new Date(slotTs);
                          const dStr = getIsoDateString(dObj);
                          const hh = String(dObj.getHours()).padStart(2, '0');
                          const mm = String(dObj.getMinutes()).padStart(2, '0');
                          const hClean = `${hh}:${mm}`;

                          // Redondear a hora exacta para buscar en Open-Meteo
                          const roundedHourObj = new Date(Math.round(slotTs / 3600000) * 3600000);
                          const rIso = `${getIsoDateString(roundedHourObj)}T${String(roundedHourObj.getHours()).padStart(2, '0')}:00`;

                          let rawSat = 0.25;
                          let satTemp = 21.5;
                          let satWind = 6.5;
                          let waveDir = 110;
                          let windDir = 110;

                          const bSlot = beachHourMap[rIso];
                          if (bSlot && bSlot.item) {
                            const bRawSat = Number(bSlot.item.rawSwellH ?? bSlot.item.swellH);
                            if (!isNaN(bRawSat)) rawSat = bRawSat;
                            const bWindSpd = Number(bSlot.item.windS);
                            if (bSlot.item.windS !== '-' && bSlot.item.windS !== '' && bSlot.item.windS != null && !isNaN(bWindSpd)) {
                              satWind = bWindSpd;
                            }
                            const bWaterT = Number(bSlot.dayWaterTemp);
                            if (!isNaN(bWaterT)) satTemp = bWaterT;
                            if (bSlot.item.swellDir !== '-' && bSlot.item.swellDir != null && !isNaN(Number(bSlot.item.swellDir))) {
                              waveDir = Number(bSlot.item.swellDir);
                            }
                            if (bSlot.item.windDir !== '-' && bSlot.item.windDir != null && !isNaN(Number(bSlot.item.windDir))) {
                              windDir = Number(bSlot.item.windDir);
                            } else {
                              windDir = waveDir;
                            }
                          }

                          if (rawMarineData && rawMarineData.hourly && Array.isArray(rawMarineData.hourly.time)) {
                            const mIdx = rawMarineData.hourly.time.indexOf(rIso);
                            if (mIdx !== -1) {
                              if (!bSlot) {
                                const mWave = Number(rawMarineData.hourly.wave_height?.[mIdx]);
                                if (!isNaN(mWave)) rawSat = mWave;
                              }
                              const sstM = rawMarineData.hourly.sea_surface_temperature?.[mIdx];
                              if (sstM !== undefined && sstM !== null && !isNaN(Number(sstM))) satTemp = parseFloat(Number(sstM).toFixed(1));
                              if (rawMarineData.hourly.wave_direction?.[mIdx] != null) waveDir = rawMarineData.hourly.wave_direction[mIdx];
                            }
                          }

                          let satAirTemp = (bSlot?.item?.airTemp !== '-' && bSlot?.item?.airTemp !== undefined && bSlot?.item?.airTemp !== null && !isNaN(Number(bSlot.item.airTemp)))
                            ? Number(bSlot.item.airTemp)
                            : 22;
                          if (rawWeatherData && rawWeatherData.hourly && Array.isArray(rawWeatherData.hourly.time)) {
                            const wIdx = rawWeatherData.hourly.time.indexOf(rIso);
                            if (wIdx !== -1) {
                              const tAirRaw = rawWeatherData.hourly.temperature_2m?.[wIdx];
                              if (tAirRaw !== undefined && tAirRaw !== null && !isNaN(Number(tAirRaw))) {
                                satAirTemp = Number(tAirRaw);
                              }
                              if (!bSlot || bSlot.item?.windS === '-') {
                                const wKmh = rawWeatherData.hourly.wind_speed_10m?.[wIdx];
                                if (wKmh !== undefined && wKmh !== null && !isNaN(Number(wKmh))) {
                                  satWind = parseFloat((Number(wKmh) / 1.852).toFixed(1));
                                }
                                if (rawWeatherData.hourly.wind_direction_10m?.[wIdx] != null) {
                                  windDir = rawWeatherData.hourly.wind_direction_10m[wIdx];
                                }
                              }
                            }
                          }

                          const isPast = slotTs <= nowTs;

                          // Boya Real (solo horas pasadas o en curso)
                          let bWave = null;
                          let bTemp = null;
                          let bWind = null;

                          if (slotTs <= nowTs + 30 * 60000) {
                            const matchedHourly = boyaRealHourlyHistory.find(b => {
                              if (b.iso) {
                                const bTs = new Date(b.iso).getTime();
                                if (!isNaN(bTs) && Math.abs(bTs - slotTs) <= 45 * 60000) return true;
                              }
                              if (b.fechaHora) {
                                const cleanFh = String(b.fechaHora).trim().replace(' ', 'T');
                                const bTs = new Date(cleanFh.length === 16 ? `${cleanFh}:00` : cleanFh).getTime();
                                if (!isNaN(bTs) && Math.abs(bTs - slotTs) <= 45 * 60000) return true;
                              }
                              if (b.fecha && b.hora) {
                                const cleanH = cleanHourString(b.hora);
                                const bTs = new Date(`${b.fecha}T${cleanH}:00`).getTime();
                                if (!isNaN(bTs) && Math.abs(bTs - slotTs) <= 45 * 60000) return true;
                              }
                              return false;
                            });

                            if (matchedHourly) {
                              if (matchedHourly.altura !== null && !isNaN(matchedHourly.altura)) bWave = parseBoyaNum(matchedHourly.altura, 0.01, 2.5);
                              if (matchedHourly.tempAgua !== null && !isNaN(matchedHourly.tempAgua)) bTemp = parseBoyaNum(matchedHourly.tempAgua, 10, 35);
                              if (matchedHourly.vientoKnots !== null && !isNaN(matchedHourly.vientoKnots)) bWind = parseBoyaNum(matchedHourly.vientoKnots, 0, 60);
                            }

                            if (bWave === null) {
                              const matchedLog = relevantLogs.find(l => Math.abs(parseLogTimestamp(l) - slotTs) <= 45 * 60000);
                              if (matchedLog) {
                                const buoyInfo = getBuoyReadingForLog(matchedLog);
                                bWave = parseBoyaNum(buoyInfo.height || matchedLog.boyaAltura, 0.01, 2.5);
                                if (bTemp === null) bTemp = parseBoyaNum(matchedLog.boyaTemp, 10, 35);
                                if (bWind === null) bWind = parseBoyaNum(matchedLog.boyaVientoKnots || matchedLog.boyaViento, 0, 60);
                              } else if (Math.abs(slotTs - nowTs) <= 60 * 60000 && activeBuoyReading) {
                                if (activeBuoyReading.altura !== null) bWave = parseBoyaNum(activeBuoyReading.altura, 0.01, 2.5);
                                if (bTemp === null && activeBuoyReading.tempAgua !== null) bTemp = parseBoyaNum(activeBuoyReading.tempAgua, 10, 35);
                                if (bWind === null && activeBuoyReading.vientoNudos !== null) bWind = parseBoyaNum(activeBuoyReading.vientoNudos, 0, 60);
                              }
                            }
                          }

                          // Nuestra App Calibrada con el Motor Oficial de 10 Sectores (usando tempAire real, no SST del agua)
                          const windKnotsForCalc = bWind !== null ? bWind : satWind;
                          const scaleFactor = getBoyaScaleFactor(chartBeach, waveDir, windDir, windKnotsForCalc, satAirTemp);
                          let ourApp = parseFloat((rawSat * scaleFactor).toFixed(2));
                          if (chartBeach === selectedBeach && bSlot && bSlot.item && bSlot.item.swellH !== undefined && !isNaN(Number(bSlot.item.swellH))) {
                            ourApp = Number(bSlot.item.swellH);
                          }

                          // Reportes de Nadadores (emparejados al slot único y excluyendo descartados)
                          let swWave = null;
                          let swName = 'Nadador';
                          let swNotes = '';
                          const slotSwLogs = slotSwimmerMap[idx] || [];
                          if (slotSwLogs.length > 0) {
                            const parsedSws = slotSwLogs.map(sItem => {
                              const rawW = sItem.realOlas || sItem.orillaOlaNadador;
                              const wVal = rawW ? swimmerScaleToMeters(rawW) : null;
                              const sens = String(sItem.sensaciones || '');
                              const pSens = parseSwimmerSensaciones(sens);
                              let nameVal = 'Nadador';
                              if (pSens.nombre && pSens.nombre !== 'Anónimo') {
                                nameVal = pSens.nombre;
                              } else if (String(sItem.origenDato || '').includes('Admin')) {
                                nameVal = 'Admin (Calibración)';
                              }
                              return { wVal, nameVal, notesVal: pSens.comentario || sens };
                            }).filter(x => x.wVal !== null);

                            if (parsedSws.length > 0) {
                              const avgSw = parsedSws.reduce((acc, x) => acc + x.wVal, 0) / parsedSws.length;
                              swWave = parseFloat(avgSw.toFixed(2));
                              swName = parsedSws.length > 1 ? `${parsedSws[0].nameVal} (+${parsedSws.length - 1})` : parsedSws[0].nameVal;
                              swNotes = parsedSws.map(x => x.notesVal).filter(Boolean).join(' · ');
                            }
                          }

                          const dPrefix = dStr === todayIso ? 'Hoy' : dStr === yestIso ? 'Ayer' : dStr === tomIso ? 'Mañana' : `${dayNamesShort[dObj.getDay()]} ${dObj.getDate()}/${dObj.getMonth() + 1}`;

                          return {
                            id: `chart-${idx}-${slotTs}`,
                            timestamp: slotTs,
                            isPast,
                            label: `${dPrefix} ${hClean}`,
                            dateStr: dStr,
                            hourStr: hClean,
                            rawSatWave: parseFloat(rawSat.toFixed(2)),
                            ourAppWave: parseFloat(ourApp.toFixed(2)),
                            buoyWave: bWave !== null ? parseFloat(bWave.toFixed(2)) : null,
                            swimmerWave: swWave !== null ? parseFloat(swWave.toFixed(2)) : null,
                            swimmerName: swName,
                            swimmerNotes: swNotes,
                            satTemp: parseFloat(satTemp.toFixed(1)),
                            ourAppTemp: parseFloat(satTemp.toFixed(1)),
                            buoyTemp: bTemp !== null ? parseFloat(bTemp.toFixed(1)) : null,
                            satWind: parseFloat(satWind.toFixed(1)),
                            ourAppWind: parseFloat(satWind.toFixed(1)),
                            buoyWind: bWind !== null ? parseFloat(bWind.toFixed(1)) : null
                          };
                        });

                        // Índice más cercano a Ahora para el tooltip por defecto
                        let nowIdx = -1;
                        let minNowDiff = Infinity;
                        chartPoints.forEach((p, idx) => {
                          const diff = Math.abs(p.timestamp - nowTs);
                          if (diff < minNowDiff) {
                            minNowDiff = diff;
                            nowIdx = idx;
                          }
                        });

                        // Geometría SVG Lineal en el Tiempo: Eje Y fijo a la izq + Lienzo Deslizable con AHORA clavado al 75% (3/4)
                        const effectiveV = Math.max(260, chartViewportWidth || 560);
                        const yAxisW = 46;
                        const H = 264;
                        const padL = 16;
                        const padR = 16;
                        const padT = 32;
                        const padB = 42;
                        const plotH = H - padT - padB;

                        const pxPerHour = (effectiveV * 0.25 - padR) / futureHours;
                        const pastW = Math.max(effectiveV * 0.75, padL + pastHours * pxPerHour);
                        const W = Math.round(pastW + effectiveV * 0.25);

                        const getXFromTs = (ts) => pastW + ((ts - nowTs) / 3600000) * pxPerHour;
                        const nowX = pastW;

                        // Marcas de cambio de día (00:00 local) en todo el historial deslizable
                        const dayMarkers = [];
                        const firstMidnight = new Date(pastStartTs);
                        firstMidnight.setHours(0, 0, 0, 0);
                        for (let mTs = firstMidnight.getTime(); mTs <= futureEndTs; mTs += 86400000) {
                          if (mTs >= pastStartTs - 3600000) {
                            const mObj = new Date(mTs);
                            const mIso = getIsoDateString(mObj);
                            const xPos = getXFromTs(mTs);
                            if (xPos >= padL - 10 && xPos <= W - padR) {
                              const tag = mIso === todayIso ? 'Hoy' : mIso === yestIso ? 'Ayer' : mIso === tomIso ? 'Mañana' : `${dayNamesShort[mObj.getDay()]} ${mObj.getDate()}/${mObj.getMonth() + 1}`;
                              dayMarkers.push({ ts: mTs, x: xPos, label: tag, isToday: mIso === todayIso });
                            }
                          }
                        }

                        let minVal = 0;
                        let maxVal = 1.0;
                        let unitStr = 'm';

                        if (chartMetric === 'waves') {
                          unitStr = 'm';
                          const allVals = chartPoints.flatMap(p => [
                            chartLayers.satellite ? p.rawSatWave : null,
                            chartLayers.app ? p.ourAppWave : null,
                            chartLayers.buoy ? p.buoyWave : null,
                            chartLayers.swimmers ? p.swimmerWave : null
                          ].filter(v => v !== null && !isNaN(v)));
                          maxVal = allVals.length > 0 ? Math.max(0.45, Math.ceil((Math.max(...allVals) + 0.12) * 10) / 10) : 0.8;
                          minVal = 0;
                        } else if (chartMetric === 'temp') {
                          unitStr = 'ºC';
                          const allVals = chartPoints.flatMap(p => [
                            chartLayers.satellite ? p.satTemp : null,
                            chartLayers.app ? p.ourAppTemp : null,
                            chartLayers.buoy ? p.buoyTemp : null
                          ].filter(v => v !== null && !isNaN(v)));
                          minVal = allVals.length > 0 ? Math.max(14, Math.floor(Math.min(...allVals) - 1)) : 16;
                          maxVal = allVals.length > 0 ? Math.ceil(Math.max(...allVals) + 1) : 26;
                        } else if (chartMetric === 'wind') {
                          unitStr = 'kn';
                          const allVals = chartPoints.flatMap(p => [
                            chartLayers.satellite ? p.satWind : null,
                            chartLayers.app ? p.ourAppWind : null,
                            chartLayers.buoy ? p.buoyWind : null
                          ].filter(v => v !== null && !isNaN(v)));
                          minVal = 0;
                          maxVal = allVals.length > 0 ? Math.max(15, Math.ceil((Math.max(...allVals) + 2) / 5) * 5) : 20;
                        }

                        const getY = (val) => {
                          if (val === null || isNaN(val)) return null;
                          const ratio = (val - minVal) / (maxVal - minVal || 1);
                          return padT + plotH - ratio * plotH;
                        };

                        const yTicks = [
                          minVal,
                          minVal + (maxVal - minVal) * 0.33,
                          minVal + (maxVal - minVal) * 0.66,
                          maxVal
                        ];

                        const satCoords = chartPoints.map((p) => {
                          const v = chartMetric === 'waves' ? p.rawSatWave : chartMetric === 'temp' ? p.satTemp : p.satWind;
                          return { x: getXFromTs(p.timestamp), y: getY(v), val: v };
                        });
                        const satPath = satCoords.reduce((acc, c, i) => i === 0 ? `M ${c.x} ${c.y}` : `${acc} L ${c.x} ${c.y}`, '');

                        const ourAppCoords = chartPoints.map((p) => {
                          const v = chartMetric === 'waves' ? p.ourAppWave : chartMetric === 'temp' ? p.ourAppTemp : p.ourAppWind;
                          return { x: getXFromTs(p.timestamp), y: getY(v), val: v };
                        });
                        const ourAppPath = ourAppCoords.reduce((acc, c, i) => i === 0 ? `M ${c.x} ${c.y}` : `${acc} L ${c.x} ${c.y}`, '');
                        const ourAppAreaPath = ourAppCoords.length > 0
                          ? `${ourAppPath} L ${ourAppCoords[ourAppCoords.length - 1].x} ${padT + plotH} L ${ourAppCoords[0].x} ${padT + plotH} Z`
                          : '';

                        const buoyCoords = chartPoints.map((p, i) => {
                          const v = chartMetric === 'waves' ? p.buoyWave : chartMetric === 'temp' ? p.buoyTemp : p.buoyWind;
                          return (v !== null && p.timestamp <= nowTs + 30 * 60000) ? { x: getXFromTs(p.timestamp), y: getY(v), val: v, ts: p.timestamp, idx: i } : null;
                        }).filter(Boolean);
                        const buoyPath = buoyCoords.reduce((acc, c, i) => {
                          if (i === 0) return `M ${c.x} ${c.y}`;
                          const prev = buoyCoords[i - 1];
                          if (c.ts - prev.ts > 6 * 3600000) {
                            return `${acc} M ${c.x} ${c.y}`;
                          }
                          return `${acc} L ${c.x} ${c.y}`;
                        }, '');

                        const swimmerCoords = chartPoints.map((p, i) => {
                          const v = chartMetric === 'waves' ? p.swimmerWave : null;
                          return v !== null ? { x: getXFromTs(p.timestamp), y: getY(v), val: v, name: p.swimmerName, notes: p.swimmerNotes, idx: i } : null;
                        }).filter(Boolean);

                        const activePoint = (hoveredChartIndex !== null && chartPoints[hoveredChartIndex])
                          ? chartPoints[hoveredChartIndex] 
                          : (nowIdx >= 0 && chartPoints[nowIdx] ? chartPoints[nowIdx] : chartPoints[chartPoints.length - 1]);

                        const isScrollablePast = W > effectiveV + 20;

                        return (
                          <div className="space-y-3">
                            {/* CONTENEDOR DEL GRÁFICO INTERACTIVO CON SCROLL AL PASADO */}
                            <div className="bg-slate-900 text-white p-3 sm:p-4 rounded-2xl shadow-md border border-slate-800 relative overflow-hidden">
                              {/* Barra Superior de Interruptores de Capa y Control de Scroll */}
                              <div className="flex flex-wrap items-center justify-between gap-1.5 mb-2.5 pb-2.5 border-b border-slate-800 text-[10px] font-black uppercase tracking-wider">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => toggleChartLayer('satellite')}
                                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border transition-all cursor-pointer ${
                                      chartLayers.satellite
                                        ? 'bg-orange-500/20 text-orange-300 border-orange-500/40 shadow-xs'
                                        : 'bg-slate-800 text-slate-500 border-slate-700 opacity-60'
                                    }`}
                                  >
                                    <span className="w-2.5 h-0.5 bg-orange-400 border-dashed inline-block"></span>
                                    <span>{chartLayers.satellite ? '✓' : '✗'} 🟠 Satélite</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => toggleChartLayer('app')}
                                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border transition-all cursor-pointer ${
                                      chartLayers.app
                                        ? 'bg-purple-500/20 text-purple-300 border-purple-500/40 shadow-xs'
                                        : 'bg-slate-800 text-slate-500 border-slate-700 opacity-60'
                                    }`}
                                  >
                                    <span className="w-2.5 h-1 bg-purple-400 rounded-full inline-block"></span>
                                    <span>{chartLayers.app ? '✓' : '✗'} 🟣 App Calibrada</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => toggleChartLayer('buoy')}
                                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border transition-all cursor-pointer ${
                                      chartLayers.buoy
                                        ? 'bg-blue-500/20 text-blue-300 border-blue-500/40 shadow-xs'
                                        : 'bg-slate-800 text-slate-500 border-slate-700 opacity-60'
                                    }`}
                                  >
                                    <span className="w-2 h-2 rounded-full bg-blue-500 inline-block"></span>
                                    <span>{chartLayers.buoy ? '✓' : '✗'} 🔵 Boya Real</span>
                                  </button>

                                  {chartMetric === 'waves' && (
                                    <button
                                      type="button"
                                      onClick={() => toggleChartLayer('swimmers')}
                                      className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border transition-all cursor-pointer ${
                                        chartLayers.swimmers
                                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-xs'
                                          : 'bg-slate-800 text-slate-500 border-slate-700 opacity-60'
                                      }`}
                                    >
                                      <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block border border-white"></span>
                                      <span>{chartLayers.swimmers ? '✓' : '✗'} 🟢 Nadadores</span>
                                    </button>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 ml-auto">
                                  {isScrollablePast && (
                                    <span className="text-[9px] text-sky-300 font-bold normal-case flex items-center gap-1 bg-sky-950/60 border border-sky-500/30 px-2 py-0.5 rounded-full">
                                      ← Desliza hacia el pasado
                                    </span>
                                  )}
                                  {isScrollablePast && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setHoveredChartIndex(null);
                                        if (chartScrollRef.current) {
                                          chartScrollRef.current.scrollTo({
                                            left: Math.max(0, chartScrollRef.current.scrollWidth - chartScrollRef.current.clientWidth),
                                            behavior: 'smooth'
                                          });
                                        } else {
                                          setChartSnapTick(t => t + 1);
                                        }
                                      }}
                                      className="text-[9px] font-black text-white bg-indigo-600 hover:bg-indigo-500 px-2 py-0.5 rounded-full transition-colors cursor-pointer normal-case shadow-xs"
                                      title="Volver suavemente a la vista 75% Pasado / 25% Futuro en Ahora"
                                    >
                                      Ir a Ahora ⇥
                                    </button>
                                  )}
                                </div>
                              </div>

                              {/* EJE Y FIJO A LA IZQUIERDA + LIENZO SVG DESLIZABLE */}
                              <div className="w-full flex items-stretch relative">
                                {/* Columna fija izquierda: Etiquetas del Eje Y */}
                                <svg
                                  width={yAxisW}
                                  height={H}
                                  className="shrink-0 select-none bg-slate-900 z-10"
                                >
                                  {yTicks.map((tVal, tIdx) => {
                                    const yPos = getY(tVal);
                                    return (
                                      <g key={`yaxis-${tIdx}`}>
                                        <text
                                          x={yAxisW - 6}
                                          y={yPos + 3.5}
                                          fill="#94a3b8"
                                          fontSize="9"
                                          fontWeight="bold"
                                          textAnchor="end"
                                        >
                                          {chartMetric === 'waves' ? tVal.toFixed(2) : tVal.toFixed(0)}{unitStr}
                                        </text>
                                        <line
                                          x1={yAxisW - 3}
                                          y1={yPos}
                                          x2={yAxisW}
                                          y2={yPos}
                                          stroke="#475569"
                                          strokeWidth="1"
                                        />
                                      </g>
                                    );
                                  })}
                                </svg>

                                {/* Viewport con scroll horizontal hacia el pasado */}
                                <div
                                  ref={chartScrollRef}
                                  className="flex-1 min-w-0 overflow-x-auto overflow-y-hidden"
                                  style={{ WebkitOverflowScrolling: 'touch' }}
                                >
                                  <svg
                                    width={W}
                                    height={H}
                                    className="block select-none"
                                  >
                                    <defs>
                                      <linearGradient id="appAreaGradient" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="0%" stopColor="#c084fc" stopOpacity="0.28" />
                                        <stop offset="100%" stopColor="#c084fc" stopOpacity="0.0" />
                                      </linearGradient>
                                    </defs>

                                    {/* Líneas Guía Horizontales (Eje Y) */}
                                    {yTicks.map((tVal, tIdx) => {
                                      const yPos = getY(tVal);
                                      return (
                                        <line
                                          key={`ytick-${tIdx}`}
                                          x1={0}
                                          y1={yPos}
                                          x2={W - padR}
                                          y2={yPos}
                                          stroke="#334155"
                                          strokeDasharray="3 3"
                                          strokeWidth="1"
                                        />
                                      );
                                    })}

                                    {/* Zona de Pasado / Futuro dividida por "AHORA" */}
                                    <g>
                                      <rect
                                        x={0}
                                        y={padT}
                                        width={Math.max(0, nowX)}
                                        height={plotH}
                                        fill="#0f172a"
                                        opacity="0.35"
                                      />
                                      <text
                                        x={Math.max(padL, nowX - 8)}
                                        y={padT + 12}
                                        fill="#94a3b8"
                                        fontSize="7.5"
                                        fontWeight="bold"
                                        textAnchor="end"
                                        letterSpacing="0.4"
                                      >
                                        {effectiveV < 380 ? '← PASADO (75%)' : (isScrollablePast ? '← PASADO (DESLIZABLE) — 75% VISOR' : 'PASADO — 75% DEL ESPACIO')}
                                      </text>
                                      <text
                                        x={nowX + 6}
                                        y={padT + 12}
                                        fill="#818cf8"
                                        fontSize="7.5"
                                        fontWeight="bold"
                                        textAnchor="start"
                                        letterSpacing="0.4"
                                      >
                                        {effectiveV < 380 ? 'FUTURO 25%' : 'FUTURO (25%)'}
                                      </text>
                                    </g>

                                    {/* Separadores de cambio de día (00:00 local) */}
                                    {dayMarkers.map((dm, dmi) => {
                                      const isNearRight = dm.x > W - 48;
                                      return (
                                        <g key={`dm-${dmi}`} className="pointer-events-none">
                                          <line
                                            x1={dm.x}
                                            y1={padT}
                                            x2={dm.x}
                                            y2={padT + plotH + 4}
                                            stroke={dm.isToday ? '#6366f1' : '#334155'}
                                            strokeWidth="1"
                                            strokeDasharray="2 2"
                                          />
                                          <text
                                            x={isNearRight ? dm.x - 4 : dm.x + 4}
                                            y={H - 24}
                                            fill={dm.isToday ? '#a5b4fc' : '#64748b'}
                                            fontSize="8"
                                            fontWeight="900"
                                            textAnchor={isNearRight ? 'end' : 'start'}
                                          >
                                            {dm.label}
                                          </text>
                                        </g>
                                      );
                                    })}

                                    {/* Etiquetas Horarias (Eje X) sin solapamientos */}
                                    {(() => {
                                      const nowXPos = nowIdx >= 0 && chartPoints[nowIdx] ? getXFromTs(chartPoints[nowIdx].timestamp) : nowX;
                                      const labelIntervalHours = chartRange === '24h' ? 3 : 6;
                                      const tickEls = [];
                                      let lastLabelX = -Infinity;
                                      chartPoints.forEach((p, pIdx) => {
                                        if (pIdx === nowIdx) return;
                                        const d = new Date(p.timestamp);
                                        if (d.getMinutes() !== 0 || d.getHours() % labelIntervalHours !== 0) return;
                                        const xPos = getXFromTs(p.timestamp);
                                        if (xPos < 16 || xPos > W - 14) return;
                                        if (Math.abs(xPos - nowXPos) < 30) return;
                                        if (xPos - lastLabelX < 34) return;
                                        lastLabelX = xPos;
                                        tickEls.push(
                                          <text
                                            key={`xtick-${pIdx}`}
                                            x={xPos}
                                            y={H - 8}
                                            fill="#94a3b8"
                                            fontSize="8"
                                            fontWeight="bold"
                                            textAnchor="middle"
                                          >
                                            {p.hourStr}
                                          </text>
                                        );
                                      });
                                      if (nowIdx >= 0 && chartPoints[nowIdx]) {
                                        tickEls.push(
                                          <text
                                            key={`xtick-now-${nowIdx}`}
                                            x={nowXPos}
                                            y={H - 8}
                                            fill="#38bdf8"
                                            fontSize="9"
                                            fontWeight="900"
                                            textAnchor="middle"
                                          >
                                            {chartPoints[nowIdx].hourStr}
                                          </text>
                                        );
                                      }
                                      return tickEls;
                                    })()}

                                    {/* CAPA 1: 🟠 Satélite Bruto (Discontinua) */}
                                    {chartLayers.satellite && satPath && (
                                      <path
                                        d={satPath}
                                        fill="none"
                                        stroke="#fb923c"
                                        strokeWidth="2"
                                        strokeDasharray="4 3"
                                        strokeLinecap="round"
                                        className="opacity-80"
                                      />
                                    )}

                                    {/* CAPA 2: 🟣 Nuestra App Calibrada (Área sombreada + Línea) */}
                                    {chartLayers.app && ourAppAreaPath && (
                                      <path
                                        d={ourAppAreaPath}
                                        fill="url(#appAreaGradient)"
                                        className="pointer-events-none"
                                      />
                                    )}
                                    {chartLayers.app && ourAppPath && (
                                      <path
                                        d={ourAppPath}
                                        fill="none"
                                        stroke="#c084fc"
                                        strokeWidth="3"
                                        strokeLinecap="round"
                                        className="drop-shadow-sm"
                                      />
                                    )}

                                    {/* CAPA 3: 🔵 Boya Real (Línea sólida + Nodos, solo hasta el Ahora) */}
                                    {chartLayers.buoy && buoyPath && (
                                      <path
                                        d={buoyPath}
                                        fill="none"
                                        stroke="#38bdf8"
                                        strokeWidth="2.5"
                                        strokeLinecap="round"
                                      />
                                    )}
                                    {chartLayers.buoy && buoyCoords.map((c, i) => (
                                      <circle
                                        key={`buoy-node-${i}`}
                                        cx={c.x}
                                        cy={c.y}
                                        r="3.2"
                                        fill="#0284c7"
                                        stroke="#ffffff"
                                        strokeWidth="1.4"
                                      />
                                    ))}

                                    {/* CAPA 4: 🟢 Nadadores (Balizas Esmeralda 🏊‍♂️) */}
                                    {chartLayers.swimmers && chartMetric === 'waves' && swimmerCoords.map((c, i) => (
                                      <g key={`swimmer-node-${i}`} className="cursor-pointer" onClick={() => setHoveredChartIndex(c.idx)}>
                                        <circle
                                          cx={c.x}
                                          cy={c.y}
                                          r="6"
                                          fill="#10b981"
                                          stroke="#ffffff"
                                          strokeWidth="2"
                                          className="animate-pulse"
                                        />
                                        <circle
                                          cx={c.x}
                                          cy={c.y}
                                          r="2.5"
                                          fill="#ffffff"
                                        />
                                      </g>
                                    ))}

                                    {/* LÍNEA VERTICAL DESTACADA DEL "AHORA" CLAVADA AL 75% DEL VISOR */}
                                    <g className="pointer-events-none">
                                      <line
                                        x1={nowX}
                                        y1={padT}
                                        x2={nowX}
                                        y2={padT + plotH}
                                        stroke="#38bdf8"
                                        strokeWidth="2"
                                        strokeDasharray="4 3"
                                      />
                                      <g transform={`translate(${nowX - 22}, ${padT - 18})`}>
                                        <rect
                                          width="44"
                                          height="16"
                                          rx="4"
                                          fill="#0284c7"
                                          stroke="#38bdf8"
                                          strokeWidth="1"
                                        />
                                        <text
                                          x="22"
                                          y="11.5"
                                          fill="#ffffff"
                                          fontSize="8"
                                          fontWeight="900"
                                          textAnchor="middle"
                                          letterSpacing="0.5"
                                        >
                                          AHORA
                                        </text>
                                      </g>
                                    </g>

                                    {/* Zonas de Interacción Táctil / Scrubber exactas entre marcas de tiempo */}
                                    {chartPoints.map((p, i) => {
                                      const cx = getXFromTs(p.timestamp);
                                      const prevX = i > 0 ? getXFromTs(chartPoints[i - 1].timestamp) : padL;
                                      const nextX = i < chartPoints.length - 1 ? getXFromTs(chartPoints[i + 1].timestamp) : W - padR;
                                      const leftBound = i === 0 ? 0 : (prevX + cx) / 2;
                                      const rightBound = i === chartPoints.length - 1 ? W : (cx + nextX) / 2;
                                      return (
                                        <rect
                                          key={`hover-zone-${i}`}
                                          x={leftBound}
                                          y={padT}
                                          width={Math.max(4, rightBound - leftBound)}
                                          height={plotH}
                                          fill="transparent"
                                          className="cursor-pointer hover:fill-white/5"
                                          onMouseEnter={() => setHoveredChartIndex(i)}
                                          onClick={() => setHoveredChartIndex(i)}
                                        />
                                      );
                                    })}

                                    {/* Indicador del Scrubber Seleccionado */}
                                    {hoveredChartIndex !== null && chartPoints[hoveredChartIndex] && (
                                      <line
                                        x1={getXFromTs(chartPoints[hoveredChartIndex].timestamp)}
                                        y1={padT}
                                        x2={getXFromTs(chartPoints[hoveredChartIndex].timestamp)}
                                        y2={padT + plotH}
                                        stroke="#ffffff"
                                        strokeDasharray="2 2"
                                        strokeWidth="1.5"
                                        className="opacity-70 pointer-events-none"
                                      />
                                    )}
                                  </svg>
                                </div>
                              </div>
                            </div>

                            {/* TARJETA TOOLTIP FLOTANTE / DETALLE DEL PUNTO ACTIVO */}
                            {activePoint && (
                              <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-3.5 rounded-2xl border border-indigo-500/30 shadow-xl space-y-2.5">
                                <div className="flex justify-between items-center border-b border-indigo-500/20 pb-2 flex-wrap gap-1">
                                  <div className="flex items-center gap-2">
                                    <Clock size={14} className="text-indigo-400" />
                                    <strong className="text-xs font-black text-white">{activePoint.label}</strong>
                                    <span className={`text-[9px] px-2 py-0.5 rounded-full font-black uppercase tracking-wider ${
                                      activePoint.isPast 
                                        ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30' 
                                        : 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                                    }`}>
                                      {activePoint.isPast ? '🔙 Pasado (Auditoría)' : '🔜 Futuro (Previsión)'}
                                    </span>
                                    <span className="text-[9px] bg-white/10 text-slate-300 px-2 py-0.5 rounded-full">
                                      {BEACHES[chartBeach]?.name || chartBeach.replace(/_/g, ' ')}
                                    </span>
                                  </div>

                                  {(() => {
                                    if (chartMetric !== 'waves') {
                                      return <span className="text-[9.5px] text-slate-400 font-medium">{chartMetric === 'temp' ? 'Comparativa térmica (ºC)' : 'Comparativa viento (kn)'}</span>;
                                    }
                                    const truthVal = activePoint.buoyWave !== null ? activePoint.buoyWave : activePoint.swimmerWave;
                                    if (truthVal === null) {
                                      return <span className="text-[9.5px] text-slate-400 font-medium">{activePoint.isPast ? 'Sin lectura de boya en hora' : 'Proyección a futuro'}</span>;
                                    }
                                    const acc = isForecastAccurate(activePoint.ourAppWave, truthVal);
                                    if (!acc) return null;
                                    return (
                                      <span className={`text-[9.5px] px-2.5 py-0.5 rounded-full font-black tracking-wide ${
                                        acc.isAccurate 
                                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40' 
                                          : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                      }`}>
                                        {acc.isAccurate ? `✅ ACIERTO TOTAL (±${acc.allowedMargin.toFixed(2)}m)` : `⚠️ DESVIADO (±${acc.allowedMargin.toFixed(2)}m)`}
                                      </span>
                                    );
                                  })()}
                                </div>

                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-left">
                                  {/* 1. Satélite */}
                                  <div className={`p-2 rounded-xl border transition-all ${chartLayers.satellite ? 'bg-orange-950/30 border-orange-500/30 text-white' : 'bg-white/5 border-white/5 opacity-40'}`}>
                                    <span className="text-[9px] font-bold text-orange-300 block uppercase">🟠 1. Satélite Bruto</span>
                                    <strong className="text-sm font-black text-white block mt-0.5">
                                      {chartMetric === 'waves' ? `${activePoint.rawSatWave} m` : chartMetric === 'temp' ? `${activePoint.satTemp} ºC` : `${activePoint.satWind} kn`}
                                    </strong>
                                    <span className="text-[8px] text-slate-400 block">Open-Meteo macro</span>
                                  </div>

                                  {/* 2. App */}
                                  <div className={`p-2 rounded-xl border transition-all ${chartLayers.app ? 'bg-purple-950/40 border-purple-500/40 text-white' : 'bg-white/5 border-white/5 opacity-40'}`}>
                                    <span className="text-[9px] font-bold text-purple-300 block uppercase">🟣 2. Nuestra App</span>
                                    <strong className="text-sm font-black text-purple-200 block mt-0.5">
                                      {chartMetric === 'waves' ? `${activePoint.ourAppWave} m` : chartMetric === 'temp' ? `${activePoint.ourAppTemp} ºC` : `${activePoint.ourAppWind} kn`}
                                    </strong>
                                    <span className="text-[8px] text-purple-300/80 block">Calibrada en orilla (10 sec.)</span>
                                  </div>

                                  {/* 3. Boya Real */}
                                  <div className={`p-2 rounded-xl border transition-all ${chartLayers.buoy ? 'bg-blue-950/40 border-blue-500/40 text-white' : 'bg-white/5 border-white/5 opacity-40'}`}>
                                    <span className="text-[9px] font-bold text-blue-300 block uppercase">🔵 3. Boya Real</span>
                                    <strong className="text-sm font-black text-blue-200 block mt-0.5">
                                      {chartMetric === 'waves'
                                        ? (activePoint.buoyWave !== null ? `${activePoint.buoyWave} m` : (activePoint.isPast ? '— m' : 'No aplica (Futuro)'))
                                        : chartMetric === 'temp'
                                          ? (activePoint.buoyTemp !== null ? `${activePoint.buoyTemp} ºC` : (activePoint.isPast ? '— ºC' : 'No aplica (Futuro)'))
                                          : (activePoint.buoyWind !== null ? `${activePoint.buoyWind} kn` : (activePoint.isPast ? '— kn' : 'No aplica (Futuro)'))}
                                    </strong>
                                    <span className="text-[8px] text-blue-300/80 block">Puertos del Estado 1514</span>
                                  </div>

                                  {/* 4. Nadador */}
                                  <div className={`p-2 rounded-xl border transition-all ${chartLayers.swimmers ? 'bg-emerald-950/40 border-emerald-500/40 text-white' : 'bg-white/5 border-white/5 opacity-40'}`}>
                                    <span className="text-[9px] font-bold text-emerald-300 block uppercase">🟢 4. Nadador / Admin</span>
                                    <strong className="text-sm font-black text-emerald-200 block mt-0.5">
                                      {activePoint.swimmerWave !== null ? `${activePoint.swimmerWave} m` : 'Sin reporte'}
                                    </strong>
                                    <span className="text-[8px] text-emerald-300/80 block truncate">
                                      {activePoint.swimmerWave !== null ? activePoint.swimmerName : 'A pie de arena'}
                                    </span>
                                  </div>
                                </div>

                                {/* Observaciones del Nadador si existen en esa hora */}
                                {activePoint.swimmerNotes && (
                                  <div className="bg-emerald-950/30 border border-emerald-500/30 rounded-xl p-2 text-left">
                                    <span className="text-[9px] font-black text-emerald-400 uppercase tracking-wide flex items-center gap-1">
                                      🏊 Observación de {activePoint.swimmerName}:
                                    </span>
                                    <p className="text-[10.5px] text-emerald-100 italic mt-0.5 font-medium leading-relaxed">
                                      "{activePoint.swimmerNotes}"
                                    </p>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* 4 TARJETAS DE KPIS Y RESUMEN ESTADÍSTICO */}
                            {(() => {
                              const triangulated = chartPoints.filter(p => p.buoyWave !== null);
                              const count = triangulated.length;
                              
                              let avgSatError = 0;
                              let avgOurAppError = 0;
                              let avgSesgoRatio = null;

                              if (count > 0) {
                                const satErrSum = triangulated.reduce((acc, p) => acc + Math.abs(p.rawSatWave - p.buoyWave), 0);
                                const ourErrSum = triangulated.reduce((acc, p) => acc + Math.abs(p.ourAppWave - p.buoyWave), 0);
                                const sesgoSum = triangulated.reduce((acc, p) => acc + (p.buoyWave / (p.rawSatWave || 1)), 0);

                                avgSatError = satErrSum / count;
                                avgOurAppError = ourErrSum / count;
                                avgSesgoRatio = (sesgoSum / count).toFixed(2);
                              }

                              const improvementPercent = (count > 0 && avgSatError > 0)
                                ? Math.round(((avgSatError - avgOurAppError) / avgSatError) * 100)
                                : null;

                              return (
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-left">
                                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                                    <span className="text-[8.5px] font-bold text-slate-500 uppercase block">🎯 Precisión vs Satélite</span>
                                    <strong className={`text-sm font-black block mt-0.5 ${improvementPercent === null ? 'text-slate-500' : improvementPercent >= 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                                      {improvementPercent !== null
                                        ? `${improvementPercent >= 0 ? '+' : ''}${improvementPercent}% (${count}h)`
                                        : 'Sin datos boya'}
                                    </strong>
                                    <span className="text-[8px] text-slate-500 block">
                                      {count > 0 ? `MAE App ${avgOurAppError.toFixed(2)}m vs Sat ${avgSatError.toFixed(2)}m` : 'Requiere lecturas reales 1514'}
                                    </span>
                                  </div>

                                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                                    <span className="text-[8.5px] font-bold text-slate-500 uppercase block">📐 Relación Boya/Sat</span>
                                    <strong className="text-sm font-black text-indigo-700 block mt-0.5">
                                      {avgSesgoRatio !== null ? `${avgSesgoRatio}x` : '—'}
                                    </strong>
                                    <span className="text-[8px] text-slate-500 block">Sesgo real Boya / Satélite</span>
                                  </div>

                                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                                    <span className="text-[8.5px] font-bold text-slate-500 uppercase block">🏊 Balizas Comunitarias</span>
                                    <strong className="text-sm font-black text-blue-700 block mt-0.5">
                                      {chartPoints.filter(p => p.swimmerWave !== null).length} reportes
                                    </strong>
                                    <span className="text-[8px] text-slate-500 block">Validación en orilla</span>
                                  </div>

                                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                                    <span className="text-[8.5px] font-bold text-slate-500 uppercase block">⏱️ Línea Temporal</span>
                                    <strong className="text-sm font-black text-slate-800 block mt-0.5">
                                      {pastHours + futureHours}h ({chartPoints.length} pts)
                                    </strong>
                                    <span className="text-[8px] text-slate-500 block">{rangeCfg.labelDesc}</span>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })()}
                    </div>
                  )}



                  {/* PESTAÑA: ANÁLISIS CRUZADO CUÁDRUPLE POR HORA Y AUDITORÍA INTEGRADA (HITO 49) */}
                  {adminTab === 'cross_analysis' && (
                    <div className="text-left space-y-4 animate-in fade-in duration-300">
                      {/* Cabecera y Controles */}
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-200 pb-3">
                        <div>
                          <h4 className="text-xs font-black uppercase text-indigo-800 tracking-wider flex items-center gap-1.5">
                            <Activity size={16} className="text-indigo-600" />
                            <span>Análisis Cruzado y Auditoría de Reportes</span>
                          </h4>
                          <p className="text-[10px] text-slate-500 font-medium mt-0.5">
                            Cruce síncrono oficial: Satélite ECMWF • Motor 10 Sectores App • Boya 1514 • Nadadores Reales
                          </p>
                        </div>

                        {/* Selector de Rango de Fechas */}
                        <div className="flex bg-slate-100 p-0.5 rounded-xl gap-0.5 self-stretch sm:self-auto flex-wrap">
                          {[
                            { id: 'today',     label: 'Hoy' },
                            { id: 'yesterday', label: 'Ayer' },
                            { id: 'last_3d',   label: '3 Días' },
                            { id: 'last_7d',   label: '7 Días' },
                            { id: 'all',       label: 'Todo' }
                          ].map(d => (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => setCrossDateFilter(d.id)}
                              className={`flex-1 sm:flex-none px-2.5 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                                crossDateFilter === d.id ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {d.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Selectores de Playa, Métrica y Filtros Rápidos */}
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        {/* Selector de Playa */}
                        <div className="sm:col-span-5 bg-slate-50 p-2.5 rounded-xl border border-slate-200/80">
                          <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">
                            Playa de Análisis
                          </label>
                          <select
                            value={crossBeach}
                            onChange={(e) => setCrossBeach(e.target.value)}
                            className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-800 outline-none focus:border-indigo-500 cursor-pointer"
                          >
                            <option value="misericordia">La Misericordia (Málaga)</option>
                            <option value="malagueta">La Malagueta (Málaga)</option>
                            <option value="pedregalejo">Pedregalejo (Málaga)</option>
                            <option value="los_alamos">Los Álamos (Torremolinos)</option>
                            <option value="bajondillo">El Bajondillo (Torremolinos)</option>
                            <option value="cala_del_moral">La Cala del Moral</option>
                            <option value="rincon_victoria">Rincón de la Victoria</option>
                          </select>
                        </div>

                        {/* Selector de Métrica */}
                        <div className="sm:col-span-4 bg-slate-50 p-2.5 rounded-xl border border-slate-200/80">
                          <label className="block text-[9px] font-black text-slate-500 uppercase mb-1">
                            Variable Oceanográfica
                          </label>
                          <div className="grid grid-cols-3 gap-1">
                            <button
                              type="button"
                              onClick={() => setCrossMetric('waves')}
                              className={`py-1.5 px-1 rounded-lg text-[10px] font-extrabold transition-all text-center flex items-center justify-center gap-0.5 cursor-pointer ${
                                crossMetric === 'waves' ? 'bg-indigo-600 text-white shadow-xs' : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                              }`}
                            >
                              🌊 Oleaje
                            </button>
                            <button
                              type="button"
                              onClick={() => setCrossMetric('temp')}
                              className={`py-1.5 px-1 rounded-lg text-[10px] font-extrabold transition-all text-center flex items-center justify-center gap-0.5 cursor-pointer ${
                                crossMetric === 'temp' ? 'bg-blue-600 text-white shadow-xs' : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                              }`}
                            >
                              🌡️ Agua
                            </button>
                            <button
                              type="button"
                              onClick={() => setCrossMetric('wind')}
                              className={`py-1.5 px-1 rounded-lg text-[10px] font-extrabold transition-all text-center flex items-center justify-center gap-0.5 cursor-pointer ${
                                crossMetric === 'wind' ? 'bg-cyan-600 text-white shadow-xs' : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                              }`}
                            >
                              💨 Viento
                            </button>
                          </div>
                        </div>

                        {/* Filtros Rápidos (Toggles) */}
                        <div className="sm:col-span-3 bg-slate-50 p-2.5 rounded-xl border border-slate-200/80 flex flex-col justify-center gap-1.5">
                          <label className="flex items-center gap-2 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={crossOnlyWithReports}
                              onChange={(e) => setCrossOnlyWithReports(e.target.checked)}
                              className="rounded text-indigo-600 focus:ring-indigo-500 w-3.5 h-3.5 cursor-pointer"
                            />
                            <span className="text-[10px] font-bold text-slate-700">Solo con Nadadores 🟢</span>
                          </label>
                          <label className="flex items-center gap-2 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={crossOnlyAnomalies}
                              onChange={(e) => setCrossOnlyAnomalies(e.target.checked)}
                              className="rounded text-amber-600 focus:ring-amber-500 w-3.5 h-3.5 cursor-pointer"
                            />
                            <span className="text-[10px] font-bold text-slate-700">Solo Anomalías / Desvíos ⚠️</span>
                          </label>
                        </div>
                      </div>

                      {/* PROCESAMIENTO Y CRUCE CON MOTOR OFICIAL DE 10 SECTORES (HITO 49) */}
                      {(() => {
                        const nowTs = Date.now();
                        const nowDate = new Date();

                        // 1. Delimitar ventana temporal estrictamente histórica según crossDateFilter (Cero horas a futuro)
                        let startTs = 0;
                        let endTs = nowTs;

                        const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
                        if (crossDateFilter === 'today') {
                          startTs = startOfToday;
                          endTs = nowTs;
                        } else if (crossDateFilter === 'yesterday') {
                          startTs = startOfToday - 86400000;
                          endTs = startOfToday - 1;
                        } else if (crossDateFilter === 'last_3d') {
                          startTs = startOfToday - 2 * 86400000;
                          endTs = nowTs;
                        } else if (crossDateFilter === 'last_7d') {
                          startTs = startOfToday - 6 * 86400000;
                          endTs = nowTs;
                        } else {
                          startTs = startOfToday - 14 * 86400000;
                          endTs = nowTs;
                        }

                        // 2. Filtrar logs de calibración y reportes de nadadores (excluye FactorConfig, alertas y filas sin playa)
                        const relevantLogs = calibrationHistory.filter(l => {
                          const rt = getRecordType(l);
                          if (rt === 'system_factor' || rt === 'admin_alert') return false;
                          const orig = String(l.origenDato || '').trim();
                          if (orig.includes('Copernicus') || orig.includes('[ALERTA_OFICIAL]')) return false;
                          const bNorm = String(l.playa || '').toLowerCase().replace(/_/g, '').replace(/ /g, '');
                          const targetNorm = crossBeach.replace(/_/g, '').replace(/ /g, '');
                          if (!bNorm || (!bNorm.includes(targetNorm) && !targetNorm.includes(bNorm))) return false;
                          return true;
                        });

                        // 3. Generar ranuras horarias completas para la ventana
                        const dayStepMs = 86400000;
                        const firstDayTs = new Date(new Date(startTs).getFullYear(), new Date(startTs).getMonth(), new Date(startTs).getDate()).getTime();
                        const lastDayTs = new Date(new Date(endTs).getFullYear(), new Date(endTs).getMonth(), new Date(endTs).getDate()).getTime();

                        let crossHourlyRows = [];

                        for (let curDay = firstDayTs; curDay <= lastDayTs; curDay += dayStepMs) {
                          const dObj = new Date(curDay);
                          const dStr = getIsoDateString(dObj);
                          const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
                          const dayLabel = `${dayNames[dObj.getDay()]} ${dObj.getDate()}/${dObj.getMonth() + 1}`;

                          for (let h = 0; h < 24; h++) {
                            const hClean = `${String(h).padStart(2, '0')}:00`;
                            const slotIso = `${dStr}T${hClean}`;
                            const slotTs = new Date(`${dStr}T${hClean}:00`).getTime();

                            if (slotTs < startTs || slotTs > endTs) continue;

                            // A. Previsión Satélite (Marino en rawMarineData + Viento/Aire reales en rawWeatherData)
                            let satWave = null;
                            let satTemp = null;
                            let satAirTemp = null;
                            let satWind = null;
                            let satWaveDir = null;
                            let satWindDir = null;

                            if (rawMarineData && rawMarineData.hourly && Array.isArray(rawMarineData.hourly.time)) {
                              const mIdx = rawMarineData.hourly.time.indexOf(slotIso);
                              if (mIdx !== -1) {
                                const rawWaveM = rawMarineData.hourly.wave_height?.[mIdx];
                                if (rawWaveM !== undefined && rawWaveM !== null && !isNaN(Number(rawWaveM))) {
                                  satWave = parseFloat(Number(rawWaveM).toFixed(2));
                                }
                                const rawSstM = rawMarineData.hourly.sea_surface_temperature?.[mIdx];
                                if (rawSstM !== undefined && rawSstM !== null && !isNaN(Number(rawSstM))) {
                                  satTemp = parseFloat(Number(rawSstM).toFixed(1));
                                }
                                if (rawMarineData.hourly.wave_direction?.[mIdx] !== undefined && rawMarineData.hourly.wave_direction?.[mIdx] !== null) {
                                  satWaveDir = Number(rawMarineData.hourly.wave_direction[mIdx]);
                                }
                              }
                            }

                            if (rawWeatherData && rawWeatherData.hourly && Array.isArray(rawWeatherData.hourly.time)) {
                              const wIdx = rawWeatherData.hourly.time.indexOf(slotIso);
                              if (wIdx !== -1) {
                                const rawWindKmh = rawWeatherData.hourly.wind_speed_10m?.[wIdx];
                                if (rawWindKmh !== undefined && rawWindKmh !== null && !isNaN(Number(rawWindKmh))) {
                                  satWind = parseFloat((Number(rawWindKmh) / 1.852).toFixed(1));
                                }
                                const rawWDir = rawWeatherData.hourly.wind_direction_10m?.[wIdx];
                                if (rawWDir !== undefined && rawWDir !== null && !isNaN(Number(rawWDir))) {
                                  satWindDir = Number(rawWDir);
                                }
                                const rawTAir = rawWeatherData.hourly.temperature_2m?.[wIdx];
                                if (rawTAir !== undefined && rawTAir !== null && !isNaN(Number(rawTAir))) {
                                  satAirTemp = Number(rawTAir);
                                }
                              }
                            }

                            // B. Boya Real 1514 (Málaga) y Estación Meteo 4505 (Dique Levante)
                            let buoyWave = null;
                            let buoyTp = null;
                            let buoyTemp = null;
                            let buoyWind = null;
                            let buoyWindDir = null;
                            let buoySource = null;

                            const matchedHourly = boyaRealHourlyHistory.find(b => {
                              if (b.iso) {
                                const bTs = new Date(b.iso).getTime();
                                if (!isNaN(bTs) && Math.abs(bTs - slotTs) <= 45 * 60 * 1000) return true;
                              }
                              if (b.fechaHora) {
                                const cleanFh = String(b.fechaHora).trim().replace(' ', 'T');
                                const bTs = new Date(cleanFh.length === 16 ? `${cleanFh}:00` : cleanFh).getTime();
                                if (!isNaN(bTs) && Math.abs(bTs - slotTs) <= 45 * 60 * 1000) return true;
                              }
                              if (b.fecha && b.hora) {
                                const cleanH = cleanHourString(b.hora);
                                const bTs = new Date(`${b.fecha}T${cleanH}:00`).getTime();
                                if (!isNaN(bTs) && Math.abs(bTs - slotTs) <= 45 * 60 * 1000) return true;
                              }
                              return false;
                            });

                            if (matchedHourly) {
                              if (matchedHourly.altura !== null && !isNaN(matchedHourly.altura)) buoyWave = parseBoyaNum(matchedHourly.altura, 0.01, 2.5);
                              if (matchedHourly.periodo !== null && !isNaN(matchedHourly.periodo)) buoyTp = parseBoyaNum(matchedHourly.periodo, 1.0, 20.0);
                              if (matchedHourly.tempAgua !== null && !isNaN(matchedHourly.tempAgua)) buoyTemp = parseBoyaNum(matchedHourly.tempAgua, 10, 35);
                              if (matchedHourly.vientoKnots !== null && !isNaN(matchedHourly.vientoKnots)) buoyWind = parseBoyaNum(matchedHourly.vientoKnots, 0, 60);
                              const rawBWindDir = matchedHourly.dirViento ?? matchedHourly.vientoDir;
                              if (rawBWindDir !== undefined && rawBWindDir !== null && rawBWindDir !== '') buoyWindDir = rawBWindDir;
                              buoySource = 'Boya 1514 (Oficial)';
                            }

                            // Fallback de boya en logs históricos
                            let matchedLog = null;
                            if (buoyWave === null) {
                              matchedLog = relevantLogs.find(l => {
                                const lTs = parseLogTimestamp(l);
                                return Math.abs(lTs - slotTs) <= 45 * 60 * 1000;
                              });
                              if (matchedLog) {
                                const buoyInfo = getBuoyReadingForLog(matchedLog);
                                buoyWave = parseBoyaNum(buoyInfo.height || matchedLog.boyaAltura, 0.01, 2.5);
                                if (buoyTemp === null) buoyTemp = parseBoyaNum(matchedLog.boyaTemp, 10, 35);
                                if (buoyWind === null) buoyWind = parseBoyaNum(matchedLog.boyaVientoKnots || matchedLog.boyaViento, 0, 60);
                                buoySource = 'Log Sheets';
                              }
                            }

                            // C. Previsión Calibrada con el Motor Oficial de 10 Sectores (usando viento y tempAire reales)
                            const waveDirForCalc = (satWaveDir !== null && satWaveDir !== undefined) ? satWaveDir : (matchedLog ? (matchedLog.boyaVientoDir || matchedLog.appVientoDir) : 110);
                            const windDirForCalc = (satWindDir !== null && satWindDir !== undefined) ? satWindDir : waveDirForCalc;
                            const windKnotsForCalc = buoyWind !== null ? buoyWind : (satWind !== null ? satWind : 6.5);
                            const tempForCalc = satAirTemp !== null ? satAirTemp : 22;

                            const hourSectorKey = getSectorKeyForHour(crossBeach, waveDirForCalc, windDirForCalc, windKnotsForCalc, tempForCalc);
                            const hourScaleFactor = getBoyaScaleFactor(crossBeach, waveDirForCalc, windDirForCalc, windKnotsForCalc, tempForCalc);
                            const hourSectorLabel = hourSectorKey.replace(/_/g, ' ');

                            let appWave = satWave !== null 
                              ? parseFloat((satWave * hourScaleFactor).toFixed(2)) 
                              : (matchedLog && matchedLog.appOlas ? parseFloat(matchedLog.appOlas) : null);
                            let appTemp = satTemp;
                            let appWind = satWind;

                            // D. Observación Real de Nadadores (Orilla) — excluyendo telemetría solo boya y cambios de factor
                            let swWave = null;
                            let swName = null;
                            let swNotes = null;
                            let swMedusas = null;
                            let swAgua = null;
                            let swLogId = null;
                            let isSwDiscarded = false;

                            const swLogs = relevantLogs.filter(l => {
                              const rt = getRecordType(l);
                              const isSw = rt === 'swimmer_report' || rt === 'swimmer_msg' || rt === 'admin_report';
                              if (!isSw) return false;
                              const lTs = parseLogTimestamp(l);
                              return Math.abs(lTs - slotTs) <= 45 * 60 * 1000;
                            });

                            const swEntries = swLogs.map((sItem) => {
                              const sId = String(sItem.idRegistro || sItem.timestamp || sItem.horaNado || sItem.fechaHora || slotIso);
                              const sDisc = discardedReportIds.includes(sId) || String(sItem.auditStatus || sItem.origenDato || sItem.notas || '').toUpperCase().includes("DESCARTADO");
                              const rawW = sItem.realOlas || sItem.orillaOlaNadador;
                              const wVal = rawW ? swimmerScaleToMeters(rawW) : null;
                              const sens = String(sItem.sensaciones || '');
                              const parsedDet = parseSwimmerSensaciones(sens);
                              let nameVal = 'Nadador';
                              if (parsedDet.nombre && parsedDet.nombre !== 'Anónimo') {
                                nameVal = parsedDet.nombre;
                              } else if (String(sItem.origenDato || '').includes('Admin')) {
                                nameVal = 'Admin';
                              }
                              return {
                                swLogId: sId,
                                isSwDiscarded: sDisc,
                                swWave: wVal,
                                swName: nameVal,
                                swNotes: parsedDet.comentario || sens,
                                swMedusas: parsedDet.medusas || null,
                                swAgua: parsedDet.agua || null
                              };
                            });

                            const validWaveEntries = swEntries.filter(e => e.swWave !== null && !e.isSwDiscarded);
                            const anyWaveEntries = swEntries.filter(e => e.swWave !== null);
                            const primaryEntry = validWaveEntries[0] || anyWaveEntries[0] || swEntries[0] || null;

                            if (primaryEntry) {
                              swLogId = primaryEntry.swLogId;
                              isSwDiscarded = validWaveEntries.length === 0 && anyWaveEntries.length > 0 && primaryEntry.isSwDiscarded;
                              if (validWaveEntries.length > 0) {
                                const avgW = validWaveEntries.reduce((acc, e) => acc + e.swWave, 0) / validWaveEntries.length;
                                swWave = parseFloat(avgW.toFixed(2));
                              } else if (anyWaveEntries.length > 0) {
                                swWave = primaryEntry.swWave;
                              }
                              swName = primaryEntry.swName;
                              swNotes = primaryEntry.swNotes;
                              swMedusas = primaryEntry.swMedusas;
                              swAgua = primaryEntry.swAgua;
                            }

                            // E. Cálculo de Desvíos, Factor Real y Filas de Oro (Excluyendo Descartados)
                            const devSatBuoy = (satWave !== null && buoyWave !== null) ? parseFloat((satWave - buoyWave).toFixed(2)) : null;
                            const devAppSwimmer = (appWave !== null && swWave !== null && !isSwDiscarded) 
                              ? parseFloat((appWave - swWave).toFixed(2)) 
                              : null;

                            // Factor Real Observado: Swimmer / Buoy (solo si el nado no está descartado)
                            const realEmpiricalFactor = (swWave !== null && buoyWave !== null && buoyWave > 0 && !isSwDiscarded)
                              ? parseFloat((swWave / buoyWave).toFixed(2))
                              : null;

                            const isGoldRow = swWave !== null && buoyWave !== null && !isSwDiscarded;

                            // Criterio de Anomalía
                            let anomalyStatus = 'normal';
                            const absDevSatBuoy = devSatBuoy !== null ? Math.abs(devSatBuoy) : 0;
                            const absDevAppSwimmer = devAppSwimmer !== null ? Math.abs(devAppSwimmer) : 0;

                            if (isSwDiscarded) {
                              anomalyStatus = 'discarded';
                            } else if (absDevSatBuoy >= 0.35 || absDevAppSwimmer >= 0.30) {
                              anomalyStatus = 'critical';
                            } else if (absDevSatBuoy >= 0.18 || absDevAppSwimmer >= 0.15) {
                              anomalyStatus = 'warning';
                            } else if (buoyWave === null && swWave === null) {
                              anomalyStatus = 'no_data';
                            }

                            crossHourlyRows.push({
                              id: `cross-${slotIso}`,
                              slotIso,
                              slotTs,
                              isPast: slotTs <= nowTs,
                              dayLabel,
                              dStr,
                              hClean,
                              satWave,
                              satTemp,
                              satWind,
                              buoyWave,
                              buoyTp,
                              buoyTemp,
                              buoyWind,
                              buoyWindDir,
                              buoySource,
                              appWave,
                              appTemp,
                              appWind,
                              hourScaleFactor,
                              hourSectorLabel,
                              swWave,
                              swName,
                              swNotes,
                              swMedusas,
                              swAgua,
                              swLogId,
                              swEntries,
                              isSwDiscarded,
                              isGoldRow,
                              devSatBuoy,
                              devAppSwimmer,
                              realEmpiricalFactor,
                              anomalyStatus,
                              hasSwimmer: swWave !== null || swEntries.length > 0,
                              hasBuoy: buoyWave !== null,
                              hasAnomaly: anomalyStatus === 'warning' || anomalyStatus === 'critical'
                            });
                          }
                        }

                        // Ordenar cronológicamente (lo más reciente arriba para auditoría inmediata)
                        crossHourlyRows.sort((a, b) => b.slotTs - a.slotTs);

                        // Aplicar filtros activos
                        let filteredRows = crossHourlyRows;
                        if (crossOnlyWithReports) {
                          filteredRows = filteredRows.filter(r => r.hasSwimmer);
                        }
                        if (crossOnlyAnomalies) {
                          filteredRows = filteredRows.filter(r => r.hasAnomaly);
                        }

                        // Métricas estadísticas agregadas (Excluyendo reportes descartados por error humano)
                        const rowsWithSatBuoy = crossHourlyRows.filter(r => r.devSatBuoy !== null);
                        const rowsWithValidAppSwimmer = crossHourlyRows.filter(r => r.devAppSwimmer !== null && !r.isSwDiscarded);
                        const rowsWithRealFactor = crossHourlyRows.filter(r => r.realEmpiricalFactor !== null && !r.isSwDiscarded);
                        const totalDiscarded = crossHourlyRows.filter(r => r.isSwDiscarded).length;

                        const maeSatBuoy = rowsWithSatBuoy.length > 0
                          ? (rowsWithSatBuoy.reduce((acc, r) => acc + Math.abs(r.devSatBuoy), 0) / rowsWithSatBuoy.length).toFixed(2)
                          : null;
                        const biasSatBuoy = rowsWithSatBuoy.length > 0
                          ? (rowsWithSatBuoy.reduce((acc, r) => acc + r.devSatBuoy, 0) / rowsWithSatBuoy.length).toFixed(2)
                          : null;

                        const maeAppSwimmer = rowsWithValidAppSwimmer.length > 0
                          ? (rowsWithValidAppSwimmer.reduce((acc, r) => acc + Math.abs(r.devAppSwimmer), 0) / rowsWithValidAppSwimmer.length).toFixed(2)
                          : null;
                        const biasAppSwimmer = rowsWithValidAppSwimmer.length > 0
                          ? (rowsWithValidAppSwimmer.reduce((acc, r) => acc + r.devAppSwimmer, 0) / rowsWithValidAppSwimmer.length).toFixed(2)
                          : null;

                        const accurateSwimmerCount = rowsWithValidAppSwimmer.filter(r => Math.abs(r.devAppSwimmer) <= 0.12).length;
                        const swimmerAccuracyPct = rowsWithValidAppSwimmer.length > 0
                          ? Math.round((accurateSwimmerCount / rowsWithValidAppSwimmer.length) * 100)
                          : null;

                        const avgEmpiricalFactor = rowsWithRealFactor.length > 0
                          ? (rowsWithRealFactor.reduce((acc, r) => acc + r.realEmpiricalFactor, 0) / rowsWithRealFactor.length).toFixed(2)
                          : null;

                        // Factor real medio aplicado por el motor en las horas con reporte válido (o fallback del sector Levante en Sheets)
                        const activeSectorDef = cloudConfigSectores && cloudConfigSectores[crossBeach]?.sectors;
                        const fallbackLevanteFactor = Number(findCloudSectorById(activeSectorDef, 'levante')?.factor_suave) || 0.70;
                        const officialActiveFactor = rowsWithValidAppSwimmer.length > 0
                          ? Number((rowsWithValidAppSwimmer.reduce((acc, r) => acc + (Number(r.hourScaleFactor) || fallbackLevanteFactor), 0) / rowsWithValidAppSwimmer.length).toFixed(2))
                          : fallbackLevanteFactor;

                        return (
                          <div className="space-y-4">
                            {/* 4 TARJETAS DE SÍNTESIS ESTADÍSTICA Y DIAGNÓSTICO ALGORÍTMICO */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                              {/* Tarjeta 1: Cobertura Temporal */}
                              <div className="bg-white p-3 rounded-2xl border border-slate-200/90 shadow-2xs space-y-1">
                                <span className="text-[9px] font-black text-slate-400 uppercase tracking-wide block">
                                  Cobertura de Muestras
                                </span>
                                <div className="flex items-baseline gap-1.5">
                                  <span className="text-xl font-black text-slate-800">{crossHourlyRows.length}h</span>
                                  <span className="text-[10px] text-slate-500 font-bold">horas en ventana</span>
                                </div>
                                <div className="text-[9.5px] text-slate-500 font-semibold flex items-center justify-between pt-1 border-t border-slate-100">
                                  <span>Boya: <b>{rowsWithSatBuoy.length}h</b></span>
                                  <span>Nados: <b>{rowsWithValidAppSwimmer.length}h</b></span>
                                  {totalDiscarded > 0 && (
                                    <span className="text-amber-600">Omitidos: <b>{totalDiscarded}</b></span>
                                  )}
                                </div>
                              </div>

                              {/* Tarjeta 2: Mar Abierto (Satélite vs Boya 1514) */}
                              <div className="bg-white p-3 rounded-2xl border border-slate-200/90 shadow-2xs space-y-1">
                                <span className="text-[9px] font-black text-indigo-500 uppercase tracking-wide block">
                                  Satélite vs Boya (Mar Abierto)
                                </span>
                                <div className="flex items-baseline gap-1.5">
                                  <span className="text-xl font-black text-indigo-700">
                                    {maeSatBuoy !== null ? `±${maeSatBuoy}m` : 'Sin datos'}
                                  </span>
                                  <span className="text-[9.5px] text-slate-500 font-bold">MAE</span>
                                </div>
                                <div className="text-[9.5px] text-slate-500 font-semibold pt-1 border-t border-slate-100">
                                  Sesgo: {biasSatBuoy !== null ? (
                                    <b className={parseFloat(biasSatBuoy) > 0 ? 'text-amber-600' : 'text-blue-600'}>
                                      {parseFloat(biasSatBuoy) > 0 ? `+${biasSatBuoy}m (Sobrestima)` : `${biasSatBuoy}m (Subestima)`}
                                    </b>
                                  ) : '—'}
                                </div>
                              </div>

                              {/* Tarjeta 3: Orilla Costera (App vs Nadadores Válidos) */}
                              <div className="bg-white p-3 rounded-2xl border border-slate-200/90 shadow-2xs space-y-1">
                                <div className="flex items-center justify-between">
                                  <span className="text-[9px] font-black text-emerald-600 uppercase tracking-wide block">
                                    App vs Nadador (Orilla)
                                  </span>
                                  {swimmerAccuracyPct !== null && (
                                    <span className="text-[9px] font-black bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded-full">
                                      {swimmerAccuracyPct}% acierto
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-baseline gap-1.5">
                                  <span className="text-xl font-black text-emerald-700">
                                    {maeAppSwimmer !== null ? `±${maeAppSwimmer}m` : 'Sin datos'}
                                  </span>
                                  <span className="text-[9.5px] text-slate-500 font-bold">MAE</span>
                                </div>
                                <div className="text-[9.5px] text-slate-500 font-semibold pt-1 border-t border-slate-100">
                                  Sesgo: {biasAppSwimmer !== null ? (
                                    <b className={parseFloat(biasAppSwimmer) > 0 ? 'text-amber-600' : 'text-emerald-600'}>
                                      {parseFloat(biasAppSwimmer) > 0 ? `+${biasAppSwimmer}m (App alta)` : `${biasAppSwimmer}m (App conservadora)`}
                                    </b>
                                  ) : '—'}
                                </div>
                              </div>

                              {/* Tarjeta 4: Factor Real Observado vs Factor Activo de Sheets */}
                              <div className="bg-white p-3 rounded-2xl border border-slate-200/90 shadow-2xs space-y-1">
                                <span className="text-[9px] font-black text-purple-600 uppercase tracking-wide block">
                                  Ajuste de Algoritmo (Motor Oficial)
                                </span>
                                <div className="flex items-baseline gap-1.5">
                                  <span className="text-xl font-black text-purple-700">
                                    {avgEmpiricalFactor !== null ? `F = ${avgEmpiricalFactor}` : `Activo: ${officialActiveFactor}x`}
                                  </span>
                                  <span className="text-[9px] text-slate-400 font-bold">Factor Real</span>
                                </div>
                                <div className="text-[9.5px] text-slate-500 font-semibold pt-1 border-t border-slate-100 flex items-center justify-between">
                                  <span>Motor: <b>{officialActiveFactor}x</b></span>
                                  {avgEmpiricalFactor !== null && Math.abs(parseFloat(avgEmpiricalFactor) - officialActiveFactor) <= 0.05 ? (
                                    <span className="text-[9px] font-black text-emerald-600 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                      ✓ En tolerancia (±0.05)
                                    </span>
                                  ) : avgEmpiricalFactor !== null ? (
                                    <button
                                      type="button"
                                      onClick={() => setAdminTab('factors')}
                                      className="text-[9px] font-black text-amber-600 hover:text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded cursor-pointer"
                                    >
                                      Ajustar en Factores →
                                    </button>
                                  ) : (
                                    <span className="text-[9px] font-bold text-slate-400">En Tolerancia</span>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* BANNER DE AUDITORÍA CON SINTAXIS LIMPIA (HITO 49) */}
                            <div className="bg-indigo-50/70 border border-indigo-200/80 rounded-2xl p-3 text-xs text-indigo-900 space-y-1.5">
                              <div className="flex items-center justify-between flex-wrap gap-2">
                                <span className="font-extrabold flex items-center gap-1.5">
                                  <AlertCircle size={14} className="text-indigo-600" />
                                  <span>Auditoría de Anomalías y Descarte de Errores Humanos</span>
                                </span>
                                <span className="text-[9.5px] bg-white border border-indigo-200 px-2 py-0.5 rounded-full font-bold text-indigo-700">
                                  {crossHourlyRows.filter(r => r.hasAnomaly).length} horas con desvío detectadas
                                </span>
                              </div>
                              <p className="text-[10px] text-indigo-800/80 leading-relaxed">
                                <b>Criterio de clasificación:</b> 🔴 <b>Crítica:</b> Desvío ≥ 0.35 m en mar abierto o ≥ 0.30 m en orilla. 🟡 <b>Desvío Moderado:</b> Desvío entre 0.18 m y 0.35 m. ✨ <b>Filas de Oro:</b> Coincidencia síncrona Boya + Nadador.
                                Si un nadador comete un fallo humano al reportar (ej. indica mar plato en el texto pero marca ola alta por descuido), puedes pulsar <b>🗑️</b> para excluirlo de la calibración sin borrar el historial.
                              </p>
                            </div>

                            {/* TABLA HORARIA SINCRONIZADA CON COLUMNA STICKY Y FRENTE B */}
                            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
                              <div className="overflow-x-auto max-h-[560px]">
                                <table className="w-full text-left border-collapse text-[11px]">
                                  <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-20 text-[9.5px] font-black text-slate-500 uppercase tracking-wider">
                                    <tr>
                                      <th className="py-2.5 px-3 sticky left-0 bg-slate-50 z-30 border-r border-slate-200 shadow-xs">Fecha / Hora</th>
                                      <th className="py-2.5 px-3 text-indigo-700">Satélite (ECMWF)</th>
                                      <th className="py-2.5 px-3 text-blue-700">Boya 1514 & Meteo</th>
                                      <th className="py-2.5 px-3 text-purple-700">Nuestra App (10 Sectores)</th>
                                      <th className="py-2.5 px-3 text-emerald-700">Nadador (Orilla)</th>
                                      <th className="py-2.5 px-3 text-center">Δ Sat-Boya</th>
                                      <th className="py-2.5 px-3 text-center">Δ App-Nadador</th>
                                      <th className="py-2.5 px-3 text-center">Factor Real</th>
                                      <th className="py-2.5 px-3 text-center">Estado</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100 font-medium">
                                    {filteredRows.length === 0 ? (
                                      <tr>
                                        <td colSpan={9} className="py-8 text-center text-slate-400 font-semibold">
                                          No se encontraron registros horarios con los filtros seleccionados.
                                        </td>
                                      </tr>
                                    ) : (
                                      filteredRows.map(row => (
                                        <tr 
                                          key={row.id}
                                          className={`hover:bg-slate-50/90 transition-colors ${
                                            row.isGoldRow ? 'bg-amber-50/40 border-l-4 border-amber-400' :
                                            row.anomalyStatus === 'critical' ? 'bg-red-50/30' : 
                                            row.anomalyStatus === 'warning' ? 'bg-amber-50/20' : ''
                                          }`}
                                        >
                                          {/* Columna Fecha / Hora (Sticky Left) */}
                                          <td className="py-2 px-3 whitespace-nowrap sticky left-0 bg-white z-10 border-r border-slate-200/80 shadow-xs">
                                            <div className="flex items-center gap-1.5">
                                              <div>
                                                <div className="font-bold text-slate-800">{row.hClean}</div>
                                                <div className="text-[9px] text-slate-400 font-semibold">{row.dayLabel}</div>
                                              </div>
                                              {row.isGoldRow && (
                                                <span className="text-[8px] bg-amber-100 text-amber-900 border border-amber-300 px-1 py-0.2 rounded font-black tracking-tight" title="Coincidencia síncrona Boya + Nadador">
                                                  ✨ ORO
                                                </span>
                                              )}
                                            </div>
                                          </td>

                                          {/* Satélite (ECMWF) */}
                                          <td className="py-2 px-3 whitespace-nowrap">
                                            {crossMetric === 'waves' ? (
                                              <div>
                                                <span className="font-bold text-slate-800">{row.satWave !== null ? `${row.satWave.toFixed(2)}m` : '—'}</span>
                                                <span className="text-[9px] text-slate-400 block font-normal">Mar Abierto</span>
                                              </div>
                                            ) : crossMetric === 'temp' ? (
                                              <span className="font-bold text-slate-800">{row.satTemp !== null ? `${row.satTemp.toFixed(1)}ºC` : '—'}</span>
                                            ) : (
                                              <span className="font-bold text-slate-800">{row.satWind !== null ? `${row.satWind.toFixed(1)}kn` : '—'}</span>
                                            )}
                                          </td>

                                          {/* Boya 1514 & Meteo */}
                                          <td className="py-2 px-3 whitespace-nowrap">
                                            {crossMetric === 'waves' ? (
                                              row.buoyWave !== null ? (
                                                <div>
                                                  <span className="font-bold text-blue-700">{row.buoyWave.toFixed(2)}m</span>
                                                  {row.buoyTp && <span className="text-[9px] text-slate-400 ml-1 font-normal">Tp:{row.buoyTp}s</span>}
                                                  <span className="text-[8.5px] text-blue-500 font-semibold block">{row.buoySource}</span>
                                                </div>
                                              ) : (
                                                <span className="text-slate-300 font-semibold italic text-[10px]">Sin boya</span>
                                              )
                                            ) : crossMetric === 'temp' ? (
                                              row.buoyTemp !== null ? (
                                                <span className="font-bold text-blue-700">{row.buoyTemp.toFixed(1)}ºC</span>
                                              ) : <span className="text-slate-300 italic text-[10px]">Sin boya</span>
                                            ) : (
                                              row.buoyWind !== null ? (
                                                <span className="font-bold text-blue-700">
                                                  {row.buoyWind.toFixed(1)}kn {row.buoyWindDir ? `(${row.buoyWindDir})` : ''}
                                                </span>
                                              ) : <span className="text-slate-300 italic text-[10px]">Sin estación</span>
                                            )}
                                          </td>

                                          {/* Nuestra App (Motor Oficial 10 Sectores) */}
                                          <td className="py-2 px-3 whitespace-nowrap">
                                            {crossMetric === 'waves' ? (
                                              row.appWave !== null ? (
                                                <div>
                                                  <span className="font-bold text-purple-700">{row.appWave.toFixed(2)}m</span>
                                                  <span className="text-[9px] text-slate-400 block font-normal capitalize">
                                                    F={row.hourScaleFactor} ({row.hourSectorLabel})
                                                  </span>
                                                </div>
                                              ) : '—'
                                            ) : crossMetric === 'temp' ? (
                                              <span className="font-bold text-purple-700">{row.appTemp !== null ? `${row.appTemp.toFixed(1)}ºC` : '—'}</span>
                                            ) : (
                                              <span className="font-bold text-purple-700">{row.appWind !== null ? `${row.appWind.toFixed(1)}kn` : '—'}</span>
                                            )}
                                          </td>

                                          {/* Nadador (Orilla) con soporte Multireporte + Frente B */}
                                          <td className="py-2 px-3">
                                            {row.swEntries && row.swEntries.length > 0 ? (
                                              <div className="space-y-1.5 max-w-[205px]">
                                                {row.swEntries.map((entry, eIdx) => (
                                                  <div key={entry.swLogId || eIdx} className={eIdx > 0 ? 'pt-1.5 border-t border-slate-100' : ''}>
                                                    <div className="flex items-center justify-between gap-1">
                                                      <div className="flex items-center gap-1 min-w-0">
                                                        {entry.swWave !== null ? (
                                                          <span className={`font-black ${entry.isSwDiscarded ? 'line-through text-slate-400' : 'text-emerald-700'}`}>
                                                            {entry.swWave.toFixed(2)}m
                                                          </span>
                                                        ) : (
                                                          <span className="text-[9px] font-bold text-indigo-600 bg-indigo-50 border border-indigo-200 px-1 py-0.2 rounded">
                                                            💬 Nota
                                                          </span>
                                                        )}
                                                        <span className="text-[9px] font-bold text-slate-500 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded-full truncate">
                                                          {entry.swName}
                                                        </span>
                                                      </div>
                                                      {entry.swWave !== null && (
                                                        <button
                                                          type="button"
                                                          onClick={() => toggleDiscardReport(entry.swLogId)}
                                                          title={entry.isSwDiscarded ? "Restaurar este reporte" : "Descartar reporte por error humano / outlier"}
                                                          className={`text-[9.5px] px-1.5 py-0.5 rounded cursor-pointer transition-all shrink-0 ${
                                                            entry.isSwDiscarded 
                                                              ? 'bg-amber-100 text-amber-800 hover:bg-amber-200 font-bold' 
                                                              : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                                                          }`}
                                                        >
                                                          {entry.isSwDiscarded ? '↩️ Restaurar' : '🗑️'}
                                                        </button>
                                                      )}
                                                    </div>

                                                    {entry.isSwDiscarded && (
                                                      <span className="inline-block text-[8px] font-black text-amber-700 bg-amber-50 border border-amber-200 px-1 py-0.2 rounded mt-0.5">
                                                        ⚠️ Omitido: Error Humano
                                                      </span>
                                                    )}

                                                    {entry.swNotes && !entry.isSwDiscarded && (
                                                      <div className="text-[9px] text-slate-500 italic truncate mt-0.5" title={entry.swNotes}>
                                                        "{entry.swNotes.replace(/\[.*?\]/g, '').trim()}"
                                                      </div>
                                                    )}
                                                    {(entry.swMedusas || entry.swAgua) && !entry.isSwDiscarded && entry.swMedusas !== '-' && (
                                                      <div className="text-[8px] text-slate-400 flex gap-1 mt-0.5">
                                                        {entry.swMedusas && <span>🪼 {entry.swMedusas}</span>}
                                                        {entry.swAgua && <span>💧 {entry.swAgua}</span>}
                                                      </div>
                                                    )}
                                                  </div>
                                                ))}
                                              </div>
                                            ) : (
                                              <span className="text-slate-300 font-semibold italic text-[10px]">Sin reporte</span>
                                            )}
                                          </td>

                                          {/* Δ Sat-Boya */}
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            {row.devSatBuoy !== null ? (
                                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                                                Math.abs(row.devSatBuoy) < 0.12 ? 'bg-emerald-100 text-emerald-800' :
                                                Math.abs(row.devSatBuoy) < 0.25 ? 'bg-amber-100 text-amber-800' :
                                                'bg-red-100 text-red-800'
                                              }`}>
                                                {row.devSatBuoy > 0 ? `+${row.devSatBuoy.toFixed(2)}m` : `${row.devSatBuoy.toFixed(2)}m`}
                                              </span>
                                            ) : (
                                              <span className="text-slate-300">—</span>
                                            )}
                                          </td>

                                          {/* Δ App-Nadador */}
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            {row.isSwDiscarded ? (
                                              <span className="text-slate-300 text-[10px] italic">Omitido</span>
                                            ) : row.devAppSwimmer !== null ? (
                                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                                                Math.abs(row.devAppSwimmer) < 0.10 ? 'bg-emerald-100 text-emerald-800' :
                                                Math.abs(row.devAppSwimmer) < 0.22 ? 'bg-amber-100 text-amber-800' :
                                                'bg-red-100 text-red-800'
                                              }`}>
                                                {row.devAppSwimmer > 0 ? `+${row.devAppSwimmer.toFixed(2)}m` : `${row.devAppSwimmer.toFixed(2)}m`}
                                              </span>
                                            ) : (
                                              <span className="text-slate-300">—</span>
                                            )}
                                          </td>

                                          {/* Factor Real Observado */}
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            {row.isSwDiscarded ? (
                                              <span className="text-slate-300 text-[10px] italic">Omitido</span>
                                            ) : row.realEmpiricalFactor !== null ? (
                                              <span className="bg-purple-50 text-purple-800 border border-purple-200 px-1.5 py-0.5 rounded font-black text-[10px]">
                                                {row.realEmpiricalFactor}
                                              </span>
                                            ) : (
                                              <span className="text-slate-300">—</span>
                                            )}
                                          </td>

                                          {/* Estado / Badge de Anomalía */}
                                          <td className="py-2 px-3 text-center whitespace-nowrap">
                                            {row.isSwDiscarded ? (
                                              <span className="bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-full font-bold text-[9px]">
                                                Omitido
                                              </span>
                                            ) : row.anomalyStatus === 'critical' ? (
                                              <span className="bg-red-100 text-red-700 border border-red-200 px-2 py-0.5 rounded-full font-black text-[9px] inline-flex items-center gap-1">
                                                🔴 Crítica
                                              </span>
                                            ) : row.anomalyStatus === 'warning' ? (
                                              <span className="bg-amber-100 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-full font-black text-[9px] inline-flex items-center gap-1">
                                                🟡 Desvío
                                              </span>
                                            ) : row.anomalyStatus === 'normal' ? (
                                              <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full font-bold text-[9px] inline-flex items-center gap-1">
                                                🟢 Tolerancia
                                              </span>
                                            ) : (
                                              <span className="text-slate-300 text-[9px]">⚪ Sin datos</span>
                                            )}
                                          </td>
                                        </tr>
                                      ))
                                    )}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}


                  {/* PESTAÑA: LABORATORIO VISUAL DE CALIBRACIÓN COSTERA (ROSA NÁUTICA & SATÉLITE HD) */}
                  {adminTab === 'compass' && (
                    <div className="text-left space-y-4">
                      {(() => {
                        const bDef = BEACH_COASTAL_DEFS[compassBeachKey] || BEACH_COASTAL_DEFS.misericordia;
                        const activeFacing = compassCustomFacing[compassBeachKey] !== undefined ? compassCustomFacing[compassBeachKey] : bDef.facing;
                        const customSecs = compassCustomSectors[compassBeachKey] || {};

                        const sLevAnortadoMax = customSecs.lev_anortado !== undefined ? customSecs.lev_anortado : bDef.sectors.lev_anortado.max;
                        const sLevanteMax     = customSecs.levante !== undefined ? customSecs.levante : bDef.sectors.levante.max;
                        const sSurMax         = customSecs.sur !== undefined ? customSecs.sur : bDef.sectors.sur.max;
                        const sPonienteMax    = customSecs.poniente !== undefined ? customSecs.poniente : bDef.sectors.poniente.max;

                        // Micro-ajuste de coordenadas GPS para centrar en la orilla
                        const curOffset = compassOffsets[compassBeachKey] || { dLat: 0, dLon: 0 };
                        const effectiveLat = bDef.lat + curOffset.dLat;
                        const effectiveLon = bDef.lon + curOffset.dLon;

                        // Cálculo de teselas satelitales Esri HD a Zoom 15, 16 o 17 (3x3 mosaico continuo)
                        const zoom = compassZoom || 16;
                        const nTiles = Math.pow(2, zoom);
                        const exactTileX = (effectiveLon + 180.0) / 360.0 * nTiles;
                        const latRad = effectiveLat * Math.PI / 180.0;
                        const exactTileY = (1.0 - Math.log(Math.tan(latRad) + 1.0 / Math.cos(latRad)) / Math.PI) / 2.0 * nTiles;

                        const centerTileX = Math.floor(exactTileX);
                        const centerTileY = Math.floor(exactTileY);
                        const subPixelX = (exactTileX - centerTileX) * 256;
                        const subPixelY = (exactTileY - centerTileY) * 256;

                        // Geometría de la Rosa de Rumbos SVG
                        const cx = 200;
                        const cy = 200;
                        const radius = 165;

                        function degToCartesian(angleDeg, rDist) {
                          const rad = (angleDeg - 90) * Math.PI / 180.0;
                          return {
                            x: cx + (rDist * Math.cos(rad)),
                            y: cy + (rDist * Math.sin(rad))
                          };
                        }

                        function makeSectorPath(startDeg, endDeg, rDist) {
                          let delta = endDeg - startDeg;
                          if (delta < 0) delta += 360;
                          if (delta >= 360) delta = 359.99;
                          const pStart = degToCartesian(startDeg, rDist);
                          const pEnd = degToCartesian(endDeg, rDist);
                          const largeArc = delta > 180 ? 1 : 0;
                          return `M ${cx} ${cy} L ${pStart.x} ${pStart.y} A ${rDist} ${rDist} 0 ${largeArc} 1 ${pEnd.x} ${pEnd.y} Z`;
                        }

                        // Línea de Costa Tangente (perpendicular al Facing)
                        const coastAngle1 = (activeFacing + 90) % 360;
                        const coastAngle2 = (activeFacing + 270) % 360;
                        const pCoast1 = degToCartesian(coastAngle1, radius * 1.15);
                        const pCoast2 = degToCartesian(coastAngle2, radius * 1.15);
                        const pFacingEnd = degToCartesian(activeFacing, radius * 1.05);

                        // Previsión horaria en vivo real de viento y ola (desde beachData[1].hourly en la hora actual)
                        const liveTodayHourly = (Array.isArray(beachData) && beachData[1]?.hourly) ? beachData[1].hourly : [];
                        const nowHrNum = new Date().getHours();
                        const liveHourSlot = liveTodayHourly.find(h => parseInt(String(h.time || '').split(':')[0], 10) === nowHrNum) || liveTodayHourly[Math.floor(liveTodayHourly.length / 2)] || liveTodayHourly[0] || null;
                        const currentWaveDir = (liveHourSlot?.swellDir !== null && liveHourSlot?.swellDir !== undefined && Number.isFinite(Number(liveHourSlot.swellDir))) ? Number(liveHourSlot.swellDir) : activeFacing;
                        const currentWindDir = (liveHourSlot?.windDir !== '-' && liveHourSlot?.windDir !== null && liveHourSlot?.windDir !== undefined && Number.isFinite(Number(liveHourSlot.windDir))) ? Number(liveHourSlot.windDir) : currentWaveDir;
                        const currentWindSpd = (liveHourSlot?.windS !== '-' && liveHourSlot?.windS !== null && liveHourSlot?.windS !== undefined && Number.isFinite(Number(liveHourSlot.windS))) ? Number(liveHourSlot.windS) : 0;
                        const currentWaveH = (liveHourSlot?.swellH !== null && liveHourSlot?.swellH !== undefined && Number.isFinite(Number(liveHourSlot.swellH))) ? Number(liveHourSlot.swellH).toFixed(2) : '0.00';

                        const pWindVector = degToCartesian(currentWindDir, radius * 0.75);
                        const pWaveVector = degToCartesian(currentWaveDir, radius * 0.85);

                        // Función para ajustar micro-offset
                        const nudge = (dLatDelta, dLonDelta) => {
                          setCompassOffsets(prev => {
                            const cur = prev[compassBeachKey] || { dLat: 0, dLon: 0 };
                            const next = {
                              ...prev,
                              [compassBeachKey]: {
                                dLat: cur.dLat + dLatDelta,
                                dLon: cur.dLon + dLonDelta
                              }
                            };
                            try { localStorage.setItem('openwater_compass_offsets', JSON.stringify(next)); } catch(e) {}
                            return next;
                          });
                        };

                        const resetNudge = () => {
                          setCompassOffsets(prev => {
                            const next = { ...prev };
                            delete next[compassBeachKey];
                            try { localStorage.setItem('openwater_compass_offsets', JSON.stringify(next)); } catch(e) {}
                            return next;
                          });
                        };

                        const updateFacing = (val) => {
                          setCompassCustomFacing(prev => {
                            const next = { ...prev, [compassBeachKey]: val };
                            try { localStorage.setItem('openwater_compass_facing', JSON.stringify(next)); } catch(e) {}
                            return next;
                          });
                        };

                        const updateSector = (secKey, rawVal) => {
                          let val = Number(rawVal);
                          if (!Number.isFinite(val)) return;
                          // Evitar solapamiento o inversión (min >= max) que rompe los arcos SVG
                          if (secKey === 'lev_anortado') val = Math.min(val, sLevanteMax - 5);
                          if (secKey === 'levante') val = Math.max(sLevAnortadoMax + 5, Math.min(val, sSurMax - 5));
                          if (secKey === 'sur') val = Math.max(sLevanteMax + 5, Math.min(val, sPonienteMax - 5));
                          if (secKey === 'poniente') val = Math.max(sSurMax + 5, Math.min(val, 355));
                          setCompassCustomSectors(prev => {
                            const next = {
                              ...prev,
                              [compassBeachKey]: { ...(prev[compassBeachKey] || {}), [secKey]: val }
                            };
                            try { localStorage.setItem('openwater_compass_sectors', JSON.stringify(next)); } catch(e) {}
                            return next;
                          });
                        };

                        // Guardar geometría en localStorage de forma segura (sin enviar save_beach_config roto al Apps Script que sobrescribía Factor_Suave con NaN)
                        const saveConfigToGoogleSheets = async () => {
                          setIsSavingToSheets(true);
                          try {
                            const nextFacing = { ...(compassCustomFacing || {}), [compassBeachKey]: activeFacing };
                            const nextSectors = {
                              ...(compassCustomSectors || {}),
                              [compassBeachKey]: {
                                lev_anortado: sLevAnortadoMax,
                                levante: sLevanteMax,
                                sur: sSurMax,
                                poniente: sPonienteMax
                              }
                            };
                            setCompassCustomFacing(nextFacing);
                            setCompassCustomSectors(nextSectors);
                            try {
                              localStorage.setItem('openwater_compass_facing', JSON.stringify(nextFacing));
                              localStorage.setItem('openwater_compass_sectors', JSON.stringify(nextSectors));
                            } catch (e) {}

                            const geomRow = `${compassBeachKey};${BEACHES[compassBeachKey]?.name || compassBeachKey};${effectiveLat.toFixed(6)};${effectiveLon.toFixed(6)};${activeFacing};1-${sLevAnortadoMax};${sLevAnortadoMax + 1}-${sLevanteMax};${sLevanteMax + 1}-${sSurMax};${sSurMax + 1}-${sPonienteMax};${sPonienteMax + 1}-360`;
                            if (navigator?.clipboard?.writeText) {
                              await navigator.clipboard.writeText(geomRow).catch(() => {});
                            }

                            setCompassSavedToast(true);
                            setTimeout(() => setCompassSavedToast(false), 3500);
                          } catch(e) {
                            console.error(e);
                          } finally {
                            setIsSavingToSheets(false);
                          }
                        };

                        // Función para copiar la calibración a formato Google Sheets
                        const copyConfigForSheets = async () => {
                          const csvText = [
                            `ID_Playa;ID_Sector;Nombre_Sector;Grado_Min;Grado_Max;Factor_Suave;Factor_Fuerte;Umbral_Viento_Knots;Aviso_Especial_Nadador`,
                            `${compassBeachKey};lev_anortado;🧭 Levante Anortado;1;${sLevAnortadoMax};0.40;0.60;12;Entrada cerrada tierra/mar.`,
                            `${compassBeachKey};levante;🌊 Levante;${sLevAnortadoMax + 1};${sLevanteMax};0.55;0.80;12;Mar de fondo / Rompiente orillera.`,
                            `${compassBeachKey};sur;⚓ Sur;${sLevanteMax + 1};${sSurMax};0.50;0.70;12;Amplificador térmico / Mar picado.`,
                            `${compassBeachKey};poniente;💨 Poniente;${sSurMax + 1};${sPonienteMax};0.50;0.65;12;Chop rápido / Boost térmico mediodía.`,
                            `${compassBeachKey};terral;🏔️ Poniente-Terral;${sPonienteMax + 1};360;0.25;0.20;12;Orilla plato / balsa total.`
                          ].join('\n');

                          try {
                            if (navigator?.clipboard?.writeText) {
                              await navigator.clipboard.writeText(csvText);
                              setCompassCopiedToast(true);
                              setTimeout(() => setCompassCopiedToast(false), 3000);
                            }
                          } catch(e) {
                            console.warn('No se pudo copiar al portapapeles:', e);
                          }
                        };

                        return (
                          <div className="text-left space-y-4">
                            {/* CABECERA Y SELECTOR DE PLAYAS */}
                            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-200 pb-3">
                              <div>
                                <h4 className="text-xs font-black uppercase text-indigo-800 tracking-wider flex items-center gap-1.5">
                                  <Compass size={16} className="text-indigo-600 animate-spin" style={{ animationDuration: '12s' }} />
                                  <span>Laboratorio Visual de Calibración Costera (Rosa Náutica & Satélite HD)</span>
                                </h4>
                                <p className="text-[10px] text-slate-500 font-medium mt-0.5">
                                  Inspecciona la orografía real, espigones y orientaciones para calibrar los 5 sectores de cada playa.
                                </p>
                              </div>
                              {compassSavedToast && (
                                <span className="text-[10px] font-black bg-emerald-600 text-white px-3 py-1 rounded-full animate-bounce shadow-md">
                                  ✓ ¡Geometría aplicada en local y fila copiada!
                                </span>
                              )}
                              {compassCopiedToast && !compassSavedToast && (
                                <span className="text-[10px] font-black bg-blue-600 text-white px-3 py-1 rounded-full animate-bounce shadow-md">
                                  ✓ ¡CSV Copiado al Portapapeles!
                                </span>
                              )}
                            </div>

                            {/* SELECTOR DE LAS 7 PLAYAS */}
                            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                              {Object.keys(BEACH_COASTAL_DEFS).map(key => {
                                const isSel = compassBeachKey === key;
                                const bObj = BEACH_COASTAL_DEFS[key];
                                return (
                                  <button
                                    key={key}
                                    type="button"
                                    onClick={() => setCompassBeachKey(key)}
                                    className={`py-1.5 px-3 rounded-xl text-[11px] font-black tracking-tight shrink-0 transition-all cursor-pointer ${
                                      isSel 
                                        ? 'bg-indigo-600 text-white shadow-md shadow-indigo-200' 
                                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900 border border-slate-200/80'
                                    }`}
                                  >
                                    {bObj.name.split(',')[0]}
                                  </button>
                                );
                              })}
                            </div>

                            {/* TARJETA DE FICHA TÉCNICA DE LA PLAYA ACTIVA */}
                            <div className="bg-slate-900 text-slate-100 p-3.5 rounded-2xl border border-slate-800 shadow-md space-y-1.5">
                              <div className="flex justify-between items-center">
                                <span className="text-sm font-black text-white">{bDef.name}</span>
                                <span className="text-[10px] font-extrabold bg-indigo-500/30 text-indigo-300 border border-indigo-500/50 px-2 py-0.5 rounded-full">
                                  Frente Marino: {activeFacing}º ({activeFacing >= 45 && activeFacing <= 135 ? 'Levante' : activeFacing > 135 && activeFacing <= 225 ? 'Sur' : 'Poniente'})
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-300 font-medium">
                                <strong className="text-slate-400">Abrigos & Orografía:</strong> {bDef.shelters}
                              </p>
                            </div>

                            {/* VISOR PRINCIPAL: MAPA SATELITAL HD (3x3 MOSAICO) + ROSA NÁUTICA AZIMUTAL SVG */}
                            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                              {/* COLUMNA MAPA SATÉLITE CON SVG */}
                              <div className="lg:col-span-7 flex flex-col items-center">
                                <div className="w-full max-w-[400px] aspect-square rounded-3xl overflow-hidden relative shadow-2xl border-4 border-slate-800 bg-slate-950">
                                  {/* Mosaico Satelital 3x3 en Alta Definición Nativa (Anclaje Invariante a Zoom) */}
                                  <div 
                                    className="absolute w-[768px] h-[768px] pointer-events-none transition-all duration-300"
                                    style={{
                                      left: `calc(50% - ${256 + subPixelX}px)`,
                                      top: `calc(50% - ${256 + subPixelY}px)`
                                    }}
                                  >
                                    {[-1, 0, 1].map(dy => (
                                      <div key={dy} className="flex">
                                        {[-1, 0, 1].map(dx => (
                                          <img
                                            key={`${dx}-${dy}`}
                                            src={`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${centerTileY + dy}/${centerTileX + dx}`}
                                            alt="Satélite HD"
                                            className="w-[256px] h-[256px] block select-none"
                                            style={{ filter: 'brightness(0.92) contrast(1.18)' }}
                                            loading="eager"
                                          />
                                        ))}
                                      </div>
                                    ))}
                                  </div>

                                  {/* Capa SVG: Rosa de Rumbos, Sectores y Vectores */}
                                  <svg viewBox="0 0 400 400" className="absolute inset-0 w-full h-full select-none pointer-events-none">
                                    {/* Anillos de Distancia Concéntricos */}
                                    <circle cx={cx} cy={cy} r={radius * 0.4} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="1" strokeDasharray="3 3" />
                                    <circle cx={cx} cy={cy} r={radius * 0.75} fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1" strokeDasharray="3 3" />
                                    <circle cx={cx} cy={cy} r={radius} fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="2" />

                                    {/* 1. CONOS DE LOS 5 SECTORES PROYECTADOS SOBRE EL AGUA */}
                                    {/* Levante Anortado (1º a Max) */}
                                    <path 
                                      d={makeSectorPath(1, sLevAnortadoMax, radius)} 
                                      fill="rgba(245, 158, 11, 0.28)" 
                                      stroke="#f59e0b" 
                                      strokeWidth="1.5" 
                                    />
                                    {/* Levante (Max Anortado a Max Levante) */}
                                    <path 
                                      d={makeSectorPath(sLevAnortadoMax, sLevanteMax, radius)} 
                                      fill="rgba(59, 130, 246, 0.32)" 
                                      stroke="#3b82f6" 
                                      strokeWidth="2" 
                                    />
                                    {/* Sur (Max Levante a Max Sur) */}
                                    <path 
                                      d={makeSectorPath(sLevanteMax, sSurMax, radius)} 
                                      fill="rgba(139, 92, 246, 0.35)" 
                                      stroke="#8b5cf6" 
                                      strokeWidth="2" 
                                    />
                                    {/* Poniente (Max Sur a Max Poniente) */}
                                    <path 
                                      d={makeSectorPath(sSurMax, sPonienteMax, radius)} 
                                      fill="rgba(16, 185, 129, 0.30)" 
                                      stroke="#10b981" 
                                      strokeWidth="2" 
                                    />
                                    {/* Poniente-Terral (Max Poniente a 360º) */}
                                    <path 
                                      d={makeSectorPath(sPonienteMax, 360, radius)} 
                                      fill="rgba(249, 115, 22, 0.25)" 
                                      stroke="#f97316" 
                                      strokeWidth="1.5" 
                                    />

                                    {/* Graduaciones de Grados en el Limbo */}
                                    {Array.from({ length: 36 }).map((_, idx) => {
                                      const deg = idx * 10;
                                      const isMajor = deg % 30 === 0;
                                      const p1 = degToCartesian(deg, radius);
                                      const p2 = degToCartesian(deg, radius - (isMajor ? 10 : 5));
                                      const pText = degToCartesian(deg, radius + 14);

                                      return (
                                        <g key={deg}>
                                          {/* Sombra tras la línea para máximo contraste */}
                                          <line 
                                            x1={p1.x} y1={p1.y} 
                                            x2={p2.x} y2={p2.y} 
                                            stroke="rgba(15,23,42,0.85)" 
                                            strokeWidth={isMajor ? "3" : "2"} 
                                          />
                                          <line 
                                            x1={p1.x} y1={p1.y} 
                                            x2={p2.x} y2={p2.y} 
                                            stroke={isMajor ? "#ffffff" : "rgba(255,255,255,0.75)"} 
                                            strokeWidth={isMajor ? "1.5" : "1"} 
                                          />
                                          {isMajor && (
                                            <text 
                                              x={pText.x} y={pText.y} 
                                              fill="#ffffff" 
                                              stroke="#0f172a"
                                              strokeWidth="2.5"
                                              style={{ paintOrder: 'stroke fill' }}
                                              fontSize="9" 
                                              fontWeight="900" 
                                              textAnchor="middle" 
                                              dominantBaseline="central"
                                            >
                                              {deg}º
                                            </text>
                                          )}
                                        </g>
                                      );
                                    })}

                                    {/* Puntos Cardinales Principales */}
                                    <text x={cx} y={cy - radius - 16} fill="#f87171" stroke="#0f172a" strokeWidth="3.5" style={{ paintOrder: 'stroke fill' }} fontSize="13" fontWeight="900" textAnchor="middle" dominantBaseline="central">N (0º)</text>
                                    <text x={cx + radius + 18} y={cy} fill="#38bdf8" stroke="#0f172a" strokeWidth="3.5" style={{ paintOrder: 'stroke fill' }} fontSize="11" fontWeight="900" textAnchor="middle" dominantBaseline="central">E (90º)</text>
                                    <text x={cx} y={cy + radius + 16} fill="#c084fc" stroke="#0f172a" strokeWidth="3.5" style={{ paintOrder: 'stroke fill' }} fontSize="11" fontWeight="900" textAnchor="middle" dominantBaseline="central">S (180º)</text>
                                    <text x={cx - radius - 18} y={cy} fill="#34d399" stroke="#0f172a" strokeWidth="3.5" style={{ paintOrder: 'stroke fill' }} fontSize="11" fontWeight="900" textAnchor="middle" dominantBaseline="central">O (270º)</text>

                                    {/* 2. LÍNEA DORADA DE COSTA (TANGENTE DE LA ARENA) */}
                                    <line 
                                      x1={pCoast1.x} y1={pCoast1.y} 
                                      x2={pCoast2.x} y2={pCoast2.y} 
                                      stroke="#fbbf24" 
                                      strokeWidth="3" 
                                      strokeDasharray="6 4"
                                    />
                                    <text 
                                      x={pCoast1.x} y={pCoast1.y - 6} 
                                      fill="#fbbf24" 
                                      fontSize="9" 
                                      fontWeight="900" 
                                      textAnchor="middle"
                                    >
                                      Línea de Costa
                                    </text>

                                    {/* 3. VECTOR PERPENDICULAR HACIA EL MAR (FACING) */}
                                    <line 
                                      x1={cx} y1={cy} 
                                      x2={pFacingEnd.x} y2={pFacingEnd.y} 
                                      stroke="#ffffff" 
                                      strokeWidth="3.5" 
                                      strokeLinecap="round"
                                    />
                                    <circle cx={pFacingEnd.x} cy={pFacingEnd.y} r="5" fill="#f59e0b" stroke="#ffffff" strokeWidth="2" />
                                    <text 
                                      x={pFacingEnd.x} y={pFacingEnd.y + (activeFacing >= 90 && activeFacing <= 270 ? 14 : -12)} 
                                      fill="#ffffff" 
                                      fontSize="10" 
                                      fontWeight="900" 
                                      textAnchor="middle"
                                      className="bg-slate-900"
                                    >
                                      Frente {activeFacing}º
                                    </text>

                                    {/* 4. FLECHA EN VIVO DE VIENTO DE HOY */}
                                    <line 
                                      x1={cx} y1={cy} 
                                      x2={pWindVector.x} y2={pWindVector.y} 
                                      stroke="#06b6d4" 
                                      strokeWidth="3" 
                                      strokeDasharray="4 2"
                                    />
                                    <circle cx={pWindVector.x} cy={pWindVector.y} r="4" fill="#06b6d4" />
                                    <text x={pWindVector.x} y={pWindVector.y - 8} fill="#22d3ee" fontSize="8" fontWeight="bold" textAnchor="middle">
                                      💨 Viento {currentWindSpd}kt ({currentWindDir}º)
                                    </text>

                                    {/* 5. FLECHA EN VIVO DE OLEAJE DE HOY */}
                                    <line 
                                      x1={cx} y1={cy} 
                                      x2={pWaveVector.x} y2={pWaveVector.y} 
                                      stroke="#60a5fa" 
                                      strokeWidth="3.5" 
                                    />
                                    <polygon 
                                      points={`${pWaveVector.x},${pWaveVector.y - 4} ${pWaveVector.x - 5},${pWaveVector.y + 6} ${pWaveVector.x + 5},${pWaveVector.y + 6}`} 
                                      transform={`rotate(${currentWaveDir} ${pWaveVector.x} ${pWaveVector.y})`}
                                      fill="#60a5fa" 
                                    />
                                    <text x={pWaveVector.x} y={pWaveVector.y + 12} fill="#93c5fd" fontSize="8" fontWeight="bold" textAnchor="middle">
                                      🌊 Ola {currentWaveH}m ({currentWaveDir}º)
                                    </text>

                                    {/* Centro: Pinpoint en la Arena Fijo (Sin Parpadeos) */}
                                    <circle cx={cx} cy={cy} r="5" fill="#ef4444" stroke="#ffffff" strokeWidth="2" />
                                  </svg>

                                  {/* Badge de Referencia Inferior */}
                                  <div className="absolute bottom-2 left-2 right-2 flex justify-between items-center text-[9px] font-bold text-slate-300 bg-slate-950/85 backdrop-blur-sm px-3 py-1.5 rounded-xl border border-slate-700/80">
                                    <span>📍 Satélite HD Zoom {zoom}</span>
                                    <span>🧭 Frente: <strong className="text-amber-400">{activeFacing}º</strong></span>
                                  </div>
                                </div>

                                {/* BARRA DE HERRAMIENTAS: ZOOM Y MICRO-AJUSTE DE COORDENADAS */}
                                <div className="w-full max-w-[420px] mt-2 flex justify-between items-center bg-slate-900 text-slate-200 p-2 rounded-2xl border border-slate-800 text-[10px]">
                                  {/* Selector de Nivel de Zoom */}
                                  <div className="flex items-center gap-1">
                                    <span className="text-[9px] font-bold text-slate-400">Zoom:</span>
                                    {[15, 16, 17].map(z => (
                                      <button
                                        key={z}
                                        type="button"
                                        onClick={() => setCompassZoom(z)}
                                        className={`px-2 py-0.5 rounded-lg font-black transition-all cursor-pointer ${
                                          zoom === z 
                                            ? 'bg-indigo-600 text-white shadow-xs' 
                                            : 'bg-slate-800 text-slate-400 hover:text-white'
                                        }`}
                                      >
                                        {z === 15 ? '15 (Bahía)' : z === 16 ? '16 (HD)' : '17 (Ultra)'}
                                      </button>
                                    ))}
                                  </div>

                                  {/* D-Pad de Micro-desplazamiento */}
                                  <div className="flex items-center gap-1">
                                    <span className="text-[9px] font-bold text-slate-400">Reubicar Pin:</span>
                                    <div className="flex items-center gap-0.5 bg-slate-800 p-0.5 rounded-lg">
                                      <button type="button" onClick={() => nudge(0.0004, 0)} className="w-5 h-5 rounded hover:bg-slate-700 font-black cursor-pointer" title="Mover al Norte">▲</button>
                                      <button type="button" onClick={() => nudge(-0.0004, 0)} className="w-5 h-5 rounded hover:bg-slate-700 font-black cursor-pointer" title="Mover al Sur">▼</button>
                                      <button type="button" onClick={() => nudge(0, -0.0005)} className="w-5 h-5 rounded hover:bg-slate-700 font-black cursor-pointer" title="Mover al Oeste">◄</button>
                                      <button type="button" onClick={() => nudge(0, 0.0005)} className="w-5 h-5 rounded hover:bg-slate-700 font-black cursor-pointer" title="Mover al Este">►</button>
                                      <button type="button" onClick={resetNudge} className="px-1.5 h-5 rounded hover:bg-slate-700 text-[8px] font-bold text-amber-400 cursor-pointer" title="Centrar de fábrica">↺</button>
                                    </div>
                                  </div>
                                </div>
                              </div>

                              {/* COLUMNA DE CONTROLES DESLIZANTES Y RESUMEN */}
                              <div className="lg:col-span-5 space-y-3">
                                {/* AJUSTE INTERACTIVO DE ORIENTACIÓN (FACING) */}
                                <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 space-y-2">
                                  <div className="flex justify-between items-center">
                                    <label className="text-xs font-black text-slate-800 flex items-center gap-1">
                                      <span>🧭 Orientación Frontal (Facing):</span>
                                    </label>
                                    <span className="text-xs font-black text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-lg">
                                      {activeFacing}º
                                    </span>
                                  </div>
                                  <input 
                                    type="range" 
                                    min="0" 
                                    max="360" 
                                    value={activeFacing} 
                                    onChange={(e) => updateFacing(parseInt(e.target.value))}
                                    className="w-full accent-indigo-600 cursor-pointer" 
                                  />
                                  <p className="text-[9px] text-slate-500">
                                    Mueve el control para alinear la flecha blanca exactamente perpendicular a la arena hacia el mar abierto.
                                  </p>
                                </div>

                                {/* CONTROLES DE LOS 5 SECTORES */}
                                <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 space-y-2.5">
                                  <div className="flex justify-between items-center border-b border-slate-200 pb-1.5">
                                    <span className="text-xs font-black text-slate-800">📐 Calibración de Grados de Sectores:</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setCompassCustomFacing(prev => {
                                          const next = { ...prev };
                                          delete next[compassBeachKey];
                                          try { localStorage.setItem('openwater_compass_facing', JSON.stringify(next)); } catch(e) {}
                                          return next;
                                        });
                                        setCompassCustomSectors(prev => {
                                          const next = { ...prev };
                                          delete next[compassBeachKey];
                                          try { localStorage.setItem('openwater_compass_sectors', JSON.stringify(next)); } catch(e) {}
                                          return next;
                                        });
                                      }}
                                      className="text-[9px] font-bold text-slate-500 hover:text-red-600 underline cursor-pointer"
                                    >
                                      Restablecer
                                    </button>
                                  </div>

                                  {/* Sector 1: Levante Anortado */}
                                  <div className="space-y-1">
                                    <div className="flex justify-between text-[11px] font-bold">
                                      <span className="text-amber-700">🧭 Levante Anortado: 1º a {sLevAnortadoMax}º</span>
                                    </div>
                                    <input 
                                      type="range" min="5" max="90" value={sLevAnortadoMax}
                                      onChange={(e) => updateSector('lev_anortado', parseInt(e.target.value))}
                                      className="w-full accent-amber-500 cursor-pointer" 
                                    />
                                  </div>

                                  {/* Sector 2: Levante */}
                                  <div className="space-y-1">
                                    <div className="flex justify-between text-[11px] font-bold">
                                      <span className="text-blue-700">🌊 Levante: {sLevAnortadoMax + 1}º a {sLevanteMax}º</span>
                                    </div>
                                    <input 
                                      type="range" min="40" max="190" value={sLevanteMax}
                                      onChange={(e) => updateSector('levante', parseInt(e.target.value))}
                                      className="w-full accent-blue-600 cursor-pointer" 
                                    />
                                  </div>

                                  {/* Sector 3: Sur */}
                                  <div className="space-y-1">
                                    <div className="flex justify-between text-[11px] font-bold">
                                      <span className="text-purple-700">⚓ Sur: {sLevanteMax + 1}º a {sSurMax}º</span>
                                    </div>
                                    <input 
                                      type="range" min="150" max="220" value={sSurMax}
                                      onChange={(e) => updateSector('sur', parseInt(e.target.value))}
                                      className="w-full accent-purple-600 cursor-pointer" 
                                    />
                                  </div>

                                  {/* Sector 4: Poniente */}
                                  <div className="space-y-1">
                                    <div className="flex justify-between text-[11px] font-bold">
                                      <span className="text-emerald-700">💨 Poniente: {sSurMax + 1}º a {sPonienteMax}º</span>
                                    </div>
                                    <input 
                                      type="range" min="180" max="280" value={sPonienteMax}
                                      onChange={(e) => updateSector('poniente', parseInt(e.target.value))}
                                      className="w-full accent-emerald-600 cursor-pointer" 
                                    />
                                  </div>

                                  {/* Sector 5: Poniente-Terral */}
                                  <div className="pt-1 text-[11px] font-black text-orange-700">
                                    🏔️ Poniente-Terral: {sPonienteMax + 1}º a 360º (y 0º)
                                  </div>
                                </div>

                                {/* BOTONES DE ACCIÓN (GUARDAR EN NUBE + COPIAR CSV) */}
                                <div className="space-y-2 pt-1">
                                  <button
                                    type="button"
                                    disabled={isSavingToSheets}
                                    onClick={saveConfigToGoogleSheets}
                                    className="w-full py-2.5 px-3 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-xl font-black text-xs shadow-md hover:from-blue-700 hover:to-indigo-700 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                                  >
                                    {isSavingToSheets ? <Loader2 size={15} className="animate-spin" /> : <Database size={15} />}
                                    <span>{isSavingToSheets ? 'Aplicando geometría...' : '💾 Aplicar en Local y Copiar Fila Geometría'}</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={copyConfigForSheets}
                                    className="w-full py-1.5 px-3 bg-white hover:bg-slate-100 text-slate-700 rounded-xl font-bold text-[11px] transition-all flex items-center justify-center gap-1.5 cursor-pointer border border-slate-200"
                                  >
                                    <Copy size={13} />
                                    <span>Copiar Formato CSV al Portapapeles</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                </>
              )}
            </div>
          </div>
        </div>
      )}
      {isSwimmerModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm transition-opacity"
          role="presentation"
          onClick={() => setIsSwimmerModalOpen(false)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden relative flex flex-col max-h-[90vh] animate-in fade-in zoom-in duration-200"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-5 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
              <div className="flex items-center gap-2">
                <Bot className="text-blue-600" size={20} />
                <h3 className="text-base font-bold text-slate-800">Reportar Estado de la Playa</h3>
              </div>
              <button 
                type="button"
                onClick={() => setIsSwimmerModalOpen(false)}
                className="p-2 hover:bg-slate-200 rounded-full text-slate-500 transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            
            <div className="p-6 overflow-y-auto">
              <form onSubmit={handleSendSwimmerReport} className="space-y-4 text-left">
                {/* SELECTOR TÁCTIL DE FECHA DEL NADO (NADADOR) */}
                <div className="space-y-1.5 mb-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200/80">
                  <div className="flex justify-between items-center text-[10px] font-black text-slate-600 uppercase">
                    <span>📅 ¿Cuándo fue tu sesión de nado?</span>
                    <span className="text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200">
                      {swimmerFechaNado === getIsoDateString() ? '☀️ Hoy' : swimmerFechaNado === getYesterdayIsoString() ? '⛅ Ayer' : swimmerFechaNado}, {swimmerHoraNado}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSwimmerFechaNado(getIsoDateString())}
                      className={`py-1.5 px-2 rounded-xl text-xs font-black transition-all border text-center cursor-pointer ${swimmerFechaNado === getIsoDateString() ? 'bg-blue-600 text-white border-blue-700 shadow-xs' : 'bg-white text-slate-600 hover:bg-slate-100 border-slate-200'}`}
                    >
                      ☀️ Hoy
                    </button>
                    <button
                      type="button"
                      onClick={() => setSwimmerFechaNado(getYesterdayIsoString())}
                      className={`py-1.5 px-2 rounded-xl text-xs font-black transition-all border text-center cursor-pointer ${swimmerFechaNado === getYesterdayIsoString() ? 'bg-blue-600 text-white border-blue-700 shadow-xs' : 'bg-white text-slate-600 hover:bg-slate-100 border-slate-200'}`}
                    >
                      ⛅ Ayer
                    </button>
                    <div className="relative">
                      <input
                        type="date"
                        value={swimmerFechaNado}
                        onChange={(e) => setSwimmerFechaNado(e.target.value)}
                        max={getIsoDateString()}
                        className="w-full bg-white border border-slate-300 rounded-xl px-2 py-1 text-xs font-extrabold text-blue-700 outline-none cursor-pointer text-center"
                      />
                    </div>
                  </div>

                  {/* Aviso inteligente de hora futura */}
                  {swimmerFechaNado === getIsoDateString() && parseInt((swimmerHoraNado || '').split(':')[0]) > new Date().getHours() && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-900 px-2.5 py-1.5 rounded-lg text-[10px] font-bold flex items-center justify-between mt-1">
                      <span>⚠️ Las {swimmerHoraNado} es una hora futura de hoy. ¿Nadaste anoche?</span>
                      <button
                        type="button"
                        onClick={() => setSwimmerFechaNado(getYesterdayIsoString())}
                        className="bg-amber-600 hover:bg-amber-700 text-white text-[9px] font-black px-2 py-0.5 rounded ml-1.5 shrink-0 cursor-pointer"
                      >
                        ⛅ Cambiar a Ayer
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Playa</label>
                    <select 
                      value={swimmerPlaya}
                      onChange={(e) => setSwimmerPlaya(e.target.value)}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 bg-white"
                    >
                      <option value="misericordia">La Misericordia</option>
                      <option value="malagueta">La Malagueta</option>
                      <option value="pedregalejo">Pedregalejo</option>
                      <option value="cala_del_moral">La Cala del Moral</option>
                      <option value="rincon_victoria">Rincón de la Victoria</option>
                      <option value="los_alamos">Los Álamos (Torremolinos)</option>
                      <option value="bajondillo">El Bajondillo (Torremolinos)</option>
                    </select>
                  </div>
                   <div>
                    <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Hora de Nado</label>
                    <select 
                      value={swimmerHoraNado}
                      onChange={(e) => {
                        const newHourStr = e.target.value;
                        setSwimmerHoraNado(newHourStr);
                        const hourNum = parseInt(newHourStr.split(':')[0]);
                        if (hourNum > new Date().getHours() && swimmerFechaNado === getIsoDateString()) {
                          setSwimmerFechaNado(getYesterdayIsoString());
                        }
                      }}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 bg-white"
                    >
                      {Array.from({ length: 16 }, (_, i) => i + 6).map(h => {
                        const timeStr = `${h.toString().padStart(2, '0')}:00`;
                        return <option key={h} value={timeStr}>{timeStr}</option>;
                      })}
                    </select>
                  </div>
                </div>
                {/* Campo opcional: Nombre del Nadador */}
                <div>
                  <label className="block text-[10px] font-black text-slate-500 uppercase mb-1">
                    👤 ¿Tu Nombre? (Opcional)
                  </label>
                  <input 
                    type="text" 
                    value={swimmerName} 
                    onChange={(e) => setSwimmerName(e.target.value)} 
                    placeholder="Ej. Juan, María... (deja vacío para ser Anónimo)" 
                    maxLength={25}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 bg-white placeholder-slate-400 focus:border-indigo-500 outline-none"
                  />
                </div>

                {/* Toggle para publicar solo un mensaje/aviso */}
                <div className="flex items-center gap-2 p-1">
                  <input
                    type="checkbox"
                    id="swimmerIsOnlyMessage"
                    checked={swimmerIsOnlyMessage}
                    onChange={(e) => setSwimmerIsOnlyMessage(e.target.checked)}
                    className="w-3.5 h-3.5 text-indigo-600 border-slate-300 rounded focus:ring-indigo-500 cursor-pointer"
                  />
                  <label htmlFor="swimmerIsOnlyMessage" className="text-[11px] font-black text-indigo-600 select-none cursor-pointer">
                    📢 Publicar solo un mensaje/aviso (sin valoraciones físicas)
                  </label>
                </div>

                {!swimmerIsOnlyMessage && (
                  <div className="space-y-3 bg-slate-50 p-3 rounded-xl border border-slate-200/60 animate-in fade-in duration-200">
                    <span className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-2">Observación Real en Orilla (1 al 5)</span>

                    {/* Panel Cabecera de Previsión de la Sesión de Nado */}
                    {swimmerForecast && (
                      <div className="p-2.5 rounded-xl bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white shadow-sm border border-indigo-700/40 mb-2.5">
                        <div className="flex items-center justify-between text-[10px] font-bold text-cyan-300 pb-1.5 border-b border-white/10">
                          <span className="flex items-center gap-1">
                            🔮 <span>Previsión app para las {swimmerHoraNado}</span>
                          </span>
                          <span className="text-[9px] font-normal text-slate-300">
                            {swimmerPlaya === 'misericordia' ? 'La Misericordia' : swimmerPlaya === 'malagueta' ? 'La Malagueta' : swimmerPlaya === 'pedregalejo' ? 'Pedregalejo' : swimmerPlaya === 'los_alamos' ? 'Los Álamos' : swimmerPlaya === 'bajondillo' ? 'El Bajondillo' : swimmerPlaya}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 pt-2 text-center">
                          <div className="bg-white/10 p-1.5 rounded-lg backdrop-blur-xs">
                            <span className="text-[8px] font-bold text-cyan-200 block uppercase">Ola prevista</span>
                            <strong className="text-xs font-black text-white block mt-0.5">{swimmerForecast.swellH.toFixed(2)}m</strong>
                            <span className="text-[7.5px] text-cyan-300/80 block truncate">{swimmerForecast.waveEnergy || 'Baja'}</span>
                          </div>
                          <div className="bg-white/10 p-1.5 rounded-lg backdrop-blur-xs">
                            <span className="text-[8px] font-bold text-rose-200 block uppercase">Resaca</span>
                            <strong className="text-xs font-black text-rose-300 block mt-0.5">{swimmerForecast.ripRisk}</strong>
                            <span className="text-[7.5px] text-slate-300 block truncate">{swimmerForecast.predictedResacaNum}/5 aprox.</span>
                          </div>
                          <div className="bg-white/10 p-1.5 rounded-lg backdrop-blur-xs">
                            <span className="text-[8px] font-bold text-indigo-200 block uppercase">Deriva lateral</span>
                            <strong className="text-xs font-black text-indigo-200 block mt-0.5 truncate">
                              {swimmerForecast.drift?.icon} {swimmerForecast.driftType === 'poniente' ? 'Poniente' : swimmerForecast.driftType === 'levante' ? 'Levante' : 'Sin Deriva'}
                            </strong>
                            <span className="text-[7.5px] text-indigo-300/80 block truncate">
                              {swimmerForecast.drift?.velKts ? `${swimmerForecast.drift.velKts} kt` : 'Nula'}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                  
                    {/* Olas */}
                    <div className={`space-y-1 p-2.5 rounded-xl border transition-all ${
                      swimmerRealOlas === null 
                        ? 'bg-amber-50/70 border-amber-300 shadow-xs' 
                        : 'bg-white border-slate-200/80 shadow-2xs'
                    }`}>
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-bold text-slate-800 flex items-center gap-1.5">
                          <span>🌊 Olas:</span>
                          {swimmerRealOlas === null ? (
                            <span className="text-[9px] font-black text-amber-800 bg-amber-200/90 border border-amber-300 px-1.5 py-0.2 rounded-full uppercase animate-pulse">
                              *Obligatorio
                            </span>
                          ) : (
                            <span className="text-[9px] font-black text-emerald-700 bg-emerald-100 border border-emerald-300 px-1.5 py-0.2 rounded-full">
                              ✓ Nivel {swimmerRealOlas}
                            </span>
                          )}
                        </span>
                        <div className="flex gap-1.5">
                          {[1,2,3,4,5].map(v => (
                            <button 
                              type="button" key={v}
                              onClick={() => {
                                setSwimmerRealOlas(v);
                                if (swimmerReportStatus?.type === 'error') setSwimmerReportStatus(null);
                              }}
                              className={`w-7 h-7 rounded-xl font-black text-xs flex items-center justify-center transition-all cursor-pointer ${
                                swimmerRealOlas === v 
                                  ? 'bg-blue-600 text-white shadow-md scale-105 ring-2 ring-blue-400/50' 
                                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {v}
                            </button>
                          ))}
                        </div>
                      </div>

                      {swimmerRealOlas ? (
                        <div className="text-[10px] text-right font-bold text-blue-600 italic pt-0.5">
                          {swimmerRealOlas === 1 && "1/5 (0.05m) • Plato: Mar balsa, nadas sin turbulencia alguna"}
                          {swimmerRealOlas === 2 && "2/5 (0.20m) • Rizado suave: Mar rizado, no interrumpe la respiración"}
                          {swimmerRealOlas === 3 && "3/5 (0.45m) • Marejada / Incómodo: Salpica al respirar, girar cabeza"}
                          {swimmerRealOlas === 4 && "4/5 (0.80m) • Fuerte / Oleaje: Dificultad para orientarse, picado"}
                          {swimmerRealOlas === 5 && "5/5 (1.20m) • Muy Duro / Rompiente: Impide nadar con normalidad"}
                        </div>
                      ) : (
                        <div className="text-[10px] text-right font-bold text-amber-800 italic pt-0.5 animate-pulse">
                          👆 Selecciona del 1 al 5 según cómo sentiste las olas en la orilla
                        </div>
                      )}

                      {/* Semáforo de Desvío en Vivo (Solo si hay ola seleccionada) */}
                      {(() => {
                        if (swimmerRealOlas === null) return null;
                        const swimmerObsWave = swimmerScaleToMeters(swimmerRealOlas) || 0.05;
                        const swimmerAppWave = swimmerForecast ? swimmerForecast.swellH : 0.25;
                        const waveDiff = Math.abs(swimmerObsWave - swimmerAppWave);
                        const waveDiffPct = swimmerObsWave > 0 ? (waveDiff / swimmerObsWave) * 100 : 0;
                        return (
                          <div className="mt-2 p-2 rounded-xl border flex flex-col gap-1 transition-all bg-slate-50/80 border-slate-200/90 shadow-2xs">
                            <div className="flex items-center justify-between text-[10px] font-black">
                              <span className="text-slate-600">📊 Previsión app ({swimmerAppWave.toFixed(2)}m):</span>
                              {waveDiff <= 0.10 ? (
                                <span className="text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                                  🟢 Muy precisa (Δ {waveDiff.toFixed(2)}m)
                                </span>
                              ) : waveDiff <= 0.20 ? (
                                <span className="text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                  🟡 Desvío moderado (Δ {waveDiff.toFixed(2)}m)
                                </span>
                              ) : (
                                <span className="text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse"></span>
                                  🟠 Discrepancia notable (Δ {waveDiff.toFixed(2)}m • {waveDiffPct.toFixed(0)}%)
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {/* Resaca */}
                    <div className="space-y-1">
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-bold text-slate-700">Resaca:</span>
                        <div className="flex gap-1.5">
                          {[1,2,3,4,5].map(v => (
                            <button 
                              type="button" key={v}
                              onClick={() => setSwimmerRealResaca(v)}
                              className={`w-6 h-6 rounded-full font-bold text-xs flex items-center justify-center transition-colors ${swimmerRealResaca === v ? 'bg-red-500 text-white shadow' : 'bg-white text-slate-400 border border-slate-200 hover:bg-slate-100'}`}
                            >
                              {v}
                            </button>
                          ))}
                        </div>
                      </div>
                      {swimmerRealResaca && (
                        <div className="text-[10px] text-right font-bold text-red-500 italic">
                          {swimmerRealResaca === 1 && "1/5 = Sin resaca"}
                          {swimmerRealResaca === 2 && "2/5 = Resaca leve"}
                          {swimmerRealResaca === 3 && "3/5 = Resaca moderada"}
                          {swimmerRealResaca === 4 && "4/5 = Resaca fuerte"}
                          {swimmerRealResaca === 5 && "5/5 = Resaca extrema"}
                        </div>
                      )}

                      {/* Previsión Contextual de Resaca */}
                      {swimmerForecast && (
                        <div className="mt-1.5 p-2 rounded-xl bg-rose-50/70 border border-rose-200/60 flex items-center justify-between text-[10px]">
                          <span className="flex items-center gap-1 font-bold text-rose-900">
                            💡 <span>Previsión app:</span>
                            <span className="font-black text-rose-700 bg-white px-2 py-0.5 rounded-full border border-rose-200 shadow-2xs">
                              {swimmerForecast.ripRisk} ({swimmerForecast.predictedResacaNum}/5)
                            </span>
                          </span>
                          {swimmerRealResaca && (
                            <span className="text-[9px] font-bold">
                              {swimmerRealResaca === swimmerForecast.predictedResacaNum ? (
                                <span className="text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded-full border border-emerald-300">
                                  🎯 Coincide con previsión
                                </span>
                              ) : swimmerRealResaca > swimmerForecast.predictedResacaNum ? (
                                <span className="text-rose-700 bg-rose-100/80 px-2 py-0.5 rounded-full border border-rose-300">
                                  ⚠️ Mayor resaca (+{swimmerRealResaca - swimmerForecast.predictedResacaNum})
                                </span>
                              ) : (
                                <span className="text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded-full border border-blue-300">
                                  📉 Menor resaca (-{swimmerForecast.predictedResacaNum - swimmerRealResaca})
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Corriente */}
                    <div className="space-y-1">
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-bold text-slate-700">Corriente (Deriva):</span>
                        <div className="flex gap-1.5">
                          {[1,2,3,4,5].map(v => (
                            <button 
                              type="button" key={v}
                              onClick={() => setSwimmerRealCorriente(v)}
                              className={`w-6 h-6 rounded-full font-bold text-xs flex items-center justify-center transition-colors ${swimmerRealCorriente === v ? 'bg-indigo-600 text-white shadow' : 'bg-white text-slate-400 border border-slate-200 hover:bg-slate-100'}`}
                            >
                              {v}
                            </button>
                          ))}
                        </div>
                      </div>
                      {swimmerRealCorriente && (
                        <div className="text-[10px] text-right font-bold text-indigo-600 italic">
                          {swimmerRealCorriente === 1 && "1/5 = Sin deriva / corriente"}
                          {swimmerRealCorriente === 2 && "2/5 = Deriva leve"}
                          {swimmerRealCorriente === 3 && "3/5 = Deriva moderada"}
                          {swimmerRealCorriente === 4 && "4/5 = Deriva fuerte"}
                          {swimmerRealCorriente === 5 && "5/5 = Deriva extrema"}
                        </div>
                      )}

                      {/* Previsión Contextual de Deriva */}
                      {swimmerForecast && swimmerForecast.drift && (
                        <div className="mt-1.5 p-2 rounded-xl bg-indigo-50/70 border border-indigo-200/60 flex items-center justify-between text-[10px]">
                          <span className="flex items-center gap-1 font-bold text-indigo-900">
                            💡 <span>Previsión app:</span>
                            <span className="font-black text-indigo-700 bg-white px-2 py-0.5 rounded-full border border-indigo-200 shadow-2xs">
                              {swimmerForecast.drift.icon} {swimmerForecast.driftType === 'poniente' ? 'Poniente' : swimmerForecast.driftType === 'levante' ? 'Levante' : 'Sin Deriva'} {swimmerForecast.drift.velKts ? `(${swimmerForecast.drift.velKts} kt • ${swimmerForecast.drift.nivel})` : ''}
                            </span>
                          </span>
                          {swimmerRealCorriente && (
                            <span className="text-[9px] font-bold">
                              {swimmerRealCorriente === swimmerForecast.predictedCorrienteNum ? (
                                <span className="text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded-full border border-emerald-300">
                                  🎯 Nivel coincide
                                </span>
                              ) : swimmerRealCorriente > swimmerForecast.predictedCorrienteNum ? (
                                <span className="text-indigo-700 bg-indigo-100/80 px-2 py-0.5 rounded-full border border-indigo-300">
                                  📈 Mayor corriente
                                </span>
                              ) : (
                                <span className="text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
                                  📉 Menor corriente
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Sentido de la Corriente Swimmer */}
                      <div className="mt-2 pt-2 border-t border-slate-200/60">
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[9.5px] font-black text-slate-600 uppercase">🧭 Sentido del arrastre / deriva:</span>
                          <span className="text-[9px] font-extrabold text-indigo-700">
                            {swimmerSentidoDeriva === 'poniente' && '⬅️ Hacia Poniente (Torremolinos)'}
                            {swimmerSentidoDeriva === 'levante' && '➡️ Hacia Levante (Málaga/Puerto)'}
                            {swimmerSentidoDeriva === 'none' && '⚪ Sin deriva lateral'}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSwimmerSentidoDeriva(swimmerSentidoDeriva === 'poniente' ? 'none' : 'poniente')}
                            className={`py-2 px-1 rounded-xl text-[9.5px] font-black transition-all border text-center cursor-pointer relative flex flex-col items-center justify-center gap-0.5 ${
                              swimmerSentidoDeriva === 'poniente'
                                ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs ring-2 ring-indigo-400/50'
                                : swimmerForecast?.driftType === 'poniente'
                                ? 'bg-indigo-50/80 text-indigo-700 hover:bg-indigo-100 border-indigo-300 ring-1 ring-indigo-400'
                                : 'bg-white text-slate-600 hover:bg-indigo-50 border-slate-200'
                            }`}
                          >
                            <span>⬅️ Poniente</span>
                            {swimmerForecast?.driftType === 'poniente' && (
                              <span className="text-[7.5px] font-black bg-indigo-200/90 text-indigo-900 px-1 py-0.2 rounded-full border border-indigo-300">
                                ⚡ Previsto
                              </span>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setSwimmerSentidoDeriva('none')}
                            className={`py-2 px-1 rounded-xl text-[9.5px] font-black transition-all border text-center cursor-pointer relative flex flex-col items-center justify-center gap-0.5 ${
                              swimmerSentidoDeriva === 'none'
                                ? 'bg-slate-700 text-white border-slate-800 shadow-xs ring-2 ring-slate-400/50'
                                : swimmerForecast?.driftType === 'none'
                                ? 'bg-slate-100 text-slate-800 hover:bg-slate-200 border-slate-300 ring-1 ring-slate-400'
                                : 'bg-white text-slate-600 hover:bg-slate-100 border-slate-200'
                            }`}
                          >
                            <span>⚪ Sin Deriva</span>
                            {swimmerForecast?.driftType === 'none' && (
                              <span className="text-[7.5px] font-black bg-slate-200 text-slate-800 px-1 py-0.2 rounded-full border border-slate-300">
                                ⚡ Previsto
                              </span>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setSwimmerSentidoDeriva(swimmerSentidoDeriva === 'levante' ? 'none' : 'levante')}
                            className={`py-2 px-1 rounded-xl text-[9.5px] font-black transition-all border text-center cursor-pointer relative flex flex-col items-center justify-center gap-0.5 ${
                              swimmerSentidoDeriva === 'levante'
                                ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs ring-2 ring-indigo-400/50'
                                : swimmerForecast?.driftType === 'levante'
                                ? 'bg-indigo-50/80 text-indigo-700 hover:bg-indigo-100 border-indigo-300 ring-1 ring-indigo-400'
                                : 'bg-white text-slate-600 hover:bg-indigo-50 border-slate-200'
                            }`}
                          >
                            <span>➡️ Levante</span>
                            {swimmerForecast?.driftType === 'levante' && (
                              <span className="text-[7.5px] font-black bg-indigo-200/90 text-indigo-900 px-1 py-0.2 rounded-full border border-indigo-300">
                                ⚡ Previsto
                              </span>
                            )}
                          </button>
                        </div>
                      </div>
                    </div>

                  {/* Medusas */}
                  <div className="flex justify-between items-center pt-1 border-t border-slate-200/50">
                    <span className="font-bold text-slate-700 flex items-center gap-1">🪼 Medusas:</span>
                    <div className="flex gap-1">
                      {['Ninguna', 'Pocas', 'Muchas'].map(v => (
                        <button 
                          type="button" key={v}
                          onClick={() => setSwimmerMedusas(v)}
                          className={`px-2.5 py-1 rounded-full font-bold text-[10px] flex items-center justify-center transition-colors ${swimmerMedusas === v ? 'bg-rose-500 text-white shadow' : 'bg-white text-slate-400 border border-slate-200 hover:bg-slate-50'}`}
                        >
                          {v === 'Muchas' ? 'Muchas 🚩' : v}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Limpieza */}
                  <div className="flex justify-between items-center pt-1 border-t border-slate-200/50">
                    <span className="font-bold text-slate-700 flex items-center gap-1">🧼 Agua:</span>
                    <div className="flex gap-1">
                      {['Limpia', 'Turbia', 'Sucia'].map(v => (
                        <button 
                          type="button" key={v}
                          onClick={() => setSwimmerAgua(v)}
                          className={`px-2.5 py-1 rounded-full font-bold text-[10px] flex items-center justify-center transition-colors ${swimmerAgua === v ? 'bg-emerald-600 text-white shadow' : 'bg-white text-slate-400 border border-slate-200 hover:bg-slate-50'}`}
                        >
                          {v === 'Sucia' ? 'Sucia ⚠️' : v}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                    {swimmerIsOnlyMessage ? 'Mensaje o aviso de la comunidad (Obligatorio)' : 'Comentario o sensaciones (Opcional)'}
                  </label>
                  <textarea 
                    value={swimmerSensaciones}
                    onChange={(e) => setSwimmerSensaciones(e.target.value)}
                    placeholder={swimmerIsOnlyMessage ? "Ej. '¿Quién se apunta a nadar a las 19:00?' o 'Mar de fondo fuerte, precaución hoy...'" : "Ej. 'El agua estaba plato pero fría, no hay medusas hoy...'"}
                    required={swimmerIsOnlyMessage}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 h-16 outline-none focus:border-blue-500"
                    maxLength={1500}
                  />
                </div>

                {/* TARJETA DE CONFIRMACIÓN RESUMEN ANTES DE ENVIAR (PUNTO 3) */}
                {swimmerIsOnlyMessage ? (
                  <div className="bg-slate-50 p-2.5 rounded-2xl border border-slate-200 text-xs space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-black uppercase text-slate-500">
                      <span>📋 Resumen del Envío</span>
                      <span className="text-indigo-600 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full font-bold">📢 Mensaje a la Comunidad</span>
                    </div>
                    <p className="text-[10.5px] text-slate-600 font-medium">
                      {swimmerName && swimmerName.trim() ? (
                        <>Publicarás este aviso como <b>{swimmerName.trim()}</b> en el muro de la comunidad sin enviar datos físicos de oleaje.</>
                      ) : (
                        <>Publicarás este aviso como <b>Anónimo</b> en el muro de la comunidad sin enviar datos físicos de oleaje.</>
                      )}
                    </p>
                  </div>
                ) : (
                  <div className={`p-2.5 rounded-2xl border text-xs space-y-2 transition-all ${
                    swimmerRealOlas === null 
                      ? 'bg-amber-50/90 border-amber-300 text-amber-950 shadow-xs' 
                      : 'bg-slate-50 border-slate-200 text-slate-900'
                  }`}>
                    <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider">
                      <span className="flex items-center gap-1 text-slate-700">
                        📋 <span>Resumen de tu Reporte</span>
                      </span>
                      {swimmerRealOlas === null ? (
                        <span className="text-[9px] bg-amber-200 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-full font-black animate-pulse">
                          ⚠️ Falta seleccionar olas
                        </span>
                      ) : (
                        <span className="text-[9px] bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-full font-black flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>
                          ✓ Listo para Enviar
                        </span>
                      )}
                    </div>

                    {/* Fila 1: Estado del Mar (Olas, Resaca y Deriva con Acierto) */}
                    <div className="grid grid-cols-3 gap-1.5 text-center">
                      {/* Olas */}
                      <div className={`p-1.5 rounded-xl border flex flex-col justify-between ${
                        swimmerRealOlas === null 
                          ? 'bg-amber-100/80 border-amber-300 text-amber-900' 
                          : 'bg-white border-slate-200 text-slate-800 shadow-2xs'
                      }`}>
                        <span className="text-[8px] font-bold uppercase opacity-75 block">🌊 Olas</span>
                        <strong className="text-[9.5px] font-black block my-0.5 leading-tight">
                          {swimmerRealOlas === 1 && "1 • Balsa (0.05m)"}
                          {swimmerRealOlas === 2 && "2 • Rizado (0.20m)"}
                          {swimmerRealOlas === 3 && "3 • Marejada (0.45m)"}
                          {swimmerRealOlas === 4 && "4 • Olas (0.80m)"}
                          {swimmerRealOlas === 5 && "5 • Rompiente (>1m)"}
                          {swimmerRealOlas === null && "⚠️ Sin Marcar"}
                        </strong>
                        <span className="text-[7.5px] font-extrabold text-slate-400 block truncate">
                          {swimmerForecast ? `Prev: ${swimmerForecast.swellH.toFixed(2)}m` : 'Orilla'}
                        </span>
                      </div>

                      {/* Resaca */}
                      <div className="p-1.5 rounded-xl bg-white border border-slate-200 text-slate-800 shadow-2xs flex flex-col justify-between">
                        <span className="text-[8px] font-bold uppercase opacity-75 block">⚠️ Resaca</span>
                        <strong className="text-[9.5px] font-black block my-0.5 leading-tight text-red-600">
                          {swimmerRealResaca === 1 && "1/5 • Nula"}
                          {swimmerRealResaca === 2 && "2/5 • Leve"}
                          {swimmerRealResaca === 3 && "3/5 • Media"}
                          {swimmerRealResaca === 4 && "4/5 • Fuerte"}
                          {swimmerRealResaca === 5 && "5/5 • Extrema"}
                        </strong>
                        {swimmerForecast ? (
                          swimmerRealResaca === swimmerForecast.predictedResacaNum ? (
                            <span className="text-[7.5px] font-black bg-emerald-100 text-emerald-800 px-1 py-0.2 rounded block truncate">
                              ✓ Coincide
                            </span>
                          ) : (
                            <span className="text-[7.5px] font-bold bg-slate-100 text-slate-500 px-1 py-0.2 rounded block truncate">
                              ≠ Prev: {swimmerForecast.predictedResacaNum}/5
                            </span>
                          )
                        ) : (
                          <span className="text-[7.5px] text-slate-400 block truncate">Fondo</span>
                        )}
                      </div>

                      {/* Deriva / Sentido */}
                      <div className="p-1.5 rounded-xl bg-white border border-slate-200 text-slate-800 shadow-2xs flex flex-col justify-between">
                        <span className="text-[8px] font-bold uppercase opacity-75 block">🧭 Deriva</span>
                        <strong className="text-[9.5px] font-black block my-0.5 leading-tight text-indigo-700 truncate">
                          {swimmerSentidoDeriva === 'poniente' ? '⬅️ Poniente' : swimmerSentidoDeriva === 'levante' ? '➡️ Levante' : '⚪ Sin Deriva'}
                        </strong>
                        {swimmerForecast ? (
                          swimmerSentidoDeriva === swimmerForecast.driftType ? (
                            <span className="text-[7.5px] font-black bg-emerald-100 text-emerald-800 px-1 py-0.2 rounded block truncate">
                              🎯 Acierto
                            </span>
                          ) : (
                            <span className="text-[7.5px] font-bold bg-slate-100 text-slate-500 px-1 py-0.2 rounded block truncate">
                              ≠ Prev: {swimmerForecast.driftType === 'poniente' ? 'Poniente' : swimmerForecast.driftType === 'levante' ? 'Levante' : 'Sin Deriva'}
                            </span>
                          )
                        ) : (
                          <span className="text-[7.5px] text-slate-400 block truncate">Lateral</span>
                        )}
                      </div>
                    </div>

                    {/* Fila 2: Entorno y Firma (Medusas, Agua y Autor) */}
                    <div className="grid grid-cols-3 gap-1.5 text-center">
                      <div className="p-1.5 rounded-xl bg-white border border-slate-200 text-slate-800 shadow-2xs">
                        <span className="text-[8px] font-bold block uppercase opacity-75">🪼 Medusas</span>
                        <strong className="text-[10px] font-black block mt-0.5 leading-tight">
                          {swimmerMedusas}
                        </strong>
                      </div>

                      <div className="p-1.5 rounded-xl bg-white border border-slate-200 text-slate-800 shadow-2xs">
                        <span className="text-[8px] font-bold block uppercase opacity-75">💧 Agua</span>
                        <strong className="text-[10px] font-black block mt-0.5 leading-tight">
                          {swimmerAgua}
                        </strong>
                      </div>

                      <div className="p-1.5 rounded-xl bg-white border border-slate-200 text-slate-800 shadow-2xs">
                        <span className="text-[8px] font-bold block uppercase opacity-75">👤 Firma</span>
                        <strong className="text-[10px] font-black block mt-0.5 leading-tight text-indigo-700 truncate">
                          {swimmerName && swimmerName.trim() ? swimmerName.trim() : 'Anónimo'}
                        </strong>
                      </div>
                    </div>

                    {swimmerRealOlas === null && (
                      <p className="text-[9.5px] text-amber-800 font-bold text-center pt-0.5">
                        Por favor, marca arriba del 1 al 5 las olas que has percibido en la orilla.
                      </p>
                    )}
                  </div>
                )}

                {swimmerReportStatus && (
                  <div className={`p-3 rounded-xl text-xs font-bold text-center border ${swimmerReportStatus.type === 'success' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-600 border-red-200'}`}>
                    {swimmerReportStatus.text}
                  </div>
                )}

                <button 
                  type="submit"
                  disabled={isSendingSwimmerReport}
                  className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 rounded-xl transition-all shadow-md text-xs flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {isSendingSwimmerReport && <Loader2 size={14} className="animate-spin" />}
                  {(() => {
                    const cleanName = swimmerName ? swimmerName.trim() : '';
                    const shortName = cleanName.length > 18 ? `${cleanName.substring(0, 16)}...` : cleanName;
                    if (swimmerIsOnlyMessage) {
                      return cleanName 
                        ? `Publicar Mensaje como ${shortName} 🚀`
                        : 'Publicar Mensaje Anónimo 🚀';
                    }
                    return cleanName
                      ? `Enviar Reporte como ${shortName} 🚀`
                      : 'Enviar Reporte Anónimo 🚀';
                  })()}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
      {/* Footer con Contador de Visitas */}
      <footer className="w-full text-center py-6 mt-8 border-t border-slate-100 text-[10px] font-bold text-slate-400/70 tracking-wide uppercase flex flex-col sm:flex-row items-center justify-center gap-1.5 select-none">
        <span>© {new Date().getFullYear()} OpenWater Tracker Málaga</span>
        <span className="hidden sm:inline">•</span>
        <span>Club de Nado Aliquindoi</span>
        {totalVisits > 0 && (
          <>
            <span className="hidden sm:inline">•</span>
            <span className="bg-slate-50 border border-slate-200/50 px-2 py-0.5 rounded text-[9px] text-slate-500 font-extrabold normal-case">
              👥 {totalVisits.toLocaleString('es-ES')} visitas
            </span>
          </>
        )}
      </footer>
      <Analytics />
    </div>
  );
}

