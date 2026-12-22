---
date: 2026-12-23
author: Claude
---

# Goal arrow on Libra, and the arrow under a veto (1222-A3)

Feature: FRM-71, FRM-09.

## Problem

An open Libra trade had no goal arrow. The decision 1218-A6.2 covered only 2618, TDF and OBO.

## Decisions (Halil)

- 1222-A3.1: Libra gets the same goal arrow. Target = `trade.tp1`, only in state `open`.
- 1222-A3.3 = C: when a veto check of the shown candidate is met, the goal arrow of all four formations is grey, dotted (`1 6`), at opacity 0.55, without the flow animation, and the badge reads `veto · …`. This wins over the user's arrow colour, line colour and line style. Ring and verdict do not change.

## Lesson

The first design showed the normal arrow red and solid. The default settings are "arrow colour: grey" and a dashed distance line, so the first chosen variant (grey dashed under a veto) was not visible against the normal arrow. Take the default settings from `entrySettings.ts` and `lineStyle.ts` before you draw a design of an existing element.

## Open points

- Halil checks the look by eye on a live veto trade.
- With the badge off ("pip text beside the arrow"), only the dots and the opacity mark the veto.
- The harmonic formations have their own arrow; the veto does not change it.
- Double top/bottom has no goal arrow.
