import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Download,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Lock,
  Plus,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { BackButton } from '../../components/BackButton';
import { Dialog } from '../../components/Dialog';
import {
  applyImportedBackup,
  exportEncryptedMeridianBackup,
  exportStandardJsonBackup,
  parseBackupFile,
  type ParsedBackupPreview,
} from '../../database/backupService';
import { FINANCIAL_APP_URL } from '../../database/db';
import {
  deleteAppLink,
  saveAllAppLinks,
  saveAppLink,
  saveNotificationSettings,
  saveUserPreferences,
} from '../../database/repositories';
import type { AppLink } from '../../database/types';
import { generateSaltHex, hashPinWithSalt } from '../../services/cryptoService';
import {
  dispatchLocalNotification,
  getNotificationPermission,
  isNotificationApiSupported,
  requestNotificationPermissionManual,
} from '../../services/notificationService';
import { validateHttpsUrl } from '../../services/urlValidation';

export function SettingsPage() {
  const { data, refreshData, showToast, setPrivacyMode, lockNow } = useApp();
  const navigate = useNavigate();

  // Links Principais
  const [assistantUrl, setAssistantUrl] = useState(data.userPreferences.assistantUrl);
  const [portalUrl, setPortalUrl] = useState(data.userPreferences.academicPortalUrl);
  const [urlsError, setUrlsError] = useState('');

  // Atalhos Acesso Rápido
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [editingLink, setEditingLink] = useState<AppLink | null>(null);
  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState('');

  // PIN Local
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinValue, setPinValue] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinTimeout, setPinTimeout] = useState<number>(data.userPreferences.pinConfig.inactivityMinutes);
  const [pinError, setPinError] = useState('');

  // Backup Criptografado (.meridian)
  const [exportPassOpen, setExportPassOpen] = useState(false);
  const [exportPassword, setExportPassword] = useState('');
  const [exportPasswordConfirm, setExportPasswordConfirm] = useState('');
  const [exportError, setExportError] = useState('');

  // Importação Segura
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [importPassOpen, setImportPassOpen] = useState(false);
  const [importPassword, setImportPassword] = useState('');
  const [importError, setImportError] = useState('');
  const [importPreview, setImportPreview] = useState<ParsedBackupPreview | null>(null);

  // Notificações
  const [notifPerm, setNotifPerm] = useState(() => getNotificationPermission());

  useEffect(() => {
    setAssistantUrl(data.userPreferences.assistantUrl);
    setPortalUrl(data.userPreferences.academicPortalUrl);
    setPinTimeout(data.userPreferences.pinConfig.inactivityMinutes);
  }, [data.userPreferences]);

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
    showToast('Endereços externos salvos com segurança.', 'success');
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

  /* ==================== PIN LOCAL ==================== */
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
        enabled: true,
        salt,
        hash,
        inactivityMinutes: pinTimeout,
      },
    });
    await refreshData();
    setPinValue('');
    setPinConfirm('');
    setPinModalOpen(false);
    showToast('Bloqueio por PIN local ativado.', 'success');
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
    await refreshData();
    showToast('Tempo de bloqueio atualizado.', 'info');
  };

  const handleDisablePin = async () => {
    await saveUserPreferences({
      ...data.userPreferences,
      pinConfig: {
        enabled: false,
        salt: '',
        hash: '',
        inactivityMinutes: 15,
      },
    });
    await refreshData();
    showToast('Bloqueio por PIN local desativado.', 'info');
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
      await applyImportedBackup(importPreview.payload, mode);
      await refreshData();
      setImportPreview(null);
      setPendingFile(null);
      showToast(
        mode === 'replace'
          ? 'Dados substituídos com sucesso (backup automático de segurança baixado antes).'
          : 'Dados mesclados com sucesso.',
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao importar dados.', 'danger');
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

  const pinEnabled = Boolean(data.userPreferences.pinConfig.enabled && data.userPreferences.pinConfig.hash);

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
              Links externos, atalhos, privacidade local, backup criptografado e notificações
            </p>
          </div>
        </div>
      </div>

      {/* 1. APLICATIVOS EXTERNOS & PORTAL ACADÊMICO */}
      <section className="card" style={{ padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <Link2 size={18} color="var(--text-primary)" />
          <h2 style={{ margin: 0, fontSize: '1rem' }}>Aplicativos Externos e Portal</h2>
        </div>

        <form className="form-grid" onSubmit={(e) => void handleSaveMainUrls(e)}>
          {urlsError && <div className="form-error">{urlsError}</div>}

          <div className="field">
            <span className="field-label">Aplicativo Financeiro (Independente · Somente link)</span>
            <input className="input" value={FINANCIAL_APP_URL} readOnly disabled />
          </div>

          <label className="field">
            <span className="field-label">URL do Assistente Independente (somente https://)</span>
            <input
              type="url"
              className="input"
              value={assistantUrl}
              onChange={(e) => setAssistantUrl(e.target.value)}
              placeholder="https://..."
            />
          </label>

          <label className="field">
            <span className="field-label">URL do Portal Acadêmico (somente https://)</span>
            <input
              type="url"
              className="input"
              value={portalUrl}
              onChange={(e) => setPortalUrl(e.target.value)}
              placeholder="https://..."
            />
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary">
              Salvar Endereços
            </button>
          </div>
        </form>
      </section>

      {/* 2. ATALHOS DE ACESSO RÁPIDO */}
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
            <Link2 size={18} color="var(--text-primary)" />
            <h2 style={{ margin: 0, fontSize: '1rem' }}>Atalhos de Acesso Rápido</h2>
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
                  {!link.url && <span className="badge badge-warning">Configuração pendente</span>}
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

      {/* 3. PRIVACIDADE VISUAL & BLOQUEIO POR PIN LOCAL */}
      <section className="card" style={{ padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <Shield size={18} color="var(--text-primary)" />
          <h2 style={{ margin: 0, fontSize: '1rem' }}>Privacidade Visual e Bloqueio por PIN</h2>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, cursor: 'pointer' }}>
            <div>
              <div style={{ fontSize: '0.9rem', fontWeight: 500 }}>Iniciar sempre em Modo Discrição</div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                Borra títulos e descrições automaticamente ao abrir a Meridian.
              </div>
            </div>
            <input
              type="checkbox"
              checked={data.userPreferences.privacyModeDefault}
              onChange={async (e) => {
                const next = e.target.checked;
                await saveUserPreferences({
                  ...data.userPreferences,
                  privacyModeDefault: next,
                });
                setPrivacyMode(next);
                await refreshData();
              }}
            />
          </label>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: '0.9rem', fontWeight: 500, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Lock size={15} color="var(--text-primary)" />
                  <span>Bloqueio por PIN Local</span>
                  <span className={`badge ${pinEnabled ? 'badge-success' : ''}`}>
                    {pinEnabled ? 'Ativo' : 'Desativado'}
                  </span>
                </div>
                <p style={{ margin: '6px 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)', maxWidth: 560 }}>
                  O PIN (4 a 6 dígitos) é armazenado apenas como hash SHA-256 com salt local (Web Crypto API).
                  Aviso transparente: o bloqueio local protege contra curiosos com o aparelho desbloqueado, mas não
                  substitui a criptografia de disco do sistema operacional.
                </p>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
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
                {pinEnabled && (
                  <>
                    <button type="button" className="btn btn-secondary" onClick={lockNow}>
                      Bloquear agora
                    </button>
                    <button type="button" className="btn btn-danger" onClick={() => void handleDisablePin()}>
                      Desativar PIN
                    </button>
                  </>
                )}
              </div>
            </div>

            {pinEnabled && (
              <div style={{ marginTop: 12, maxWidth: 260 }}>
                <label className="field">
                  <span className="field-label">Bloquear por inatividade</span>
                  <select
                    className="select"
                    value={pinTimeout}
                    onChange={(e) => void handleUpdatePinTimeout(Number(e.target.value))}
                  >
                    <option value={0}>Imediato (ao reabrir)</option>
                    <option value={5}>Após 5 minutos</option>
                    <option value={15}>Após 15 minutos</option>
                    <option value={30}>Após 30 minutos</option>
                  </select>
                </label>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 4. BACKUP E TRANSFERÊNCIA CRIPTOGRAFADA */}
      <section className="card" style={{ padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <Download size={18} color="var(--text-primary)" />
          <h2 style={{ margin: 0, fontSize: '1rem' }}>Backup e Transferência entre PC e Celular</h2>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
          <button type="button" className="btn btn-secondary" onClick={() => void handleExportJson()}>
            <Download size={15} />
            <span>Exportar Backup Padrão (.json)</span>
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
            <Lock size={15} color="var(--text-primary)" />
            <span>Exportar Protegido por Senha (.meridian)</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} />
            <span>Importar Backup (.json / .meridian)</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.meridian,application/json"
            style={{ display: 'none' }}
            onChange={(e) => void handleFileChosen(e.target.files?.[0] || null)}
          />
        </div>

        <div
          className="card"
          style={{
            padding: 14,
            backgroundColor: 'var(--bg-elevated)',
            fontSize: '0.82rem',
            color: 'var(--text-secondary)',
          }}
        >
          <strong style={{ color: 'var(--text-primary)', display: 'block', marginBottom: 6 }}>
            Como transferir dados com segurança entre PC e Celular (Custo R$ 0,00)
          </strong>
          <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <li>
              Clique em <strong>Exportar Protegido por Senha (.meridian)</strong> e escolha uma senha forte. O
              arquivo é cifrado no navegador com PBKDF2 (100.000 iterações) + AES-256-GCM.
            </li>
            <li>
              Envie o arquivo <code>.meridian</code> para o outro dispositivo (Google Drive, e-mail, cabo USB ou
              mensagens salvas).
            </li>
            <li>
              No outro dispositivo, abra <strong>Configurações → Importar Backup</strong>, selecione o arquivo,
              digite a senha e escolha <strong>Mesclar</strong> ou <strong>Substituir</strong>.
            </li>
          </ol>
        </div>
      </section>

      {/* 5. NOTIFICAÇÕES LOCAIS */}
      <section className="card" style={{ padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <Bell size={18} color="var(--text-primary)" />
          <h2 style={{ margin: 0, fontSize: '1rem' }}>Notificações Locais do Navegador</h2>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, cursor: 'pointer' }}>
            <div>
              <div style={{ fontSize: '0.9rem', fontWeight: 500 }}>
                Ativar alertas locais ({notifPerm === 'unsupported' ? 'Não suportado' : `Permissão: ${notifPerm}`})
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                A permissão só é solicitada quando você ativa esta opção manualmente.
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
                  Quando disparar alertas (Notification API + Service Worker PWA)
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
                        : 'Não foi possível disparar a notificação. Verifique as permissões do sistema.',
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

          <div
            style={{
              padding: 12,
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--bg-elevated)',
              fontSize: '0.78rem',
              color: 'var(--text-secondary)',
            }}
          >
            <strong>Limitações transparentes sem servidor push (Custo R$ 0,00):</strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 3 }}>
              <li>
                <strong>Desktop (Chrome/Edge/Firefox):</strong> Alertas funcionam enquanto a aba ou PWA estiver
                aberto.
              </li>
              <li>
                <strong>Android (Chrome PWA):</strong> O sistema pode suspender abas em segundo plano; ao reabrir a
                Meridian, itens vencidos aparecem no banner superior.
              </li>
              <li>
                <strong>iOS (Safari PWA):</strong> O iOS não dispara timers locais com o app fechado sem servidor Web
                Push; a verificação de vencidos ocorre automaticamente ao reabrir o app.
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* Dialog: Atalho */}
      <Dialog
        open={linkModalOpen}
        title={editingLink ? 'Editar Atalho' : 'Novo Atalho de Acesso Rápido'}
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
          <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            Os dados serão criptografados localmente com PBKDF2 (100.000 iterações, SHA-256) e AES-256-GCM.
          </p>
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

      {/* Dialog: Senha para Descriptografar Importação .meridian */}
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

      {/* Dialog: Pré-visualização de Importação (Mesclar ou Substituir) */}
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
              <span className={`badge ${importPreview.encrypted ? 'badge-accent' : ''}`}>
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
              <div>Atalhos: <strong>{importPreview.counts.appLinks}</strong></div>
            </div>

            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Ao escolher <strong>Substituir</strong>, a Meridian baixará automaticamente um backup de segurança dos
              seus dados atuais antes da substituição.
            </p>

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
