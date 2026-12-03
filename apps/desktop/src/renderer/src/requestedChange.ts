import { createContext } from 'react'
import type { OpenChangeRequest } from '@oyakata/core'

export const RequestedChangeContext = createContext<{ request: OpenChangeRequest; shown: () => void } | null>(null)
