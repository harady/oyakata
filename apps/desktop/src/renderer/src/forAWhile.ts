import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Something shown for a while, then gone, such as "Copied" on a button or "Sent" in a bar: `show`
 * shows a value for `ms`, in place of what was shown, and null is given back once it is over.
 */
export function useForAWhile<T>(ms: number): [shown: T | null, show: (value: T) => void] {
  const [shown, setShown] = useState<T | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const show = useCallback((value: T) => {
    setShown(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setShown(null), ms)
  }, [ms])
  return [shown, show]
}
