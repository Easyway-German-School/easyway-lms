import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // This app is deliberately its own Vercel project / its own deploy — see
  // README.md for why it lives in this folder instead of inside prototype/.
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**" },
    ],
  },
  /**
   * Pin the root to THIS folder. Without this, Next/Turbopack walks up to
   * the monorepo's outer package-lock.json (the worktree root, which is the
   * EasyWay LMS checkout) and starts treating ITS convention files —
   * src/instrumentation.ts, src/proxy.ts — as belonging to this app, which
   * then fail to resolve because their imports point at the LMS's own
   * src/lib files. This app has nothing to do with that tree.
   */
  turbopack: {
    root: path.join(__dirname),
  },
  outputFileTracingRoot: path.join(__dirname),
  // node-postgres must stay external. Bundling it makes the IPv4 driver
  // path (lib/prisma.ts) fail inside the serverless function.
  serverExternalPackages: ["pg", "@prisma/adapter-pg", "@prisma/client"],

  /**
   * The invoice PDF routes read the two logo JPEGs straight off disk
   * (lib/invoice-pdf.ts readBrandAsset) rather than through a bundled
   * string literal — see that file's comment for why. Next's build tracing
   * usually finds a plain `fs.readFileSync(path.join(process.cwd(), ...))`
   * on its own, but pinning it here is the documented, explicit guarantee
   * that assets/brand/ ships with these two serverless functions no matter
   * how the tracer's static analysis changes across Next versions.
   */
  outputFileTracingIncludes: {
    "/api/admin/bookings/[id]/invoice": ["./assets/brand/*.png"],
    "/api/bookings/[reference]/invoice": ["./assets/brand/*.png"],
  },

  /**
   * Baseline security headers — this app collects passport data and takes
   * payments, so "browser defaults" isn't quite enough. Not a full CSP
   * (that would need auditing every inline style/script this app uses,
   * including the Tailwind runtime and any future third-party embed); these
   * four cost nothing and close off a handful of well-known attack classes
   * outright.
   */
  // /osdexams is a second, easier-to-say name for the registration page —
  // same page, same code, just reachable under both URLs.
  async rewrites() {
    return [{ source: "/osdexams", destination: "/book" }];
  },

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Stop the browser guessing a content type for an uploaded file
          // and rendering it as something more dangerous than declared.
          { key: "X-Content-Type-Options", value: "nosniff" },
          // No embedding this site in someone else's <iframe> — there is no
          // legitimate reason to frame a payment/registration flow.
          { key: "X-Frame-Options", value: "DENY" },
          // Don't leak the full URL (which can carry a booking reference) to
          // a third-party site a candidate clicks through to.
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // Once a browser has seen this over HTTPS once, refuse to ever
          // load it over plain HTTP again — closes off a downgrade/
          // man-in-the-middle window for a site taking real payments. Scoped
          // to whatever host actually serves this response (a subdomain like
          // exams.easywayschoollms.com.ng), so it can't affect sibling
          // subdomains or the main domain. No `preload` — that's a much
          // harder commitment (submission to browsers' built-in preload
          // list) that isn't this session's call to make.
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default nextConfig;
