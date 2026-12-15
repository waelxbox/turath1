/** Two-pass-only text hygiene. Never decode literal backslashes in normal text. */
export function normalizePass1Text(raw: string): string {
  let text = raw;
  // Peel only whole-response wrappers, never inline fences or prose surrounding JSON.
  // A small bound also covers providers returning a JSON string containing fenced JSON.
  for (let depth = 0; depth < 4; depth += 1) {
    const fence = text.match(/^\s*(`{3,}|~{3,})[^\r\n]*\r?\n([\s\S]*?)\r?\n\1\s*$/);
    if (fence) text = fence[2];
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return text;
    }
    if (typeof parsed === "string") {
      text = parsed;
      continue;
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const object = parsed as Record<string, unknown>;
      const key = ["text", "transcription", "Original_Transcription"].find(name => typeof object[name] === "string");
      if (key) {
        text = object[key] as string;
        continue;
      }
    }
    return text;
  }
  return text;
}

/**
 * Use saved transcription instructions, not glossary words or an assumed language.
 * Explicit LTR wins. Mixed prose/verse collections opt in, but only actual paired
 * verse lines may be marked by the model; unmarked prose is never rearranged.
 */
export function shouldUseRtlVerseMarkers(project: { systemPrompt?: string | null }): boolean {
  const prompt = project.systemPrompt ?? "";
  if (/\b(?:LTR|left[ -]to[ -]right)\b/i.test(prompt)) return false;
  if (/\bright[ -]column\s+first\b/i.test(prompt)) return true;
  const rtl = /\b(?:RTL|right[ -]to[ -]left|Arabic|Hebrew|Persian|Urdu|Ottoman)\b|العربية|العربي|فارسی|اردو|עברית/i.test(prompt);
  const verse = /\b(?:verse|couplet|hemistich|poetry)\b|شعر|مصراع/i.test(prompt);
  return rtl && verse;
}

export const RTL_VERSE_PASS1_INSTRUCTION = `PHYSICAL-SIDE PROTOCOL — only for actual two-column RTL verse visible in THIS image:
For each verse row containing two hemistichs, identify their PHYSICAL positions on the image (not their order on your screen). Emit exactly one line in this format:
⟦R⟧ transcription from the image's RIGHT-hand half ⟦L⟧ transcription from the image's LEFT-hand half
R always means physically RIGHT on the source image; L always means physically LEFT. Do not infer sides from linguistic meaning. Include each half once, with the original spelling, and retain the top-to-bottom order of verse rows. Use [illegible] within a half when necessary.
Use these markers ONLY on paired verse rows. Prose, titles, headings, folio numbers, stamps and marginalia must remain ordinary unmarked transcription lines with their original line breaks. If this page is prose, do not use this protocol at all. Do not invent paired halves or convert prose into verse.`;

const SIDE_MARKER = /⟦[RL]⟧/;

/**
 * Reorder only explicitly labelled halves. Ambiguous/partial protocol is an error,
 * not a best-effort save: markers must never leak into Original_Transcription.
 */
export function reassembleRtlVerseLines(text: string, enabled: boolean): string {
  if (!SIDE_MARKER.test(text)) return text;
  if (!enabled) throw new Error("Unexpected RTL verse markers in a project without the physical-side protocol.");
  return text.split(/(\r\n|\n|\r)/).map((line, index) => {
    // Captured delimiters pass through verbatim, as do all unmarked prose lines.
    if (index % 2 === 1 || !SIDE_MARKER.test(line)) return line;
    const markers = Array.from(line.matchAll(/⟦([RL])⟧/g));
    if (markers.length !== 2 || markers[0][1] === markers[1][1] || line.slice(0, markers[0].index).trim()) {
      throw new Error("Malformed RTL verse line: expected exactly one physical R half and one physical L half.");
    }
    const first = line.slice(markers[0].index! + 3, markers[1].index).trim();
    const second = line.slice(markers[1].index! + 3).trim();
    if (!first || !second) throw new Error("Malformed RTL verse line: a physical half is empty.");
    const right = markers[0][1] === "R" ? first : second;
    const left = markers[0][1] === "L" ? first : second;
    return `${right}   ${left}`;
  }).join("");
}
