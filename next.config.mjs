/** @type {import('next').NextConfig} */
const nextConfig = {
  webpack(config) {
    // PDF.js also references a native canvas package for Node, but the viewer runs in the browser.
    config.resolve.alias.canvas = false;
    return config;
  },
};

export default nextConfig;
