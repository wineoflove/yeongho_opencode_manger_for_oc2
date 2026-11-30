export function contentDisposition(
  kind: "inline" | "attachment",
  filename: string,
): string {
  const fallback = filename.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  const disposition = `${kind}; filename="${fallback}"`;
  if (fallback === filename) return disposition;

  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${disposition}; filename*=UTF-8''${encoded}`;
}
