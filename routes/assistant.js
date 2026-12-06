import { GoogleGenAI } from '@google/genai';
import { Router } from 'express';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { store } from '../services/store.js';

export const assistantRouter = Router();

async function generateWithRetry(ai, contents, systemInstruction, attempts = 3) {
  let lastError;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: { systemInstruction },
      });
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (!/503|UNAVAILABLE|429|RESOURCE_EXHAUSTED/i.test(msg) || i === attempts - 1) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw lastError;
}

assistantRouter.post('/suggest', requireAuth, async (req, res) => {
  try {
    const { message, language = 'en' } = req.body || {};
    if (typeof message !== 'string' || !message.trim()) {
      res.status(400).json({ success: false, message: 'Message is required.' });
      return;
    }

    if (!env.geminiApiKey) {
      res.status(503).json({
        success: false,
        message:
          'GEMINI_API_KEY is not configured in Settings > Secrets. Add a Gemini API key to use the Sahulat AI Assistant.',
      });
      return;
    }

    const [services, profiles] = await Promise.all([
      store.listServices(),
      store.listProviderProfiles(),
    ]);
    const profileMap = new Map(profiles.map((p) => [p._id, p]));
    const catalogSummary = services.slice(0, 15).map((s) => ({
      id: s._id,
      title: s.title,
      category: s.category,
      pricePKR: s.price,
      city: s.city,
      area: s.area,
      verified: profileMap.get(s.providerProfile)?.verificationStatus === 'verified',
    }));

    const ai = new GoogleGenAI({
      apiKey: env.geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const response = await generateWithRetry(
      ai,
      `User role: ${req.authUser.role}. Preferred language: ${
        language === 'ur' ? 'Urdu (with clear Roman Urdu or Urdu script)' : 'English'
      }.\nLive Sahulat catalog:\n${JSON.stringify(catalogSummary)}\n\nUser request: ${message.trim()}`,
      'You are the Sahulat Assistant for a Pakistani household and health services platform. Answer concisely, helpfully, and accurately using only the live Sahulat catalog provided. Recommend relevant verified services with PKR prices and areas when helpful.'
    );

    res.json({
      success: true,
      reply: response.text || 'I could not generate a response right now.',
    });
  } catch (err) {
    const raw = err instanceof Error ? err.message : 'Assistant request failed.';
    const friendly = /503|UNAVAILABLE/i.test(raw)
      ? 'The AI model is temporarily busy due to high demand. Please try again in a few seconds.'
      : raw;
    res.status(503).json({
      success: false,
      message: friendly,
    });
  }
});
