/**
 * Ambient types for the web bundle: Vite resolves a plain `*.css` import to a side-effect style injection, which the
 * browser build needs no types for beyond the module itself existing (TypeScript reports TS2882 otherwise).
 */
declare module "*.css"
