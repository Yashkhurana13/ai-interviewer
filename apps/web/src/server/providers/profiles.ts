import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "smol-toml";
import { z } from "zod";

const profileName = z.enum(["dev", "showcase"]);
const profile = z.object({
  planner: z.strictObject({
    provider: z.enum(["gemini", "openai"]),
    model: z.string().regex(/^[a-z0-9.-]+$/),
  }),
});

export function projectRoot() {
  const cwd = process.cwd();
  return existsSync(resolve(cwd, "config", "providers.dev.toml")) ? cwd : resolve(cwd, "../..");
}

export function plannerConfig(name = process.env.PROVIDER_PROFILE ?? "dev") {
  const selected = profileName.parse(name);
  const file = resolve(projectRoot(), "config", "providers." + selected + ".toml");
  return { profile: selected, ...profile.parse(parse(readFileSync(file, "utf8"))).planner };
}
