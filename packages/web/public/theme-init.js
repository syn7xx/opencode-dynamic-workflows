// Runs before the app module so a pinned theme is applied to <html> before the first paint: no flash of the other
// theme on load. Kept as plain JS in `public/` because it must not wait for the bundle.
try {
  const stored = localStorage.getItem("workflows.theme")
  if (stored === "light" || stored === "dark") document.documentElement.dataset.theme = stored
} catch {
  // Storage unavailable (private mode): the app follows the OS, which is the default anyway.
}
