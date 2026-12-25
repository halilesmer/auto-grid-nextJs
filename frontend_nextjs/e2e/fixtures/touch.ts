/**
 * Echte Berührungen für Tests (CDP `Input.dispatchTouchEvent`, nicht mit der Maus nachgeahmt): Tipp, Doppeltipp, Langdruck, Schieben, zwei
 * Finger. Der Test braucht `test.use({ hasTouch: true })`. Der Browser erzeugt daraus pointer- und touch-Ereignisse wie auf dem Telefon, aber
 * kein eigenes `contextmenu`; das liefert `nativeLongPress` (Android: `Input.synthesizeTapGesture`).
 */
import type { CDPSession, Page } from '@playwright/test';

export type Pt = { x: number; y: number };
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export class Finger {
  private constructor(readonly page: Page, private readonly cdp: CDPSession) {}
  static async on(page: Page) { return new Finger(page, await page.context().newCDPSession(page)); }

  /** `at`: Zeitstempel des Ereignisses in ms (sonst jetzt), damit ein Tipp auch auf einem ausgelasteten Rechner ein kurzer Tipp ist */
  private send(type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', points: Pt[], at?: number) {
    return this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ ...p, id })), ...(at === undefined ? {} : { timestamp: at / 1000 }) });
  }
  down(...points: Pt[]) { return this.send('touchStart', points); }
  move(...points: Pt[]) { return this.send('touchMove', points); }
  up() { return this.send('touchEnd', []); }
  /** Nur der zweite Finger hebt ab, der erste bleibt liegen */
  liftSecond(p: Pt) { return this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ ...p, id: 1 }] }); }
  cancel() { return this.send('touchCancel', []); }

  /** Beide Ereignisse gehen zusammen hinaus: dazwischen liegt keine Laufzeit zum Browser, nur der Zeitstempel sagt 40 ms */
  async tap(p: Pt, at = Date.now()) { await Promise.all([this.send('touchStart', [p], at), this.send('touchEnd', [], at + 40)]); }
  /** `gap`: vom Abheben des ersten bis zum Aufsetzen des zweiten Tipps */
  async doubleTap(p: Pt, gap = 120, second = p) {
    const at = Date.now();
    await this.tap(p, at); await wait(Math.max(0, at + 40 + gap - Date.now())); await this.tap(second, at + 40 + gap);
  }
  /** Finger bleibt liegen; ohne `up` */
  async hold(p: Pt, ms: number) { await this.down(p); await wait(ms); }
  async press(p: Pt, ms: number) { await this.hold(p, ms); await this.up(); }
  /** Weg in Schritten, Finger liegt schon */
  async slide(from: Pt, to: Pt, steps = 8) {
    for (let i = 1; i <= steps; i++) { await this.move({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }); await wait(16); }
  }
  /** Aufsetzen und die erste Bewegung gehen zusammen hinaus: ein Schieben, das der Browser auch bei hoher Last nicht für einen Langdruck hält */
  async drag(from: Pt, to: Pt, steps = 8) { await this.startMove(from, to); await this.slide(from, to, steps); await this.up(); }
  /** Setzt auf und ist sofort `first` px in Richtung `to` unterwegs (mehr als die 15 px, die Chromium selbst schluckt) */
  async startMove(from: Pt, to: Pt, first = 20) {
    const way = Math.hypot(to.x - from.x, to.y - from.y) || 1, part = Math.min(1, first / way);
    await Promise.all([this.down(from), this.move({ x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part })]);
  }
  /** Langdruck, wie ihn der Browser selbst erkennt: mit eigenem `contextmenu` */
  nativeLongPress(p: Pt, ms = 800) { return this.cdp.send('Input.synthesizeTapGesture', { x: p.x, y: p.y, duration: ms, tapCount: 1, gestureSourceType: 'touch' }); }
}
