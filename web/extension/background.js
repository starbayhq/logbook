// The button, its key and the right click. Chrome lets this read a page only when somebody uses one of them there.
importScripts('page.js')

let waiting
async function save(tab, link) {
  waiting = { title: !link && tab.title || '', url: link ?? tab.url ?? '' }
  if (!link) try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: read })
    waiting = { ...result, title: result.title || waiting.title } // a PDF has its name only in the tab
  } catch { /* Chrome lets nobody read its own pages */ }
  await chrome.tabs.create({ url: 'send.html', index: tab.index + 1, openerTabId: tab.id })
}

chrome.action.onClicked.addListener(tab => save(tab))
chrome.contextMenus.onClicked.addListener((info, tab) => save(tab, info.linkUrl))
chrome.runtime.onInstalled.addListener(() => chrome.contextMenus.create({ id: 'save', title: 'Save to Logbook', contexts: ['page', 'selection', 'link'] }))
chrome.runtime.onMessage.addListener((_, from, answer) => answer(waiting))
