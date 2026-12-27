import React, { useEffect, useRef } from 'react';

interface AudioVisualizerProps {
  analyser: AnalyserNode | null;
  isPlaying: boolean;
  theme?: string;
  className?: string;
  barColor?: string;
  visualizerStyle?: 'bars' | 'wave' | 'pulse';
}

export const AudioVisualizer: React.FC<AudioVisualizerProps> = ({
  analyser,
  isPlaying,
  className = '',
  barColor = '#1ed760',
  visualizerStyle = 'bars',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameId = useRef<number | null>(null);
  const sizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 280, h: 48, dpr: 2 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Match internal bitmap resolution to container × max(2, devicePixelRatio) for razor-sharp 4K output
    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width || 280));
      const h = Math.max(1, Math.round(rect.height || 48));
      const dpr = Math.max(2, Math.min(4, window.devicePixelRatio || 2));
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      sizeRef.current = { w, h, dpr };
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(canvas);

    let bufferLength = 64;
    let dataArray = new Uint8Array(bufferLength);

    if (analyser) {
      analyser.fftSize = 128;
      bufferLength = analyser.frequencyBinCount;
      dataArray = new Uint8Array(bufferLength);
    }

    const render = () => {
      animFrameId.current = requestAnimationFrame(render);

      const { w: width, h: height, dpr } = sizeRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      let hasLiveAudio = false;
      if (analyser && isPlaying) {
        analyser.getByteFrequencyData(dataArray);
        for (let i = 0; i < bufferLength; i++) {
          if (dataArray[i] > 3) {
            hasLiveAudio = true;
            break;
          }
        }
      }

      if (!hasLiveAudio) {
        if (isPlaying) {
          const t = Date.now() * 0.005;
          for (let i = 0; i < bufferLength; i++) {
            const beat = (Math.sin(t * 1.8) * 0.5 + 0.5) * 0.4;
            const harmonic = (Math.sin(t * 2.5 + i * 0.3) * 0.35 + 0.5) * 0.35;
            const sub = (Math.cos(t * 0.7 + i * 0.15) * 0.5 + 0.5) * 0.25;
            const norm = beat + harmonic + sub;
            dataArray[i] = Math.max(18, Math.min(235, Math.floor(norm * 255)));
          }
        } else {
          for (let i = 0; i < bufferLength; i++) {
            dataArray[i] = Math.sin(Date.now() * 0.003 + i * 0.2) * 5 + 8;
          }
        }
      }

      if (visualizerStyle === 'wave') {
        ctx.beginPath();
        const points = Math.floor(bufferLength / 2);
        const sliceWidth = width / Math.max(1, points - 1);
        for (let i = 0; i < points; i++) {
          const v = dataArray[i] / 255.0;
          const x = i * sliceWidth;
          const y = height / 2 + (v - 0.5) * height * 0.85;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = barColor;
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      } else if (visualizerStyle === 'pulse') {
        const dotCount = Math.max(10, Math.min(28, Math.floor(width / 10)));
        const spacing = width / dotCount;
        for (let i = 0; i < dotCount; i++) {
          const dataIndex = Math.floor((i / dotCount) * (bufferLength / 1.5));
          const value = dataArray[dataIndex] || 0;
          const percent = value / 255;
          const maxR = Math.max(1.8, Math.min(height * 0.34, spacing * 0.34));
          const radius = Math.max(1.4, percent * maxR);
          ctx.beginPath();
          ctx.arc(i * spacing + spacing / 2, height / 2, radius, 0, Math.PI * 2);
          ctx.fillStyle = barColor;
          ctx.fill();
        }
      } else {
        const barCount = Math.max(16, Math.min(40, Math.floor(width / 6.5)));
        const gap = 2.5;
        const barWidth = Math.max(1.5, (width - gap * (barCount - 1)) / barCount);

        for (let i = 0; i < barCount; i++) {
          const dataIndex = Math.floor((i / barCount) * (bufferLength / 1.5));
          const value = dataArray[dataIndex] || 0;
          const percent = value / 255;
          const barHeight = Math.max(2, percent * height * 0.92);
          const x = i * (barWidth + gap);
          const y = height - barHeight;
          const radius = Math.min(barWidth / 2, 2.5);

          ctx.fillStyle = barColor;
          ctx.globalAlpha = 0.45 + percent * 0.55;
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barHeight, radius);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
    };

    render();

    return () => {
      ro.disconnect();
      if (animFrameId.current) {
        cancelAnimationFrame(animFrameId.current);
      }
    };
  }, [analyser, isPlaying, barColor, visualizerStyle]);

  return (
    <canvas
      ref={canvasRef}
      className={`block w-full h-full ${className}`}
    />
  );
};
