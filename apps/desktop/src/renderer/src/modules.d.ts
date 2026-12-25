// Modules the bundler makes or that come without types.

// A script built to run as a web worker (Vite's `?worker`): the class that starts one.
declare module '*?worker' {
  const WorkerClass: new () => Worker
  export default WorkerClass
}

// The editor's languages: each registered with its colors read when a file of it is opened.
declare module 'monaco-editor/basic-languages/monaco.contribution'
declare module 'monaco-editor/editor/standalone/browser/quickAccess/standaloneGotoLineQuickAccess'
declare module 'monaco-editor/editor/contrib/contextmenu/browser/contextmenu'
declare module 'monaco-editor/editor/contrib/wordOperations/browser/wordOperations'
declare module 'monaco-editor/editor/contrib/gotoSymbol/browser/goToCommands'
declare module 'monaco-editor/editor/contrib/gotoSymbol/browser/link/goToDefinitionAtPosition'
declare module 'monaco-editor/editor/standalone/browser/referenceSearch/standaloneReferenceSearch'
declare module 'monaco-editor/editor/contrib/find/browser/findController'
declare module 'monaco-editor/editor/contrib/comment/browser/comment'
declare module 'monaco-editor/editor/contrib/linesOperations/browser/linesOperations'
declare module 'monaco-editor/editor/contrib/multicursor/browser/multicursor'
// Its words in Japanese, which it reads as it is loaded.
declare module 'monaco-editor/nls/lang/ja'
