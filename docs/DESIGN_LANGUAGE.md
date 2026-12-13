# Schwalbe design language

Reference for visual and UX decisions in **Schwalbe ToolKit**. Primary consumer reference: [Schwalbe Tires North America](https://www.schwalbetires.com/) (Shopware storefront theme). This document translates that public brand into tokens and patterns usable in a local operations app.

**Last aligned to storefront theme:** CSS custom properties on `schwalbetires.com` (Dec 2026).

---

## 1. Brand intent

Schwalbe’s North American site presents a **clear, technical, confident** brand: strong product photography, family-based navigation (“Clear Structure. Better Orientation.”), and copy that emphasizes safety, technology, and sustainability without feeling noisy.

| Principle | On schwalbetires.com | In Schwalbe ToolKit |
|-----------|----------------------|---------------------|
| **Clarity** | Portfolio split into families (MARATHON, MOTION, HYBRID; MTB / Gravel / Road / City) | Group tools by **job** (shipping, phone, daily, help), not a flat grid |
| **Orientation** | Advisors (Tire Advisor, Tube Finder, Pressure Prof) as guided entry points | Hub **status** and **pinned recents** before browsing every card |
| **Trust** | Spec-heavy product cards, RRP/pricing, reflective/safety details | Operational metadata (due dates, session state, local/HTTPS) visible at hub level |
| **Restraint** | Pale brand field, ink typography, white cards on cool gray canvas | No decorative hero competing with alerts; pale blue as **field**, not wallpaper |
| **Motion / tech** | “Youth” display face on headlines; geometric UI type | Display weight on **page titles only**; UI stays neutral and readable |

ToolKit is **internal software**, not e-commerce. Match **color, type rhythm, and tone**; do not copy shop patterns (cart chrome, promotional carousels, dense product tables) unless a tool truly needs them.

---

## 2. Color system

Storefront tokens (from `:root` on schwalbetires.com) and ToolKit mappings:

### 2.1 Core brand

| Role | Storefront token | Hex | ToolKit token / usage |
|------|------------------|-----|------------------------|
| Brand field (primary) | `--sw-color-brand-primary` | `#DAEBF7` | `--brand-blue` → `#d4ebf8` (Supersign-aligned; treat as equivalent) |
| Brand field hover | `--sw-color-brand-primary-hover` | `#A7CFEC` | Hover on pale controls, e.g. `#c2e2f2` |
| Ink (secondary) | `--sw-color-brand-secondary` | `#050E15` | `--brand-ink` → `#080a0b` |
| Ink hover | `--sw-color-brand-secondary-hover` | `#0A1B29` | Primary button hover, e.g. `#26343b` |
| Page background | `--sw-background-color` | `#FCFDFE` | App canvas `#f5f8fa` (slightly cooler gray for long shifts) |
| Chrome / cards | (derived) | `#FFFFFF` | Sidebar, cards, panels |
| Borders | `--sw-border-color` | `#EDF1F4` | `#d6e1e7` / `#dfe6ef` in ToolKit (same family) |

**Rule:** Ink on pale blue is the signature pair (logo zone, selected nav, tool icons). White cards sit on gray or pale blue **sections**, not on busy imagery.

### 2.2 Text

| Role | Storefront | Hex | ToolKit guidance |
|------|------------|-----|------------------|
| Headlines / price | `--sw-headline-color`, `--sw-text-color` | `#050E15` | Headings and primary actions use `--brand-ink` |
| Body | `--sw-text-color` | `#050E15` | Body default `#202936`; secondary copy `#61717c`–`#72828d` |
| Muted / meta | — | — | Eyebrows, counts, timestamps: `#586e7a`–`#8892a0` |

Maintain **WCAG AA** contrast for body text on white; pale blue bands use **ink** headlines, not white-on-blue marketing copy (ToolKit already corrected this in Supersign styling).

### 2.3 Actions

| Role | Storefront | Hex | ToolKit |
|------|------------|-----|---------|
| Primary CTA fill | `--sw-color-buy-button` | `#050E15` | `.increment-button`, `.water-primary`, freight submit |
| Primary CTA label | `--sw-color-buy-button-text` | `#FFFFFF` | White on ink |
| Secondary | brand primary field | `#DAEBF7` | Secondary buttons, cancel, alignment actions |
| Focus ring | — | — | `#39738f` / `#0d7aa3` (visible on pale UI) |

### 2.4 Status (semantic)

Storefront defines functional colors; ToolKit extends them for operations:

| Meaning | Storefront reference | Suggested ToolKit use |
|---------|----------------------|------------------------|
| Info / highlight | `--sw-color-info` `#FFD363` | Sparingly; not a second brand color |
| Success | `--sw-color-success` `#56e39f` | “Ready”, completed steps |
| Warning / danger | `--sw-color-warning` / `--sw-color-danger` `#FF5A5F` | Destructive confirm; prefer **operational** water palette below for domain alerts |
| Water / picker overdue | — | `#ffe5e0` / `#bd493d` (existing `.water-*`) |
| Water due | — | `#fff0d8` / `#df9133` |
| Water upcoming | — | `#deeff4` / `#2a839f` |

Do not recolor operational alerts to match ecommerce red; keep **picker water** semantics stable across hub banner, nav badge, and calendar.

### 2.5 Theme chrome

- `theme-color` (PWA/browser): `#FCFDFE` on the consumer site; ToolKit may use the same for any future installable shell.

---

## 3. Typography

| Role | Schwalbe NA storefront | Schwalbe ToolKit (today) | Recommendation |
|------|------------------------|--------------------------|----------------|
| Headlines | `'Schwalbe Youth', Verdana, sans-serif` | Inter, heavy weights on `h1` | If licensed fonts are added: **Youth** for `h1`/`h2` only; otherwise Inter 650–750 with tight tracking |
| UI / body | `'URW Geometric', Verdana, sans-serif` | Inter | **Inter** or **URW Geometric** if embedded; avoid mixing more than two families |
| Monospace | — | System mono for shortcuts (`/`) | Keep for keyboard hints only |

### Scale (ToolKit)

Aligned with existing CSS:

- **Eyebrow:** 10px, uppercase, letter-spacing ~1.7px, semibold, muted ink-teal
- **H1 (hub):** 32px, letter-spacing −1.1px, weight 650–750
- **H2 (section):** 17–18px, weight 650
- **Card title:** 18px
- **Body:** 12–13px, line-height 1.6–1.75
- **Meta / footer:** 8–11px

**Do not** use display/type novelty in dense tables, calendar cells, or warehouse lists.

---

## 4. Layout and spacing

### Storefront breakpoints (reference)

`xs: 0` · `sm: 576` · `md: 768` · `lg: 992` · `xl: 1200` · `xxl: 1400`

ToolKit should honor **`md: 768`** as the floor/handheld breakpoint (Connect PWA, freight on phone), consistent with UI mockup direction **Floor mode**.

### Spatial rhythm

- **App shell:** Fixed sidebar (~220px desktop), top bar ~66px, main padding ~40px / 42px (tighten on short viewports).
- **Cards:** 11–14px radius, 1px cool border, **no** heavy drop shadows; hover = border shift to `#709caf` and light shadow (`#1a394b0d`).
- **Sections:** 24–33px vertical gap between hub banner replacement, toolbar, and grid.
- **Touch:** Minimum **44–48px** row height on floor workflows; match storefront tap generosity on phone routes.

### Grid

- Tool hub: **2 columns** default, **3** from ~1450px; shipping tools may use **single column list** in Operations-board layout.
- Content max-width ~1320px centered in main.

---

## 5. Components

### Navigation

- **Selected state:** Pale blue fill (`--brand-blue`), ink label, bold — mirrors brand field usage on site header zones.
- **Badges:** Small, numeric; alert badges use operational red (`nav-due-count`), not storefront sale red.

### Cards and lists

- **Consumer site:** Product tiles with image, variant text, price, RRP.
- **ToolKit:** Icon tile on pale blue, category eyebrow, short description, single “Open” affordance. Prefer **list rows with metadata** when status matters (water due, freight progress).

### Banners

- **Avoid** large marketing hero on the operational hub; consumer site uses editorial heroes for campaigns.
- Acceptable: **one-line** brand band (pale blue) + optional Supersign artwork at modest size, or status strip only.

### Forms

- White inputs, `#bfcfd8` / `#ccd6e3` borders, 7–8px radius, labels 11–12px semibold in `#425762`.
- Primary submit: ink fill; secondary: pale blue fill, ink text.

### Focus and accessibility

- Visible `outline` 3px, offset 3–5px (`#39738f`).
- Respect `prefers-reduced-motion: reduce` (already global in `styles.css`).
- Icon-only controls need `aria-label`; status must not rely on color alone (copy + badge).

---

## 6. Imagery and logo

- **Logo:** Official SVG from storefront CDN paths in theme (`schwalbe-logo` variants); ToolKit uses **Supersign** artwork where marketing supplied assets — keep on **pale blue**, not on busy gradients.
- **Product photos:** High contrast, real tires/context on consumer site; ToolKit tools use **simple icons** or screenshots in Library, not stock illustration.
- **No** purple gradients, glassmorphism, or generic “AI slop” palettes — brand is cool gray + pale blue + ink.

---

## 7. Voice and content

Mirror schwalbetires.com tone where it fits internal users:

- **Direct and capable:** “Find the right … in a few steps” → Tool hub search and advisors-style copy for wizards.
- **Safety and precision:** Name specs, states, and next actions (“action needed”, “local · HTTPS on”).
- **Avoid** checkout/marketing filler (“Rule the Rough”) on the hub; use **task language** (Ship, Scan, Schedule).

Sentence case for UI labels; uppercase only for **eyebrows** and **category labels** (matching existing `.eyebrow`, `.card-category`).

---

## 8. CSS token reference (ToolKit)

Implement and extend in `src/styles.css`:

```css
:root {
  /* Aligned with schwalbetires.com + Supersign */
  --brand-blue: #d4ebf8;        /* ~ --sw-color-brand-primary #DAEBF7 */
  --brand-blue-hover: #c2e2f2;  /* ~ --sw-color-brand-primary-hover */
  --brand-ink: #080a0b;         /* ~ --sw-color-brand-secondary #050E15 */
  --brand-ink-hover: #26343b;   /* ~ --sw-color-brand-secondary-hover */

  --surface-page: #f5f8fa;      /* ~ --sw-background-color #FCFDFE */
  --surface-card: #ffffff;
  --border-default: #d6e1e7;    /* ~ --sw-border-color #EDF1F4 */

  --text-primary: #202936;
  --text-secondary: #61717c;
  --text-muted: #72828d;

  --focus-ring: #39738f;
}
```

New UI should consume these variables rather than one-off hex values.

---

## 9. UI directions (hub)

Explored mockups (Operations board, Calm workspace, Floor mode) live in project design notes and the Canvas **Schwalbe Toolkit — 3 UI mockups**. Recommended combination:

1. **Desktop:** Status strip + grouped list (Operations).
2. **&lt;768px / PWA:** Large taps + bottom nav (Floor).
3. **From Calm workspace:** Slim brand line + pinned recents instead of a tall welcome banner.

All directions stay within this design language.

---

## 10. Sources and maintenance

| Source | Use |
|--------|-----|
| https://www.schwalbetires.com/ | Live brand colors, typography names, layout tone |
| `src/styles.css` | Implemented ToolKit tokens and components |
| Schwalbe Supersign / pale blue artwork | In-app brand marks |
| `docs/DESIGN_LANGUAGE.md` | This file — update when storefront theme or corporate brand changes |

When the public site theme changes, re-fetch `:root` custom properties from the homepage HTML and adjust §2 and §8 accordingly.

---

## 11. For agents — new or updated pages

**Read this file before any UI work.** Repository entry points:

| File | Purpose |
|------|---------|
| [`AGENTS.md`](../AGENTS.md) | Required checklist for coding agents |
| [`.cursor/rules/design-language.mdc`](../.cursor/rules/design-language.mdc) | Cursor rule for `src/**` and `web/**` UI |
| `src/styles.css` | Desktop Electron app styles and tokens |
| `web/src/styles.css` | Browser hub (`web/`) — keep tokens in sync with desktop |

### Standard desktop tool page

```tsx
<>
  <Link to="/" className="back-link"><ArrowLeft size={16} /> All tools</Link>
  <header className="page-heading">
    <div>
      <p className="eyebrow">CATEGORY IN CAPS</p>
      <h1>Tool name</h1>
      <p className="subtitle">One sentence on what this tool does.</p>
    </div>
    {/* optional icon */}
  </header>
  {error && <p role="alert" className="freight-error">{error}</p>}
  {/* freight-layout | water-layout | pallet-grid | library-layout | remote-access */}
</>
```

Admin-only routes (`/administration`, `/remote-access`) use the same **eyebrow + `page-heading` + `subtitle`** pattern; include `back-link` when the screen is not the hub.

### Reuse these classes (do not invent new colors)

| Pattern | Classes |
|---------|---------|
| White card panel | `freight-panel`, `water-panel`, `pallet-panel` |
| Errors | `freight-error`, `error-panel` |
| Primary / secondary button in panels | `water-primary`, `freight-panel` default + `btn-primary` / `btn-secondary` |
| Tables | `tool-data-table`, `status-text` + `success` / `danger` / `muted` |
| Emphasis / edit forms | `panel-emphasis`, `panel-form-header`, `panel-form-grid` |
| Activity log | `water-log`, `water-log-title` |

### Web hub (`web/`)

Same brand tokens and hub/tool card patterns. Inventory admin UI uses `inv-*` classes defined in `web/src/styles.css`; new web tools should follow `web/src/pages/ToolPage.tsx` and this document.