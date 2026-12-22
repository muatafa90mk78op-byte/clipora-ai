---
name: glass-studio
description: The owner's chosen house style for every website and dashboard — floating glass over a room of colored light, lit controls, and pages that change by losing and regaining focus. Use for any new site, page or redesign for this owner unless they ask for another look.
---

# Glass studio

Chosen by the owner from 22 screenshots of UI reels (code.xr, December 2026): glass dashboards, glassy and curved sidebars,
liquid-glass sign-in, lamp sign-in, sun/moon switch, upload animation, ring-and-week dashboards.
Take the ideas; never copy that designer's code, images, names or sample numbers.
Working example: the last two layers of `apps/web/public/styles.css` ("The studio", "The studio, second pass").

## The room
- One full-window field of colored light behind everything: two related hues, large and soft, brighter at one edge. It is fixed; content scrolls over it.
- Give each brand its own two hues. A photo of a calm real place (window, wood, plants) also works, blurred enough that text stays readable.

## The panes
- Three floating panes with equal 16px gaps: menu, top bar, work area. Radius 26–30px outside, 18–22px for tiles inside, full pill for buttons.
- A pane is the background color at about 50%, a 1px light edge, and a bright inner top line. Blur only what content scrolls under (cheap on phones).
- Surfaces inside a pane are lighter glass, never dark boxes. Near-black "ink" marks the one selected or main thing.

## Layout
- One lead tile, larger and richer (a jewel color, a big number or headline), beside quieter ones. Never a row of identical cards.
- Menu: grouped links, count badges, account or plan tile at the bottom. Top bar: wide search with Ctrl+K, round actions, avatar with name and role.
- Phones: the menu becomes a floating bottom bar; the work pane disappears and the room is dimmed instead.

## Things that respond (all under 600ms, off for reduced motion)
- Page change: glass stays, content blurs out, then comes into focus piece by piece. Background refreshes never animate.
- The menu's lit pill slides to the new page. The theme switch is a real switch with a glowing sun or moon.
- File drop: sheets open when a file comes near, then true upload progress.
- Light belongs to what is on: glow only for active controls and gauges.

## Always
- Real data only; no invented numbers, charts or testimonials. Text contrast at least 4.5:1 on the glass, checked in dark and light.
- Arabic RTL first, 8px spacing grid, screenshots at 1440 and 390 before and after.
