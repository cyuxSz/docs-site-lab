// Las wikis llegan a .content/docs/<proyecto>/ desde tools/fetch.mjs; aquí solo se leen.
import { defineCollection, z } from "astro:content";
import { glob } from "astro/loaders";
import { ESTADOS_AUDITORIA } from "../tools/auditoria.mjs";

const docs = defineCollection({
  loader: glob({ pattern: "**/*.md", base: "./.content/docs", generateId: ({ entry }) => entry.replace(/\.md$/, "") }),
  schema: z.object({
    project: z.string(),
    path: z.string(),
    title: z.string(),
    type: z.string(),
    description: z.string().optional().default(""),
    owner: z.string().optional().default(""),
    claims: z.number().default(0),
    level: z.string().optional(),
    updated: z.string().nullable(),
    author: z.string().nullable(),
    source: z.string(),
    // Estado de auditoría: tools/fetch.mjs solo deja pasar los valores de tools/auditoria.mjs.
    estado: z.enum(ESTADOS_AUDITORIA as unknown as [string, ...string[]]).optional(),
  }),
});

export const collections = { docs };
