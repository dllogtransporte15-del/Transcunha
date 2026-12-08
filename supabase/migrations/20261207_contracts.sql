-- Migration: 20261207_contracts.sql
-- Descrição: Tabela de Contratos (Origem/Expedidor e Destino/Recebedor) com saldo em toneladas e cadência diária

CREATE TABLE IF NOT EXISTS public.contracts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('origem', 'destino')),
    location_id TEXT,
    location_name TEXT,
    client_id TEXT,
    product_id TEXT,
    total_volume NUMERIC NOT NULL DEFAULT 0,
    has_daily_cadence BOOLEAN NOT NULL DEFAULT FALSE,
    daily_cadence_type TEXT CHECK (daily_cadence_type IN ('vehicles', 'tonnage')),
    daily_cadence_value NUMERIC,
    daily_cadence_schedule JSONB,
    start_date TEXT,
    end_date TEXT,
    status TEXT NOT NULL DEFAULT 'Ativo' CHECK (status IN ('Ativo', 'Pausado', 'Concluído', 'Cancelado')),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contracts_type ON public.contracts (type);
CREATE INDEX IF NOT EXISTS idx_contracts_status ON public.contracts (status);
CREATE INDEX IF NOT EXISTS idx_contracts_name ON public.contracts (name);

ALTER TABLE public.contracts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Permitir leitura de contratos"
    ON public.contracts FOR SELECT
    USING (true);

CREATE POLICY "Permitir inserção de contratos"
    ON public.contracts FOR INSERT
    WITH CHECK (true);

CREATE POLICY "Permitir atualização de contratos"
    ON public.contracts FOR UPDATE
    USING (true)
    WITH CHECK (true);

CREATE POLICY "Permitir exclusão de contratos"
    ON public.contracts FOR DELETE
    USING (true);

-- Colunas opcionais de vínculo nas cargas (sistema também mantém fallback via history metadata)
ALTER TABLE public.cargos ADD COLUMN IF NOT EXISTS origin_contract_id TEXT;
ALTER TABLE public.cargos ADD COLUMN IF NOT EXISTS destination_contract_id TEXT;
