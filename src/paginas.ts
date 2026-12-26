// As telas. Cada função devolve o HTML pronto.
import { DIAS_A_FRENTE, Recusa, diaValido, entrarNaFila, filaComVaga, horaDeVoltar, horariosLivres, marcar, nomeValido, podeTentar, proximoDia } from './agenda.ts';
import { agora, agoraMs, completa, curta, dataReal, hoje, ms, somarDias, texto } from './tempo.ts';
import { DEMONSTRACAO, Resposta, abrirSessao, barbeiroLogado, botaoWhatsapp, bruto, campo, comecarVisita, csrf, dinheiro, e, endereco, enviado, fecharSessao, guardarSenha, nomeNaTela, pagina, pedido, senhaConfere } from './web.ts';
import type { Pedido } from './web.ts';

// Só aceita número inteiro de tamanho normal; o resto vira 0.
const inteiro = (t: string) => (/^\d{1,9}$/.test(t) ? Number(t) : 0);

// Convite para conhecer o outro lado do sistema; só existe na demonstração.
const convite = (dia = '') => (DEMONSTRACAO
    ? `<p class="visita"><a href="demonstracao${dia ? '?dia=' + e(dia) : ''}">Ver como barbeiro</a><span>Agenda, ganhos e clientes, só para olhar.</span></p>` : '');

async function inicio(p: Pedido): Promise<string> {
    const titulo = 'Agende seu horário';
    const servico = inteiro(pedido(p, 'servico'));
    const barbeiro = inteiro(pedido(p, 'barbeiro'));
    let dia = pedido(p, 'dia');
    const semDia = !diaValido(dia);
    if (semDia) dia = hoje();
    let erro = '', codigo = '', naFila = '';

    if (enviado(p)) {
        try {
            // Armadilha: gente não vê o campo "site"; robô costuma preencher.
            if (campo(p.corpo, 'site') !== '') throw new Recusa('Não foi possível concluir o pedido.');
            if (!await podeTentar(p.pool, 'pedido:' + p.ip, 30, 60)) throw new Recusa('Muitos pedidos seguidos. Tente de novo mais tarde.');
            if (campo(p.corpo, 'acao') === 'fila') {
                await entrarNaFila(p.pool, barbeiro, servico, dia, campo(p.corpo, 'nome'), campo(p.corpo, 'whatsapp'));
                naFila = 'Você entrou na fila. Se alguém cancelar, a barbearia chama no seu WhatsApp.';
            } else {
                codigo = await marcar(p.pool, barbeiro, servico, dia, campo(p.corpo, 'hora'), campo(p.corpo, 'nome'), campo(p.corpo, 'whatsapp'));
            }
        } catch (x) {
            if (!(x instanceof Recusa)) throw x;
            erro = x.message;
        }
    }
    const servicos: any[] = await p.pool.query('SELECT * FROM servicos WHERE ativo = 1 ORDER BY nome');
    const barbeiros: any[] = await p.pool.query('SELECT id, nome FROM barbeiros ORDER BY nome');

    let h = erro ? `<p class="aviso">${e(erro)}</p>` : '';
    if (codigo) {
        const link = 'cancelar?c=' + codigo;
        return pagina(titulo, `${h}<p class="ok">Marcado para ${curta(dia)} às ${e(campo(p.corpo, 'hora'))}.</p>`
            + `<p>Guarde este link para cancelar se precisar:<br><a href="${e(link)}">${e(endereco(link))}</a></p>` + convite(dia));
    }
    if (naFila) return pagina(titulo, `${h}<p class="ok">${e(naFila)}</p>`);
    if (!servicos.length || !barbeiros.length) {
        return pagina(titulo, `${h}<p class="aviso">A barbearia ainda está sendo configurada.</p><p><a href="entrar">Sou o barbeiro</a></p>`);
    }
    const escolhido = servicos.find((s) => s.id === servico);
    if (semDia) dia = await proximoDia(p.pool, barbeiro || barbeiros[0].id, (escolhido || servicos[0]).duracao_min);
    const opcao = (id: number, sel: number, rotulo: string) => `<option value="${id}"${id === sel ? ' selected' : ''}>${rotulo}</option>`;
    h += '<form method="get">'
        + `<label>Serviço<select name="servico">${servicos.map((s) => opcao(s.id, servico, `${e(s.nome)} · ${s.duracao_min} min · ${dinheiro(s.preco)}`)).join('')}</select></label>`
        + `<label>Barbeiro<select name="barbeiro">${barbeiros.map((b) => opcao(b.id, barbeiro, e(b.nome))).join('')}</select></label>`
        + `<label>Dia<input type="date" name="dia" value="${e(dia)}" min="${hoje()}" max="${somarDias(hoje(), DIAS_A_FRENTE)}"></label>`
        + '<button>Ver horários</button></form>';
    if (escolhido && barbeiro) {
        const livres = await horariosLivres(p.pool, barbeiro, escolhido.duracao_min, dia);
        h += `<form method="post">${csrf(p)}<input type="hidden" name="servico" value="${servico}">`
            + `<input type="hidden" name="barbeiro" value="${barbeiro}"><input type="hidden" name="dia" value="${e(dia)}">`
            + (livres.length
                ? `<label>Horário<select name="hora">${livres.map((x) => `<option>${x}</option>`).join('')}</select></label>`
                : '<p class="aviso">Sem horário livre neste dia. Entre na fila de espera.</p><input type="hidden" name="acao" value="fila">')
            + '<input name="site" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px">'
            + '<label>Seu nome<input name="nome" autocomplete="name" required maxlength="80"></label>'
            + '<label>WhatsApp com DDD<input type="tel" name="whatsapp" autocomplete="tel" required></label>'
            + `<button>${livres.length ? 'Marcar' : 'Entrar na fila'}</button></form>`;
    }
    return pagina(titulo, h + convite());
}

async function cancelar(p: Pedido): Promise<string> {
    const titulo = 'Cancelar horário';
    const codigo = pedido(p, 'c');
    const [a] = await p.pool.query('SELECT a.*, s.nome AS servico FROM agendamentos a JOIN servicos s ON s.id = a.servico_id WHERE a.codigo = ?', [codigo]);
    if (!a) return pagina(titulo, '<p class="aviso">Link não encontrado.</p>');
    const vencido = '<p class="aviso" role="alert">Este horário não pode mais ser cancelado.</p>';
    if (a.situacao !== 'marcado' || ms(a.inicio) <= agoraMs()) return pagina(titulo, vencido);
    if (enviado(p)) {
        const r = await p.pool.query("UPDATE agendamentos SET situacao = 'cancelado' WHERE id = ? AND situacao = 'marcado'", [a.id]);
        return pagina(titulo, r.affectedRows ? '<p class="ok" role="status">Horário cancelado. Obrigado por avisar.</p>' : vencido);
    }
    return pagina(titulo, `<p>${e(a.servico)} em ${curta(a.inicio)} às ${a.inicio.slice(11, 16)}</p>`
        + `<form method="post">${csrf(p)}<input type="hidden" name="c" value="${e(codigo)}"><button>Cancelar este horário</button></form>`);
}

async function entrar(p: Pedido): Promise<string> {
    // No primeiro acesso ainda não existe barbeiro: esta mesma tela cria a conta.
    let primeiro = !(await p.pool.query('SELECT 1 AS ok FROM barbeiros LIMIT 1')).length;
    // A conta do dono só pode ser criada no próprio computador da barbearia.
    if (primeiro && !p.local) throw new Resposta(403, 'A conta ainda não foi criada.');
    let erro = '';
    if (enviado(p)) {
        const email = campo(p.corpo, 'email');
        const senha = bruto(p.corpo, 'senha');
        if (primeiro) {
            const nome = campo(p.corpo, 'nome');
            if (!nomeValido(nome) || email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || senha.length < 8 || senha.length > 200) {
                erro = 'Preencha o nome, um e-mail válido e uma senha com 8 caracteres ou mais.';
            } else {
                try {
                    // id fixo em 1: dois pedidos ao mesmo tempo não criam duas contas.
                    await p.pool.query('INSERT INTO barbeiros (id, nome, email, senha_hash) VALUES (1, ?, ?, ?)', [nome, email, await guardarSenha(senha)]);
                } catch (x: any) {
                    if (x.code !== 'ER_DUP_ENTRY') throw x;
                    erro = 'A conta já foi criada. Entre com ela.';
                }
                primeiro = false;
            }
        }
        if (!erro && !await podeTentar(p.pool, 'login:' + p.ip, 8, 15)) erro = 'Muitas tentativas. Espere 15 minutos.';
        if (!erro) {
            const [b] = await p.pool.query('SELECT id, senha_hash FROM barbeiros WHERE email = ?', [email]);
            if (b && senha.length <= 200 && await senhaConfere(senha, b.senha_hash)) {
                await p.pool.query('DELETE FROM tentativas WHERE chave = ?', ['login:' + p.ip]);
                await abrirSessao(p, b.id);
                throw new Resposta(302, '', '/painel');
            }
            erro = 'E-mail ou senha errados.';
        }
    }
    return pagina(primeiro ? 'Criar conta do barbeiro' : 'Área do barbeiro',
        (erro ? `<p class="aviso">${e(erro)}</p>` : '')
        + `<form method="post">${csrf(p)}`
        + (primeiro ? '<label>Nome<input name="nome" required maxlength="80"></label>' : '')
        + '<label>E-mail<input type="email" name="email" autocomplete="username" required></label>'
        + `<label>Senha<input type="password" name="senha" autocomplete="${primeiro ? 'new-password' : 'current-password'}" required></label>`
        + `<button>${primeiro ? 'Criar conta' : 'Entrar'}</button></form>` + (primeiro ? '' : convite()));
}

async function painel(p: Pedido): Promise<string> {
    const eu = await barbeiroLogado(p);
    let dia = pedido(p, 'dia');
    if (!dataReal(dia)) dia = hoje();
    if (enviado(p)) {
        const situacao = campo(p.corpo, 'situacao');
        if (situacao === 'atendido' || situacao === 'cancelado') {
            // "Atendido" só vale depois que o horário começou.
            await p.pool.query("UPDATE agendamentos SET situacao = ? WHERE id = ? AND barbeiro_id = ? AND situacao = 'marcado' AND (? = 'cancelado' OR inicio <= ?)",
                [situacao, inteiro(campo(p.corpo, 'id')), eu, situacao, agora()]);
        }
    }
    const agenda: any[] = await p.pool.query(`SELECT a.id, a.inicio, a.situacao, a.nome, c.whatsapp, s.nome AS servico FROM agendamentos a
        JOIN servicos s ON s.id = a.servico_id JOIN clientes c ON c.id = a.cliente_id WHERE a.barbeiro_id = ? AND DATE(a.inicio) = ? ORDER BY a.inicio`, [eu, dia]);

    let h = `<form method="get"><label>Dia<input type="date" name="dia" value="${e(dia)}" onchange="this.form.submit()"></label></form>`;
    if (!agenda.length) h += '<p>Nada marcado neste dia.</p>';
    h += '<ul>' + agenda.map((a) => `<li class="${e(a.situacao)}"><div><strong>${a.inicio.slice(11, 16)} · ${e(nomeNaTela(p, a.nome, a.whatsapp))}</strong><br>${e(a.servico)} · ${e(a.situacao)}</div>`
        + (a.situacao === 'marcado' ? `<form method="post" class="acoes">${csrf(p)}<input type="hidden" name="id" value="${a.id}"><input type="hidden" name="dia" value="${e(dia)}">`
            + '<button name="situacao" value="atendido">Atendido</button><button name="situacao" value="cancelado">Cancelar</button></form>' : '')
        + '</li>').join('') + '</ul>';

    // Todos os dias com gente esperando, não só o dia aberto na tela.
    const dias: any[] = await p.pool.query('SELECT DISTINCT dia FROM fila_espera WHERE barbeiro_id = ? AND dia >= ? ORDER BY dia', [eu, hoje()]);
    for (const { dia: d } of dias) {
        h += `<h2>Fila de espera de ${curta(d)}</h2><ul>`;
        for (const c of await filaComVaga(p.pool, eu, d)) {
            h += `<li><div><strong>${e(nomeNaTela(p, c.nome, c.whatsapp))}</strong><br>${e(c.servico)}</div>`;
            if (c.vagas.length) {
                const msg = `Oi, ${c.nome}! Abriu vaga em ${curta(d)} (${c.vagas.slice(0, 3).join(', ')}). Marque aqui: ${endereco('')}`;
                h += botaoWhatsapp(p, c.whatsapp, msg, 'Avisar no WhatsApp') + '</li>';
            } else {
                h += '<span>sem vaga ainda</span></li>';
            }
        }
        h += '</ul>';
    }
    return pagina('Agenda', h, p);
}

async function horarios(p: Pedido): Promise<string> {
    const eu = await barbeiroLogado(p);
    const nomes = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
    const hora = (t: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : '');
    const momento = (t: string) => (/^20\d\d-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/.test(t) && dataReal(t.slice(0, 10)) ? texto(ms(t)) : '');
    let aviso = '';
    if (enviado(p)) {
        if (campo(p.corpo, 'acao') === 'bloqueio') {
            const de = momento(campo(p.corpo, 'de')), ate = momento(campo(p.corpo, 'ate'));
            if (de && ate && ate > de) {
                await p.pool.query('INSERT INTO bloqueios (barbeiro_id, inicio, fim) VALUES (?, ?, ?)', [eu, de, ate]);
                const [{ total }] = await p.pool.query("SELECT COUNT(*) AS total FROM agendamentos WHERE barbeiro_id = ? AND situacao = 'marcado' AND inicio < ? AND fim > ?", [eu, ate, de]);
                aviso = 'Período fechado.' + (total ? ` Atenção: há ${total} horário(s) já marcado(s) nele. Avise os clientes.` : '');
            } else {
                aviso = 'O fim precisa ser depois do começo.';
            }
        } else if (campo(p.corpo, 'reabrir') !== '') {
            await p.pool.query('DELETE FROM bloqueios WHERE id = ? AND barbeiro_id = ?', [inteiro(campo(p.corpo, 'reabrir')), eu]);
            aviso = 'Período reaberto.';
        } else {
            // Confere os sete dias antes de apagar qualquer coisa.
            const novos: [number, number, string, string][] = [];
            for (const [d, nome] of nomes.entries()) {
                const de = hora(campo(p.corpo, `de${d}`)), ate = hora(campo(p.corpo, `ate${d}`));
                if (campo(p.corpo, `de${d}`) === '' && campo(p.corpo, `ate${d}`) === '') continue;
                if (!de || !ate || ate <= de) { aviso = `Confira ${nome}: o fim precisa ser depois do começo. Nada foi alterado.`; break; }
                novos.push([eu, d, de, ate]);
            }
            if (!aviso) {
                const db = await p.pool.getConnection();
                try {
                    await db.beginTransaction();
                    await db.query('SELECT id FROM barbeiros WHERE id = ? FOR UPDATE', [eu]);
                    await db.query('DELETE FROM jornadas WHERE barbeiro_id = ?', [eu]);
                    for (const n of novos) await db.query('INSERT INTO jornadas VALUES (?, ?, ?, ?)', n);
                    await db.commit();
                } catch (x) {
                    await db.rollback();
                    throw x;
                } finally {
                    await db.release();
                }
                aviso = 'Horários salvos.';
            }
        }
    }
    const atual: any[] = await p.pool.query('SELECT * FROM jornadas WHERE barbeiro_id = ?', [eu]);
    let h = aviso ? `<p class="ok">${e(aviso)}</p>` : '';
    h += `<form method="post">${csrf(p)}<p>Deixe em branco o dia em que não trabalha.</p>`;
    for (const [d, nome] of nomes.entries()) {
        const j = atual.find((x) => x.dia_semana === d);
        h += `<fieldset><legend>${nome}</legend><input type="time" name="de${d}" value="${e(j?.inicio.slice(0, 5))}" aria-label="Começo">`
            + `<input type="time" name="ate${d}" value="${e(j?.fim.slice(0, 5))}" aria-label="Fim"></fieldset>`;
    }
    const fechados: any[] = await p.pool.query('SELECT * FROM bloqueios WHERE barbeiro_id = ? AND fim > ? ORDER BY inicio', [eu, agora()]);
    h += '<button>Salvar horários</button></form><h2>Fechar um período</h2><p>Almoço, folga ou compromisso.</p><ul>'
        + fechados.map((f) => `<li><div>${completa(f.inicio)} até ${completa(f.fim)}</div>`
            + `<form method="post" class="acoes">${csrf(p)}<button name="reabrir" value="${f.id}">Reabrir</button></form></li>`).join('')
        + `</ul><form method="post">${csrf(p)}<input type="hidden" name="acao" value="bloqueio">`
        + '<label>De<input type="datetime-local" name="de" required></label><label>Até<input type="datetime-local" name="ate" required></label>'
        + '<button>Fechar período</button></form>';
    return pagina('Horários', h, p);
}

async function servicos(p: Pedido): Promise<string> {
    await barbeiroLogado(p);
    let erro = '';
    if (enviado(p)) {
        if (campo(p.corpo, 'remover') !== '') {
            // Não apaga: só esconde, para o histórico continuar certo.
            await p.pool.query('UPDATE servicos SET ativo = 0 WHERE id = ?', [inteiro(campo(p.corpo, 'remover'))]);
        } else {
            const nome = campo(p.corpo, 'nome');
            const duracao = inteiro(campo(p.corpo, 'duracao'));
            const preco = Math.round((parseFloat(campo(p.corpo, 'preco')) || 0) * 100) / 100;
            if (nome === '' || [...nome].length > 80 || duracao < 5 || duracao > 480 || preco < 1 || preco > 100000) {
                erro = 'Confira o nome, a duração e o preço.';
            } else {
                await p.pool.query('INSERT INTO servicos (nome, duracao_min, preco) VALUES (?, ?, ?)', [nome, duracao, preco]);
            }
        }
    }
    const lista: any[] = await p.pool.query('SELECT * FROM servicos WHERE ativo = 1 ORDER BY nome');
    return pagina('Serviços', (erro ? `<p class="aviso">${e(erro)}</p>` : '')
        + '<ul>' + lista.map((s) => `<li><div><strong>${e(s.nome)}</strong><br>${s.duracao_min} min · ${dinheiro(s.preco)}</div>`
            + `<form method="post" class="acoes">${csrf(p)}<button name="remover" value="${s.id}">Remover</button></form></li>`).join('') + '</ul>'
        + `<form method="post">${csrf(p)}<label>Nome<input name="nome" required maxlength="80"></label>`
        + '<label>Duração em minutos<input name="duracao" type="number" min="5" max="480" step="5" required></label>'
        + '<label>Preço em reais<input name="preco" type="number" min="1" step="0.01" required></label><button>Salvar</button></form>', p);
}

async function voltar(p: Pedido): Promise<string> {
    const lista = await horaDeVoltar(p.pool, await barbeiroLogado(p));
    return pagina('Hora de voltar', '<p>Clientes que já passaram do próprio tempo entre cortes.</p>'
        + (lista.length ? '' : '<p>Ninguém atrasado por enquanto.</p>')
        + '<ul>' + lista.map((c) => {
            const msg = `Oi, ${c.nome}! Já faz ${c.dias} dias do último corte. Quer marcar? ${endereco('')}`;
            return `<li><div><strong>${e(nomeNaTela(p, c.nome, c.whatsapp))}</strong><br>há ${c.dias} dias · costuma vir a cada ${c.intervalo}</div>`
                + botaoWhatsapp(p, c.whatsapp, msg, 'Chamar') + '</li>';
        }).join('') + '</ul>', p);
}

async function relatorio(p: Pedido): Promise<string> {
    const eu = await barbeiroLogado(p);
    const de = hoje().slice(0, 7) + '-01';
    const ate = somarDias(de, 32).slice(0, 7) + '-01';
    const mes = [eu, `${de} 00:00:00`, `${ate} 00:00:00`];
    const [r] = await p.pool.query(`SELECT COALESCE(SUM(IF(situacao = 'atendido', preco, 0)), 0) AS ganho,
            COALESCE(SUM(situacao = 'atendido'), 0) AS atendidos, COALESCE(SUM(situacao = 'cancelado'), 0) AS cancelados
        FROM agendamentos WHERE barbeiro_id = ? AND inicio >= ? AND inicio < ?`, mes);
    const horas: any[] = await p.pool.query(`SELECT HOUR(inicio) AS hora, COUNT(*) AS total FROM agendamentos
        WHERE barbeiro_id = ? AND inicio >= ? AND inicio < ? AND situacao <> 'cancelado' GROUP BY HOUR(inicio) ORDER BY hora`, mes);
    let h = `<p class="numero">${dinheiro(Number(r.ganho))}</p><p>${Number(r.atendidos)} atendimentos · ${Number(r.cancelados)} cancelamentos</p>`;
    if (horas.length) {
        const maior = Math.max(...horas.map((x) => x.total));
        h += '<h2>Horários mais cheios</h2>' + horas.map((x) =>
            `<p class="barra"><span>${x.hora}h</span><i style="width:${Math.round((x.total / maior) * 70)}%"></i>${x.total}</p>`).join('');
    }
    return pagina('Ganhos do mês', h, p);
}

async function demonstracao(p: Pedido): Promise<string> {
    if (!DEMONSTRACAO) throw new Resposta(404, 'Página não encontrada.');
    comecarVisita(p);
    let dia = pedido(p, 'dia');
    if (!dataReal(dia)) {
        // Abre no próximo dia com cliente marcado, para a visita não cair numa agenda vazia.
        const [a] = await p.pool.query("SELECT DATE(MIN(inicio)) AS dia FROM agendamentos WHERE situacao = 'marcado' AND inicio > ?", [agora()]);
        dia = a.dia || hoje();
    }
    throw new Resposta(302, '', '/painel?dia=' + dia);
}

async function sair(p: Pedido): Promise<string> {
    const visita = DEMONSTRACAO && !p.cookies.sessao;
    await fecharSessao(p);
    throw new Resposta(302, '', visita ? '/' : '/entrar');
}

export const rotas: Record<string, (p: Pedido) => Promise<string>> = {
    '/': inicio, '/cancelar': cancelar, '/entrar': entrar, '/painel': painel, '/horarios': horarios,
    '/servicos': servicos, '/voltar': voltar, '/relatorio': relatorio, '/sair': sair, '/demonstracao': demonstracao,
};
