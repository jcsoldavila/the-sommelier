import { readFile } from 'node:fs/promises';

/** Modos de juego, con el nombre que usa json.tarkov.dev. Cada uno tiene sus propios datos y precios. */
export const GAME_MODES = ['regular', 'pve'];

export const loadData = async (mode = 'regular') => JSON.parse(await readFile(new URL(`../../data/${mode}.json`, import.meta.url), 'utf8'));
