'use strict';

const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');
const { Pool } = require('pg');
const { createClient } = require('@supabase/supabase-js');

const CSV_DIR = process.env.CSV_DIR || path.resolve(__dirname, '..', '..');
const PGSCHEMA = process.env.PGSCHEMA || process.env.SUPABASE_SCHEMA || 'catalogo_automacao';

function normNull(val) {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  if (!s) return null;
  if (/^(nan|null|n\/a|none|undefined)$/i.test(s)) return null;
  return s;
}

function parseDate(val, fallback = null) {
  const s = normNull(val);
  if (!s) return fallback;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const brMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brMatch) return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial >= 20000 && serial <= 70000) {
      const utcMs = Date.UTC(1899, 11, 30) + serial * 86400000;
      return new Date(utcMs).toISOString().slice(0, 10);
    }
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return fallback;
}

function sanitizeAttrValue(val) {
  const s = normNull(val);
  if (!s) return null;
  const isoMatch = s.match(/^20\d{2}-(\d{2})-(\d{2})$/);
  if (isoMatch) return `${Number(isoMatch[2])}.${Number(isoMatch[1])}`;
  return s;
}

function extractNumeric(val) {
  const s = normNull(val);
  if (!s) return null;
  const normalized = s.replace(',', '.');
  if (!/^[+-]?\d+(\.\d+)?$/.test(normalized)) return null;
  const num = Number(normalized);
  if (!Number.isFinite(num) || Math.abs(num) >= 1e12) return null;
  return Number(num.toFixed(6));
}

function loadCsv(tabName) {
  if (!fs.existsSync(CSV_DIR)) return [];
  const files = fs.readdirSync(CSV_DIR).filter((f) => f.toLowerCase().endsWith('.csv'));
  const pattern = tabName.toUpperCase();
  const matches = files.filter((f) => {
    const upper = f.toUpperCase();
    return (upper.includes(`- ${pattern}.CSV`) || upper === `${pattern}.CSV` || upper.includes(pattern))
      && !/\(\d+\)\.csv$/i.test(f);
  });
  const file = matches[0] || files.find((f) => f.toUpperCase().includes(pattern));
  if (!file) return [];
  const raw = fs.readFileSync(path.join(CSV_DIR, file), 'utf8');
  return parse(raw, { columns: true, skip_empty_lines: true, bom: true, trim: true });
}

function loadDatasetFromCsv() {
  const fabRows = loadCsv('FABRICANTES');
  const catRows = loadCsv('CATEGORIAS');
  const prdRows = loadCsv('PRODUTOS');
  const atrRows = loadCsv('ATRIBUTOS_TECNICOS');
  const fntRows = loadCsv('FONTES_DOCUMENTACAO');
  const eqvRows = loadCsv('EQUIVALENCIAS');
  const today = new Date().toISOString().slice(0, 10);

  const fabricantes = fabRows.map((r) => ({
    id_fabricante: normNull(r.ID_Fabricante),
    nome_fabricante: normNull(r.Nome_Fabricante),
    pais_origem: normNull(r.Pais_Origem) || 'Não informado',
    site_oficial: normNull(r.Site_Oficial) || '',
    categoria_de_atuacao: normNull(r.Categoria_de_Atuacao) || 'Automação Industrial',
    observacoes: normNull(r.Observacoes),
  }));

  const categorias = catRows.map((r) => ({
    id_categoria: normNull(r.ID_Categoria),
    categoria_principal: normNull(r.Categoria_Principal),
    subcategoria: normNull(r.Subcategoria),
    descricao: normNull(r.Descricao) || '-',
    tipo_de_equipamento: normNull(r.Tipo_de_Equipamento) || '-',
    atributos_tecnicos_obrigatorios: normNull(r.Atributos_Tecnicos_Obrigatorios) || '-',
  }));

  const produtosMap = new Map();
  const produtos = prdRows.map((r) => {
    const p = {
      id_produto: normNull(r.ID_Produto),
      fabricante: normNull(r.Fabricante),
      codigo_comercial: normNull(r.Codigo_Comercial),
      codigo_alternativo: normNull(r.Codigo_Alternativo),
      nome_produto: normNull(r.Nome_Produto),
      categoria: normNull(r.Categoria),
      subcategoria: normNull(r.Subcategoria),
      familia: normNull(r.Familia),
      serie: normNull(r.Serie),
      descricao_comercial: normNull(r.Descricao_Comercial),
      descricao_tecnica: normNull(r.Descricao_Tecnica),
      status_do_produto: normNull(r.Status_do_Produto) || 'Ativo',
      pais_regiao: normNull(r.Pais_Regiao),
      url_oficial: normNull(r.URL_Oficial),
      data_da_coleta: parseDate(r.Data_da_Coleta, today),
      status_da_coleta: normNull(r.Status_da_Coleta) || 'Coletado',
    };
    produtosMap.set(p.id_produto, p);
    return p;
  });

  const atributos = atrRows.map((r) => {
    const valor = sanitizeAttrValue(r.Valor) || '-';
    const valorOriginal = sanitizeAttrValue(r.Valor_Original);
    const obrig = normNull(r.Obrigatorio_para_Comparacao);
    return {
      id_atributo: normNull(r.ID_Atributo),
      id_produto: normNull(r.ID_Produto),
      fabricante: normNull(r.Fabricante),
      categoria: normNull(r.Categoria),
      nome_do_atributo: normNull(r.Nome_do_Atributo),
      valor,
      valor_numerico: extractNumeric(valor),
      unidade: normNull(r.Unidade) || '-',
      valor_original: valorOriginal,
      unidade_original: normNull(r.Unidade_Original),
      descricao_do_atributo: normNull(r.Descricao_do_Atributo),
      obrigatorio_para_comparacao: obrig === 'Sim' ? 'Sim' : 'Não',
      fonte_da_informacao: normNull(r.Fonte_da_Informacao),
    };
  });

  const fontes = fntRows.map((r) => {
    const prod = produtosMap.get(normNull(r.ID_Produto));
    const fallbackDate = prod ? prod.data_da_coleta : today;
    return {
      id_fonte: normNull(r.ID_Fonte),
      id_produto: normNull(r.ID_Produto),
      fabricante: normNull(r.Fabricante),
      codigo_produto: normNull(r.Codigo_Produto),
      tipo_de_fonte: normNull(r.Tipo_de_Fonte) || 'Não informado',
      nome_do_documento: normNull(r.Nome_do_Documento) || 'Documento sem título',
      url_da_fonte: normNull(r.URL_da_Fonte) || '',
      pagina_do_documento: normNull(r.Pagina_do_Documento),
      data_de_publicacao: parseDate(r.Data_de_Publicacao, null),
      revisao_do_documento: normNull(r.Revisao_do_Documento),
      data_da_coleta: parseDate(r.Data_da_Coleta, fallbackDate),
      metodo_de_extracao: normNull(r.Metodo_de_Extracao) || 'Não informado',
      observacoes: normNull(r.Observacoes),
    };
  });

  let refCounter = 900001;
  const refMap = new Map();
  const defaultSubcatByCat = new Map();
  for (const c of categorias) {
    if (!defaultSubcatByCat.has(c.categoria_principal)) {
      defaultSubcatByCat.set(c.categoria_principal, c.subcategoria);
    }
  }

  const equivalencias = eqvRows.map((r) => {
    let candId = normNull(r.ID_Produto_Candidato);
    const concId = normNull(r.ID_Produto_Concorrente);
    let obs = normNull(r.Observacoes);

    if (candId && !produtosMap.has(candId)) {
      let syntheticId = refMap.get(candId);
      if (!syntheticId) {
        syntheticId = `PRD-${refCounter++}`;
        refMap.set(candId, syntheticId);
        const concProd = produtosMap.get(concId);
        const cat = normNull(r.Categoria) || (concProd && concProd.categoria) || 'Controle e Automacao';
        const subcat = (concProd && concProd.subcategoria) || defaultSubcatByCat.get(cat) || (categorias[0] && categorias[0].subcategoria) || '-';
        const fabCand = normNull(r.Fabricante_Candidato);
        const codCand = normNull(r.Codigo_Candidato);
        const refProd = {
          id_produto: syntheticId,
          fabricante: fabCand,
          codigo_comercial: codCand,
          codigo_alternativo: null,
          nome_produto: `[REFERÊNCIA PENDENTE] ${fabCand} ${codCand}`,
          categoria: cat,
          subcategoria: subcat,
          familia: null,
          serie: null,
          descricao_comercial: `Registro de referência criado automaticamente a partir de ${candId} (${r.ID_Equivalencia}).`,
          descricao_tecnica: null,
          status_do_produto: 'Não informado',
          pais_regiao: null,
          url_oficial: null,
          data_da_coleta: parseDate(r.Data_da_Validacao, today),
          status_da_coleta: 'Revisão necessária',
        };
        produtos.push(refProd);
        produtosMap.set(syntheticId, refProd);
      }
      obs = obs ? `${obs} [ID candidato original: ${candId}]` : `[ID candidato original: ${candId}]`;
      candId = syntheticId;
    }

    return {
      id_equivalencia: normNull(r.ID_Equivalencia),
      id_produto_concorrente: concId,
      fabricante_concorrente: normNull(r.Fabricante_Concorrente),
      codigo_concorrente: normNull(r.Codigo_Concorrente),
      id_produto_candidato: candId,
      fabricante_candidato: normNull(r.Fabricante_Candidato),
      codigo_candidato: normNull(r.Codigo_Candidato),
      categoria: normNull(r.Categoria),
      compatibilidade_tecnica: normNull(r.Compatibilidade_Tecnica) || 'Não avaliado',
      compatibilidade_eletrica: normNull(r.Compatibilidade_Eletrica) || 'Não avaliado',
      compatibilidade_funcional: normNull(r.Compatibilidade_Funcional) || 'Não avaliado',
      compatibilidade_de_comunicacao: normNull(r.Compatibilidade_de_Comunicacao) || 'Não avaliado',
      diferencas_identificadas: normNull(r.Diferencas_Identificadas),
      restricoes_de_aplicacao: normNull(r.Restricoes_de_Aplicacao),
      status_da_equivalencia: normNull(r.Status_da_Equivalencia) || 'Não analisado',
      responsavel_tecnico: normNull(r.Responsavel_Tecnico),
      data_da_validacao: parseDate(r.Data_da_Validacao, null),
      observacoes: obs,
    };
  });

  return { fabricantes, categorias, produtos, atributos, fontes, equivalencias };
}

class DataService {
  constructor() {
    this.mode = 'csv';
    this.pool = null;
    this.supabase = null;
    this.data = null;
    this.cache = new Map();
    this.inFlight = new Map();
    this.cacheTtlMs = 120_000;
  }

  invalidateCache(...tables) {
    if (tables.length === 0) {
      this.cache.clear();
      this.inFlight.clear();
      return;
    }
    for (const t of tables) {
      this.cache.delete(t);
      this.inFlight.delete(t);
    }
  }

  async init() {
    const supaUrl = (process.env.SUPABASE_URL || '').replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
    const supaKey = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
    const hasSupabase = Boolean(
      supaUrl &&
      supaKey &&
      !supaKey.includes('YOUR_SUPABASE')
    );

    if (hasSupabase) {
      try {
        this.supabase = createClient(supaUrl, supaKey, {
          db: { schema: PGSCHEMA },
        });
        const { error } = await this.supabase.from('produtos').select('id_produto').limit(1);
        if (error) throw error;
        this.mode = 'supabase';
        console.log(`[DataService] Conectado ao Supabase API (schema: ${PGSCHEMA})`);
        return;
      } catch (err) {
        console.warn(`[DataService] Falha ao conectar ao Supabase API (${err.message}). Tentando fallback...`);
        this.supabase = null;
      }
    }

    const hasPg = Boolean(
      process.env.PGHOST &&
      process.env.PGDATABASE &&
      process.env.PGUSER &&
      process.env.PGPASSWORD &&
      process.env.PGPASSWORD !== 'YOUR_DATABASE_PASSWORD'
    );

    if (hasPg) {
      try {
        const useSsl = process.env.PGSSL === 'true' || /supabase\.co/i.test(process.env.PGHOST);
        this.pool = new Pool({
          host: process.env.PGHOST,
          port: Number(process.env.PGPORT || 5432),
          database: process.env.PGDATABASE,
          user: process.env.PGUSER,
          password: process.env.PGPASSWORD,
          ssl: useSsl ? { rejectUnauthorized: false } : false,
        });
        await this.pool.query(`SELECT 1 FROM ${PGSCHEMA}.produtos LIMIT 1`);
        this.mode = 'postgres';
        console.log(`[DataService] Conectado ao PostgreSQL (schema: ${PGSCHEMA})`);
        return;
      } catch (err) {
        console.warn(`[DataService] Falha ao conectar ao PostgreSQL (${err.message}). Usando CSV em memória.`);
        if (this.pool) {
          await this.pool.end().catch(() => { });
          this.pool = null;
        }
      }
    }

    this.data = loadDatasetFromCsv();
    this.mode = 'csv';
    console.log(
      `[DataService] Carregado via CSV (${this.data.produtos.length} produtos, ${this.data.atributos.length} atributos, ${this.data.equivalencias.length} equivalências)`
    );
  }

  async getAll(table) {
    if (this.mode === 'supabase' || this.mode === 'postgres') {
      const cached = this.cache.get(table);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.data;
      }
      if (this.inFlight.has(table)) {
        return this.inFlight.get(table);
      }

      const loadPromise = (async () => {
        if (this.mode === 'supabase') {
          const all = [];
          let from = 0;
          const step = 1000;
          while (true) {
            const { data, error } = await this.supabase
              .from(table)
              .select('*')
              .range(from, from + step - 1);
            if (error) throw error;
            if (!data || data.length === 0) break;
            all.push(...data);
            if (data.length < step) break;
            from += step;
          }
          return all;
        }
        const res = await this.pool.query(`SELECT * FROM ${PGSCHEMA}.${table}`);
        return res.rows;
      })();

      this.inFlight.set(table, loadPromise);
      try {
        const result = await loadPromise;
        this.cache.set(table, { data: result, expiresAt: Date.now() + this.cacheTtlMs });
        return result;
      } finally {
        this.inFlight.delete(table);
      }
    }
    const map = {
      fabricantes: this.data.fabricantes,
      categorias: this.data.categorias,
      produtos: this.data.produtos,
      atributos_tecnicos: this.data.atributos,
      fontes_documentacao: this.data.fontes,
      equivalencias: this.data.equivalencias,
    };
    return map[table] || [];
  }

  async getMaxNumericIds(needAttrs = true) {
    const parseNum = (val, prefix) => {
      const m = String(val || '').match(new RegExp(`${prefix}-(\\d+)`));
      return m ? Number(m[1]) : 0;
    };

    if (this.mode === 'supabase') {
      const prodPromise = this.supabase
        .from('produtos')
        .select('id_produto')
        .lt('id_produto', 'PRD-900000')
        .order('id_produto', { ascending: false })
        .limit(1);
      const attrPromise = needAttrs
        ? this.supabase
            .from('atributos_tecnicos')
            .select('id_atributo')
            .order('id_atributo', { ascending: false })
            .limit(1)
        : Promise.resolve({ data: [] });

      const [prodRes, attrRes] = await Promise.all([prodPromise, attrPromise]);
      if (prodRes.error) throw prodRes.error;
      if (attrRes.error) throw attrRes.error;

      return {
        maxProdNum: parseNum(prodRes.data?.[0]?.id_produto, 'PRD'),
        maxAttrNum: parseNum(attrRes.data?.[0]?.id_atributo, 'ATR'),
      };
    }

    if (this.mode === 'postgres') {
      const prodRes = await this.pool.query(
        `SELECT id_produto FROM ${PGSCHEMA}.produtos WHERE id_produto < 'PRD-900000' ORDER BY id_produto DESC LIMIT 1`
      );
      const attrRes = needAttrs
        ? await this.pool.query(`SELECT id_atributo FROM ${PGSCHEMA}.atributos_tecnicos ORDER BY id_atributo DESC LIMIT 1`)
        : { rows: [] };
      return {
        maxProdNum: parseNum(prodRes.rows?.[0]?.id_produto, 'PRD'),
        maxAttrNum: parseNum(attrRes.rows?.[0]?.id_atributo, 'ATR'),
      };
    }

    const maxProdNum = this.data.produtos.reduce((max, item) => {
      const n = parseNum(item.id_produto, 'PRD');
      return n < 900000 ? Math.max(max, n) : max;
    }, 0);
    const maxAttrNum = needAttrs
      ? this.data.atributos.reduce((max, item) => Math.max(max, parseNum(item.id_atributo, 'ATR')), 0)
      : 0;
    return { maxProdNum, maxAttrNum };
  }

  async createProduto(payload) {
    const rawAttrs = Array.isArray(payload.atributos) ? payload.atributos : [];
    const validAttrs = rawAttrs.filter((a) => normNull(a.nome_do_atributo) && normNull(a.valor));
    const fabricante = normNull(payload.fabricante) || 'Não informado';
    const codigoComercial = normNull(payload.codigo_comercial);

    if (this.mode === 'supabase' && codigoComercial) {
      const { data: dupRows, error: dupErr } = await this.supabase
        .from('produtos')
        .select('id_produto')
        .ilike('fabricante', fabricante)
        .eq('codigo_comercial', codigoComercial)
        .limit(1);
      if (dupErr) throw dupErr;
      if (dupRows && dupRows.length > 0) {
        const err = new Error(
          `Produto já cadastrado para ${fabricante} com o código "${codigoComercial}" (${dupRows[0].id_produto}).`
        );
        err.status = 409;
        throw err;
      }
    }

    const { maxProdNum, maxAttrNum: startAttrNum } = await this.getMaxNumericIds(validAttrs.length > 0);
    const id_produto = `PRD-${String(maxProdNum + 1).padStart(6, '0')}`;
    const today = new Date().toISOString().slice(0, 10);

    const record = {
      id_produto,
      fabricante,
      codigo_comercial: codigoComercial,
      codigo_alternativo: normNull(payload.codigo_alternativo),
      nome_produto: normNull(payload.nome_produto),
      categoria: normNull(payload.categoria) || 'Controle e Automacao',
      subcategoria: normNull(payload.subcategoria) || '-',
      familia: normNull(payload.familia),
      serie: normNull(payload.serie),
      descricao_comercial: normNull(payload.descricao_comercial),
      descricao_tecnica: normNull(payload.descricao_tecnica),
      status_do_produto: normNull(payload.status_do_produto) || 'Ativo',
      pais_regiao: normNull(payload.pais_regiao),
      url_oficial: normNull(payload.url_oficial),
      data_da_coleta: parseDate(payload.data_da_coleta, today),
      status_da_coleta: normNull(payload.status_da_coleta) || 'Coletado',
    };

    let maxAttrNum = startAttrNum;
    const attrRecords = validAttrs
      .map((a) => {
        const valor = sanitizeAttrValue(a.valor) || '-';
        return {
          id_atributo: `ATR-${String(++maxAttrNum).padStart(6, '0')}`,
          id_produto,
          fabricante: record.fabricante,
          categoria: record.categoria,
          nome_do_atributo: normNull(a.nome_do_atributo),
          valor,
          valor_numerico: extractNumeric(valor),
          unidade: normNull(a.unidade) || '-',
          valor_original: valor,
          unidade_original: normNull(a.unidade) || '-',
          descricao_do_atributo: normNull(a.descricao_do_atributo),
          obrigatorio_para_comparacao: a.obrigatorio_para_comparacao === 'Sim' ? 'Sim' : 'Não',
          fonte_da_informacao: normNull(a.fonte_da_informacao) || 'Cadastro manual via interface',
        };
      });

    if (this.mode === 'supabase') {
      const { error: prodErr } = await this.supabase.from('produtos').insert(record);
      if (prodErr) throw prodErr;
      if (attrRecords.length > 0) {
        const { error: attrErr } = await this.supabase.from('atributos_tecnicos').insert(attrRecords);
        if (attrErr) throw attrErr;
      }
    } else if (this.mode === 'postgres') {
      const cols = Object.keys(record);
      const vals = Object.values(record);
      const placeholders = vals.map((_, idx) => `$${idx + 1}`).join(', ');
      await this.pool.query(
        `INSERT INTO ${PGSCHEMA}.produtos (${cols.join(', ')}) VALUES (${placeholders})`,
        vals
      );
      for (const ar of attrRecords) {
        const aCols = Object.keys(ar);
        const aVals = Object.values(ar);
        const aPh = aVals.map((_, idx) => `$${idx + 1}`).join(', ');
        await this.pool.query(
          `INSERT INTO ${PGSCHEMA}.atributos_tecnicos (${aCols.join(', ')}) VALUES (${aPh})`,
          aVals
        );
      }
    } else {
      this.data.produtos.unshift(record);
      if (attrRecords.length > 0) {
        this.data.atributos.push(...attrRecords);
      }
      this.appendRowToCsv('PRODUTOS', [
        record.id_produto,
        record.fabricante,
        record.codigo_comercial,
        record.codigo_alternativo,
        record.nome_produto,
        record.categoria,
        record.subcategoria,
        record.familia,
        record.serie,
        record.descricao_comercial,
        record.descricao_tecnica,
        record.status_do_produto,
        record.pais_regiao,
        record.url_oficial,
        record.data_da_coleta,
        record.status_da_coleta,
      ]);
      for (const ar of attrRecords) {
        this.appendRowToCsv('ATRIBUTOS_TECNICOS', [
          ar.id_atributo,
          ar.id_produto,
          ar.fabricante,
          ar.categoria,
          ar.nome_do_atributo,
          ar.valor,
          ar.unidade,
          ar.valor_original,
          ar.unidade_original,
          ar.descricao_do_atributo,
          ar.obrigatorio_para_comparacao,
          ar.fonte_da_informacao,
        ]);
      }
    }

    this.invalidateCache('produtos', 'atributos_tecnicos');
    return { produto: record, atributos: attrRecords };
  }

  async createProdutosBatch(items) {
    if (!Array.isArray(items) || items.length === 0) {
      return { insertedCount: 0, insertedAttributesCount: 0, skippedCount: 0, skipped: [], produtos: [] };
    }

    const [existing, existingAttrs] = await Promise.all([
      this.getAll('produtos'),
      this.getAll('atributos_tecnicos'),
    ]);

    let maxNum = existing.reduce((max, item) => {
      const m = String(item.id_produto || '').match(/PRD-(\d+)/);
      const n = m ? Number(m[1]) : 0;
      return n < 900000 ? Math.max(max, n) : max;
    }, 0);

    let maxAttrNum = existingAttrs.reduce((max, item) => {
      const m = String(item.id_atributo || '').match(/ATR-(\d+)/);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);

    const today = new Date().toISOString().slice(0, 10);
    const records = [];
    const attrRecords = [];
    const skipped = [];

    items.forEach((raw, idx) => {
      const fabricante = normNull(raw.fabricante || raw.Fabricante);
      const codigo_comercial = normNull(raw.codigo_comercial || raw.Codigo_Comercial || raw.part_number || raw.PartNumber);
      const nome_produto = normNull(raw.nome_produto || raw.Nome_Produto || raw.nome || raw.Nome);
      const rawAttrs = Array.isArray(raw.atributos) ? raw.atributos.filter((a) => normNull(a.nome_do_atributo) && normNull(a.valor)) : [];

      if (!fabricante || !codigo_comercial || !nome_produto) {
        skipped.push({
          row: idx + 1,
          reason: 'Fabricante, Código Comercial e Nome do Produto são obrigatórios.',
        });
        return;
      }

      if (rawAttrs.length === 0) {
        skipped.push({
          row: idx + 1,
          reason: 'Pelo menos 1 atributo técnico é obrigatório para importação em lote.',
        });
        return;
      }

      const id_produto = `PRD-${String(++maxNum).padStart(6, '0')}`;
      const categoria = normNull(raw.categoria || raw.Categoria) || 'Controle e Automacao';

      records.push({
        id_produto,
        fabricante,
        codigo_comercial,
        codigo_alternativo: normNull(raw.codigo_alternativo || raw.Codigo_Alternativo),
        nome_produto,
        categoria,
        subcategoria: normNull(raw.subcategoria || raw.Subcategoria) || '-',
        familia: normNull(raw.familia || raw.Familia),
        serie: normNull(raw.serie || raw.Serie),
        descricao_comercial: normNull(raw.descricao_comercial || raw.Descricao_Comercial),
        descricao_tecnica: normNull(raw.descricao_tecnica || raw.Descricao_Tecnica),
        status_do_produto: normNull(raw.status_do_produto || raw.Status_do_Produto) || 'Ativo',
        pais_regiao: normNull(raw.pais_regiao || raw.Pais_Regiao),
        url_oficial: normNull(raw.url_oficial || raw.URL_Oficial),
        data_da_coleta: parseDate(raw.data_da_coleta || raw.Data_da_Coleta, today),
        status_da_coleta: normNull(raw.status_da_coleta || raw.Status_da_Coleta) || 'Coletado',
      });

      for (const a of rawAttrs) {
        const valor = sanitizeAttrValue(a.valor) || '-';
        attrRecords.push({
          id_atributo: `ATR-${String(++maxAttrNum).padStart(6, '0')}`,
          id_produto,
          fabricante,
          categoria,
          nome_do_atributo: normNull(a.nome_do_atributo),
          valor,
          valor_numerico: extractNumeric(valor),
          unidade: normNull(a.unidade) || '-',
          valor_original: valor,
          unidade_original: normNull(a.unidade) || '-',
          descricao_do_atributo: normNull(a.descricao_do_atributo),
          obrigatorio_para_comparacao: a.obrigatorio_para_comparacao === 'Não' ? 'Não' : 'Sim',
          fonte_da_informacao: normNull(a.fonte_da_informacao) || 'Importação em lote CSV',
        });
      }
    });

    if (records.length > 0) {
      if (this.mode === 'supabase') {
        const chunkSize = 200;
        for (let i = 0; i < records.length; i += chunkSize) {
          const chunk = records.slice(i, i + chunkSize);
          const { error } = await this.supabase.from('produtos').insert(chunk);
          if (error) throw error;
        }
        for (let i = 0; i < attrRecords.length; i += chunkSize) {
          const chunk = attrRecords.slice(i, i + chunkSize);
          const { error } = await this.supabase.from('atributos_tecnicos').insert(chunk);
          if (error) throw error;
        }
      } else if (this.mode === 'postgres') {
        const cols = Object.keys(records[0]);
        for (const rec of records) {
          const vals = cols.map((c) => rec[c]);
          const ph = vals.map((_, i) => `$${i + 1}`).join(', ');
          await this.pool.query(
            `INSERT INTO ${PGSCHEMA}.produtos (${cols.join(', ')}) VALUES (${ph})`,
            vals
          );
        }
        if (attrRecords.length > 0) {
          const aCols = Object.keys(attrRecords[0]);
          for (const ar of attrRecords) {
            const vals = aCols.map((c) => ar[c]);
            const ph = vals.map((_, i) => `$${i + 1}`).join(', ');
            await this.pool.query(
              `INSERT INTO ${PGSCHEMA}.atributos_tecnicos (${aCols.join(', ')}) VALUES (${ph})`,
              vals
            );
          }
        }
      } else {
        this.data.produtos.unshift(...records);
        this.data.atributos.push(...attrRecords);
        for (const rec of records) {
          this.appendRowToCsv('PRODUTOS', [
            rec.id_produto,
            rec.fabricante,
            rec.codigo_comercial,
            rec.codigo_alternativo,
            rec.nome_produto,
            rec.categoria,
            rec.subcategoria,
            rec.familia,
            rec.serie,
            rec.descricao_comercial,
            rec.descricao_tecnica,
            rec.status_do_produto,
            rec.pais_regiao,
            rec.url_oficial,
            rec.data_da_coleta,
            rec.status_da_coleta,
          ]);
        }
        for (const ar of attrRecords) {
          this.appendRowToCsv('ATRIBUTOS_TECNICOS', [
            ar.id_atributo,
            ar.id_produto,
            ar.fabricante,
            ar.categoria,
            ar.nome_do_atributo,
            ar.valor,
            ar.unidade,
            ar.valor_original,
            ar.unidade_original,
            ar.descricao_do_atributo,
            ar.obrigatorio_para_comparacao,
            ar.fonte_da_informacao,
          ]);
        }
      }
    }

    this.invalidateCache('produtos', 'atributos_tecnicos');
    return {
      insertedCount: records.length,
      insertedAttributesCount: attrRecords.length,
      skippedCount: skipped.length,
      skipped,
      produtos: records,
    };
  }

  appendRowToCsv(tabName, values) {
    if (!fs.existsSync(CSV_DIR)) return;
    const files = fs.readdirSync(CSV_DIR).filter((f) => f.toLowerCase().endsWith('.csv'));
    const pattern = tabName.toUpperCase();
    const file = files.find((f) => {
      const upper = f.toUpperCase();
      return (upper.includes(`- ${pattern}.CSV`) || upper === `${pattern}.CSV`) && !/\(\d+\)\.csv$/i.test(f);
    });
    if (!file) return;
    const escapeCsv = (v) => {
      if (v === null || v === undefined) return '';
      const s = String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const line = `\n${values.map(escapeCsv).join(',')}`;
    fs.appendFileSync(path.join(CSV_DIR, file), line, 'utf8');
  }

  async createEquivalencia(payload) {
    const existing = await this.getAll('equivalencias');
    const maxNum = existing.reduce((max, item) => {
      const m = String(item.id_equivalencia || '').match(/EQV-(\d+)/);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);
    const id_equivalencia = `EQV-${String(maxNum + 1).padStart(6, '0')}`;
    const record = {
      id_equivalencia,
      id_produto_concorrente: payload.id_produto_concorrente,
      fabricante_concorrente: payload.fabricante_concorrente,
      codigo_concorrente: payload.codigo_concorrente,
      id_produto_candidato: payload.id_produto_candidato,
      fabricante_candidato: payload.fabricante_candidato,
      codigo_candidato: payload.codigo_candidato,
      categoria: payload.categoria,
      compatibilidade_tecnica: payload.compatibilidade_tecnica || 'Não avaliado',
      compatibilidade_eletrica: payload.compatibilidade_eletrica || 'Não avaliado',
      compatibilidade_funcional: payload.compatibilidade_funcional || 'Não avaliado',
      compatibilidade_de_comunicacao: payload.compatibilidade_de_comunicacao || 'Não avaliado',
      diferencas_identificadas: payload.diferencas_identificadas || null,
      restricoes_de_aplicacao: payload.restricoes_de_aplicacao || null,
      status_da_equivalencia: payload.status_da_equivalencia || 'Candidato identificado',
      responsavel_tecnico: payload.responsavel_tecnico || 'Engenharia de Aplicação',
      data_da_validacao: payload.data_da_validacao || new Date().toISOString().slice(0, 10),
      observacoes: payload.observacoes || null,
    };

    if (this.mode === 'supabase') {
      const { error } = await this.supabase.from('equivalencias').insert(record);
      if (error) throw error;
    } else if (this.mode === 'postgres') {
      const cols = Object.keys(record);
      const vals = Object.values(record);
      const placeholders = vals.map((_, idx) => `$${idx + 1}`).join(', ');
      await this.pool.query(
        `INSERT INTO ${PGSCHEMA}.equivalencias (${cols.join(', ')}) VALUES (${placeholders})`,
        vals
      );
    } else {
      this.data.equivalencias.unshift(record);
    }
    this.invalidateCache('equivalencias');
    return record;
  }

  async updateEquivalencia(id, updates) {
    const allowed = [
      'compatibilidade_tecnica',
      'compatibilidade_eletrica',
      'compatibilidade_funcional',
      'compatibilidade_de_comunicacao',
      'diferencas_identificadas',
      'restricoes_de_aplicacao',
      'status_da_equivalencia',
      'responsavel_tecnico',
      'data_da_validacao',
      'observacoes',
    ];
    const clean = {};
    for (const k of allowed) {
      if (updates[k] !== undefined) clean[k] = updates[k];
    }

    if (this.mode === 'supabase') {
      const { data, error } = await this.supabase
        .from('equivalencias')
        .update(clean)
        .eq('id_equivalencia', id)
        .select()
        .single();
      if (error) return null;
      this.invalidateCache('equivalencias');
      return data;
    } else if (this.mode === 'postgres') {
      const keys = Object.keys(clean);
      if (keys.length === 0) return null;
      const sets = keys.map((k, idx) => `${k} = $${idx + 1}`).join(', ');
      const vals = [...keys.map((k) => clean[k]), id];
      const res = await this.pool.query(
        `UPDATE ${PGSCHEMA}.equivalencias SET ${sets} WHERE id_equivalencia = $${vals.length} RETURNING *`,
        vals
      );
      this.invalidateCache('equivalencias');
      return res.rows[0] || null;
    }

    const idx = this.data.equivalencias.findIndex((e) => e.id_equivalencia === id);
    if (idx === -1) return null;
    this.data.equivalencias[idx] = { ...this.data.equivalencias[idx], ...clean };
    return this.data.equivalencias[idx];
  }
}

module.exports = { DataService };
