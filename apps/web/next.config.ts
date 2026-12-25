import { execSync } from 'node:child_process';
import path from 'node:path';
import type { NextConfig } from 'next';

// When API_PROXY_TARGET is set (hosted demo), the browser calls /backend/* on the web origin
// and Next forwards it to the API. Cookies stay first-party, so login works across hosts.
const apiProxyTarget = process.env.API_PROXY_TARGET;

/** The commit this bundle was built from. Empty in a build without Git (the web image). */
function commit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return '';
  }
}

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_COMMIT: commit() },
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
