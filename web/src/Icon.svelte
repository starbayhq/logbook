<script lang="ts" module>
  const PATHS = {
    list: 'M3 5h14M3 10h14M3 15h9',
    rail: 'M3 4h14v12H3zM8 4v12',
    plus: 'M10 3v14M3 10h14',
    folder: 'M2.5 4.5h5l1.5 2h8.5v9.5h-15zM10 8.75v5M7.5 11.25h5',
    more: 'M4 9h2v2H4zM9 9h2v2H9zM14 9h2v2h-2z',
    read: 'M10 5.5v11M10 5.5C8 4 5.5 4 3 4.5v11c2.5-.5 5-.5 7 1 2-1.5 4.5-1.5 7-1v-11c-2.5-.5-5-.5-7 1z',
    write: 'M4 16l.8-3.6L13.6 3.6l2.8 2.8L7.6 15.2zM11.4 5.8l2.8 2.8',
    task: 'M4 4h12v12H4zM7 10l2.2 2.2L13.5 7.5',
    bullet: 'M4 5.5h1M4 10h1M4 14.5h1M8 5.5h9M8 10h9M8 14.5h9',
    bold: 'M6 4h5a3 3 0 0 1 0 6H6zM6 10h6a3 3 0 0 1 0 6H6z',
    undo: 'M7 4L3 8l4 4M3 8h9a4.5 4.5 0 0 1 0 9H8',
    gear: 'M3 6h8M15 6h2M11 4h4v4h-4zM3 14h2M9 14h8M5 12h4v4H5z',
    clock: 'M10 3a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM10 6v4l3 2',
    back: 'M12 4l-6 6 6 6',
    up: 'M4 13l6-6 6 6',
    down: 'M4 7l6 6 6-6',
    clip: 'M15.5 9.5l-5.8 5.8a3.4 3.4 0 0 1-4.8-4.8l6.6-6.6a2.3 2.3 0 0 1 3.2 3.2l-6.4 6.4a1.1 1.1 0 0 1-1.6-1.6l5.5-5.5',
    close: 'M5 5l10 10M15 5L5 15',
  }
</script>

<script lang="ts">
  let { name }: { name: keyof typeof PATHS } = $props()
</script>

<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d={PATHS[name]} /></svg>
