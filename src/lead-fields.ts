import { LeadSite } from "./sites";
import type { ValidLeadPayload } from "./types";
import { isNonEmptyString } from "./validation";

// Field names that exist with the same spelling in both lead tables
// (OPA "הופה  - ליד חדש" and "ליד חדש - רונה").
const FIELD_GROOM = "שם חתן";
const FIELD_BRIDE = "שם כלה";
const FIELD_VENUE = "שם אולם";
const FIELD_WEDDING_DATE = "תאריך חתונה";
const FIELD_PHONE = "מספר פלאפון";
const FIELD_EMAIL = "אימייל";
const FIELD_STATUS = "סטטוס";

// OPA table only.
const FIELD_DJ = "די ג׳י מבוקש";
const FIELD_PACKAGES = "סוג שירות";
const FIELD_NOTES = "? משהו שתרצו להוסיף ";
const FIELD_RONA = "? ליד רונה ";

// Rona table only.
const FIELD_RONA_EXTRAS = "תוספות";

const STATUS_NEW_LEAD = "פנייה ראשונית";
const STATUS_RONA_NEW_LEAD = "פנייה ראשונית רונה";
const RONA_YES = "כן";

const DJ_OPTION_BY_FORM_VALUE: Record<string, string> = {
  "ILAY ATTIAS": "עילאי אטיאס",
  "ORI HOLLANDER": "הולנדר",
  "ITAY ROZENGART": "רוזי",
  "DORON MAYO": "דורון מאיו",
};

const RONA_FORM_VALUES = new Set(["Rona", "רונה | Rona", "רונה"]);

// Airtable choice names for "סוג שירות" — values include a trailing space.
const PACKAGE_OPTION_BY_FORM_VALUE: Record<string, string> = {
  full: "חתונה מלאה ",
  second: "סבב שני ",
};

export function buildAirtableFields(site: LeadSite, body: ValidLeadPayload): Record<string, unknown> {
  return site === LeadSite.Rona ? buildRonaFields(body) : buildOpaFields(body);
}

function buildCommonFields(body: ValidLeadPayload, status: string): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    [FIELD_GROOM]: body.groomName.trim(),
    [FIELD_BRIDE]: body.brideName.trim(),
    [FIELD_PHONE]: body.phone.trim(),
    [FIELD_STATUS]: status,
  };
  if (isNonEmptyString(body.venue)) fields[FIELD_VENUE] = body.venue.trim();
  if (isNonEmptyString(body.weddingDate)) fields[FIELD_WEDDING_DATE] = body.weddingDate.trim();
  if (isNonEmptyString(body.email)) fields[FIELD_EMAIL] = body.email.trim();
  return fields;
}

// The Rona form has no DJ or package inputs, and the Rona table has no fields for them.
function buildRonaFields(body: ValidLeadPayload): Record<string, unknown> {
  const fields = buildCommonFields(body, STATUS_RONA_NEW_LEAD);
  if (isNonEmptyString(body.notes)) fields[FIELD_RONA_EXTRAS] = body.notes.trim();
  return fields;
}

function buildOpaFields(body: ValidLeadPayload): Record<string, unknown> {
  const fields = buildCommonFields(body, STATUS_NEW_LEAD);
  if (isNonEmptyString(body.notes)) fields[FIELD_NOTES] = body.notes.trim();

  if (Array.isArray(body.dj)) {
    const mappedDjs: string[] = [];
    for (const raw of body.dj) {
      if (!isNonEmptyString(raw)) continue;
      const djValue = raw.trim();
      if (RONA_FORM_VALUES.has(djValue)) {
        fields[FIELD_RONA] = RONA_YES;
        continue;
      }
      const mapped = DJ_OPTION_BY_FORM_VALUE[djValue];
      if (mapped && !mappedDjs.includes(mapped)) mappedDjs.push(mapped);
    }
    if (mappedDjs.length > 0) fields[FIELD_DJ] = mappedDjs;
  }

  if (Array.isArray(body.packages)) {
    const mapped = body.packages
      .map((p) => PACKAGE_OPTION_BY_FORM_VALUE[p])
      .filter((v): v is string => Boolean(v));
    if (mapped.length > 0) fields[FIELD_PACKAGES] = mapped;
  }

  return fields;
}
