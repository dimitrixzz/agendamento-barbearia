// Cria as tabelas no banco escolhido no arquivo .env (usado para o banco na nuvem).
import { readFileSync } from 'node:fs';
import mariadb from 'mariadb';
import { criarPool } from '../src/conexao.ts';

const e = process.env;
const nome = e.BD_NOME || 'barbearia';
if (!/^\w+$/.test(nome)) throw new Error('BD_NOME só pode ter letras, números e _');
const raiz = await mariadb.createConnection({
    host: e.BD_HOST || '127.0.0.1', port: Number(e.BD_PORTA || 3307), user: e.BD_USUARIO || 'root', password: e.BD_SENHA || '',
    ssl: e.BD_SSL === '1' ? { rejectUnauthorized: true } : undefined, connectTimeout: 20_000,
});
await raiz.query(`CREATE DATABASE IF NOT EXISTS ${nome} CHARACTER SET utf8mb4`);
await raiz.end();

const pool = criarPool();
if ((await pool.query("SHOW TABLES LIKE 'barbeiros'")).length) {
    console.log('As tabelas já existem. Nada foi alterado.');
} else {
    const esquema = readFileSync(new URL('esquema.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
    for (const sql of esquema.split(';')) if (sql.trim()) await pool.query(sql);
    console.log('Tabelas criadas.');
}
await pool.end();
