// Coisas que todas as páginas usam: cookies, proteção de formulário, sessão e o topo/rodapé.
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Pool } from 'mariadb';
import { agora, agoraMs, texto } from './tempo.ts';

const NA_NUVEM = !!process.env.VERCEL;
if (NA_NUVEM && !process.env.SEGREDO) throw new Error('Defina a variável SEGREDO.');
const SEGREDO = process.env.SEGREDO || randomBytes(32).toString('hex');
const SESSAO_HORAS = 12;

// Interrompe a página e responde na hora (redirecionar, recusar).
export class Resposta {
    status: number;
    corpo: string;
    destino: string;
    constructor(status: number, corpo = '', destino = '') {
        this.status = status;
        this.corpo = corpo;
        this.destino = destino;
    }
}

export interface Pedido {
    req: IncomingMessage;
    res: ServerResponse;
    pool: Pool;
    metodo: string;
    query: URLSearchParams;
    corpo: URLSearchParams;
    ip: string;
    local: boolean;
    https: boolean;
    cookies: Record<string, string>;
    novosCookies: string[];
    soOlhar: boolean; // visita de demonstração: vê o painel, mas não muda nada
}

export function montarPedido(req: IncomingMessage, res: ServerResponse, pool: Pool, corpo: string): Pedido {
    const url = new URL(req.url || '/', 'http://localhost');
    // Só a Vercel escreve esse cabeçalho; fora dela qualquer um poderia inventar.
    const ip = (NA_NUVEM && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
    const cookies: Record<string, string> = {};
    for (const parte of (req.headers.cookie || '').split(';')) {
        const [k, v = ''] = parte.trim().split('=');
        if (k) cookies[k] = v;
    }
    return {
        req, res, pool, metodo: req.method || 'GET', query: url.searchParams, corpo: new URLSearchParams(corpo), ip,
        local: !NA_NUVEM && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip),
        https: req.headers['x-forwarded-proto'] === 'https', cookies, novosCookies: [], soOlhar: false,
    };
}

function gravarCookie(p: Pedido, nome: string, valor: string, extra = '') {
    p.cookies[nome] = valor;
    p.novosCookies.push(`${nome}=${valor}; Path=/; HttpOnly; SameSite=Lax${p.https ? '; Secure' : ''}${extra}`);
}

// Escapa texto antes de mostrar (evita que alguém injete código na página).
export const e = (t: unknown) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const dinheiro = (v: number) => 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Último valor do campo; recusa caractere nulo e bytes quebrados.
export function bruto(de: URLSearchParams, nome: string): string {
    const v = de.getAll(nome).at(-1) ?? '';
    return v.includes('\0') || v.includes('\uFFFD') ? '' : v;
}
export const campo = (de: URLSearchParams, nome: string) => bruto(de, nome).trim();
// No GET o valor vem do endereço; no POST, do formulário (e o endereço vale como reserva).
export const pedido = (p: Pedido, nome: string) => campo(p.corpo.has(nome) ? p.corpo : p.query, nome);

// Todo formulário leva um código secreto ligado ao cookie; sem ele o envio é recusado (CSRF).
const assinar = (id: string) => createHmac('sha256', SEGREDO).update(id).digest('hex');
export function csrf(p: Pedido): string {
    if (!/^[0-9a-f]{32}$/.test(p.cookies.visita || '')) gravarCookie(p, 'visita', randomBytes(16).toString('hex'));
    return `<input type="hidden" name="csrf" value="${assinar(p.cookies.visita)}">`;
}
const iguais = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export function enviado(p: Pedido): boolean {
    if (p.metodo !== 'POST') return false;
    const id = p.cookies.visita || '';
    if (!id || !iguais(assinar(id), campo(p.corpo, 'csrf'))) throw new Resposta(400, 'Página vencida. Volte e tente de novo.');
    return true;
}

// Senha: scrypt com sal, guardada como "sal:resumo".
const derivar = (senha: string, sal: string) => new Promise<string>((ok, erro) =>
    scrypt(senha, sal, 64, (x, k) => (x ? erro(x) : ok(k.toString('hex')))));
export async function guardarSenha(senha: string) {
    const sal = randomBytes(16).toString('hex');
    return `${sal}:${await derivar(senha, sal)}`;
}
export async function senhaConfere(senha: string, guardado: string) {
    const [sal, resumo = ''] = guardado.split(':');
    return iguais(await derivar(senha, sal), resumo);
}

// A sessão fica no banco: "Sair" derruba de verdade, mesmo que alguém tenha copiado o cookie.
const resumir = (t: string) => createHash('sha256').update(t).digest('hex');
export async function abrirSessao(p: Pedido, barbeiro: number) {
    const chave = randomBytes(32).toString('hex');
    await p.pool.query('DELETE FROM sessoes WHERE expira < ?', [agora()]);
    await p.pool.query('INSERT INTO sessoes VALUES (?, ?, ?)', [resumir(chave), barbeiro, texto(agoraMs() + SESSAO_HORAS * 3600_000)]);
    gravarCookie(p, 'sessao', chave);
    gravarCookie(p, 'visita', randomBytes(16).toString('hex'));
}
export async function fecharSessao(p: Pedido) {
    if (p.cookies.sessao) await p.pool.query('DELETE FROM sessoes WHERE resumo = ?', [resumir(p.cookies.sessao)]);
    gravarCookie(p, 'sessao', '', '; Max-Age=0');
    gravarCookie(p, 'olhar', '', '; Max-Age=0');
}
export const comecarVisita = (p: Pedido) => gravarCookie(p, 'olhar', '1');
export async function barbeiroLogado(p: Pedido): Promise<number> {
    if (p.cookies.sessao) {
        const [s] = await p.pool.query('SELECT barbeiro_id FROM sessoes WHERE resumo = ? AND expira > ?', [resumir(p.cookies.sessao), agora()]);
        if (s) return s.barbeiro_id;
    }
    if (DEMONSTRACAO && p.cookies.olhar === '1') {
        const [b] = await p.pool.query('SELECT id FROM barbeiros ORDER BY id LIMIT 1');
        if (b) {
            p.soOlhar = true;
            // Todas as telas do painel passam por aqui antes de gravar: nenhum envio da visita segue adiante.
            if (p.metodo !== 'GET') throw new Resposta(403, pagina('Só para olhar', '<p>Nada foi alterado. Nesta visita os botões não mudam a agenda.</p><p><a href="painel">Voltar para a agenda</a></p>', p));
            return b.id;
        }
    }
    throw new Resposta(302, '', '/entrar');
}

export const linkWhatsapp = (numero: string, mensagem: string) => `https://wa.me/${numero}?text=${encodeURIComponent(mensagem)}`;
export const endereco = (pagina: string) => (process.env.SITE_URL || (NA_NUVEM ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:8010')).replace(/\/+$/, '') + '/' + pagina;

// Na versão pública do portfólio, ninguém deve deixar dado de verdade.
export const DEMONSTRACAO = NA_NUVEM || process.env.DEMO === '1';
const AVISO = '<p class="aviso">Demonstração de portfólio: não é uma barbearia de verdade. Use nome e número inventados.</p>';
const AVISO_VISITA = '<p class="aviso">Você está vendo a área do barbeiro só para olhar. Os clientes são inventados. <a href="/">Voltar ao site</a></p>';

// Na visita, só os clientes de exemplo (DDD 00, que não existe) aparecem com nome.
export const nomeNaTela = (p: Pedido, nome: string, whatsapp: string) => (p.soOlhar && !whatsapp.startsWith('5500') ? 'Visitante do site' : nome);
export const botaoWhatsapp = (p: Pedido, numero: string, mensagem: string, rotulo: string) => (p.soOlhar
    ? `<span>${e(rotulo)}: desligado na visita</span>`
    : `<a class="botao" target="_blank" rel="noopener" href="${e(linkWhatsapp(numero, mensagem))}">${e(rotulo)}</a>`);

export function pagina(titulo: string, miolo: string, painel?: Pedido): string {
    const menu = painel ? '<nav><a href="painel">Agenda</a><a href="voltar">Hora de voltar</a><a href="relatorio">Ganhos</a>'
        + '<a href="servicos">Serviços</a><a href="horarios">Horários</a><a href="sair">Sair</a></nav>' : '';
    return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">'
        + '<meta name="viewport" content="width=device-width, initial-scale=1">'
        + `<title>${e(titulo)}</title><link rel="stylesheet" href="estilo.css"><script src="efeitos.js"></script></head><body><main>`
        + `${menu}<h1>${e(titulo)}</h1>${DEMONSTRACAO ? (painel?.soOlhar ? AVISO_VISITA : AVISO) : ''}${miolo}</main></body></html>`;
}
