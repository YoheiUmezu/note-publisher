import "dotenv/config";
import { serve } from "@hono/node-server";
import { loadConfig } from "./config";
import { createApp } from "./webhook/routes";

const config = loadConfig();
const app = createApp(config);

serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  console.log(`Webhook server listening on http://${info.address}:${info.port}`);
});
