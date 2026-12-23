import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  headers: async () => [{ source: "/(.*)", headers: [
    { key: "X-Frame-Options", value: "DENY" }, // no other site can frame the Confirm button
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ] }],
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
};

export default config;
