import type { Page } from '@playwright/test';

/** Storage key and Web Lock of the chart workspace (useChartWorkspaceStore.ts) */
export const WORKSPACE_KEY = 'chartfo-chart-workspaces-v1';
const WORKSPACE_LOCK = 'chart-workspace-storage';

/**
 * Reads the stored chart workspace after all writes that the page has already started.
 *
 * The page writes the store inside a Web Lock: a change is on the screen first and in `localStorage` a moment later. A test that saw the
 * change on the screen and then read `localStorage` directly could read the old record (chart-toolbar-groups, CI run 52439840880). Web
 * Locks are granted in the order of the requests, so a read that asks for the same lock comes after the write.
 */
export const readWorkspace = (page: Page) => page.evaluate(
  ([key, lock]) => navigator.locks.request(lock, () => JSON.parse(localStorage.getItem(key) || '{}')),
  [WORKSPACE_KEY, WORKSPACE_LOCK] as const,
);
/** Saved places of the toolbar packages; `null` while nothing is saved */
export const readDockLayout = async (page: Page) => (await readWorkspace(page)).dockLayout ?? null;
