import { stat } from "node:fs/promises";
import path from "node:path";

import { env } from "./env.js";
import { AppError } from "../shared/app-error.js";

export const storageRoot = path.resolve(
  process.cwd(),
  env.LOCAL_STORAGE_DIR
)

export const storageProvider = env.STORAGE_PROVIDER

export function resolveStorageKey(storageKey: string): string {
  if (
    typeof storageKey !== "string" ||
    !storageKey.startsWith("private/products/") ||
    storageKey.includes("\\") ||
    storageKey.includes("\0")
  ) {
    throw new AppError(400, "Invalid private storage key.")
  }

  const absolutePath = path.resolve(storageRoot, storageKey)
  const relativePath = path.relative(storageRoot, absolutePath)

  if (
    relativePath === ".." ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  ) {
    throw new AppError(400, "Invalid private storage path.")
  }

  return absolutePath
}

export async function getStoredObjectInfo(
  storageKey: string
): Promise<{ size: number }> {
  const absolutePath = resolveStorageKey(storageKey)

  try {
    const fileInfo = await stat(absolutePath)

    if (!fileInfo.isFile()) {
      throw new AppError(
        400,
        "Uploaded product file is not a regular file."
      )
    }

    return { size: fileInfo.size }
  } catch (error) {
    if (error instanceof AppError) throw error

    if (
      typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT"
    ) {
      throw new AppError(
        404,
        "Uploaded product file was not found in private storage."
      )
    }

    throw error
  }
}