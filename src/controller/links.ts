// Sharing by link: the data is compressed into the part of the address after "#".
// That part never reaches a server, so a shared trip or style stays between the people
// who have the link.

export async function compress(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = "";
  bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function decompress(code: string, maxLength: number): Promise<string> {
  const binary = atob(code.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    text += chunk.value;
    if (text.length > maxLength) throw new Error("This link is too large.");
  }
  return text;
}

/** The app's address with `#<prefix>=<data>`. */
export const linkTo = async (prefix: string, json: string) => `${location.origin}${location.pathname}#${prefix}=${await compress(json)}`;
