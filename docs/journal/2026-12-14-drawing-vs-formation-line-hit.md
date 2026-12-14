# Drawing vs. formation line: the nearer line gets the pointer (ANA-25)

- Symptom: a Fibonacci level under a formation line could not be selected.
- Cause: the SVG hit strokes of a formation (14 px) are above the chart canvas, so the drawing library never got the pointer there.
- Fix: `FormationLayer` compares the distance to the nearest formation hit line with `drawingDistance()` (`fibHit.ts`). If the drawing is nearer or equal, the hit strokes release the pointer.
- Rule: Fib counts only on its level lines. Straight lines count with their distance. All other drawings (areas, patterns) have priority.
- Test: `e2e/mocked/chart-tool-over-formation-line.spec.ts` (Fib level and horizontal line, 4 px below a formation line).
