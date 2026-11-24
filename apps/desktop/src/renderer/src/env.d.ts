import type { OyakataApi } from '../../shared/api'

declare global {
  interface Window {
    oyakata: OyakataApi
  }
}

export {}
