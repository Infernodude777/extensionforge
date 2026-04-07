import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const extensions = sqliteTable("extensions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  description: text("description").notNull(),
  idea: text("idea").notNull(),
  model: text("model").notNull(),
  provider: text("provider").notNull(), // "ollama" | "lmstudio"
  spec: text("spec").notNull(), // JSON string of the generated spec
  files: text("files").notNull(), // JSON string of { filename: content }
  status: text("status").notNull().default("completed"), // "building" | "completed" | "failed"
  validationErrors: text("validation_errors"), // JSON string of errors, null if clean
  createdAt: text("created_at").notNull(),
});

export const insertExtensionSchema = createInsertSchema(extensions).omit({
  id: true,
});

export type InsertExtension = z.infer<typeof insertExtensionSchema>;
export type Extension = typeof extensions.$inferSelect;

// Schemas for API requests
export const generateRequestSchema = z.object({
  idea: z.string().min(1).max(2000),
  targetPages: z.enum(["all", "active", "custom"]),
  customDomains: z.string().optional(),
  uiTypes: z.array(z.enum(["popup", "context_menu", "keyboard_shortcut", "none"])),
  model: z.string(),
  provider: z.enum(["ollama", "lmstudio"]),
  providerUrl: z.string().url(),
});

export type GenerateRequest = z.infer<typeof generateRequestSchema>;

// The spec shape returned by the LLM
export const extensionSpecSchema = z.object({
  name: z.string(),
  description: z.string(),
  permissions: z.array(z.string()),
  host_permissions: z.array(z.string()),
  has_content_script: z.boolean(),
  has_background: z.boolean(),
  has_popup: z.boolean(),
  content_script_matches: z.array(z.string()),
  manifest_version: z.literal(3),
  key_behaviors: z.array(z.string()),
});

export type ExtensionSpec = z.infer<typeof extensionSpecSchema>;

// Gemma 4 model definitions
export const GEMMA4_MODELS = [
  {
    id: "gemma4:e2b",
    name: "Gemma 4 E2B",
    params: "2.3B effective (5.1B total)",
    vram: "4-6 GB",
    context: "128K",
    modalities: "Text, Image, Audio",
    arch: "Dense + PLE",
    speed: "Fastest",
    quality: "Good for simple extensions",
    description: "Ultra-lightweight. Runs on 8GB RAM laptops and Raspberry Pi.",
  },
  {
    id: "gemma4:e4b",
    name: "Gemma 4 E4B",
    params: "4.5B effective (8B total)",
    vram: "6-8 GB",
    context: "128K",
    modalities: "Text, Image, Audio",
    arch: "Dense + PLE",
    speed: "Fast",
    quality: "Best value -- beats Gemma 3 27B",
    description: "Sweet spot. 80% HumanEval, 89% math. Recommended for most users.",
  },
  {
    id: "gemma4:26b",
    name: "Gemma 4 26B A4B",
    params: "3.8B active / 25.2B total",
    vram: "8-12 GB",
    context: "256K",
    modalities: "Text, Image",
    arch: "MoE (128 experts, 8 active)",
    speed: "Fast (MoE)",
    quality: "Excellent -- punches above its weight",
    description: "Mixture-of-Experts. Great at structured JSON and tool calls.",
  },
  {
    id: "gemma4:31b",
    name: "Gemma 4 31B",
    params: "30.7B",
    vram: "16-20 GB",
    context: "256K",
    modalities: "Text, Image",
    arch: "Dense",
    speed: "Slower",
    quality: "Best raw quality -- #3 open model worldwide",
    description: "Maximum quality. Needs RTX 4090 or M-series Mac 32GB+.",
  },
] as const;
