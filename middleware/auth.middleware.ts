import type { RequestHandler } from "express";

import { fromNodeHeaders } from "better-auth/node";

import { auth } from "../config/auth.js";

import { AppError } from "../shared/app-error.js";

export const requireAuth: RequestHandler = async (req, _res, next) => {
    try {
        const session = await auth.api.getSession({
            headers: fromNodeHeaders(req.headers)
        })
        if (!session?.user) throw new AppError(401, "Please log in to continue.", "UNAUTHENTICATED")
        const user = session.user as typeof session.user & {
            role?: string
            accountStatus?: string
        }
        if(user.accountStatus === "blocked") throw new AppError(403, "Your account is blocked. Contact support.", "ACCOUNT_BLOCKED")

        const role = user.role
        if(role !== "admin" && role !== "seller" && role !== "buyer") {
            throw new AppError(403, "Your account role is not configured. Please contact support.", "INVALID_ROLE")
        }

        req.authUser = {
            id: user.id,
            name: user.name,
            email: user.email,
            image: user.image ?? null,
            role,
            accountStatus: "active",
        }
        next()
    } catch (error) {
        next(error)
    }
}

export function allowRoles(...roles: Array<"admin" | "seller" | "buyer">): RequestHandler {
  return (req, _res, next) => {
    if (!req.authUser) return next(new AppError(401, "Authentication required."))
    if (!roles.includes(req.authUser.role)) return next(new AppError(403, "You do not have permission to access this resource."))
    next()
  }
}
