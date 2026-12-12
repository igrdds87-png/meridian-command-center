import React, { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useApp } from '../app/AppContext';
import { MeridianAssistantBar } from '../components/MeridianAssistantBar';
import { Header } from './Header';
import { TopNavPill } from './TopNavPill';

export function AppShell({ children }: { children: React.ReactNode }) {
  const { toasts } = useApp();
  const location = useLocation();
  const prevPathRef = useRef<string>(location.pathname);

  const isResting = location.pathname === '/';
  const openingFromRest = !isResting && prevPathRef.current === '/';
  useEffect(() => {
    if(new URLSearchParams(location.search).get('assistant') === 'import')
      document.getElementById('meridian-backup-import')?.closest('section')?.scrollIntoView({ block:'center' });
  }, [location.pathname,location.search]);

  useEffect(() => {
    prevPathRef.current = location.pathname;
  }, [location.pathname]);

  return (
    <div className="app-shell">
      <Header />
      <TopNavPill />
      <MeridianAssistantBar />

      {!isResting && (
        <main className="app-main">
          <div
            key={location.pathname}
            className={openingFromRest ? 'curtain-unfold-enter' : 'curtain-switch-enter'}
          >
            {children}
          </div>
        </main>
      )}

      {toasts.length > 0 && (
        <div className="toast-container" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item ${t.tone}`}>
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
