import type { NextConfig } from "next";

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;

const nextConfig: NextConfig = {
  async rewrites() {
    if (!supabaseUrl) return [];
    return [
      {
        source: "/api/video-download/:token",
        destination: `${supabaseUrl}/functions/v1/video-download?token=:token`
      }
    ];
  }
};

export default nextConfig;
