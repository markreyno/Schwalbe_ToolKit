# Agent instructions — Schwalbe ToolKit

## UI and styling (required)

Whenever you **create, change, or review** any user-facing surface — pages under `src/pages/`, `src/tools/`, `web/src/`, shared components in `src/components/` or `web/src/components/`, or global styles in `src/styles.css` / `web/src/styles.css` — you **must** read and follow:

**[`docs/DESIGN_LANGUAGE.md`](docs/DESIGN_LANGUAGE.md)**

That document is the source of truth for brand alignment with [schwalbetires.com](https://www.schwalbetires.com/), CSS tokens, typography, layout, and component patterns.

### Quick rules

1. **Use design tokens** (`var(--brand-blue)`, `var(--brand-ink)`, `--text-*`, `--border-default`, etc.) and existing CSS classes. Do **not** add one-off hex colors or inline `style={{ color: '...' }}` for brand UI.
2. **Tool page skeleton:** `back-link` → `page-heading` (eyebrow + `h1` + `subtitle`) → optional `freight-error` alert → tool layout (`freight-layout`, `water-layout`, `pallet-grid`, `library-layout`, or hub sections).
3. **Panels:** `freight-panel`, `water-panel`, or `pallet-panel` for white cards; primary actions use ink buttons (`.increment-button` or `freight-panel form > button` pattern); secondary uses pale blue.
4. **New tool pages:** Register in `src/app/toolRegistry.ts` and `src/app/router.tsx`; add a Library guide under `docs/library/` when appropriate.
5. **After UI changes:** Run `npm run build` (TypeScript + Vite).

If the design language doc and `styles.css` disagree, extend tokens/classes in `styles.css` and update the doc in the same change.