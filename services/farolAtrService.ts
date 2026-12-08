import { supabase } from '../supabase';
import type { User } from '../types';

export interface FarolAtrBasePayload {
  rows: any[];
  stamp: { d: number; t: number };
  src: string;
  updatedAt?: string;
  updatedByName?: string;
}

export interface FarolAtrFetchResult {
  data: FarolAtrBasePayload | null;
  error?: string;
}

export interface FarolAtrSaveResult {
  ok: boolean;
  error?: string;
}

const TABLE = 'farol_atr_bases';
const LATEST_ID = 'latest';
const FALLBACK_PROFILE_PERM_ID = 894;
const LOCAL_FALLBACK_KEY = 'transcunha_farol_atr_base_v1';
// Cada pedaço fica pequeno o suficiente para gravar bem abaixo do statement_timeout do Supabase.
const CHUNK_CHARS = 350_000;

function isMissingTableOrCols(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message || '';
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    error.code === 'PGRST204' ||
    error.code === '42703' ||
    /data_version|data_chunk|chunk_index|chunk_count|encoding|farol_atr_bases/i.test(msg)
  );
}

async function fetchFallbackFromProfilePermissions(): Promise<FarolAtrBasePayload | null> {
  try {
    const { data, error } = await supabase
      .from('profile_permissions')
      .select('permissions')
      .eq('id', FALLBACK_PROFILE_PERM_ID)
      .maybeSingle();

    if (!error && data?.permissions) {
      const p = data.permissions as any;
      let rows: any[] = [];
      if (p.encoding === 'gzip-b64' && typeof p.data === 'string') {
        rows = JSON.parse(await base64Gunzip(p.data));
      } else if (Array.isArray(p.rows)) {
        rows = p.rows;
      }
      if (Array.isArray(rows) && rows.length > 0) {
        const payload: FarolAtrBasePayload = {
          rows,
          stamp: p.stamp || { d: 0, t: 0 },
          src: p.src || 'ATUA.XLS',
          updatedAt: p.updatedAt,
          updatedByName: p.updatedByName,
        };
        try { localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(payload)); } catch {}
        return payload;
      }
    }
  } catch {}
  try {
    const raw = localStorage.getItem(LOCAL_FALLBACK_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return null;
}

async function saveFallbackToProfilePermissions(
  payload: FarolAtrBasePayload,
  currentUser?: User | null
): Promise<FarolAtrSaveResult> {
  try { localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(payload)); } catch {}
  try {
    const json = JSON.stringify(payload.rows);
    const encoding = hasCompression() ? 'gzip-b64' : 'json';
    const packed = encoding === 'gzip-b64' ? await gzipToBase64(json) : null;
    const record = {
      src: payload.src || 'ATUA.XLS',
      stamp: payload.stamp || { d: 0, t: 0 },
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser?.id || null,
      updatedByName: currentUser?.name || null,
      encoding,
      ...(packed ? { data: packed } : { rows: payload.rows }),
    };
    const { error } = await supabase.from('profile_permissions').upsert({
      id: FALLBACK_PROFILE_PERM_ID,
      permissions: record,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Falha ao salvar na nuvem' };
  }
}

const MISSING_TABLE_MSG =
  'A TABELA farol_atr_bases NÃO EXISTE NO SUPABASE. EXECUTE O SCRIPT supabase/migrations/20261129_farol_atr_bases.sql NO SQL EDITOR E ANEXE O ATUA.XLS DE NOVO NO COMPUTADOR.';
const MISSING_COLUMNS_MSG =
  'A TABELA farol_atr_bases ESTÁ DESATUALIZADA. EXECUTE O SCRIPT supabase/migrations/20261129b_farol_atr_bases_chunks.sql NO SQL EDITOR DO SUPABASE E ANEXE O ATUA.XLS DE NOVO.';

function friendlyError(error: { code?: string; message?: string } | null | undefined): string {
  if (!error) return 'erro desconhecido';
  const msg = error.message || '';
  if (error.code === 'PGRST205' || error.code === '42P01') return MISSING_TABLE_MSG;
  if (error.code === 'PGRST204' || error.code === '42703' || /data_version|data_chunk|chunk_index|chunk_count|encoding/i.test(msg)) {
    return MISSING_COLUMNS_MSG;
  }
  if (/statement timeout/i.test(msg)) {
    return 'O SUPABASE DEMOROU DEMAIS PARA GRAVAR (TIMEOUT). TENTE NOVAMENTE; SE PERSISTIR, VERIFIQUE SE O SCRIPT 20261129b_farol_atr_bases_chunks.sql FOI EXECUTADO.';
  }
  return msg || 'erro desconhecido';
}

/* ---------------- compressão gzip (nativa do navegador) ---------------- */

const hasCompression = () =>
  typeof (globalThis as any).CompressionStream !== 'undefined' &&
  typeof (globalThis as any).DecompressionStream !== 'undefined';

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + step)));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function gzipToBase64(text: string): Promise<string> {
  const CS = (globalThis as any).CompressionStream;
  const stream = new Blob([text]).stream().pipeThrough(new CS('gzip'));
  const buf = await new Response(stream).arrayBuffer();
  return bytesToBase64(new Uint8Array(buf));
}

async function base64Gunzip(b64: string): Promise<string> {
  const DS = (globalThis as any).DecompressionStream;
  const stream = new Blob([base64ToBytes(b64)]).stream().pipeThrough(new DS('gzip'));
  return new Response(stream).text();
}

/* ---------------- leitura ---------------- */

export async function fetchLatestFarolAtrBase(): Promise<FarolAtrBasePayload | null> {
  const res = await fetchLatestFarolAtrBaseWithStatus();
  return res.data;
}

export async function fetchLatestFarolAtrBaseWithStatus(): Promise<FarolAtrFetchResult> {
  try {
    const { data: meta, error } = await supabase
      .from(TABLE)
      .select('file_name, stamp_d, stamp_t, updated_at, updated_by_name, data_version, chunk_count, encoding')
      .eq('id', LATEST_ID)
      .maybeSingle();

    if (error) {
      if (isMissingTableOrCols(error)) {
        const fb = await fetchFallbackFromProfilePermissions();
        return { data: fb };
      }
      console.warn('Erro ao buscar última base do Farol ATR no Supabase:', error.message);
      return { data: null, error: friendlyError(error) };
    }
    if (!meta || !meta.data_version || !meta.chunk_count) return { data: null };

    // Busca os pedaços um a um (consultas curtas, sem risco de timeout)
    const parts: string[] = new Array(meta.chunk_count);
    await Promise.all(
      Array.from({ length: meta.chunk_count }, async (_, i) => {
        const { data: chunk, error: chunkErr } = await supabase
          .from(TABLE)
          .select('data_chunk')
          .eq('id', `chunk_${meta.data_version}_${i}`)
          .maybeSingle();
        if (chunkErr) throw chunkErr;
        if (!chunk?.data_chunk) throw new Error(`Pedaço ${i + 1}/${meta.chunk_count} da base não encontrado`);
        parts[i] = chunk.data_chunk;
      })
    );

    const joined = parts.join('');
    const json = meta.encoding === 'gzip-b64' ? await base64Gunzip(joined) : joined;
    const rows = JSON.parse(json);
    if (!Array.isArray(rows) || rows.length === 0) return { data: null };

    return {
      data: {
        rows,
        stamp: { d: Number(meta.stamp_d) || 0, t: Number(meta.stamp_t) || 0 },
        src: meta.file_name || 'ATUA.XLSX',
        updatedAt: meta.updated_at,
        updatedByName: meta.updated_by_name || undefined,
      },
    };
  } catch (err: any) {
    console.warn('Falha ao buscar última base do Farol ATR no Supabase:', err);
    return { data: null, error: friendlyError(err) || 'Falha de conexão com Supabase' };
  }
}

/* ---------------- gravação ---------------- */

export async function saveLatestFarolAtrBase(
  payload: FarolAtrBasePayload,
  currentUser?: User | null
): Promise<FarolAtrSaveResult> {
  try {
    const json = JSON.stringify(payload.rows);
    const encoding = hasCompression() ? 'gzip-b64' : 'json';
    const body = encoding === 'gzip-b64' ? await gzipToBase64(json) : json;

    const version = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const chunks: string[] = [];
    for (let i = 0; i < body.length; i += CHUNK_CHARS) chunks.push(body.slice(i, i + CHUNK_CHARS));

    const common = {
      file_name: payload.src || 'ATUA.XLSX',
      stamp_d: payload.stamp?.d || 0,
      stamp_t: payload.stamp?.t || 0,
      updated_by: currentUser?.id || null,
      updated_by_name: currentUser?.name || null,
      updated_at: new Date().toISOString(),
      data_version: version,
      encoding,
    };

    // 1) Grava os pedaços (um insert pequeno por vez)
    for (let i = 0; i < chunks.length; i++) {
      const { error } = await supabase.from(TABLE).insert({
        ...common,
        id: `chunk_${version}_${i}`,
        chunk_index: i,
        chunk_count: chunks.length,
        row_count: 0,
        rows_json: null,
        data_chunk: chunks[i],
      });
      if (error) {
        if (isMissingTableOrCols(error)) {
          return await saveFallbackToProfilePermissions(payload, currentUser);
        }
        console.warn(`Erro ao salvar pedaço ${i + 1}/${chunks.length} da base do Farol ATR:`, error.message);
        await supabase.from(TABLE).delete().eq('data_version', version).like('id', 'chunk_%');
        return { ok: false, error: friendlyError(error) };
      }
    }

    // 2) Aponta a "latest" para a nova versão (troca atômica)
    const { error: metaErr } = await supabase.from(TABLE).upsert(
      {
        ...common,
        id: LATEST_ID,
        chunk_index: null,
        chunk_count: chunks.length,
        row_count: payload.rows.length,
        rows_json: null,
        data_chunk: null,
      },
      { onConflict: 'id' }
    );
    if (metaErr) {
      console.warn('Erro ao salvar base do Farol ATR no Supabase:', metaErr.message);
      await supabase.from(TABLE).delete().eq('data_version', version).like('id', 'chunk_%');
      return { ok: false, error: friendlyError(metaErr) };
    }

    // 3) Remove pedaços de versões anteriores (falha aqui não afeta a base atual)
    const { error: cleanErr } = await supabase
      .from(TABLE)
      .delete()
      .like('id', 'chunk_%')
      .neq('data_version', version);
    if (cleanErr) console.warn('Não foi possível limpar versões antigas do Farol ATR:', cleanErr.message);

    return { ok: true };
  } catch (err: any) {
    console.warn('Falha ao persistir base do Farol ATR no Supabase:', err);
    return { ok: false, error: friendlyError(err) || 'Falha ao salvar no Supabase' };
  }
}
