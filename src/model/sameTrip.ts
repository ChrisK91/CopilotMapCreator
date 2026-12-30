import { readProject, serializeProject } from "./project";
import type { Project } from "./types";

/**
 * A short text that is the same for the same trip, also on another visit: as a file would bring it back, without the
 * ids, which are new for each start of the same demo and mostly for each reading of a file, and without the automatic
 * seconds, which change while the routes arrive.
 */
export function tripPrint(project: Project): string {
  const data = serializeProject(readProject(serializeProject(project)));
  for (const team of data.teams) for (const leg of team.legs) if (leg.autoDuration) leg.duration = 0;
  const ids = new Map([...data.stops, ...data.pictures, ...data.teams].map(({ id }, i) => [id, `#${i}`]));
  const text = JSON.stringify(data).replace(/"(i[0-9a-z]+)"/g, (quoted, id) => (ids.has(id) ? `"${ids.get(id)}"` : quoted));
  // Two 32-bit hashes: `crypto.subtle` is missing on plain http.
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
    a ^= a >>> 15;
    b ^= b >>> 13;
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}-${text.length.toString(36)}`;
}
