# Card panel opens on the left of Favourites (1201-A1)

Date: 2026-12-01. Features: UI-22, FRM-29, FRM-37. Design approved by Halil the same day (prototype Artifact `FMuhSMFYgw2LgqKG4dXEdF`).

## Decisions

- **1201-A1.1** A click on a Favourites row opens the product in the chart (as before). The card opens on the left of Favourites. If the card was closed, the tab is "Conditions".
- **1201-A1.2** While the card is open, a click on the same product closes the card. The chart stays on that product. The row stays selected.
- **1201-A1.3** While the card is open, a click on another product moves the card to that product. The card stays open. The tab does not change.
- **1201-A1.4** A change of timeframe or formation keeps the card open. The card shows what the chart shows, also when the product leaves the filtered list.
- **1201-A1.5** The "Card" rail button opens and closes the card on its own. Both rail buttons can be pressed (`aria-pressed`) at the same time. The last card tab is stored (`tab` in the sidebar state).
- **1201-A1.6** When Favourites close, the card stays open and moves to the rail.
- **1201-A1.7** Panels narrow the chart. They never cover it. From 1024 px, left to right: chart, card (288 px), Favourites (288 px), rail (40 px). With two panels the chart gets `lg:right-154` (616 px).
- **1201-A1.8** The row with the open card has an inset 2 px `--primary` line on the left and `aria-expanded="true"`.

## Change

- `useFormationSidebar`: state is now `{card, favorites, tab}`. `tab` is the last card tab, never "favorites". The old `{open, tab}` value in `grid-robot-formation-sidebar` is still read: `open` with tab "favorites" gives `favorites: true`, `open` with another tab gives `card: true`. Below 1024 px the floating card still shows one panel with four tabs (`open`, `tab`, `selectTab`, `setOpen` map to the new state).
- `ChartSideRail` shows two panels (`data-panel="card"` and `data-panel="favorites"`). `ChartPage` takes `panelCount` (0, 1 or 2) instead of `panelShown`.
- `OneChart.openFavorite` closes the card on a second click of the same product (only from 1024 px). The mobile code path is unchanged.
- Tests: the old "one panel" tests of UI-22 and FRM-37 changed to the new behaviour; new FRM-29 tests cover open, close, switch, slide to the rail, 616 px and the old storage format.

## Screenshots (1440×900, dark theme)

- `images/2026-12-01-card-panel-1-card-closed.png`: Favourites open, card closed.
- `images/2026-12-01-card-panel-2-two-panels.png`: card and Favourites open. The EURUSD row has the 2 px primary line.
- `images/2026-12-01-card-panel-3-card-only.png`: Favourites closed, card moved to the rail.
