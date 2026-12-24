// api/lifeguard-ai.js
// Proxy Serverless Vercel para Socorrista Virtual IA (Gemini) — oculta la API Key al navegador (Hito 53.11)

export default async function handler(req, res) {
  const origin = req.headers?.origin || '';
  const host = req.headers?.host || '';

  if (origin) {
    try {
      const oUrl = new URL(origin);
      const allowed = (host && oUrl.host === host) || oUrl.hostname === 'localhost' || oUrl.hostname === '127.0.0.1' || oUrl.hostname.endsWith('.vercel.app') || oUrl.hostname.endsWith('openwatertracker.es');
      if (allowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
    } catch (e) {}
  }
  res.setHeader('Access-Control-Allow-Methods', 'OPTIONS,POST');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed. Use POST.' });
  }

  const apiKey = (process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(503).json({ success: false, error: 'Falta GEMINI_API_KEY en variables de entorno de Vercel.' });
  }

  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (!prompt || prompt.length > 2500) {
    return res.status(400).json({ success: false, error: 'Prompt inválido o demasiado largo.' });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }]
        }),
        signal: controller.signal
      }
    );

    clearTimeout(timeoutId);

    const rawText = await response.text();
    let result = null;
    try {
      result = JSON.parse(rawText);
    } catch (e) {
      throw new Error(`Respuesta no JSON de Gemini (HTTP ${response.status})`);
    }

    if (!response.ok) {
      throw new Error(result?.error?.message || `Error HTTP ${response.status} de Gemini`);
    }

    const adviceText = result?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!adviceText) {
      throw new Error('La IA no devolvió texto válido.');
    }

    return res.status(200).json({ success: true, text: adviceText });
  } catch (err) {
    clearTimeout(timeoutId);
    const msg = err?.name === 'AbortError' ? 'Timeout esperando respuesta de Gemini (>12s).' : (err?.message || 'Error interno en Socorrista IA.');
    return res.status(500).json({ success: false, error: msg });
  }
}
