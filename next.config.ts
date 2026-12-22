import type { NextConfig } from 'next';

/**
 * Buzzer Round. Its own app; it owns mpanchal.com/buzzer/ only. The domain root, KBC and the auction
 * are separate apps on the same server. Runs inside server.ts (custom server with the WebSocket hub).
 */
const nextConfig: NextConfig = {
  basePath: '/buzzer',
  trailingSlash: true,
  poweredByHeader: false,
  serverExternalPackages: ['exceljs'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          // Only this app may frame its pages (the host panel shows a live mini projector).
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
