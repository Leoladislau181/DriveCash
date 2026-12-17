import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import dotenv from "dotenv";
import { getPwaManifest, isIOSUserAgent } from "./src/lib/pwaManifest";

dotenv.config();

async function startServer() {
  const app = express();
  app.disable("x-powered-by");
  const PORT = Number(process.env.PORT) || 3000;

  // Middleware to parse JSON bodies
  app.use(express.json({ limit: "10mb" }));

  // Dynamic Web App Manifest: keep standalone for Android/Desktop, use browser mode on iOS
  // so Home Screen shortcuts open in Safari and preserve Firebase Auth sessionStorage.
  app.get("/manifest.webmanifest", (req, res) => {
    const userAgent = req.headers["user-agent"] || "";
    const displayMode = isIOSUserAgent(userAgent) ? "browser" : "standalone";
    res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
    res.setHeader("Vary", "User-Agent");
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(getPwaManifest(displayMode));
  });

  // API Routes
  app.get("/api/health", (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.status(200).json({ ok: true, service: "drivecash-api" });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
      plugins: [
        {
          name: "disable-hmr-websocket",
          enforce: "post",
          transform(code, id) {
            if (
              id.endsWith("/vite/dist/client/client.mjs") ||
              id.endsWith("\\vite\\dist\\client\\client.mjs")
            ) {
              return {
                code: code
                  .replaceAll(
                    "await wsTransport.connect(handlers);",
                    "/* HMR WebSocket disabled */"
                  )
                  .replace(
                    "await wsTransport.disconnect();",
                    "/* HMR WebSocket disabled */"
                  )
                  .replace(
                    "wsTransport.send(data);",
                    "/* HMR WebSocket disabled */"
                  ),
                map: null,
              };
            }
          },
        },
      ],
    });
    app.use(vite.middlewares);
  } else {
    // Serve static files in production
    const distPath = path.join(process.cwd(), "dist");
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const baseName = path.basename(filePath);
          if (
            baseName === "index.html" ||
            baseName === "sw.js" ||
            baseName === "registerSW.js" ||
            baseName === "manifest.webmanifest"
          ) {
            res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        },
      }),
    );
    app.get("*", (req, res) => {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
