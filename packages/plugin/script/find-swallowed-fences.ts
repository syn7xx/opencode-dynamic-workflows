/**
 * Finds fence markers swallowed into literal code blocks of a GitHub Markdown render (`POST /markdown`,
 * `mode: "gfm"`): a literal block is `<pre class="notranslate"><code class="notranslate">` — a `<code>` with no
 * `language-` in its attributes (a language block renders as `div.highlight highlight-source-<lang>` without
 * a `<code>` and is never literal) — containing a line that starts with ``` or ~~~.
 */
export interface SwallowedFence {
  blockIndex: number
  markerLine: string
}

const LITERAL_BLOCK = /<pre class="notranslate"><code([^>]*)>([\s\S]*?)<\/code><\/pre>/g
const FENCE_MARKER = /^(?:```|~~~)/

export function findSwallowedFences(html: string): SwallowedFence[] {
  const violations: SwallowedFence[] = []
  let literalBlocks = 0
  for (const match of html.matchAll(LITERAL_BLOCK)) {
    const attrs = match[1]
    const code = match[2]
    if (code && !attrs?.includes("language-")) {
      const markerLine = code.split("\n").find((line) => FENCE_MARKER.test(line))
      if (markerLine !== undefined) violations.push({ blockIndex: literalBlocks, markerLine })
    }
    literalBlocks++
  }
  return violations
}
