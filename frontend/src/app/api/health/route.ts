import { NextResponse } from "next/server";
import { getPublicEnv } from "@/lib/env";

export async function GET() {
  const env = getPublicEnv();
  return NextResponse.json(
    {
      status: "ok",
      service: "labgenius-frontend",
      environment: env.appEnv,
      version: "0.2.0",
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
