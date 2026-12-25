import { site, tagline } from '../data/site';

const icon = (name: string, size: number, more = {}) => ({ src: `/brand/${name}.png`, sizes: `${size}x${size}`, type: 'image/png', ...more });

export const GET = () => new Response(JSON.stringify({
  name: site.name,
  short_name: 'Logbook',
  description: tagline.join(' '),
  start_url: '/',
  display: 'browser',
  theme_color: '#1e282b',
  background_color: '#1e282b',
  icons: [icon('icon-192', 192), icon('icon-512', 512), icon('icon-maskable-512', 512, { purpose: 'maskable' })]
}, null, 2));
