/** Stop and team ids are made fresh whenever a project is read (see docs/pitfalls.md, Undo), so two reads of the same
 *  file differ only in their ids. This renames every id to #1, #2, … in the order they first appear. */
export function stableIds<T>(value: T): T {
  const seen = new Map<string, string>();
  const json = JSON.stringify(value).replace(/"i[0-9a-z]{8,}"/g, (id) => {
    if (!seen.has(id)) seen.set(id, `"#${seen.size + 1}"`);
    return seen.get(id)!;
  });
  return JSON.parse(json);
}
