import { panesOf, tabsOf, type LayoutNode } from '@oyakata/core'

/** The folder the right sidebar showed last, and of which tab in which workbench. */
export interface SideFolderShown {
  workbenchId: string
  tabId: string
  folder: string
}

/**
 * The folder the right sidebar shows for a pane with none of its own (an empty pane, a browser's): the one it
 * showed last, while the tab it was of is still in this workbench and that folder is still there. In another
 * workbench, or with that tab closed or its folder gone, there is none, so an old folder is never shown.
 */
export function keptSideFolder(
  shown: SideFolderShown | null,
  workbench: { id: string; layout: LayoutNode },
  folderGone: (tabId: string) => boolean,
): string | null {
  if (!shown || shown.workbenchId !== workbench.id || folderGone(shown.tabId)) return null
  return panesOf(workbench.layout).some((pane) => tabsOf(pane).includes(shown.tabId)) ? shown.folder : null
}
