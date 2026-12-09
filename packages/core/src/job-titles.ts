import { z } from "zod";

/** The job titles a member can have. Labels only: they do not change permissions. Client-safe. */
export const JOB_TITLES = ["Closer", "Verifier", "Writing Agent", "QA"] as const;
export type JobTitle = (typeof JOB_TITLES)[number];

/** Matches a typed title to the list, ignoring case and extra spaces ("writing  agent" → "Writing Agent"). */
export function toJobTitle(raw: string): JobTitle | null {
  const key = raw.trim().replace(/\s+/g, " ").toLowerCase();
  return JOB_TITLES.find((t) => t.toLowerCase() === key) ?? null;
}

export const jobTagsSchema = z
  .array(z.string())
  .max(JOB_TITLES.length, "Too many job titles.")
  .transform((tags, ctx) => {
    const out: JobTitle[] = [];
    for (const raw of tags) {
      if (!raw.trim()) continue;
      const title = toJobTitle(raw);
      if (!title) {
        ctx.addIssue({ code: "custom", message: `Job title must be one of: ${JOB_TITLES.join(", ")}.` });
        return z.NEVER;
      }
      if (!out.includes(title)) out.push(title);
    }
    return out;
  });
