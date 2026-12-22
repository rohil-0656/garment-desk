import type { NextConfig } from "next";

const prod = process.env.NODE_ENV === "production";

const nextConfig: NextConfig = {
  poweredByHeader: false, // no X-Powered-By
  productionBrowserSourceMaps: false, // never ship source maps to browsers
  experimental: {
    // Photo / PDF purchase orders up to 8 MB (+ form overhead) through server actions.
    serverActions: { bodySizeLimit: "10mb" },
  },
  async headers() {
    // Content-Security-Policy is set per request (with a nonce) in src/middleware.ts.
    return [
      {
        source: "/:path*",
        headers: [
          ...(prod ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }] : []),
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Resource-Policy", value: "same-site" },
        ],
      },
    ];
  },
};

export default nextConfig;
