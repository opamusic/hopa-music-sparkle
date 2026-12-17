export enum LogLevel {
  Info = "info",
  Warn = "warn",
  Error = "error",
}

export enum LogEvent {
  Request = "request",
  MakeForwarded = "make_forwarded",
  MakeForwardFailed = "make_forward_failed",
}

export enum LogReason {
  RateLimited = "rate_limited",
  InvalidJson = "invalid_json",
  MissingRequiredFields = "missing_required_fields",
  AirtableRejected = "airtable_rejected",
  UnhandledException = "unhandled_exception",
  MissingSecret = "missing_secret",
  Non2xx = "non_2xx",
  RequestFailed = "request_failed",
}

export type LogFields = Record<string, unknown>;

const WRITERS: Record<LogLevel, (entry: LogFields) => void> = {
  [LogLevel.Info]: (entry) => console.log(entry),
  [LogLevel.Warn]: (entry) => console.warn(entry),
  [LogLevel.Error]: (entry) => console.error(entry),
};

/** Logs one object per event so Workers Logs indexes each field and the dashboard can filter on it. */
export function logEvent(level: LogLevel, event: LogEvent, fields: LogFields = {}): void {
  WRITERS[level]({ event, ...fields });
}

export function levelForStatus(status: number): LogLevel {
  if (status >= 500) return LogLevel.Error;
  if (status >= 400) return LogLevel.Warn;
  return LogLevel.Info;
}
