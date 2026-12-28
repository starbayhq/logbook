// A page of the extension may send the form, whatever the site says. ADDRESS is that of the server this came from.
chrome.runtime.sendMessage('').then(page => send(page, 'https://ADDRESS/share', '_self'))
