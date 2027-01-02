import { expect, test } from "bun:test"

import { findSwallowedFences } from "../script/find-swallowed-fences"

// Verbatim responses of `POST https://api.github.com/markdown` (`mode: "gfm"`), captured 2027-01-02
// with an authenticated token. The verdict function only sees this HTML, so the fixtures pin the
// real GFM output shapes rather than hand-written approximations.

// (a) An ordinary language fenced block: GitHub returns `div.highlight highlight-source-<lang>`
// with syntax spans and no `<code>` element at all — never a literal block.
const LANG_BLOCK_HTML = `<div class="highlight highlight-source-shell"><pre class="notranslate"><span class="pl-k">for</span> <span class="pl-smi">t</span> <span class="pl-k">in</span> bun opencode git<span class="pl-k">;</span> <span class="pl-k">do</span> <span class="pl-c1">echo</span> <span class="pl-s"><span class="pl-pds">"</span><span class="pl-smi">$t</span><span class="pl-pds">"</span></span><span class="pl-k">;</span> <span class="pl-k">done</span></pre></div>`

// (b) Minimal repro of the SKILL.md@0b0f5a1 step-0 defect: a task-list item (content column 2) with
// a fence indented 6 spaces after an empty line — cmark-gfm swallows the fence into a literal
// indented code block, `<code class="notranslate">` (no `language-`) containing the ``` lines.
const SWALLOWED_FENCE_HTML = `<ul class="contains-task-list">
<li class="task-list-item">
<p><input type="checkbox" id="" disabled="" class="task-list-item-checkbox" aria-label="Incomplete task"> step zero</p>
<pre class="notranslate"><code class="notranslate">\`\`\`sh
for t in bun opencode git; do echo "$t"; done
\`\`\`
</code></pre>
</li>
</ul>`

// (c) An intentional indented block without fence markers: also a literal
// `<code class="notranslate">` block, but nothing to flag.
const INTENTED_BLOCK_HTML = `<ul class="contains-task-list">
<li class="task-list-item">
<p><input type="checkbox" id="" disabled="" class="task-list-item-checkbox" aria-label="Incomplete task"> step zero</p>
<pre class="notranslate"><code class="notranslate">for t in bun opencode git; do echo "$t"; done
</code></pre>
</li>
</ul>`

test("(a) a language fenced block renders without a <code> element — not a violation", () => {
  expect(findSwallowedFences(LANG_BLOCK_HTML)).toEqual([])
})

test("(b) a fence swallowed into a literal task-list block is one violation with the first marker line", () => {
  const violations = findSwallowedFences(SWALLOWED_FENCE_HTML)
  expect(violations).toHaveLength(1)
  expect(violations[0]?.markerLine).toBe("```sh")
})

test("(c) an intentional indented block without fence markers is not a violation", () => {
  expect(findSwallowedFences(INTENTED_BLOCK_HTML)).toEqual([])
})
