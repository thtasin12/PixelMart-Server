import type { Request } from "express"

type PixelMartRole = "admin" | "seller" | "buyer"

declare global {
  namespace Express {
    interface Request {
      authUser?: {
        id: string
        name: string
        email: string
        image?: string | null
        role: PixelMartRole
        accountStatus: "active" | "blocked"
      }
    }
  }
}

export {}
