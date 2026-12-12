import type { NextConfig } from "next";
import path from "node:path";
import { existsSync } from "node:fs";
const parentRoot = path.resolve(process.cwd(), "../..");
const workspaceRoot = path.join(parentRoot, "apps", "journeys") === process.cwd() &&
  existsSync(path.join(parentRoot, "pnpm-workspace.yaml")) &&
  !existsSync(path.join(process.cwd(), "SOURCE_METADATA.json")) ? parentRoot : process.cwd();
const config: NextConfig = {
  turbopack:{root:workspaceRoot},
  outputFileTracingRoot:workspaceRoot,
  allowedDevOrigins:['127.0.0.1','localhost'],
  logging:{incomingRequests:{ignore:[/^\/share\//,/^\/api\/shared-media\//]},browserToTerminal:false},
  // Keep the development toolbar from covering product controls in owned browser fixtures.
  devIndicators: process.env.KINNSO_SYNTHETIC_RUN === "true" ? false : undefined,
  poweredByHeader: false,
  images: {
    deviceSizes: [480, 640, 750, 828, 1080, 1200, 1920, 2048, 3840],
    qualities: [50, 75],
    remotePatterns: [
      { protocol: "https", hostname: "cdn.kinnso.ai", pathname: "/**" },
    ],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
};
export default config;
