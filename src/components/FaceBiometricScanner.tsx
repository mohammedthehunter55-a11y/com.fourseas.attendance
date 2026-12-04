import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, RefreshCw, ScanFace, XCircle } from 'lucide-react';

interface FaceBiometricScannerProps {
  mode: 'enroll' | 'verify';
  employeeName: string;
  referenceImageDataUrl?: string;
  actionLabel: string;
  disabled?: boolean;
  onSuccess: (result: {
    capturedDataUrl: string;
    confidence: number;
    reasonAr: string;
  }) => Promise<void> | void;
}

export const FaceBiometricScanner: React.FC<FaceBiometricScannerProps> = ({
  mode,
  employeeName,
  referenceImageDataUrl,
  actionLabel,
  disabled = false,
  onSuccess,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const startCamera = async () => {
    setCameraError(null);
    setCameraReady(false);
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraReady(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
        setCameraError('يرجى السماح بصلاحية الكاميرا من إعدادات المتصفح لاستخدام بصمة الوجه.');
      } else {
        setCameraError('تعذر تشغيل الكاميرا الأمامية على هذا الجهاز. تأكد من توصيل كاميرا فعالة.');
      }
    }
  };

  useEffect(() => {
    startCamera();
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const captureAndVerify = async () => {
    if (!videoRef.current || !cameraReady || verifying || disabled) return;
    setVerifying(true);
    setFeedback(null);

    try {
      const video = videoRef.current;
      const size = 320;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('تعذر تجهيز إطار الكاميرا.');

      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      const minSide = Math.min(vw, vh);
      const sx = (vw - minSide) / 2;
      const sy = (vh - minSide) / 2;

      ctx.drawImage(video, sx, sy, minSide, minSide, 0, 0, size, size);
      const liveImageDataUrl = canvas.toDataURL('image/jpeg', 0.72);

      const res = await fetch('/api/face-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          liveImageDataUrl,
          referenceImageDataUrl,
          employeeName,
        }),
      });

      const data = (await res.json()) as {
        matched?: boolean;
        confidence?: number;
        reasonAr?: string;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || 'فشل التحقق من بصمة الوجه.');
      }

      if (!data.matched) {
        setFeedback({
          type: 'error',
          message:
            data.reasonAr ||
            'لم تتطابق بصمة الوجه أو لم تكن الإضاءة واضحة. يرجى النظر مباشرة للكاميرا والمحاولة مرة أخرى.',
        });
        return;
      }

      const confidence = typeof data.confidence === 'number' ? data.confidence : 95;
      const reasonAr = data.reasonAr || 'تم التحقق من بصمة الوجه بنجاح.';
      setFeedback({
        type: 'success',
        message: `${reasonAr} (${Math.round(confidence)}%)`,
      });

      await onSuccess({
        capturedDataUrl: liveImageDataUrl,
        confidence,
        reasonAr,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'تعذر إتمام بصمة الوجه.',
      });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-2xl bg-slate-950 border border-slate-800 aspect-4/3 max-w-md mx-auto">
        <video
          ref={videoRef}
          playsInline
          muted
          className="w-full h-full object-cover scale-x-[-1]"
        />

        {/* Biometric Alignment Guide */}
        {cameraReady && !cameraError && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="w-44 h-56 rounded-[50%] border-2 border-amber-400/80 shadow-[0_0_0_9999px_rgba(11,19,36,0.42)]" />
          </div>
        )}

        {cameraError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-950/90 text-white">
            <Camera className="w-9 h-9 text-amber-400 mb-3" />
            <p className="text-sm font-semibold">{cameraError}</p>
            <button
              type="button"
              onClick={startCamera}
              className="mt-4 min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
            >
              <RefreshCw className="w-4 h-4" />
              إعادة تشغيل الكاميرا
            </button>
          </div>
        )}

        {!cameraReady && !cameraError && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 text-slate-200 text-sm">
            جاري تشغيل الكاميرا الأمامية...
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <XCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          )}
          <span className="font-medium leading-relaxed">{feedback.message}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
        <button
          type="button"
          onClick={captureAndVerify}
          disabled={!cameraReady || verifying || disabled}
          className="min-h-[48px] w-full sm:w-auto sm:min-w-[260px] inline-flex items-center justify-center gap-2.5 rounded-xl bg-slate-900 px-6 py-3 text-sm font-bold text-white hover:bg-slate-800 active:scale-[0.99] transition-all disabled:opacity-50"
        >
          <ScanFace className="w-5 h-5 text-amber-400" />
          <span>{verifying ? 'جاري فحص بصمة الوجه...' : actionLabel}</span>
        </button>

        <button
          type="button"
          onClick={startCamera}
          disabled={verifying}
          className="min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="w-4 h-4" />
          تحديث الكاميرا
        </button>
      </div>
    </div>
  );
};
