// src/middleware/auth.ts
import type { Request, Response, NextFunction } from "express";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth } from "../lib/firebase-admin.ts";
import { getOrCreateUser } from "../db/users.ts";
import { sanitizeLogError } from "../server/security.ts";

export interface AppUser {
  id: number;
  uid: string;
  email: string;
  fullName: string | null;
  role: string;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: AppUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({
      error: { code: "UNAUTHORIZED", message: "Sign in required to access this resource." },
    });
    return;
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    res.status(401).json({
      error: { code: "UNAUTHORIZED", message: "Missing bearer authentication token." },
    });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    const synced = await getOrCreateUser(
      decoded.uid,
      decoded.email ?? "",
      typeof decoded.name === "string" ? decoded.name : undefined
    );
    req.dbUser = {
      id: synced.id,
      uid: synced.uid,
      email: synced.email,
      fullName: synced.fullName,
      role: synced.role,
    };
    next();
  } catch (error) {
    console.error("Auth verification or user sync failed:", sanitizeLogError(error));
    const isDbError =
      error instanceof Error && error.message.startsWith("Database query failed");
    res.status(isDbError ? 500 : 401).json({
      error: {
        code: isDbError ? "DATABASE_ERROR" : "INVALID_TOKEN",
        message: isDbError
          ? "Database query failed. Please try again later."
          : "Authentication session expired or invalid. Please sign in again.",
      },
    });
  }
};
