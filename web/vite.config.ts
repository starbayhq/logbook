import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { brotliCompressSync } from 'node:zlib'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig, minifySync, normalizePath, type Plugin } from 'vite'

const target = ['chrome120', 'safari17.5', 'firefox121']

// These scripts run outside the module graph. Script mode preserves read and send for the bookmark.
function minified(file: string) {
  const { code, errors } = minifySync(file, readFileSync(file, 'utf8'), { module: false, compress: { target } })
  if (errors.length) throw new Error(file + ': ' + errors[0].message)
  return code
}

/** Adds what other programs run, so that every server has the one that belongs to it: the extension for Chrome, and
 *  the script that puts Quick Log on a key. That gets desktop/logbook-entry into it, as desktop/check-quick-log.sh does. */
function desktop(): Plugin {
  const [script, program] = ['quick-log.sh', 'logbook-entry'].map(name => readFileSync(join(import.meta.dirname, '../desktop', name), 'utf8'))
  const parts = script.split('\n@logbook-entry@\n'), extension = join(import.meta.dirname, 'extension')
  const page = normalizePath(join(extension, 'page.js'))
  return {
    name: 'logbook-desktop',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      if (id !== page + '?raw') return
      this.addWatchFile(page)
      return 'export default ' + JSON.stringify(minified(page))
    },
    generateBundle() {
      if (parts.length !== 2 || program.includes('end of logbook-entry')) this.error('desktop/quick-log.sh has no place for logbook-entry')
      this.emitFile({ type: 'asset', fileName: 'desktop/quick-log.sh', source: parts.join('\n' + program) })
      for (const name of readdirSync(extension)) this.emitFile({ type: 'asset', fileName: 'desktop/extension/' + name, source: readFileSync(join(extension, name)) })
      this.emitFile({ type: 'asset', fileName: 'desktop/extension/icon.png', source: readFileSync(join(import.meta.dirname, 'public/icons/icon-192.png')) })
    },
  }
}

/** Writes sw.js with the name of every file the app needs to start offline. */
function serviceWorker(): Plugin {
  let root = ''
  let publicDir = ''
  return {
    name: 'logbook-service-worker',
    apply: 'build',
    configResolved(config) { root = config.root; publicDir = config.publicDir },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const hash = createHash('sha256')
        const files: string[] = []
        // The server sends the compressed copy under the original URL.
        const brotli = (name: string, data: string | Uint8Array) =>
          this.emitFile({ type: 'asset', fileName: name + '.br', source: brotliCompressSync(data) })
        const add = (name: string, data: string | Uint8Array) => {
          if (name.startsWith('/desktop/')) return // for a terminal
          files.push(name)
          hash.update(name).update(data)
          if (/\.(js|css|html|svg|webmanifest)$/.test(name)) brotli(name.slice(1), data)
        }
        for (const file of Object.values(bundle)) add('/' + file.fileName, file.type === 'chunk' ? file.code : file.source)
        for (const entry of readdirSync(publicDir, { recursive: true, withFileTypes: true })) {
          const path = join(entry.parentPath, entry.name)
          const name = '/' + normalizePath(relative(publicDir, path))
          if (entry.isFile() && !entry.name.startsWith('.') && !name.startsWith('/licenses/')) add(name, readFileSync(path))
        }
        const page = bundle['index.html']
        if (page?.type !== 'asset') this.error('Missing index.html')
        const index = createHash('sha256').update(page.source).digest('base64')
        const source = minified(join(root, 'src/sw.js'))
        const version = hash.update(source).digest('hex').slice(0, 12)
        const worker = source.replace('__VERSION__', version).replace('__INDEX__', index).replace('__FILES__', JSON.stringify(files.sort()))
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: worker })
        brotli('sw.js', worker)
      },
    },
  }
}

export default defineConfig({
  plugins: [svelte({ compilerOptions: { cssHash: ({ filename, hash }) => 's' + hash(filename) } }), desktop(), serviceWorker()],
  build: {
    target,
    // WebKit can ignore focus after a menu closes while a dialog's CSS is loading.
    cssCodeSplit: false,
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
  server: { proxy: { '/api': 'http://127.0.0.1:1248', '/desktop': 'http://127.0.0.1:1248' } },
})
