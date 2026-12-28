// Exercise the same accessible room control as the player, including the
// option list and the selected value after the list closes.
export function roomPicker(page, number) {
  const picker = page.getByRole('combobox', { name: '选择房间', exact: true })
  return number == null ? picker : picker.and(page.locator('[data-room="' + number + '"]'))
}

export const roomNumber = (page) => roomPicker(page).getAttribute('data-room')

export async function chooseRoom(page, number) {
  await roomPicker(page).click()
  const list = page.getByRole('listbox')
  await list
    .getByRole('option', { name: number + ' 号房间', exact: true })
    .and(page.locator('[data-room="' + number + '"]'))
    .click()
  await list.waitFor({ state: 'hidden' })
  await roomPicker(page, number).waitFor()
}
