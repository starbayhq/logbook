// Reads the page and sends it on. A page of the extension may do that, whatever the site says. ADDRESS is that of the server this came from.
async function start(tabId, link) {
  const { title, url } = await chrome.tabs.get(tabId)
  let page = link ? { url: link } : { title, url }
  if (!link) try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: read })
    page = { ...result, title: result.title || title } // a PDF has its name only in the tab
  } catch { /* Chrome lets nobody read its own pages */ }
  send(page, 'https://ADDRESS/share', '_self')
}
const asked = new URLSearchParams(location.search)
start(Number(asked.get('tab')), asked.get('link'))
