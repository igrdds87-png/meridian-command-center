import React from 'react';
import { useLocation } from 'react-router-dom';
import { useApp } from '../app/AppContext';
import { FloatingDock } from './FloatingDock';
import { Header } from './Header';

export function AppShell({ children }: { children: React.ReactNode }) {
  const { toasts } = useApp();
  const location = useLocation();

  return (
    <div className="app-shell">
      <Header />

      <main className="app-main">
        <div key={location.pathname} className="page-slide-enter">
          {children}
        </div>
      </main>

      <FloatingDock />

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
