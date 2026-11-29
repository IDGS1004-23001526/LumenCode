import { DEFAULT_SETTINGS } from "./types";

const GENERIC_FAMILIES = new Set([
  "monospace",
  "ui-monospace",
  "sans-serif",
  "serif",
  "system-ui",
  "cursive",
  "fantasy",
]);

/**
 * Sanitiza y normaliza una lista CSS de fuentes (estilo `editor.fontFamily` de VS Code).
 * - Elimina caracteres inválidos o potencialmente peligrosos en CSS.
 * - Entrecomilla automáticamente nombres con espacios (ej. `Monaspace Krypton NF`).
 * - Garantiza un respaldo `monospace` al final para que un error de escritura nunca rompa la alineación.
 */
export function normalizeFontFamily(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_SETTINGS.fontFamily;
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_SETTINGS.fontFamily;

  const out: string[] = [];
  const seen = new Set<string>();

  for (const part of trimmed.split(",")) {
    const cleaned = part
      .trim()
      .replace(/^['"]+|['"]+$/g, "")
      .replace(/[^A-Za-z0-9 _.\-+]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) continue;

    const lower = cleaned.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);

    if (GENERIC_FAMILIES.has(lower)) {
      out.push(lower);
    } else if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(cleaned)) {
      out.push(cleaned);
    } else {
      out.push(`'${cleaned}'`);
    }
  }

  if (out.length === 0) return DEFAULT_SETTINGS.fontFamily;
  if (!seen.has("monospace") && !seen.has("ui-monospace")) {
    if (!seen.has("jetbrains mono variable")) {
      out.push("'JetBrains Mono Variable'");
    }
    out.push("monospace");
  }
  return out.join(", ");
}
