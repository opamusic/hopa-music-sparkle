import type { LeadPayload, ValidLeadPayload } from "./types";

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function hasRequiredLeadFields(body: LeadPayload): body is ValidLeadPayload {
  return isNonEmptyString(body.groomName) && isNonEmptyString(body.brideName) && isNonEmptyString(body.phone);
}
