---
date: 2026-12-23
author: Claude
---

# Goal arrow on all formations, and the arrow under a veto (1222-A3)

Feature: FRM-71, FRM-09.

## Problem

An open Libra trade had no goal arrow. The decision 1218-A6.2 covered only 2618, TDF and OBO.

## Decisions (Halil)

- 1222-A3.1: Libra gets the same goal arrow. Target = `trade.tp1`, only in state `open`.
- 1222-A3.3 = C: when a veto check of the shown candidate is met, the goal arrow is grey, dotted (`1 6`), at opacity 0.55, without the flow animation, and the badge reads `veto · …`. This wins over the user's arrow colour, line colour and line style. Ring and verdict do not change.

- 1222-A3.4 (Halil: "if other formations are in this state, apply it to them too"): Double top/bottom and the six harmonics get the goal arrow. Harmonics: target `tp1`, after TP1 `tp2`; the tag "açık · pips" stays. Harmonics have no veto check.

## Lesson

The first design showed the normal arrow red and solid. The default settings are "arrow colour: grey" and a dashed distance line, so the first chosen variant (grey dashed under a veto) was not visible against the normal arrow. Take the default settings from `entrySettings.ts` and `lineStyle.ts` before you draw a design of an existing element.

## Open points

- Halil checks the look by eye on a live veto trade.
- A large-target AB=CD in state `tp12` can still run toward the big target. It has no arrow and no entry tag (the tag had this gap before).
- With "pip text beside the arrow" off, the badge reads only "veto".
- The harmonic goal arrow and the entry tag stand close together at the last candle. Halil checks it by eye.
