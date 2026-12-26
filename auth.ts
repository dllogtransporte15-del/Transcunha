
import type { User, Page, ProfilePermissions, CrudPermissions } from './types';
import { UserProfile } from './types';

export const INTERNAL_JOB_FUNCTIONS = [
  'Diretor',
  'Comercial',
  'Embarcador',
  'Administrativo',
  'Financeiro',
  'Gerenciamento de Risco',
] as const;

export function getDefaultJobFunctionByName(name?: string): string | undefined {
  if (!name) return undefined;
  const normalized = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
  const tokens = normalized.split(/\s+/);
  const first = tokens[0] || '';

  if (first === 'DIONE' || tokens.includes('DIONE')) return 'Diretor';
  if (first === 'CELSO' || tokens.includes('CELSO')) return 'Comercial';
  if (first === 'FELIPE' || tokens.includes('FELIPE')) return 'Administrativo';
  if (first === 'TALITA' || tokens.includes('TALITA')) return 'Financeiro';
  if (first === 'OTAVIO' || tokens.includes('OTAVIO')) return 'Financeiro';
  if (first === 'SAMANTHA' || tokens.includes('SAMANTHA')) return 'Gerenciamento de Risco';
  return undefined;
}

export function getUserJobFunction(user?: Pick<User, 'name' | 'jobFunction'> | null): string {
  if (!user) return '';
  return (user.jobFunction && user.jobFunction.trim()) || getDefaultJobFunctionByName(user.name) || '';
}

const allPages: Page[] = ['dashboard', 'clients', 'owners', 'embarcadores', 'drivers', 'vehicles', 'loads', 'locations', 'contracts', 'products', 'shipments', 'financial', 'reports', 'operational-loads', 'operational-map', 'operational-intelligence', 'users-register', 'corporate-email', 'commissions', 'appearance', 'shipment-history', 'load-history', 'layover-calculator', 'freight-quote', 'atua-reconciliation', 'farol-atr', 'ai-assistant', 'tools-history', 'branches', 'system-monitor', 'freight-offers-history', 'risk-management', 'risk-query-types', 'whatsapp', 'messenger'];

const createPermissions = (pages: Page[], readOnly = false): { [key in Page]?: CrudPermissions } => {
  const permissions: { [key in Page]?: CrudPermissions } = {};
  for (const page of allPages) {
    const canAccess = pages.includes(page);
    permissions[page] = {
      read: canAccess,
      create: canAccess && !readOnly,
      update: canAccess && !readOnly,
      delete: canAccess && !readOnly,
    };
  }
  return permissions;
};

const createPermissionsWithoutDelete = (pages: Page[]): { [key in Page]?: CrudPermissions } => {
  const permissions: { [key in Page]?: CrudPermissions } = {};
  for (const page of allPages) {
    const canAccess = pages.includes(page);
    permissions[page] = {
      read: canAccess,
      create: canAccess,
      update: canAccess,
      delete: false,
    };
  }
  return permissions;
};

const nonDeveloperPages = allPages.filter(p => p !== 'farol-atr');
const supervisorAndDiretorPages = nonDeveloperPages.filter(p => p !== 'appearance');
const gerenciadoraDeRiscoPages = nonDeveloperPages.filter(p => p !== 'financial' && p !== 'reports' && p !== 'operational-intelligence');

export const INITIAL_PERMISSIONS: ProfilePermissions = {
  [UserProfile.Desenvolvedor]: createPermissions(allPages),
  [UserProfile.Admin]: createPermissions(nonDeveloperPages),
  [UserProfile.Comercial]: createPermissions(['dashboard', 'clients', 'owners', 'drivers', 'vehicles', 'loads', 'locations', 'contracts', 'shipments', 'reports', 'operational-loads', 'financial', 'operational-map', 'operational-intelligence', 'commissions', 'shipment-history', 'load-history', 'layover-calculator', 'freight-quote', 'atua-reconciliation', 'freight-offers-history', 'risk-management', 'risk-query-types', 'messenger', 'corporate-email']),
  [UserProfile.Fiscal]: createPermissions(['dashboard', 'shipments', 'reports', 'atua-reconciliation', 'shipment-history', 'load-history', 'risk-management', 'risk-query-types', 'corporate-email'], true),
  [UserProfile.Financeiro]: createPermissions(['dashboard', 'shipments', 'reports', 'financial', 'operational-intelligence', 'commissions', 'atua-reconciliation', 'shipment-history', 'load-history', 'risk-management', 'risk-query-types', 'messenger', 'corporate-email'], true),
  [UserProfile.Embarcador]: createPermissions(['dashboard', 'reports', 'operational-loads', 'shipments', 'operational-map', 'operational-intelligence', 'shipment-history', 'load-history', 'layover-calculator', 'risk-management'], true),
  [UserProfile.Agenciador]: createPermissions(['dashboard', 'reports', 'operational-loads', 'shipments', 'operational-map', 'operational-intelligence', 'shipment-history', 'load-history', 'layover-calculator', 'risk-management', 'clients', 'loads', 'locations', 'contracts', 'products', 'vehicles', 'drivers', 'embarcadores', 'freight-quote', 'messenger', 'corporate-email']),
  [UserProfile.Cliente]: createPermissions(['dashboard', 'loads', 'shipments', 'shipment-history', 'load-history', 'operational-loads', 'freight-offers-history', 'reports'], true),
  [UserProfile.Supervisor]: createPermissions(supervisorAndDiretorPages),
  [UserProfile.Diretor]: createPermissions(supervisorAndDiretorPages, true),
  [UserProfile.Motorista]: createPermissions(['operational-loads', 'shipment-history'], true),
  [UserProfile.GerenciadoraDeRisco]: createPermissionsWithoutDelete(gerenciadoraDeRiscoPages),
  [UserProfile.Demonstracao]: createPermissions(nonDeveloperPages.filter(p => p !== 'corporate-email'), false),
};

if (INITIAL_PERMISSIONS[UserProfile.Fiscal] && INITIAL_PERMISSIONS[UserProfile.Fiscal]!['shipments']) {
    INITIAL_PERMISSIONS[UserProfile.Fiscal]!['shipments']!.delete = true;
}

// Specifically grant 'create' permission for 'shipments' to 'Embarcador' profile
if (INITIAL_PERMISSIONS[UserProfile.Embarcador] && INITIAL_PERMISSIONS[UserProfile.Embarcador]!['shipments']) {
    INITIAL_PERMISSIONS[UserProfile.Embarcador]!['shipments']!.create = true;
}

export const isDeveloperUser = (user: User | null | undefined): boolean => {
  if (!user) return false;
  return (
    user.profile === UserProfile.Desenvolvedor ||
    (user.profile as string) === 'Desenvolvedor' ||
    user.id === 'USR-001' ||
    Boolean(user.email && user.email.toLowerCase() === 'dllogtransporte15@gmail.com') ||
    Boolean(user.name && user.name.trim().toLowerCase() === 'desenvolvedor')
  );
};

export const isDemoUser = (user: User | null | undefined): boolean => {
  if (!user) return false;
  return (
    user.profile === UserProfile.Demonstracao ||
    (user.profile as string) === 'Demo' ||
    (user.profile as string) === 'Demonstração' ||
    user.id === 'USR-292' ||
    Boolean(user.email && user.email.toLowerCase() === 'demo@demo.com') ||
    Boolean(user.name && user.name.toUpperCase().includes('DEMONSTRA')) ||
    Boolean(user.name && user.name.trim().toUpperCase() === 'DEMO')
  );
};

export const isAdminUser = (user: User | null | undefined): boolean => {
  if (!user) return false;
  return (
    user.profile === UserProfile.Admin ||
    (user.profile as string) === 'Administrador do Sistema' ||
    isDeveloperUser(user)
  );
};

/**
 * Retorna true se o usuário for um colaborador/usuário interno da Transcunha
 * (qualquer perfil da equipe exceto clientes externos e motoristas).
 */
export const isInternalUser = (user: User | null | undefined): boolean => {
  if (!user) return false;
  return (
    isDeveloperUser(user) ||
    (
      user.profile !== UserProfile.Cliente &&
      (user.profile as string) !== 'Cliente' &&
      user.profile !== UserProfile.Motorista &&
      (user.profile as string) !== 'Motorista'
    )
  );
};

/**
 * Permissão de Desconciliação Bancária
 * Restrito rigorosamente a Administradores, Diretoria e Master
 */
export const canUnreconcileTransaction = (user: User | null | undefined): boolean => {
  if (!user) return false;
  return (
    isDeveloperUser(user) ||
    isAdminUser(user) ||
    user.profile === UserProfile.Diretor ||
    (user.profile as string) === 'Diretor' ||
    (user as any).role === 'admin' ||
    Boolean((user as any).is_master)
  );
};

export const filterVisibleUsers = (users: User[], viewer: User | null | undefined): User[] => {
  if (isDeveloperUser(viewer)) return users;
  const isAdmin = isAdminUser(viewer);
  return users.filter(u => {
    if (isDeveloperUser(u)) return false;
    if (isDemoUser(u) && !isAdmin) return false;
    return true;
  });
};

export const filterVisibleProfiles = (profiles: UserProfile[], viewer: User | null | undefined): UserProfile[] => {
  const isDev = isDeveloperUser(viewer);
  const isAdmin = isAdminUser(viewer);
  return profiles.filter(p => {
    if (p === UserProfile.Desenvolvedor) return isDev;
    if (p === UserProfile.Demonstracao) return isDev || isAdmin;
    return true;
  });
};

export const canAccessFarolAtr = (user: User | null | undefined): boolean => {
  if (!user) return false;
  if (isDeveloperUser(user)) return true;
  if (
    user.profile === UserProfile.Admin ||
    user.profile === UserProfile.Diretor ||
    user.profile === UserProfile.GerenteComercial ||
    user.profile === UserProfile.Supervisor
  ) {
    return true;
  }
  if (user.profile === UserProfile.Agenciador && user.agencyRole === 'lider') {
    return true;
  }
  const roleText = `${user.profile || ''} ${user.jobFunction || ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (
    roleText.includes('coordenador') ||
    roleText.includes('diretor') ||
    roleText.includes('gerente comercial') ||
    roleText.includes('administrador') ||
    roleText.includes('agenciador lider')
  ) {
    return true;
  }
  return false;
};

export const can = (
  action: keyof CrudPermissions,
  user: User | null,
  page: Page,
  permissions: ProfilePermissions
): boolean => {
  if (!user) return false;

  // Farol ATR: respeita permissão customizada explícita; caso contrário, liberado para perfis de liderança
  // (Desenvolvedor, Administrador do Sistema, Diretor / Diretor Comercial, Coordenador / Supervisor e Agenciador Líder)
  if (page === 'farol-atr') {
    if (user.customPermissions && user.customPermissions['farol-atr']) {
      return Boolean(user.customPermissions['farol-atr'][action]);
    }
    return canAccessFarolAtr(user);
  }
  
  // Demonstracao / Demo user: sandbox em memória (permite testar criação/edição em Contratos, Cargas, Embarques e Locais sem salvar no banco)
  if (isDemoUser(user)) {
    if (page === 'corporate-email') return false;
    if (page === 'contracts' || page === 'loads' || page === 'shipments' || page === 'locations') {
      return true;
    }
    return action === 'read';
  }

  // Desenvolvedor and Admin can do everything, always.
  if (isDeveloperUser(user) || user.profile === UserProfile.Admin) return true;

  // Gerenciadora de Risco: same functions and permissions as Admin,
  // EXCEPT: access to 'financial' and 'reports', and any 'delete' commands.
  const isGerenciadora = user.profile === UserProfile.GerenciadoraDeRisco ||
    (user.profile as string) === 'Gerenciadora de Risco' ||
    Boolean(user.name && (user.name.toLowerCase().includes('samanta') || user.name.toLowerCase().includes('samantha'))) ||
    Boolean(user.email && (user.email.toLowerCase().includes('samanta') || user.email.toLowerCase().includes('samantha')));

  if (isGerenciadora) {
    if (user.customPermissions && user.customPermissions[page]) {
      return Boolean(user.customPermissions[page]![action]);
    }
    if (page === 'financial' || page.startsWith('financial-') || page === 'reports') return false;
    if (action === 'delete') return false;
    return true;
  }

  // Explicitly block 'reports' for 'Fiscal' profile as requested, overriding DB
  if (user.profile === UserProfile.Fiscal && page === 'reports') return false;

  // Check User-specific custom permissions first
  if (user.customPermissions && user.customPermissions[page]) {
    return user.customPermissions[page]![action];
  }

  // E-mail Corporativo: se não houver regra customizada no usuário nem no perfil, liberado para internos (exceto Embarcador)
  if (page === 'corporate-email') {
    if (user.profile === UserProfile.Embarcador || (user.profile as string) === 'Embarcador') {
      return false;
    }
    const profileEmailPerms = permissions[user.profile]?.['corporate-email'] ?? INITIAL_PERMISSIONS[user.profile]?.['corporate-email'];
    if (profileEmailPerms) {
      return Boolean(profileEmailPerms[action]);
    }
    if (isInternalUser(user)) {
      return action === 'read';
    }
    return false;
  }

  // Sub-janelas do Financeiro: se não houver regra específica para a sub-aba, herda da permissão geral 'financial'
  if (page.startsWith('financial-')) {
    if (user.customPermissions && user.customPermissions['financial']) {
      return user.customPermissions['financial']![action];
    }
    const userProfilePermissions = permissions[user.profile];
    const specificPerms = userProfilePermissions?.[page] ?? INITIAL_PERMISSIONS[user.profile]?.[page];
    if (specificPerms) return specificPerms[action];
    const baseFinPerms = userProfilePermissions?.['financial'] ?? INITIAL_PERMISSIONS[user.profile]?.['financial'];
    return baseFinPerms ? baseFinPerms[action] : false;
  }

  const userProfilePermissions = permissions[user.profile];
  const pagePermissions = userProfilePermissions?.[page] ?? INITIAL_PERMISSIONS[user.profile]?.[page];
  if (!pagePermissions) return false;

  return pagePermissions[action];
};

