// api/send-push.js
// Despachador Serverless Vercel de Notificaciones Web Push (VAPID)
import webpush from 'web-push';

const VAPID_PUBLIC_KEY = (process.env.VAPID_PUBLIC_KEY || "BBd2zgCtf2M_SnXfMy4WC6QScpQEt1R2317LqJiAWQbc19LBSIXcSsxLgRoZiNwz2ZNTw0JedEFnxuPRTVBWKh0").trim();
// La clave privada se lee EXCLUSIVAMENTE de las variables de entorno secretas de Vercel (limpia de comillas y espacios)
const VAPID_PRIVATE_KEY = (process.env.VAPID_PRIVATE_KEY || '').trim().replace(/^["']|["']$/g, '');
const VAPID_SUBJECT = (process.env.VAPID_SUBJECT || "mailto:contacto@openwatertracker.es").trim();

let vapidConfigured = false;
function ensureVapidConfig() {
  if (!vapidConfigured) {
    if (!VAPID_PRIVATE_KEY) {
      throw new Error('Falta la variable de entorno secreta VAPID_PRIVATE_KEY en Vercel (Project Settings > Environment Variables).');
    }
    webpush.setVapidDetails(
      VAPID_SUBJECT,
      VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY
    );
    vapidConfigured = true;
  }
}

const PUSH_API_SECRET = (process.env.PUSH_API_SECRET || '').trim();

const ALLOWED_PUSH_ENDPOINT_REGEX = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w.-]+\.push\.services\.mozilla\.com|web\.push\.apple\.com|[\w.-]+\.notify\.windows\.com)\//i;

function isAllowedOrigin(origin, host) {
  if (!origin) return true; // Peticiones server-to-server (ej. Google Apps Script) no envían Origin
  try {
    const oUrl = new URL(origin);
    if (host && oUrl.host === host) return true;
    if (oUrl.hostname === 'localhost' || oUrl.hostname === '127.0.0.1') return true;
    if (oUrl.hostname.endsWith('.vercel.app') || oUrl.hostname.endsWith('openwatertracker.es')) return true;
  } catch (e) {}
  return false;
}

export default async function handler(req, res) {
  const origin = req.headers?.origin || '';
  const host = req.headers?.host || '';

  if (origin && isAllowedOrigin(origin, host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'OPTIONS,POST');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Push-Secret'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  if (origin && !isAllowedOrigin(origin, host)) {
    return res.status(403).json({ error: 'Origen no autorizado.' });
  }

  try {
    ensureVapidConfig();

    const { subscriptions, payload, secret } = req.body || {};

    if (!subscriptions || !Array.isArray(subscriptions) || subscriptions.length === 0) {
      return res.status(400).json({ error: 'Falta array de subscriptions.' });
    }
    if (subscriptions.length > 200) {
      return res.status(400).json({ error: 'Límite máximo de 200 suscripciones por lote.' });
    }

    // Si PUSH_API_SECRET está configurado en Vercel, exigirlo para envíos masivos o server-to-server
    // (se permite autoprueba same-origin de 1 solo dispositivo desde la propia web)
    const isSameOriginSelfTest = Boolean(origin && host && (() => {
      try { return new URL(origin).host === host; } catch (e) { return false; }
    })() && subscriptions.length === 1);

    if (PUSH_API_SECRET && !isSameOriginSelfTest) {
      const authHeader = String(req.headers?.authorization || '');
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const providedSecret = String(req.headers?.['x-push-secret'] || bearerToken || secret || '').trim();
      if (providedSecret !== PUSH_API_SECRET) {
        return res.status(401).json({ error: 'No autorizado: falta credencial PUSH_API_SECRET válida.' });
      }
    }

    // Validar que todos los endpoints pertenecen a servicios Web Push legítimos
    const validSubscriptions = subscriptions.filter(
      (sub) => sub && typeof sub.endpoint === 'string' && ALLOWED_PUSH_ENDPOINT_REGEX.test(sub.endpoint)
    );
    if (validSubscriptions.length === 0) {
      return res.status(400).json({ error: 'Ningún endpoint Web Push válido en subscriptions.' });
    }

    // Sanitizar URL destino para impedir redirecciones phishing externas (solo rutas relativas internas '/')
    const rawUrl = typeof payload?.url === 'string' ? payload.url.trim() : '/';
    const safeUrl = (rawUrl.startsWith('/') && !rawUrl.startsWith('//')) ? rawUrl.slice(0, 200) : '/';

    const notificationPayload = JSON.stringify({
      title: String(payload?.title || '🌊 OpenWater Tracker Málaga').slice(0, 120),
      body: String(payload?.body || 'Nueva alerta marítima disponible.').slice(0, 400),
      icon: '/icon-192.png',
      badge: '/badge-72.png',
      url: safeUrl
    });

    const pushOptions = {
      TTL: 86400, // 24 horas
      urgency: 'high' // Máxima prioridad para despertar pantalla en reposo
    };

    const results = await Promise.allSettled(
      validSubscriptions.map(sub => webpush.sendNotification(sub, notificationPayload, pushOptions))
    );

    const sent = results.filter(r => r.status === 'fulfilled').length;
    const failed = results.filter(r => r.status === 'rejected').length;

    const failedDetails = [];
    const deadEndpoints = [];

    results.forEach((r, idx) => {
      if (r.status === 'rejected') {
        const statusCode = r.reason?.statusCode || 500;
        const rawBody = r.reason?.body;
        const bodyStr = typeof rawBody === 'string' ? rawBody : (rawBody ? JSON.stringify(rawBody) : '');
        const ep = validSubscriptions[idx]?.endpoint || '';
        
        let errorDesc = `HTTP ${statusCode}`;
        if (bodyStr) {
          errorDesc += `: ${bodyStr}`;
        } else if (r.reason?.message) {
          errorDesc += `: ${r.reason.message}`;
        }

        failedDetails.push({ endpoint: ep, statusCode, error: errorDesc });
        if (statusCode === 410 || statusCode === 404) {
          deadEndpoints.push(ep);
        }
      }
    });

    if (failedDetails.length > 0) {
      console.warn(`[Vercel SendPush] ${failed} fallos de entrega detectados:`, JSON.stringify(failedDetails));
    }

    return res.status(200).json({
      success: true,
      sent,
      failed,
      total: validSubscriptions.length,
      deadEndpoints,
      errors: failedDetails.slice(0, 10)
    });
  } catch (error) {
    console.error('Error enviando web push:', error);
    return res.status(500).json({ error: error.message || 'Error interno en despacho push.' });
  }
}
