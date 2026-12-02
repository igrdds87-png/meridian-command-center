# MERIDIAN — Personal Command Center

PWA local-first com sincronização criptografada em nuvem (GitHub Gist + AES-256-GCM) e custo recorrente zero.

- **Aplicativo no ar:** https://igrdds87-png.github.io/meridian-command-center/

## Estrutura do Projeto

- `public/` — Mídia e ativos públicos (`intro.mp4`, `icon.svg`).
- `src/app/` — Entrada do app (`App.tsx`, `AppContext.tsx`).
- `src/modules/` — Módulos funcionais: `dashboard`, `finance`, `agenda`, `faculty`, `reminders`, `settings`.
- `src/database/` — Persistência local em IndexedDB (`db.ts`, `repositories.ts`, `backupService.ts`).
- `src/services/` — `cloudSync.ts`, `cryptoService.ts`, `biometricService.ts`, `notificationService.ts`.
- `src/components/` — `MeridianIntroSplash.tsx`, `PinLockOverlay.tsx`, `MeridianLogo.tsx` e diálogos.
- `src/layouts/` — `AppShell.tsx`, `Header.tsx`, `FloatingDock.tsx`.
- `src/styles/` — `tokens.css`, `global.css`, `responsive.css`.

## Comandos

```bash
npm install
npm run dev
npm run build
```
