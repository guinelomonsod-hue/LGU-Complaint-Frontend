
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const hostnamePattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/i;

export default defineConfig(({ mode }) => {
  const { DEV_ALLOWED_HOSTS = "" } = loadEnv(mode, process.cwd(), "DEV_");
  const devAllowedHosts = [
    ...new Set(
      DEV_ALLOWED_HOSTS.split(",")
        .map((host) => host.trim())
        .filter((host) => hostnamePattern.test(host))
    ),
  ];

  return {
    plugins: [react(), tailwindcss()],

    server: {
      open: true,
      ...(devAllowedHosts.length ? { allowedHosts: devAllowedHosts } : {}),

      proxy: {
        "/api": {
          target: "http://127.0.0.1:8000",
          changeOrigin: true,
        },
      },
    },
  };
});
