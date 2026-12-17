/** A loggable message for anything a `catch` block can receive, Error or not. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
