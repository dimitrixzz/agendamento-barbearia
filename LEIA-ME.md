# Agendamento para barbearia

Site em TypeScript (Node) e MariaDB. O cliente marca pelo celular; o barbeiro cuida da agenda.

## Diferenciais
- **Fila de espera:** quando alguém cancela, o painel mostra quem cabe na vaga e abre o WhatsApp com a mensagem pronta.
- **Cancelamento pelo cliente:** cada horário tem um link próprio.
- **Hora de voltar:** lista quem passou do próprio intervalo entre cortes.
- **Ganhos do mês** e horários mais cheios.

## Decisões para saber explicar
- `src/agenda.ts`: colisão de horário = um começa antes de o outro terminar, e vice-versa.
- `marcar()` usa transação e `SELECT ... FOR UPDATE`, para dois clientes não pegarem o mesmo horário.
- Senha guardada com `scrypt` e sal; consultas preparadas; código CSRF nos formulários.
- A sessão fica no banco: "Sair" invalida o cookie de verdade.
- `src/tempo.ts`: tudo no relógio de Belém, mesmo que o servidor esteja em outro fuso.

## Rodar
Dois cliques em `iniciar.cmd` (precisa do Node 22.18 ou mais novo e do MariaDB em `%USERPROFILE%\mariadb`).

## Testes (com o MariaDB ligado)
- `npm run checar`: confere os tipos.
- `npm run teste`: regras da agenda.
- `npm run ataques`: concorrência, entradas maliciosas e painel.

## Antes de publicar na internet (ainda não testado na Vercel)
- Banco hospedado com senha: `BD_HOST`, `BD_PORTA`, `BD_NOME`, `BD_USUARIO`, `BD_SENHA`, `BD_SSL=1`.
- `SEGREDO` (texto longo e aleatório) e `SITE_URL`.
- Criar a conta do barbeiro antes: ela só pode ser criada rodando no computador, apontado para o banco da nuvem.
