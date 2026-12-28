// The button, its key and the right click. Chrome lets the extension read a page only when somebody uses one of them there.
const save = (tab, link = '') => chrome.tabs.create({ url: 'send.html?' + new URLSearchParams({ tab: tab.id, link }), index: tab.index + 1, openerTabId: tab.id })

chrome.action.onClicked.addListener(tab => save(tab))
chrome.contextMenus.onClicked.addListener((info, tab) => save(tab, info.linkUrl))
chrome.runtime.onInstalled.addListener(() => chrome.contextMenus.create({ id: 'save', title: 'Save to Logbook', contexts: ['page', 'selection', 'link'] }))
