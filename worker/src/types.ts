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
