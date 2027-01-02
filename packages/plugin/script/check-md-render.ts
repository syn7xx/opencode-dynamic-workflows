/**
 * Renders each given .md file through the GitHub Markdown API (`POST /markdown`, `mode: "gfm"`) and fails when a
 * fence marker is swallowed into a literal code block (the task-list + indented fence defect).
 * Needs `GH_TOKEN` or `GITHUB_TOKEN` — authenticated renders cost 5000/h against 60/h anonymous.
 */
import { readFile } from "node:fs/promises"

import { findSwallowedFences } from "./find-swallowed-fences"

const files = process.argv.slice(2)
if (!files.length) process.exit(0)

const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
if (!token) {
  console.error(
    'check-md-render: no GitHub token — set GH_TOKEN (locally: GH_TOKEN="$(gh auth token)") or GITHUB_TOKEN',
  )
  process.exit(1)
}

const render = (body: string) =>
  fetch("https://api.github.com/markdown", {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body,
  })

let failed = false
for (const file of files) {
  const body = JSON.stringify({ text: await readFile(file, "utf8"), mode: "gfm" })
  let response = await render(body)
  // One retry per file: a transient 5xx or rate-limit blip should not red the whole gate.
  if (!response.ok) {
    console.error(`check-md-render: ${file}: HTTP ${response.status}, retrying once`)
    response = await render(body)
  }
  if (!response.ok) throw new Error(`render ${file}: HTTP ${response.status}`)
  for (const violation of findSwallowedFences(await response.text())) {
    failed = true
    console.error(
      `${file}: fence swallowed into a literal code block (block ${violation.blockIndex}, first marker ${violation.markerLine})`,
    )
  }
}
if (failed) process.exit(1)
