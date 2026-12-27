import React, { useEffect, useRef, useState } from 'react';
import { Headphones, Music, Pause, Play, SkipForward, Volume2 } from 'lucide-react';
import recordSideGlow from '../assets/login/record-side-glow.svg';
import queueSideGlow from '../assets/login/queue-side-glow.svg';
import softFloorLight from '../assets/login/soft-floor-light.svg';
import lucidObsLogo from '../assets/lucid-obs-logo.svg';
import discordLogo from '../assets/login/discord-logo.svg';
import twitchLogo from '../assets/login/twitch-logo.svg';
import musicSearchIcon from '../assets/login/music-search-icon.svg';
import playlistsIcon from '../assets/login/playlists-icon.svg';
import playbackQueueIcon from '../assets/login/playback-queue-icon.svg';

interface LoginLandingProps {
  onAuthenticated: () => void;
}

interface ProvidersStatus {
  twitchConfigured: boolean;
  discordConfigured: boolean;
}

const FEATURES = [
  {
    id: 'music-search',
    title: 'Music search',
    description: 'Find tracks on YouTube Music.',
    icon: musicSearchIcon,
    insetClass: 'inset-[20.83%_20.42%_20.42%_20.83%]',
    innerClass: 'inset-[-5.5%]',
  },
  {
    id: 'playlists',
    title: 'Playlists',
    description: 'Import or create playlists.',
    icon: playlistsIcon,
    insetClass: 'bottom-1/4 left-[20.83%] right-[20.83%] top-1/4',
    innerClass: 'inset-[-6.46%_-5.54%]',
  },
  {
    id: 'playback-queue',
    title: 'Playback queue',
    description: 'See what’s next and recently played.',
    icon: playbackQueueIcon,
    insetClass: 'inset-[29.17%_16.67%_16.67%_16.67%]',
    innerClass: 'inset-[-5.96%_-4.84%]',
  },
] as const;

// Concentric groove radii inside a 820x820 viewBox (-410..410). Outer ring radius = 365 (89% of box half-width).
const GROOVE_RADII = [58, 86, 114, 142, 170, 198, 226, 254, 282, 310, 338, 365] as const;
const ORBIT_RADIUS_PCT = (365 / 820) * 100; // 44.51% -> matches left outer ring pixel-for-pixel

const MEDIA_ORBIT_ITEMS = [
  { id: 'play', Icon: Play, angle: 180, active: true, barTop: 'w-[126px]', barBottom: 'w-[84px]' },
  { id: 'pause', Icon: Pause, angle: 240, active: false, barTop: 'w-[110px]', barBottom: 'w-[70px]' },
  { id: 'music', Icon: Music, angle: 300, active: false, barTop: 'w-[118px]', barBottom: 'w-[76px]' },
  { id: 'skip', Icon: SkipForward, angle: 0, active: false, barTop: 'w-[100px]', barBottom: 'w-[64px]' },
  { id: 'headphones', Icon: Headphones, angle: 60, active: false, barTop: 'w-[120px]', barBottom: 'w-[78px]' },
  { id: 'volume', Icon: Volume2, angle: 120, active: false, barTop: 'w-[104px]', barBottom: 'w-[70px]' },
] as const;

export const LoginLanding: React.FC<LoginLandingProps> = ({ onAuthenticated }) => {
  const [providers, setProviders] = useState<ProvidersStatus | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [loadingProvider, setLoadingProvider] = useState<'discord' | 'twitch' | null>(null);

  const recordGlowRef = useRef<HTMLDivElement | null>(null);
  const queueGlowRef = useRef<HTMLDivElement | null>(null);
  const floorGlowRef = useRef<HTMLDivElement | null>(null);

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

  // Subtle pointer-reactive parallax on ambient glows only (desktop fine pointers, GPU transform only)
  useEffect(() => {
    const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!canHover || reduceMotion) return;

    const target = { x: 0, y: 0 };
    const current = { x: 0, y: 0 };
    let rafId = 0;

    const onMove = (e: PointerEvent) => {
      target.x = (e.clientX / window.innerWidth - 0.5) * 2;
      target.y = (e.clientY / window.innerHeight - 0.5) * 2;
    };

    const tick = () => {
      current.x += (target.x - current.x) * 0.08;
      current.y += (target.y - current.y) * 0.08;

      if (recordGlowRef.current) {
        recordGlowRef.current.style.transform = `translate3d(${current.x * -14}px, ${current.y * -10}px, 0)`;
      }
      if (queueGlowRef.current) {
        queueGlowRef.current.style.transform = `translate3d(${current.x * 14}px, ${current.y * 10}px, 0)`;
      }
      if (floorGlowRef.current) {
        floorGlowRef.current.style.transform = `translate3d(${current.x * 10}px, ${current.y * 6}px, 0)`;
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
      className="relative flex min-h-[100dvh] w-full flex-col overflow-hidden bg-[#0e0e14] select-none"
      style={{ '--side-circle': 'clamp(460px, min(46vw, 84vh), 820px)' } as React.CSSProperties}
      data-node-id="2:2"
      data-name="Lucid OBS · Welcome"
    >
      {/* Edge-attached Ambient Studio Layer — Left & Right circles share exact --side-circle size */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        {/* Left-edge soft glow */}
        <div
          ref={recordGlowRef}
          className="absolute left-[-320px] top-1/2 h-[920px] w-[1080px] -translate-y-1/2 opacity-95"
          style={{ willChange: 'transform' }}
        >
          <img alt="" className="block size-full max-w-none" src={recordSideGlow} />
        </div>

        {/* Right-edge soft glow */}
        <div
          ref={queueGlowRef}
          className="absolute right-[-320px] top-1/2 h-[920px] w-[1080px] -translate-y-1/2 opacity-95"
          style={{ willChange: 'transform' }}
        >
          <img alt="" className="block size-full max-w-none" src={queueSideGlow} />
        </div>

        {/* Bottom center floor light */}
        <div
          ref={floorGlowRef}
          className="absolute bottom-[-80px] left-1/2 h-[446px] w-[1094px] -translate-x-1/2"
          style={{ willChange: 'transform' }}
        >
          <img alt="" className="block size-full max-w-none" src={softFloorLight} />
        </div>

        {/* Left-edge attached rotating vinyl semi-circle */}
        <div
          className="absolute left-0 top-1/2 hidden -translate-x-1/2 -translate-y-1/2 opacity-30 sm:block lg:opacity-100"
          style={{ width: 'var(--side-circle)', height: 'var(--side-circle)' }}
        >
          <svg
            viewBox="-410 -410 820 820"
            fill="none"
            className="block size-full overflow-visible"
          >
            <defs>
              <linearGradient id="vinylGrooveGrad" x1="-365" y1="-365" x2="365" y2="365" gradientUnits="userSpaceOnUse">
                <stop stopColor="#52579E" stopOpacity="0.16" />
                <stop offset="0.52" stopColor="#8885D6" stopOpacity="0.62" />
                <stop offset="1" stopColor="#6669BA" stopOpacity="0.12" />
              </linearGradient>
              <linearGradient id="vinylArcBright" x1="0" y1="-365" x2="365" y2="365" gradientUnits="userSpaceOnUse">
                <stop stopColor="#8C91F8" stopOpacity="0.1" />
                <stop offset="0.5" stopColor="#A5A9FF" stopOpacity="0.88" />
                <stop offset="1" stopColor="#6C70DC" stopOpacity="0.12" />
              </linearGradient>
            </defs>

            {/* Center hub disc & spindle dot */}
            <circle cx="0" cy="0" r="82" fill="#6C70DC" fillOpacity="0.12" />
            <circle cx="0" cy="0" r="30" fill="#6C70DC" fillOpacity="0.14" stroke="#8C91F8" strokeOpacity="0.28" strokeWidth="1" />
            <circle cx="0" cy="0" r="10" fill="#A3A0FC" fillOpacity="0.68" />

            {/* Base groove rings */}
            {GROOVE_RADII.map((r, i) => (
              <circle
                key={r}
                cx="0"
                cy="0"
                r={r}
                stroke="url(#vinylGrooveGrad)"
                strokeOpacity={i === 1 || i === GROOVE_RADII.length - 1 ? 0.92 : 0.62}
                strokeWidth={i === 1 || i === GROOVE_RADII.length - 1 ? 1.5 : 1}
              />
            ))}

            {/* Rotating outer ring highlights (clockwise, slow) */}
            <g className="vinyl-spin-slow">
              <circle
                cx="0"
                cy="0"
                r="365"
                stroke="#8C91F8"
                strokeOpacity="0.8"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeDasharray="340 1954"
                transform="rotate(-48)"
              />
              <circle
                cx="0"
                cy="0"
                r="338"
                stroke="#8C91F8"
                strokeOpacity="0.48"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeDasharray="240 1884"
                transform="rotate(96)"
              />
              <circle
                cx="0"
                cy="0"
                r="310"
                stroke="#A5A9FF"
                strokeOpacity="0.6"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeDasharray="260 1688"
                transform="rotate(210)"
              />
            </g>

            {/* Rotating mid ring highlights (counter-clockwise, medium) */}
            <g className="vinyl-spin-mid">
              <circle
                cx="0"
                cy="0"
                r="282"
                stroke="url(#vinylArcBright)"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeDasharray="290 1482"
                transform="rotate(18)"
              />
              <circle
                cx="0"
                cy="0"
                r="254"
                stroke="#8C91F8"
                strokeOpacity="0.52"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeDasharray="200 1396"
                transform="rotate(165)"
              />
              <circle
                cx="0"
                cy="0"
                r="198"
                stroke="#8C91F8"
                strokeOpacity="0.62"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeDasharray="190 1054"
                transform="rotate(-70)"
              />
            </g>

            {/* Rotating inner ring highlights (clockwise, faster) */}
            <g className="vinyl-spin-fast">
              <circle
                cx="0"
                cy="0"
                r="142"
                stroke="#A5A9FF"
                strokeOpacity="0.6"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeDasharray="145 747"
                transform="rotate(42)"
              />
              <circle
                cx="0"
                cy="0"
                r="86"
                stroke="#A5A9FF"
                strokeOpacity="0.72"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeDasharray="105 435"
                transform="rotate(205)"
              />
            </g>
          </svg>
        </div>

        {/* Right-edge attached orbital multimedia wheel — IDENTICAL outer circle size as left vinyl */}
        <div
          className="absolute right-0 top-1/2 hidden -translate-y-1/2 translate-x-1/2 opacity-30 sm:block lg:opacity-100"
          style={{ width: 'var(--side-circle)', height: 'var(--side-circle)' }}
        >
          {/* Matching outer & inner concentric guide rings (exact same ratios as left SVG) */}
          <svg
            viewBox="-410 -410 820 820"
            fill="none"
            className="block size-full overflow-visible"
          >
            <circle cx="0" cy="0" r="365" stroke="#6C70DC" strokeOpacity="0.34" strokeWidth="1.4" />
            <circle cx="0" cy="0" r="310" stroke="#8C91F8" strokeOpacity="0.16" strokeWidth="1" />
            <circle cx="0" cy="0" r="226" stroke="#8C91F8" strokeOpacity="0.12" strokeWidth="1" />
            <circle cx="0" cy="0" r="114" stroke="#8C91F8" strokeOpacity="0.1" strokeWidth="1" />
            <circle cx="0" cy="0" r="58" fill="#6C70DC" fillOpacity="0.08" />
          </svg>

          {/* Rotating orbital hub with 6 distinct multimedia icons along the exact outer circle */}
          <div className="media-wheel-spin absolute inset-0">
            {MEDIA_ORBIT_ITEMS.map((item) => {
              const rad = (item.angle * Math.PI) / 180;
              const leftPct = 50 + Math.cos(rad) * ORBIT_RADIUS_PCT;
              const topPct = 50 + Math.sin(rad) * ORBIT_RADIUS_PCT;
              const Icon = item.Icon;

              return (
                <div
                  key={item.id}
                  className="absolute"
                  style={{
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                  }}
                >
                  {/* Counter-rotate so each icon + track bar stays horizontal */}
                  <div className="media-item-upright -translate-x-1/2 -translate-y-1/2 flex items-center gap-3.5">
                    <div
                      className={`flex size-[48px] shrink-0 items-center justify-center rounded-[13px] border backdrop-blur-sm ${
                        item.active
                          ? 'border-[#888cf5]/70 bg-[#333563]/92 text-[#e0e2ff] shadow-[0_0_28px_rgba(116,122,240,0.38)]'
                          : 'border-[#4a4d74]/48 bg-[#202134]/78 text-[#969ac6]'
                      }`}
                    >
                      <Icon className="size-[19px]" strokeWidth={1.9} />
                    </div>
                    <div className="flex flex-col gap-[7px]">
                      <div
                        className={`h-[4px] rounded-full ${item.barTop} ${
                          item.active
                            ? 'bg-gradient-to-r from-[#8c91f8]/82 via-[#6c70dc]/48 to-transparent'
                            : 'bg-gradient-to-r from-[#6c70dc]/48 to-transparent'
                        }`}
                      />
                      <div
                        className={`h-[3px] rounded-full ${item.barBottom} ${
                          item.active
                            ? 'bg-gradient-to-r from-[#8c91f8]/52 to-transparent'
                            : 'bg-gradient-to-r from-[#4b4f78]/36 to-transparent'
                        }`}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Centered Hero & Sign-in Actions */}
      <main
        className="relative z-10 flex w-full flex-1 flex-col items-center justify-center px-5 pt-10 pb-8 sm:px-8"
        data-node-id="2:1901"
        data-name="Welcome content"
      >
        <div
          className="flex w-full max-w-[1096px] flex-col items-center gap-10 sm:gap-[52px]"
          data-node-id="2:4"
          data-name="Welcome and sign-in"
        >
          {/* Brand Introduction */}
          <div
            className="flex flex-col items-center justify-center gap-5 sm:gap-[26px]"
            data-node-id="2:1881"
            data-name="Brand introduction"
          >
            <div
              className="landing-rise inline-flex items-center justify-center gap-[9px] rounded-[99px] border border-[#3a3a49] bg-[#282834] px-[14px] py-[7px]"
              style={{ animationDelay: '30ms' }}
              data-node-id="2:1882"
              data-name="Studio label"
            >
              <img
                alt="Lucid OBS"
                className="size-[16px] shrink-0 rounded-[4px]"
                src={lucidObsLogo}
              />
              <span
                className="whitespace-nowrap text-center text-[10px] font-medium leading-[16px] tracking-[1.4px] text-[#d9d9e8] sm:text-[11px] sm:tracking-[1.6px]"
                style={{ fontFamily: '"IBM Plex Mono", "JetBrains Mono", ui-monospace, monospace' }}
                data-node-id="2:1885"
              >
                THE STREAMER’S SOUND DESK
              </span>
            </div>

            <h1
              className="landing-rise whitespace-nowrap text-center font-medium text-[#f7f6fa]"
              style={{
                fontFamily: '"Cormorant Garamond", Georgia, serif',
                fontSize: 'clamp(58px, 10.6vw, 152px)',
                lineHeight: 0.974,
                letterSpacing: '-0.033em',
                animationDelay: '80ms',
              }}
              data-node-id="2:1886"
            >
              <span>Lucid </span>
              <span className="font-normal italic text-[#d9d9f2]">OBS</span>
            </h1>

            <p
              className="landing-rise max-w-[34ch] text-center text-[15px] font-normal leading-[24px] text-[#c5c5d3] sm:max-w-none sm:text-[19px] sm:leading-[28px]"
              style={{ animationDelay: '130ms' }}
              data-node-id="2:1887"
            >
              Control music for any OBS overlay from one desk
            </p>
          </div>

          {/* Sign-in Options */}
          <div
            className="landing-rise flex w-full flex-col items-center justify-center gap-5"
            style={{ animationDelay: '180ms' }}
            data-node-id="2:1888"
            data-name="Sign-in options"
          >
            <div
              className="flex w-full max-w-[320px] flex-col items-stretch justify-center gap-3.5 sm:max-w-none sm:w-auto sm:flex-row sm:items-center sm:gap-[40px]"
              data-node-id="2:1889"
              data-name="Provider buttons"
            >
              <button
                type="button"
                onClick={() => handleLogin('discord')}
                disabled={loadingProvider !== null}
                className="flex h-[58px] w-full shrink-0 cursor-pointer items-center justify-center gap-[12px] rounded-[13px] border border-[#777be4] bg-[#5459d6] px-6 text-[15px] font-semibold leading-[22px] text-white transition-[background-color,border-color,transform,opacity] duration-150 ease-out hover:border-[#8c90ec] hover:bg-[#5e63e0] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 sm:h-[66px] sm:w-[272px] sm:text-[16px]"
                data-node-id="2:1890"
                data-name="Continue with Discord"
              >
                <img
                  alt=""
                  aria-hidden="true"
                  className="size-[22px] shrink-0"
                  src={discordLogo}
                />
                <span className="whitespace-nowrap">
                  {loadingProvider === 'discord' ? 'Opening Discord...' : 'Continue with Discord'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleLogin('twitch')}
                disabled={loadingProvider !== null}
                className="flex h-[58px] w-full shrink-0 cursor-pointer items-center justify-center gap-[12px] rounded-[13px] border border-[#404052] bg-[#242430] px-6 text-[15px] font-semibold leading-[22px] text-white transition-[background-color,border-color,transform,opacity] duration-150 ease-out hover:border-[#55556b] hover:bg-[#2c2c3b] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 sm:h-[66px] sm:w-[272px] sm:text-[16px]"
                data-node-id="2:1894"
                data-name="Continue with Twitch"
              >
                <img
                  alt=""
                  aria-hidden="true"
                  className="size-[22px] shrink-0"
                  src={twitchLogo}
                />
                <span className="whitespace-nowrap">
                  {loadingProvider === 'twitch' ? 'Opening Twitch...' : 'Continue with Twitch'}
                </span>
              </button>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="w-full max-w-[584px] rounded-[12px] border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-center text-[13px] leading-relaxed text-rose-200"
              >
                {errorMsg}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Grounded Bottom Divider & Features Row */}
      <footer
        className="landing-rise relative z-10 mt-auto w-full px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-[56px] sm:pb-8"
        style={{ animationDelay: '230ms' }}
        data-node-id="2:1907"
      >
        <div className="mx-auto w-full max-w-[1096px]">
          <div className="h-px w-full bg-[#343443]" data-node-id="2:1910" />
          <div
            className="grid w-full grid-cols-1 gap-1 pt-4 sm:grid-cols-3 sm:gap-[14px] sm:pt-6"
            data-node-id="2:1911"
            data-name="Dashboard features"
          >
            {FEATURES.map((feature) => (
              <div
                key={feature.id}
                className="flex min-w-0 items-center gap-[14px] rounded-[14px] py-2 pr-2"
              >
                <div className="flex size-[40px] shrink-0 items-center justify-center rounded-[21px] bg-[#2b2b3b] sm:size-[42px]">
                  <div className="relative size-[20px] shrink-0 overflow-hidden">
                    <div className={`absolute ${feature.insetClass}`}>
                      <div className={`absolute ${feature.innerClass}`}>
                        <img
                          alt=""
                          aria-hidden="true"
                          className="block size-full max-w-none"
                          src={feature.icon}
                        />
                      </div>
                    </div>
                  </div>
                </div>
                <div className="flex min-w-0 flex-1 flex-col items-start gap-[2px]">
                  <p className="whitespace-nowrap text-[14px] font-semibold leading-[20px] text-[#f0eff6] sm:text-[15px]">
                    {feature.title}
                  </p>
                  <p className="text-[12px] font-normal leading-[17px] text-[#b1b2c3] sm:text-[13px] sm:leading-[18px]">
                    {feature.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
};
