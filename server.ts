import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'fourseas-attendance' });
  });

  app.post('/api/face-verify', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: 'خدمة التحقق بالوجه غير مهيأة حالياً (مفتاح الخدمة غير متوفر).',
        });
      }

      const { mode, liveImageDataUrl, referenceImageDataUrl, employeeName } = req.body as {
        mode?: 'enroll' | 'verify';
        liveImageDataUrl?: string;
        referenceImageDataUrl?: string;
        employeeName?: string;
      };

      if (!liveImageDataUrl || typeof liveImageDataUrl !== 'string') {
        return res.status(400).json({ error: 'الصورة المباشرة من الكاميرا مطلوبة.' });
      }

      const livePart = parseDataUrl(liveImageDataUrl);
      if (!livePart) {
        return res.status(400).json({ error: 'صيغة الصورة المباشرة غير صالحة.' });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      if (mode === 'enroll') {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              { inlineData: livePart },
              {
                text: `Evaluate this portrait capture for biometric attendance enrollment for employee "${employeeName || 'Staff'}". Check if a single real human face is clearly visible, centered, unobstructed, and properly lit (not a blank frame, covered face, or multiple faces). Respond strictly in JSON.`,
              },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                matched: {
                  type: Type.BOOLEAN,
                  description: 'True if a single clear human face is visible and suitable for enrollment.',
                },
                confidence: {
                  type: Type.NUMBER,
                  description: 'Face clarity and quality score from 0 to 100.',
                },
                reasonAr: {
                  type: Type.STRING,
                  description: 'Short clear Arabic explanation for the user.',
                },
              },
              required: ['matched', 'confidence', 'reasonAr'],
            },
          },
        });

        const parsed = JSON.parse((response.text ?? '{}').trim());
        return res.json(parsed);
      }

      if (!referenceImageDataUrl || typeof referenceImageDataUrl !== 'string') {
        return res.status(400).json({ error: 'صورة المرجع المسجلة للموظف غير موجودة.' });
      }

      const refPart = parseDataUrl(referenceImageDataUrl);
      if (!refPart) {
        return res.status(400).json({ error: 'صيغة صورة المرجع غير صالحة.' });
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            { inlineData: refPart },
            { inlineData: livePart },
            {
              text: `Compare Image 1 (enrolled reference face for "${employeeName || 'Employee'}") and Image 2 (live attendance camera capture). Verify: (1) Image 2 shows a real live person looking at the camera (not blank/dark/blocked), and (2) Image 1 and Image 2 depict the same individual based on facial structure, eyes, nose, jawline, and proportions. Be fair to minor lighting/angle/glasses differences while rejecting clearly different people or obscured faces. Respond strictly in JSON.`,
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              matched: {
                type: Type.BOOLEAN,
                description: 'True only if both images show the same person with sufficient clarity.',
              },
              confidence: {
                type: Type.NUMBER,
                description: 'Identity match confidence score from 0 to 100.',
              },
              reasonAr: {
                type: Type.STRING,
                description: 'Short clear Arabic verification message.',
              },
            },
            required: ['matched', 'confidence', 'reasonAr'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      return res.json(parsed);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'حدث خطأ أثناء التحقق من بصمة الوجه.';
      console.error('Face verification error:', message);
      return res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Four Seas Attendance server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
