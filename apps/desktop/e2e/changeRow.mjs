/**
 * Presses a button of a file's row in Changes, pointing at the row first as a person does: on a closed
 * row the buttons show only then. The point is over the file's name.
 */
export async function pressInRow(button, options) {
  await button.locator('xpath=ancestor::div[contains(@class,"changes-file-heading")][1]').hover({ position: { x: 40, y: 8 } })
  await button.click(options)
}
