import { Component, useEffect, useLayoutEffect, useState, type ErrorInfo, type ReactNode } from 'react'
import { t } from './i18n'
import { errorLine, logPageProblem } from './pageProblems'

export type ErrorPlace = 'pane' | 'sidebar' | 'right-sidebar' | 'app'

const TITLE: Record<ErrorPlace, string> = {
  pane: 'This pane hit an error.',
  sidebar: 'The sidebar hit an error.',
  'right-sidebar': 'The right sidebar hit an error.',
  app: 'Oyakata hit an error.',
}

/** The class that keeps the failed part's place in the window. */
const FRAME: Record<ErrorPlace, string> = { pane: 'pane', sidebar: 'sidebar', 'right-sidebar': 'right-side', app: 'app' }

/** A part that fails again this soon after Retry is not helped by retrying. */
const AGAIN_AT_ONCE = 5000

/** `onClose` closes the failed part, for one that can be closed. */
type Props = { place: ErrorPlace; resetKey?: string | null; onClose?: () => void; children: ReactNode }
type State = { failed: boolean; again: boolean; resetKey: string | null | undefined }

/**
 * Keeps a part that fails to draw from taking the window with it: React removes the whole tree
 * on an error nothing catches. Only the user retries, so a part that keeps failing cannot loop.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, again: false, resetKey: this.props.resetKey }
  private retried = 0

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { failed: false, again: false, resetKey: props.resetKey }
  }

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    logPageProblem(errorLine(`A part of a page failed (${this.props.place})`, error, info.componentStack))
    this.setState({ again: Date.now() - this.retried < AGAIN_AT_ONCE })
  }

  private retry = (): void => {
    this.retried = Date.now()
    this.setState({ failed: false, again: false })
  }

  render(): ReactNode {
    const { place, children } = this.props
    if (!this.state.failed) {
      return (
        <>
          {children}
          {TESTING && <TestBreak id={place === 'pane' ? `pane:${this.props.resetKey ?? ''}` : place} />}
        </>
      )
    }
    return (
      <div className={`${FRAME[place]} render-error`} role="alert">
        <strong>{t(TITLE[place])}</strong>
        {place !== 'app' && <span>{t('The rest of the app is still running.')}</span>}
        <span className="render-error-actions">
          {place !== 'app' && <button type="button" className="mini" onClick={this.retry}>{t('Retry')}</button>}
          {(place === 'app' || this.state.again) && <button type="button" className="mini" onClick={() => window.oyakata.menuAction('reload')}>{t('Reload')}</button>}
          {this.props.onClose && <button type="button" className="mini" onClick={this.props.onClose}>{t('Close')}</button>}
        </span>
      </div>
    )
  }
}

// Only in a test run, whose window is hidden: a test asks a part to fail the way one once did,
// by setting state from a layout effect without end.
const TESTING = new URLSearchParams(window.location.search).get('test') === '1'

function TestBreak(props: { id: string }) {
  const [turns, setTurns] = useState(0)
  useEffect(() => {
    const onBreak = (e: Event): void => {
      if ((e as CustomEvent<string>).detail === props.id) setTurns(1)
    }
    window.addEventListener('oyakata-test-break', onBreak)
    return () => window.removeEventListener('oyakata-test-break', onBreak)
  }, [props.id])
  useLayoutEffect(() => {
    if (turns) setTurns(turns + 1)
  }, [turns])
  return null
}
