// Testa as regras da agenda num banco separado (barbearia_teste), recriado a cada vez.
import { Recusa, entrarNaFila, filaComVaga, horaDeVoltar, horariosLivres, limparWhatsapp, marcar, proximoDia } from '../src/agenda.ts';
import { diaDaSemana, hoje, somarDias } from '../src/tempo.ts';
import { apagar, confere, falhas, recriar } from './ajuda.ts';

const pool = await recriar('barbearia_teste');
const recusa = async (f: () => Promise<unknown>) => { try { await f(); return false; } catch (x) { return x instanceof Recusa; } };
const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

try {
    await pool.query("INSERT INTO barbeiros (nome,email,senha_hash) VALUES ('Teste','teste@exemplo.test','x')");
    await pool.query("INSERT INTO servicos (nome,duracao_min,preco) VALUES ('Corte',60,30)");
    const dia = somarDias(hoje(), 2);
    await pool.query("INSERT INTO jornadas VALUES (1, ?, '09:00', '12:00')", [diaDaSemana(dia)]);
    const livres = () => horariosLivres(pool, 1, 60, dia);

    confere('acha o próximo dia com vaga', await proximoDia(pool, 1, 60) === dia);
    confere('sem vaga nenhuma, fica hoje', await proximoDia(pool, 1, 600) === hoje());
    confere('recusa DDD que não existe', limparWhatsapp('00900000001') === '' && limparWhatsapp('91900000001') !== '');
    confere('dia vazio oferece 9:00 a 11:00', igual(await livres(), ['09:00', '09:15', '09:30', '09:45', '10:00', '10:15', '10:30', '10:45', '11:00']), await livres());
    const codigo = await marcar(pool, 1, 1, dia, '09:00', 'João', '(91) 90000-0001');
    confere('marcar devolve um código', codigo.length === 32);
    confere('não marca por cima', await recusa(() => marcar(pool, 1, 1, dia, '09:30', 'Ana', '91900000002')));
    confere('começar quando o outro termina pode', (await livres()).includes('10:00'));
    await marcar(pool, 1, 1, dia, '10:00', 'Ana', '91900000002');
    await marcar(pool, 1, 1, dia, '11:00', 'Beto', '91900000003');
    confere('dia cheio não oferece nada', (await livres()).length === 0);
    await entrarNaFila(pool, 1, 1, dia, 'Caio', '91900000004');
    confere('na fila, sem vaga', igual((await filaComVaga(pool, 1, dia))[0].vagas, []));
    await pool.query("UPDATE agendamentos SET situacao='cancelado' WHERE codigo=?", [codigo]);
    confere('cancelou: a fila ganha a vaga das 9:00', igual((await filaComVaga(pool, 1, dia))[0].vagas, ['09:00']));
    await marcar(pool, 1, 1, dia, '09:00', 'Caio', '91900000004');
    confere('quem marcou sai da fila', (await filaComVaga(pool, 1, dia)).length === 0);
    confere('recusa WhatsApp incompleto', await recusa(() => marcar(pool, 1, 1, dia, '09:00', 'Z', '123')));
    confere('recusa dia passado', (await horariosLivres(pool, 1, 60, '2020-01-01')).length === 0);
    await pool.query("UPDATE agendamentos SET situacao='cancelado'");
    await pool.query('INSERT INTO bloqueios (barbeiro_id,inicio,fim) VALUES (1,?,?)', [`${dia} 09:00`, `${dia} 11:00`]);
    confere('período fechado não é oferecido', igual(await livres(), ['11:00']), await livres());
    const velho = `${somarDias(hoje(), -40)} 09:00:00`;
    await pool.query("INSERT INTO agendamentos (cliente_id,barbeiro_id,servico_id,inicio,fim,preco,codigo,situacao) VALUES (1,1,1,?,?,30,REPEAT('a',32),'atendido')", [velho, velho]);
    const voltar = await horaDeVoltar(pool, 1);
    confere('cliente de 40 dias aparece em "hora de voltar"', voltar.length === 1 && voltar[0].dias === 40, JSON.stringify(voltar));
} finally {
    await apagar('barbearia_teste', pool);
}
console.log(falhas ? `${falhas} falha(s)` : 'tudo passou');
process.exitCode = falhas ? 1 : 0;
