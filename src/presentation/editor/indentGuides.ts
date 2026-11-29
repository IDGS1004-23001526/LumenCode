import { getIndentUnit } from "@codemirror/language";
import { RangeSetBuilder, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

const MAX_GUIDES = 20;
const BLANK_SCAN_LIMIT = 40;
const ACTIVE_BLOCK_SCAN_LIMIT = 300;

/** Calcula la columna visual de la sangría inicial (espacios y tabulaciones). */
function leadingColumns(text: string, tabSize: number): { cols: number; isBlank: boolean } {
  let cols = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text.charCodeAt(i);
    if (ch === 32) {
      cols += 1;
      i += 1;
    } else if (ch === 9) {
      cols += tabSize - (cols % tabSize);
      i += 1;
    } else {
      return { cols, isBlank: false };
    }
  }
  return { cols, isBlank: true };
}

function lineIndentLevels(state: EditorState, lineNum: number, step: number): { levels: number; isBlank: boolean } {
  const line = state.doc.line(lineNum);
  const { cols, isBlank } = leadingColumns(line.text, state.tabSize);
  return { levels: Math.min(MAX_GUIDES, Math.floor(cols / step)), isBlank };
}

/**
 * Para líneas vacías dentro de un bloque, hereda el mínimo de niveles entre
 * la línea no vacía anterior y la siguiente (igual que VS Code).
 */
function effectiveLevels(state: EditorState, lineNum: number, step: number): number {
  const info = lineIndentLevels(state, lineNum, step);
  if (!info.isBlank) return info.levels;

  let prevLevels = 0;
  const minUp = Math.max(1, lineNum - BLANK_SCAN_LIMIT);
  for (let l = lineNum - 1; l >= minUp; l--) {
    const p = lineIndentLevels(state, l, step);
    if (!p.isBlank) {
      prevLevels = p.levels;
      break;
    }
  }
  if (prevLevels === 0) return 0;

  let nextLevels = 0;
  const maxDown = Math.min(state.doc.lines, lineNum + BLANK_SCAN_LIMIT);
  for (let l = lineNum + 1; l <= maxDown; l++) {
    const n = lineIndentLevels(state, l, step);
    if (!n.isBlank) {
      nextLevels = n.levels;
      break;
    }
  }
  return Math.min(prevLevels, nextLevels);
}

interface ActiveScope {
  /** Índice de la guía activa (0 = columna 0, 1 = columna step, ...). */
  guideIndex: number;
  startLine: number;
  endLine: number;
}

/** Determina el bloque activo del cursor para resaltar suavemente su guía vertical. */
function computeActiveScope(state: EditorState, step: number): ActiveScope | null {
  const doc = state.doc;
  const cursorLine = doc.lineAt(state.selection.main.head).number;
  const curInfo = lineIndentLevels(state, cursorLine, step);

  let targetLevels = curInfo.isBlank ? effectiveLevels(state, cursorLine, step) : curInfo.levels;

  // Si el cursor está justo en la línea de apertura de un bloque (la siguiente línea no vacía está más indentada),
  // resalta la guía del bloque hijo inmediato.
  if (!curInfo.isBlank) {
    const maxLook = Math.min(doc.lines, cursorLine + 6);
    for (let l = cursorLine + 1; l <= maxLook; l++) {
      const nxt = lineIndentLevels(state, l, step);
      if (!nxt.isBlank) {
        if (nxt.levels > curInfo.levels) {
          targetLevels = curInfo.levels + 1;
        }
        break;
      }
    }
  }

  if (targetLevels <= 0) return null;
  const guideIndex = targetLevels - 1;

  // Expande hacia arriba mientras las líneas pertenezcan al mismo bloque (levels >= targetLevels o vacías)
  let startLine = cursorLine;
  const upLimit = Math.max(1, cursorLine - ACTIVE_BLOCK_SCAN_LIMIT);
  // Si empezamos en la línea de apertura, el cuerpo empieza en cursorLine + 1
  if (!curInfo.isBlank && curInfo.levels < targetLevels) {
    startLine = cursorLine + 1;
  } else {
    for (let l = cursorLine - 1; l >= upLimit; l--) {
      const info = lineIndentLevels(state, l, step);
      if (info.isBlank) continue;
      if (info.levels >= targetLevels) {
        startLine = l;
      } else {
        break;
      }
    }
  }

  // Expande hacia abajo mientras las líneas pertenezcan al mismo bloque
  let endLine = Math.max(cursorLine, startLine);
  const downLimit = Math.min(doc.lines, cursorLine + ACTIVE_BLOCK_SCAN_LIMIT);
  for (let l = endLine + 1; l <= downLimit; l++) {
    const info = lineIndentLevels(state, l, step);
    if (info.isBlank) continue;
    if (info.levels >= targetLevels) {
      endLine = l;
    } else {
      break;
    }
  }

  // Recorta si no hay cuerpo real
  if (startLine > doc.lines || startLine > endLine) return null;
  return { guideIndex, startLine, endLine };
}

function buildIndentGuideDecorations(view: EditorView): DecorationSet {
  const state = view.state;
  const step = Math.max(1, getIndentUnit(state) || state.tabSize || 2);
  const active = computeActiveScope(state, step);
  const builder = new RangeSetBuilder<Decoration>();

  // Evita duplicar líneas si visibleRanges se solapa
  let lastAddedLine = 0;

  for (const { from, to } of view.visibleRanges) {
    let lineNum = state.doc.lineAt(from).number;
    const endLineNum = state.doc.lineAt(to).number;

    for (; lineNum <= endLineNum; lineNum++) {
      if (lineNum <= lastAddedLine) continue;
      const levels = effectiveLevels(state, lineNum, step);
      if (levels <= 0) continue;

      const inActive =
        active !== null && lineNum >= active.startLine && lineNum <= active.endLine;

      const images: string[] = [];
      const positions: string[] = [];
      const sizes: string[] = [];

      for (let i = 0; i < levels; i++) {
        const isActiveGuide = inActive && active !== null && i === active.guideIndex;
        const color = isActiveGuide ? "var(--indent-guide-active)" : "var(--indent-guide)";
        images.push(`linear-gradient(${color}, ${color})`);
        positions.push(`calc(6px + ${i * step}ch) 0`);
        sizes.push("1px 100%");
      }

      const line = state.doc.line(lineNum);
      builder.add(
        line.from,
        line.from,
        Decoration.line({
          class: "cm-indent-guided",
          attributes: {
            style: `background-image:${images.join(",")};background-position:${positions.join(",")};background-size:${sizes.join(",")};`,
          },
        }),
      );
      lastAddedLine = lineNum;
    }
  }

  return builder.finish();
}

export function indentGuidesExtension(): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildIndentGuideDecorations(view);
      }
      update(u: ViewUpdate) {
        if (
          u.docChanged ||
          u.viewportChanged ||
          u.selectionSet ||
          u.transactions.some((tr) => tr.reconfigured)
        ) {
          this.decorations = buildIndentGuideDecorations(u.view);
        }
      }
    },
    {
      decorations: (v) => v.decorations,
    },
  );
}
