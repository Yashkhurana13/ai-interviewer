import { configuration } from "@/server/core/config";

try { configuration(); }
catch (error) {
  // Zod names the settings at fault and never prints their values.
  console.error(error instanceof Error ? error.message : "Check the settings in .env.example.");
  process.exit(1);
}
