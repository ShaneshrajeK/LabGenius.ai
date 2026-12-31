// src/db/users.ts
import { and, eq } from "drizzle-orm";
import { db } from "./index.ts";
import { researchProjects, users, type HistoryEntry } from "./schema.ts";
import { sanitizeLogError } from "../server/security.ts";

export async function getOrCreateUser(uid: string, email: string, fullName?: string) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email: email || `${uid}@users.local`,
        fullName: fullName || null,
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: email || `${uid}@users.local`,
          lastLoginAt: new Date(),
          ...(fullName ? { fullName } : {}),
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error("Database user upsert failed:", sanitizeLogError(error));
    throw new Error("Database query failed. Please try again later.", { cause: error });
  }
}

export async function getOwnedProject(projectId: string, userId: number) {
  try {
    const [project] = await db
      .select()
      .from(researchProjects)
      .where(and(eq(researchProjects.id, projectId), eq(researchProjects.ownerId, userId)))
      .limit(1);
    return project ?? null;
  } catch (error) {
    console.error("Project ownership lookup failed:", sanitizeLogError(error));
    throw new Error("Database query failed. Please try again later.", { cause: error });
  }
}

export async function appendProjectHistory(
  projectId: string,
  userId: number,
  actorEmail: string,
  action: string,
  summary: string
) {
  try {
    const existing = await getOwnedProject(projectId, userId);
    if (!existing) return null;
    const entry: HistoryEntry = {
      timestamp: new Date().toISOString(),
      actor_email: actorEmail,
      action,
      summary,
    };
    const nextHistory = [entry, ...(existing.researchHistory ?? [])].slice(0, 100);
    const [updated] = await db
      .update(researchProjects)
      .set({ researchHistory: nextHistory, updatedAt: new Date() })
      .where(and(eq(researchProjects.id, projectId), eq(researchProjects.ownerId, userId)))
      .returning();
    return updated ?? null;
  } catch (error) {
    console.error("Project history append failed:", sanitizeLogError(error));
    throw new Error("Database query failed. Please try again later.", { cause: error });
  }
}
