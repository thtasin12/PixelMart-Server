import { ObjectId, UUID } from "mongodb";

const OBJECT_ID_HEX_REGEX = /^[a-f\d]{24}$/i

export function isHexObjectId(value: string): boolean {
  return OBJECT_ID_HEX_REGEX.test(value) && ObjectId.isValid(value)
}

export function userIdentityFilter(userId: string): { $or: Record<string, unknown>[] } {
  const normalized = userId.trim()

  const alternatives: Record<string, unknown>[] = [
    {
      _id: normalized
    },
    {
      id: normalized
    }
  ]

  if (UUID.isValid(normalized)) {
    alternatives.push({
      _id: new UUID(normalized)
    })
  }

  if (isHexObjectId(normalized)) {
    alternatives.push({
      _id: new ObjectId(normalized)
    });
  }

  return {
    $or: alternatives
  }
}

export function sessionUserIdFilter(rawUserId: unknown): {
  $or: Record<string, unknown>[]
} {
  const alternatives: Record<string, unknown>[] = [{
    userId: rawUserId
  }]

  const seenStrings = new Set<string>()

  if (typeof rawUserId === "string") {
    seenStrings.add(rawUserId)
  } else if (rawUserId !== null && rawUserId !== undefined) {
    const asString = String(rawUserId)
    if (asString && !seenStrings.has(asString)) {
      alternatives.push({ userId: asString })
      seenStrings.add(asString)
    }
  }

  for (const str of seenStrings) {
    if (UUID.isValid(str)) {
      alternatives.push({
        userId: new UUID(str)
      })
    }
    if (isHexObjectId(str)) {
      alternatives.push({
        userId: new ObjectId(str)
      })
    }
  }

  return { $or: alternatives }
}

export function canonicalUserId(user: { 
  _id?: unknown
  id?: unknown 
}): string {
  return String(user.id ?? user._id ?? "")
}
