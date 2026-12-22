// Node only (scripts and tests). In the browser, worker.js downloads the data.
import { readFile } from 'node:fs/promises';

export { GAME_MODES } from './modes.js';
export const loadData = async (mode = 'regular') => JSON.parse(await readFile(new URL(`../../data/${mode}.json`, import.meta.url), 'utf8'));
