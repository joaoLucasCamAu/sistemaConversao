import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject, catchError, debounceTime, distinctUntilChanged, of, switchMap, tap } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { TagModule } from 'primeng/tag';
import { TableModule } from 'primeng/table';
import { DialogModule } from 'primeng/dialog';
import { ProgressBarModule } from 'primeng/progressbar';
import { SelectModule } from 'primeng/select';
import { TooltipModule } from 'primeng/tooltip';
import { InputTextModule } from 'primeng/inputtext';
import { TextareaModule } from 'primeng/textarea';
import { CatalogService } from './services/catalog.service';
import {
  ComparacaoResponse,
  ConversaoResponse,
  Produto,
} from './models/catalog.models';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ButtonModule,
    TagModule,
    TableModule,
    DialogModule,
    ProgressBarModule,
    SelectModule,
    TooltipModule,
    InputTextModule,
    TextareaModule,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  private catalog = inject(CatalogService);
  private destroyRef = inject(DestroyRef);
  private catalogoSearch$ = new Subject<string>();
  private catalogoLoad$ = new Subject<void>();

  mode = signal<'converter' | 'catalogo'>('converter');
  query = '';
  destino = 'Auto';
  destinos = ['Auto', 'LS Electric', 'SICK'];

  loading = signal(false);
  hasSearched = signal(false);
  error = signal<string | null>(null);
  conversionData = signal<ConversaoResponse | null>(null);

  // Catálogo mode
  catalogoProdutos = signal<Produto[]>([]);
  catalogoTotal = signal(0);
  catalogoLoading = signal(false);
  catalogoSearch = '';
  catalogoFabricante = '';
  catalogoCategoria = '';
  catalogoPage = 1;
  catalogoLimit = 15;

  // Comparador modal
  compareVisible = false;
  compareLoading = signal(false);
  compareData = signal<ComparacaoResponse | null>(null);
  compareFilter = signal<'all' | 'divergent' | 'required'>('all');
  copiedCompare = signal(false);

  // Detalhes modal (atributos do produto origem)
  attrVisible = false;
  selectedOrigemTitle = '';
  selectedOrigemAttrs = signal<any[]>([]);
  selectedOrigemFontes = signal<any[]>([]);
  selectedOrigemUrl = signal<string | null>(null);

  // Novo Modelo modal
  createModelVisible = false;
  createModelTab = signal<'individual' | 'lote'>('individual');
  savingModel = signal(false);
  createModelError = signal<string | null>(null);
  createModelSuccess = signal<string | null>(null);

  // Importação em lote
  batchText = '';
  batchTemplateSubcat = '';
  batchPreview = signal<any[]>([]);
  batchSaving = signal(false);
  batchResult = signal<{ insertedCount: number; insertedAttributesCount: number; skippedCount: number } | null>(null);
  fabricanteOptions = signal<string[]>([]);
  categoriasRaw = signal<{ categoria_principal: string; subcategoria: string; atributos_tecnicos_obrigatorios: string }[]>([]);
  categoriaOptions = signal<string[]>([]);
  subcategoriaOptions = signal<string[]>([]);
  subcatAttrNames = signal<string[]>([]);

  readonly snowflakes = Array.from({ length: 32 }, (_, i) => ({
    left: `${((i * 37 + 11) % 98) + 1}%`,
    size: `${3 + (i % 4)}px`,
    duration: `${9 + (i % 7) * 1.6}s`,
    delay: `${-((i * 1.37) % 14)}s`,
    opacity: 0.18 + ((i % 5) * 0.08),
    drift: `${((i % 2 === 0 ? 1 : -1) * (16 + (i % 5) * 8))}px`,
  }));

  statusProdutoOptions = ['Ativo', 'Descontinuado', 'Em lançamento', 'Não informado'];
  statusColetaOptions = ['Coletado', 'Validado', 'Revisão necessária'];

  newModelForm = {
    fabricante: '',
    codigo_comercial: '',
    codigo_alternativo: '',
    nome_produto: '',
    categoria: '',
    subcategoria: '',
    familia: '',
    serie: '',
    status_do_produto: 'Ativo',
    status_da_coleta: 'Coletado',
    url_oficial: '',
    descricao_tecnica: '',
    atributos: [] as { nome_do_atributo: string; valor: string; unidade: string; obrigatorio_para_comparacao: string }[],
  };

  ngOnInit(): void {
    this.catalogoLoad$
      .pipe(
        tap(() => this.catalogoLoading.set(true)),
        switchMap(() =>
          this.catalog
            .getProdutos({
              search: this.catalogoSearch,
              fabricante: this.catalogoFabricante,
              categoria: this.catalogoCategoria,
              page: this.catalogoPage,
              limit: this.catalogoLimit,
            })
            .pipe(
              catchError(() => {
                this.catalogoLoading.set(false);
                return of(null);
              })
            )
        ),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((res) => {
        if (!res) return;
        this.catalogoProdutos.set(res.items);
        this.catalogoTotal.set(res.total);
        this.catalogoLoading.set(false);
      });

    this.catalogoSearch$
      .pipe(debounceTime(250), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.catalogoPage = 1;
        this.catalogoLoad$.next();
      });

    this.catalog.getFabricantes().subscribe((fabs) => {
      this.fabricanteOptions.set(fabs.map((f) => f.nome_fabricante));
    });
    this.catalog.getCategorias().subscribe((cats) => {
      this.categoriasRaw.set(cats);
      const uniqueCats = Array.from(new Set(cats.map((c) => c.categoria_principal)));
      this.categoriaOptions.set(uniqueCats);
      const uniqueSubs = Array.from(new Set(cats.map((c) => c.subcategoria)));
      this.subcategoriaOptions.set(uniqueSubs);
      if (uniqueSubs.length > 0) this.batchTemplateSubcat = uniqueSubs[0];
    });
  }

  openCreateModelDialog(): void {
    this.createModelError.set(null);
    this.createModelSuccess.set(null);
    this.newModelForm = {
      fabricante: '',
      codigo_comercial: '',
      codigo_alternativo: '',
      nome_produto: '',
      categoria: this.categoriaOptions()[0] || '',
      subcategoria: '',
      familia: '',
      serie: '',
      status_do_produto: 'Ativo',
      status_da_coleta: 'Coletado',
      url_oficial: '',
      descricao_tecnica: '',
      atributos: [{ nome_do_atributo: '', valor: '', unidade: '', obrigatorio_para_comparacao: 'Sim' }],
    };
    this.onCategoriaModelChange(this.newModelForm.categoria);
    this.createModelTab.set('individual');
    this.batchText = '';
    this.batchPreview.set([]);
    this.batchResult.set(null);
    this.createModelVisible = true;
  }

  downloadBatchTemplate(): void {
    const catObj =
      this.categoriasRaw().find((c) => c.subcategoria === this.batchTemplateSubcat) ||
      this.categoriasRaw()[0];

    const attrList = (catObj?.atributos_tecnicos_obrigatorios || '')
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s && s !== '-');

    const baseHeaders = [
      'Fabricante',
      'Codigo_Comercial',
      'Nome_Produto',
      'Categoria',
      'Subcategoria',
      'Familia',
      'URL_Oficial',
    ];
    const headers = [...baseHeaders, ...attrList].join(';');
    const exampleAttrs = attrList.map(() => 'VALOR_EXEMPLO');
    const example = [
      'LS Electric',
      'PART-NUMBER-EXEMPLO',
      `Exemplo ${catObj?.subcategoria || 'Produto'}`,
      catObj?.categoria_principal || 'Controle e Automacao',
      catObj?.subcategoria || '-',
      '',
      'https://www.lselectric.co.kr',
      ...exampleAttrs,
    ].join(';');

    const csv = '\uFEFF' + headers + '\n' + example + '\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = (catObj?.subcategoria || 'produtos').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    a.download = `modelo_${slug}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  onBatchFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      this.batchText = String(reader.result || '');
      this.parseBatchText();
    };
    reader.readAsText(file, 'utf-8');
    input.value = '';
  }

  private splitDelimitedLine(line: string, delimiter: string): string[] {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  }

  parseBatchText(): void {
    this.createModelError.set(null);
    this.batchResult.set(null);
    const raw = this.batchText.trim();
    if (!raw) {
      this.batchPreview.set([]);
      return;
    }

    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) {
      this.batchPreview.set([]);
      return;
    }

    const first = lines[0];
    const delimiter = first.includes('\t') ? '\t' : first.includes(';') ? ';' : ',';
    const firstCols = this.splitDelimitedLine(first, delimiter);
    const normHeader = (s: string) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');

    const headerAliases: Record<string, string> = {
      fabricante: 'fabricante',
      marca: 'fabricante',
      codigocomercial: 'codigo_comercial',
      partnumber: 'codigo_comercial',
      codigo: 'codigo_comercial',
      nomeproduto: 'nome_produto',
      nome: 'nome_produto',
      produto: 'nome_produto',
      categoria: 'categoria',
      subcategoria: 'subcategoria',
      codigoalternativo: 'codigo_alternativo',
      familia: 'familia',
      serie: 'serie',
      statusdoproduto: 'status_do_produto',
      status: 'status_do_produto',
      urloficial: 'url_oficial',
      url: 'url_oficial',
      descricaotecnica: 'descricao_tecnica',
      descricao: 'descricao_tecnica',
      atributos: '_atributos_inline',
      atributostecnicos: '_atributos_inline',
    };

    const mappedHeaders = firstCols.map((c) => headerAliases[normHeader(c)] || null);
    const hasHeaderRow = mappedHeaders.some((h) => h === 'fabricante' || h === 'codigo_comercial' || h === 'nome_produto');

    const parseAttrHeader = (rawHeader: string): { nome: string; unidade: string } => {
      const m = rawHeader.trim().match(/^(.+?)\s*\(([^)]+)\)\s*$/);
      if (m) return { nome: m[1].trim(), unidade: m[2].trim() };
      return { nome: rawHeader.trim(), unidade: '-' };
    };

    const dataLines = hasHeaderRow ? lines.slice(1) : lines;
    const fallbackOrder = [
      'fabricante',
      'codigo_comercial',
      'nome_produto',
      'categoria',
      'subcategoria',
      'familia',
      'url_oficial',
    ];

    const parsed = dataLines.map((line) => {
      const cols = this.splitDelimitedLine(line, delimiter);
      const obj: any = { atributos: [] as any[] };

      cols.forEach((val, i) => {
        if (!val) return;
        const knownKey = hasHeaderRow ? mappedHeaders[i] : fallbackOrder[i];
        if (knownKey === '_atributos_inline') {
          val.split('|').forEach((part) => {
            const idxColon = part.indexOf(':');
            if (idxColon > 0) {
              const nome = part.slice(0, idxColon).trim();
              const rest = part.slice(idxColon + 1).trim();
              if (nome && rest) {
                obj.atributos.push({
                  nome_do_atributo: nome,
                  valor: rest,
                  unidade: '-',
                  obrigatorio_para_comparacao: 'Sim',
                });
              }
            }
          });
        } else if (knownKey) {
          obj[knownKey] = val;
        } else if (hasHeaderRow && firstCols[i]) {
          const { nome, unidade } = parseAttrHeader(firstCols[i]);
          if (nome) {
            obj.atributos.push({
              nome_do_atributo: nome,
              valor: val,
              unidade,
              obrigatorio_para_comparacao: 'Sim',
            });
          }
        }
      });

      const hasCore = Boolean(obj.fabricante && obj.codigo_comercial && obj.nome_produto);
      const hasAttrs = obj.atributos.length > 0;
      obj._valid = hasCore && hasAttrs;
      obj._reason = !hasCore ? 'Falta campos base' : !hasAttrs ? 'Sem atributos' : 'OK';
      return obj;
    });

    this.batchPreview.set(parsed);
  }

  saveBatchModels(): void {
    const validRows = this.batchPreview().filter((r) => r._valid);
    if (validRows.length === 0) {
      this.createModelError.set(
        'Nenhuma linha válida. Preencha Fabricante, Código Comercial, Nome do Produto e ao menos 1 atributo técnico.'
      );
      return;
    }
    this.batchSaving.set(true);
    this.createModelError.set(null);
    this.catalog.createProdutosLote(validRows).subscribe({
      next: (res) => {
        this.batchSaving.set(false);
        this.batchResult.set({
          insertedCount: res.insertedCount,
          insertedAttributesCount: res.insertedAttributesCount,
          skippedCount: res.skippedCount,
        });
        this.loadCatalogo();
      },
      error: (err) => {
        this.batchSaving.set(false);
        this.createModelError.set(err?.error?.error || 'Erro ao importar lote no banco de dados.');
      },
    });
  }

  onCategoriaModelChange(cat: string): void {
    const subs = this.categoriasRaw()
      .filter((c) => !cat || c.categoria_principal === cat)
      .map((c) => c.subcategoria);
    this.subcategoriaOptions.set(Array.from(new Set(subs)));
    if (subs.length > 0 && !subs.includes(this.newModelForm.subcategoria)) {
      this.newModelForm.subcategoria = subs[0];
    }
    this.onSubcategoriaModelChange(this.newModelForm.subcategoria);
  }

  onSubcategoriaModelChange(subcat: string): void {
    const catObj = this.categoriasRaw().find((c) => c.subcategoria === subcat);
    const rawList = (catObj?.atributos_tecnicos_obrigatorios || '')
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s && s !== '-');

    const parsed = rawList.map((item) => {
      const m = item.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
      return m
        ? { nome_do_atributo: m[1].trim(), unidade: m[2].trim() }
        : { nome_do_atributo: item, unidade: '' };
    });

    this.subcatAttrNames.set(parsed.map((p) => p.nome_do_atributo));

    const hasAnyTypedValue = this.newModelForm.atributos.some((a) => a.valor?.trim());
    if (!hasAnyTypedValue && parsed.length > 0) {
      this.newModelForm.atributos = parsed.slice(0, 6).map((p) => ({
        nome_do_atributo: p.nome_do_atributo,
        valor: '',
        unidade: p.unidade,
        obrigatorio_para_comparacao: 'Sim',
      }));
    }
  }

  carregarAtributosSubcategoria(): void {
    const catObj = this.categoriasRaw().find((c) => c.subcategoria === this.newModelForm.subcategoria);
    const rawList = (catObj?.atributos_tecnicos_obrigatorios || '')
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s && s !== '-');

    if (rawList.length === 0) return;

    this.newModelForm.atributos = rawList.map((item) => {
      const m = item.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
      return {
        nome_do_atributo: m ? m[1].trim() : item,
        valor: '',
        unidade: m ? m[2].trim() : '',
        obrigatorio_para_comparacao: 'Sim',
      };
    });
  }

  addAtributoRow(): void {
    this.newModelForm.atributos.push({
      nome_do_atributo: '',
      valor: '',
      unidade: '',
      obrigatorio_para_comparacao: 'Sim',
    });
  }

  removeAtributoRow(index: number): void {
    this.newModelForm.atributos.splice(index, 1);
  }

  saveNewModel(): void {
    if (!this.newModelForm.fabricante?.trim() || !this.newModelForm.codigo_comercial?.trim() || !this.newModelForm.nome_produto?.trim()) {
      this.createModelError.set('Preencha Fabricante, Part Number (Código Comercial) e Nome do Produto.');
      return;
    }
    this.savingModel.set(true);
    this.createModelError.set(null);
    this.catalog.createProduto(this.newModelForm).subscribe({
      next: (res) => {
        this.savingModel.set(false);
        this.createModelVisible = false;
        this.loadCatalogo();
        this.query = res.produto.codigo_comercial;
        this.buscarConversao();
      },
      error: (err) => {
        this.savingModel.set(false);
        this.createModelError.set(err?.error?.error || 'Erro ao salvar modelo no banco de dados.');
      },
    });
  }

  buscarConversao(): void {
    const q = this.query.trim();
    if (!q) return;
    this.mode.set('converter');
    this.hasSearched.set(true);
    this.loading.set(true);
    this.error.set(null);

    this.catalog.converter(q, this.destino).subscribe({
      next: (res) => {
        this.conversionData.set(res);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Não foi possível consultar o backend em http://localhost:3001.');
        this.loading.set(false);
      },
    });
  }

  resetHome(): void {
    this.hasSearched.set(false);
    this.conversionData.set(null);
    this.query = '';
    this.error.set(null);
    this.mode.set('converter');
  }

  switchMode(m: 'converter' | 'catalogo'): void {
    this.mode.set(m);
    if (m === 'catalogo' && this.catalogoProdutos().length === 0) {
      this.loadCatalogo();
    }
  }

  onCatalogoSearchChange(term: string): void {
    this.catalogoSearch$.next(term);
  }

  loadCatalogo(): void {
    this.catalogoLoad$.next();
  }

  onCatalogoPage(event: { first?: number | null; rows?: number | null }): void {
    const rows = event.rows || 15;
    const first = event.first || 0;
    this.catalogoLimit = rows;
    this.catalogoPage = Math.floor(first / rows) + 1;
    this.loadCatalogo();
  }

  converterDoCatalogo(p: Produto): void {
    this.query = p.codigo_comercial || p.id_produto;
    this.buscarConversao();
  }

  abrirComparador(idOrigem: string, idCandidato: string): void {
    this.compareVisible = true;
    this.compareLoading.set(true);
    this.compareData.set(null);
    this.compareFilter.set('all');
    this.copiedCompare.set(false);
    this.catalog.compararProdutos(idOrigem, idCandidato).subscribe({
      next: (res) => {
        this.compareData.set(res);
        this.compareLoading.set(false);
      },
      error: () => this.compareLoading.set(false),
    });
  }

  private readonly attrLabelMap: Record<string, string> = {
    rosca_tamanho: 'Tamanho da rosca',
    distancia_sensora_sn: 'Distância sensora (Sn)',
    tensao_alimentacao: 'Tensão de alimentação',
    grau_protecao: 'Grau de proteção',
    principio_deteccao: 'Princípio de detecção',
    fonte_luz: 'Fonte de luz',
    tipo_saida: 'Tipo de saída',
    funcao_comutacao: 'Função de comutação',
    conexao_eletrica: 'Conexão elétrica',
    material_carcaca: 'Material da carcaça',
    io_link: 'IO-Link',
    montagem: 'Montagem',
    corpo: 'Corpo',
    familia: 'Família',
    ajuste: 'Ajuste',
    potencia_kw: 'Potência (kW)',
    potencia_cv: 'Potência (CV)',
    corrente_nominal: 'Corrente nominal',
    tensao_entrada: 'Tensão de entrada',
    filtro_emc: 'Filtro EMC',
    formato_dimensoes: 'Formato / Dimensões',
  };

  formatAttrLabel(raw: string): string {
    const key = String(raw || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (this.attrLabelMap[key]) return this.attrLabelMap[key];
    return String(raw || '')
      .replace(/_/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  splitAttrValueAndUnit(valorRaw: string | null | undefined, unidadeRaw: string | null | undefined): {
    valor: string;
    unidade: string;
  } {
    const val = String(valorRaw ?? '').trim();
    const unit = String(unidadeRaw ?? '').trim();
    if (!val || val === '-') return { valor: '—', unidade: unit && unit !== '-' ? unit : '—' };

    if (!unit || unit === '-') {
      const m = val.match(/^([0-9]+(?:[.,][0-9]+)?(?:\s*a\s*[0-9]+(?:[.,][0-9]+)?)?)\s+(mm|m|cm|V\s*DC|V\s*AC|V|A|mA|kW|HP|CV|Hz|kHz|ms|°C)$/i);
      if (m) {
        return { valor: m[1].trim(), unidade: m[2].replace(/\s+/g, ' ').trim() };
      }
      return { valor: val, unidade: '—' };
    }

    const lowerVal = val.toLowerCase();
    const lowerUnit = unit.toLowerCase();
    if (lowerVal.endsWith(' ' + lowerUnit) || lowerVal === lowerUnit) {
      return {
        valor: val.slice(0, val.length - unit.length).trim() || val,
        unidade: unit,
      };
    }
    return { valor: val, unidade: unit };
  }

  formatAttrCell(attr: { valor?: string | null; unidade?: string | null } | null | undefined): string {
    if (!attr) return '—';
    const { valor, unidade } = this.splitAttrValueAndUnit(attr.valor, attr.unidade);
    if (valor === '—') return '—';
    return unidade !== '—' ? `${valor} ${unidade}` : valor;
  }

  compareSummary() {
    const data = this.compareData();
    if (!data) {
      return {
        total: 0,
        requiredTotal: 0,
        requiredMatched: 0,
        criticalDivergences: 0,
        optionalDivergences: 0,
        gaps: 0,
        score: 0,
      };
    }
    const matrix = data.matrix || [];
    let requiredTotal = 0;
    let requiredMatched = 0;
    let criticalDivergences = 0;
    let optionalDivergences = 0;
    let gaps = 0;
    let comparable = 0;
    let matched = 0;

    for (const row of matrix) {
      if (row.obrigatorio) requiredTotal++;
      if (!row.concorrente || !row.candidato) {
        gaps++;
        continue;
      }
      comparable++;
      if (row.igual) {
        matched++;
        if (row.obrigatorio) requiredMatched++;
      } else if (row.obrigatorio) {
        criticalDivergences++;
      } else {
        optionalDivergences++;
      }
    }
    const score = comparable > 0 ? Math.round((matched / comparable) * 100) : 0;
    return {
      total: matrix.length,
      requiredTotal,
      requiredMatched,
      criticalDivergences,
      optionalDivergences,
      gaps,
      score,
    };
  }

  filteredCompareMatrix() {
    const matrix = this.compareData()?.matrix || [];
    const f = this.compareFilter();
    if (f === 'divergent') {
      return matrix.filter((r) => !r.igual && r.concorrente && r.candidato);
    }
    if (f === 'required') {
      return matrix.filter((r) => r.obrigatorio);
    }
    return matrix;
  }

  private buildCompareSummaryText(): string {
    const data = this.compareData();
    if (!data) return '';
    const sum = this.compareSummary();
    const critList = (data.matrix || [])
      .filter((r) => r.obrigatorio && !r.igual && r.concorrente && r.candidato)
      .map(
        (r) =>
          `- ${this.formatAttrLabel(r.nome_do_atributo)}: ${this.formatAttrCell(r.concorrente)} vs ${this.formatAttrCell(r.candidato)}`
      );
    return [
      `Comparação Técnica de Equivalência`,
      `Origem: ${data.concorrente.fabricante} ${data.concorrente.codigo_comercial} (${data.concorrente.nome_produto})`,
      `Candidato: ${data.candidato.fabricante} ${data.candidato.codigo_comercial} (${data.candidato.nome_produto})`,
      `Aderência: ${sum.score}% | Obrigatórios compatíveis: ${sum.requiredMatched}/${sum.requiredTotal}`,
      critList.length > 0 ? `Divergências críticas:\n${critList.join('\n')}` : `Sem divergências críticas nos itens obrigatórios.`,
    ].join('\n');
  }

  buildCompareWhatsAppUrl(): string {
    const text = this.buildCompareSummaryText();
    return `https://wa.me/5541988082372?text=${encodeURIComponent(text)}`;
  }

  copiarResumoComparacao(): void {
    const text = this.buildCompareSummaryText();
    if (!text || !navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(() => {
      this.copiedCompare.set(true);
      setTimeout(() => this.copiedCompare.set(false), 2500);
    });
  }

  abrirDetalhesOrigem(item: any): void {
    this.selectedOrigemTitle = `${item.origem.fabricante} — ${item.origem.codigo_comercial}`;
    this.selectedOrigemAttrs.set(item.atributos || []);
    this.selectedOrigemFontes.set(item.fontes || []);
    this.selectedOrigemUrl.set(item.origem?.url_oficial || null);
    this.attrVisible = true;
  }

  statusSeverity(status: string): 'success' | 'warn' | 'danger' | 'info' | 'secondary' {
    switch (status) {
      case 'Aprovado':
        return 'success';
      case 'Aprovado com ressalvas':
        return 'warn';
      case 'Rejeitado':
        return 'danger';
      case 'Candidato identificado':
        return 'info';
      default:
        return 'secondary';
    }
  }

  compatSeverity(val: string): 'success' | 'warn' | 'danger' | 'secondary' {
    switch (val) {
      case 'Alta':
        return 'success';
      case 'Média':
        return 'warn';
      case 'Baixa':
      case 'Incompatível':
        return 'danger';
      default:
        return 'secondary';
    }
  }
}
