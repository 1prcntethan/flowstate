import { defineConfig } from "vite";
import { PRODUCTION_CSP } from "./src/main/contentSecurityPolicy";

export default defineConfig({
  base: "./",
  plugins: [
    {
      name: "production-csp",
      transformIndexHtml(html, ctx) {
        if (ctx.server) return html;
        return html.replace(
          "<head>",
          `<head>\n    <meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}" />`,
        );
      },
    },
  ],
});
