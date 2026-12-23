import type { MouseEvent } from 'react'

/**
 * For the rows of a list that keys choose from too (`onMouseMove`): only a pointer that really moved
 * chooses. A list opening or scrolling under a resting pointer sends mouse events as well, and would
 * take the choice from the keys.
 */
export const onPointerMoved = (choose: () => void) => (e: MouseEvent): void => {
  if (e.movementX || e.movementY) choose()
}
