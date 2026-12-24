import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "smol-toml";
import { z } from "zod";

const profileName = z.enum(["dev", "showcase"]);
const model = z.strictObject({
  provider: z.enum(["gemini", "openai"]),
  model: z.string().regex(/^[a-z0-9.-]+$/),
});
const profile = z.object({ planner: model, scorer: model });

export function projectRoot() {
  const cwd = process.cwd();
  return existsSync(resolve(cwd, "config", "providers.dev.toml")) ? cwd : resolve(cwd, "../..");
}

export function plannerConfig(name = process.env.PROVIDER_PROFILE, environment = process.env.APP_ENV) {
  const selected = profileName.parse(name);
  if (selected === "dev" && environment !== "test"
      && (environment !== "development" || process.env.PLANNER_TEST_DATA_ONLY !== "1")) {
    throw new Error("The dev planner is limited to explicitly designated test data.");
  }
  return { profile: selected, ...read(selected).planner };
}

function read(selected: z.infer<typeof profileName>) {
  return profile.parse(parse(readFileSync(resolve(projectRoot(), "config", "providers." + selected + ".toml"), "utf8")));
}

// The model that scores a finished interview. The same test-data limit applies as for planning.
export function scorerConfig(name = process.env.PROVIDER_PROFILE, environment = process.env.APP_ENV) {
  const { profile: selected } = plannerConfig(name, environment);
  return { profile: selected, ...read(selected).scorer };
}
