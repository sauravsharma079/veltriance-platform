import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { literalMatch, readWorkspaceQuery } from "@/lib/workspace-address";

/**
 * Public, for the landing page. Finds a workspace only by its exact name or address (any capitals),
 * so nobody can browse who our customers are.
 */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";

  if (q.length < 2) {
    return NextResponse.json({ orgs: [] });
  }

  const { name, slug } = readWorkspaceQuery(q);
  const orgs = await prisma.organization.findMany({
    where: {
      OR: [
        { name: { equals: literalMatch(name), mode: "insensitive" } },
        ...(slug ? [{ slug }] : []),
      ],
    },
    select: { name: true, slug: true },
    orderBy: { name: "asc" },
    take: 8,
  });

  return NextResponse.json({ orgs });
}
