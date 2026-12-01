-- Farol ATR · última base ATUA.XLS compartilhada entre todos os dispositivos (desktop e mobile)
-- Execute no SQL Editor do Supabase do projeto.
-- Script idempotente: pode ser executado mais de uma vez sem erro.
CREATE TABLE IF NOT EXISTS public.farol_atr_bases (
    id TEXT PRIMARY KEY DEFAULT 'latest',
    file_name TEXT NOT NULL,
    stamp_d INTEGER NOT NULL,
    stamp_t INTEGER NOT NULL,
    rows_json JSONB NOT NULL,
    row_count INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT,
    updated_by_name TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.farol_atr_bases ENABLE ROW LEVEL SECURITY;

-- Garante exposição na Data API (REST) para o app
GRANT SELECT, INSERT, UPDATE ON public.farol_atr_bases TO anon, authenticated;

DROP POLICY IF EXISTS "Permitir leitura de farol_atr_bases" ON public.farol_atr_bases;
DROP POLICY IF EXISTS "Permitir inserção em farol_atr_bases" ON public.farol_atr_bases;
DROP POLICY IF EXISTS "Permitir atualização em farol_atr_bases" ON public.farol_atr_bases;

CREATE POLICY "Permitir leitura de farol_atr_bases" ON public.farol_atr_bases
    FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Permitir inserção em farol_atr_bases" ON public.farol_atr_bases
    FOR INSERT TO anon, authenticated WITH CHECK (id = 'latest');
CREATE POLICY "Permitir atualização em farol_atr_bases" ON public.farol_atr_bases
    FOR UPDATE TO anon, authenticated USING (id = 'latest') WITH CHECK (id = 'latest');

-- Recarrega o cache de schema do PostgREST para a tabela ficar disponível imediatamente
NOTIFY pgrst, 'reload schema';
