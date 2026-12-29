// Um único lugar para ligar no banco. Os valores podem vir de variáveis de ambiente,
// para a senha de verdade nunca ficar escrita no código.
import mariadb from 'mariadb';

export interface Db {
    query<T = any>(sql: string, valores?: unknown[]): Promise<T>;
}

export function criarPool() {
    const e = process.env;
    return mariadb.createPool({
        host: e.BD_HOST || '127.0.0.1',
        port: Number(e.BD_PORTA || 3307),
        database: e.BD_NOME || 'barbearia',
        user: e.BD_USUARIO || 'root',
        password: e.BD_SENHA || '',
        ssl: e.BD_SSL === '1' ? { rejectUnauthorized: true } : undefined,
        charset: 'utf8mb4',
        connectionLimit: 5,
        // O banco da nuvem demora a responder depois de um tempo parado; o padrão (1 s) desistia cedo demais.
        connectTimeout: 5000,
        acquireTimeout: 6000,
        dateStrings: true, // datas como texto, sempre no relógio de Belém
        decimalAsNumber: true,
        bigIntAsNumber: true,
        insertIdAsNumber: true,
    });
}
