// Made-up notes for tests, pictures and the trial.
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>>>endobj
4 0 obj<</Length 39>>stream
BT /F 24 Tf 40 100 Td (Pier plan) Tj ET
endstream endobj
trailer<</Root 1 0 R>>
`

const HOUR = 3_600_000

export const SAMPLE: [path: string, hoursAgo: number, text: string][] = [
  ['Logs/2026-12-23-091204.md', 1, 'Harbor launch moved to Friday\n\nAsk Sam to check the backups before the crew comes on board.\n\n- [x] move the docking slot\n- [ ] tell the **night watch**\n- [ ] check the star chart\n\n67 miles to km\n2 + 12 * 3 =\n'],
  ['Logs/2026-12-23-083015.md', 2, 'Paint for the hull\n\n2 tins of dawn white, 1 of apricot\n820 fl oz to l\n'],
  ['Logs/2026-12-22-184410.md', 17, 'Name for the starship cat: Fennel\n'],
  ['Logs/2026-12-22-101500.md', 26, '# Reading list\n\n- _A Guide to Quiet Stars_\n- Orbits, part two\n- [Star charts](https://stars.example/2027)\n'],
  ['Logs/2026-12-20-071233.md', 77, 'Clear sky until ten. The beacon works again.\n'],
  ['Logs/2026-12-03-220145.md', 490, 'Idea: a map of every star we pass, with the name we give it\n'],
  ['Projects/Harbor.md', 30, '---\ntags: [harbor, launch]\n---\n# Harbor\n\nThe starship docks here in **spring**. This page keeps the plan in one place.\n\n## Lights\n\n> Red to port on the way in.\n\n1. Order the lenses\n2. Wire the `pier-3` relay\n3. Test at dusk\n\n```sh\nlamp --pier 3 --test\n```\n\nSee [[Crew]] for who is on site.\n'],
  ['Projects/Crew.md', 200, '# Crew\n\nSam keeps the logbook. Ines flies the ship. Bo sleeps through every launch.\n'],
  ['Garden/Beans.md', 1100, 'Deck two, by the window. Sow after the last frost.\n\n12 in to cm\n'],
  ['Letters/हिन्दी नोट.md', 2000, '# नमस्ते\n\nयह एक **छोटा** नोट है।\n'],
  ['Logbook.md', 9000, '# Logbook\n\nStarted on the day the starship left the bay.\n'],
]

export function writeSample(dir: string, now = Date.now()) {
  for (const [path, hours, text] of SAMPLE) {
    const file = join(dir, path)
    if (existsSync(file)) continue // the words of somebody who tries it
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
    const at = new Date(now - hours * HOUR)
    utimesSync(file, at, at)
  }
}

if (import.meta.main) writeSample(process.argv[2])
