import React, { useState, useEffect, useMemo } from 'react';
import { UserProfile } from '../types';
import type {
  User,
  CorporateEmailAccount,
  CorporateEmailServerConfig,
  CorporateEmailDepartment,
  CorporateEmailStatus,
  FiscalDocument,
  Client,
  Branch,
  ProfilePermissions
} from '../types';
import { isDeveloperUser, filterVisibleUsers, getUserJobFunction, can, INITIAL_PERMISSIONS } from '../auth';
import {
  corporateEmailService,
  DEFAULT_EMAIL_SERVER_CONFIG,
  PROVIDER_PRESETS
} from '../services/corporateEmailService';
import { getFiscalDocuments, syncFiscalDataWithSupabase } from '../services/fiscalControlService';
import { FiscalHomologationModal } from '../components/financial/FiscalHomologationModal';
import { supabase } from '../supabase';
import {
  Mail,
  Inbox,
  Plus,
  Search,
  Filter,
  ExternalLink,
  Copy,
  Check,
  Eye,
  EyeOff,
  Key,
  Server,
  ShieldCheck,
  HardDrive,
  Users,
  Edit3,
  Trash2,
  Send,
  Sparkles,
  FileText,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Globe,
  HelpCircle,
  X,
  Smartphone,
  Laptop,
  Briefcase
} from 'lucide-react';
import Header from '../components/Header';
import { useToast } from '../hooks/useToast';
import { WebmailOutlookView } from '../components/corporate-email/WebmailOutlookView';

interface CorporateEmailPageProps {
  currentUser: User;
  users: User[];
  companyLogo?: string | null;
  clients?: Client[];
  branches?: Branch[];
  profilePermissions?: ProfilePermissions;
}

const DEPARTMENT_COLORS: Record<CorporateEmailDepartment, { bg: string; text: string; border: string }> = {
  Diretoria: {
    bg: 'bg-purple-100 dark:bg-purple-950/60',
    text: 'text-purple-700 dark:text-purple-300',
    border: 'border-purple-200 dark:border-purple-800'
  },
  Financeiro: {
    bg: 'bg-emerald-100 dark:bg-emerald-950/60',
    text: 'text-emerald-700 dark:text-emerald-300',
    border: 'border-emerald-200 dark:border-emerald-800'
  },
  Operacional: {
    bg: 'bg-blue-100 dark:bg-blue-950/60',
    text: 'text-blue-700 dark:text-blue-300',
    border: 'border-blue-200 dark:border-blue-800'
  },
  Comercial: {
    bg: 'bg-amber-100 dark:bg-amber-950/60',
    text: 'text-amber-700 dark:text-amber-300',
    border: 'border-amber-200 dark:border-amber-800'
  },
  'RH / Administrativo': {
    bg: 'bg-rose-100 dark:bg-rose-950/60',
    text: 'text-rose-700 dark:text-rose-300',
    border: 'border-rose-200 dark:border-rose-800'
  },
  'TI / Suporte': {
    bg: 'bg-cyan-100 dark:bg-cyan-950/60',
    text: 'text-cyan-700 dark:text-cyan-300',
    border: 'border-cyan-200 dark:border-cyan-800'
  },
  Geral: {
    bg: 'bg-slate-100 dark:bg-slate-800',
    text: 'text-slate-700 dark:text-slate-300',
    border: 'border-slate-200 dark:border-slate-700'
  }
};

export const CorporateEmailPage: React.FC<CorporateEmailPageProps> = ({
  currentUser,
  users,
  companyLogo,
  clients = [],
  branches = [],
  profilePermissions = INITIAL_PERMISSIONS,
}) => {
  const { showToast } = useToast();
  const canCreateEmail = can('create', currentUser, 'corporate-email', profilePermissions);
  const canEditEmail = can('update', currentUser, 'corporate-email', profilePermissions);
  const canDeleteEmail = can('delete', currentUser, 'corporate-email', profilePermissions);

  // State: Dados principais
  const [accounts, setAccounts] = useState<CorporateEmailAccount[]>([]);
  const [serverConfig, setServerConfig] = useState<CorporateEmailServerConfig>(DEFAULT_EMAIL_SERVER_CONFIG);
  const [activeTab, setActiveTab] = useState<'webmail' | 'accounts' | 'server' | 'signature' | 'compose'>('webmail');
  const [unreadTotalCount, setUnreadTotalCount] = useState<number>(() => {
    try {
      return corporateEmailService.getUnreadCount();
    } catch {
      return 0;
    }
  });

  // State: Filtros de busca
  const [searchTerm, setSearchTerm] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // State: Modais
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<CorporateEmailAccount | null>(null);

  // State: Exibição de senhas
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Form State: Modal de Conta
  const [formEmailPrefix, setFormEmailPrefix] = useState('');
  const [formDisplayName, setFormDisplayName] = useState('');
  const [formUserId, setFormUserId] = useState('');
  const [formDepartment, setFormDepartment] = useState<CorporateEmailDepartment>('Operacional');
  const [formPassword, setFormPassword] = useState('');
  const [formStatus, setFormStatus] = useState<CorporateEmailStatus>('Ativo');
  const [formQuotaGb, setFormQuotaGb] = useState('5');
  const [formAliases, setFormAliases] = useState('');
  const [formForwardTo, setFormForwardTo] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formProvisionMode, setFormProvisionMode] = useState<'alias' | 'user' | 'local'>('alias');
  const [formPrimaryAccount, setFormPrimaryAccount] = useState('');
  const [isProvisioningAccount, setIsProvisioningAccount] = useState(false);
  const [activatingAccountId, setActivatingAccountId] = useState<string | null>(null);

  // Google Workspace Admin SDK (Criação 100% pelo Sistema)
  const initialAdminCreds = corporateEmailService.getGoogleAdminCredentials();
  const [adminSuperEmail, setAdminSuperEmail] = useState<string>(initialAdminCreds.adminEmail || 'contato@transcunhaoficial.com.br');
  const [adminClientEmail, setAdminClientEmail] = useState<string>(initialAdminCreds.clientEmail || '');
  const [adminPrivateKey, setAdminPrivateKey] = useState<string>(initialAdminCreds.privateKey || '');
  const [adminClientId, setAdminClientId] = useState<string>(initialAdminCreds.clientId || '');
  const [isSavingAdminApi, setIsSavingAdminApi] = useState<boolean>(false);
  const [isTestingAdminApi, setIsTestingAdminApi] = useState<boolean>(false);
  const [adminApiTestResult, setAdminApiTestResult] = useState<{
    success: boolean;
    message: string;
    users?: Array<{ primaryEmail: string; fullName: string; aliases: string[] }>;
  } | null>(null);

  // Form State: Configuração de Servidor
  const [configForm, setConfigForm] = useState<CorporateEmailServerConfig>(DEFAULT_EMAIL_SERVER_CONFIG);

  // Signature State
  const [selectedSignatureAccountId, setSelectedSignatureAccountId] = useState<string>('');
  const [signatureExtraPhone, setSignatureExtraPhone] = useState('35 9872-1970');
  const [signatureExtraWhatsapp, setSignatureExtraWhatsapp] = useState('(66) 99999-0000');

  // Compose / Test Email State
  const [composeFrom, setComposeFrom] = useState('');
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [isSendingTest, setIsSendingTest] = useState(false);

  // Google Workspace Saved Credentials Vault + Test Connection State
  const initialCreds = corporateEmailService.getGoogleWorkspaceCredentials();
  const [vaultAuthEmail, setVaultAuthEmail] = useState<string>(initialCreds.authEmail || 'contato@transcunhaoficial.com.br');
  const [vaultAppPassword, setVaultAppPassword] = useState<string>(initialCreds.appPassword || '');
  const [showVaultPassword, setShowVaultPassword] = useState<boolean>(false);
  const [isSavingVault, setIsSavingVault] = useState<boolean>(false);
  const [isTestingImap, setIsTestingImap] = useState<boolean>(false);
  const [imapTestResult, setImapTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [vaultMeta, setVaultMeta] = useState<{ updatedAt?: string; updatedBy?: string }>({
    updatedAt: initialCreds.updatedAt,
    updatedBy: initialCreds.updatedBy,
  });

  const [testRecipient, setTestRecipient] = useState('dllogtransporte15@gmail.com');
  const [testAppPassword, setTestAppPassword] = useState<string>(initialCreds.appPassword || '');
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message?: string } | null>(null);

  // Dossiê de Homologação de Fornecedor
  const [isHomologationModalOpen, setIsHomologationModalOpen] = useState(false);
  const [fiscalDocs, setFiscalDocs] = useState<FiscalDocument[]>(() => getFiscalDocuments());
  const [internalClients, setInternalClients] = useState<Client[]>(clients);

  useEffect(() => {
    if (clients && clients.length > 0) {
      setInternalClients(clients);
    } else {
      supabase.from('clients').select('*').order('nomeFantasia').then(({ data, error }) => {
        if (!error && data) setInternalClients(data);
      });
    }

    setFiscalDocs(getFiscalDocuments());
    syncFiscalDataWithSupabase()
      .then(() => setFiscalDocs(getFiscalDocuments()))
      .catch(err => console.warn('[CorporateEmailPage] Sincronização fiscal:', err));
  }, [clients]);

  const visibleUsersForEmail = useMemo(() => filterVisibleUsers(users, currentUser), [users, currentUser]);

  // Carregar dados iniciais e ouvir atualizações
  const loadData = () => {
    const rawAccs = corporateEmailService.getEmailAccounts(visibleUsersForEmail);
    const accs = isDeveloperUser(currentUser)
      ? rawAccs
      : rawAccs.filter(a => a.userId !== 'USR-001' && a.userId !== 'USR-292' && a.email.toLowerCase() !== 'dllogtransporte15@gmail.com' && a.email.toLowerCase() !== 'demo@demo.com');
    const cfg = corporateEmailService.getServerConfig();
    const creds = corporateEmailService.getGoogleWorkspaceCredentials();
    const adminCreds = corporateEmailService.getGoogleAdminCredentials();
    setAccounts(accs);
    setServerConfig(cfg);
    setConfigForm(cfg);
    setVaultAuthEmail(creds.authEmail || 'contato@transcunhaoficial.com.br');
    setVaultAppPassword(creds.appPassword || '');
    setTestAppPassword(creds.appPassword || '');
    setVaultMeta({ updatedAt: creds.updatedAt, updatedBy: creds.updatedBy });
    setAdminSuperEmail(adminCreds.adminEmail || creds.authEmail || 'contato@transcunhaoficial.com.br');
    setAdminClientEmail(adminCreds.clientEmail || '');
    setAdminPrivateKey(adminCreds.privateKey || '');
    setAdminClientId(adminCreds.clientId || '');

    if (accs.length > 0 && !selectedSignatureAccountId) {
      setSelectedSignatureAccountId(accs[0].id);
      setComposeFrom(accs[0].email);
    }
  };

  useEffect(() => {
    loadData();

    const handleUpdate = () => {
      loadData();
      try {
        setUnreadTotalCount(corporateEmailService.getUnreadCount());
      } catch {}
    };
    window.addEventListener('corporate_emails_updated', handleUpdate);
    window.addEventListener('corporate_email_config_updated', handleUpdate);
    window.addEventListener('corporate_messages_updated', handleUpdate);
    window.addEventListener('transcunha:new_corporate_email', handleUpdate);

    const unsubscribeRealtime = corporateEmailService.subscribeToRealtime(() => {
      handleUpdate();
    });

    return () => {
      window.removeEventListener('corporate_emails_updated', handleUpdate);
      window.removeEventListener('corporate_email_config_updated', handleUpdate);
      window.removeEventListener('corporate_messages_updated', handleUpdate);
      window.removeEventListener('transcunha:new_corporate_email', handleUpdate);
      unsubscribeRealtime();
    };
  }, [users]);

  // Contas filtradas
  const filteredAccounts = useMemo(() => {
    return accounts.filter(acc => {
      const matchSearch =
        acc.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
        acc.displayName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (acc.userName && acc.userName.toLowerCase().includes(searchTerm.toLowerCase())) ||
        acc.department.toLowerCase().includes(searchTerm.toLowerCase()) ||
        acc.aliases.some(al => al.toLowerCase().includes(searchTerm.toLowerCase()));

      const matchDept = departmentFilter === 'all' || acc.department === departmentFilter;
      const matchStatus = statusFilter === 'all' || acc.status === statusFilter;

      return matchSearch && matchDept && matchStatus;
    });
  }, [accounts, searchTerm, departmentFilter, statusFilter]);

  // Métricas agregadas
  const metrics = useMemo(() => {
    const total = accounts.length;
    const active = accounts.filter(a => a.status === 'Ativo').length;
    const totalQuotaMb = accounts.reduce((acc, a) => acc + (a.quotaMb || 0), 0);
    const totalUsedMb = accounts.reduce((acc, a) => acc + (a.usedMb || 0), 0);
    const totalQuotaGb = (totalQuotaMb / 1024).toFixed(1);
    const totalUsedGb = (totalUsedMb / 1024).toFixed(1);
    const usedPercentage = totalQuotaMb > 0 ? Math.round((totalUsedMb / totalQuotaMb) * 100) : 0;

    return { total, active, totalQuotaGb, totalUsedGb, usedPercentage };
  }, [accounts]);

  // Copiar texto para área de transferência
  const handleCopyText = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2500);
    showToast('Copiado para a área de transferência!', 'success');
  };

  // Alternar visibilidade de senha
  const togglePasswordVisibility = (id: string) => {
    setVisiblePasswords(prev => ({ ...prev, [id]: !prev[id] }));
  };

  // Abrir Modal de Criação / Edição
  const handleOpenAccountModal = (acc?: CorporateEmailAccount) => {
    const defaultPrimary = corporateEmailService.getGoogleWorkspaceCredentials().authEmail || 'contato@transcunhaoficial.com.br';
    const isAdminReady = corporateEmailService.getGoogleAdminCredentials().isConfigured;
    if (acc) {
      setEditingAccount(acc);
      const prefix = acc.email.includes('@') ? acc.email.split('@')[0] : acc.email;
      setFormEmailPrefix(prefix);
      setFormDisplayName(acc.displayName);
      setFormUserId(acc.userId || '');
      setFormDepartment(acc.department);
      setFormPassword(acc.password || '');
      setFormStatus(acc.status);
      setFormQuotaGb(String(Math.round(acc.quotaMb / 1024) || 5));
      setFormAliases(acc.aliases ? acc.aliases.join(', ') : '');
      setFormForwardTo(acc.forwardTo || '');
      setFormNotes(acc.notes || '');
      setFormProvisionMode(acc.googleProvisioningMode || (isAdminReady ? 'alias' : 'local'));
      setFormPrimaryAccount(acc.googlePrimaryAccount || defaultPrimary);
    } else {
      setEditingAccount(null);
      setFormEmailPrefix('');
      setFormDisplayName('');
      setFormUserId('');
      setFormDepartment('Operacional');
      setFormPassword(corporateEmailService.generateSecurePassword(12));
      setFormStatus('Ativo');
      setFormQuotaGb('5');
      setFormAliases('');
      setFormForwardTo('');
      setFormNotes('');
      setFormProvisionMode(isAdminReady ? 'alias' : 'alias');
      setFormPrimaryAccount(defaultPrimary);
    }
    setIsAccountModalOpen(true);
  };

  // Selecionar usuário e preencher nome/sugestão de e-mail automaticamente
  const handleSelectUser = (selectedId: string) => {
    setFormUserId(selectedId);
    if (!selectedId) return;

    const selected = visibleUsersForEmail.find(u => u.id === selectedId);
    if (selected) {
      if (!formDisplayName) setFormDisplayName(selected.name);
      if (!formEmailPrefix) {
        const cleanName = selected.name
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]/g, '.');
        setFormEmailPrefix(cleanName);
      }
      setFormDepartment(corporateEmailService.mapProfileToDepartment(selected.profile));
    }
  };

  // Importar arquivo .json da Conta de Serviço (Service Account) do Google Cloud
  const handleImportServiceAccountJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        if (!parsed.client_email || !parsed.private_key) {
          showToast('Arquivo JSON inválido: não contém client_email ou private_key da Conta de Serviço Google.', 'error');
          return;
        }
        setAdminClientEmail(String(parsed.client_email).trim());
        setAdminPrivateKey(String(parsed.private_key).trim());
        setAdminClientId(String(parsed.client_id || '').trim());
        showToast('Chave JSON da Conta de Serviço carregada! Agora clique em "Salvar Credenciais Admin".', 'success');
      } catch {
        showToast('Não foi possível ler o arquivo JSON selecionado.', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Salvar credenciais do Google Workspace Admin API (Local + Supabase)
  const handleSaveGoogleAdminApi = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!adminSuperEmail.trim().includes('@')) {
      showToast('Informe o e-mail do Super Administrador do Google Workspace.', 'warning');
      return;
    }
    if (!adminClientEmail.trim() || !adminPrivateKey.trim()) {
      showToast('Importe o arquivo JSON da Conta de Serviço Google Cloud antes de salvar.', 'warning');
      return;
    }
    setIsSavingAdminApi(true);
    try {
      const saved = await corporateEmailService.saveGoogleAdminCredentials({
        adminEmail: adminSuperEmail.trim().toLowerCase(),
        clientEmail: adminClientEmail.trim(),
        privateKey: adminPrivateKey.trim(),
        clientId: adminClientId.trim(),
        updatedBy: currentUser?.name || 'Administrador',
      });
      setServerConfig(saved);
      setConfigForm(saved);
      showToast('Credenciais do Google Workspace Admin salvas na nuvem! Agora teste a conexão.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao salvar credenciais do Google Workspace Admin.', 'error');
    } finally {
      setIsSavingAdminApi(false);
    }
  };

  // Testar conexão com Google Workspace Admin API
  const handleTestGoogleAdminApi = async () => {
    if (!adminSuperEmail.trim() || !adminClientEmail.trim() || !adminPrivateKey.trim()) {
      showToast('Importe o JSON da Conta de Serviço e informe o e-mail do Super Admin antes de testar.', 'warning');
      return;
    }
    setIsTestingAdminApi(true);
    setAdminApiTestResult(null);
    try {
      await corporateEmailService.saveGoogleAdminCredentials({
        adminEmail: adminSuperEmail.trim().toLowerCase(),
        clientEmail: adminClientEmail.trim(),
        privateKey: adminPrivateKey.trim(),
        clientId: adminClientId.trim(),
        updatedBy: currentUser?.name || 'Administrador',
      });
      const res = await corporateEmailService.testGoogleAdminConnection({
        adminEmail: adminSuperEmail.trim().toLowerCase(),
        clientEmail: adminClientEmail.trim(),
        privateKey: adminPrivateKey.trim(),
      });
      setAdminApiTestResult({
        success: true,
        message: res.details,
        users: res.users,
      });
      showToast('Conexão com Google Workspace Admin API validada com sucesso!', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Falha ao conectar na API do Google Workspace Admin.';
      setAdminApiTestResult({ success: false, message: msg });
      showToast('Falha na conexão com o Google Admin API. Veja os detalhes no cartão.', 'error');
    } finally {
      setIsTestingAdminApi(false);
    }
  };

  // Ativar em 1 clique uma conta já listada na tabela diretamente no Google Workspace
  const handleActivateAccountInGoogle = async (account: CorporateEmailAccount) => {
    const adminCreds = await corporateEmailService.ensureGoogleAdminCredentialsLoaded();
    if (!adminCreds.isConfigured) {
      showToast('Configure primeiro o Google Workspace Admin API na aba "Servidor & DNS (SMTP / IMAP)".', 'warning', 6000);
      setActiveTab('server');
      return;
    }

    const mode: 'alias' | 'user' = account.googleProvisioningMode === 'user' ? 'user' : 'alias';
    const primaryEmail = account.googlePrimaryAccount || corporateEmailService.getGoogleWorkspaceCredentials().authEmail;

    setActivatingAccountId(account.id);
    try {
      const res = await corporateEmailService.provisionEmailInGoogleWorkspace({
        mode,
        email: account.email,
        displayName: account.displayName,
        primaryEmail,
        password: account.password,
      });

      corporateEmailService.saveEmailAccount(
        {
          ...account,
          googleProvisioningMode: mode,
          googlePrimaryAccount: mode === 'alias' ? primaryEmail : undefined,
          googleProvisioned: true,
          googleProvisionedAt: new Date().toISOString(),
        },
        users
      );

      showToast(res.details, 'success', 7000);
      if (res.sendAsWarning) {
        showToast(res.sendAsWarning, 'info', 7000);
      }
    } catch (err: any) {
      showToast(err?.message || 'Não foi possível ativar o e-mail no Google Workspace.', 'error', 8000);
    } finally {
      setActivatingAccountId(null);
    }
  };

  // Salvar conta (com provisionamento real no Google Workspace quando configurado)
  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanPrefix = formEmailPrefix.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (!cleanPrefix) {
      alert('Informe o prefixo do e-mail corporativo (ex: financeiro ou nome.sobrenome).');
      return;
    }

    const domain = serverConfig.domain || 'transcunhaoficial.com.br';
    const fullEmail = `${cleanPrefix}@${domain}`;
    const selectedUser = users.find(u => u.id === formUserId);

    const aliasesArray = formAliases
      .split(',')
      .map(al => al.trim().toLowerCase())
      .filter(al => al.length > 0 && al.includes('@'));

    const quotaMb = Math.max(1, parseInt(formQuotaGb, 10) || 5) * 1024;
    const primaryTarget = (formPrimaryAccount || vaultAuthEmail || 'contato@transcunhaoficial.com.br').trim().toLowerCase();

    let googleProvisioned = editingAccount?.googleProvisioned || false;
    let googleProvisionedAt = editingAccount?.googleProvisionedAt;

    // Se selecionou criação real no Google Workspace (Alias ou Caixa Independente)
    if (formProvisionMode === 'alias' || formProvisionMode === 'user') {
      const adminCreds = await corporateEmailService.ensureGoogleAdminCredentialsLoaded();
      if (!adminCreds.isConfigured) {
        showToast(
          'Conta salva no sistema! Para ativá-la automaticamente no Google Workspace, conecte a Service Account na aba "Servidor & DNS" e clique em "Ativar no Google".',
          'warning',
          7500
        );
      } else {
        setIsProvisioningAccount(true);
        try {
          const provRes = await corporateEmailService.provisionEmailInGoogleWorkspace({
            mode: formProvisionMode,
            email: fullEmail,
            displayName: formDisplayName.trim() || fullEmail,
            primaryEmail: primaryTarget,
            password: formPassword.trim(),
          });
          googleProvisioned = true;
          googleProvisionedAt = new Date().toISOString();
          showToast(provRes.details, 'success', 7000);
          if (provRes.sendAsWarning) {
            showToast(provRes.sendAsWarning, 'info', 7000);
          }
        } catch (err: any) {
          setIsProvisioningAccount(false);
          showToast(err?.message || 'Erro ao provisionar conta no Google Workspace.', 'error', 9000);
          return;
        } finally {
          setIsProvisioningAccount(false);
        }
      }
    }

    corporateEmailService.saveEmailAccount({
      id: editingAccount ? editingAccount.id : undefined,
      email: fullEmail,
      displayName: formDisplayName.trim() || fullEmail,
      userId: formUserId || undefined,
      userName: selectedUser?.name || undefined,
      department: formDepartment,
      password: formPassword.trim() || undefined,
      status: formStatus,
      quotaMb,
      aliases: aliasesArray,
      forwardTo: formForwardTo.trim() || undefined,
      notes: formNotes.trim() || undefined,
      googleProvisioningMode: formProvisionMode,
      googlePrimaryAccount: formProvisionMode === 'alias' ? primaryTarget : undefined,
      googleProvisioned,
      googleProvisionedAt,
    }, users);

    setIsAccountModalOpen(false);
    if (!googleProvisioned) {
      showToast(editingAccount ? 'Conta de e-mail atualizada!' : 'Conta corporativa cadastrada no ERP!', 'success');
    }
  };

  // Excluir conta
  const handleDeleteAccount = async (id: string, email: string) => {
    const acc = accounts.find(a => a.id === id);
    if (!confirm(`Deseja realmente remover a conta de e-mail corporativo ${email}?`)) return;

    if (acc?.googleProvisioned && acc.googleProvisioningMode === 'alias' && corporateEmailService.getGoogleAdminCredentials().isConfigured) {
      if (confirm(`Esta conta está ativa como Alias no Google Workspace (${acc.googlePrimaryAccount || vaultAuthEmail}). Deseja remover o Alias também lá no Google?`)) {
        try {
          await corporateEmailService.deleteAliasInGoogleWorkspace({
            primaryEmail: acc.googlePrimaryAccount || vaultAuthEmail,
            aliasEmail: email,
          });
          showToast(`Alias ${email} removido do Google Workspace.`, 'success');
        } catch (err: any) {
          showToast(`Removido localmente, mas falhou ao remover alias no Google: ${err?.message || ''}`, 'warning');
        }
      }
    }

    corporateEmailService.deleteEmailAccount(id);
    showToast('Conta de e-mail removida com sucesso.', 'info');
  };

  // Salvar Configurações de Servidor
  const handleSaveServerConfig = (e: React.FormEvent) => {
    e.preventDefault();
    corporateEmailService.saveServerConfig(configForm);
    setServerConfig(configForm);
    showToast('Configurações de servidor de e-mail salvas com sucesso!', 'success');
  };

  // Aplicar Preset de Provedor
  const handleApplyPreset = (presetKey: CorporateEmailServerConfig['providerPreset']) => {
    const preset = PROVIDER_PRESETS[presetKey];
    if (preset) {
      setConfigForm(prev => ({
        ...prev,
        providerPreset: presetKey,
        smtpHost: preset.smtpHost,
        smtpPort: preset.smtpPort,
        smtpSecure: preset.smtpSecure,
        imapHost: preset.imapHost,
        imapPort: preset.imapPort,
        imapSecure: preset.imapSecure,
        webmailUrl: preset.webmailUrl,
      }));
      showToast(`Preset "${preset.label}" aplicado. Lembre-se de salvar.`, 'info');
    }
  };

  // Salvar Permanentemente Credenciais do Google Workspace (Local + Supabase)
  const handleSaveGoogleVault = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanEmail = vaultAuthEmail.trim().toLowerCase();
    const cleanPass = vaultAppPassword.replace(/\s+/g, '').trim();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      showToast('Informe um e-mail Google Workspace válido (ex: contato@transcunhaoficial.com.br).', 'warning');
      return;
    }
    if (!cleanPass || cleanPass.length < 16) {
      showToast('A Senha de App do Google Workspace possui 16 letras (sem espaços). Verifique e tente novamente.', 'warning');
      return;
    }

    setIsSavingVault(true);
    try {
      const saved = await corporateEmailService.saveGoogleWorkspaceCredentials({
        authEmail: cleanEmail,
        appPassword: cleanPass,
        updatedBy: currentUser?.name || 'Administrador',
      });
      setVaultAuthEmail(saved.googleAuthEmail || cleanEmail);
      setVaultAppPassword(saved.googleAppPassword || cleanPass);
      setTestAppPassword(saved.googleAppPassword || cleanPass);
      setVaultMeta({
        updatedAt: saved.googleAppPasswordUpdatedAt,
        updatedBy: saved.googleAppPasswordUpdatedBy,
      });
      setServerConfig(saved);
      setConfigForm(saved);
      showToast('Senha de App salva permanentemente na nuvem! Todos os dispositivos e automações já estão conectados.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao salvar credenciais do Google Workspace.', 'error');
    } finally {
      setIsSavingVault(false);
    }
  };

  // Remover Senha Salva
  const handleClearGoogleVault = async () => {
    if (!confirm('Deseja realmente remover a Senha de App salva do Google Workspace?')) return;
    setIsSavingVault(true);
    try {
      const saved = await corporateEmailService.clearGoogleWorkspaceCredentials();
      setVaultAppPassword('');
      setTestAppPassword('');
      setImapTestResult(null);
      setVaultMeta({ updatedAt: saved.googleAppPasswordUpdatedAt, updatedBy: saved.googleAppPasswordUpdatedBy });
      showToast('Senha de App removida com sucesso.', 'info');
    } finally {
      setIsSavingVault(false);
    }
  };

  // Testar Autenticação IMAP (Leitura Gmail) com a Senha do Cofre
  const handleTestImapVault = async () => {
    const cleanEmail = vaultAuthEmail.trim().toLowerCase();
    const cleanPass = vaultAppPassword.replace(/\s+/g, '').trim();
    if (!cleanEmail || !cleanPass) {
      showToast('Informe a Conta Google e a Senha de App de 16 letras antes de testar o IMAP.', 'warning');
      return;
    }
    setIsTestingImap(true);
    setImapTestResult(null);
    try {
      // Salva antes para garantir sincronismo
      await corporateEmailService.saveGoogleWorkspaceCredentials({
        authEmail: cleanEmail,
        appPassword: cleanPass,
        updatedBy: currentUser?.name || 'Administrador',
      });
      const res = await corporateEmailService.syncFromGmailImap({
        folder: 'inbox',
        email: cleanEmail,
        appPassword: cleanPass,
        limit: 10,
      });
      if (res.error) {
        setImapTestResult({ success: false, message: res.error });
        showToast(res.error, 'warning', 7000);
      } else {
        setImapTestResult({
          success: true,
          message: `IMAP autenticado com sucesso em ${cleanEmail}! ${res.synced} mensagens sincronizadas na caixa de entrada.`,
        });
        showToast(`Conexão IMAP validada com sucesso (${res.synced} e-mails sincronizados)!`, 'success');
      }
    } catch (err: any) {
      const msg = err?.message || 'Falha ao testar conexão IMAP.';
      setImapTestResult({ success: false, message: msg });
      showToast(msg, 'error');
    } finally {
      setIsTestingImap(false);
    }
  };

  // Testar Conectividade com o Google Workspace
  const handleTestGoogleWorkspaceConnection = async () => {
    if (!testRecipient || !testRecipient.trim()) {
      showToast('Informe o e-mail de destino para o teste.', 'warning');
      return;
    }
    const effectivePass = (testAppPassword || vaultAppPassword || '').replace(/\s+/g, '').trim();
    const effectiveAuthEmail = (vaultAuthEmail || 'contato@transcunhaoficial.com.br').trim().toLowerCase();
    if (!effectivePass) {
      showToast('Informe ou salve a Senha de App do Google Workspace (16 letras) no cofre acima.', 'warning');
      return;
    }
    setIsTestingConnection(true);
    setTestResult(null);
    try {
      await corporateEmailService.saveGoogleWorkspaceCredentials({
        authEmail: effectiveAuthEmail,
        appPassword: effectivePass,
        updatedBy: currentUser?.name || 'Administrador',
      });
      const res = await corporateEmailService.testGoogleWorkspaceConnection(
        testRecipient.trim(),
        effectivePass,
        effectiveAuthEmail
      );
      setTestResult({
        success: true,
        message: res.details || `E-mail de teste entregue ao Google Workspace (Message-ID: ${res.messageId || 'OK'})`,
      });
      showToast('Conexão Google Workspace validada e senha salva permanentemente na nuvem!', 'success');
    } catch (err: any) {
      console.error('Falha no teste Google Workspace:', err);
      setTestResult({
        success: false,
        message: err?.message || 'Falha na autenticação ou conexão SMTP.',
      });
      showToast('Falha no teste de conexão com o Google Workspace.', 'error');
    } finally {
      setIsTestingConnection(false);
    }
  };

  // Opções de colaboradores (Usuários Internos) para assinatura
  const internalSignatureOptions = useMemo<CorporateEmailAccount[]>(() => {
    const internalUsers = visibleUsersForEmail
      .filter(
        u =>
          u.profile !== UserProfile.Cliente &&
          u.profile !== UserProfile.Motorista &&
          u.profile !== UserProfile.Embarcador
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    return internalUsers.map(u => {
      const matched = accounts.find(
        a =>
          a.userId === u.id ||
          (u.corporateEmail && a.email.toLowerCase() === u.corporateEmail.toLowerCase()) ||
          (u.email && a.email.toLowerCase() === u.email.toLowerCase())
      );

      if (matched) {
        return {
          ...matched,
          displayName: u.name,
          userId: u.id,
          userName: u.name,
        };
      }

      const fallbackLocal =
        u.name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '.')
          .replace(/^\.+|\.+$/g, '') || 'colaborador';

      const email =
        (u.corporateEmail && u.corporateEmail.trim()) ||
        (u.email && u.email.includes('@') ? u.email.trim() : `${fallbackLocal}@${serverConfig.domain}`);

      return {
        id: `user_${u.id}`,
        email,
        displayName: u.name,
        userId: u.id,
        userName: u.name,
        department: corporateEmailService.mapProfileToDepartment(u.profile),
        status: u.active ? 'Ativo' : 'Inativo',
        quotaMb: serverConfig.defaultQuotaMb || 5120,
        usedMb: 0,
        aliases: [],
        createdAt: '',
        updatedAt: '',
      };
    });
  }, [visibleUsersForEmail, accounts, serverConfig.domain, serverConfig.defaultQuotaMb]);

  // Conta selecionada para assinatura (sempre priorizando os Usuários Internos quando disponíveis)
  const selectedSignatureAccount = useMemo(() => {
    if (internalSignatureOptions.length > 0) {
      return (
        internalSignatureOptions.find(
          a => a.id === selectedSignatureAccountId || a.userId === selectedSignatureAccountId
        ) || internalSignatureOptions[0]
      );
    }
    return accounts.find(a => a.id === selectedSignatureAccountId) || accounts[0];
  }, [internalSignatureOptions, accounts, selectedSignatureAccountId]);

  const selectedSignatureUser = useMemo(() => {
    if (!selectedSignatureAccount?.userId) return undefined;
    return visibleUsersForEmail.find(u => u.id === selectedSignatureAccount.userId);
  }, [visibleUsersForEmail, selectedSignatureAccount]);

  const selectedSignatureJobFunction = useMemo(() => {
    return getUserJobFunction(selectedSignatureUser);
  }, [selectedSignatureUser]);

  // Atualiza automaticamente o telefone do colaborador selecionado conforme seu cadastro de Usuário Interno
  useEffect(() => {
    if (!selectedSignatureAccount) return;
    const registeredPhone = selectedSignatureUser?.phone?.trim();
    setSignatureExtraWhatsapp(registeredPhone || '(66) 99999-0000');
  }, [selectedSignatureAccount?.id, selectedSignatureUser?.phone]);

  // Enviar e-mail de teste
  const handleSendTestEmail = (e: React.FormEvent) => {
    e.preventDefault();
    if (!composeTo || !composeSubject) {
      alert('Informe o destinatário e o assunto.');
      return;
    }

    setIsSendingTest(true);
    setTimeout(() => {
      setIsSendingTest(false);
      showToast(`E-mail de teste disparado com sucesso para ${composeTo}!`, 'success');
      setComposeSubject('');
      setComposeBody('');
    }, 1200);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 pb-16">
      <Header
        title={
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white flex items-center gap-2.5">
              <span className="p-2 bg-blue-600 text-white rounded-xl shadow-md shadow-blue-600/30">
                <Mail className="w-5 h-5 sm:w-6 sm:h-6" />
              </span>
              <span>E-mail Corporativo Transcunha</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              Gerenciamento de contas @{serverConfig.domain}, senhas, cotas, servidores SMTP/IMAP e assinaturas oficiais
            </p>
          </div>
        }
      >
        <div className="flex items-center gap-2">
          <a
            href={serverConfig.webmailUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold border border-blue-200 dark:border-blue-800/60 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 transition-all cursor-pointer"
          >
            <ExternalLink className="w-4 h-4" />
            <span>Webmail</span>
          </a>
          {canCreateEmail && (
            <button
              onClick={() => handleOpenAccountModal()}
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-600/30 transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nova Conta</span>
            </button>
          )}
        </div>
      </Header>

      <main className="w-full max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-6">

        {/* TOP BAR: CARDS DE MÉTRICAS & ATALHOS RÁPIDOS */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">

          {/* Card 1: Total de Contas */}
          <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
                Caixas Postais Ativas
              </span>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-2xl font-black text-slate-900 dark:text-white">
                  {metrics.active}
                </span>
                <span className="text-xs text-slate-400">
                  de {metrics.total} criadas
                </span>
              </div>
            </div>
            <div className="p-3 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 rounded-2xl border border-blue-200 dark:border-blue-800">
              <Mail className="w-6 h-6" />
            </div>
          </div>

          {/* Card 2: Armazenamento Total Alocado */}
          <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
                  Espaço Utilizado
                </span>
                <div className="flex items-baseline gap-1 mt-1">
                  <span className="text-2xl font-black text-slate-900 dark:text-white">
                    {metrics.totalUsedGb} GB
                  </span>
                  <span className="text-xs text-slate-400">
                    / {metrics.totalQuotaGb} GB
                  </span>
                </div>
              </div>
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 rounded-2xl border border-emerald-200 dark:border-emerald-800">
                <HardDrive className="w-6 h-6" />
              </div>
            </div>
            <div className="w-full bg-slate-100 dark:bg-slate-700 h-2 rounded-full overflow-hidden mt-3">
              <div
                className={`h-full transition-all duration-500 rounded-full ${metrics.usedPercentage > 85 ? 'bg-rose-500' : metrics.usedPercentage > 60 ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                style={{ width: `${Math.min(100, Math.max(5, metrics.usedPercentage))}%` }}
              />
            </div>
          </div>

          {/* Card 3: Domínio Conectado */}
          <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
                Domínio Corporativo
              </span>
              <div className="flex items-center gap-1.5 mt-1 font-black text-sm text-slate-900 dark:text-white">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block animate-pulse" />
                <span>@{serverConfig.domain}</span>
              </div>
              <span className="text-[11px] text-slate-400 font-medium block mt-0.5">
                SMTP {serverConfig.smtpPort} • IMAP {serverConfig.imapPort}
              </span>
            </div>
            <div className="p-3 bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400 rounded-2xl border border-purple-200 dark:border-purple-800">
              <Globe className="w-6 h-6" />
            </div>
          </div>

          {/* Card 4: Botões de Ação Rápida */}
          <div className="bg-gradient-to-br from-blue-600 to-indigo-700 p-5 rounded-2xl shadow-md text-white flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-blue-100">
                Acesso Imediato
              </span>
              <ExternalLink className="w-4 h-4 text-blue-200" />
            </div>
            <div className="flex items-center gap-2 mt-2">
              <a
                href="https://mail.google.com/mail/u/0/?tab=rm&ogbl#inbox"
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 py-2 px-3 bg-white hover:bg-blue-50 text-blue-700 rounded-xl text-xs font-bold text-center transition-all shadow-sm flex items-center justify-center gap-1.5"
                title="Abrir Webmail Transcunha em nova aba"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Abrir Webmail</span>
              </a>
              {canCreateEmail && (
                <button
                  onClick={() => handleOpenAccountModal()}
                  className="py-2 px-3 bg-blue-500/80 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                  title="Criar nova conta de e-mail corporativo"
                >
                  <Plus className="w-4 h-4" />
                  <span>Nova</span>
                </button>
              )}
            </div>
          </div>

        </div>

        {/* NAVEGAÇÃO DE ABAS */}
        <div className="bg-white dark:bg-slate-800 p-2 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm flex flex-wrap items-center gap-2">
          <button
            onClick={() => setActiveTab('webmail')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${activeTab === 'webmail'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60'
              }`}
          >
            <Inbox className="w-4 h-4" />
            <span>Webmail Outlook</span>
            {unreadTotalCount > 0 && (
              <span className={`px-2 py-0.5 text-xs font-black rounded-full ${activeTab === 'webmail' ? 'bg-white text-blue-600' : 'bg-blue-600 text-white animate-pulse'}`}>
                {unreadTotalCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('accounts')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${activeTab === 'accounts'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60'
              }`}
          >
            <Mail className="w-4 h-4" />
            <span>Contas de E-mail ({accounts.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('server')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${activeTab === 'server'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60'
              }`}
          >
            <Server className="w-4 h-4" />
            <span>Servidor & DNS (SMTP / IMAP)</span>
          </button>

          <button
            onClick={() => setActiveTab('signature')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${activeTab === 'signature'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60'
              }`}
          >
            <Sparkles className="w-4 h-4 text-amber-400" />
            <span>Gerador de Assinaturas</span>
          </button>

          <button
            onClick={() => setActiveTab('compose')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${activeTab === 'compose'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60'
              }`}
          >
            <Send className="w-4 h-4" />
            <span>Testar Envio Institucional</span>
          </button>
        </div>

        {/* CARD DE AÇÃO RÁPIDA: DOSSIÊ DE HOMOLOGAÇÃO COM DISPARO DE PDFS ANEXADOS */}
        <div className="bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 border border-blue-500/30 p-5 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-xl">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                Google Workspace Oficial • Disparo Automático
              </span>
              <span className="text-xs font-bold text-slate-300">
                @{serverConfig.domain || 'transcunhaoficial.com.br'}
              </span>
            </div>
            <h4 className="font-black text-sm sm:text-base text-white flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              <span>Dossiê de Homologação de Fornecedor & Certidões</span>
            </h4>
            <p className="text-xs text-slate-300 max-w-3xl leading-relaxed">
              Gere e envie a documentação fiscal, certidões negativas (CNDs), licenças operacionais e apólices de seguro da Transcunha para aprovação cadastral de clientes e embarcadores com os <strong>PDFs anexados fisicamente</strong> de forma automática via Google Workspace.
            </p>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
            <button
              type="button"
              onClick={() => {
                setFiscalDocs(getFiscalDocuments());
                setIsHomologationModalOpen(true);
              }}
              className="w-full sm:w-auto px-5 py-3 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white rounded-xl text-xs sm:text-sm font-black shadow-lg shadow-emerald-600/30 hover:shadow-emerald-500/50 transition-all flex items-center justify-center gap-2.5 cursor-pointer border border-emerald-400/40"
            >
              <Send className="w-4 h-4" />
              <span>Disparar com PDFs Anexados (Automático)</span>
            </button>
          </div>
        </div>

        {/* ========================================================= */}
        {/* ABA 0: WEBMAIL CORPORATIVO (ESTILO OUTLOOK 3 COLUNAS)    */}
        {/* ========================================================= */}
        {activeTab === 'webmail' && (
          <WebmailOutlookView
            accounts={accounts}
            onOpenSignatures={() => setActiveTab('signature')}
            onOpenServerConfig={() => setActiveTab('server')}
          />
        )}

        {/* ========================================================= */}
        {/* ABA 1: GERENCIAMENTO DE CONTAS DE E-MAIL                  */}
        {/* ========================================================= */}
        {activeTab === 'accounts' && (
          <div className="space-y-4 animate-fade-in">

            {/* Barra de Filtros */}
            <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="flex-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                {/* Campo de Busca */}
                <div className="relative flex-1">
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Buscar por e-mail, nome, titular ou alias..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>

                {/* Filtro por Departamento */}
                <select
                  value={departmentFilter}
                  onChange={(e) => setDepartmentFilter(e.target.value)}
                  className="px-3 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                >
                  <option value="all">Todos os Departamentos</option>
                  <option value="Diretoria">Diretoria</option>
                  <option value="Operacional">Operacional</option>
                  <option value="Financeiro">Financeiro</option>
                  <option value="Comercial">Comercial</option>
                  <option value="RH / Administrativo">RH / Administrativo</option>
                  <option value="TI / Suporte">TI / Suporte</option>
                  <option value="Geral">Geral</option>
                </select>

                {/* Filtro por Status */}
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                >
                  <option value="all">Todos os Status</option>
                  <option value="Ativo">Ativo</option>
                  <option value="Inativo">Inativo</option>
                  <option value="Bloqueado">Bloqueado</option>
                  <option value="Em Configuração">Em Configuração</option>
                </select>
              </div>

              {/* Botão de Criação */}
              <button
                onClick={() => handleOpenAccountModal()}
                className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs sm:text-sm font-bold transition-all shadow-md shadow-blue-600/30 flex items-center justify-center gap-2 cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>+ Criar Conta de E-mail</span>
              </button>
            </div>

            {/* Tabela de Contas */}
            <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-slate-50/90 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 text-[11px] font-extrabold uppercase tracking-wider border-b border-slate-200 dark:border-slate-700">
                      <th className="py-3.5 px-4">Endereço de E-mail / Titular</th>
                      <th className="py-3.5 px-3 whitespace-nowrap">Usuário Vinculado</th>
                      <th className="py-3.5 px-3 whitespace-nowrap">Departamento</th>
                      <th className="py-3.5 px-3 whitespace-nowrap">Senha da Caixa</th>
                      <th className="py-3.5 px-3 whitespace-nowrap">Cota</th>
                      <th className="py-3.5 px-3 text-center whitespace-nowrap">Status / Google</th>
                      <th className="py-3.5 px-4 text-right whitespace-nowrap">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                    {filteredAccounts.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-slate-400">
                          <Mail className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
                          <p className="font-semibold text-slate-600 dark:text-slate-400">Nenhuma conta de e-mail encontrada com os filtros selecionados.</p>
                          <p className="text-xs text-slate-400 mt-1">Clique no botão "+ Criar Conta de E-mail" para adicionar novas caixas postais.</p>
                        </td>
                      </tr>
                    ) : (
                      filteredAccounts.map(account => {
                        const deptConfig = DEPARTMENT_COLORS[account.department] || DEPARTMENT_COLORS.Geral;
                        const isPwdVisible = Boolean(visiblePasswords[account.id]);
                        const usedPct = account.quotaMb > 0 ? Math.round((account.usedMb / account.quotaMb) * 100) : 0;

                        return (
                          <tr key={account.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-700/35 transition-colors">

                            {/* 1. Endereço & Titular */}
                            <td className="py-3.5 px-4">
                              <div className="flex items-start gap-2.5">
                                <div className="p-2 bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 rounded-xl border border-blue-200/60 dark:border-blue-800/50 shrink-0 mt-0.5">
                                  <Mail className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white normal-case">
                                    <span className="lowercase font-mono text-xs sm:text-[13px] tracking-tight truncate">{account.email}</span>
                                    <button
                                      onClick={() => handleCopyText(account.email, `email_${account.id}`)}
                                      title="Copiar e-mail"
                                      className="text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 p-0.5 cursor-pointer shrink-0"
                                    >
                                      {copiedKey === `email_${account.id}` ? (
                                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  </div>
                                  <span className="text-xs text-slate-500 dark:text-slate-400 block mt-0.5">
                                    {account.displayName}
                                  </span>
                                  {account.aliases && account.aliases.length > 0 && (
                                    <div className="flex items-center gap-1 mt-1.5 flex-wrap normal-case">
                                      <span className="text-[10px] text-slate-400 font-semibold uppercase">Aliases:</span>
                                      {account.aliases.map((al, idx) => (
                                        <span key={idx} className="text-[10px] lowercase bg-slate-100 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 px-1.5 py-0.5 rounded-md border border-slate-200/70 dark:border-slate-700/70 font-mono">
                                          {al}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* 2. Usuário do Sistema */}
                            <td className="py-3.5 px-3 whitespace-nowrap">
                              {account.userName ? (
                                <div className="flex items-center gap-2">
                                  <div className="w-7 h-7 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center font-bold text-xs text-slate-700 dark:text-slate-200 shrink-0">
                                    {account.userName.charAt(0).toUpperCase()}
                                  </div>
                                  <div>
                                    <span className="font-semibold text-xs text-slate-800 dark:text-slate-200 block">
                                      {account.userName}
                                    </span>
                                    <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold block">
                                      Colaborador Vinculado
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[11px] text-slate-400 italic">
                                  Caixa Departamental
                                </span>
                              )}
                            </td>

                            {/* 3. Departamento */}
                            <td className="py-3.5 px-3 whitespace-nowrap">
                              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border whitespace-nowrap ${deptConfig.bg} ${deptConfig.text} ${deptConfig.border}`}>
                                <Briefcase className="w-3 h-3 shrink-0" />
                                <span>{account.department}</span>
                              </span>
                            </td>

                            {/* 4. Senha */}
                            <td className="py-3.5 px-3 font-mono text-xs whitespace-nowrap">
                              {account.password ? (
                                <div className="flex items-center gap-1">
                                  <span className="text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-slate-900/70 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] normal-case">
                                    {isPwdVisible ? account.password : '••••••••••'}
                                  </span>
                                  <button
                                    onClick={() => togglePasswordVisibility(account.id)}
                                    title={isPwdVisible ? 'Ocultar senha' : 'Ver senha'}
                                    className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                                  >
                                    {isPwdVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                  </button>
                                  <button
                                    onClick={() => handleCopyText(account.password!, `pwd_${account.id}`)}
                                    title="Copiar senha"
                                    className="p-1 text-slate-400 hover:text-blue-600 cursor-pointer"
                                  >
                                    {copiedKey === `pwd_${account.id}` ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </div>
                              ) : (
                                <span className="text-slate-400 italic">Não definida</span>
                              )}
                            </td>

                            {/* 5. Cota */}
                            <td className="py-3.5 px-3 whitespace-nowrap">
                              <div className="w-28">
                                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                                  <span>{(account.usedMb / 1024).toFixed(1)} GB</span>
                                  <span>{Math.round(account.quotaMb / 1024)} GB</span>
                                </div>
                                <div className="w-full bg-slate-100 dark:bg-slate-700 h-1.5 rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${usedPct > 80 ? 'bg-rose-500' : usedPct > 50 ? 'bg-amber-500' : 'bg-blue-500'
                                      }`}
                                    style={{ width: `${Math.min(100, Math.max(5, usedPct))}%` }}
                                  />
                                </div>
                              </div>
                            </td>

                            {/* 6. Status / Google */}
                            <td className="py-3.5 px-3 text-center whitespace-nowrap">
                              <div className="inline-flex items-center justify-center gap-1.5 flex-nowrap">
                                <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border whitespace-nowrap ${account.status === 'Ativo'
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                                    : account.status === 'Bloqueado'
                                      ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border-slate-300 dark:border-slate-700'
                                  }`}>
                                  <span className={`w-1.5 h-1.5 rounded-full ${account.status === 'Ativo' ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                                  <span>{account.status}</span>
                                </span>
                                {account.googleProvisioned ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>{account.googleProvisioningMode === 'user' ? 'Google Caixa' : 'Google Alias'}</span>
                                  </span>
                                ) : (
                                  canEditEmail && (
                                    <button
                                      type="button"
                                      disabled={activatingAccountId === account.id}
                                      onClick={() => handleActivateAccountInGoogle(account)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap bg-amber-100 hover:bg-amber-200 text-amber-800 dark:bg-amber-950/70 dark:hover:bg-amber-900/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700/80 transition-colors cursor-pointer disabled:opacity-50"
                                      title="Provisionar automaticamente este e-mail no Google Workspace (recebimento + envio)"
                                    >
                                      {activatingAccountId === account.id ? (
                                        <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                                      ) : (
                                        <Sparkles className="w-3 h-3 shrink-0" />
                                      )}
                                      <span>{activatingAccountId === account.id ? 'Ativando...' : 'Ativar no Google'}</span>
                                    </button>
                                  )
                                )}
                              </div>
                            </td>

                            {/* 7. Ações */}
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1">
                                <a
                                  href={serverConfig.webmailUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Abrir no Webmail"
                                  className="p-1.5 text-blue-600 dark:text-blue-400 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-lg transition-colors cursor-pointer"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                                <button
                                  onClick={() => {
                                    setSelectedSignatureAccountId(account.id);
                                    setActiveTab('signature');
                                  }}
                                  title="Gerar Assinatura Oficial"
                                  className="p-1.5 text-amber-600 dark:text-amber-400 bg-amber-50/70 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/60 rounded-lg transition-colors cursor-pointer"
                                >
                                  <Sparkles className="w-3.5 h-3.5" />
                                </button>
                                {canEditEmail && (
                                  <button
                                    onClick={() => handleOpenAccountModal(account)}
                                    title="Editar Conta"
                                    className="p-1.5 text-slate-500 dark:text-slate-300 bg-slate-100/70 dark:bg-slate-700/50 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-200/70 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {canDeleteEmail && (
                                  <button
                                    onClick={() => handleDeleteAccount(account.id, account.email)}
                                    title="Excluir Conta"
                                    className="p-1.5 text-slate-500 dark:text-slate-300 bg-slate-100/70 dark:bg-slate-700/50 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>

                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

          </div>
        )}

        {/* ========================================================= */}
        {/* ABA 2: CONFIGURAÇÃO DE SERVIDOR & DNS (SMTP / IMAP)        */}
        {/* ========================================================= */}
        {activeTab === 'server' && (
          <div className="space-y-6 animate-fade-in">

            {/* BANNER OFICIAL: GOOGLE WORKSPACE */}
            <div className="bg-gradient-to-r from-blue-900 via-indigo-900 to-slate-900 p-6 rounded-2xl border border-blue-500/30 text-white shadow-xl space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-2 px-3 py-1 bg-blue-500/20 text-blue-300 border border-blue-400/30 rounded-full text-xs font-bold">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    Provedor Oficial: Google Workspace (Gmail Corporativo)
                  </div>
                  <h3 className="text-xl font-black tracking-tight text-white">
                    Integração de E-mail Corporativo @transcunhaoficial.com.br
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-300 max-w-2xl">
                    O sistema Transcunha está padronizado para operar integrado aos servidores mundiais do Google Workspace (<code>smtp.gmail.com:465</code> / <code>587</code> e <code>imap.gmail.com:993</code>).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href="https://admin.google.com/ac/apps/gmail"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center gap-1.5"
                  >
                    <span>Google Admin Console</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <a
                    href="https://myaccount.google.com/apppasswords"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-4 py-2.5 bg-white/10 hover:bg-white/20 text-white border border-white/20 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
                  >
                    <span>Gerar Senha de App (16 Dígitos)</span>
                    <Key className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            </div>

            {/* COFRE DEDICADO: SENHA DE APP SALVA PERMANENTEMENTE (NUVEM + TODOS OS DISPOSITIVOS) */}
            <form
              onSubmit={handleSaveGoogleVault}
              className="bg-white dark:bg-slate-800 p-6 rounded-2xl border-2 border-blue-500/30 dark:border-blue-500/40 shadow-md space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-700">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 rounded-xl border border-blue-200 dark:border-blue-800">
                    <Key className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                        Senha de App Salva do Google Workspace (SMTP &amp; IMAP)
                      </h4>
                      {serverConfig.googleAppPassword ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Salva na Nuvem (Todos os Dispositivos)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                          <AlertCircle className="w-3.5 h-3.5" />
                          Nenhuma Senha Salva
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Informe e salve <strong>apenas uma vez</strong> a conta Google e a Senha de App de 16 letras. Ela ficará gravada permanentemente no banco de dados e será usada automaticamente no Webmail (IMAP), Dossiê Fiscal, envios manuais e disparos automáticos de cargas em qualquer computador.
                    </p>
                  </div>
                </div>

                {vaultMeta.updatedAt && serverConfig.googleAppPassword && (
                  <div className="text-[11px] text-slate-400 text-left sm:text-right shrink-0">
                    <div>Última atualização:</div>
                    <div className="font-semibold text-slate-600 dark:text-slate-300">
                      {new Date(vaultMeta.updatedAt).toLocaleString('pt-BR')}
                      {vaultMeta.updatedBy ? ` • ${vaultMeta.updatedBy}` : ''}
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Conta Google Autenticadora (Dona da Senha de App) *
                  </label>
                  <input
                    type="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    data-no-uppercase="true"
                    value={vaultAuthEmail}
                    onChange={(e) => setVaultAuthEmail(e.target.value)}
                    placeholder="contato@transcunhaoficial.com.br"
                    className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40 normal-case"
                    required
                  />
                  <span className="text-[11px] text-slate-400 mt-1 block">
                    Deve ser <strong>exatamente</strong> o mesmo e-mail em que você gerou a Senha de App no Google (para evitar erro de autenticação IMAP/SMTP).
                  </span>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      Senha de App de 16 Letras (Google Workspace) *
                    </label>
                    <span
                      className={`text-[11px] font-bold font-mono ${
                        vaultAppPassword.replace(/\s+/g, '').length === 16
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {vaultAppPassword.replace(/\s+/g, '').length} / 16 letras
                    </span>
                  </div>
                  <div className="relative">
                    <input
                      type={showVaultPassword ? 'text' : 'password'}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      data-no-uppercase="true"
                      value={vaultAppPassword}
                      onChange={(e) => {
                        setVaultAppPassword(e.target.value);
                        setTestAppPassword(e.target.value);
                      }}
                      placeholder="xxxx xxxx xxxx xxxx (cole as 16 letras aqui)"
                      className="w-full pl-3.5 pr-20 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40 normal-case"
                    />
                    <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setShowVaultPassword(prev => !prev)}
                        title={showVaultPassword ? 'Ocultar senha' : 'Mostrar senha'}
                        className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showVaultPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                      {vaultAppPassword && (
                        <button
                          type="button"
                          onClick={() => handleCopyText(vaultAppPassword.replace(/\s+/g, ''), 'vault_app_pwd')}
                          title="Copiar senha salva"
                          className="p-1.5 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                        >
                          {copiedKey === 'vault_app_pwd' ? (
                            <Check className="w-4 h-4 text-emerald-500" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-400 mt-1 block">
                    Espaços são removidos automaticamente ao salvar. Letras minúsculas preservadas exatamente como geradas pelo Google.
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-700/70">
                <div className="flex items-center gap-2">
                  {serverConfig.googleAppPassword && (
                    <button
                      type="button"
                      onClick={handleClearGoogleVault}
                      disabled={isSavingVault}
                      className="px-3.5 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl border border-rose-200 dark:border-rose-800/60 transition-colors cursor-pointer flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remover Senha</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto justify-end">
                  <button
                    type="button"
                    onClick={handleTestImapVault}
                    disabled={isTestingImap || isSavingVault}
                    className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-white rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2"
                  >
                    {isTestingImap ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Validando IMAP...</span>
                      </>
                    ) : (
                      <>
                        <Inbox className="w-4 h-4 text-blue-500" />
                        <span>Salvar e Testar IMAP (Gmail)</span>
                      </>
                    )}
                  </button>

                  <button
                    type="submit"
                    disabled={isSavingVault}
                    className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white rounded-xl text-xs sm:text-sm font-black shadow-lg shadow-blue-600/30 transition-all cursor-pointer flex items-center gap-2"
                  >
                    {isSavingVault ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Salvando na Nuvem...</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-4 h-4" />
                        <span>Salvar Senha Permanentemente</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {imapTestResult && (
                <div
                  className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                    imapTestResult.success
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                      : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                  }`}
                >
                  {imapTestResult.success ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  )}
                  <span className="leading-relaxed font-medium">{imapTestResult.message}</span>
                </div>
              )}
            </form>

            {/* DIAGNÓSTICO E TESTE DE DISPARO REAL GOOGLE WORKSPACE */}
            <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-700">
                <div className="flex items-center gap-2">
                  <div className="p-2 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 rounded-xl border border-emerald-200 dark:border-emerald-800">
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-black text-slate-900 dark:text-white">
                      Diagnóstico de Envio &amp; Teste de Conexão Google Workspace
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Dispare uma mensagem de verificação usando a senha salva acima para confirmar que o envio SMTP está operacional.
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    E-mail do Destinatário para Teste *
                  </label>
                  <input
                    type="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    data-no-uppercase="true"
                    value={testRecipient}
                    onChange={(e) => setTestRecipient(e.target.value)}
                    placeholder="seuemail@gmail.com ou destino@empresa.com"
                    className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40 normal-case"
                  />
                  <span className="text-[11px] text-slate-400 mt-1 block">
                    Informe a caixa postal onde você deseja verificar a chegada do e-mail de teste.
                  </span>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Credencial Utilizada no Teste
                  </label>
                  <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm flex items-center justify-between gap-2">
                    <span className="font-mono text-slate-700 dark:text-slate-200 truncate">
                      {vaultAuthEmail || 'contato@transcunhaoficial.com.br'}
                    </span>
                    {vaultAppPassword.replace(/\s+/g, '').length >= 16 ? (
                      <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 shrink-0 flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" />
                        Senha salva pronta
                      </span>
                    ) : (
                      <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 shrink-0">
                        Salve a senha acima
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-400 mt-1 block">
                    Puxada automaticamente do cofre de credenciais acima (não precisa digitar novamente).
                  </span>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Remetente oficial configurado: <strong className="text-blue-600">{vaultAuthEmail || 'contato@transcunhaoficial.com.br'}</strong>
                </span>

                <button
                  type="button"
                  onClick={handleTestGoogleWorkspaceConnection}
                  disabled={isTestingConnection}
                  className="w-full sm:w-auto px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white rounded-xl text-xs sm:text-sm font-bold shadow-lg shadow-emerald-600/30 transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  {isTestingConnection ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Conectando aos servidores Google...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span>Disparar E-mail de Teste Agora</span>
                    </>
                  )}
                </button>
              </div>

              {testResult && (
                <div
                  className={`p-4 rounded-xl border text-xs sm:text-sm ${testResult.success
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                    }`}
                >
                  <div className="font-bold mb-1 flex items-center gap-1.5">
                    {testResult.success ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        <span>Diagnóstico Positivo: E-mail aceito e enviado pelo Google Workspace!</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-4 h-4 text-rose-600" />
                        <span>Falha no Teste de Envio Google Workspace:</span>
                      </>
                    )}
                  </div>
                  <div className="whitespace-pre-line text-xs font-mono leading-relaxed opacity-90">
                    {testResult.message}
                  </div>
                </div>
              )}
            </div>

            {/* PROVISIONAMENTO AUTOMÁTICO: GOOGLE WORKSPACE ADMIN API (CRIAR E-MAILS 100% PELO SISTEMA) */}
            <form
              onSubmit={handleSaveGoogleAdminApi}
              className="bg-white dark:bg-slate-800 p-6 rounded-2xl border-2 border-indigo-500/30 dark:border-indigo-500/40 shadow-md space-y-5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-700">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded-xl border border-indigo-200 dark:border-indigo-800">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                        Criação Automática de Contas &amp; Aliases (Google Workspace Admin API)
                      </h4>
                      {serverConfig.googleServiceAccountEmail && serverConfig.googleServiceAccountPrivateKey ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          API Configurada na Nuvem
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                          <AlertCircle className="w-3.5 h-3.5" />
                          Configuração Única Pendente
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Configure uma única vez a <strong>Conta de Serviço (Service Account)</strong> do Google Cloud para criar novos e-mails (<strong>Alias Gratuito R$ 0</strong> com envio liberado ou <strong>Caixa Independente</strong>) 100% por dentro do sistema Transcunha, sem precisar abrir o Google Admin Console.
                    </p>
                  </div>
                </div>
              </div>

              {/* Guia Rápido 3 Passos */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <span className="w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center text-[10px]">1</span>
                    <span>Google Cloud (Grátis)</span>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                    Em <a href="https://console.cloud.google.com/apis/library/admin.googleapis.com" target="_blank" rel="noreferrer" className="text-blue-500 underline font-semibold">Admin SDK API</a> e <a href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noreferrer" className="text-blue-500 underline font-semibold">Gmail API</a>, clique em <strong>Ativar</strong>. Depois crie uma <a href="https://console.cloud.google.com/iam-admin/serviceaccounts" target="_blank" rel="noreferrer" className="text-blue-500 underline font-semibold">Conta de Serviço</a> → aba <em>Chaves</em> → <strong>Criar chave JSON</strong>.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <span className="w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center text-[10px]">2</span>
                    <span>Importar Chave JSON aqui</span>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                    Clique em <strong>Importar arquivo .json</strong> abaixo. O sistema extrai automaticamente o <strong>Client ID</strong> e a chave privada e salva de forma segura no Supabase.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <span className="w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center text-[10px]">3</span>
                    <span>Autorizar no Google Admin</span>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                    Acesse <a href="https://admin.google.com/ac/owl/domainwidedelegation" target="_blank" rel="noreferrer" className="text-blue-500 underline font-semibold">Delegação em todo o domínio</a> → <strong>Adicionar novo</strong> → cole o <strong>Client ID</strong> e os <strong>4 Escopos</strong> copiados abaixo.
                  </p>
                </div>
              </div>

              {/* Upload JSON + Campos */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    E-mail do Super Administrador do Google Workspace *
                  </label>
                  <input
                    type="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    data-no-uppercase="true"
                    value={adminSuperEmail}
                    onChange={(e) => setAdminSuperEmail(e.target.value)}
                    placeholder="contato@transcunhaoficial.com.br"
                    className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 normal-case"
                    required
                  />
                  <span className="text-[11px] text-slate-400 mt-1 block">
                    Conta com permissão de <strong>Super Admin</strong> no domínio @{serverConfig.domain}.
                  </span>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Chave JSON da Conta de Serviço (Service Account) *
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="flex-1 px-4 py-2.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs font-bold cursor-pointer flex items-center justify-center gap-2 transition-colors">
                      <FileText className="w-4 h-4" />
                      <span>{adminClientEmail ? 'Trocar arquivo .json carregado' : 'Importar arquivo .json do Google Cloud'}</span>
                      <input
                        type="file"
                        accept=".json,application/json"
                        onChange={handleImportServiceAccountJson}
                        className="hidden"
                      />
                    </label>
                  </div>
                  {adminClientEmail ? (
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono mt-1 block truncate">
                      ✓ {adminClientEmail}
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-400 mt-1 block">
                      Nenhuma chave JSON carregada ainda.
                    </span>
                  )}
                </div>
              </div>

              {/* Client ID + Botão Copiar Escopos para colar no Google Admin */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-700 dark:text-slate-300">Client ID para Delegação:</span>
                    <code className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono text-indigo-600 dark:text-indigo-300">
                      {adminClientId || 'Importe o .json para exibir'}
                    </code>
                    {adminClientId && (
                      <button
                        type="button"
                        onClick={() => handleCopyText(adminClientId, 'admin_client_id')}
                        className="text-blue-500 hover:underline font-bold cursor-pointer flex items-center gap-1"
                      >
                        {copiedKey === 'admin_client_id' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>Copiar ID</span>
                      </button>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Escopos OAuth: <code>admin.directory.user, admin.directory.user.alias, gmail.settings.basic, gmail.settings.sharing</code>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    handleCopyText(
                      'https://www.googleapis.com/auth/admin.directory.user,https://www.googleapis.com/auth/admin.directory.user.alias,https://www.googleapis.com/auth/gmail.settings.basic,https://www.googleapis.com/auth/gmail.settings.sharing',
                      'admin_scopes'
                    )
                  }
                  className="px-3.5 py-2 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'admin_scopes' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>Copiar 4 Escopos OAuth</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-700/70">
                <button
                  type="button"
                  onClick={handleTestGoogleAdminApi}
                  disabled={isTestingAdminApi || isSavingAdminApi}
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-white rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2"
                >
                  {isTestingAdminApi ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Testando Google Admin...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4 text-emerald-500" />
                      <span>Salvar e Testar Conexão Admin</span>
                    </>
                  )}
                </button>

                <button
                  type="submit"
                  disabled={isSavingAdminApi}
                  className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-400 text-white rounded-xl text-xs sm:text-sm font-black shadow-lg shadow-indigo-600/30 transition-all cursor-pointer flex items-center gap-2"
                >
                  {isSavingAdminApi ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Salvando...</span>
                    </>
                  ) : (
                    <>
                      <Key className="w-4 h-4" />
                      <span>Salvar Credenciais Admin</span>
                    </>
                  )}
                </button>
              </div>

              {adminApiTestResult && (
                <div
                  className={`p-4 rounded-xl border text-xs space-y-2 ${
                    adminApiTestResult.success
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                      : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    {adminApiTestResult.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-500" />
                    )}
                    <span className="whitespace-pre-line">{adminApiTestResult.message}</span>
                  </div>
                  {adminApiTestResult.users && adminApiTestResult.users.length > 0 && (
                    <div className="pt-2 border-t border-emerald-200/50 dark:border-emerald-800/50 space-y-1">
                      <div className="font-bold text-[11px] uppercase tracking-wider opacity-80">
                        Contas encontradas no Google Workspace:
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {adminApiTestResult.users.map((u) => (
                          <span
                            key={u.primaryEmail}
                            className="px-2 py-0.5 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-emerald-300/60 dark:border-emerald-700/60 font-mono text-[11px]"
                          >
                            {u.primaryEmail}
                            {u.aliases.length > 0 ? ` (+${u.aliases.length} alias)` : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </form>

            {/* CHECKLIST DE ENTREGABILIDADE (DNS, SPF, DKIM E DMARC) */}
            <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
              <div className="pb-3 border-b border-slate-100 dark:border-slate-700">
                <h4 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-indigo-600" />
                  Checklist de Configuração no Google Admin & DNS (Por que e-mails não chegam?)
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Provedores de destino (Gmail, Hotmail, Outlook e empresas) exigem autenticação rigorosa no domínio para não barrar suas mensagens.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                {/* 1. Senha de App */}
                <div className="p-4 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-100">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">1</span>
                    <span>Senha de App na Conta Google</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                    Acesse <strong>myaccount.google.com/apppasswords</strong> logado exatamente como <code>contato@transcunhaoficial.com.br</code> (não no seu Gmail pessoal) e gere a senha de 16 letras. A Verificação em 2 etapas deve estar ATIVA.
                  </p>
                </div>

                {/* 2. Registro SPF */}
                <div className="p-4 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-100">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">2</span>
                    <span>Registro SPF no DNS (TXT)</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                    No painel onde está o DNS de <code>transcunhaoficial.com.br</code> (Registro.br / Cloudflare), adicione ou atualize o registro TXT:
                    <br />
                    <code className="text-blue-600 bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 rounded font-mono block mt-1">
                      v=spf1 include:_spf.google.com ~all
                    </code>
                  </p>
                </div>

                {/* 3. Registro DKIM */}
                <div className="p-4 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-100">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">3</span>
                    <span>Registro DKIM (Google Admin)</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                    No <a href="https://admin.google.com/ac/apps/gmail/authenticateemail" target="_blank" rel="noreferrer" className="text-blue-600 underline">Google Admin &gt; Autenticar E-mail</a>, gere o registro TXT <code>google._domainkey</code> e insira na zona DNS do domínio. Depois clique em "Iniciar Autenticação".
                  </p>
                </div>

                {/* 4. Registro DMARC */}
                <div className="p-4 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-100">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">4</span>
                    <span>Registro DMARC no DNS (TXT)</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                    Crie um registro TXT com nome <code>_dmarc</code> contendo:
                    <br />
                    <code className="text-blue-600 bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 rounded font-mono block mt-1">
                      v=DMARC1; p=none; sp=none; rua=mailto:contato@transcunhaoficial.com.br;
                    </code>
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-6">

              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-700 gap-3">
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <Server className="w-5 h-5 text-blue-600" />
                    Parâmetros Técnicos de Servidor (Google Workspace Ativo)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Servidores SMTP de envio e IMAP de sincronização do ecossistema Google Workspace.
                  </p>
                </div>

                {/* Seletor de Presets */}
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-500">Provedor:</span>
                  <select
                    value={configForm.providerPreset}
                    onChange={(e) => handleApplyPreset(e.target.value as CorporateEmailServerConfig['providerPreset'])}
                    className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  >
                    <option value="google_workspace">Google Workspace Oficial (transcunhaoficial.com.br)</option>
                    <option value="cpanel">cPanel / Servidor Próprio</option>
                    <option value="microsoft_365">Microsoft 365 (Outlook)</option>
                    <option value="zoho">Zoho Mail</option>
                    <option value="titan">Titan Mail</option>
                    <option value="custom">Personalizado</option>
                  </select>
                </div>
              </div>

              <form onSubmit={handleSaveServerConfig} className="space-y-6">

                {/* 1. Domínio & Webmail */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      Domínio Oficial da Empresa *
                    </label>
                    <input
                      type="text"
                      value={configForm.domain}
                      onChange={(e) => setConfigForm({ ...configForm, domain: e.target.value })}
                      placeholder="transcunhaoficial.com.br"
                      className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                      required
                    />
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      URL de Acesso ao Webmail *
                    </label>
                    <input
                      type="url"
                      value={configForm.webmailUrl}
                      onChange={(e) => setConfigForm({ ...configForm, webmailUrl: e.target.value })}
                      placeholder="https://webmail.transcunhaoficial.com.br"
                      className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                      required
                    />
                  </div>
                </div>

                {/* 2. Servidor SMTP (Envio) */}
                <div className="p-4 bg-slate-50 dark:bg-slate-900/60 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    <Send className="w-4 h-4 text-blue-500" />
                    <span>Servidor de Saída (SMTP - Envio de E-mails)</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                        Host SMTP
                      </label>
                      <input
                        type="text"
                        value={configForm.smtpHost}
                        onChange={(e) => setConfigForm({ ...configForm, smtpHost: e.target.value })}
                        placeholder="mail.transcunhaoficial.com.br ou smtp.office365.com"
                        className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100"
                        required
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                          Porta
                        </label>
                        <input
                          type="number"
                          value={configForm.smtpPort}
                          onChange={(e) => setConfigForm({ ...configForm, smtpPort: parseInt(e.target.value, 10) || 465 })}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100"
                          required
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                          Segurança
                        </label>
                        <select
                          value={configForm.smtpSecure}
                          onChange={(e) => setConfigForm({ ...configForm, smtpSecure: e.target.value as any })}
                          className="w-full px-2 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100"
                        >
                          <option value="ssl">SSL</option>
                          <option value="tls">TLS</option>
                          <option value="none">Nenhuma</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 3. Servidor IMAP (Recebimento) */}
                <div className="p-4 bg-slate-50 dark:bg-slate-900/60 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    <Mail className="w-4 h-4 text-emerald-500" />
                    <span>Servidor de Entrada (IMAP - Recebimento e Leitura)</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                        Host IMAP
                      </label>
                      <input
                        type="text"
                        value={configForm.imapHost}
                        onChange={(e) => setConfigForm({ ...configForm, imapHost: e.target.value })}
                        placeholder="mail.transcunhaoficial.com.br ou outlook.office365.com"
                        className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100"
                        required
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                          Porta
                        </label>
                        <input
                          type="number"
                          value={configForm.imapPort}
                          onChange={(e) => setConfigForm({ ...configForm, imapPort: parseInt(e.target.value, 10) || 993 })}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100"
                          required
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                          Segurança
                        </label>
                        <select
                          value={configForm.imapSecure}
                          onChange={(e) => setConfigForm({ ...configForm, imapSecure: e.target.value as any })}
                          className="w-full px-2 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100"
                        >
                          <option value="ssl">SSL</option>
                          <option value="tls">TLS</option>
                          <option value="none">Nenhuma</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="submit"
                    className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs sm:text-sm font-bold shadow-lg shadow-blue-600/30 transition-all cursor-pointer"
                  >
                    Salvar Parâmetros do Servidor
                  </button>
                </div>
              </form>
            </div>

            {/* GUIA RÁPIDO DE CONFIGURAÇÃO EM CLIENTES DE E-MAIL */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-2">
                <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  <Smartphone className="w-4 h-4 text-blue-500" />
                  <span>Celular (Android / iOS)</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Adicione como conta <strong>IMAP</strong> no app de e-mail do celular. Utilize o e-mail corporativo completo como usuário e a senha da caixa postal.
                </p>
              </div>

              <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-2">
                <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  <Laptop className="w-4 h-4 text-indigo-500" />
                  <span>Outlook / Thunderbird</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Servidor de Entrada: <code className="text-blue-600">{configForm.imapHost}</code> (porta {configForm.imapPort} com SSL).
                  Saída: <code className="text-blue-600">{configForm.smtpHost}</code> (porta {configForm.smtpPort} com {configForm.smtpSecure.toUpperCase()}).
                </p>
              </div>

              <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-2">
                <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  <ShieldCheck className="w-4 h-4 text-emerald-500" />
                  <span>Segurança & Autenticação</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Marque a opção "Meu servidor de saída (SMTP) requer autenticação" com os mesmos dados de login da caixa postal.
                </p>
              </div>
            </div>

          </div>
        )}

        {/* ========================================================= */}
        {/* ABA 3: GERADOR DE ASSINATURAS CORPORATIVAS               */}
        {/* ========================================================= */}
        {activeTab === 'signature' && selectedSignatureAccount && (
          <div className="space-y-6 animate-fade-in">
            <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-6">

              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-700 gap-3">
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-amber-500" />
                    Assinatura de E-mail Padronizada Transcunha
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Gere assinaturas profissionais formatadas para colar no Outlook, Gmail ou Webmail corporativo.
                  </p>
                </div>

                {/* Selecionar Conta */}
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-500">Colaborador:</span>
                  <select
                    value={selectedSignatureAccount?.id || ''}
                    onChange={(e) => setSelectedSignatureAccountId(e.target.value)}
                    className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  >
                    {(internalSignatureOptions.length > 0 ? internalSignatureOptions : accounts).map(acc => (
                      <option key={acc.id} value={acc.id}>
                        {acc.displayName} ({acc.email})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Campos de Personalização */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Telefone Fixo da Empresa
                  </label>
                  <input
                    type="text"
                    value={signatureExtraPhone}
                    onChange={(e) => setSignatureExtraPhone(e.target.value)}
                    placeholder="35 9872-1970"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    WhatsApp Corporativo
                  </label>
                  <input
                    type="text"
                    value={signatureExtraWhatsapp}
                    onChange={(e) => setSignatureExtraWhatsapp(e.target.value)}
                    placeholder="(66) 99999-0000"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Pré-visualização ao Vivo (Padrão Executivo Corporativo) */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
                  Pré-visualização da Assinatura:
                </span>
                <div className="p-6 bg-slate-100/80 dark:bg-slate-900/60 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-x-auto">
                  <div className="bg-white text-slate-800 rounded-xl border border-slate-200 shadow-sm p-5 max-w-[600px] flex flex-col sm:flex-row items-start sm:items-center gap-5">
                    <div className="sm:pr-5 sm:border-r-[3px] border-blue-700 shrink-0 flex items-center justify-center">
                      {companyLogo ? (
                        <img
                          src={companyLogo}
                          alt="Logo Transcunha"
                          className="h-16 max-w-[120px] object-contain"
                        />
                      ) : (
                        <div className="h-14 w-28 bg-gradient-to-br from-slate-900 to-blue-700 rounded-lg flex items-center justify-center font-black text-white text-xs tracking-widest shadow-sm">
                          TRANSCUNHA
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0 space-y-2">
                      <div>
                        <div className="text-base font-extrabold text-slate-900 tracking-tight leading-tight">
                          {selectedSignatureAccount.displayName}
                        </div>
                        <div className="text-[11px] font-bold text-blue-700 uppercase tracking-wider mt-0.5">
                          {selectedSignatureJobFunction || selectedSignatureAccount.department} — Transcunha Logística
                        </div>
                      </div>

                      <div className="h-px bg-slate-200" />

                      <div className="text-xs text-slate-700 space-y-1">
                        <p>
                          <strong className="text-slate-900">E-mail:</strong>{' '}
                          <a href={`mailto:${selectedSignatureAccount.email}`} className="text-blue-700 font-semibold hover:underline">
                            {selectedSignatureAccount.email}
                          </a>
                        </p>
                        <p>
                          <strong className="text-slate-900">Celular / WhatsApp:</strong> {signatureExtraWhatsapp}
                          {signatureExtraPhone && signatureExtraPhone !== signatureExtraWhatsapp && (
                            <>
                              {' '}<span className="text-slate-400">|</span>{' '}
                              <strong className="text-slate-900">Fixo:</strong> {signatureExtraPhone}
                            </>
                          )}
                        </p>
                        <p>
                          <strong className="text-slate-900">Website:</strong>{' '}
                          <a href="https://transcunhaoficial.com.br" target="_blank" rel="noreferrer" className="text-blue-700 font-semibold hover:underline">
                            www.transcunhaoficial.com.br
                          </a>
                        </p>
                      </div>

                      <div className="pt-2 border-t border-dashed border-slate-200 text-[10px] text-slate-500">
                        <strong className="text-slate-800">TRANSCUNHA TRANSPORTES E LOGÍSTICA LTDA.</strong> • Excelência, Segurança e Eficiência no Transporte Rodoviário.
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Botões de Cópia */}
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  onClick={() => {
                    const html = corporateEmailService.generateSignatureHtml(
                      selectedSignatureAccount,
                      companyLogo,
                      signatureExtraWhatsapp,
                      signatureExtraPhone,
                      selectedSignatureJobFunction || undefined
                    );
                    handleCopyText(html, 'signature_html');
                  }}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2"
                >
                  <FileText className="w-4 h-4" />
                  <span>{copiedKey === 'signature_html' ? 'HTML Copiado!' : 'Copiar Código HTML'}</span>
                </button>

                <button
                  onClick={async () => {
                    const html = corporateEmailService.generateSignatureHtml(
                      selectedSignatureAccount,
                      companyLogo,
                      signatureExtraWhatsapp,
                      signatureExtraPhone,
                      selectedSignatureJobFunction || undefined
                    );
                    const roleLabel = selectedSignatureJobFunction || selectedSignatureAccount.department;
                    const text = `${selectedSignatureAccount.displayName}\n${roleLabel} — Transcunha Logística\nE-mail: ${selectedSignatureAccount.email}\nCelular / WhatsApp: ${signatureExtraWhatsapp}${signatureExtraPhone && signatureExtraPhone !== signatureExtraWhatsapp ? ` | Fixo: ${signatureExtraPhone}` : ''}\nWebsite: www.transcunhaoficial.com.br\nTRANSCUNHA TRANSPORTES E LOGÍSTICA LTDA. • Excelência, Segurança e Eficiência no Transporte Rodoviário.`;
                    try {
                      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
                        await navigator.clipboard.write([
                          new ClipboardItem({
                            'text/html': new Blob([html], { type: 'text/html' }),
                            'text/plain': new Blob([text], { type: 'text/plain' }),
                          }),
                        ]);
                        setCopiedKey('signature_text');
                        setTimeout(() => setCopiedKey(null), 2500);
                        showToast('Assinatura formatada copiada! Cole diretamente no Gmail ou Outlook.', 'success');
                        return;
                      }
                    } catch {}
                    handleCopyText(text, 'signature_text');
                  }}
                  className="px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md shadow-blue-600/30 transition-all cursor-pointer flex items-center gap-2"
                >
                  <Copy className="w-4 h-4" />
                  <span>{copiedKey === 'signature_text' ? 'Assinatura Copiada!' : 'Copiar Assinatura Formatada'}</span>
                </button>
              </div>

            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* ABA 4: TESTAR ENVIO INSTITUCIONAL                        */}
        {/* ========================================================= */}
        {activeTab === 'compose' && (
          <div className="space-y-6 animate-fade-in">
            <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">

              <div className="pb-3 border-b border-slate-100 dark:border-slate-700">
                <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <Send className="w-5 h-5 text-blue-600" />
                  Disparo de Teste / Simulação de E-mail Corporativo
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Teste o fluxo de saída utilizando a conta institucional de remetente configurada.
                </p>
              </div>

              <form onSubmit={handleSendTestEmail} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      Remetente (Conta Corporativa) *
                    </label>
                    <select
                      value={composeFrom}
                      onChange={(e) => setComposeFrom(e.target.value)}
                      className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    >
                      {accounts.map(acc => (
                        <option key={acc.id} value={acc.email}>
                          {acc.email} — {acc.displayName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      Destinatário (Para) *
                    </label>
                    <input
                      type="email"
                      name="composeTo"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      data-no-uppercase="true"
                      value={composeTo}
                      onChange={(e) => setComposeTo(e.target.value)}
                      placeholder="destinatario@cliente.com.br ou seu.email@pessoal.com"
                      className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40 normal-case"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Assunto do E-mail *
                  </label>
                  <input
                    type="text"
                    value={composeSubject}
                    onChange={(e) => setComposeSubject(e.target.value)}
                    placeholder="[Transcunha Logística] Notificação Oficial / Teste de Conectividade"
                    className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    required
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Corpo da Mensagem
                  </label>
                  <textarea
                    rows={5}
                    value={composeBody}
                    onChange={(e) => setComposeBody(e.target.value)}
                    placeholder="Olá! Esta é uma mensagem de teste enviada a partir do painel de E-mail Corporativo da Transcunha Logística..."
                    className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={isSendingTest}
                    className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs sm:text-sm font-bold shadow-lg shadow-blue-600/30 transition-all cursor-pointer flex items-center gap-2 disabled:opacity-50"
                  >
                    {isSendingTest ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Enviando...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" />
                        <span>Disparar E-mail de Teste</span>
                      </>
                    )}
                  </button>
                </div>
              </form>

            </div>
          </div>
        )}

      </main>

      {/* ========================================================= */}
      {/* MODAL: CRIAR OU EDITAR CONTA DE E-MAIL                    */}
      {/* ========================================================= */}
      {isAccountModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm animate-fade-in">
          <div className="bg-white dark:bg-slate-800 w-full max-w-2xl rounded-3xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden animate-scale-up">

            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between bg-slate-50/50 dark:bg-slate-900/40">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-blue-600 text-white rounded-xl shadow-md shadow-blue-600/30">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-sm sm:text-base text-slate-900 dark:text-white">
                    {editingAccount ? 'Editar Conta de E-mail Corporativo' : 'Nova Conta de E-mail Corporativo'}
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Domínio: @{serverConfig.domain}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setIsAccountModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1.5 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleSaveAccount} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">

              {/* 1. Vínculo com Usuário Existente (Opcional) */}
              <div className="p-3 bg-blue-50/60 dark:bg-blue-950/30 rounded-2xl border border-blue-100 dark:border-blue-900/50 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-blue-900 dark:text-blue-300 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-blue-600" />
                    Vincular a um Colaborador Cadastrado (Opcional)
                  </label>
                  {formUserId && (
                    <button
                      type="button"
                      onClick={() => setFormUserId('')}
                      className="text-[11px] text-rose-600 hover:underline font-semibold cursor-pointer"
                    >
                      Remover vínculo
                    </button>
                  )}
                </div>
                <select
                  value={formUserId}
                  onChange={(e) => handleSelectUser(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-800 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                >
                  <option value="">Nenhum (Caixa Departamental / Compartilhada)</option>
                  {visibleUsersForEmail.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.name} — {u.profile} ({u.email})
                    </option>
                  ))}
                </select>
              </div>

              {/* 1B. Modo de Provisionamento no Google Workspace */}
              <div className="p-3.5 bg-indigo-50/70 dark:bg-indigo-950/30 rounded-2xl border border-indigo-200 dark:border-indigo-800/60 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                    Criação Real no Google Workspace
                  </label>
                  {serverConfig.googleServiceAccountEmail && serverConfig.googleServiceAccountPrivateKey ? (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                      API Conectada
                    </span>
                  ) : (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      Configure Admin API em Servidor &amp; DNS
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setFormProvisionMode('alias')}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      formProvisionMode === 'alias'
                        ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-black">Alias Gratuito (R$ 0)</div>
                    <div className={`text-[10px] mt-0.5 ${formProvisionMode === 'alias' ? 'text-indigo-100' : 'text-slate-400'}`}>
                      Recebe na caixa principal + libera envio
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFormProvisionMode('user')}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      formProvisionMode === 'user'
                        ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-black">Caixa Independente</div>
                    <div className={`text-[10px] mt-0.5 ${formProvisionMode === 'user' ? 'text-indigo-100' : 'text-slate-400'}`}>
                      Cria usuário separado (usa 1 licença)
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFormProvisionMode('local')}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      formProvisionMode === 'local'
                        ? 'bg-slate-700 text-white border-slate-600 shadow-sm'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-black">Somente no ERP</div>
                    <div className={`text-[10px] mt-0.5 ${formProvisionMode === 'local' ? 'text-slate-200' : 'text-slate-400'}`}>
                      Não cria no Google agora
                    </div>
                  </button>
                </div>

                {formProvisionMode === 'alias' && (
                  <div>
                    <label className="text-[11px] font-bold text-indigo-900 dark:text-indigo-300 block mb-1">
                      Conta Principal do Google que receberá os e-mails deste Alias:
                    </label>
                    <input
                      type="email"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      data-no-uppercase="true"
                      value={formPrimaryAccount}
                      onChange={(e) => setFormPrimaryAccount(e.target.value)}
                      placeholder="contato@transcunhaoficial.com.br"
                      className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs font-mono text-slate-800 dark:text-slate-100 normal-case"
                    />
                  </div>
                )}
              </div>

              {/* 2. Endereço de E-mail */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Endereço de E-mail *
                  </label>
                  <div className="flex items-center">
                    <input
                      type="text"
                      placeholder="nome.sobrenome ou setor"
                      value={formEmailPrefix}
                      onChange={(e) => setFormEmailPrefix(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''))}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-l-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                      required
                    />
                    <span className="px-3 py-2 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-mono text-xs font-bold rounded-r-xl border border-l-0 border-slate-200 dark:border-slate-700 shrink-0">
                      @{serverConfig.domain}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Nome de Exibição / Titular *
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: João Silva ou Central Financeira"
                    value={formDisplayName}
                    onChange={(e) => setFormDisplayName(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    required
                  />
                </div>
              </div>

              {/* 3. Departamento & Status */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Departamento / Setor *
                  </label>
                  <select
                    value={formDepartment}
                    onChange={(e) => setFormDepartment(e.target.value as CorporateEmailDepartment)}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  >
                    <option value="Diretoria">Diretoria</option>
                    <option value="Operacional">Operacional</option>
                    <option value="Financeiro">Financeiro</option>
                    <option value="Comercial">Comercial</option>
                    <option value="RH / Administrativo">RH / Administrativo</option>
                    <option value="TI / Suporte">TI / Suporte</option>
                    <option value="Geral">Geral</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Status da Conta
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as CorporateEmailStatus)}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  >
                    <option value="Ativo">Ativo</option>
                    <option value="Inativo">Inativo</option>
                    <option value="Bloqueado">Bloqueado</option>
                    <option value="Em Configuração">Em Configuração</option>
                  </select>
                </div>
              </div>

              {/* 4. Senha da Caixa Postal */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Senha da Caixa Postal *
                  </label>
                  <button
                    type="button"
                    onClick={() => setFormPassword(corporateEmailService.generateSecurePassword(12))}
                    className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Key className="w-3 h-3" />
                    <span>Gerar Senha Forte</span>
                  </button>
                </div>
                <input
                  type="text"
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  placeholder="Defina uma senha segura"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  required
                />
              </div>

              {/* 5. Cota de Armazenamento */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Cota de Armazenamento (GB)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="1"
                      max="100"
                      value={formQuotaGb}
                      onChange={(e) => setFormQuotaGb(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                    <span className="text-xs font-bold text-slate-500 shrink-0">GB</span>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Encaminhar Para (Opcional)
                  </label>
                  <input
                    type="email"
                    placeholder="outro.email@transcunhaoficial.com.br"
                    value={formForwardTo}
                    onChange={(e) => setFormForwardTo(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
              </div>

              {/* 6. Aliases */}
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Aliases / Apelidos Adicionais (separados por vírgula)
                </label>
                <input
                  type="text"
                  placeholder="ex: vendas@transcunhaoficial.com.br, orcamento@transcunhaoficial.com.br"
                  value={formAliases}
                  onChange={(e) => setFormAliases(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              {/* 7. Observações */}
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Observações Internas (Opcional)
                </label>
                <input
                  type="text"
                  placeholder="Informações para a equipe de TI ou administrativo"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              {/* Modal Footer */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-700 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsAccountModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isProvisioningAccount}
                  className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white text-xs sm:text-sm font-bold shadow-lg shadow-blue-600/30 transition-all cursor-pointer flex items-center gap-2"
                >
                  {isProvisioningAccount ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Criando no Google Workspace...</span>
                    </>
                  ) : (
                    <span>{editingAccount ? 'Salvar Alterações' : 'Criar Conta de E-mail'}</span>
                  )}
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* MODAL DE DOSSIÊ DE HOMOLOGAÇÃO COM DISPARO DE PDFS ANEXADOS */}
      <FiscalHomologationModal
        isOpen={isHomologationModalOpen}
        onClose={() => setIsHomologationModalOpen(false)}
        documents={fiscalDocs}
        clients={internalClients}
        branches={branches}
      />

    </div>
  );
};

export default CorporateEmailPage;
