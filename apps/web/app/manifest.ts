import type { MetadataRoute } from 'next';

/** Lets the browser install SupMail as an app. No service worker: every screen needs the live API. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'SupMail',
    short_name: 'SupMail',
    description: 'Free email outreach: campaigns, follow-ups, replies and analytics in one place.',
    id: '/',
    start_url: '/home',
    scope: '/',
    display: 'standalone',
    background_color: '#000000',
    theme_color: '#2a6bef',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
