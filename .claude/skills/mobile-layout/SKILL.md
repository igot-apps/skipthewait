---
name: mobile-layout
description: Check and fix SkipTheWait phone layouts so it feels like a native app and no button is hidden or blocked — dialogs covered by the sticky top bar, buttons pushed off-screen, taps landing on the wrong thing, rubber-band bounce, iPhone input zoom. Use when building or changing any page, dialog, sheet or fixed bar in the frontend, when the user reports something they can't see or tap on a phone, or when asked to audit one page or all pages for mobile problems.
---

# Mobile layout: app-like, no hidden or blocked buttons

Adapted from the HotelPMS (HideOut24) mobile-layout skill. Every button must be visible and tappable on a phone (375×812 and smaller), in the browser and in the installed app (Home Screen) on iPhone and Android.

## App feel (already set globally in `frontend/src/index.css` — keep it)

- `html, body { overscroll-behavior: none }`: no rubber-band bounce or pull-to-refresh drag of the whole page. Scrolling panels add `overscroll-contain` so scrolling them never drags the page behind.
- No grey tap flash, `touch-action: manipulation` on controls (no double-tap zoom delay).
- Inputs are 16px on phones, so iPhone doesn't zoom in when one is focused. Don't override this with `text-xs`/`text-sm` on inputs.
- In the installed app, buttons and navigation can't be text-selected or long-pressed.
- `viewport-fit=cover` is on: anything fixed or sticky at the top or bottom pads with `env(safe-area-inset-top|bottom)`.

## Rules for every page and dialog

1. **Dialogs cover the whole screen.** Backdrop is `fixed inset-0` with `z-40`/`z-50`, above the sticky phone top bar in `Shell.tsx` (`z-30`).
   - Never put `-webkit-overflow-scrolling: touch`, `transform`, `filter`, `backdrop-filter`, `perspective`, `contain` or `will-change: transform` on an element that wraps a dialog. On iPhone these trap the dialog inside that element. If a dialog must live inside such a wrapper, render it with `createPortal(…, document.body)`.
2. **Mark every dialog** with `role="dialog" aria-modal="true"`. Use the shared `Modal`, `Drawer` or `Confirm` from `components/ui/ui.tsx` — they already are.
3. **Dialogs fit and scroll.** Cap the panel with `max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain`. Use `dvh`/`min-h-dvh`, never `vh`, `h-screen` or `min-h-screen`: on phones `vh` includes the browser bars.
4. **Action buttons stay reachable.** Put them at the end of the scrolling panel or in the sticky footer inside it (as `Modal` does), never in a separate fixed bar.
5. **Fixed or sticky bars** respect `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)`.
6. **Tap targets** are at least 44px (`min-h-11 min-w-11`) for primary phone controls.
7. **Nothing makes the page wider than the screen.** Grid children get `min-width: 0` globally (`index.css`); wide tables sit in `.table-wrap` so they scroll on their own. Check `document.documentElement.scrollWidth === clientWidth` at 375px.
8. **Clickable cards** are real `<button>`s with a hover and focus style and `cursor-pointer` (see `Stat` with `onClick`).

## Check one page or all pages

From the repo root:

```bash
node .claude/skills/mobile-layout/scripts/check-mobile-layout.mjs
```

```bash
node .claude/skills/mobile-layout/scripts/check-mobile-layout.mjs frontend/src/pages/owner/LivePage.tsx
```

- No argument checks all of `frontend/src`; a file or folder checks only those.
- **ERROR** (`ios-scroll-trap`) must be fixed. **WARN** (`unmarked-overlay`, `no-scroll`, `vh-height`) should be fixed unless there's a clear reason.
- The source check can't see runtime wrapper styles, so also run the browser probe on anything you changed.

## Browser probe (exact, per dialog)

1. Start the `api` and `frontend` preview servers, set the browser to the mobile preset (375×812).
2. Open the page and the dialog, then run the whole of `scripts/probe-dialog.js` in the page (browser JavaScript tool). `ok: true` means every control in the open dialog can be seen and tapped; otherwise `problems[]` names the cause.
3. Repeat for each dialog you touched. For a full audit go through customer (shop, ticket, My tickets), barber, owner and admin pages.

## Fixing

- Fix the cause (trapping style, missing scroll, `vh`), not the symptom (ever-higher z-index).
- Layout classes only; don't change business logic.
- Afterwards rerun the source check, the probe, and `cd frontend && npx vite build`.
- Tell the user it still needs a check on a real iPhone and Android phone; an installed app picks up changes after it is closed and reopened.
