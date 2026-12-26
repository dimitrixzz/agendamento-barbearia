// Testes de ataque: concorrência real (5 servidores nas portas 8031-8035), entradas
// malformadas e casos de borda. Usa só o banco barbearia_qa e apaga no fim.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { clienteId, diaValido, entrarNaFila, filaComVaga, horariosLivres, marcar } from '../src/agenda.ts';
import { agora, hoje, somarDias } from '../src/tempo.ts';
import { guardarSenha } from '../src/web.ts';
import { apagar, confere, falhas, recriar } from './ajuda.ts';

const dia = somarDias(hoje(), 2);
const PORTAS = [8031, 8032, 8033, 8034, 8035];
const ocupada = (porta: number) => new Promise<boolean>((ok) => {
    const s = connect(porta, '127.0.0.1', () => { s.destroy(); ok(true); });
    s.on('error', () => ok(false));
});
for (const porta of PORTAS) if (await ocupada(porta)) throw new Error(`porta ${porta} ocupada`);

let pool = await recriar('barbearia_qa');
async function povoar() {
    const hash = await guardarSenha('senha-de-teste');
    for (const b of [1, 2]) {
        await pool.query('INSERT INTO barbeiros (nome,email,senha_hash) VALUES (?,?,?)', [`B${b}`, `b${b}@exemplo.test`, hash]);
        for (let d = 0; d < 7; d++) await pool.query("INSERT INTO jornadas VALUES (?,?,'09:00','18:00')", [b, d]);
    }
    await pool.query("INSERT INTO servicos (nome,duracao_min,preco) VALUES ('Corte',60,30)");
}
async function zerar() { await pool.end(); pool = await recriar('barbearia_qa'); await povoar(); }
await povoar();

const servidores = PORTAS.map((porta) => spawn(process.execPath, ['src/servidor.ts'],
    { env: { ...process.env, PORTA: String(porta), DEMO: porta === 8035 ? '1' : '' }, stdio: ['ignore', 'ignore', 'inherit'] }));

// Um "navegador": cookies próprios, preso a um dos servidores.
interface Resp { status: number; html: string; destino: string }
function navegador(porta: number) {
    const cookies = new Map<string, string>();
    async function pedir(caminho: string, post?: Record<string, unknown> | string): Promise<Resp> {
        const corpo = typeof post === 'string' ? post : post && new URLSearchParams(Object.entries(post).map(([k, v]) => [k, String(v)])).toString();
        const r = await fetch(`http://127.0.0.1:${porta}${caminho}`, {
            method: post === undefined ? 'GET' : 'POST', body: corpo, redirect: 'manual',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
        });
        for (const c of r.headers.getSetCookie()) {
            const [k, v] = c.split(';')[0].split('=');
            cookies.set(k, v);
        }
        return { status: r.status, html: await r.text(), destino: r.headers.get('location') || '' };
    }
    const token = async (caminho: string) => (await pedir(caminho)).html.match(/name="csrf" value="([0-9a-f]+)"/)?.[1] || '';
    return { pedir, token, cookies };
}
const quebrou = (r: Resp) => (r.status >= 500 ? `HTTP ${r.status}` : '');
const limpo = (nome: string, r: Resp) => confere(nome, !quebrou(r), quebrou(r));
const contar = async (onde = '1', tabela = 'agendamentos') => (await pool.query(`SELECT COUNT(*) AS n FROM ${tabela} WHERE ${onde}`))[0].n as number;
const limpar = async () => { await pool.query('DELETE FROM agendamentos'); await pool.query('DELETE FROM tentativas'); };

try {
    for (const porta of PORTAS) for (let i = 0; !await ocupada(porta); i++) {
        if (i > 100) throw new Error('servidor não subiu');
        await new Promise((ok) => setTimeout(ok, 100));
    }
    const pagCliente = `/?servico=1&barbeiro=1&dia=${dia}`;

    console.log('== Concorrência ==');
    const navs = PORTAS.map(navegador);
    const tk = await Promise.all(navs.map((n) => n.token(pagCliente)));
    const reservar = (i: number, extra: Record<string, unknown> = {}) => navs[i].pedir('/',
        { csrf: tk[i], servico: 1, barbeiro: 1, dia, hora: '09:00', nome: `C${i}`, whatsapp: `9190000001${i}`, ...extra });
    const cinco = [0, 1, 2, 3, 4];

    let pior = 0; const quebras = new Set<string>();
    for (let v = 0; v < 20; v++) {
        await limpar();
        for (const r of await Promise.all(cinco.map((i) => reservar(i)))) if (quebrou(r)) quebras.add(quebrou(r));
        pior = Math.max(pior, await contar());
    }
    confere('5 clientes, mesmo horário, 20 rodadas: só 1 marca', pior === 1 && !quebras.size, `máximo ${pior}; ${[...quebras]}`);

    pior = 0;
    for (let v = 0; v < 20; v++) {
        await limpar();
        await Promise.all(cinco.map((i) => reservar(i, { hora: ['09:00', '09:15', '09:30', '09:45', '09:00'][i] })));
        pior = Math.max(pior, await contar());
    }
    confere('5 clientes, horários sobrepostos: só 1 marca', pior === 1, `máximo ${pior}`);

    let erros = 0;
    for (let v = 0; v < 40; v++) {
        await limpar(); await pool.query('DELETE FROM clientes');
        const rs = await Promise.all([reservar(0, { barbeiro: 1, whatsapp: '91911111111' }), reservar(1, { barbeiro: 2, whatsapp: '91911111111' })]);
        erros += rs.filter((r) => quebrou(r)).length;
    }
    confere('mesmo WhatsApp novo em 2 barbeiros ao mesmo tempo (40 rodadas)', erros === 0, `${erros} respostas com erro`);

    pior = 0;
    for (let v = 0; v < 20; v++) {
        await limpar();
        const c = await clienteId(pool, 'Lim', '5591922222222');
        for (const h of [13, 15]) await pool.query('INSERT INTO agendamentos (cliente_id,barbeiro_id,servico_id,inicio,fim,preco,codigo) VALUES (?,1,1,?,?,30,?)',
            [c, `${dia} ${h}:00`, `${dia} ${h + 1}:00`, randomBytes(16).toString('hex')]);
        await Promise.all([reservar(0, { barbeiro: 1, whatsapp: '91922222222' }), reservar(1, { barbeiro: 2, whatsapp: '91922222222' })]);
        pior = Math.max(pior, await contar());
    }
    confere('limite de 3 por cliente vale com pedidos simultâneos', pior <= 3, `cliente ficou com ${pior} horários futuros`);

    const semBarbeiro = async () => {
        const db = await pool.getConnection();
        await db.query('SET FOREIGN_KEY_CHECKS=0'); await db.query('DELETE FROM barbeiros'); await db.query('SET FOREIGN_KEY_CHECKS=1');
        await db.release();
    };
    pior = 0;
    for (let v = 0; v < 5; v++) {
        await semBarbeiro();
        const donos = await Promise.all(PORTAS.map(async (porta, i) => {
            const n = navegador(porta);
            return { n, i, t: await n.token('/entrar') };
        }));
        await Promise.all(donos.map(({ n, i, t }) => n.pedir('/entrar', { csrf: t, nome: `N${i}`, email: `n${i}@exemplo.test`, senha: 'senha-de-teste' })));
        pior = Math.max(pior, await contar('1', 'barbeiros'));
    }
    confere('primeiro acesso: só uma conta de barbeiro é criada', pior === 1, `${pior} contas`);

    console.log('== Entradas malformadas (cliente) ==');
    await zerar();
    const n = navegador(8031);
    const t = await n.token(pagCliente);
    const base: Record<string, unknown> = { csrf: t, servico: 1, barbeiro: 1, dia, hora: '09:00', nome: 'Zé', whatsapp: '91933333333' };
    limpo('GET com campos em formato de lista', await n.pedir('/?servico[]=1&barbeiro[]=1&dia[]=x'));
    limpo('dia inexistente 30 de fevereiro', await n.pedir('/?servico=1&barbeiro=1&dia=2027-02-30'));
    limpo('dia gigante (7000 letras)', await n.pedir('/?servico=1&barbeiro=1&dia=' + '9'.repeat(7000)));
    limpo('dia com byte nulo', await n.pedir('/?servico=1&barbeiro=1&dia=2026%00-01-01'));
    limpo('número de barbeiro absurdo', await n.pedir(`/?servico=1&barbeiro=${'9'.repeat(400)}&dia=${dia}`));
    limpo('POST de 100 mil letras no nome', await n.pedir('/', { ...base, nome: 'a'.repeat(100_000) }));
    confere('pedido enorme é recusado', (await n.pedir('/', 'x='.padEnd(400_000, 'a'))).status === 413);
    limpo('nome com UTF-8 inválido', await n.pedir('/', new URLSearchParams(base as any).toString().replace('nome=Z%C3%A9', 'nome=Jo%FF%FE')));
    limpo('fila: barbeiro inexistente', await n.pedir('/', { ...base, acao: 'fila', barbeiro: 999 }));
    limpo('fila: serviço inexistente', await n.pedir('/', { ...base, acao: 'fila', servico: 999 }));
    for (const hora of ['25:00', '08:45', '17:15', '18:00', '09:01', '9:00', '']) await n.pedir('/', { ...base, hora });
    confere('horas fora da grade/jornada são recusadas', await contar() === 0);
    limpo('cancelar com c[]', await n.pedir('/cancelar?c[]=1'));
    limpo('cancelar com bytes inválidos', await n.pedir('/cancelar?c=%ff%fe'));
    const errado = await n.pedir('/', { ...base, csrf: 'errado' });
    confere('CSRF errado é recusado', errado.status === 400 && await contar() === 0);
    confere('formulário sem o cookie é recusado', (await navegador(8031).pedir('/', base)).status === 400);
    confere('robô que preenche o campo escondido é barrado', (await n.pedir('/', { ...base, site: 'http://x' })).html.includes('Não foi possível') && await contar() === 0);
    const xss = await n.pedir(`/?dia=${encodeURIComponent('"><script>alert(1)</script>')}`);
    confere('texto do endereço não vira código na página', !xss.html.includes('<script>alert'));
    for (const caminho of ['/../src/web.ts', '/%2e%2e/package.json', '/__proto__', '/constructor', '/banco/esquema.sql']) {
        confere(`não entrega ${caminho}`, (await n.pedir(caminho)).status === 404);
    }

    console.log('== Regras: bordas, bloqueios, cancelados, fila ==');
    let l = await horariosLivres(pool, 1, 60, dia);
    confere('primeiro 09:00 e último 17:00', l[0] === '09:00' && l.at(-1) === '17:00', l);
    await pool.query('INSERT INTO bloqueios (barbeiro_id,inicio,fim) VALUES (1,?,?)', [`${dia} 12:00`, `${dia} 13:00`]);
    l = await horariosLivres(pool, 1, 60, dia);
    confere('bloqueio: 11:00 e 13:00 pode, 11:15 a 12:45 não', l.includes('11:00') && l.includes('13:00') && !['11:15', '12:00', '12:45'].some((h) => l.includes(h)));
    confere('dia +30 aceito, +31 recusado', diaValido(somarDias(hoje(), 30)) && !diaValido(somarDias(hoje(), 31)));
    const cod = await marcar(pool, 1, 1, dia, '09:00', 'Um', '91944444441');
    const c2 = navegador(8032), t2 = await c2.token(`/cancelar?c=${cod}`);
    limpo('cancelar pelo link', await c2.pedir('/cancelar', { csrf: t2, c: cod }));
    confere('cancelado libera a vaga', (await horariosLivres(pool, 1, 60, dia)).includes('09:00'));
    await c2.pedir('/cancelar', { csrf: t2, c: cod });
    confere('cancelar 2x não muda nada', await contar("situacao='cancelado'") === 1);
    await entrarNaFila(pool, 1, 1, dia, 'Fila', '91944444442');
    await entrarNaFila(pool, 1, 1, dia, 'Fila', '91944444442');
    confere('entrar 2x na fila não duplica', (await filaComVaga(pool, 1, dia)).length === 1);
    for (let i = 0; i < 10; i++) await entrarNaFila(pool, 1, 1, somarDias(hoje(), i), 'Spam', '91944444443').catch(() => {});
    const q = await contar("cliente_id=(SELECT id FROM clientes WHERE whatsapp='5591944444443')", 'fila_espera');
    confere('fila tem limite por cliente', q <= 3, `${q} entradas`);
    await marcar(pool, 1, 1, dia, '14:00', 'Nome Falso', '91944444445');
    const cod2 = await marcar(pool, 1, 1, dia, '15:00', 'Nome Certo', '91944444445');
    confere('painel mostra o nome digitado nesta marcação', (await pool.query('SELECT nome FROM agendamentos WHERE codigo=?', [cod2]))[0].nome === 'Nome Certo');

    console.log('== Painel do barbeiro ==');
    for (const caminho of ['/painel', '/horarios', '/servicos', '/voltar', '/relatorio']) {
        const r = await navegador(8033).pedir(caminho);
        confere(`${caminho} sem login manda entrar`, r.status === 302 && r.destino === '/entrar');
    }
    const forjado = navegador(8033); forjado.cookies.set('sessao', 'a'.repeat(64));
    confere('cookie de sessão inventado não entra', (await forjado.pedir('/painel')).status === 302);
    const p = navegador(8033);
    await p.pedir('/entrar', { csrf: await p.token('/entrar'), email: 'b1@exemplo.test', senha: 'senha-de-teste' });
    const tp = await p.token('/horarios');
    confere('login', tp !== '' && !!p.cookies.get('sessao'));
    for (const caminho of ['/painel', '/horarios', '/servicos', '/voltar', '/relatorio']) limpo(`abre ${caminho}`, await p.pedir(caminho));
    limpo('painel: dia=abc', await p.pedir('/painel?dia=abc'));
    limpo('painel: dia=2027-02-30', await p.pedir('/painel?dia=2027-02-30'));
    limpo('bloqueio com texto qualquer', await p.pedir('/horarios', { csrf: tp, acao: 'bloqueio', de: 'abc', ate: '@999999999999' }));
    await p.pedir('/servicos', { csrf: tp, nome: 'Quase de graça', duracao: 30, preco: '0.001' });
    confere('não salva serviço com preço R$ 0,00', await contar('preco = 0', 'servicos') === 0);
    await p.pedir('/servicos', { csrf: tp, nome: '<b>x</b>', duracao: 30, preco: 10 });
    confere('nome de serviço não vira código na página', !(await p.pedir('/servicos')).html.includes('<b>x</b>'));
    const fechado = await p.pedir('/horarios', { csrf: tp, acao: 'bloqueio', de: `${dia}T14:00`, ate: `${dia}T16:00` });
    confere('bloquear por cima de cliente marcado avisa o barbeiro', fechado.html.includes('Atenção: há 2'));
    const form: Record<string, unknown> = { csrf: tp };
    for (let d = 0; d < 7; d++) Object.assign(form, { [`de${d}`]: '14:00', [`ate${d}`]: '00:00' });
    const h = await p.pedir('/horarios', form);
    const j = await contar('barbeiro_id=1', 'jornadas');
    confere('jornada até 00:00 é recusada sem apagar os dias', j === 7 && !h.html.includes('Horários salvos'), `ficaram ${j} de 7`);
    const [{ id }] = await pool.query("SELECT id FROM agendamentos WHERE situacao='marcado' LIMIT 1");
    await p.pedir('/painel', { csrf: tp, id, situacao: 'atendido' });
    confere('não dá para marcar "atendido" antes da hora', await contar(`situacao='atendido' AND inicio > '${agora()}'`) === 0);
    const copiado = navegador(8034); copiado.cookies.set('sessao', p.cookies.get('sessao')!);
    await p.pedir('/sair');
    confere('depois de Sair, o cookie copiado não vale', (await copiado.pedir('/painel')).status === 302);

    console.log('== Visita de demonstração ==');
    confere('fora da demonstração a visita não existe', (await navegador(8033).pedir('/demonstracao')).status === 404);
    const falso = navegador(8033); falso.cookies.set('olhar', '1');
    confere('cookie de visita não vale fora da demonstração', (await falso.pedir('/painel')).status === 302);
    await pool.query('DELETE FROM bloqueios');
    await marcar(pool, 1, 1, dia, '16:00', 'Nome Secreto', '91944444449');
    const v = navegador(8035);
    confere('a visita abre a agenda do dia', (await v.pedir('/demonstracao?dia=' + dia)).destino === '/painel?dia=' + dia);
    for (const caminho of ['/painel', '/horarios', '/servicos', '/voltar', '/relatorio']) confere(`visita abre ${caminho}`, (await v.pedir(caminho)).status === 200);
    const visto = (await v.pedir('/painel?dia=' + dia)).html;
    confere('visita não mostra nome nem número de visitante', visto.includes('Visitante do site') && !visto.includes('Nome Secreto') && !visto.includes('wa.me'));
    const tv = await v.token('/horarios');
    const foto = async () => JSON.stringify([await pool.query('SELECT * FROM agendamentos'), await pool.query('SELECT * FROM jornadas'), await pool.query('SELECT * FROM servicos'), await pool.query('SELECT * FROM bloqueios')]);
    const antes = await foto();
    const [{ id: alvo }] = await pool.query("SELECT id FROM agendamentos WHERE situacao='marcado' LIMIT 1");
    const envios: [string, Record<string, unknown>][] = [
        ['/painel', { id: alvo, situacao: 'cancelado' }], ['/servicos', { remover: 1 }], ['/servicos', { nome: 'X', duracao: 30, preco: 10 }],
        ['/horarios', { de1: '10:00', ate1: '11:00' }], ['/horarios', { acao: 'bloqueio', de: `${dia}T10:00`, ate: `${dia}T11:00` }], ['/voltar', {}], ['/relatorio', {}],
    ];
    let recusados = 0;
    for (const [caminho, dados] of envios) if ((await v.pedir(caminho, { csrf: tv, ...dados })).status === 403) recusados++;
    confere('visita não consegue mudar nada', recusados === envios.length && await foto() === antes, `${recusados} de ${envios.length} recusados`);
    await v.pedir('/sair');
    confere('sair termina a visita', (await v.pedir('/painel')).status === 302);

    const intruso = navegador(8035), ti = await intruso.token('/entrar');
    await pool.query('DELETE FROM tentativas');
    let barrado = false;
    for (let i = 0; i < 9; i++) barrado = (await intruso.pedir('/entrar', { csrf: ti, email: 'b1@exemplo.test', senha: 'errada' + i })).html.includes('Muitas tentativas');
    confere('adivinhar senha trava na 9ª tentativa', barrado);

    await semBarbeiro();
    const novo = navegador(8034), tn = await novo.token('/entrar');
    limpo('cadastro com nome de 200 letras', await novo.pedir('/entrar', { csrf: tn, nome: 'n'.repeat(200), email: 'x@exemplo.test', senha: 'senha-de-teste' }));
    limpo('senha com byte nulo', await novo.pedir('/entrar', { csrf: tn, nome: 'n', email: 'y@exemplo.test', senha: 'abcdefgh\0ij' }));
    confere('nenhuma conta ruim foi criada', await contar('1', 'barbeiros') === 0);
} finally {
    for (const s of servidores) s.kill();
    await apagar('barbearia_qa', pool);
}
console.log(falhas ? `${falhas} falha(s)` : 'tudo passou');
process.exitCode = falhas ? 1 : 0;
