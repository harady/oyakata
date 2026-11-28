// Side-effect stylesheet imports are handled by Vite.
declare module '*.css'

// Images imported from the bundle resolve to their URL (Vite).
declare module '*.svg' {
  const url: string
  export default url
}
