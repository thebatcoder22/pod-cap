import { createSign } from "node:crypto";

// Reads people's Out of office events from Google Calendar, as a Workspace service account with domain-wide
// delegation: it acts as each person in turn, so nobody has to sign in or grant anything themselves.

/** A Google Calendar time: `date` (YYYY-MM-DD, end exclusive) for an all-day event, else `dateTime`. */
export type CalendarTime = { date?: string; dateTime?: string };
export type OutOfOffice = { start: CalendarTime; end: CalendarTime };

export type CalendarClient = {
  /** The person's Out of office events overlapping `from` to `to`, recurring ones expanded. */
  outOfOffice(email: string, from: Date, to: Date): Promise<OutOfOffice[]>;
};
/** Null when Google Calendar is not set up, so syncs go on without it. */
export type MakeCalendarClient = () => CalendarClient | null;

/** The service account's JSON key, as Google Cloud downloads it. */
export type ServiceAccountKey = { client_email: string; private_key: string; token_uri: string };

export class CalendarError extends Error {}

const SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly";
const API = "https://www.googleapis.com/calendar/v3";

/** The client for the key in GOOGLE_CALENDAR_KEY, the downloaded JSON file's contents. */
export const createCalendarClient: MakeCalendarClient = () => {
  const raw = process.env.GOOGLE_CALENDAR_KEY;
  return raw ? calendarClient(JSON.parse(raw) as ServiceAccountKey) : null;
};

export function calendarClient(key: ServiceAccountKey, api = API): CalendarClient {
  return {
    async outOfOffice(email, from, to) {
      const token = await accessToken(key, email);
      const events: OutOfOffice[] = [];
      let page: string | undefined;
      do {
        const query = new URLSearchParams({
          eventTypes: "outOfOffice",
          singleEvents: "true",
          timeMin: from.toISOString(),
          timeMax: to.toISOString(),
          maxResults: "2500",
          fields: "items(start,end),nextPageToken",
          ...(page && { pageToken: page }),
        });
        const res = await fetch(`${api}/calendars/primary/events?${query}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const body = await read(res, email);
        events.push(...(body.items ?? []));
        page = body.nextPageToken;
      } while (page);
      return events;
    },
  };
}

/** Trades a token signed with the key, naming the person as its subject, for an access token that acts as them. */
async function accessToken(key: ServiceAccountKey, email: string) {
  const now = Math.floor(Date.now() / 1000);
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: key.client_email,
    sub: email,
    scope: SCOPE,
    aud: key.token_uri,
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(key.private_key, "base64url");
  const res = await fetch(key.token_uri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    }),
  });
  return (await read(res, email)).access_token as string;
}

async function read(res: Response, email: string) {
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  // Token errors carry `error_description`; Calendar API errors carry `error.message`.
  const why = body.error_description ?? body.error?.message ?? body.error ?? res.statusText;
  throw new CalendarError(`${email}: ${res.status} ${why}`);
}
