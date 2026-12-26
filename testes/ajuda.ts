// Cria um banco só de teste (apagado no fim) e conta os resultados.
import { readFileSync } from 'node:fs';
import mariadb from 'mariadb';
import { criarPool } from '../src/conexao.ts';

export let falhas = 0;
export function confere(nome: string, ok: boolean, detalhe: unknown = '') {
    if (!ok) falhas++;
    console.log((ok ? 'ok    ' : 'FALHA ') + nome + (ok || detalhe === '' ? '' : `\n        -> ${detalhe}`));
}

export async function recriar(banco: string) {
    if (!/^barbearia_(teste|qa)$/.test(banco)) throw new Error('banco de teste com nome inesperado');
    process.env.BD_NOME = banco;
    const raiz = await mariadb.createConnection({ host: '127.0.0.1', port: Number(process.env.BD_PORTA || 3307), user: 'root' });
    await raiz.query(`DROP DATABASE IF EXISTS ${banco}`);
    await raiz.query(`CREATE DATABASE ${banco} CHARACTER SET utf8mb4`);
    await raiz.end();
    const pool = criarPool();
    const esquema = readFileSync(new URL('../banco/esquema.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
    for (const sql of esquema.split(';')) if (sql.trim()) await pool.query(sql);
    return pool;
}

export async function apagar(banco: string, pool: { end(): Promise<void>; query(sql: string): Promise<unknown> }) {
    await pool.query(`DROP DATABASE IF EXISTS ${banco}`);
    await pool.end();
}
