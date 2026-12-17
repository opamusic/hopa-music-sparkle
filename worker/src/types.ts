import type { LogReason } from "./log";
import type { LeadSite } from "./sites";

export interface LeadPayload {
  groomName?: string;
  brideName?: string;
  weddingDate?: string;
  venue?: string;
  phone?: string;
  email?: string;
  dj?: string[];
  packages?: string[];
  notes?: string;
  lang?: string;
}

export type ValidLeadPayload = LeadPayload & {
  groomName: string;
  brideName: string;
  phone: string;
};

/** Facts collected while handling a request, written as a single `request` log line when it finishes. */
export interface RequestLogContext {
  clientIp?: string;
  site?: LeadSite;
  reason?: LogReason;
  // The lead as sent by the form: parsed JSON, or the raw text when it isn't valid JSON.
  payload?: LeadPayload | string;
  airtableStatus?: number;
  airtableError?: string;
  airtableRecordId?: string;
}

/** The part of Airtable's create-records reply the worker reads. */
export interface AirtableCreateResponse {
  records?: { id?: string }[];
}
