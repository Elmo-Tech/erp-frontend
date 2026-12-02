import type { NextConfig } from "next";

const nextConfig: NextConfig = {
	// Ensure environment variables are available
	env: {
		NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
	},
	async headers() {
		return [
			{
				source: "/:path*",
				headers: [
					{
						key: "Content-Security-Policy",
						value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
					},
					{
						key: "X-Frame-Options",
						value: "DENY",
					},
					{
						key: "X-Content-Type-Options",
						value: "nosniff",
					},
					{
						key: "Referrer-Policy",
						value: "strict-origin-when-cross-origin",
					},
					{
						key: "Permissions-Policy",
						// Dictation in the assistant needs same-origin microphone access.
						value: "camera=(), microphone=(self), geolocation=()",
					},
				],
			},
		];
	},
};

export default nextConfig;
