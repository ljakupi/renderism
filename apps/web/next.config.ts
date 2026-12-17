import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// Keys live in one .env.local at the repo root, shared with the spikes and scripts.
const rootEnv = resolve(process.cwd(), "../../.env.local");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const config: NextConfig = {
  transpilePackages: ["@renderism/core", "@renderism/blender", "@renderism/render", "@renderism/agent", "@renderism/skp", "@renderism/images", "@renderism/ai", "@renderism/verification", "@renderism/scene"],
  // Native modules and a package that spawns its own subprocess: load them from node_modules as they are.
  serverExternalPackages: ["better-sqlite3", "sharp", "@google/genai", "@anthropic-ai/claude-agent-sdk"],
  devIndicators: false,
};

export default config;
