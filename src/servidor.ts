// Servidor para rodar no computador. Só aceita conexões da própria máquina.
import { createServer } from 'node:http';
import { atender } from './atender.ts';

const porta = Number(process.env.PORTA || 8010);
createServer(atender).listen(porta, '127.0.0.1', () => {
    console.log(`Cliente:  http://localhost:${porta}\nBarbeiro: http://localhost:${porta}/entrar`);
});
