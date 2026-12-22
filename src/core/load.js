// Sólo para Node (scripts y pruebas). En el navegador los datos los baja worker.js.
import { readFile } from 'node:fs/promises';

export { GAME_MODES } from './modes.js';
export const loadData = async (mode = 'regular') => JSON.parse(await readFile(new URL(`../../data/${mode}.json`, import.meta.url), 'utf8'));
