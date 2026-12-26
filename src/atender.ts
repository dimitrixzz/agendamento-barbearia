// Recebe o pedido, escolhe a tela e responde. Usado no computador e na Vercel.
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { criarPool } from './conexao.ts';
import { rotas } from './paginas.ts';
import { Resposta, montarPedido, pagina } from './web.ts';

const pool = criarPool();
const arquivos: Record<string, string> = { '/estilo.css': 'text/css', '/efeitos.js': 'text/javascript' };

async function lerCorpo(req: IncomingMessage): Promise<string> {
    // A Vercel pode entregar o formulário já lido.
    const pronto = (req as IncomingMessage & { body?: unknown }).body;
    if (typeof pronto === 'string') return pronto;
    if (Buffer.isBuffer(pronto)) return pronto.toString();
    if (pronto && typeof pronto === 'object') return new URLSearchParams(pronto as Record<string, string>).toString();
    const partes: Buffer[] = [];
    let tamanho = 0;
    for await (const parte of req) {
        tamanho += parte.length;
        if (tamanho > 300_000) throw new Resposta(413, 'Pedido grande demais.');
        partes.push(parte);
    }
    return Buffer.concat(partes).toString();
}

export async function atender(req: IncomingMessage, res: ServerResponse) {
    // Visitante nunca vê detalhes técnicos; o erro vai para o registro do servidor.
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const responder = (status: number, corpo: string, tipo = 'text/html') => {
        if (status === 413) res.setHeader('Connection', 'close'); // o resto do pedido é descartado
        res.writeHead(status, { 'Content-Type': `${tipo}; charset=utf-8` });
        res.end(corpo);
    };
    try {
        const caminho = new URL(req.url || '/', 'http://localhost').pathname;
        if (arquivos[caminho]) {
            return responder(200, await readFile(new URL('../public' + caminho, import.meta.url), 'utf8'), arquivos[caminho]);
        }
        const rota = Object.hasOwn(rotas, caminho) ? rotas[caminho] : undefined;
        if (!rota) return responder(404, pagina('Página não encontrada', '<p><a href="/">Voltar ao começo</a></p>'));
        const p = montarPedido(req, res, pool, req.method === 'POST' ? await lerCorpo(req) : '');
        res.setHeader('Cache-Control', 'no-store');
        try {
            const html = await rota(p);
            res.setHeader('Set-Cookie', p.novosCookies);
            responder(200, html);
        } catch (x) {
            if (!(x instanceof Resposta)) throw x;
            res.setHeader('Set-Cookie', p.novosCookies);
            if (x.destino) res.setHeader('Location', x.destino);
            responder(x.status, x.corpo);
        }
    } catch (x) {
        if (x instanceof Resposta) return responder(x.status, x.corpo);
        console.error(x);
        responder(500, '<meta charset="utf-8"><p>Algo deu errado. Tente de novo em instantes.</p>');
    }
}

export const fechar = () => pool.end();
