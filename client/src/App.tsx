import React, { useState, useEffect, useCallback } from 'react';
import { Dashboard } from './pages/Dashboard';
import { Overlay } from './pages/Overlay';
import { LoginLanding } from './pages/LoginLanding';
import { socket } from './socket';

export interface AuthUser {
  id: string;
  provider: string;
  displayName: string;
  avatarUrl?: string | null;
}

export const App: React.FC = () => {
  const [currentPath, setCurrentPath] = useState<string>(window.location.pathname);
  const [authState, setAuthState] = useState<'loading' | 'unauthenticated' | 'authenticated'>('loading');
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [curtainPhase, setCurtainPhase] = useState<'idle' | 'closed' | 'opening' | 'done'>('idle');

  useEffect(() => {
    const handlePopState = () => setCurrentPath(window.location.pathname);
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const isOverlay = currentPath === '/overlay' || currentPath.startsWith('/overlay');

  useEffect(() => {
    if (isOverlay) return;
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((d) => {
        if (d.authenticated && d.user) {
          setAuthUser(d.user);
          setAuthState('authenticated');
          setCurtainPhase('done');
        } else {
          setAuthUser(null);
          setAuthState('unauthenticated');
        }
      })
      .catch(() => {
        setAuthUser(null);
        setAuthState('unauthenticated');
      });
  }, [isOverlay]);

  const handleAuthenticated = useCallback(() => {
    // Re-open WebSocket so the server sees the newly issued session cookie
    socket.reconnect();

    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((d) => {
        if (d.authenticated && d.user) {
          setAuthUser(d.user);
        }
      })
      .catch(() => {});

    setCurtainPhase('closed');
    setAuthState('authenticated');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setCurtainPhase('opening');
      });
    });
    window.setTimeout(() => {
      setCurtainPhase('done');
    }, 760);
  }, []);

  const handleSignedOut = useCallback(() => {
    // Drop the authenticated WebSocket session immediately
    socket.reconnect();
    setAuthUser(null);
    setAuthState('unauthenticated');
    setCurtainPhase('idle');
  }, []);

  if (isOverlay) {
    return <Overlay />;
  }

  if (authState === 'loading') {
    return <div className="w-screen h-screen bg-[#0e0e14]" />;
  }

  if (authState === 'unauthenticated') {
    return <LoginLanding onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#0e0e14]">
      <Dashboard authUser={authUser} onSignedOut={handleSignedOut} />

      {(curtainPhase === 'closed' || curtainPhase === 'opening') && (
        <div className={curtainPhase === 'opening' ? 'curtain-open' : ''} aria-hidden="true">
          <div className="curtain-panel curtain-left" />
          <div className="curtain-panel curtain-right" />
        </div>
      )}
    </div>
  );
};

export default App;
