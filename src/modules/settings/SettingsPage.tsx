import { sanitizeGeminiApiKey, testGeminiApiKey } from '../../services/meridianAiService';
import {
  getSavedNeuralVoiceMode,
  saveNeuralVoiceMode,
  speakMeridianNeural,
  unlockMeridianAudio,
  type MeridianVoiceMode,
} from '../../services/meridianVoice';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Cloud,
  CloudOff,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Link2,
  Lock,
  Monitor,
  Moon,
  Play,
  Plus,
  RefreshCw,
  Shield,
  Sun,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { BackButton } from '../../components/BackButton';
import { Dialog } from '../../components/Dialog';
import {
  applyImportedBackup,
  exportEncryptedMeridianBackup,
  exportStandardJsonBackup,
  importLegacyFinanceJsonFile,
  parseBackupFile,
  type ParsedBackupPreview,
} from '../../database/backupService';
import {
  deleteAppLink,
  saveAllAppLinks,
  saveAppLink,
  saveNotificationSettings,
  saveUserPreferences,
} from '../../database/repositories';
import type { AppLink } from '../../database/types';
import {
  isPlatformBiometricAvailable,
  registerDeviceBiometric,
} from '../../services/biometricService';
import {
  GITHUB_TOKEN_CREATE_URL,
  connectCloudSync,
  disconnectCloudSync,
  migrateLegacyFinanceFromCloud,
} from '../../services/cloudSync';
import { generateSaltHex, hashPinWithSalt } from '../../services/cryptoService';
import {
  dispatchLocalNotification,
  getNotificationPermission,
  isNotificationApiSupported,
  requestNotificationPermissionManual,
} from '../../services/notificationService';
import { validateHttpsUrl } from '../../services/urlValidation';

export function SettingsPage() {
  const {
    data,
    refreshData,
    showToast,
    lockNow,
    cloudMeta,
    cloudStatus,
    cloudError: contextCloudError,
    refreshCloudMeta,
    syncCloudNow,
    introEnabled,
    setIntroEnabled,
    replayIntro,
    themePref,
    setThemePref,
  } = useApp();
  const navigate = useNavigate();

  // Nuvem Unificada (GitHub Gist Privado + AES-256-GCM · 1 token)
  const [ghToken, setGhToken] = useState('');
  const [cloudConnecting, setCloudConnecting] = useState(false);
  const [cloudError, setCloudError] = useState('');

  // Links Principais & Inteligência Meridian (API Gemini)
  const [assistantUrl, setAssistantUrl] = useState(data.userPreferences.assistantUrl);
  const [portalUrl, setPortalUrl] = useState(data.userPreferences.academicPortalUrl);
  const [geminiApiKey, setGeminiApiKey] = useState(data.userPreferences.geminiApiKey || '');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [testingGemini, setTestingGemini] = useState(false);
  const [geminiTestResult, setGeminiTestResult] = useState<{ ok: boolean; message: string } | null>(
    null
  );
  const [neuralVoiceMode, setNeuralVoiceMode] = useState<MeridianVoiceMode>(() =>
    getSavedNeuralVoiceMode()
  );
  const [previewingVoice, setPreviewingVoice] = useState(false);
  const [voicePreviewNotice, setVoicePreviewNotice] = useState('');

  const handleSaveGeminiKey = async () => {
    const clean = sanitizeGeminiApiKey(geminiApiKey);
    setGeminiApiKey(clean);
    setGeminiTestResult(null);
    await saveUserPreferences({
      ...data.userPreferences,
      geminiApiKey: clean,
    });
    await refreshData();
    showToast(
      clean
        ? 'Chave da Inteligência Meridian salva e sincronizada na nuvem criptografada.'
        : 'Chave da API Gemini removida.',
      'success'
    );
  };

  const handleTestGeminiKey = async () => {
    const clean = sanitizeGeminiApiKey(geminiApiKey);
    setGeminiApiKey(clean);
    setTestingGemini(true);
    setGeminiTestResult(null);
    try {
      const res = await testGeminiApiKey(clean);
      setGeminiTestResult(res);
    } finally {
      setTestingGemini(false);
    }
  };
  const [urlsError, setUrlsError] = useState('');

  // Atalhos Acesso Rápido
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [editingLink, setEditingLink] = useState<AppLink | null>(null);
  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState('');

  // PIN & Biometria WebAuthn
  const [biometricSupported, setBiometricSupported] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinValue, setPinValue] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinTimeout, setPinTimeout] = useState<number>(
    typeof data.userPreferences.pinConfig.inactivityMinutes === 'number'
      ? data.userPreferences.pinConfig.inactivityMinutes
      : 10
  );
  const [pinError, setPinError] = useState('');

  // Backup Criptografado (.meridian)
  const [exportPassOpen, setExportPassOpen] = useState(false);
  const [exportPassword, setExportPassword] = useState('');
  const [exportPasswordConfirm, setExportPasswordConfirm] = useState('');
  const [exportError, setExportError] = useState('');

  // Importação Segura
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const legacyFinanceFileRef = useRef<HTMLInputElement | null>(null);
  const [legacyImportMode, setLegacyImportMode] = useState<'merge' | 'replace'>('replace');
  const [legacyGistToken, setLegacyGistToken] = useState('');
  const [legacyImporting, setLegacyImporting] = useState(false);
  const [legacyError, setLegacyError] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [importPassOpen, setImportPassOpen] = useState(false);
  const [importPassword, setImportPassword] = useState('');
  const [importError, setImportError] = useState('');
  const [importPreview, setImportPreview] = useState<ParsedBackupPreview | null>(null);

  // Notificações
  const [notifPerm, setNotifPerm] = useState(() => getNotificationPermission());

  useEffect(() => {
    void isPlatformBiometricAvailable().then(setBiometricSupported);
  }, []);

  useEffect(() => {
    setAssistantUrl(data.userPreferences.assistantUrl);
    setPortalUrl(data.userPreferences.academicPortalUrl);
    setPinTimeout(
      typeof data.userPreferences.pinConfig.inactivityMinutes === 'number'
        ? data.userPreferences.pinConfig.inactivityMinutes
        : 10
    );
  }, [data.userPreferences]);

  /* ==================== NUVEM UNIFICADA (1 TOKEN) ==================== */
  const runConnectCloud = async (startFresh: boolean) => {
    setCloudError('');
    setCloudConnecting(true);
    try {
      const res = await connectCloudSync(ghToken, { startFresh });
      setGhToken('');
      refreshCloudMeta();
      await refreshData({ skipCloudPush: true });
      const actionMsg =
        res.action === 'created_fresh'
          ? `Nova nuvem privada criada para @${res.username} e dados locais cifrados (AES-256-GCM).`
          : res.action === 'pulled'
            ? `Nuvem conectada (@${res.username}) e dados restaurados.`
            : res.action === 'merged'
              ? `Nuvem conectada (@${res.username}) e dados mesclados com segurança.`
              : `Nuvem unificada ativada para @${res.username} (AES-256-GCM).`;
      showToast(
        res.hasLegacyFinanceGist
          ? `${actionMsg} Histórico financeiro antigo detectado — pronto para importar abaixo.`
          : actionMsg,
        'success'
      );
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Erro ao conectar à nuvem.');
    } finally {
      setCloudConnecting(false);
    }
  };

  const handleConnectCloud = async (e: React.FormEvent) => {
    e.preventDefault();
    await runConnectCloud(false);
  };

  const handleDisconnectCloud = () => {
    disconnectCloudSync();
    refreshCloudMeta();
    showToast('Nuvem desconectada deste dispositivo (Gist privado preservado).', 'info');
  };

  /* ==================== LINKS PRINCIPAIS ==================== */
  const handleSaveMainUrls = async (e: React.FormEvent) => {
    e.preventDefault();
    setUrlsError('');
    const aCheck = validateHttpsUrl(assistantUrl, true);
    if (!aCheck.valid) {
      setUrlsError(`Assistente: ${aCheck.error}`);
      return;
    }
    const pCheck = validateHttpsUrl(portalUrl, true);
    if (!pCheck.valid) {
      setUrlsError(`Portal Acadêmico: ${pCheck.error}`);
      return;
    }

    await saveUserPreferences({
      ...data.userPreferences,
      assistantUrl: aCheck.normalized,
      academicPortalUrl: pCheck.normalized,
    });
    await refreshData();
    showToast('Endereços externos salvos.', 'success');
  };

  /* ==================== ATALHOS ==================== */
  const openNewLink = () => {
    setEditingLink(null);
    setLinkLabel('');
    setLinkUrl('');
    setLinkError('');
    setLinkModalOpen(true);
  };

  const openEditLink = (link: AppLink) => {
    setEditingLink(link);
    setLinkLabel(link.label);
    setLinkUrl(link.url);
    setLinkError('');
    setLinkModalOpen(true);
  };

  const handleSaveLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkError('');
    if (!linkLabel.trim()) {
      setLinkError('Informe o nome do atalho.');
      return;
    }
    const check = validateHttpsUrl(linkUrl, Boolean(editingLink?.isSystem));
    if (!check.valid) {
      setLinkError(check.error || 'URL inválida.');
      return;
    }

    await saveAppLink({
      id: editingLink?.id,
      label: linkLabel.trim(),
      url: check.normalized,
      order: editingLink ? editingLink.order : data.appLinks.length,
      visible: editingLink ? editingLink.visible : true,
      isSystem: editingLink?.isSystem || false,
    });
    await refreshData();
    setLinkModalOpen(false);
    showToast('Atalho atualizado.', 'success');
  };

  const moveLink = async (index: number, delta: -1 | 1) => {
    const next = [...data.appLinks];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    await saveAllAppLinks(next);
    await refreshData();
  };

  const toggleLinkVisible = async (link: AppLink) => {
    await saveAppLink({ ...link, visible: !link.visible });
    await refreshData();
  };

  /* ==================== PIN & BIOMETRIA (BLOQUEIO 10 MIN) ==================== */
  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    const cleaned = pinValue.replace(/\D/g, '');
    if (cleaned.length < 4 || cleaned.length > 6) {
      setPinError('O PIN deve conter entre 4 e 6 dígitos numéricos.');
      return;
    }
    if (cleaned !== pinConfirm.replace(/\D/g, '')) {
      setPinError('Os dois campos de PIN não coincidem.');
      return;
    }
    const salt = generateSaltHex(16);
    const hash = await hashPinWithSalt(cleaned, salt);
    await saveUserPreferences({
      ...data.userPreferences,
      pinConfig: {
        ...data.userPreferences.pinConfig,
        enabled: true,
        salt,
        hash,
        inactivityMinutes: pinTimeout,
      },
    });
    await refreshData({ skipCloudPush: true });
    setPinValue('');
    setPinConfirm('');
    setPinModalOpen(false);
    showToast('Bloqueio por PIN local ativado.', 'success');
  };

  const handleEnableBiometric = async () => {
    try {
      const credId = await registerDeviceBiometric();
      await saveUserPreferences({
        ...data.userPreferences,
        pinConfig: {
          ...data.userPreferences.pinConfig,
          enabled: true,
          biometricEnabled: true,
          biometricCredentialId: credId,
          inactivityMinutes: pinTimeout,
        },
      });
      await refreshData({ skipCloudPush: true });
      showToast('Biometria do dispositivo ativada para desbloqueio em 1 toque.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Não foi possível cadastrar biometria.', 'warning');
    }
  };

  const handleDisableBiometric = async () => {
    const stillHasPin = Boolean(data.userPreferences.pinConfig.hash);
    await saveUserPreferences({
      ...data.userPreferences,
      pinConfig: {
        ...data.userPreferences.pinConfig,
        enabled: stillHasPin,
        biometricEnabled: false,
        biometricCredentialId: '',
      },
    });
    await refreshData({ skipCloudPush: true });
    showToast('Biometria desativada neste dispositivo.', 'info');
  };

  const handleUpdatePinTimeout = async (minutes: number) => {
    setPinTimeout(minutes);
    await saveUserPreferences({
      ...data.userPreferences,
      pinConfig: {
        ...data.userPreferences.pinConfig,
        inactivityMinutes: minutes,
      },
    });
    await refreshData({ skipCloudPush: true });
    showToast('Tempo de bloqueio automático atualizado.', 'info');
  };

  const handleDisableAllLock = async () => {
    await saveUserPreferences({
      ...data.userPreferences,
      pinConfig: {
        enabled: false,
        salt: '',
        hash: '',
        inactivityMinutes: 10,
        biometricEnabled: false,
        biometricCredentialId: '',
      },
    });
    await refreshData({ skipCloudPush: true });
    showToast('Bloqueio de tela desativado.', 'info');
  };

  /* ==================== BACKUP & IMPORTAÇÃO ==================== */
  const handleExportJson = async () => {
    const file = await exportStandardJsonBackup();
    showToast(`Backup padrão exportado: ${file}`, 'success');
  };

  const handleExportEncrypted = async (e: React.FormEvent) => {
    e.preventDefault();
    setExportError('');
    if (exportPassword.length < 4) {
      setExportError('Defina uma senha com pelo menos 4 caracteres.');
      return;
    }
    if (exportPassword !== exportPasswordConfirm) {
      setExportError('As senhas informadas não coincidem.');
      return;
    }
    try {
      const file = await exportEncryptedMeridianBackup(exportPassword);
      setExportPassword('');
      setExportPasswordConfirm('');
      setExportPassOpen(false);
      showToast(`Backup criptografado exportado: ${file}`, 'success');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Erro ao criptografar backup.');
    }
  };

  const handleFileChosen = async (file: File | null) => {
    if (!file) return;
    setImportError('');
    setPendingFile(file);
    try {
      const preview = await parseBackupFile(file);
      setImportPreview(preview);
    } catch (err) {
      if (err instanceof Error && err.message === 'PASSWORD_REQUIRED') {
        setImportPassword('');
        setImportPassOpen(true);
      } else {
        showToast(err instanceof Error ? err.message : 'Arquivo inválido.', 'danger');
      }
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDecryptImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingFile) return;
    setImportError('');
    try {
      const preview = await parseBackupFile(pendingFile, importPassword);
      setImportPassOpen(false);
      setImportPassword('');
      setImportPreview(preview);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Erro ao descriptografar arquivo.');
    }
  };

  const handleApplyImport = async (mode: 'merge' | 'replace') => {
    if (!importPreview) return;
    try {
      await applyImportedBackup(importPreview.payload, mode, {
        downloadSafetyBackup: mode === 'replace',
      });
      await refreshData();
      setImportPreview(null);
      setPendingFile(null);
      showToast(
        mode === 'replace'
          ? 'Dados substituídos (backup automático de segurança baixado antes).'
          : 'Dados mesclados com sucesso.',
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao importar dados.', 'danger');
    }
  };

  /* ==================== MIGRAÇÃO DO SISTEMA FINANCEIRO ANTIGO ==================== */
  const handleImportLegacyFinanceFile = async (file: File | null) => {
    if (!file) return;
    setLegacyError('');
    setLegacyImporting(true);
    try {
      const res = await importLegacyFinanceJsonFile(file, legacyImportMode);
      await refreshData();
      showToast(
        `${res.expensesCount} lançamentos importados para Finanças (${
          legacyImportMode === 'replace' ? 'base financeira substituída' : 'mesclados'
        }).`,
        'success'
      );
    } catch (err) {
      setLegacyError(err instanceof Error ? err.message : 'Erro ao importar arquivo financeiro.');
    } finally {
      setLegacyImporting(false);
      if (legacyFinanceFileRef.current) legacyFinanceFileRef.current.value = '';
    }
  };

  const handleImportLegacyFinanceConnected = async () => {
    setLegacyError('');
    setLegacyImporting(true);
    try {
      const res = await migrateLegacyFinanceFromCloud(undefined, 'merge');
      await refreshData();
      showToast(
        `Migração concluída: ${res.expensesCount} lançamentos e ${res.statusesCount} status importados para Finanças.`,
        'success'
      );
    } catch (err) {
      setLegacyError(err instanceof Error ? err.message : 'Erro ao importar do Gist antigo.');
    } finally {
      setLegacyImporting(false);
    }
  };

  const handleImportLegacyFinanceGist = async (e: React.FormEvent) => {
    e.preventDefault();
    setLegacyError('');
    setLegacyImporting(true);
    try {
      const res = await migrateLegacyFinanceFromCloud(legacyGistToken, 'merge');
      setLegacyGistToken('');
      await refreshData();
      showToast(
        `Migração via Gist concluída: ${res.expensesCount} lançamentos importados para Finanças.`,
        'success'
      );
    } catch (err) {
      setLegacyError(err instanceof Error ? err.message : 'Erro ao importar do Gist antigo.');
    } finally {
      setLegacyImporting(false);
    }
  };

  /* ==================== NOTIFICAÇÕES ==================== */
  const handleToggleNotifications = async (enable: boolean) => {
    if (enable) {
      const perm = await requestNotificationPermissionManual();
      setNotifPerm(perm);
      if (perm !== 'granted') {
        showToast('Permissão de notificação não concedida pelo navegador.', 'warning');
        return;
      }
    }
    await saveNotificationSettings({
      ...data.notificationSettings,
      enabled: enable,
    });
    await refreshData();
    showToast(enable ? 'Notificações locais ativadas.' : 'Notificações locais desativadas.', 'info');
  };

  const pinCfg = data.userPreferences.pinConfig;
  const pinEnabled = Boolean(pinCfg.enabled && pinCfg.hash);
  const biometricEnabled = Boolean(pinCfg.enabled && pinCfg.biometricEnabled && pinCfg.biometricCredentialId);
  const anyLockActive = pinEnabled || biometricEnabled;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      <div>
        <div className="back-nav-row">
          <BackButton label="Voltar" onClick={() => navigate('/')} />
        </div>
        <div className="module-header" style={{ marginBottom: 4 }}>
          <div>
            <h1 className="module-title">Configurações</h1>
            <p className="module-subtitle">
              Nuvem criptografada Zero-Knowledge, aparência, biometria, PIN, atalhos e backups
            </p>
          </div>
        </div>
      </div>

      {/* APARÊNCIA (TEMA: SISTEMA / CLARO / ESCURO) */}
      <section className="card" style={{ padding: 20 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 600 }}>Aparência</h2>
            <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Escolha entre automático do sistema, branco fosco ou obsidiana escuro
            </p>
          </div>

          <div className="tab-group" role="radiogroup" aria-label="Tema da interface">
            <button
              type="button"
              className={`tab-btn ${themePref === 'system' ? 'active' : ''}`}
              onClick={() => setThemePref('system')}
            >
              <Monitor size={14} />
              <span>Sistema</span>
            </button>
            <button
              type="button"
              className={`tab-btn ${themePref === 'light' ? 'active' : ''}`}
              onClick={() => setThemePref('light')}
            >
              <Sun size={14} />
              <span>Claro</span>
            </button>
            <button
              type="button"
              className={`tab-btn ${themePref === 'dark' ? 'active' : ''}`}
              onClick={() => setThemePref('dark')}
            >
              <Moon size={14} />
              <span>Escuro</span>
            </button>
          </div>
        </div>
      </section>

      {/* INTELIGÊNCIA MERIDIAN (API GEMINI — CUSTO R$ 0,00) */}
      <section className="card" style={{ padding: 20 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            marginBottom: 10,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 600 }}>
              Inteligência Meridian (API Gemini)
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Motor gratuito <code>gemini-3.5-flash-lite</code> em escopo estritamente fechado nos seus
              dados internos e PDF acadêmico. A chave fica criptografada em AES-256-GCM na nuvem.
            </p>
          </div>
          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary"
            style={{ minHeight: 32, padding: '0 10px', fontSize: '0.78rem' }}
          >
            <span>Gerar chave gratuita</span>
            <ExternalLink size={13} />
          </a>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1 1 260px' }}>
            <input
              type={showGeminiKey ? 'text' : 'password'}
              className="input"
              value={geminiApiKey}
              onChange={(e) => setGeminiApiKey(e.target.value)}
              placeholder="Cole sua chave AIza... do Google AI Studio"
              autoComplete="off"
              style={{ paddingRight: 40 }}
            />
            <button
              type="button"
              className="icon-btn"
              onClick={() => setShowGeminiKey((v) => !v)}
              aria-label={showGeminiKey ? 'Ocultar chave' : 'Mostrar chave'}
              style={{
                position: 'absolute',
                right: 4,
                top: '50%',
                transform: 'translateY(-50%)',
                width: 30,
                height: 30,
              }}
            >
              {showGeminiKey ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>

          <button type="button" className="btn btn-primary" onClick={() => void handleSaveGeminiKey()}>
            Salvar chave
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            disabled={testingGemini || !geminiApiKey.trim()}
            onClick={() => void handleTestGeminiKey()}
          >
            {testingGemini ? 'Testando...' : 'Testar Conexão'}
          </button>

          {data.userPreferences.geminiApiKey && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setGeminiApiKey('');
                void saveUserPreferences({
                  ...data.userPreferences,
                  geminiApiKey: '',
                }).then(() => {
                  void refreshData();
                  showToast('Chave da API Gemini removida.', 'info');
                });
              }}
            >
              Remover
            </button>
          )}
        </div>

        {geminiTestResult && (
          <div
            style={{
              marginTop: 10,
              fontSize: '0.8rem',
              color: geminiTestResult.ok ? 'var(--accent-bronze)' : '#ef4444',
            }}
          >
            {geminiTestResult.message}
          </div>
        )}

        <div
          style={{
            marginTop: 16,
            paddingTop: 14,
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ minWidth: 160 }}>
            <div style={{ fontSize: '0.84rem', fontWeight: 500 }}>Voz da Assistente</div>
            <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
              Voz neural humana (Gemini Native Audio) com fallback offline
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', flex: '1 1 240px', justifyContent: 'flex-end' }}>
            <select
              className="input"
              aria-label="Voz da Assistente"
              value={neuralVoiceMode}
              onChange={(e) => {
                const val = e.target.value as MeridianVoiceMode;
                setNeuralVoiceMode(val);
                saveNeuralVoiceMode(val);
                showToast('Voz da assistente atualizada.', 'success');
              }}
              style={{ maxWidth: 250, minHeight: 36 }}
            >
              <option value="Aoede">Aoede — Suave e natural (Neural)</option>
              <option value="Kore">Kore — Firme e articulada (Neural)</option>
              <option value="Leda">Leda — Leve e expressiva (Neural)</option>
              <option value="offline">Voz Local do Aparelho (Offline)</option>
            </select>

            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: 36 }}
              disabled={previewingVoice}
              onClick={() => {
                unlockMeridianAudio();
                setPreviewingVoice(true);
                setVoicePreviewNotice('');
                void speakMeridianNeural(
                  'Olá, Senhor Igor. Inteligência Meridian pronta para ajudar com sua agenda, finanças e faculdade.',
                  geminiApiKey || data.userPreferences.geminiApiKey || '',
                  neuralVoiceMode
                )
                  .then((res) => {
                    if (res.fallbackReason) {
                      setVoicePreviewNotice(res.fallbackReason);
                    }
                  })
                  .finally(() => setPreviewingVoice(false));
              }}
            >
              <Play size={13} />
              <span>{previewingVoice ? 'Gerando...' : 'Ouvir prévia'}</span>
            </button>
          </div>
        </div>

        {voicePreviewNotice && (
          <div style={{ marginTop: 8, fontSize: '0.76rem', color: '#ef4444' }}>
            {voicePreviewNotice}
          </div>
        )}
      </section>

      {/* 1. SINCRONIZAÇÃO EM NUVEM CRIPTOGRAFADA (ZERO-KNOWLEDGE — CUSTO R$ 0,00) */}
      <section className="card" style={{ padding: 20 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            marginBottom: 14,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Cloud size={18} color="var(--accent-bronze)" />
            <h2 style={{ margin: 0, fontSize: '1rem' }}>
              Nuvem Unificada Criptografada (PC ↔ Celular · R$ 0,00)
            </h2>
          </div>
          <span className={`badge ${cloudMeta.connected ? 'badge-accent' : ''}`}>
            {cloudMeta.connected
              ? cloudStatus === 'syncing'
                ? 'Sincronizando...'
                : 'Nuvem conectada • Sincronizado'
              : 'Somente local'}
          </span>
        </div>

        {cloudMeta.connected ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                padding: 14,
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--bg-elevated)',
                fontSize: '0.84rem',
                color: 'var(--text-secondary)',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <div>
                Conta conectada: <strong style={{ color: 'var(--text-primary)' }}>@{cloudMeta.username}</strong>{' '}
                · GitHub Gist privado cifrado (AES-256-GCM)
              </div>
              <div>
                Última sincronização:{' '}
                <strong style={{ color: 'var(--text-primary)' }}>
                  {cloudMeta.lastSyncedAt
                    ? new Date(cloudMeta.lastSyncedAt).toLocaleString('pt-BR')
                    : 'Agora'}
                </strong>
              </div>
              <div>
                Sincroniza automaticamente Finanças, Faculdade, Lembretes, Agenda e Configurações.
                Para conectar outro aparelho, basta colar sua mesma chave do GitHub nele.
              </div>
            </div>

            {contextCloudError && <div className="form-error">{contextCloudError}</div>}

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={cloudStatus === 'syncing'}
                onClick={() => void syncCloudNow(false)}
              >
                <RefreshCw size={15} className={cloudStatus === 'syncing' ? 'spin-icon' : undefined} />
                <span>{cloudStatus === 'syncing' ? 'Sincronizando...' : 'Sincronizar agora'}</span>
              </button>
              <button type="button" className="btn btn-danger" onClick={handleDisconnectCloud}>
                <CloudOff size={15} />
                <span>Desconectar este aparelho</span>
              </button>
            </div>
          </div>
        ) : (
          <form className="form-grid" onSubmit={(e) => void handleConnectCloud(e)}>
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              Mesmo mecanismo gratuito do aplicativo financeiro anterior: conecte sua conta via{' '}
              <strong>GitHub Gist privado</strong> com criptografia <strong>AES-256-GCM</strong>.
              Sua chave fica protegida no dispositivo por chave não-exportável no IndexedDB e nunca entra no repositório.
            </p>

            <ol
              style={{
                margin: 0,
                paddingLeft: 18,
                fontSize: '0.8rem',
                color: 'var(--text-secondary)',
                lineHeight: 1.6,
              }}
            >
              <li>
                Use sua chave do GitHub existente (escopo <code>gist</code>) ou gere uma nova no link abaixo.
              </li>
              <li>
                Cole a chave aqui uma única vez no computador e no celular para manter toda a Meridian em sincronia.
              </li>
            </ol>

            <div>
              <a
                href={GITHUB_TOKEN_CREATE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary"
                style={{ minHeight: 36, fontSize: '0.8rem', padding: '0 12px' }}
              >
                <span>Criar chave no GitHub (permissão gist)</span>
                <ExternalLink size={13} />
              </a>
            </div>

            {cloudError && <div className="form-error">{cloudError}</div>}

            <label className="field">
              <span className="field-label">Chave do GitHub (Personal Access Token · escopo gist)</span>
              <input
                type="password"
                className="input"
                value={ghToken}
                onChange={(e) => setGhToken(e.target.value)}
                placeholder="Cole sua chave ghp_... ou github_pat_... aqui"
                autoComplete="off"
                required
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={cloudConnecting || !ghToken.trim()}
                onClick={() => void runConnectCloud(true)}
                title="Ignora Gists antigos incompatíveis e cria um Gist privado novo com esta chave"
              >
                <span>Iniciar nuvem limpa com esta chave</span>
              </button>
              <button type="submit" className="btn btn-primary" disabled={cloudConnecting}>
                <Cloud size={15} />
                <span>{cloudConnecting ? 'Conectando e cifrando...' : 'Conectar e Sincronizar'}</span>
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 2. SEGURANÇA: BLOQUEIO A CADA 10 MINUTOS + BIOMETRIA NATIVA + PIN */}
      <section className="card" style={{ padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <Shield size={18} color="var(--accent-bronze)" />
          <h2 style={{ margin: 0, fontSize: '1rem' }}>
            Biometria e Bloqueio Automático (10 min)
          </h2>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Biometria WebAuthn + PIN */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: '0.9rem', fontWeight: 500, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Lock size={15} color="var(--accent-bronze)" />
                  <span>Bloqueio de Tela (Biometria & PIN)</span>
                  <span className={`badge ${anyLockActive ? 'badge-success' : ''}`}>
                    {anyLockActive ? 'Protegido' : 'Desativado'}
                  </span>
                </div>
                <p style={{ margin: '6px 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)', maxWidth: 580 }}>
                  Bloqueia automaticamente após <strong>{pinTimeout === 0 ? 'reabertura imediata' : `${pinTimeout} min de inatividade`}</strong>.
                  O PIN é salvo apenas como hash SHA-256 com salt local; a biometria usa WebAuthn nativo do celular/computador.
                </p>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {biometricSupported && (
                  biometricEnabled ? (
                    <button type="button" className="btn btn-secondary" onClick={() => void handleDisableBiometric()}>
                      <Fingerprint size={15} />
                      <span>Desativar Biometria</span>
                    </button>
                  ) : (
                    <button type="button" className="btn btn-primary" onClick={() => void handleEnableBiometric()}>
                      <Fingerprint size={15} />
                      <span>Ativar Biometria</span>
                    </button>
                  )
                )}

                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setPinValue('');
                    setPinConfirm('');
                    setPinError('');
                    setPinModalOpen(true);
                  }}
                >
                  <KeyRound size={15} />
                  <span>{pinEnabled ? 'Alterar PIN' : 'Configurar PIN'}</span>
                </button>

                {anyLockActive && (
                  <>
                    <button type="button" className="btn btn-secondary" onClick={lockNow}>
                      Bloquear agora
                    </button>
                    <button type="button" className="btn btn-danger" onClick={() => void handleDisableAllLock()}>
                      Desativar Bloqueio
                    </button>
                  </>
                )}
              </div>
            </div>

            {anyLockActive && (
              <div style={{ marginTop: 14, maxWidth: 280 }}>
                <label className="field">
                  <span className="field-label">Bloquear automaticamente por inatividade</span>
                  <select
                    className="select"
                    value={pinTimeout}
                    onChange={(e) => void handleUpdatePinTimeout(Number(e.target.value))}
                  >
                    <option value={0}>Imediato (sempre ao reabrir)</option>
                    <option value={1}>Após 1 minuto</option>
                    <option value={5}>Após 5 minutos</option>
                    <option value={10}>Após 10 minutos (Padrão)</option>
                    <option value={30}>Após 30 minutos</option>
                  </select>
                </label>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 2B. ABERTURA CINEMATOGRÁFICA (5s · IMAX 70mm + WEB AUDIO API) */}
      <section className="card" style={{ padding: 20 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 4 }}>
              <Play size={16} color="var(--accent-bronze)" />
              <h2 style={{ margin: 0, fontSize: '1rem' }}>Abertura Cinematográfica (5s)</h2>
            </div>
            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Vídeo oficial em tela cheia (<code>intro.mp4</code>) com áudio ativo ao desbloquear.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                fontSize: '0.82rem',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={introEnabled}
                onChange={(e) => {
                  setIntroEnabled(e.target.checked);
                  showToast(
                    e.target.checked
                      ? 'Abertura cinematográfica ativada ao iniciar.'
                      : 'Abertura automática desativada.',
                    'info'
                  );
                }}
              />
              <span>Exibir ao abrir</span>
            </label>

            <button
              type="button"
              className="btn btn-primary"
              style={{ minHeight: 38, padding: '0 14px', fontSize: '0.82rem' }}
              onClick={replayIntro}
            >
              <Play size={14} />
              <span>Rever abertura (com som)</span>
            </button>
          </div>
        </div>
      </section>

      {/* 3. APLICATIVOS EXTERNOS & PORTAL ACADÊMICO */}
      <section className="card" style={{ padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <Link2 size={18} color="var(--accent-bronze)" />
          <h2 style={{ margin: 0, fontSize: '1rem' }}>Aplicativos Externos e Portal</h2>
        </div>

        <form className="form-grid" onSubmit={(e) => void handleSaveMainUrls(e)}>
          {urlsError && <div className="form-error">{urlsError}</div>}

          <label className="field">
            <span className="field-label">URL do Assistente (padrão: Gemini · somente https://)</span>
            <input
              type="url"
              className="input"
              value={assistantUrl}
              onChange={(e) => setAssistantUrl(e.target.value)}
              placeholder="https://gemini.google.com/"
            />
          </label>

          <label className="field">
            <span className="field-label">URL do Portal Acadêmico AVA CEAP (somente https://)</span>
            <input
              type="url"
              className="input"
              value={portalUrl}
              onChange={(e) => setPortalUrl(e.target.value)}
              placeholder="https://ava.ceap.br/form-login.php"
            />
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary">
              Salvar Endereços
            </button>
          </div>
        </form>
      </section>

      {/* 4. ATALHOS DE COMANDO RÁPIDO */}
      <section className="card" style={{ padding: 20 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            marginBottom: 14,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Link2 size={18} color="var(--accent-bronze)" />
            <h2 style={{ margin: 0, fontSize: '1rem' }}>Atalhos de Comando Rápido</h2>
          </div>
          <button type="button" className="btn btn-secondary" onClick={openNewLink}>
            <Plus size={15} />
            <span>Adicionar Atalho</span>
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {data.appLinks.map((link, idx) => (
            <div
              key={link.id}
              className="card"
              style={{
                padding: '10px 12px',
                backgroundColor: 'var(--bg-elevated)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: '0.9rem' }}>{link.label}</strong>
                  {!link.visible && <span className="badge">Oculto</span>}
                </div>
                <div
                  style={{
                    fontSize: '0.78rem',
                    color: 'var(--text-muted)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {link.url || 'Aguardando endereço https://'}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Mover para cima"
                  disabled={idx === 0}
                  onClick={() => void moveLink(idx, -1)}
                >
                  <ArrowUp size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Mover para baixo"
                  disabled={idx === data.appLinks.length - 1}
                  onClick={() => void moveLink(idx, 1)}
                >
                  <ArrowDown size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={link.visible ? 'Ocultar atalho' : 'Exibir atalho'}
                  onClick={() => void toggleLinkVisible(link)}
                >
                  {link.visible ? <Eye size={15} /> : <EyeOff size={15} />}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Editar ${link.label}`}
                  onClick={() => openEditLink(link)}
                >
                  <Edit3 size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remover ${link.label}`}
                  onClick={async () => {
                    await deleteAppLink(link.id);
                    await refreshData();
                    showToast('Atalho removido.', 'info');
                  }}
                >
                  <Trash2 size={15} color="var(--status-danger)" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 5. BACKUP LOCAL & TRANSFERÊNCIA POR ARQUIVO */}
      <section className="card" style={{ padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <Download size={18} color="var(--accent-bronze)" />
          <h2 style={{ margin: 0, fontSize: '1rem' }}>Backup Manual (.json / .meridian)</h2>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary" onClick={() => void handleExportJson()}>
            <Download size={15} />
            <span>Exportar Padrão (.json)</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setExportPassword('');
              setExportPasswordConfirm('');
              setExportError('');
              setExportPassOpen(true);
            }}
          >
            <Lock size={15} color="var(--accent-bronze)" />
            <span>Exportar Criptografado (.meridian)</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} />
            <span>Importar Backup</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.meridian,application/json"
            style={{ display: 'none' }}
            onChange={(e) => void handleFileChosen(e.target.files?.[0] || null)}
          />
        </div>
      </section>

      {/* 5B. MIGRAÇÃO DO SISTEMA FINANCEIRO ANTIGO */}
      <section className="card" style={{ padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <Wallet size={18} color="var(--accent-bronze)" />
          <h2 style={{ margin: 0, fontSize: '1rem' }}>
            Importar Lançamentos do Sistema Financeiro Antigo
          </h2>
        </div>
        <p style={{ margin: '0 0 14px', fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          Traga todas as suas despesas, salários, parcelas e histórico de pagamentos do aplicativo
          financeiro anterior diretamente para o módulo nativo <strong>Finanças</strong> (os dados
          são mesclados sem apagar nada existente e passam a sincronizar na nuvem criptografada da Meridian).
        </p>

        {legacyError && (
          <div className="form-error" style={{ marginBottom: 12 }}>
            {legacyError}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16 }}>
          <div className="fin-segment" style={{ width: 'auto' }}>
            <button
              type="button"
              className={`fin-segment-btn ${legacyImportMode === 'replace' ? 'active' : ''}`}
              style={{ padding: '6px 12px' }}
              onClick={() => setLegacyImportMode('replace')}
            >
              Substituir Finanças
            </button>
            <button
              type="button"
              className={`fin-segment-btn ${legacyImportMode === 'merge' ? 'active' : ''}`}
              style={{ padding: '6px 12px' }}
              onClick={() => setLegacyImportMode('merge')}
            >
              Mesclar com atuais
            </button>
          </div>

          {cloudMeta.connected && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={legacyImporting}
              onClick={() => void handleImportLegacyFinanceConnected()}
            >
              <Cloud size={15} />
              <span>
                {legacyImporting
                  ? 'Importando histórico...'
                  : `Importar do Financeiro Antigo (@${cloudMeta.username})`}
              </span>
            </button>
          )}

          <button
            type="button"
            className="btn btn-secondary"
            disabled={legacyImporting}
            onClick={() => legacyFinanceFileRef.current?.click()}
          >
            <Upload size={15} />
            <span>Importar Lançamentos (.json)</span>
          </button>

          <input
            ref={legacyFinanceFileRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={(e) => void handleImportLegacyFinanceFile(e.target.files?.[0] || null)}
          />
        </div>

        <form
          onSubmit={(e) => void handleImportLegacyFinanceGist(e)}
          style={{
            borderTop: '1px solid var(--border-subtle)',
            paddingTop: 14,
            display: 'flex',
            gap: 10,
            flexWrap: 'wrap',
            alignItems: 'flex-end',
          }}
        >
          <label className="field" style={{ flex: 1, minWidth: 220 }}>
            <span className="field-label">
              Ou importar direto do Gist privado antigo (Personal Access Token com escopo gist)
            </span>
            <input
              type="password"
              className="input"
              value={legacyGistToken}
              onChange={(e) => setLegacyGistToken(e.target.value)}
              placeholder="ghp_... ou github_pat_..."
              autoComplete="off"
            />
          </label>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={legacyImporting || !legacyGistToken.trim()}
          >
            <Cloud size={15} />
            <span>{legacyImporting ? 'Importando...' : 'Importar do Gist Antigo'}</span>
          </button>
        </form>
      </section>

      {/* 6. NOTIFICAÇÕES LOCAIS (PC E CELULAR PWA) */}
      <section className="card" style={{ padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <Bell size={18} color="var(--accent-bronze)" />
          <h2 style={{ margin: 0, fontSize: '1rem' }}>Notificações Locais (Notification API + PWA)</h2>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              cursor: 'pointer',
            }}
          >
            <div>
              <div style={{ fontSize: '0.9rem', fontWeight: 500 }}>
                Ativar alertas locais (
                {notifPerm === 'unsupported' ? 'Não suportado' : `Permissão: ${notifPerm}`})
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                Solicita permissão somente quando ativado manualmente.
              </div>
            </div>
            <input
              type="checkbox"
              disabled={!isNotificationApiSupported()}
              checked={data.notificationSettings.enabled}
              onChange={(e) => void handleToggleNotifications(e.target.checked)}
            />
          </label>

          {data.notificationSettings.enabled && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 6 }}>
              <div>
                <div className="field-label" style={{ marginBottom: 8 }}>
                  Quando disparar alertas
                </div>
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: '0.86rem' }}>
                  {(
                    [
                      ['alertAtTime', 'No horário agendado'],
                      ['alertOneHourBefore', '1 hora antes'],
                      ['alertOneDayBefore', '1 dia antes'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(data.notificationSettings[key])}
                        onChange={async (e) => {
                          await saveNotificationSettings({
                            ...data.notificationSettings,
                            [key]: e.target.checked,
                          });
                          await refreshData();
                        }}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <div className="field-label" style={{ marginBottom: 8 }}>
                  Módulos monitorados
                </div>
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: '0.86rem' }}>
                  {(
                    [
                      ['notifyAgenda', 'Agenda'],
                      ['notifyReminders', 'Lembretes com horário'],
                      ['notifyAcademic', 'Prazos da Faculdade'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={data.notificationSettings[key]}
                        onChange={async (e) => {
                          await saveNotificationSettings({
                            ...data.notificationSettings,
                            [key]: e.target.checked,
                          });
                          await refreshData();
                        }}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={async () => {
                    const ok = await dispatchLocalNotification(
                      `test-${Date.now()}`,
                      'Meridian — Teste de Notificação',
                      'Alertas locais ativos neste dispositivo (custo R$ 0,00).'
                    );
                    showToast(
                      ok
                        ? 'Notificação de teste disparada.'
                        : 'Não foi possível disparar a notificação. Verifique as permissões do navegador.',
                      ok ? 'success' : 'warning'
                    );
                  }}
                >
                  <Bell size={15} />
                  <span>Testar notificação agora</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Dialog: Atalho */}
      <Dialog
        open={linkModalOpen}
        title={editingLink ? 'Editar Atalho' : 'Novo Atalho'}
        onClose={() => setLinkModalOpen(false)}
      >
        <form className="form-grid" onSubmit={(e) => void handleSaveLink(e)}>
          {linkError && <div className="form-error">{linkError}</div>}
          <label className="field">
            <span className="field-label">Nome *</span>
            <input
              className="input"
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
              placeholder="Ex.: CEJUSC, Biblioteca, Notion"
              required
            />
          </label>
          <label className="field">
            <span className="field-label">Endereço (somente https://)</span>
            <input
              type="url"
              className="input"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://..."
            />
          </label>
          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setLinkModalOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary">
              Salvar Atalho
            </button>
          </div>
        </form>
      </Dialog>

      {/* Dialog: Configurar PIN Local */}
      <Dialog open={pinModalOpen} title="Configurar PIN Local" onClose={() => setPinModalOpen(false)}>
        <form className="form-grid" onSubmit={(e) => void handleSavePin(e)}>
          {pinError && <div className="form-error">{pinError}</div>}
          <label className="field">
            <span className="field-label">Novo PIN (4 a 6 dígitos)</span>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              className="input"
              value={pinValue}
              onChange={(e) => setPinValue(e.target.value.replace(/\D/g, ''))}
              placeholder="••••"
              required
            />
          </label>
          <label className="field">
            <span className="field-label">Confirmar PIN</span>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              className="input"
              value={pinConfirm}
              onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, ''))}
              placeholder="••••"
              required
            />
          </label>
          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setPinModalOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary">
              Ativar PIN
            </button>
          </div>
        </form>
      </Dialog>

      {/* Dialog: Senha para Exportação .meridian */}
      <Dialog
        open={exportPassOpen}
        title="Exportar Backup Criptografado (.meridian)"
        onClose={() => setExportPassOpen(false)}
      >
        <form className="form-grid" onSubmit={(e) => void handleExportEncrypted(e)}>
          {exportError && <div className="form-error">{exportError}</div>}
          <label className="field">
            <span className="field-label">Senha de proteção</span>
            <input
              type="password"
              className="input"
              value={exportPassword}
              onChange={(e) => setExportPassword(e.target.value)}
              required
            />
          </label>
          <label className="field">
            <span className="field-label">Confirmar senha</span>
            <input
              type="password"
              className="input"
              value={exportPasswordConfirm}
              onChange={(e) => setExportPasswordConfirm(e.target.value)}
              required
            />
          </label>
          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setExportPassOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary">
              Criptografar e Baixar
            </button>
          </div>
        </form>
      </Dialog>

      {/* Dialog: Descriptografar Importação .meridian */}
      <Dialog
        open={importPassOpen}
        title="Descriptografar Arquivo .meridian"
        onClose={() => setImportPassOpen(false)}
      >
        <form className="form-grid" onSubmit={(e) => void handleDecryptImport(e)}>
          {importError && <div className="form-error">{importError}</div>}
          <label className="field">
            <span className="field-label">Senha do backup</span>
            <input
              type="password"
              className="input"
              value={importPassword}
              onChange={(e) => setImportPassword(e.target.value)}
              required
              autoFocus
            />
          </label>
          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setImportPassOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary">
              Descriptografar
            </button>
          </div>
        </form>
      </Dialog>

      {/* Dialog: Pré-visualização de Importação */}
      <Dialog
        open={Boolean(importPreview)}
        title="Pré-visualização do Backup"
        onClose={() => {
          setImportPreview(null);
          setPendingFile(null);
        }}
      >
        {importPreview && (
          <div className="form-grid">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <span className="badge badge-accent">
                {importPreview.encrypted ? 'Arquivo .meridian (AES-256-GCM)' : 'Arquivo .json padrão'}
              </span>
              <span className="badge badge-success">Esquema validado</span>
            </div>

            <div
              className="card"
              style={{
                padding: 14,
                backgroundColor: 'var(--bg-elevated)',
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 8,
                fontSize: '0.85rem',
              }}
            >
              <div>Lembretes: <strong>{importPreview.counts.reminders}</strong></div>
              <div>Compromissos: <strong>{importPreview.counts.calendarEvents}</strong></div>
              <div>Disciplinas: <strong>{importPreview.counts.academicSubjects}</strong></div>
              <div>Atividades: <strong>{importPreview.counts.academicActivities}</strong></div>
              <div>Despesas Finanças: <strong>{importPreview.counts.financeExpenses}</strong></div>
              <div>Atalhos: <strong>{importPreview.counts.appLinks}</strong></div>
            </div>

            <div className="form-actions" style={{ flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setImportPreview(null);
                  setPendingFile(null);
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void handleApplyImport('replace')}
              >
                Substituir Tudo
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleApplyImport('merge')}
              >
                Mesclar Dados
              </button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
