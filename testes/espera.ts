// O banco demora a acordar: o visitante vê uma página de espera, e depois o site abre sozinho.
// Usa um "banco" falso na porta 3398, que fica mudo e depois passa a repassar para o banco de teste.
import { spawn } from 'node:child_process';
import { connect, createServer, type Socket } from 'node:net';
import { apagar, confere, falhas, recriar } from './ajuda.ts';

const real = Number(process.env.BD_PORTA || 3307);
const pool = await recriar('barbearia_qa');
let acordado = false;
const abertos = new Set<Socket>();
const falso = createServer((s) => {
    abertos.add(s);
    s.on('error', () => {}).on('close', () => abertos.delete(s));
    if (!acordado) return; // aceita a ligação e não responde nada
    const b = connect(real, '127.0.0.1');
    b.on('error', () => s.destroy());
    s.pipe(b).pipe(s);
}).listen(3398, '127.0.0.1');
const site = spawn(process.execPath, ['src/servidor.ts'], { env: { ...process.env, PORTA: '8036', BD_PORTA: '3398' }, stdio: 'ignore' });
const pedir = async (caminho: string, method = 'GET') => {
    const r = await fetch(`http://127.0.0.1:8036${caminho}`, { method, body: method === 'POST' ? 'a=1' : undefined });
    return { status: r.status, html: await r.text() };
};
try {
    for (let i = 0; i < 50; i++) try { await fetch('http://127.0.0.1:8036/estilo.css'); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    const [um, limite, estranho] = await Promise.all([pedir('/'), pedir('/?espera=10'), pedir('/?espera=%22%3E%3Cb%3E')]);
    confere('banco dormindo: página de espera', um.status === 503 && um.html.includes('url=?espera=1"'), um.status + um.html.slice(0, 200));
    confere('depois de 10 vezes, mostra o erro', limite.status === 500, limite.status);
    confere('valor estranho no endereço não vira código', !estranho.html.includes('"><b>') && estranho.html.includes('espera=1'));
    acordado = true;
    for (const s of abertos) s.destroy();
    const depois = await pedir('/?espera=1');
    confere('banco acordou: o site abre', depois.status === 200, depois.status);
} finally {
    site.kill();
    for (const s of abertos) s.destroy();
    falso.close();
    await apagar('barbearia_qa', pool);
}
console.log(falhas ? `${falhas} falha(s)` : 'tudo passou');
process.exit(falhas ? 1 : 0); // as ligações cortadas de propósito não seguram o teste aberto
