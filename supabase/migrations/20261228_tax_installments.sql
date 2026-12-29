-- ====================================================================
-- MÓDULO FINANCEIRO: PARCELAMENTOS TRIBUTÁRIOS (FEDERAL E ICMS)
-- Importação idempotente, persistência permanente no Supabase e
-- múltiplos anexos PDF das guias originais que compõem o parcelamento.
-- Projeto exclusivo: Transcunha (smolfvbunrgqsgaazbpx)
-- ====================================================================

-- 1. Tabela principal de acordos de parcelamento tributário
CREATE TABLE IF NOT EXISTS public.tax_installments (
    id TEXT PRIMARY KEY,
    protocol_number TEXT NOT NULL UNIQUE,
    short_code TEXT,
    title TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('ICMS', 'FEDERAL')),
    cnpj TEXT,
    taxes_included TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
    request_date DATE,
    expected_end_date DATE,
    total_installments INTEGER NOT NULL CHECK (total_installments > 0),
    paid_installments INTEGER NOT NULL DEFAULT 0 CHECK (paid_installments >= 0),
    original_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    interest_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    total_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    paid_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    remaining_balance NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    original_installment_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    monthly_forecast_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    reference_date DATE,
    status TEXT NOT NULL DEFAULT 'Ativo' CHECK (status IN ('Ativo', 'Quitado', 'Cancelado')),
    source_file_name TEXT,
    notes TEXT,
    origin_attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.tax_installments
    ADD COLUMN IF NOT EXISTS total_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS origin_attachments JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_tax_installments_category ON public.tax_installments (category);
CREATE INDEX IF NOT EXISTS idx_tax_installments_status ON public.tax_installments (status);
CREATE INDEX IF NOT EXISTS idx_tax_installments_short_code ON public.tax_installments (short_code);

ALTER TABLE public.tax_installments ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.tax_installments TO anon, authenticated;

DO $$
BEGIN
    DROP POLICY IF EXISTS "tax_installments_select_all" ON public.tax_installments;
    CREATE POLICY "tax_installments_select_all"
        ON public.tax_installments FOR SELECT
        TO anon, authenticated
        USING (true);

    DROP POLICY IF EXISTS "tax_installments_insert_all" ON public.tax_installments;
    CREATE POLICY "tax_installments_insert_all"
        ON public.tax_installments FOR INSERT
        TO anon, authenticated
        WITH CHECK (true);

    DROP POLICY IF EXISTS "tax_installments_update_all" ON public.tax_installments;
    CREATE POLICY "tax_installments_update_all"
        ON public.tax_installments FOR UPDATE
        TO anon, authenticated
        USING (true)
        WITH CHECK (true);

    DROP POLICY IF EXISTS "tax_installments_delete_all" ON public.tax_installments;
    CREATE POLICY "tax_installments_delete_all"
        ON public.tax_installments FOR DELETE
        TO anon, authenticated
        USING (true);
END $$;

-- 1.1 Tabela filha para múltiplos PDFs das guias originais que compõem o valor original
CREATE TABLE IF NOT EXISTS public.tax_installment_attachments (
    id TEXT PRIMARY KEY,
    installment_id TEXT NOT NULL REFERENCES public.tax_installments(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    file_url TEXT NOT NULL,
    storage_path TEXT,
    file_size BIGINT,
    mime_type TEXT,
    description TEXT NOT NULL DEFAULT '',
    amount NUMERIC(15, 2),
    competence_period TEXT,
    uploaded_by_id TEXT,
    uploaded_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_tax_installment_attachments_installment_id
    ON public.tax_installment_attachments (installment_id);

ALTER TABLE public.tax_installment_attachments ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.tax_installment_attachments TO anon, authenticated;

DO $$
BEGIN
    DROP POLICY IF EXISTS "tax_installment_attachments_select_all" ON public.tax_installment_attachments;
    CREATE POLICY "tax_installment_attachments_select_all"
        ON public.tax_installment_attachments FOR SELECT
        TO anon, authenticated
        USING (true);

    DROP POLICY IF EXISTS "tax_installment_attachments_insert_all" ON public.tax_installment_attachments;
    CREATE POLICY "tax_installment_attachments_insert_all"
        ON public.tax_installment_attachments FOR INSERT
        TO anon, authenticated
        WITH CHECK (true);

    DROP POLICY IF EXISTS "tax_installment_attachments_update_all" ON public.tax_installment_attachments;
    CREATE POLICY "tax_installment_attachments_update_all"
        ON public.tax_installment_attachments FOR UPDATE
        TO anon, authenticated
        USING (true)
        WITH CHECK (true);

    DROP POLICY IF EXISTS "tax_installment_attachments_delete_all" ON public.tax_installment_attachments;
    CREATE POLICY "tax_installment_attachments_delete_all"
        ON public.tax_installment_attachments FOR DELETE
        TO anon, authenticated
        USING (true);
END $$;

-- 2. Tabela normalizada de guias/transações fiscais vinculadas (com chave única anti-duplicidade)
CREATE TABLE IF NOT EXISTS public.tax_transactions (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL DEFAULT 'payable' CHECK (type IN ('payable', 'receivable')),
    description TEXT NOT NULL,
    amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    due_date DATE NOT NULL,
    payment_date DATE,
    paid_amount NUMERIC(15, 2),
    status TEXT NOT NULL DEFAULT 'Pendente',
    category TEXT NOT NULL DEFAULT 'Impostos e Tributos',
    cost_center TEXT,
    document_number TEXT,
    supplier_or_client_name TEXT,
    tax_type TEXT,
    tax_uf TEXT,
    tax_code TEXT,
    tax_period TEXT,
    tax_principal_amount NUMERIC(15, 2),
    tax_fine_amount NUMERIC(15, 2),
    tax_interest_amount NUMERIC(15, 2),
    barcode TEXT,
    attachment_url TEXT,
    attachment_name TEXT,
    receipt_file_url TEXT,
    receipt_file_name TEXT,
    is_reconciled BOOLEAN NOT NULL DEFAULT FALSE,
    reconciled_at TIMESTAMPTZ,
    ofx_transaction_id TEXT,
    installment_id TEXT REFERENCES public.tax_installments(id) ON DELETE SET NULL,
    installment_number INTEGER CHECK (installment_number IS NULL OR installment_number > 0),
    installment_total INTEGER CHECK (installment_total IS NULL OR installment_total > 0),
    installment_protocol TEXT,
    dedup_key TEXT UNIQUE,
    notes TEXT,
    created_by_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_tax_transactions_installment_id ON public.tax_transactions (installment_id);
CREATE INDEX IF NOT EXISTS idx_tax_transactions_due_date ON public.tax_transactions (due_date);
CREATE INDEX IF NOT EXISTS idx_tax_transactions_tax_type ON public.tax_transactions (tax_type);
CREATE INDEX IF NOT EXISTS idx_tax_transactions_status ON public.tax_transactions (status);

ALTER TABLE public.tax_transactions ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.tax_transactions TO anon, authenticated;

DO $$
BEGIN
    DROP POLICY IF EXISTS "tax_transactions_select_all" ON public.tax_transactions;
    CREATE POLICY "tax_transactions_select_all"
        ON public.tax_transactions FOR SELECT
        TO anon, authenticated
        USING (true);

    DROP POLICY IF EXISTS "tax_transactions_insert_all" ON public.tax_transactions;
    CREATE POLICY "tax_transactions_insert_all"
        ON public.tax_transactions FOR INSERT
        TO anon, authenticated
        WITH CHECK (true);

    DROP POLICY IF EXISTS "tax_transactions_update_all" ON public.tax_transactions;
    CREATE POLICY "tax_transactions_update_all"
        ON public.tax_transactions FOR UPDATE
        TO anon, authenticated
        USING (true)
        WITH CHECK (true);

    DROP POLICY IF EXISTS "tax_transactions_delete_all" ON public.tax_transactions;
    CREATE POLICY "tax_transactions_delete_all"
        ON public.tax_transactions FOR DELETE
        TO anon, authenticated
        USING (true);
END $$;

-- 3. Adaptação condicional caso existam tabelas `financial_taxes_and_transactions` ou `financial_transactions`
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['public.financial_taxes_and_transactions', 'public.financial_transactions'] LOOP
        IF to_regclass(tbl) IS NOT NULL THEN
            EXECUTE format(
                'ALTER TABLE %s
                    ADD COLUMN IF NOT EXISTS installment_id TEXT REFERENCES public.tax_installments(id) ON DELETE SET NULL,
                    ADD COLUMN IF NOT EXISTS installment_number INTEGER,
                    ADD COLUMN IF NOT EXISTS dedup_key TEXT',
                tbl
            );

            EXECUTE format(
                'CREATE UNIQUE INDEX IF NOT EXISTS uq_%s_dedup_key ON %s (dedup_key) WHERE dedup_key IS NOT NULL',
                replace(tbl, 'public.', ''),
                tbl
            );

            EXECUTE format(
                'CREATE INDEX IF NOT EXISTS idx_%s_installment_id ON %s (installment_id)',
                replace(tbl, 'public.', ''),
                tbl
            );
        END IF;
    END LOOP;
END $$;

-- 4. Inicializa espelho em tempo real na tabela profile_permissions (row 898)
-- para compatibilidade imediata com o sincronizador Realtime do Transcunha (junto à row 890)
INSERT INTO public.profile_permissions (id, permissions)
VALUES (
    898,
    jsonb_build_object(
        'installments', '[]'::jsonb,
        'updatedAt', timezone('utc'::text, now())::text
    )
)
ON CONFLICT (id) DO NOTHING;
