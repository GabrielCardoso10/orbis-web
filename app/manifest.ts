import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Orbis',
    short_name: 'Orbis',
    description: 'agrometeorológia em tempo real',
    start_url: '/',
    display: 'standalone',
    background_color: '#07050D',
    theme_color: '#7C3AED',
    icons: [
      {
        src: '/orbis-icon-tile.png?v=2',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
    ],
  };
}