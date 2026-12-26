// Datas e horas no relógio de Belém (UTC-3, sem horário de verão), como texto
// "AAAA-MM-DD HH:MM:SS". Assim o resultado não depende do fuso do servidor.
const FUSO_MS = 3 * 3600_000;

// Milissegundos "de parede": o relógio de Belém lido como se fosse UTC.
export const agoraMs = () => Date.now() - FUSO_MS;
export const texto = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
export const agora = () => texto(agoraMs());
export const hoje = () => agora().slice(0, 10);

export function ms(dataHora: string): number {
    const [d, h = '00:00:00'] = dataHora.split(/[ T]/);
    return Date.parse(`${d}T${h.length === 5 ? h + ':00' : h}Z`);
}

export const somarDias = (dia: string, n: number) => texto(ms(dia) + n * 86_400_000).slice(0, 10);
export const diaDaSemana = (dia: string) => new Date(ms(dia)).getUTCDay(); // 0 = domingo

// Data que existe de verdade (recusa 30 de fevereiro).
export function dataReal(dia: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return false;
    const t = ms(dia);
    return !Number.isNaN(t) && texto(t).startsWith(dia);
}

export const curta = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
export const completa = (d: string) => `${curta(d)}/${d.slice(0, 4)} ${d.slice(11, 16)}`;
