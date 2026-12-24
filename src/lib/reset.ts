/** Daily limits reset at midnight UTC; say when that is in the visitor's own time. */
export function localResetTime(resetAt: string | number | Date) {
  const d = new Date(resetAt);
  if (Number.isNaN(d.getTime())) return "the start of tomorrow";
  const now = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toDateString() === d.toDateString();
  return `${time} ${sameDay ? "today" : tomorrow ? "tomorrow" : d.toLocaleDateString(undefined, { weekday: "long" })} (your time)`;
}

/** Replace "midnight UTC" in a server message with the local time, when the server sent resetAt. */
export function localiseReset(message: string, resetAt?: unknown) {
  if (!resetAt || typeof resetAt !== "string") return message;
  return message.replace("midnight UTC", localResetTime(resetAt));
}
