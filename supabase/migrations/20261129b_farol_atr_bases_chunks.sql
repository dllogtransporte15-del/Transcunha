-- Farol ATR · armazenamento da base ATUA em pedaços comprimidos (evita "statement timeout")
-- Execute no SQL Editor do Supabase DEPOIS de 20261129_farol_atr_bases.sql.
-- Script idempotente e não destrutivo.

ALTER TABLE public.farol_atr_bases ALTER COLUMN rows_json DROP NOT NULL;

ALTER TABLE public.farol_atr_bases
    ADD COLUMN IF NOT EXISTS data_version TEXT,
    ADD COLUMN IF NOT EXISTS chunk_index INTEGER,
    ADD COLUMN IF NOT EXISTS chunk_count INTEGER,
    ADD COLUMN IF NOT EXISTS encoding TEXT,
    ADD COLUMN IF NOT EXISTS data_chunk TEXT;

CREATE INDEX IF NOT EXISTS farol_atr_bases_data_version_idx
    ON public.farol_atr_bases (data_version);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.farol_atr_bases TO anon, authenticated;

DROP POLICY IF EXISTS "Permitir leitura de farol_atr_bases" ON public.farol_atr_bases;
DROP POLICY IF EXISTS "Permitir inserção em farol_atr_bases" ON public.farol_atr_bases;
DROP POLICY IF EXISTS "Permitir atualização em farol_atr_bases" ON public.farol_atr_bases;
DROP POLICY IF EXISTS "Permitir exclusão de pedaços farol_atr_bases" ON public.farol_atr_bases;

CREATE POLICY "Permitir leitura de farol_atr_bases" ON public.farol_atr_bases
    FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Permitir inserção em farol_atr_bases" ON public.farol_atr_bases
    FOR INSERT TO anon, authenticated WITH CHECK (id = 'latest' OR id LIKE 'chunk\_%');
CREATE POLICY "Permitir atualização em farol_atr_bases" ON public.farol_atr_bases
    FOR UPDATE TO anon, authenticated
    USING (id = 'latest' OR id LIKE 'chunk\_%')
    WITH CHECK (id = 'latest' OR id LIKE 'chunk\_%');
-- Apenas pedaços antigos podem ser excluídos; a linha 'latest' nunca é apagada pelo app
CREATE POLICY "Permitir exclusão de pedaços farol_atr_bases" ON public.farol_atr_bases
    FOR DELETE TO anon, authenticated USING (id LIKE 'chunk\_%');

NOTIFY pgrst, 'reload schema';
