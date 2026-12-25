import path from 'node:path';
import type { NextConfig } from 'next';

// When API_PROXY_TARGET is set (hosted demo), the browser calls /backend/* on the web origin
// and Next forwards it to the API. Cookies stay first-party, so login works across hosts.
const apiProxyTarget = process.env.API_PROXY_TARGET;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  // Standalone output: a small server.js bundle with only the files it needs.
  // The Oracle deploy and the web Dockerfile both run it (low memory on the 1 GB server).
  output: 'standalone',
  // Monorepo: trace files from the repository root so workspace packages are included.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  async rewrites() {
    return apiProxyTarget
      ? [{ source: '/backend/:path*', destination: `${apiProxyTarget}/:path*` }]
      : [];
  },
};
export default nextConfig;
