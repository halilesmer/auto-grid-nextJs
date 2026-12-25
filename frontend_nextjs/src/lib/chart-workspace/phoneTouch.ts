/**
 * Berührungsregeln des Telefon-Charts (UI-39, Plan 1224-A18.3), ohne DOM: ein Finger, seine Zeiten und seine Wege.
 * Langdruck 500 ms = Rechtsklick, zweiter Tipp binnen 350 ms = Doppelklick, ab 240 ms das Fadenkreuz. Die Anbindung an
 * Chart, Zeichnungen und Menüs macht `usePhoneTouch`; sie führt die Befehle aus, die hier zurückkommen.
 */
export const CROSSHAIR_MS = 240;
export const DOUBLE_TAP_MS = 350;
export const LONG_PRESS_MS = 500;
/** Mehr Weg als das ist ein Schieben */
export const SLOP_PX = 10;
/** Zwei Tipps weiter auseinander meinen nicht dasselbe Element */
export const DOUBLE_TAP_PX = 30;

export interface TouchPoint { x: number; y: number }
/** `chart`: Kerzenfläche und Oszillatoren · `axis`: Preis- und Zeitachse · `own`: Teil mit eigener Aufgabe (D-Karte, Ring) · `tool`: ein Zeichenwerkzeug ist gewählt */
export type TouchKind = 'chart' | 'axis' | 'own' | 'tool';
export type TouchCommand =
  /** Fadenkreuz öffnen, am Finger */
  | { type: 'open'; at: TouchPoint }
  /** Fadenkreuz folgt: Weg des Fingers seit dem Aufsetzen */
  | { type: 'move'; dx: number; dy: number }
  | { type: 'close' }
  /** Rechtsklick; der Aufrufer meldet mit `menuDone`, ob ein Menü aufging */
  | { type: 'menu'; at: TouchPoint; kind: TouchKind }
  | { type: 'tap'; at: TouchPoint; kind: TouchKind }
  | { type: 'double'; first: TouchPoint; at: TouchPoint; kind: TouchKind }
  /** Der Finger schiebt: ab jetzt weder Fadenkreuz noch Menü noch Tipp */
  | { type: 'pan' };

type Step = 'idle' | 'press' | 'pan' | 'follow' | 'held' | 'pinch';
const distance = (a: TouchPoint, b: TouchPoint) => Math.hypot(a.x - b.x, a.y - b.y);

export class PhoneTouch {
  /** Fadenkreuz offen; bleibt es über das Abheben hinaus */
  crosshair = false;
  private step: Step = 'idle';
  private start: TouchPoint = { x: 0, y: 0 };
  private since = 0;
  private kind: TouchKind = 'chart';
  /** Das Fadenkreuz stand schon, als der Finger kam: ein kurzer Tipp schließt nur */
  private wasOpen = false;
  private menuTried = false;
  /** Der Finger liegt auf einer gewählten Zeichnung und kann sie ziehen: dort öffnet kein Fadenkreuz */
  private grip = false;
  private last: { at: TouchPoint; time: number; kind: TouchKind } | null = null;

  /** Ein Finger drückt, und noch ist offen, was daraus wird */
  get pressing() { return this.step === 'press'; }

  down(at: TouchPoint, time: number, kind: TouchKind, grip = false) {
    this.step = 'press'; this.start = at; this.since = time; this.kind = kind;
    this.wasOpen = this.crosshair; this.menuTried = false; this.grip = grip;
  }

  /** Ein zweiter Finger: zoomen, sonst nichts */
  pinch() { this.step = 'pinch'; this.last = null; }

  cancel() { this.step = 'idle'; this.last = null; }

  /** Vergisst den letzten Tipp (er gehörte zu etwas anderem) */
  forgetTap() { this.last = null; }

  /** Käme ein Tipp hier und jetzt als zweiter? */
  secondTap(at: TouchPoint, time: number, kind: TouchKind): boolean {
    return !!this.last && this.last.kind === kind && time - this.last.time <= DOUBLE_TAP_MS && distance(this.last.at, at) <= DOUBLE_TAP_PX;
  }

  tick(time: number): TouchCommand[] {
    if (this.step !== 'press' || this.kind === 'tool') return [];
    const held = time - this.since;
    if (held >= LONG_PRESS_MS && !this.menuTried) {
      this.menuTried = true; this.last = null;
      return [{ type: 'menu', at: this.start, kind: this.kind }];
    }
    if (held >= CROSSHAIR_MS && this.kind === 'chart' && !this.crosshair && !this.grip) {
      this.crosshair = true; this.last = null;
      return [{ type: 'open', at: this.start }];
    }
    return [];
  }

  /** Ging beim Langdruck ein Menü auf, schließt das Fadenkreuz, und der Finger tut bis zum Abheben nichts mehr */
  menuDone(opened: boolean): TouchCommand[] {
    if (!opened) return [];
    this.step = 'held';
    return this.close();
  }

  close(): TouchCommand[] {
    if (!this.crosshair) return [];
    this.crosshair = false;
    return [{ type: 'close' }];
  }

  move(at: TouchPoint): TouchCommand[] {
    if (this.step === 'press') {
      if (distance(at, this.start) <= SLOP_PX) return [];
      this.last = null;
      if (this.crosshair) this.step = 'follow';
      else { this.step = 'pan'; return this.kind === 'tool' ? [] : [{ type: 'pan' }]; }
    }
    return this.step === 'follow' ? [{ type: 'move', dx: at.x - this.start.x, dy: at.y - this.start.y }] : [];
  }

  up(time: number): TouchCommand[] {
    const { step, kind, start } = this;
    this.step = 'idle';
    if (step !== 'press' || this.menuTried) return [];
    const quick = time - this.since < CROSSHAIR_MS;
    if (this.wasOpen) { this.last = null; return quick ? this.close() : []; }
    if (!quick && kind !== 'own') return [];
    // Ein Werkzeug setzt seinen Punkt selbst (beim Aufsetzen); nur der Doppeltipp, der eine Linie beendet, kommt von hier
    const tap: TouchCommand[] = kind === 'tool' ? [] : [{ type: 'tap', at: start, kind }];
    const first = this.last;
    if (first && first.kind === kind && time - first.time <= DOUBLE_TAP_MS && distance(first.at, start) <= DOUBLE_TAP_PX) {
      this.last = null;
      return [...tap, { type: 'double', first: first.at, at: start, kind }];
    }
    this.last = { at: start, time, kind };
    return tap;
  }
}
