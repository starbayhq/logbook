// Runs before the first paint, so the page never flashes in the other theme.
window.logbookTheme = choice => {
  if (choice) localStorage.setItem('logbook.theme', choice)
  const theme = localStorage.getItem('logbook.theme') || 'system'
  document.documentElement.dataset.theme = theme
  const dark = theme === 'dawn' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.querySelector('meta[name=theme-color]').content = dark ? '#1e282b' : '#fff8e9'
  return theme
}
window.logbookTheme()
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => window.logbookTheme())
