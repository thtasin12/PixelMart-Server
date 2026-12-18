export const PASSWORD_POLICY = /^(?=.*[a-z])(?=.*[A-Z]).{6,128}$/

export function isStrongPassword(value: unknown): value is string {
  return typeof value === "string" && PASSWORD_POLICY.test(value)
}