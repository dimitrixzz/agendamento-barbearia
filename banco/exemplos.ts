// Preenche a demonstração com dados inventados. Só roda se a agenda ainda estiver vazia.
import { randomBytes } from 'node:crypto';
import { criarPool } from '../src/conexao.ts';
import { diaDaSemana, hoje, ms, somarDias, texto } from '../src/tempo.ts';

const BARBEIRO = 1;
const SERVICOS: [string, number, number][] = [
    ['Corte masculino', 45, 35], ['Barba completa', 30, 25], ['Corte e barba', 75, 55], ['Corte infantil', 30, 30],
    ['Degradê navalhado', 60, 45], ['Pezinho', 15, 15], ['Sobrancelha', 15, 12], ['Hidratação capilar', 30, 40],
];
// 0 = domingo. Abre todos os dias, para quem visita a demonstração sempre achar horário.
const JORNADA: [number, string, string][] = [
    [0, '09:00', '14:00'], [1, '09:00', '19:00'], [2, '09:00', '19:00'], [3, '09:00', '19:00'],
    [4, '09:00', '19:00'], [5, '09:00', '20:00'], [6, '08:00', '18:00'],
];
const CLIENTES = [
    'Rafael Exemplo', 'Bruno Modelo', 'Caio Teste', 'Diego Exemplo', 'Eduardo Modelo', 'Felipe Teste', 'Gustavo Exemplo', 'Henrique Modelo',
    'Igor Teste', 'João Exemplo', 'Lucas Modelo', 'Mateus Teste', 'Natan Exemplo', 'Otávio Modelo', 'Paulo Teste', 'Renan Exemplo',
    'Samuel Modelo', 'Tiago Teste', 'Vitor Exemplo', 'Wesley Modelo',
];
const COM_RETORNO = 14; // estes têm horário futuro; os outros aparecem em "Hora de voltar"

const pool = criarPool();
const db = await pool.getConnection();
try {
    await db.beginTransaction();
    const [dono] = await db.query('SELECT id FROM barbeiros WHERE id = ? FOR UPDATE', [BARBEIRO]);
    if (!dono) throw new Error('Crie a conta do barbeiro primeiro.');
    for (const tabela of ['servicos', 'jornadas', 'clientes', 'agendamentos']) {
        const [{ n }] = await db.query(`SELECT COUNT(*) AS n FROM ${tabela}`);
        if (n) throw new Error(`Já existem dados em ${tabela}. Nada foi alterado.`);
    }
    const servicos: number[] = [];
    for (const s of SERVICOS) servicos.push((await db.query('INSERT INTO servicos (nome, duracao_min, preco) VALUES (?, ?, ?)', s)).insertId);
    for (const j of JORNADA) await db.query('INSERT INTO jornadas VALUES (?, ?, ?, ?)', [BARBEIRO, ...j]);

    const ocupados: [number, number][] = [];
    const linhas: unknown[][] = [];
    // Procura o primeiro espaço livre do dia a partir de uma hora sugerida.
    const reservar = (cliente: number, nome: string, i: number, dia: string, situacao: string) => {
        const s = i % SERVICOS.length;
        const [, duracao, preco] = SERVICOS[s];
        const [, de, ate] = JORNADA[diaDaSemana(dia)];
        const [abre, fecha] = [ms(`${dia} ${de}`), ms(`${dia} ${ate}`)];
        for (let t = abre + (i * 7 % 10) * 30 * 60_000; t + duracao * 60_000 <= fecha; t += 15 * 60_000) {
            const fim = t + duracao * 60_000;
            if (ocupados.some(([a, b]) => a < fim && b > t)) continue;
            ocupados.push([t, fim]);
            linhas.push([cliente, nome, BARBEIRO, servicos[s], texto(t), texto(fim), preco, randomBytes(16).toString('hex'), situacao]);
            return;
        }
    };
    for (const [i, nome] of CLIENTES.entries()) {
        // DDD 00 não existe: os botões de WhatsApp nunca chamam uma pessoa de verdade.
        const cliente = (await db.query('INSERT INTO clientes (nome, whatsapp) VALUES (?, ?)', [nome, `55009${String(i + 1).padStart(8, '0')}`])).insertId;
        const volta = i < COM_RETORNO;
        const intervalo = 14 + (i % 4) * 5;
        const ultima = volta ? 1 + i : intervalo + 3 + i;
        for (let v = 0; v < 4; v++) reservar(cliente, nome, i + v, somarDias(hoje(), -(ultima + v * intervalo)), 'atendido');
        if (i % 5 === 0) reservar(cliente, nome, i + 5, somarDias(hoje(), -(ultima + 6)), 'cancelado');
        if (volta) {
            reservar(cliente, nome, i + 2, somarDias(hoje(), 1 + (i % 7)), 'marcado');
            reservar(cliente, nome, i + 4, somarDias(hoje(), 8 + i), 'marcado');
        }
    }
    await db.batch(`INSERT INTO agendamentos (cliente_id, nome, barbeiro_id, servico_id, inicio, fim, preco, codigo, situacao)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, linhas);
    await db.commit();
    console.log(`Pronto: ${SERVICOS.length} serviços, ${JORNADA.length} dias, ${CLIENTES.length} clientes e ${linhas.length} agendamentos.`);
} catch (x) {
    await db.rollback();
    throw x;
} finally {
    await db.release();
    await pool.end();
}
