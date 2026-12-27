import React, { useEffect, useRef, useState } from 'react';
import { Disc3 } from 'lucide-react';

interface LoginLandingProps {
  onAuthenticated: () => void;
}

interface ProvidersStatus {
  twitchConfigured: boolean;
  discordConfigured: boolean;
}

export const LoginLanding: React.FC<LoginLandingProps> = ({ onAuthenticated }) => {
  const [providers, setProviders] = useState<ProvidersStatus | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [loadingProvider, setLoadingProvider] = useState<'discord' | 'twitch' | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const spotRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const edgeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    fetch('/api/auth/providers')
      .then((r) => r.json())
      .then((d) => setProviders(d))
      .catch(() => {});

    const onMessage = async (e: MessageEvent) => {
      if (e.data?.type === 'auth_updated') {
        const res = await fetch('/api/auth/me');
        const data = await res.json();
        if (data.authenticated) {
          onAuthenticated();
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onAuthenticated]);

  // Smooth mouse-reactive spotlight + micro-tilt (desktop fine pointers only, zero React re-renders)
  useEffect(() => {
    const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!canHover || reduceMotion) return;

    const target = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    const current = { x: target.x, y: target.y };
    let rafId = 0;

    const onMove = (e: PointerEvent) => {
      target.x = e.clientX;
      target.y = e.clientY;
    };

    const tick = () => {
      current.x += (target.x - current.x) * 0.12;
      current.y += (target.y - current.y) * 0.12;

      if (spotRef.current) {
        spotRef.current.style.transform = `translate3d(${current.x - 320}px, ${current.y - 320}px, 0)`;
      }

      if (cardRef.current) {
        const rect = cardRef.current.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = Math.max(-1, Math.min(1, (current.x - cx) / (rect.width * 0.9)));
        const dy = Math.max(-1, Math.min(1, (current.y - cy) / (rect.height * 0.9)));
        cardRef.current.style.transform = `perspective(900px) rotateY(${dx * 3}deg) rotateX(${-dy * 3}deg)`;

        if (edgeRef.current) {
          const lx = current.x - rect.left;
          const ly = current.y - rect.top;
          edgeRef.current.style.background = `radial-gradient(280px circle at ${lx}px ${ly}px, rgba(255,255,255,0.14), transparent 70%)`;
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    rafId = requestAnimationFrame(tick);
    return () => {
      window.removeEventListener('pointermove', onMove);
      cancelAnimationFrame(rafId);
    };
  }, []);

  const handleLogin = async (provider: 'discord' | 'twitch') => {
    setErrorMsg('');
    setLoadingProvider(provider);
    try {
      const res = await fetch(`/api/auth/${provider}/login`);
      const data = await res.json();
      if (!res.ok || !data.url) {
        setErrorMsg(
          provider === 'twitch' && !providers?.twitchConfigured
            ? 'Twitch login requires an HTTPS redirect URL. Add your Twitch credentials to .env when ready.'
            : data.error || `Could not start ${provider} login.`
        );
        return;
      }
      const popup = window.open(data.url, `${provider}_oauth`, 'width=520,height=720');
      if (!popup) {
        // Fallback to full-page redirect if popup blocked
        window.location.href = data.url;
      }
    } catch {
      setErrorMsg('Could not reach the local server.');
    } finally {
      setLoadingProvider(null);
    }
  };

  return (
    <div
      ref={stageRef}
      className="relative w-screen h-screen bg-[#0e0e14] text-[#f3f3f6] flex items-center justify-center overflow-hidden p-4 select-none"
    >
      {/* Subtle static dot grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.06) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
          maskImage: 'radial-gradient(ellipse 65% 65% at 50% 50%, black 35%, transparent 100%)',
          WebkitMaskImage:
            'radial-gradient(ellipse 65% 65% at 50% 50%, black 35%, transparent 100%)',
        }}
      />

      {/* Mouse-reactive soft spotlight (GPU transform only) */}
      <div
        ref={spotRef}
        aria-hidden="true"
        className="pointer-events-none fixed top-0 left-0 w-[640px] h-[640px] rounded-full opacity-55"
        style={{
          background:
            'radial-gradient(circle, rgba(255,255,255,0.055) 0%, rgba(255,255,255,0.015) 38%, transparent 70%)',
          transform: 'translate3d(-999px, -999px, 0)',
          willChange: 'transform',
        }}
      />

      {/* Centered Login Card */}
      <div
        ref={cardRef}
        className="relative z-10 w-full max-w-[400px] rounded-2xl bg-[#16161f]/92 border border-white/[0.09] shadow-2xl overflow-hidden landing-rise"
        style={{ willChange: 'transform' }}
      >
        {/* Pointer-reactive inner rim sheen */}
        <div
          ref={edgeRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-2xl opacity-70"
        />

        <div className="relative z-10 p-8 flex flex-col items-center text-center">
          {/* Logo Mark */}
          <div className="w-12 h-12 rounded-xl bg-[#20202d] border border-white/[0.1] flex items-center justify-center mb-5 landing-rise" style={{ animationDelay: '50ms' }}>
            <Disc3 className="w-6 h-6 text-[#f3f3f6]" />
          </div>

          <h1 className="text-2xl font-medium tracking-tight text-[#f3f3f6] landing-rise" style={{ animationDelay: '90ms' }}>
            Lucid OBS
          </h1>
          <p className="text-sm text-[#8c8ea1] mt-2 max-w-[28ch] leading-relaxed landing-rise" style={{ animationDelay: '130ms' }}>
            Control music for any OBS overlay from one desk
          </p>

          {/* OAuth Action Buttons */}
          <div className="w-full space-y-2.5 mt-8 landing-rise" style={{ animationDelay: '170ms' }}>
            <button
              type="button"
              onClick={() => handleLogin('discord')}
              disabled={loadingProvider !== null}
              className="w-full h-11 px-4 rounded-xl bg-[#5865f2] hover:bg-[#6673f5] active:scale-[0.98] text-white text-sm font-medium flex items-center justify-center gap-2.5 cursor-pointer transition-[background-color,transform] duration-150 disabled:opacity-60"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current shrink-0" aria-hidden="true">
                <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
              </svg>
              <span>{loadingProvider === 'discord' ? 'Opening Discord' : 'Continue with Discord'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleLogin('twitch')}
              disabled={loadingProvider !== null}
              className="w-full h-11 px-4 rounded-xl bg-[#20202d] hover:bg-[#2a2a3b] active:scale-[0.98] border border-white/[0.1] text-[#f3f3f6] text-sm font-medium flex items-center justify-center gap-2.5 cursor-pointer transition-[background-color,transform] duration-150 disabled:opacity-60"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-[#9146ff] shrink-0" aria-hidden="true">
                <path d="M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714z" />
              </svg>
              <span>{loadingProvider === 'twitch' ? 'Opening Twitch' : 'Continue with Twitch'}</span>
            </button>
          </div>

          {errorMsg && (
            <div className="w-full mt-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300 leading-relaxed">
              {errorMsg}
            </div>
          )}

          <p className="text-[11px] text-[#6e7082] mt-6 landing-rise" style={{ animationDelay: '210ms' }}>
            Each account keeps its own Spotify link and OBS overlays
          </p>
        </div>
      </div>
    </div>
  );
};
