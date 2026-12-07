import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  ComparacaoResponse,
  ConversaoResponse,
  Produto,
} from '../models/catalog.models';

@Injectable({ providedIn: 'root' })
export class CatalogService {
  private http = inject(HttpClient);
  private apiUrl = `http://${window.location.hostname}:3001/api`;

  converter(q: string, destino: string = 'Auto'): Observable<ConversaoResponse> {
    const params = new HttpParams().set('q', q).set('destino', destino);
    return this.http.get<ConversaoResponse>(`${this.apiUrl}/converter`, { params });
  }

  getFabricantes(): Observable<{ id_fabricante: string; nome_fabricante: string }[]> {
    return this.http.get<{ id_fabricante: string; nome_fabricante: string }[]>(
      `${this.apiUrl}/fabricantes`
    );
  }

  getCategorias(): Observable<{
    id_categoria: string;
    categoria_principal: string;
    subcategoria: string;
    atributos_tecnicos_obrigatorios: string;
  }[]> {
    return this.http.get<{
      id_categoria: string;
      categoria_principal: string;
      subcategoria: string;
      atributos_tecnicos_obrigatorios: string;
    }[]>(`${this.apiUrl}/categorias`);
  }

  createProduto(payload: any): Observable<{ produto: Produto; atributos: any[] }> {
    return this.http.post<{ produto: Produto; atributos: any[] }>(
      `${this.apiUrl}/produtos`,
      payload
    );
  }

  createProdutosLote(produtos: any[]): Observable<{
    insertedCount: number;
    insertedAttributesCount: number;
    skippedCount: number;
    skipped: { row: number; reason: string }[];
    produtos: Produto[];
  }> {
    return this.http.post<{
      insertedCount: number;
      insertedAttributesCount: number;
      skippedCount: number;
      skipped: { row: number; reason: string }[];
      produtos: Produto[];
    }>(`${this.apiUrl}/produtos/lote`, { produtos });
  }

  getProdutos(filters: {
    search?: string;
    fabricante?: string;
    categoria?: string;
    page?: number;
    limit?: number;
  } = {}): Observable<{ total: number; page: number; limit: number; items: Produto[] }> {
    let params = new HttpParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        params = params.set(k, String(v));
      }
    });
    return this.http.get<{ total: number; page: number; limit: number; items: Produto[] }>(
      `${this.apiUrl}/produtos`,
      { params }
    );
  }

  compararProdutos(concorrente: string, candidato: string): Observable<ComparacaoResponse> {
    const params = new HttpParams()
      .set('concorrente', concorrente)
      .set('candidato', candidato);
    return this.http.get<ComparacaoResponse>(`${this.apiUrl}/comparar`, { params });
  }
}
