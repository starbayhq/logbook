/// <reference types="svelte" />
/// <reference types="vite/client" />
interface Window {
  /** From public/theme.js. Without a choice it returns the current one. */
  logbookTheme: (choice?: 'system' | 'day' | 'dawn') => 'system' | 'day' | 'dawn'
}
