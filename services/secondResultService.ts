import { supabase } from '../supabase';

export const SUPABASE_SECOND_RESULT_CONFIG_ID = 894;
const LOCAL_STORAGE_KEY = 'transcunha_second_result_config_v1';

export interface SecondResultPersistedConfig {
  pisCofinsCreditCarryoverByMonth: Record<string, number>; // 'YYYY-MM' -> sobra acumulada para o próximo mês
  seguroAmbientalByMonth: Record<string, number>;          // 'YYYY-MM' -> valor fixo mensal (default R$ 630,00)
  defaultSeguroAmbiental: number;
  firstResultCardLabels?: Record<string, string>;          // Rótulos customizados dos cards do 1º Resultado
  secondResultCardLabels?: Record<string, string>;         // Rótulos customizados dos cards do 2º Resultado
  updatedAt?: string;
}

const DEFAULT_CONFIG: SecondResultPersistedConfig = {
  pisCofinsCreditCarryoverByMonth: {},
  seguroAmbientalByMonth: {},
  defaultSeguroAmbiental: 630,
  firstResultCardLabels: {},
  secondResultCardLabels: {},
};

export function getLocalSecondResultConfig(): SecondResultPersistedConfig {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
        pisCofinsCreditCarryoverByMonth: parsed?.pisCofinsCreditCarryoverByMonth || {},
        seguroAmbientalByMonth: parsed?.seguroAmbientalByMonth || {},
        firstResultCardLabels: parsed?.firstResultCardLabels || {},
        secondResultCardLabels: parsed?.secondResultCardLabels || {},
      };
    }
  } catch (err) {
    console.warn('[SecondResultService] Erro ao ler config local:', err);
  }
  return { ...DEFAULT_CONFIG };
}

export async function fetchSecondResultConfig(): Promise<SecondResultPersistedConfig> {
  const local = getLocalSecondResultConfig();
  try {
    const { data, error } = await supabase
      .from('profile_permissions')
      .select('permissions')
      .eq('id', SUPABASE_SECOND_RESULT_CONFIG_ID)
      .maybeSingle();

    if (!error && data?.permissions) {
      const remote = data.permissions as Partial<SecondResultPersistedConfig>;
      const merged: SecondResultPersistedConfig = {
        defaultSeguroAmbiental: remote.defaultSeguroAmbiental ?? local.defaultSeguroAmbiental ?? 630,
        pisCofinsCreditCarryoverByMonth: {
          ...(local.pisCofinsCreditCarryoverByMonth || {}),
          ...(remote.pisCofinsCreditCarryoverByMonth || {}),
        },
        seguroAmbientalByMonth: {
          ...(local.seguroAmbientalByMonth || {}),
          ...(remote.seguroAmbientalByMonth || {}),
        },
        firstResultCardLabels: {
          ...(local.firstResultCardLabels || {}),
          ...(remote.firstResultCardLabels || {}),
        },
        secondResultCardLabels: {
          ...(local.secondResultCardLabels || {}),
          ...(remote.secondResultCardLabels || {}),
        },
        updatedAt: remote.updatedAt,
      };
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(merged));
      } catch {}
      return merged;
    }
  } catch (err) {
    console.warn('[SecondResultService] Erro ao buscar config no Supabase:', err);
  }
  return local;
}

export async function saveSecondResultConfig(config: SecondResultPersistedConfig): Promise<void> {
  const payload: SecondResultPersistedConfig = {
    ...config,
    updatedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
  } catch (err) {
    console.warn('[SecondResultService] Erro ao salvar config local:', err);
  }

  try {
    await supabase.from('profile_permissions').upsert({
      id: SUPABASE_SECOND_RESULT_CONFIG_ID,
      permissions: payload,
    });
  } catch (err) {
    console.warn('[SecondResultService] Erro ao persistir config no Supabase:', err);
  }
}
