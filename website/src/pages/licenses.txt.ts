// The Open Font License has to travel with the fonts.
const files = import.meta.glob<string>('../assets/fonts/*/LICENSE', { query: '?raw', import: 'default', eager: true });

export const GET = () => new Response(Object.values(files).join(`\n\n${'='.repeat(72)}\n\n`), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
