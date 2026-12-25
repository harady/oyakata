/** The items of the shown tab's right-click menu, in order; one that opens a list is `Name[first|second]`. */
export async function tabMenuItems(page) {
  await page.locator('.pane .tab.on').first().click({ button: 'right' })
  await page.locator('.tab-menu').waitFor()
  // The editors found here are asked for when a menu first opens, and come into it a moment later.
  await page.locator('.tab-menu').getByRole('menuitem', { name: 'Open in', exact: true }).waitFor({ timeout: 4000 }).catch(() => {})
  const rows = page.locator('.tab-menu > .menu-list > :is(.menu-item, .submenu-anchor)')
  const names = () => rows.evaluateAll((all) => all.map((row) => row.querySelector('.mi-label')?.textContent).join())
  const soon = { timeout: 3000 }
  const read = async () => {
    const before = await names()
    const items = []
    for (let i = 0; i < (await rows.count()); i++) {
      const row = rows.nth(i)
      if (await row.evaluate((e) => e.classList.contains('submenu-anchor'), null, soon)) {
        const opener = row.locator(':scope > .menu-item')
        await opener.hover(soon)
        items.push(`${await opener.locator('.mi-label').innerText(soon)}[${(await row.locator('.submenu .mi-label').allInnerTexts()).join('|')}]`)
      } else items.push(await row.locator('.mi-label').innerText(soon))
    }
    if ((await names()) !== before) throw new Error('The menu changed while it was read')
    return items
  }
  // Hand off to goes away once no agent for it is found, maybe while the items are read: they are read again then.
  const items = await read().catch(read).catch(read)
  await page.keyboard.press('Escape')
  return items
}
