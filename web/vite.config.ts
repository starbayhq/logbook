import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig, type Plugin } from 'vite'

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
        const add = (name: string, data: string | Uint8Array) => { files.push(name); hash.update(name).update(data) }
        for (const file of Object.values(bundle)) add('/' + file.fileName, file.type === 'chunk' ? file.code : file.source)
        for (const entry of readdirSync(publicDir, { recursive: true, withFileTypes: true })) {
          const path = join(entry.parentPath, entry.name)
          const name = '/' + relative(publicDir, path)
          if (entry.isFile() && !entry.name.startsWith('.') && !name.startsWith('/licenses/')) add(name, readFileSync(path))
        }
        const source = readFileSync(join(root, 'src/sw.js'), 'utf8')
        const version = hash.update(source).digest('hex').slice(0, 12)
        this.emitFile({
          type: 'asset', fileName: 'sw.js',
          source: source.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files.sort())),
        })
      },
    },
  }
}

export default defineConfig({
  plugins: [svelte(), serviceWorker()],
  build: {
    target: ['chrome120', 'safari17.5', 'firefox121'],
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
  server: { proxy: { '/api': 'http://127.0.0.1:1248' } },
})
