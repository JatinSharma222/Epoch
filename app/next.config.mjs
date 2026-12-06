/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // @epoch/sdk is a workspace package shipped as TypeScript source.
  transpilePackages: ["@epoch/sdk"],
  webpack: (config) => {
    config.resolve.fallback = {
      ...config.resolve.fallback,
      "pino-pretty": false,
      fs: false,
      net: false,
      tls: false,
    };
    return config;
  },
};

export default nextConfig;
