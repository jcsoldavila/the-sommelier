// A build inside a link: game mode, weapon and parts, nothing else. It goes after the #, so browsers never send it to a server.
const PREFIX = '#b=1', MODES = { p: 'regular', e: 'pve' }, MAX_PARTS = 80;

/** The 24 hex digits of an id in 16 URL-safe characters, and back. */
const pack = (id) => btoa(String.fromCharCode(...id.match(/../g).map((x) => parseInt(x, 16)))).replaceAll('+', '-').replaceAll('/', '_');
const unpack = (text) => [...atob(text.replaceAll('-', '+').replaceAll('_', '/'))].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');

/** `parts` in build order: each one carries its depth, which tells what it hangs from. */
export const linkTo = ({ gameMode, weapon, parts }) => PREFIX + Object.keys(MODES).find((k) => MODES[k] === gameMode) + pack(weapon)
  + parts.map((p) => `.${pack(p.id)}${p.depth.toString(36)}${p.slot.replace(/^mod_/, '')}`).join('');

/** What a link carries, `null` if the address has no build, or `{ broken: true }` if it was cut or altered. */
export function readLink(hash) {
  if (!hash.startsWith('#b=')) return null;
  const [head, ...rest] = hash.slice(PREFIX.length).split('.'), first = head.match(/^([pe])([\w-]{16})$/);
  if (!hash.startsWith(PREFIX) || !first || !rest.length || rest.length > MAX_PARTS) return { broken: true };
  const weapon = unpack(first[2]), path = [weapon], parts = [];
  for (const text of rest) {
    const [, id, digit, slot] = text.match(/^([\w-]{16})([1-9a-z])(\w{1,40})$/) ?? [], depth = parseInt(digit, 36);
    if (!id || depth > path.length) return { broken: true };
    parts.push({ id: unpack(id), parent: path[depth - 1], slot: `mod_${slot}` });
    path.splice(depth, Infinity, parts.at(-1).id);
  }
  return { gameMode: MODES[first[1]], weapon, parts };
}
