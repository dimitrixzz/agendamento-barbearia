// As regras da agenda. Não mostra nada na tela, por isso dá para testar sozinho.
import { randomBytes } from 'node:crypto';
import type { Pool } from 'mariadb';
import type { Db } from './conexao.ts';
import { agora, agoraMs, dataReal, diaDaSemana, hoje, ms, somarDias, texto } from './tempo.ts';

export const PASSO_MIN = 15;       // horários oferecidos de 15 em 15 minutos
export const DIAS_A_FRENTE = 30;   // até quando o cliente pode marcar
export const MAX_POR_CLIENTE = 3;  // horários futuros por WhatsApp

// Erro com recado para o cliente (diferente de erro do banco).
export class Recusa extends Error {}

export const diaValido = (dia: string) => dataReal(dia) && dia >= hoje() && dia <= somarDias(hoje(), DIAS_A_FRENTE);

// Dois períodos colidem quando um começa antes de o outro terminar, e vice-versa.
export async function horariosLivres(db: Db, barbeiro: number, duracao: number, dia: string): Promise<string[]> {
    if (!diaValido(dia)) return [];
    const [j] = await db.query('SELECT inicio, fim FROM jornadas WHERE barbeiro_id = ? AND dia_semana = ?', [barbeiro, diaDaSemana(dia)]);
    if (!j) return [];
    // Uma consulta só com tudo que ocupa o dia: menos viagens ao banco quando ele está na nuvem.
    const [de, ate] = [`${dia} 00:00:00`, `${somarDias(dia, 1)} 00:00:00`];
    const ocupados: { inicio: string; fim: string }[] = await db.query(
        `SELECT inicio, fim FROM agendamentos WHERE barbeiro_id = ? AND situacao <> 'cancelado' AND inicio < ? AND fim > ?
         UNION ALL
         SELECT inicio, fim FROM bloqueios WHERE barbeiro_id = ? AND inicio < ? AND fim > ?`,
        [barbeiro, ate, de, barbeiro, ate, de]);
    const periodos = ocupados.map((o) => [ms(o.inicio), ms(o.fim)]);
    const livres: string[] = [];
    const fimDoDia = ms(`${dia} ${j.fim}`);
    for (let t = ms(`${dia} ${j.inicio}`); t + duracao * 60_000 <= fimDoDia; t += PASSO_MIN * 60_000) {
        if (t <= agoraMs()) continue;
        if (!periodos.some(([i, f]) => i < t + duracao * 60_000 && f > t)) livres.push(texto(t).slice(11, 16));
    }
    return livres;
}

// Primeiro dia, a partir de hoje, com algum horário livre. Procura só uma semana; se não achar, fica hoje.
export async function proximoDia(db: Db, barbeiro: number, duracao: number): Promise<string> {
    for (let i = 0; i < 7; i++) {
        const dia = somarDias(hoje(), i);
        if ((await horariosLivres(db, barbeiro, duracao, dia)).length) return dia;
    }
    return hoje();
}

// Devolve só os números, com o 55 do Brasil na frente. Vazio se não parecer um celular.
export function limparWhatsapp(t: string): string {
    let n = t.replace(/\D/g, '');
    if (n.length === 11) n = '55' + n;
    return /^55[1-9]{2}\d{9}$/.test(n) ? n : ''; // nenhum DDD do Brasil tem zero
}

// Letras, números e espaços; recusa o que parece link, para ninguém usar o nome como propaganda.
export const nomeValido = (nome: string) => /^\p{L}[\p{L}\p{M}\p{N} .'-]{0,79}$/u.test(nome) && !/\p{L}\.\p{L}{2}/u.test(nome);

// Devolve o id do cliente e deixa a linha dele travada até o fim da transação.
export async function clienteId(db: Db, nome: string, whatsapp: string): Promise<number> {
    const r = await db.query('INSERT INTO clientes (nome, whatsapp) VALUES (?, ?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)', [nome, whatsapp]);
    return r.insertId;
}

// Freio simples: permite até `maximo` ações com a mesma chave dentro de `minutos`.
export async function podeTentar(db: Db, chave: string, maximo: number, minutos: number): Promise<boolean> {
    await db.query('DELETE FROM tentativas WHERE chave = ? AND quando < ?', [chave, texto(agoraMs() - minutos * 60_000)]);
    const [{ total }] = await db.query('SELECT COUNT(*) AS total FROM tentativas WHERE chave = ?', [chave]);
    if (total >= maximo) return false;
    await db.query('INSERT INTO tentativas VALUES (?, ?)', [chave, agora()]);
    return true;
}

// Marca um horário. Devolve o código de cancelamento ou lança Recusa com o motivo.
export async function marcar(pool: Pool, barbeiro: number, servico: number, dia: string, hora: string, nome: string, whatsapp: string): Promise<string> {
    const [s] = await pool.query('SELECT duracao_min, preco FROM servicos WHERE id = ? AND ativo = 1', [servico]);
    const numero = limparWhatsapp(whatsapp);
    if (!s || !nomeValido(nome)) throw new Recusa('Confira o serviço e o nome.');
    if (numero === '') throw new Recusa('Digite o WhatsApp com DDD.');

    const db = await pool.getConnection();
    try {
        // Cada consulta enxerga o que outros pedidos acabaram de gravar.
        await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await db.beginTransaction();
        // Trava este barbeiro: duas pessoas não conseguem pegar o mesmo horário ao mesmo tempo.
        await db.query('SELECT id FROM barbeiros WHERE id = ? FOR UPDATE', [barbeiro]);
        if (!(await horariosLivres(db, barbeiro, s.duracao_min, dia)).includes(hora)) {
            throw new Recusa('Esse horário acabou de ser ocupado. Escolha outro.');
        }
        const cliente = await clienteId(db, nome, numero);
        const [{ futuros }] = await db.query("SELECT COUNT(*) AS futuros FROM agendamentos WHERE cliente_id = ? AND situacao = 'marcado' AND inicio > ?", [cliente, agora()]);
        if (futuros >= MAX_POR_CLIENTE) throw new Recusa('Você já tem o máximo de horários marcados.');

        const inicio = ms(`${dia} ${hora}`);
        const codigo = randomBytes(16).toString('hex');
        await db.query(`INSERT INTO agendamentos (cliente_id, nome, barbeiro_id, servico_id, inicio, fim, preco, codigo)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [cliente, nome, barbeiro, servico, texto(inicio), texto(inicio + s.duracao_min * 60_000), s.preco, codigo]);
        await db.query('DELETE FROM fila_espera WHERE cliente_id = ? AND barbeiro_id = ? AND dia = ?', [cliente, barbeiro, dia]);
        await db.commit();
        return codigo;
    } catch (erro) {
        await db.rollback();
        throw erro;
    } finally {
        await db.release();
    }
}

export async function entrarNaFila(db: Db, barbeiro: number, servico: number, dia: string, nome: string, whatsapp: string): Promise<void> {
    const numero = limparWhatsapp(whatsapp);
    if (!diaValido(dia) || !nomeValido(nome) || numero === '') throw new Recusa('Confira o dia, o nome e o WhatsApp com DDD.');
    const [existe] = await db.query('SELECT 1 AS ok FROM servicos s, jornadas j WHERE s.id = ? AND s.ativo = 1 AND j.barbeiro_id = ? AND j.dia_semana = ?',
        [servico, barbeiro, diaDaSemana(dia)]);
    if (!existe) throw new Recusa('A barbearia não atende nesse dia.');
    const cliente = await clienteId(db, nome, numero);
    const [{ outras }] = await db.query('SELECT COUNT(*) AS outras FROM fila_espera WHERE cliente_id = ? AND dia >= ? AND NOT (barbeiro_id = ? AND dia = ?)',
        [cliente, hoje(), barbeiro, dia]);
    if (outras >= MAX_POR_CLIENTE) throw new Recusa('Você já está em muitas filas.');
    await db.query(`INSERT INTO fila_espera (cliente_id, nome, barbeiro_id, servico_id, dia, criado_em) VALUES (?, ?, ?, ?, ?, ?)
                    ON DUPLICATE KEY UPDATE servico_id = VALUES(servico_id), nome = VALUES(nome)`, [cliente, nome, barbeiro, servico, dia, agora()]);
}

// Quem está esperando neste dia e agora cabe em algum horário, por ordem de chegada.
export async function filaComVaga(db: Db, barbeiro: number, dia: string) {
    const fila: { nome: string; whatsapp: string; servico: string; duracao_min: number; vagas?: string[] }[] = await db.query(
        `SELECT f.nome, c.whatsapp, s.nome AS servico, s.duracao_min FROM fila_espera f
         JOIN clientes c ON c.id = f.cliente_id JOIN servicos s ON s.id = f.servico_id
         WHERE f.barbeiro_id = ? AND f.dia = ? ORDER BY f.criado_em, f.id`, [barbeiro, dia]);
    for (const p of fila) p.vagas = await horariosLivres(db, barbeiro, p.duracao_min, dia);
    return fila as (typeof fila[number] & { vagas: string[] })[];
}

// Clientes que passaram do próprio intervalo entre cortes (30 dias se só vieram uma vez).
export async function horaDeVoltar(db: Db, barbeiro: number) {
    const linhas: any[] = await db.query(
        `SELECT c.id, MAX(a.nome) AS nome, c.whatsapp, COUNT(DISTINCT DATE(a.inicio)) AS visitas,
                DATE(MIN(a.inicio)) AS primeira, DATE(MAX(a.inicio)) AS ultima
         FROM agendamentos a JOIN clientes c ON c.id = a.cliente_id
         WHERE a.barbeiro_id = ? AND a.situacao = 'atendido'
           AND NOT EXISTS (SELECT 1 FROM agendamentos f WHERE f.cliente_id = c.id AND f.situacao = 'marcado' AND f.inicio > ?)
           AND NOT EXISTS (SELECT 1 FROM agendamentos o WHERE o.cliente_id = c.id AND o.barbeiro_id <> ?
                 AND o.situacao = 'atendido' AND o.inicio > (SELECT MAX(m.inicio) FROM agendamentos m
                     WHERE m.cliente_id = c.id AND m.barbeiro_id = ? AND m.situacao = 'atendido'))
         GROUP BY c.id, c.whatsapp`, [barbeiro, agora(), barbeiro, barbeiro]);
    return linhas.map((l) => {
        const entre = (ms(l.ultima) - ms(l.primeira)) / 86_400_000;
        const intervalo = l.visitas > 1 && entre > 0 ? Math.max(7, Math.round(entre / (l.visitas - 1))) : 30;
        const dias = Math.round((ms(hoje()) - ms(l.ultima)) / 86_400_000);
        return { nome: l.nome as string, whatsapp: l.whatsapp as string, intervalo, dias };
    }).filter((l) => l.dias >= l.intervalo).sort((a, b) => (b.dias - b.intervalo) - (a.dias - a.intervalo));
}
