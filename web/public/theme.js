// Runs before the first paint, so the page never flashes in the other theme.
window.logbookTheme = choice => {
  let theme = choice || 'system'
  try { // a browser that keeps nothing for a site does not even let it look
    if (choice) localStorage.setItem('logbook.theme', choice)
    theme = localStorage.getItem('logbook.theme') || theme
  } catch {}
  document.documentElement.dataset.theme = theme
  const dark = theme === 'dawn' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.querySelector('meta[name=theme-color]').content = dark ? '#1e282b' : '#fff8e9'
  return theme
}
window.logbookTheme()
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => window.logbookTheme())
