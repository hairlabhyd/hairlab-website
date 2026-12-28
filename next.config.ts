import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  async redirects() {
    return [
      // Resham is unlaunched — anyone opening an old link (Google, chat,
      // socials) is silently taken to the shop instead of a 404 page.
      // Remove both blocks when Resham actually launches.
      {
        source: "/product/resham",
        destination: "/#shop",
        permanent: true,
      },
      {
        // Old Resham image URL now serves the Mane bottle, so any
        // embedded/shared image keeps rendering instead of breaking.
        source: "/products/resham-packaging.png",
        destination: "/products/mane.jpg",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
