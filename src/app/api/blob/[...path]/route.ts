import { NextResponse } from "next/server";
import { get } from "@vercel/blob";
import path from "path";
import fs from "fs/promises";
import fsSync from "fs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".pdf": "application/pdf",
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ path: string[] }> }
) {
  try {
    const { path: pathSegments } = await context.params;
    if (!pathSegments || pathSegments.length === 0) {
      return new NextResponse("Blob pathname is required", { status: 400 });
    }

    const pathname = pathSegments.join("/").replace(/^\/+/, "");
    if (pathname.split("/").includes("..")) {
      return new NextResponse("Invalid blob path", { status: 400 });
    }

    const token = process.env.BLOB_READ_WRITE_TOKEN;

    // 1. Fetch from Vercel Blob private storage using the server token
    if (token) {
      try {
        const result = await get(pathname, {
          access: "private",
          token,
        });

        if (result && result.statusCode === 200) {
          return new NextResponse(result.stream, {
            headers: {
              "Content-Type": result.blob.contentType || "application/octet-stream",
              "Cache-Control": "public, max-age=31536000, immutable",
              ...(result.blob.etag ? { ETag: result.blob.etag } : {}),
            },
          });
        }
      } catch (blobErr) {
        console.warn(`[Blob Proxy] Vercel Blob get failed for "${pathname}":`, blobErr);
      }
    }

    // 2. Fallback to local filesystem during local development
    if (process.env.NODE_ENV === "development") {
      try {
        const publicDir = path.join(process.cwd(), "public");
        const localCandidates = [
          path.join(publicDir, pathname),
          path.join(publicDir, "uploads", pathname.replace(/^uploads\//, "")),
        ];

        for (const candidate of localCandidates) {
          const resolved = path.resolve(candidate);
          if (
            resolved.startsWith(publicDir + path.sep) &&
            fsSync.existsSync(resolved) &&
            fsSync.statSync(resolved).isFile()
          ) {
            const fileBuffer = await fs.readFile(resolved);
            const mime =
              MIME_TYPES[path.extname(resolved).toLowerCase()] ||
              "application/octet-stream";

            return new NextResponse(fileBuffer, {
              headers: {
                "Content-Type": mime,
                "Cache-Control": "public, max-age=31536000, immutable",
              },
            });
          }
        }
      } catch (localErr) {
        console.warn(`[Blob Proxy] Local file fallback failed for "${pathname}":`, localErr);
      }
    }

    return new NextResponse("File Not Found", { status: 404 });
  } catch (error) {
    console.error("[Blob Proxy Route Error]:", error);
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}
