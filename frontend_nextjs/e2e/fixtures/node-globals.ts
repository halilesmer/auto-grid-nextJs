/**
 * Same web globals for tests without a browser on every Node version (SYS-24).
 *
 * CI runs Node 22, a developer machine can run a newer Node. Since Node 25 `localStorage` and `sessionStorage` exist in every process,
 * and code of the app that asks for them takes a different path than in CI: a test was green on the Mac and red in CI (PR 941).
 * playwright.config.ts calls this function when it is loaded. Playwright loads the config in the main process and in each worker process
 * before the first test file, so app modules that a test file imports never see these globals.
 *
 * A test that needs a storage puts its own one on `globalThis` (`Object.defineProperty`), as chart-rsi-review-lib.spec.ts does.
 * Tests with a browser are not affected: the page has its own globals.
 */
export const GLOBALS_NOT_IN_NODE_22 = ['localStorage', 'sessionStorage', 'Storage', 'CloseEvent', 'ErrorEvent', 'QuotaExceededError', 'URLPattern'] as const;

export function removeNewerNodeGlobals(target: object = globalThis) {
  for (const name of GLOBALS_NOT_IN_NODE_22) {
    // `delete` does not call the getter: reading `localStorage` on Node 25+ without `--localstorage-file` prints a warning
    if (name in target && !Reflect.deleteProperty(target, name)) throw new Error(`Node-Global ${name} lässt sich nicht entfernen`);
  }
}
